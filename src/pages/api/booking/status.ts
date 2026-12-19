// GET ?session_id=cs_… → the booking a Checkout page paid for, for /booking/confirmed.
// If the webhook hasn't landed yet, asks Stripe directly and completes the booking.
import type { APIRoute } from 'astro';
import { completeBooking, findType } from '~/lib/booking';
import { getBookingBySession } from '~/lib/bookings';
import { getEnv } from '~/lib/env';
import { getStripe } from '~/lib/stripe';

export const prerender = false;

export const GET: APIRoute = async ({ url, locals }) => {
  const env = getEnv(locals);
  const sessionId = url.searchParams.get('session_id') ?? '';
  if (!/^cs_(test|live)_[A-Za-z0-9]+$/.test(sessionId)) return Response.json({ error: 'Invalid session' }, { status: 400 });

  let booking = await getBookingBySession(env.db, sessionId);
  if (!booking) return Response.json({ error: 'Booking not found' }, { status: 404 });

  let processing = false;
  if ((booking.status === 'held' || booking.status === 'expired') && booking.amountCents === null && env.stripeSecretKey) {
    try {
      const session = await getStripe(env).checkout.sessions.retrieve(sessionId);
      await completeBooking(env, session);
      booking = (await getBookingBySession(env.db, sessionId))!;
      processing = booking.status === 'held' && session.status === 'complete';
    } catch (err) {
      // Stripe can't be asked right now. The webhook will still confirm the booking; say so rather than fail.
      console.error(`[booking ${booking.id}] could not ask Stripe about ${sessionId}:`, err);
      processing = booking.status === 'held';
    }
  }

  const status =
    booking.status === 'confirmed' ? 'confirmed' : processing ? 'processing' : booking.amountCents !== null ? 'problem' : 'unpaid';
  return Response.json(
    {
      status,
      typeName: findType(booking.typeSlug)?.name ?? 'Consultation',
      start: new Date(booking.start).toISOString(),
      end: new Date(booking.end).toISOString(),
      email: booking.email,
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
};
