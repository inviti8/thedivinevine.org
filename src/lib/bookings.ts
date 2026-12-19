// The bookings table (DESIGN.md §7). Each function is one step in a booking's life:
//
//   held ──paid──▶ confirmed ──▶ cancelled        (paid types)
//   pending ──owner──▶ confirmed | declined       (request types)
//   held | pending ──time runs out──▶ expired
//
// Every step is a single UPDATE guarded by the status it expects, so a repeated
// webhook or a double click changes nothing the second time.
import type { Interval } from './availability';
import type { Db } from './db';

export type BookingStatus = 'held' | 'pending' | 'confirmed' | 'declined' | 'cancelled' | 'expired';

export interface Booking {
  id: string;
  typeSlug: string;
  /** ms since the epoch */
  start: number;
  end: number;
  status: BookingStatus;
  name: string;
  email: string;
  phone: string | null;
  notes: string | null;
  clientTz: string | null;
  stripeSessionId: string | null;
  paymentIntentId: string | null;
  amountCents: number | null;
  holdExpiresAt: number | null;
  reminderSentAt: number | null;
  sequence: number;
  createdAt: number;
}

interface Row {
  id: string; type_slug: string; start_utc: string; end_utc: string; status: BookingStatus;
  name: string; email: string; phone: string | null; notes: string | null; client_tz: string | null;
  stripe_session_id: string | null; stripe_payment_intent: string | null; amount_cents: number | null;
  hold_expires_at: string | null; reminder_sent_at: string | null; sequence: number; created_at: string;
}

const iso = (ms: number) => new Date(ms).toISOString();
const ms = (s: string | null) => (s === null ? null : Date.parse(s));

const fromRow = (r: Row): Booking => ({
  id: r.id, typeSlug: r.type_slug, start: Date.parse(r.start_utc), end: Date.parse(r.end_utc), status: r.status,
  name: r.name, email: r.email, phone: r.phone, notes: r.notes, clientTz: r.client_tz,
  stripeSessionId: r.stripe_session_id, paymentIntentId: r.stripe_payment_intent, amountCents: r.amount_cents,
  holdExpiresAt: ms(r.hold_expires_at), reminderSentAt: ms(r.reminder_sent_at), sequence: r.sequence,
  createdAt: Date.parse(r.created_at),
});

const ACTIVE = `('held', 'pending', 'confirmed')`;

/**
 * "No other active booking overlaps this time", as part of the statement that
 * takes the time. A check made beforehand is not enough: two requests arriving
 * together would both pass it. SQLite runs one statement at a time, so putting
 * the test inside the write means only the first of them can succeed.
 * Binds, in order: the id to leave out (or ''), the end plus the gap, the start minus the gap.
 */
const NO_OVERLAP = `NOT EXISTS (
  SELECT 1 FROM bookings other
  WHERE other.id != ? AND other.status IN ${ACTIVE} AND other.start_utc < ? AND other.end_utc > ?
)`;
const overlapBinds = (exceptId: string, start: number, end: number, gapMs: number) => [exceptId, iso(end + gapMs), iso(start - gapMs)];
const isConflict = (err: unknown) => err instanceof Error && /UNIQUE constraint failed/i.test(err.message);

