// The booking page's data and actions, for whoever holds a signed link from an email.
//   GET  ?t=<token>                      → the booking and what this side may do
//   POST { t, action, start? }           → confirm | decline | cancel | move
// Links in emails only open the page; changes are POSTs made by a button, so a
// mail scanner that follows links can't cancel or decline anything.
import type { APIRoute } from 'astro';
import { z } from 'astro/zod';
import { act, allowed, findType, readManageToken, type Role } from '~/lib/booking';
import { expireStale, getBooking, type Booking } from '~/lib/bookings';
import { getEnv } from '~/lib/env';
import { clientIp, TOO_MANY, withinRateLimit } from '~/lib/forms';
import { booking as config } from '~/lib/site-config';

export const prerender = false;

const BAD_LINK = 'This link is not valid. Please use the link in your most recent email.';
const headers = { 'Cache-Control': 'no-store' };

function view(booking: Booking, role: Role, now: number) {
  const type = findType(booking.typeSlug);
  return {
    role,
    status: booking.status,
    type: { slug: booking.typeSlug, name: type?.name ?? 'Consultation', durationMin: type?.durationMin ?? 0 },
    start: new Date(booking.start).toISOString(),
    end: new Date(booking.end).toISOString(),
    timezone: config.timezone,
    minNoticeHours: config.minNoticeHours,
    paid: booking.amountCents !== null,
    name: booking.name,
    // The client's own details back to the client is fine; notes go only to the owner.
    ...(role === 'owner' && { email: booking.email, phone: booking.phone, notes: booking.notes, clientTz: booking.clientTz }),
    can: allowed(booking, role, now),
  };
}

export const GET: APIRoute = async ({ url, locals }) => {
  const env = getEnv(locals);
  const token = env.signingSecret && (await readManageToken(env.signingSecret, url.searchParams.get('t') ?? ''));
  if (!token || !token.ok) return Response.json({ error: BAD_LINK }, { status: 404, headers });

  const now = Date.now();
  await expireStale(env.db, now);
  const booking = await getBooking(env.db, token.data.id);
  if (!booking) return Response.json({ error: BAD_LINK }, { status: 404, headers });
  return Response.json(view(booking, token.data.role, now), { headers });
};

const actionRequest = z.object({
  t: z.string(),
  action: z.enum(['confirm', 'decline', 'cancel', 'move']),
  start: z.string().datetime().optional(),
});

export const POST: APIRoute = async ({ request, locals }) => {
  const env = getEnv(locals);
  const parsed = actionRequest.safeParse(await request.json().catch(() => null));
  const token = parsed.success && env.signingSecret ? await readManageToken(env.signingSecret, parsed.data.t) : null;
  if (!parsed.success || !token || !token.ok) return Response.json({ error: BAD_LINK }, { status: 404, headers });
  if (!(await withinRateLimit(env.db, 'booking-manage', clientIp(request), { limit: 30, windowSeconds: 3600 }))) {
    return Response.json({ error: TOO_MANY }, { status: 429, headers });
  }

  const now = Date.now();
  const { action, start } = parsed.data;
  if (action === 'move' && !start) return Response.json({ error: 'Please choose a new time.' }, { status: 400, headers });
  const result = await act(env, token.data.id, token.data.role, action, now, start ? Date.parse(start) : undefined);
  if (!result.ok) return Response.json({ error: result.error }, { status: 409, headers });
  return Response.json(view(result.booking, token.data.role, Date.now()), { headers });
};
