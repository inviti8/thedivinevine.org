// Booking, put together (DESIGN.md §7): what is open, taking a time, and each
// thing that can happen to a booking afterwards. The API routes, the Stripe
// webhook and the background job all go through here, so the rules and the
// emails are the same whichever way a change arrives.
import type Stripe from 'stripe';
import { isOpen, openSlots, type SlotQuery } from './availability';
import * as mail from './booking-emails';
import {
  activeIntervals, blockedDates, cancelBooking, claimReminder, confirmPaid, decideRequest, dueReminders, expireStale,
  getBooking, moveBooking, releaseHold, type Booking,
} from './bookings';
import { ownerBusyTimes } from './calendar-feed';
import type { ServerEnv } from './env';
import { booking as config, type ConsultationType } from './site-config';
import { signToken, verifyToken } from './tokens';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MANAGE = 'booking-manage';

export type Role = 'client' | 'owner';

export const findType = (slug: unknown): ConsultationType | null =>
  config.types.find((t) => t.slug === slug) ?? null;

/** Stripe keeps a Checkout page open for at least 30 minutes, so a paid hold lasts at least that long. */
export const checkoutMinutes = () => Math.max(config.holdMinutes, 30);

/** The gap the database enforces around a new booking (the same one the calendar shows). */
export const bookingGapMs = () => config.bufferMin * 60_000;

// ── Links ───────────────────────────────────────────────────────────────────

/** The link to a booking's page. Whoever holds it can act as that side, so it only ever goes out by email. */
export async function manageUrl(env: ServerEnv, secret: string, id: string, role: Role): Promise<string> {
  return `${env.siteUrl}/booking/manage?t=${await signToken(secret, MANAGE, { id, role })}`;
}

export const readManageToken = (secret: string, token: string) =>
  verifyToken<{ id: string; role: Role }>(secret, MANAGE, token);

async function mailFor(env: ServerEnv, booking: Booking): Promise<mail.BookingMail | null> {
  const type = findType(booking.typeSlug);
  if (!type || !env.signingSecret) return null;
  return {
    env, booking, type, config,
    clientUrl: await manageUrl(env, env.signingSecret, booking.id, 'client'),
    ownerUrl: await manageUrl(env, env.signingSecret, booking.id, 'owner'),
  };
}

/** The change is already saved when an email is sent, so a mail failure is logged, not thrown. */
async function notify(env: ServerEnv, booking: Booking, send: (m: mail.BookingMail) => Promise<void>) {
  try {
    const m = await mailFor(env, booking);
    if (!m) return console.error(`[booking ${booking.id}] no email sent: the type or SIGNING_SECRET is missing`);
    await send(m);
  } catch (err) {
    console.error(`[booking ${booking.id}] saved, but sending email failed:`, err);
  }
}

// ── What is open ────────────────────────────────────────────────────────────

/** Everything the availability rules need, read fresh. `exceptId` leaves one booking out (when moving it). */
export async function slotQuery(
  env: ServerEnv,
  type: ConsultationType,
  now: number,
  exceptId?: string
): Promise<Omit<SlotQuery, 'from' | 'to'>> {
  await expireStale(env.db, now);
  const to = now + (config.horizonDays + 2) * DAY;
  const [booked, feed, blocked] = await Promise.all([
    activeIntervals(env.db, now - DAY, to, exceptId),
    ownerBusyTimes(env.ownerIcsUrls, config.timezone, now - DAY, to, now),
    blockedDates(env.db),
  ]);
  return { config, type, now, booked, busy: feed.busy, blockedDates: blocked };
}

export async function listOpenSlots(env: ServerEnv, type: ConsultationType, now: number, exceptId?: string) {
  const q = await slotQuery(env, type, now, exceptId);
  return openSlots({ ...q, from: now, to: now + (config.horizonDays + 1) * DAY });
}

export async function slotIsOpen(env: ServerEnv, type: ConsultationType, start: number, now: number, exceptId?: string) {
  return isOpen(await slotQuery(env, type, now, exceptId), start);
}

// ── What each side may do ───────────────────────────────────────────────────

export interface Allowed {
  confirm: boolean;
  decline: boolean;
  cancel: boolean;
  move: boolean;
}

/**
 * The client can change or cancel until the notice period before the session;
 * after that they are asked to write instead. The owner can answer a request or
 * cancel a session any time before it starts.
 */
export function allowed(booking: Booking, role: Role, now: number): Allowed {
  const upcoming = booking.start > now;
  if (role === 'owner') {
    const pending = upcoming && booking.status === 'pending';
    return { confirm: pending, decline: pending, cancel: upcoming && booking.status === 'confirmed', move: false };
  }
  const open = (booking.status === 'pending' || booking.status === 'confirmed') && booking.start - now >= config.minNoticeHours * HOUR;
  return { confirm: false, decline: false, cancel: open, move: open };
}

// ── Changes ─────────────────────────────────────────────────────────────────

export type ActionResult = { ok: true; booking: Booking } | { ok: false; error: string };

