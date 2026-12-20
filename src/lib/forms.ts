// Shared guards for the public forms (contact, newsletter, checkout): a fixed-window
// rate limit over the rate_limits table, input schemas and a honeypot check
// (heavymeta's waitlist pattern, DESIGN.md §8).
import { z } from 'astro/zod';
import type { Db } from './db';

export const emailField = z.string().trim().toLowerCase().max(254).pipe(z.email());

/** Bots fill every input; people never see this one. The forms name it "website". */
export const isBot = (body: unknown) =>
  typeof body === 'object' && body !== null && typeof (body as { website?: unknown }).website === 'string' && (body as { website: string }).website !== '';

/** Fly's proxy sets Fly-Client-IP (and replaces any value a visitor sends); local dev has no proxy in front. */
export const clientIp = (request: Request) => request.headers.get('fly-client-ip') ?? 'local';

export interface RateLimit {
  /** Requests allowed per window. */
  limit: number;
  windowSeconds: number;
}

/**
 * Counts one request against `bucket:id` and reports whether it is within the limit.
 * Fixed windows: the counter resets at each window boundary, so a burst across a
 * boundary can reach twice the limit. That is fine for form abuse.
 */
export async function withinRateLimit(
  db: Db,
  bucket: string,
  id: string,
  { limit, windowSeconds }: RateLimit,
  now = Date.now()
): Promise<boolean> {
  const window = Math.floor(now / 1000 / windowSeconds);
  const expiresAt = new Date((window + 1) * windowSeconds * 1000).toISOString();
  const count = await db
    .prepare(
      `INSERT INTO rate_limits (key, count, expires_at) VALUES (?, 1, ?)
       ON CONFLICT(key) DO UPDATE SET count = count + 1
       RETURNING count`
    )
    .bind(`${bucket}:${id}:${window}`, expiresAt)
    .first<number>('count');

  // A new window is a cheap moment to clear out finished ones.
  if (count === 1) {
    await db.prepare('DELETE FROM rate_limits WHERE expires_at < ?').bind(new Date(now).toISOString()).run();
  }
  return (count ?? 1) <= limit;
}

export const TOO_MANY = 'Too many requests. Please wait a while and try again.';
