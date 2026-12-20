// POST /api/contact against the in-memory database. Emails are logged, not sent (debug mode).
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { POST } from '~/pages/api/contact';
import { createTestDb } from './db';

const VALID = { name: 'Ada', email: 'Ada@Example.com', message: 'Do you ship to Oregon?' };

function post(body: unknown, env: Record<string, unknown>) {
  const request = new Request('http://localhost/api/contact', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'fly-client-ip': '1.2.3.4' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return POST({ request, locals: { runtime: { env } } } as never) as Promise<Response>;
}

let log: MockInstance<typeof console.log>;
const emails = () => log.mock.calls.map(([l]) => String(l)).filter((l) => l.startsWith('[email:debug]'));

beforeEach(() => {
  log = vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('POST /api/contact', () => {
  it('emails the owner', async () => {
    const env = { DB: createTestDb(), OWNER_EMAIL: 'owner@example.com' };
    const res = await post(VALID, env);
    expect(res.status).toBe(200);
    expect(emails()).toEqual([expect.stringContaining('to=owner@example.com subject="Contact form: Ada"')]);
  });

  it('rejects missing or invalid fields', async () => {
    const env = { DB: createTestDb(), OWNER_EMAIL: 'owner@example.com' };
    expect((await post({ ...VALID, email: 'nope' }, env)).status).toBe(400);
    expect((await post({ ...VALID, message: '   ' }, env)).status).toBe(400);
    expect((await post('not json', env)).status).toBe(400);
    expect(emails()).toHaveLength(0);
  });

  it('pretends to accept a bot and sends nothing', async () => {
    const env = { DB: createTestDb(), OWNER_EMAIL: 'owner@example.com' };
    expect((await post({ ...VALID, website: 'http://spam.test' }, env)).status).toBe(200);
    expect(emails()).toHaveLength(0);
  });

  it('limits one visitor to five messages an hour', async () => {
    const env = { DB: createTestDb(), OWNER_EMAIL: 'owner@example.com' };
    for (let i = 0; i < 5; i++) expect((await post(VALID, env)).status).toBe(200);
    expect((await post(VALID, env)).status).toBe(429);
    expect(emails()).toHaveLength(5);
  });

  it('is unavailable until the owner address is set', async () => {
    expect((await post(VALID, { DB: createTestDb() })).status).toBe(503);
  });
});
