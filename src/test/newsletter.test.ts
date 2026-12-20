// The newsletter flow end to end: subscribe → confirm link → unsubscribe link.
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { parseEnv } from '~/lib/env';
import { subscriberStatus, unsubscribeUrl } from '~/lib/newsletter';
import { signToken } from '~/lib/tokens';
import { GET as confirm } from '~/pages/api/newsletter/confirm';
import { POST as subscribe } from '~/pages/api/newsletter/subscribe';
import { GET as unsubscribe } from '~/pages/api/newsletter/unsubscribe';
import { createTestDb } from './db';

const SECRET = 'test-secret-that-is-at-least-32-characters';

function setup() {
  const DB = createTestDb();
  const env = { DB, OWNER_EMAIL: 'owner@example.com', SIGNING_SECRET: SECRET };
  return { DB, env, locals: { runtime: { env } } };
}

function post(locals: object, body: unknown, ip = '1.2.3.4') {
  const request = new Request('http://localhost/api/newsletter/subscribe', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'fly-client-ip': ip },
    body: JSON.stringify(body),
  });
  return subscribe({ request, locals } as never) as Promise<Response>;
}

const visit = (handler: typeof confirm, locals: object, url: string) =>
  handler({ request: new Request(url), locals } as never) as Promise<Response>;

let log: MockInstance<typeof console.log>;
const logged = (prefix: string) => log.mock.calls.map(([l]) => String(l)).filter((l) => l.startsWith(prefix));
const confirmLink = () => logged('[newsletter:debug]').at(-1)!.split(': ').pop()!;

beforeEach(() => {
  log = vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('newsletter', () => {
  it('subscribes with double opt-in and alerts the owner once', async () => {
    const { DB, locals } = setup();

    expect((await post(locals, { email: ' Ada@Example.com ' })).status).toBe(200);
    expect(await subscriberStatus(DB, 'ada@example.com')).toBe('pending');
    expect(logged('[email:debug]')).toEqual([expect.stringContaining('to=ada@example.com')]);

    const res = await visit(confirm, locals, confirmLink());
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('http://localhost:4321/newsletter/confirmed');
    expect(await subscriberStatus(DB, 'ada@example.com')).toBe('confirmed');
    expect(logged('[email:debug]').at(-1)).toContain('to=owner@example.com');

    // A second click still lands on "confirmed" but doesn't alert the owner again.
    expect((await visit(confirm, locals, confirmLink())).headers.get('location')).toContain('/newsletter/confirmed');
    expect(logged('[email:debug]')).toHaveLength(2);
  });

  it('gives the same answer for an address that is already subscribed, and sends nothing', async () => {
    const { locals } = setup();
    await post(locals, { email: 'ada@example.com' });
    await visit(confirm, locals, confirmLink());
    const before = logged('[email:debug]').length;

    const res = await post(locals, { email: 'ada@example.com' });
    expect(await res.json()).toEqual({ ok: true });
    expect(logged('[email:debug]')).toHaveLength(before);
  });

  it('unsubscribes through a signed link, and allows signing up again', async () => {
    const { DB, env, locals } = setup();
    await post(locals, { email: 'ada@example.com' });
    await visit(confirm, locals, confirmLink());

    const link = await unsubscribeUrl(parseEnv(env, { dev: true }), SECRET, 'ada@example.com');
    const res = await visit(unsubscribe, locals, link);
    expect(res.headers.get('location')).toContain('/newsletter/unsubscribed');
    expect(await subscriberStatus(DB, 'ada@example.com')).toBe('unsubscribed');

    // The old confirm link must not quietly re-subscribe them.
    const old = confirmLink();
    expect((await visit(confirm, locals, old)).headers.get('location')).toContain('/newsletter/expired');
    expect(await subscriberStatus(DB, 'ada@example.com')).toBe('unsubscribed');

    await post(locals, { email: 'ada@example.com' });
    expect(await subscriberStatus(DB, 'ada@example.com')).toBe('pending');
  });

  it('rejects forged, swapped and expired links', async () => {
    const { DB, env, locals } = setup();
    await post(locals, { email: 'ada@example.com' });
    const base = 'http://localhost:4321/api/newsletter';

    expect((await visit(confirm, locals, `${base}/confirm?t=garbage`)).headers.get('location')).toContain('/expired');
    expect((await visit(confirm, locals, `${base}/confirm`)).headers.get('location')).toContain('/expired');

    // An unsubscribe token can't confirm, and a confirm token can't unsubscribe.
    const unsub = await unsubscribeUrl(parseEnv(env, { dev: true }), SECRET, 'ada@example.com');
    expect((await visit(confirm, locals, unsub.replace('/unsubscribe', '/confirm'))).headers.get('location')).toContain('/expired');
    expect((await visit(unsubscribe, locals, confirmLink().replace('/confirm', '/unsubscribe'))).headers.get('location')).toContain('/expired');

    const stale = await signToken(SECRET, 'newsletter-confirm', { email: 'ada@example.com' }, { ttlSeconds: -1 });
    expect((await visit(confirm, locals, `${base}/confirm?t=${stale}`)).headers.get('location')).toContain('/expired');
    expect(await subscriberStatus(DB, 'ada@example.com')).toBe('pending');
  });

  it('rejects bad addresses, ignores bots and limits repeats', async () => {
    const { DB, locals } = setup();
    expect((await post(locals, { email: 'nope' })).status).toBe(400);

    expect((await post(locals, { email: 'bot@example.com', website: 'x' })).status).toBe(200);
    expect(await subscriberStatus(DB, 'bot@example.com')).toBeNull();

    // One inbox gets at most three confirm emails a day, whoever asks.
    for (let i = 0; i < 4; i++) expect((await post(locals, { email: 'ada@example.com' }, `10.0.0.${i}`)).status).toBe(200);
    expect(logged('[email:debug]')).toHaveLength(3);

    // One visitor gets five tries an hour.
    for (let i = 0; i < 5; i++) await post(locals, { email: `p${i}@example.com` }, '9.9.9.9');
    expect((await post(locals, { email: 'p6@example.com' }, '9.9.9.9')).status).toBe(429);
  });

  it('is unavailable until a signing secret is set', async () => {
    const locals = { runtime: { env: { DB: createTestDb() } } };
    expect((await post(locals, { email: 'ada@example.com' })).status).toBe(503);
  });
});
