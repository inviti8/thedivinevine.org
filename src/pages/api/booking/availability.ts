// GET ?type=<slug>[&t=<manage token>] → every open start time in the booking window.
// With a manage token, that booking's own time counts as free (for moving it).
import type { APIRoute } from 'astro';
import { findType, listOpenSlots, readManageToken } from '~/lib/booking';
import { getEnv } from '~/lib/env';
import { booking } from '~/lib/site-config';

export const prerender = false;

export const GET: APIRoute = async ({ url, locals }) => {
  const env = getEnv(locals);
  const type = findType(url.searchParams.get('type'));
  if (!type) return Response.json({ error: 'Unknown consultation type' }, { status: 400 });

  let exceptId: string | undefined;
  const token = url.searchParams.get('t');
  if (token && env.signingSecret) {
    const read = await readManageToken(env.signingSecret, token);
    if (read.ok) exceptId = read.data.id;
  }

  const slots = await listOpenSlots(env, type, Date.now(), exceptId);
  return Response.json(
    { slots: slots.map((ms) => new Date(ms).toISOString()), durationMin: type.durationMin, timezone: booking.timezone },
    { headers: { 'Cache-Control': 'no-store' } }
  );
};