export const newBookingId = () => `bk_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;

export async function getBooking(db: Db, id: string): Promise<Booking | null> {
  const row = await db.prepare('SELECT * FROM bookings WHERE id = ?').bind(id).first<Row>();
  return row ? fromRow(row) : null;
}

export async function getBookingBySession(db: Db, stripeSessionId: string): Promise<Booking | null> {
  const row = await db.prepare('SELECT * FROM bookings WHERE stripe_session_id = ?').bind(stripeSessionId).first<Row>();
  return row ? fromRow(row) : null;
}

/**
 * Lets go of holds whose time is up and requests the owner never answered before
 * their start. Run before anything that reads or takes a slot.
 */
export async function expireStale(db: Db, now: number): Promise<number> {
  const res = await db
    .prepare(
      `UPDATE bookings SET status = 'expired', updated_at = ?
       WHERE (status = 'held' AND hold_expires_at < ?) OR (status = 'pending' AND start_utc < ?)`
    )
    .bind(iso(now), iso(now), iso(now))
    .run();
  return res.meta.changes;
}

/** Times taken by active bookings that touch [from, to). */
export async function activeIntervals(db: Db, from: number, to: number, exceptId?: string): Promise<Interval[]> {
  const { results } = await db
    .prepare(`SELECT id, start_utc, end_utc FROM bookings WHERE status IN ${ACTIVE} AND end_utc > ? AND start_utc < ?`)
    .bind(iso(from), iso(to))
    .all<Pick<Row, 'id' | 'start_utc' | 'end_utc'>>();
  return results.filter((r) => r.id !== exceptId).map((r) => ({ start: Date.parse(r.start_utc), end: Date.parse(r.end_utc) }));
}

/** How many upcoming active bookings one person has. */
export async function activeCountFor(db: Db, email: string, now: number): Promise<number> {
  const n = await db
    .prepare(`SELECT COUNT(*) AS n FROM bookings WHERE email = ? AND status IN ${ACTIVE} AND start_utc > ?`)
    .bind(email, iso(now))
    .first<number>('n');
  return n ?? 0;
}

export interface NewBooking {
  id: string;
  typeSlug: string;
  start: number;
  end: number;
  status: 'held' | 'pending';
  name: string;
  email: string;
  phone?: string | null;
  notes?: string | null;
  clientTz?: string | null;
  holdExpiresAt?: number | null;
}

/**
 * Takes a time. False when an active booking already overlaps it, counting
 * `gapMs` of clear time on each side. Call expireStale first, so a hold that has
 * run out doesn't count.
 */
export async function insertBooking(db: Db, b: NewBooking, gapMs: number): Promise<boolean> {
  try {
    const res = await db
      .prepare(
        `INSERT INTO bookings (id, type_slug, start_utc, end_utc, status, name, email, phone, notes, client_tz, hold_expires_at)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
         WHERE ${NO_OVERLAP}`
      )
      .bind(
        b.id, b.typeSlug, iso(b.start), iso(b.end), b.status, b.name, b.email, b.phone || null, b.notes || null,
        b.clientTz || null, b.holdExpiresAt ? iso(b.holdExpiresAt) : null,
        ...overlapBinds('', b.start, b.end, gapMs)
      )
      .run();
    return res.meta.changes === 1;
  } catch (err) {
    if (isConflict(err)) return false;
    throw err;
  }
}

/** Ties a hold to its Stripe Checkout page and keeps the hold for as long as that page can be paid. */
export async function setBookingSession(db: Db, id: string, stripeSessionId: string, holdExpiresAt: number, now: number) {
  await db
    .prepare(`UPDATE bookings SET stripe_session_id = ?, hold_expires_at = ?, updated_at = ? WHERE id = ?`)
    .bind(stripeSessionId, iso(holdExpiresAt), iso(now), id)
    .run();
}

/** A hold that will not be paid (checkout failed, expired or was abandoned). */
export async function releaseHold(db: Db, id: string, now: number): Promise<boolean> {
  const res = await db
    .prepare(`UPDATE bookings SET status = 'expired', updated_at = ? WHERE id = ? AND status = 'held'`)
    .bind(iso(now), id)
    .run();
  return res.meta.changes === 1;
}

export type PaidResult = 'confirmed' | 'already' | 'slot-lost' | 'missing';

/**
 * Records a payment. Normally the hold becomes confirmed. If the hold had already
 * run out and the time has since gone to someone else, the payment is still
 * recorded and 'slot-lost' is returned (once), so the owner can be told to refund it.
 */
export async function confirmPaid(
  db: Db,
  id: string,
  p: { stripeSessionId: string; paymentIntentId: string | null; amountCents: number },
  now: number,
  gapMs: number
): Promise<PaidResult> {
  const before = await getBooking(db, id);
  if (!before) return 'missing';
  if (before.status === 'confirmed') return 'already';

  const lost = async (): Promise<PaidResult> => {
    const res = await db
      .prepare(
        `UPDATE bookings SET stripe_payment_intent = ?, amount_cents = ?, updated_at = ?
         WHERE id = ? AND amount_cents IS NULL`
      )
      .bind(p.paymentIntentId, p.amountCents, iso(now), id)
      .run();
    return res.meta.changes === 1 ? 'slot-lost' : 'already';
  };

  if (before.status !== 'held' && before.status !== 'expired') return lost();
  try {
    // A live hold already owns its time, so it is confirmed without another look (the gap setting may
    // have changed since it was taken). A hold that ran out only gets its time back if nobody took it since.
    const res = await db
      .prepare(
        `UPDATE bookings SET status = 'confirmed', stripe_session_id = ?, stripe_payment_intent = ?, amount_cents = ?,
                hold_expires_at = NULL, updated_at = ?
         WHERE id = ? AND (status = 'held' OR (status = 'expired' AND ${NO_OVERLAP}))`
      )
      .bind(p.stripeSessionId, p.paymentIntentId, p.amountCents, iso(now), id, ...overlapBinds(id, before.start, before.end, gapMs))
      .run();
    if (res.meta.changes === 1) return 'confirmed';
    // Nothing changed: either another delivery of the same payment got here first, or the time is gone.
    return (await getBooking(db, id))?.status === 'confirmed' ? 'already' : lost();
  } catch (err) {
    if (isConflict(err)) return lost();
    throw err;
  }
}

async function move(db: Db, id: string, from: BookingStatus[], to: BookingStatus, now: number): Promise<boolean> {
  const res = await db
    .prepare(`UPDATE bookings SET status = ?, updated_at = ? WHERE id = ? AND status IN (${from.map(() => '?').join(', ')})`)
    .bind(to, iso(now), id, ...from)
    .run();
  return res.meta.changes === 1;
}

/** The owner's answer to a request. */
export const decideRequest = (db: Db, id: string, answer: 'confirmed' | 'declined', now: number) =>
  move(db, id, ['pending'], answer, now);

export const cancelBooking = (db: Db, id: string, now: number) => move(db, id, ['pending', 'confirmed'], 'cancelled', now);

/** Moves a booking to a new time. False when an active booking overlaps it (see insertBooking). */
export async function moveBooking(db: Db, id: string, start: number, end: number, now: number, gapMs: number): Promise<boolean> {
  try {
    const res = await db
      .prepare(
        `UPDATE bookings SET start_utc = ?, end_utc = ?, sequence = sequence + 1, reminder_sent_at = NULL, updated_at = ?
         WHERE id = ? AND status IN ('pending', 'confirmed') AND ${NO_OVERLAP}`
      )
      .bind(iso(start), iso(end), iso(now), id, ...overlapBinds(id, start, end, gapMs))
      .run();
    return res.meta.changes === 1;
  } catch (err) {
    if (isConflict(err)) return false;
    throw err;
  }
}

/** Confirmed bookings starting within `withinMs` that have had no reminder yet. */
export async function dueReminders(db: Db, now: number, withinMs: number): Promise<Booking[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM bookings WHERE status = 'confirmed' AND reminder_sent_at IS NULL AND start_utc > ? AND start_utc <= ?`
    )
    .bind(iso(now), iso(now + withinMs))
    .all<Row>();
  return results.map(fromRow);
}

/** True for the one caller that gets to send the reminder. */
export async function claimReminder(db: Db, id: string, now: number): Promise<boolean> {
  const res = await db
    .prepare(`UPDATE bookings SET reminder_sent_at = ? WHERE id = ? AND reminder_sent_at IS NULL AND status = 'confirmed'`)
    .bind(iso(now), id)
    .run();
  return res.meta.changes === 1;
}

export async function blockedDates(db: Db): Promise<Set<string>> {
  const { results } = await db.prepare('SELECT date FROM blocked_dates').all<{ date: string }>();
  return new Set(results.map((r) => r.date));
}
