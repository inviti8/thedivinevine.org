// Booking end to end through the API routes, with the in-memory database, the real
// settings in src/data/booking.json and a frozen clock. Emails are logged, not sent.
import Stripe from 'stripe';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { runBookingJobs } from '~/lib/booking';
import { getBookingBySession } from '~/lib/bookings';
import { parseEnv } from '~/lib/env';
import { booking as config } from '~/lib/site-config';
import { GET as availability } from '~/pages/api/booking/availability';
import { POST as hold } from '~/pages/api/booking/hold';
import { GET as manageGet, POST as managePost } from '~/pages/api/booking/manage';
import { POST as webhook } from '~/pages/api/webhook';
import { createTestDb } from './db';

// Checkout pages are made by Stripe; stand in for that one call.
vi.mock('~/lib/stripe', async (original) => ({
  ...(await original<typeof import('~/lib/stripe')>()),
  createBookingCheckout: vi.fn(async (_env: unknown, b: { id: string; expiresAt: number }) => ({
    id: `cs_test_${b.id.replace(/_/g, '')}`,
    url: 'https://checkout.stripe.test/pay',
    expires_at: b.expiresAt,
  })),
}));

const SECRET = 'test-secret-that-is-at-least-32-characters';
const WEBHOOK_SECRET = 'whsec_test_secret';
const stripe = new Stripe('sk_test_x');

// Monday 4 January 2027, 09:00 in Los Angeles. The site's hours are Tue–Sat from 10:00.
const NOW = Date.parse('2027-01-04T17:00:00Z');
const WED_10 = '2027-01-06T18:00:00.000Z';
const WED_1030 = '2027-01-06T18:30:00.000Z';
const WED_1130 = '2027-01-06T19:30:00.000Z';
const THU_10 = '2027-01-07T18:00:00.000Z';
const PAID = config.types.find((t) => t.mode === 'paid')!;
const FREE = config.types.find((t) => t.mode === 'request')!;

function setup() {
  const DB = createTestDb();
  const env = {
    DB, OWNER_EMAIL: 'owner@example.com', SIGNING_SECRET: SECRET,
    STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
  };
  return { DB, env, locals: { runtime: { env } } };
}
type Ctx = ReturnType<typeof setup>;

const json = (res: Response) => res.json() as Promise<Record<string, any>>;

function book(c: Ctx, body: Record<string, unknown>, ip = '1.2.3.4') {
  const request = new Request('http://localhost/api/booking/hold', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'fly-client-ip': ip },
    body: JSON.stringify({ name: 'Ada Lovelace', email: 'ada@example.com', tz: 'America/New_York', ...body }),
  });
  return hold({ request, locals: c.locals } as never) as Promise<Response>;
}

async function slots(c: Ctx, type: string, token = '') {
  const url = new URL(`http://localhost/api/booking/availability?type=${type}${token ? `&t=${token}` : ''}`);
  return (await json((await availability({ url, locals: c.locals } as never)) as Response)).slots as string[];
}

const view = async (c: Ctx, token: string) =>
  (await manageGet({ url: new URL(`http://localhost/api/booking/manage?t=${token}`), locals: c.locals } as never)) as Response;

function act(c: Ctx, token: string, action: string, start?: string) {
  const request = new Request('http://localhost/api/booking/manage', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'fly-client-ip': '1.2.3.4' },
    body: JSON.stringify({ t: token, action, start }),
  });
  return managePost({ request, locals: c.locals } as never) as Promise<Response>;
}

async function deliver(c: Ctx, type: string, object: object, id: string) {
  const payload = JSON.stringify({ id, object: 'event', type, data: { object } });
  const signature = await stripe.webhooks.generateTestHeaderStringAsync({ payload, secret: WEBHOOK_SECRET });
  const request = new Request('http://localhost/api/webhook', { method: 'POST', headers: { 'stripe-signature': signature }, body: payload });
  return webhook({ request, locals: c.locals } as never) as Promise<Response>;
}

const paidSession = (id: string, bookingId: string, over: Record<string, unknown> = {}) => ({
  id, object: 'checkout.session', metadata: { kind: 'booking', booking_id: bookingId },
  payment_status: 'paid', status: 'complete', livemode: false, payment_intent: 'pi_bk', amount_total: PAID.priceUsd * 100, ...over,
});