const NOT_ALLOWED = 'That is no longer possible for this booking.';
const fresh = async (env: ServerEnv, id: string): Promise<ActionResult> => {
  const booking = await getBooking(env.db, id);
  return booking ? { ok: true, booking } : { ok: false, error: 'Booking not found.' };
};

export async function act(
  env: ServerEnv,
  id: string,
  role: Role,
  action: 'confirm' | 'decline' | 'cancel' | 'move',
  now: number,
  newStart?: number
): Promise<ActionResult> {
  await expireStale(env.db, now);
  const before = await getBooking(env.db, id);
  if (!before) return { ok: false, error: 'Booking not found.' };
  if (!allowed(before, role, now)[action]) return { ok: false, error: NOT_ALLOWED };

  switch (action) {
    case 'confirm':
    case 'decline': {
      const answer = action === 'confirm' ? 'confirmed' : 'declined';
      if (!(await decideRequest(env.db, id, answer, now))) return { ok: false, error: NOT_ALLOWED };
      const after = await fresh(env, id);
      if (after.ok) await notify(env, after.booking, answer === 'confirmed' ? mail.sendConfirmed : mail.sendDeclined);
      return after;
    }
    case 'cancel': {
      if (!(await cancelBooking(env.db, id, now))) return { ok: false, error: NOT_ALLOWED };
      const after = await fresh(env, id);
      if (after.ok) await notify(env, after.booking, (m) => mail.sendCancelled(m, role));
      return after;
    }
    case 'move': {
      const type = findType(before.typeSlug);
      if (!type || newStart === undefined) return { ok: false, error: NOT_ALLOWED };
      if (newStart === before.start) return { ok: true, booking: before };
      const taken = { ok: false, error: 'That time has just been taken. Please choose another.' } as const;
      if (!(await slotIsOpen(env, type, newStart, now, id))) return taken;
      if (!(await moveBooking(env.db, id, newStart, newStart + type.durationMin * 60_000, now, bookingGapMs()))) return taken;
      const after = await fresh(env, id);
      if (after.ok) await notify(env, after.booking, (m) => mail.sendMoved(m, before.start));
      return after;
    }
  }
}

/** A request was just saved as pending: tell both sides. */
export const announceRequest = (env: ServerEnv, booking: Booking) => notify(env, booking, mail.sendRequested);

/** True once the money is in (cards: at completion; bank debits: later). */
const paid = (s: Stripe.Checkout.Session) => s.payment_status === 'paid' || s.payment_status === 'no_payment_required';

/**
 * Records a paid booking session and emails both sides. Safe to call more than
 * once (webhook retries, the /booking/confirmed fallback): only the first call
 * changes anything.
 */
export async function completeBooking(env: ServerEnv, session: Stripe.Checkout.Session, now = Date.now()): Promise<Booking | null> {
  const id = session.metadata?.booking_id;
  if (!id || !paid(session)) return null;
  const result = await confirmPaid(
    env.db,
    id,
    {
      stripeSessionId: session.id,
      paymentIntentId: typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id ?? null,
      amountCents: session.amount_total ?? 0,
    },
    now,
    bookingGapMs()
  );
  if (result === 'missing') console.error(`[booking ${id}] paid session ${session.id} has no booking row`);
  if (result !== 'confirmed' && result !== 'slot-lost') return null;
  const booking = (await getBooking(env.db, id))!;
  if (result === 'slot-lost') console.error(`[booking ${id}] paid after its hold ran out and the time is gone; the owner has been told`);
  await notify(env, booking, result === 'confirmed' ? mail.sendConfirmed : mail.sendSlotLost);
  return result === 'confirmed' ? booking : null;
}

/** The Checkout page closed unpaid: free the time. */
export const abandonCheckout = (env: ServerEnv, session: Stripe.Checkout.Session, now = Date.now()) =>
  session.metadata?.booking_id ? releaseHold(env.db, session.metadata.booking_id, now) : Promise.resolve(false);

// ── The background job ──────────────────────────────────────────────────────

/** Expires stale holds and sends the reminders that are due. Each reminder is claimed in the database before it is sent, so a restart can't send one twice. */
export async function runBookingJobs(env: ServerEnv, now = Date.now()): Promise<{ expired: number; reminded: number }> {
  const expired = await expireStale(env.db, now);
  let reminded = 0;
  for (const booking of await dueReminders(env.db, now, DAY)) {
    // Someone who booked a few hours ago for tomorrow has only just had the confirmation.
    if (now - booking.createdAt < 3 * HOUR) continue;
    if (!(await claimReminder(env.db, booking.id, now))) continue;
    await notify(env, booking, mail.sendReminder);
    reminded++;
  }
  return { expired, reminded };
}

const EVERY_MS = 10 * 60_000;
let started = false;

export function startBookingJobs(getEnv: () => ServerEnv) {
  if (started) return;
  started = true;
  const tick = async () => {
    try {
      const done = await runBookingJobs(getEnv());
      if (done.expired || done.reminded) console.log(`[booking] expired ${done.expired}, reminded ${done.reminded}`);
    } catch (err) {
      console.error('[booking] background job failed:', err);
    }
  };
  setTimeout(tick, 60_000).unref();
  setInterval(tick, EVERY_MS).unref();
}
