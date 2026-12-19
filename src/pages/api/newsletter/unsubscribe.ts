// GET ?t=<signed token> → unsubscribes and lands on /newsletter/unsubscribed.
import type { APIRoute } from 'astro';
import { getEnv } from '~/lib/env';
import { readUnsubscribeToken, unsubscribe } from '~/lib/newsletter';

export const prerender = false;

export const GET: APIRoute = async ({ request, locals }) => {
  const env = getEnv(locals);
  const url = new URL(request.url);
  // The configured address, not the request's: behind Fly's proxy the request arrives as plain http.
  const land = (state: string) => Response.redirect(`${env.siteUrl}/newsletter/${state}`, 303);

  const token = env.signingSecret && (await readUnsubscribeToken(env.signingSecret, url.searchParams.get('t') ?? ''));
  if (!token || !token.ok) return land('expired');

  await unsubscribe(env.db, token.data.email);
  return land('unsubscribed');
};
