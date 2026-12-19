// POST { email } → records a pending signup and emails a confirm link (double opt-in).
import type { APIRoute } from 'astro';
import { z } from 'astro/zod';
import { getEnv } from '~/lib/env';
import { clientIp, emailField, isBot, TOO_MANY, withinRateLimit } from '~/lib/forms';
import { confirmUrl, recordSignup, sendConfirmEmail } from '~/lib/newsletter';

export const prerender = false;

const UNAVAILABLE = 'Signup is temporarily unavailable. Please try again shortly.';
const subscribeRequest = z.object({ email: emailField });

export const POST: APIRoute = async ({ request, locals }) => {
  const env = getEnv(locals);
  if (!env.signingSecret) return Response.json({ error: UNAVAILABLE }, { status: 503 });

  const body = await request.json().catch(() => null);
  // The same answer whatever happens next, so the form can't be used to learn who is subscribed.
  const accepted = Response.json({ ok: true });
  if (isBot(body)) return accepted;

  const parsed = subscribeRequest.safeParse(body);
  if (!parsed.success) return Response.json({ error: 'Please enter a valid email address.' }, { status: 400 });
  if (!(await withinRateLimit(env.db, 'newsletter', clientIp(request), { limit: 5, windowSeconds: 3600 }))) {
    return Response.json({ error: TOO_MANY }, { status: 429 });
  }

  const { email } = parsed.data;
  // Stops the form being used to flood one inbox with confirm emails.
  if (!(await withinRateLimit(env.db, 'newsletter-to', email, { limit: 3, windowSeconds: 86400 }))) return accepted;
  if (!(await recordSignup(env.db, email))) return accepted;

  try {
    await sendConfirmEmail(env, email, await confirmUrl(env, env.signingSecret, email));
  } catch (err) {
    console.error('[newsletter] sending the confirm email failed:', err);
    return Response.json({ error: UNAVAILABLE }, { status: 502 });
  }
  return accepted;
};
