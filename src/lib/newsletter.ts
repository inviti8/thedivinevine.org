// Newsletter list in our own D1 with double opt-in (DESIGN.md §8). Confirm and
// unsubscribe links are signed tokens, so nothing per-subscriber is stored but the row.
import type { D1Database } from '@cloudflare/workers-types';
import type { ServerEnv } from './env';
import { emailLayout, esc, sendEmail } from './email';
import { signToken, verifyToken } from './tokens';

const CONFIRM = 'newsletter-confirm';
const UNSUBSCRIBE = 'newsletter-unsubscribe';
const CONFIRM_TTL_SECONDS = 7 * 24 * 60 * 60;

export type SubscriberStatus = 'pending' | 'confirmed' | 'unsubscribed';

export async function subscriberStatus(db: D1Database, email: string): Promise<SubscriberStatus | null> {
  return db.prepare('SELECT status FROM subscribers WHERE email = ?').bind(email).first<SubscriberStatus>('status');
}

/** Records a signup. Returns false when the address is already confirmed (nothing to send). */
export async function recordSignup(db: D1Database, email: string): Promise<boolean> {
  if ((await subscriberStatus(db, email)) === 'confirmed') return false;
  await db
    .prepare(
      `INSERT INTO subscribers (email, status) VALUES (?, 'pending')
       ON CONFLICT(email) DO UPDATE SET status = 'pending'`
    )
    .bind(email)
    .run();
  return true;
}

/** Returns true only for the click that moves a pending signup to confirmed. */
export async function confirmSubscriber(db: D1Database, email: string, now = new Date()): Promise<boolean> {
  const res = await db
    .prepare(`UPDATE subscribers SET status = 'confirmed', confirmed_at = ? WHERE email = ? AND status = 'pending'`)
    .bind(now.toISOString(), email)
    .run();
  return res.meta.changes === 1;
}

export async function unsubscribe(db: D1Database, email: string): Promise<void> {
  await db.prepare(`UPDATE subscribers SET status = 'unsubscribed' WHERE email = ?`).bind(email).run();
}

const link = (env: ServerEnv, path: string, token: string) => `${env.siteUrl}/api/newsletter/${path}?t=${token}`;

export async function confirmUrl(env: ServerEnv, secret: string, email: string): Promise<string> {
  return link(env, 'confirm', await signToken(secret, CONFIRM, { email }, { ttlSeconds: CONFIRM_TTL_SECONDS }));
}

/** For the footer of every mailing. It never expires. */
export async function unsubscribeUrl(env: ServerEnv, secret: string, email: string): Promise<string> {
  return link(env, 'unsubscribe', await signToken(secret, UNSUBSCRIBE, { email }));
}

export const readConfirmToken = (secret: string, token: string) => verifyToken<{ email: string }>(secret, CONFIRM, token);
export const readUnsubscribeToken = (secret: string, token: string) =>
  verifyToken<{ email: string }>(secret, UNSUBSCRIBE, token);

export function sendConfirmEmail(env: ServerEnv, email: string, url: string) {
  // Debug mode logs emails without their body, so print the link a developer needs.
  if (env.debug) console.log(`[newsletter:debug] confirm link for ${email}: ${url}`);
  return sendEmail(env, {
    to: email,
    subject: 'Confirm your subscription to The Divine Vine',
    text: `Please confirm your subscription to The Divine Vine newsletter:\n\n${url}\n\nIf you didn't ask for this, ignore this email and you won't hear from us.`,
    html: emailLayout({
      heading: 'One more step',
      preheader: 'Confirm your subscription to The Divine Vine newsletter.',
      body: `<p>Thank you for your interest in The Divine Vine. Please confirm that you'd like to receive our newsletter.</p>
<p style="margin:24px 0;text-align:center"><a href="${esc(url)}" style="display:inline-block;padding:12px 28px;background:#c9a24b;color:#0d0a10;text-decoration:none;letter-spacing:.15em;text-transform:uppercase;font-size:13px">Confirm subscription</a></p>
<p style="font-size:13px;color:#5a4a3a">The link works for seven days. If you didn't ask for this, ignore this email and you won't hear from us.</p>`,
    }),
  });
}

export async function sendNewSubscriberAlert(env: ServerEnv, email: string) {
  if (!env.ownerEmail) return;
  await sendEmail(env, {
    to: env.ownerEmail,
    subject: `New newsletter subscriber: ${email}`,
    html: emailLayout({
      heading: 'New subscriber',
      body: `<p><strong>${esc(email)}</strong> confirmed their newsletter subscription.</p>`,
    }),
  });
}
