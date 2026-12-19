// POST { type, start, name, email, phone?, notes?, tz? } → takes a time.
//   paid type:    holds it and answers { url } of a Stripe Checkout page
//   request type: saves it as pending, emails both sides, answers { requested: true }
import type { APIRoute } from 'astro';
import { z } from 'astro/zod';
import { announceRequest, bookingGapMs, checkoutMinutes, findType, slotIsOpen } from '~/lib/booking';
import { activeCountFor, getBooking, insertBooking, newBookingId, releaseHold, setBookingSession } from '~/lib/bookings';
import { getEnv } from '~/lib/env';
import { clientIp, emailField, isBot, TOO_MANY, withinRateLimit } from '~/lib/forms';
import { toCents } from '~/lib/orders';
import { createBookingCheckout } from '~/lib/stripe';
import { formatWhen, isTimeZone } from '~/lib/tz';

export const prerender = false;

const UNAVAILABLE = 'Online booking is temporarily unavailable. Please email us to arrange a session.';
const TAKEN = 'That time has just been taken. Please choose another.';
const MAX_UPCOMING = 2;

const holdRequest = z.object({
  type: z.string(),
  start: z.string().datetime(),
  name: z.string().trim().min(1).max(100),
  email: emailField,
  phone: z.string().trim().max(40).optional(),
  notes: z.string().trim().max(2000).optional(),
  tz: z.string().max(64).optional(),
});

export const POST: APIRoute = async ({ request, locals }) => {
  const env = getEnv(locals);
  if (!env.signingSecret) return Response.json({ error: UNAVAILABLE }, { status: 503 });

  const body = await request.json().catch(() => null);
  if (isBot(body)) return Response.json({ requested: true });

  const parsed = holdRequest.safeParse(body);
  const type = parsed.success ? findType(parsed.data.type) : null;
  if (!parsed.success || !type) {
    return Response.json({ error: 'Please choose a time and fill in your name and a valid email address.' }, { status: 400 });
  }
  if (type.mode === 'paid' ? !env.stripeSecretKey : !env.ownerEmail) {
    return Response.json({ error: UNAVAILABLE }, { status: 503 });
  }
  if (!(await withinRateLimit(env.db, 'booking', clientIp(request), { limit: 8, windowSeconds: 3600 }))) {
    return Response.json({ error: TOO_MANY }, { status: 429 });
  }

  const { name, email, phone, notes } = parsed.data;
  const now = Date.now();
  const start = Date.parse(parsed.data.start);
  const end = start + type.durationMin * 60_000;
  const clientTz = isTimeZone(parsed.data.tz) ? parsed.data.tz : null;

  if (!(await slotIsOpen(env, type, start, now))) return Response.json({ error: TAKEN }, { status: 409 });
  // One person can't keep the whole calendar for themselves.
  if ((await activeCountFor(env.db, email, now)) >= MAX_UPCOMING) {
    return Response.json(
      { error: 'You already have sessions booked. Use the link in your confirmation email to change them, or email us.' },
      { status: 409 }
    );
  }

  const id = newBookingId();
  const paid = type.mode === 'paid';
  const holdMs = checkoutMinutes() * 60_000;
  // The insert re-checks for an overlap itself, so two requests that both passed slotIsOpen can't both get the time.
  const saved = await insertBooking(
    env.db,
    {
      id, typeSlug: type.slug, start, end, name, email, phone, notes, clientTz,
      status: paid ? 'held' : 'pending',
      holdExpiresAt: paid ? now + holdMs : null,
    },
    bookingGapMs()
  );
  if (!saved) return Response.json({ error: TAKEN }, { status: 409 });

  if (!paid) {
    await announceRequest(env, (await getBooking(env.db, id))!);
    return Response.json({ requested: true });
  }

  try {
    const session = await createBookingCheckout(env, {
      id,
      email,
      title: type.name,
      description: `${type.durationMin} minutes, ${formatWhen(clientTz ?? 'America/Los_Angeles', start)}`,
      amountCents: toCents(type.priceUsd),
      // A minute over Stripe's 30-minute minimum, so a slow request can't fall under it.
      expiresAt: Math.floor((now + holdMs) / 1000) + 60,
    });
    // The hold outlasts the Checkout page by a minute, so a payment made at the last second still has its time.
    await setBookingSession(env.db, id, session.id, session.expires_at * 1000 + 60_000, now);
    return Response.json({ url: session.url });
  } catch (err) {
    console.error(`[booking ${id}] creating Checkout Session failed:`, err);
    await releaseHold(env.db, id, Date.now());
    return Response.json({ error: UNAVAILABLE }, { status: 502 });
  }
};
