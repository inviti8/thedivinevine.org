import { describe, expect, it } from 'vitest';
import { CONNECTIONS, changedOn, generateSecret, tidy } from './connections';

const of = (name: string) => CONNECTIONS.find((c) => c.name === name)!;

describe('the site settings the editor can replace', () => {
  it('are exactly the ones the Rust side allows', async () => {
    const { readFileSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const rust = readFileSync(fileURLToPath(new URL('../../src-tauri/src/fly.rs', import.meta.url)), 'utf8');
    const allowed = [...rust.slice(rust.indexOf('pub const SETTINGS'), rust.indexOf('];', rust.indexOf('pub const SETTINGS'))).matchAll(/"([A-Z_]+)"/g)].map((m) => m[1]);
    expect(CONNECTIONS.map((c) => c.name).sort()).toEqual(allowed.sort());
  });

  it('tell a Stripe secret key from the other things on Stripe’s pages', () => {
    const key = of('STRIPE_SECRET_KEY');
    expect(key.check('sk_live_' + 'a1B2'.repeat(6))).toBeNull();
    expect(key.check('rk_live_' + 'a1B2'.repeat(6))).toBeNull();
    expect(key.check('pk_live_' + 'a1B2'.repeat(6))).toMatch(/publishable/);
    expect(key.check('whsec_' + 'a1B2'.repeat(6))).toMatch(/webhook/);
    expect(key.check('hello')).toMatch(/sk_live_/);
    expect(key.caution!('sk_test_' + 'a1B2'.repeat(6))).toMatch(/sandbox/);
    expect(key.caution!('sk_live_' + 'a1B2'.repeat(6))).toBeNull();
  });

  it('check the other values for their shape', () => {
    expect(of('STRIPE_WEBHOOK_SECRET').check('whsec_' + 'a1B2'.repeat(6))).toBeNull();
    expect(of('STRIPE_WEBHOOK_SECRET').check('sk_live_' + 'a1B2'.repeat(6))).not.toBeNull();
    expect(of('FORWARD_EMAIL_PASSWORD').check('abcDEF123456')).toBeNull();
    expect(of('FORWARD_EMAIL_PASSWORD').check('abc def 123456')).not.toBeNull();
    expect(of('OWNER_EMAIL').check('owner@example.com')).toBeNull();
    expect(of('OWNER_EMAIL').check('owner')).not.toBeNull();
    expect(of('EMAIL_FROM').check('orders@example.com')).toBeNull();
    expect(of('OWNER_ICS_URL').check('webcal://p01-caldav.icloud.com/published/2/abc')).toBeNull();
    expect(of('OWNER_ICS_URL').check('p01-caldav.icloud.com')).not.toBeNull();
    expect(of('SIGNING_SECRET').check('short')).not.toBeNull();
  });

  it('never word a message so that it repeats the value', () => {
    const value = 'zzSECRETzz' + 'x'.repeat(30);
    for (const c of CONNECTIONS) {
      expect(c.check(value) ?? '').not.toContain('zzSECRETzz');
      expect(c.caution?.(value) ?? '').not.toContain('zzSECRETzz');
    }
  });

  it('make a signing value that is long, plain and different each time', () => {
    const a = generateSecret();
    const b = generateSecret();
    expect(a).toMatch(/^[A-Za-z0-9_-]{64}$/);
    expect(a).not.toBe(b);
    expect(of('SIGNING_SECRET').check(a)).toBeNull();
  });

  it('tidy a pasted value and show dates plainly', () => {
    expect(tidy('  sk_live_abc\n')).toBe('sk_live_abc');
    expect(changedOn('2026-12-19T09:42:14Z')).toBe('19 December 2026');
    expect(changedOn(null)).toBeNull();
    expect(changedOn('nonsense')).toBeNull();
  });
});
