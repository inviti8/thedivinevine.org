import { describe, expect, it } from 'vitest';
import { createTestDb } from '~/test/d1';
import { clientIp, emailField, isBot, withinRateLimit } from './forms';

const HOUR = { limit: 2, windowSeconds: 3600 };
const NOW = Date.UTC(2026, 11, 18, 12, 10);

describe('withinRateLimit', () => {
  it('allows up to the limit, then refuses', async () => {
    const db = createTestDb();
    expect(await withinRateLimit(db, 'contact', '1.2.3.4', HOUR, NOW)).toBe(true);
    expect(await withinRateLimit(db, 'contact', '1.2.3.4', HOUR, NOW)).toBe(true);
    expect(await withinRateLimit(db, 'contact', '1.2.3.4', HOUR, NOW)).toBe(false);
  });

  it('counts each bucket and visitor separately', async () => {
    const db = createTestDb();
    for (let i = 0; i < 3; i++) await withinRateLimit(db, 'contact', '1.2.3.4', HOUR, NOW);
    expect(await withinRateLimit(db, 'contact', '5.6.7.8', HOUR, NOW)).toBe(true);
    expect(await withinRateLimit(db, 'newsletter', '1.2.3.4', HOUR, NOW)).toBe(true);
  });

  it('starts fresh in the next window and clears finished ones', async () => {
    const db = createTestDb();
    for (let i = 0; i < 3; i++) await withinRateLimit(db, 'contact', '1.2.3.4', HOUR, NOW);
    expect(await withinRateLimit(db, 'contact', '1.2.3.4', HOUR, NOW + 3600_000)).toBe(true);
    expect(await db.prepare('SELECT COUNT(*) AS n FROM rate_limits').first('n')).toBe(1);
  });
});

describe('form helpers', () => {
  it('normalizes and validates email addresses', () => {
    expect(emailField.parse('  Ada@Example.COM ')).toBe('ada@example.com');
    expect(emailField.safeParse('not-an-email').success).toBe(false);
    expect(emailField.safeParse(`${'a'.repeat(250)}@b.co`).success).toBe(false);
  });

  it('spots a filled honeypot', () => {
    expect(isBot({ email: 'a@b.co', website: 'http://spam.test' })).toBe(true);
    expect(isBot({ email: 'a@b.co', website: '' })).toBe(false);
    expect(isBot({ email: 'a@b.co' })).toBe(false);
    expect(isBot(null)).toBe(false);
  });

  it('reads the visitor address from Cloudflare, with a local fallback', () => {
    expect(clientIp(new Request('http://x.test', { headers: { 'cf-connecting-ip': '1.2.3.4' } }))).toBe('1.2.3.4');
    expect(clientIp(new Request('http://x.test'))).toBe('local');
  });
});