let log: MockInstance<typeof console.log>;
const logged = (prefix: string) => log.mock.calls.map(([l]) => String(l)).filter((l) => l.startsWith(prefix));
const emails = () => logged('[email:debug]');
const link = (who: 'owner' | 'client') =>
  new URL(logged(`[booking:debug] ${who} link`).at(-1)!.split(': ').pop()!).searchParams.get('t')!;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  log = vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('a free consult (the owner confirms)', () => {
  it('is requested, confirmed, moved and cancelled, with an email at each step', async () => {
    const c = setup();
    expect(await slots(c, FREE.slug)).toContain(WED_10);

    const res = await book(c, { type: FREE.slug, start: WED_10, notes: 'Trouble sleeping' });
    expect(await json(res)).toEqual({ requested: true });
    expect(emails()).toEqual([
      expect.stringContaining('to=ada@example.com subject="We received your request'),
      expect.stringContaining('to=owner@example.com subject="Booking request: Free Consult, Wednesday, January 6, 2027 at 10:00 AM PST"'),
    ]);

    // The time, and the gap after it, are no longer offered to anyone.
    const open = await slots(c, FREE.slug);
    expect(open).not.toContain(WED_10);
    expect(open).not.toContain(WED_1030); // 10:20 end + 15 minute gap
    expect(open).toContain('2027-01-06T19:00:00.000Z');

    // The owner's page shows the note; the answer is a button, not the link itself.
    const owner = link('owner');
    const before = await json(await view(c, owner));
    expect(before).toMatchObject({ role: 'owner', status: 'pending', notes: 'Trouble sleeping', email: 'ada@example.com' });
    expect(before.can).toEqual({ confirm: true, decline: true, cancel: false, move: false });

    log.mockClear();
    expect(await json(await act(c, owner, 'confirm'))).toMatchObject({ status: 'confirmed' });
    expect(emails()).toEqual([
      expect.stringMatching(/to=ada@example\.com subject="Your consultation is confirmed — Wednesday, January 6, 2027 at 1:00 PM EST" attachments=consultation\.ics/),
      expect.stringMatching(/to=owner@example\.com subject="Booked: Free Consult.*attachments=consultation\.ics/),
    ]);
    expect((await act(c, owner, 'confirm')).status).toBe(409); // a second click changes nothing
    expect(emails()).toHaveLength(2);

    // The client's page never shows the note or lets them confirm.
    const client = link('client');
    const mine = await json(await view(c, client));
    expect(mine).toMatchObject({ role: 'client', status: 'confirmed', can: { cancel: true, move: true, confirm: false } });
    expect(mine.notes).toBeUndefined();
    expect((await act(c, client, 'confirm')).status).toBe(409);

    // Moving: their own time counts as free for them, and the old time opens up afterwards.
    expect(await slots(c, FREE.slug, client)).toContain(WED_10);
    log.mockClear();
    expect(await json(await act(c, client, 'move', THU_10))).toMatchObject({ status: 'confirmed', start: THU_10 });
    expect(emails()).toEqual([
      expect.stringMatching(/to=ada@example\.com subject="Your consultation has moved.*attachments=consultation\.ics/),
      expect.stringMatching(/to=owner@example\.com subject="Moved: Free Consult/),
    ]);
    expect(await slots(c, FREE.slug)).toContain(WED_10);
    expect((await act(c, client, 'move', '2027-01-04T18:00:00.000Z')).status).toBe(409); // not an open time

    log.mockClear();
    expect(await json(await act(c, client, 'cancel'))).toMatchObject({ status: 'cancelled', can: { cancel: false, move: false } });
    expect(emails()).toHaveLength(2);
    expect(await slots(c, FREE.slug)).toContain(THU_10);
  });

  it('can be declined, which frees the time', async () => {
    const c = setup();
    await book(c, { type: FREE.slug, start: WED_10 });
    const owner = link('owner');
    log.mockClear();
    expect(await json(await act(c, owner, 'decline'))).toMatchObject({ status: 'declined' });
    expect(emails()).toEqual([expect.stringContaining('to=ada@example.com subject="About your request')]);
    expect(await slots(c, FREE.slug)).toContain(WED_10);
  });

  it('closes online changes inside the notice period and expires unanswered requests', async () => {
    const c = setup();
    await book(c, { type: FREE.slug, start: WED_10 });
    const owner = link('owner');
    await act(c, owner, 'confirm');
    const client = link('client');

    vi.setSystemTime(Date.parse(WED_10) - 3 * 3_600_000);
    expect((await json(await view(c, client))).can).toMatchObject({ cancel: false, move: false });
    expect((await act(c, client, 'cancel')).status).toBe(409);
    expect((await json(await view(c, owner))).can.cancel).toBe(true); // the owner still can

    vi.setSystemTime(NOW);
    await book(c, { type: FREE.slug, start: THU_10, email: 'bea@example.com' });
    const pending = link('owner');
    vi.setSystemTime(Date.parse(THU_10) + 60_000);
    expect(await json(await view(c, pending))).toMatchObject({ status: 'expired', can: { confirm: false } });
  });
});

describe('a paid session', () => {
  it('holds the time, then confirms it when Stripe says the payment arrived', async () => {
    const c = setup();
    const res = await book(c, { type: PAID.slug, start: WED_10 });
    expect(await json(res)).toEqual({ url: 'https://checkout.stripe.test/pay' });
    expect(emails()).toHaveLength(0);
    expect(await slots(c, PAID.slug)).not.toContain(WED_10);

    const { results } = await c.DB.prepare('SELECT id, stripe_session_id, status FROM bookings').all<Record<string, string>>();
    const { id, stripe_session_id: sessionId } = results[0];
    expect(results[0].status).toBe('held');

    expect((await deliver(c, 'checkout.session.completed', paidSession(sessionId, id), 'evt_1')).status).toBe(200);
    expect(await getBookingBySession(c.DB, sessionId)).toMatchObject({ status: 'confirmed', amountCents: 7500, paymentIntentId: 'pi_bk' });
    expect(emails()).toEqual([
      expect.stringMatching(/to=ada@example\.com subject="Your consultation is confirmed.*attachments=consultation\.ics/),
      expect.stringMatching(/to=owner@example\.com subject="Booked: Schedule a Booking.*\$75\.00" attachments=consultation\.ics/),
    ]);

    // A second delivery of the same payment, under a new event id, sends nothing more.
    await deliver(c, 'checkout.session.async_payment_succeeded', paidSession(sessionId, id), 'evt_2');
    expect(emails()).toHaveLength(2);
    expect((await json(await view(c, link('client')))).paid).toBe(true);
  });

  it('frees the time when the Checkout page expires unpaid', async () => {
    const c = setup();
    await book(c, { type: PAID.slug, start: WED_10 });
    const row = (await c.DB.prepare('SELECT id, stripe_session_id FROM bookings').first<Record<string, string>>())!;
    await deliver(c, 'checkout.session.expired', paidSession(row.stripe_session_id, row.id, { payment_status: 'unpaid', status: 'expired' }), 'evt_1');
    expect(await slots(c, PAID.slug)).toContain(WED_10);
    expect(emails()).toHaveLength(0);
  });

  it('lets go of a hold nobody paid for, and tells the owner if the money then arrives too late', async () => {
    const c = setup();
    await book(c, { type: PAID.slug, start: WED_10 });
    const row = (await c.DB.prepare('SELECT id, stripe_session_id FROM bookings').first<Record<string, string>>())!;

    vi.setSystemTime(NOW + 40 * 60_000); // past the 30-minute hold
    expect(await slots(c, PAID.slug)).toContain(WED_10);
    expect(await json(await book(c, { type: FREE.slug, start: WED_10, email: 'bea@example.com' }, '5.6.7.8'))).toEqual({ requested: true });

    log.mockClear();
    await deliver(c, 'checkout.session.completed', paidSession(row.stripe_session_id, row.id), 'evt_1');
    expect(await getBookingBySession(c.DB, row.stripe_session_id)).toMatchObject({ status: 'expired', amountCents: 7500 });
    expect(emails()).toEqual([
      expect.stringContaining('to=owner@example.com subject="Action needed: paid booking'),
      expect.stringContaining('to=ada@example.com subject="About your consultation booking"'),
    ]);
    await deliver(c, 'checkout.session.completed', paidSession(row.stripe_session_id, row.id), 'evt_2');
    expect(emails()).toHaveLength(2);
  });

  it('confirms a late payment when the time is still free', async () => {
    const c = setup();
    await book(c, { type: PAID.slug, start: WED_10 });
    const row = (await c.DB.prepare('SELECT id, stripe_session_id FROM bookings').first<Record<string, string>>())!;
    vi.setSystemTime(NOW + 40 * 60_000);
    await slots(c, PAID.slug); // any visit lets go of the stale hold
    await deliver(c, 'checkout.session.completed', paidSession(row.stripe_session_id, row.id), 'evt_1');
    expect(await getBookingBySession(c.DB, row.stripe_session_id)).toMatchObject({ status: 'confirmed' });
  });
});

describe('guards', () => {
  it('gives a time to the first person only, including times that overlap it', async () => {
    const c = setup();
    expect((await book(c, { type: PAID.slug, start: WED_10 })).status).toBe(200);
    expect((await book(c, { type: PAID.slug, start: WED_10, email: 'bea@example.com' })).status).toBe(409);
    expect((await book(c, { type: FREE.slug, start: WED_1030, email: 'bea@example.com' })).status).toBe(409);
    expect((await book(c, { type: FREE.slug, start: WED_1130, email: 'bea@example.com' })).status).toBe(200);
  });

  it('refuses times that are not open, bad input and bots', async () => {
    const c = setup();
    expect((await book(c, { type: FREE.slug, start: '2027-01-04T18:00:00.000Z' })).status).toBe(409); // Monday
    expect((await book(c, { type: FREE.slug, start: '2027-01-05T17:30:00.000Z' })).status).toBe(409); // inside the notice period
    expect((await book(c, { type: 'nope', start: WED_10 })).status).toBe(400);
    expect((await book(c, { type: FREE.slug, start: 'tomorrow' })).status).toBe(400);
    expect((await book(c, { type: FREE.slug, start: WED_10, email: 'nope' })).status).toBe(400);
    expect(await json(await book(c, { type: FREE.slug, start: WED_10, website: 'http://spam.test' }))).toEqual({ requested: true });
    expect(await slots(c, FREE.slug)).toContain(WED_10);
    expect(emails()).toHaveLength(0);
  });

  it('limits how many sessions one person can keep at once', async () => {
    const c = setup();
    expect((await book(c, { type: FREE.slug, start: WED_10 })).status).toBe(200);
    expect((await book(c, { type: FREE.slug, start: THU_10 })).status).toBe(200);
    const third = await book(c, { type: FREE.slug, start: '2027-01-08T18:00:00.000Z' });
    expect(third.status).toBe(409);
    expect((await json(third)).error).toMatch(/already have sessions booked/);
  });

  it('is unavailable until it is set up, and rejects links it did not sign', async () => {
    const c = setup();
    const bare = { runtime: { env: { DB: c.DB } } };
    const request = () => new Request('http://localhost/api/booking/hold', { method: 'POST', body: JSON.stringify({ type: FREE.slug, start: WED_10, name: 'A', email: 'a@example.com' }) });
    expect(((await hold({ request: request(), locals: bare } as never)) as Response).status).toBe(503);
    const noOwner = { runtime: { env: { DB: c.DB, SIGNING_SECRET: SECRET } } };
    expect(((await hold({ request: request(), locals: noOwner } as never)) as Response).status).toBe(503);
    expect((await view(c, 'not-a-token')).status).toBe(404);
    expect((await act(c, 'not-a-token', 'cancel')).status).toBe(404);
  });
});

describe('the background job', () => {
  it('sends one reminder a day ahead, and none for a session booked moments ago', async () => {
    const c = setup();
    const env = parseEnv(c.env, { dev: true });
    await book(c, { type: FREE.slug, start: WED_10 });
    await act(c, link('owner'), 'confirm');
    log.mockClear();

    expect(await runBookingJobs(env, NOW + 3_600_000)).toEqual({ expired: 0, reminded: 0 }); // 48 hours ahead
    const dayBefore = Date.parse(WED_10) - 23 * 3_600_000;
    expect(await runBookingJobs(env, dayBefore)).toEqual({ expired: 0, reminded: 1 });
    expect(emails()).toEqual([expect.stringContaining('to=ada@example.com subject="Reminder: your consultation is')]);
    expect(await runBookingJobs(env, dayBefore + 600_000)).toEqual({ expired: 0, reminded: 0 });

    // Booked for tomorrow only an hour ago: the confirmation was reminder enough.
    await c.DB.prepare(
      `INSERT INTO bookings (id, type_slug, start_utc, end_utc, status, name, email, created_at)
       VALUES ('bk_late', ?, ?, ?, 'confirmed', 'Bea', 'bea@example.com', ?)`
    ).bind(FREE.slug, THU_10, '2027-01-07T18:20:00.000Z', new Date(Date.parse(THU_10) - 23 * 3_600_000).toISOString()).run();
    expect((await runBookingJobs(env, Date.parse(THU_10) - 22 * 3_600_000)).reminded).toBe(0);
  });
});
