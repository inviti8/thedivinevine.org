// GET ?t=<signed token> → confirms the subscription and lands on /newsletter/confirmed.
import type { APIRoute } from 'astro';
import { getEnv } from '~/lib/env';
import { confirmSubscriber, readConfirmToken, sendNewSubscriberAlert, subscriberStatus } from '~/lib/newsletter';

export const prerender = false;

export const GET: APIRoute = async ({ request, locals }) => {
  const env = getEnv(locals);
  const url = new URL(request.url);
  // The configured address, not the request's: behind Fly's proxy the request arrives as plain http.
  const land = (state: string) => Response.redirect(`${env.siteUrl}/newsletter/${state}`, 303);

  const token = env.signingSecret && (await readConfirmToken(env.signingSecret, url.searchParams.get('t') ?? ''));
  if (!token || !token.ok) return land('expired');

  const { email } = token.data;
  if (await confirmSubscriber(env.db, email)) {
    // The subscriber is confirmed either way; the owner alert is a courtesy.
    await sendNewSubscriberAlert(env, email).catch((err) => console.error('[newsletter] owner alert failed:', err));
    return land('confirmed');
  }
  // A second click on the same link is fine; a link for someone who has since unsubscribed is not.
  return land((await subscriberStatus(env.db, email)) === 'confirmed' ? 'confirmed' : 'expired');
};
