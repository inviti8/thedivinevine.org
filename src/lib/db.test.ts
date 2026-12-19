import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from './db';

let dir: string | null = null;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = null;
});

describe('openDatabase', () => {
  it('applies the migrations and answers queries', async () => {
    const db = openDatabase(':memory:');
    expect(await db.prepare('SELECT count(*) AS n FROM schema_migrations').first('n')).toBeGreaterThan(0);
    await db.prepare("INSERT INTO subscribers (email, status) VALUES (?, 'pending')").bind('a@b.co').run();
    expect(await db.prepare('SELECT status FROM subscribers WHERE email = ?').bind('a@b.co').first('status')).toBe('pending');
    expect((await db.prepare('SELECT email FROM subscribers').all()).results).toEqual([{ email: 'a@b.co' }]);
    expect((await db.prepare('DELETE FROM subscribers').run()).meta.changes).toBe(1);
    expect(await db.prepare('SELECT 1 FROM subscribers').first()).toBeNull();
    db.close();
  });

  it('creates the file and its folder, keeps data, and applies each migration once', async () => {
    dir = mkdtempSync(join(tmpdir(), 'vine-db-'));
    const path = join(dir, 'nested', 'site.db');

    const first = openDatabase(path);
    await first.prepare("INSERT INTO subscribers (email, status) VALUES ('a@b.co', 'confirmed')").run();
    const applied = await first.prepare('SELECT count(*) AS n FROM schema_migrations').first('n');
    first.close();

    // Reopening must not re-run 0001 (it would fail on "table already exists").
    const second = openDatabase(path);
    expect(await second.prepare('SELECT count(*) AS n FROM schema_migrations').first('n')).toBe(applied);
    expect(await second.prepare('SELECT status FROM subscribers').first('status')).toBe('confirmed');
    second.close();
  });

  it('rolls back a migration that fails and names it', () => {
    dir = mkdtempSync(join(tmpdir(), 'vine-db-'));
    const migrations = join(dir, 'migrations');
    mkdirSync(migrations);
    writeFileSync(join(migrations, '0001_ok.sql'), 'CREATE TABLE a (x);');
    writeFileSync(join(migrations, '0002_bad.sql'), 'CREATE TABLE b (x); THIS IS NOT SQL;');
    expect(() => openDatabase(':memory:', migrations)).toThrow(/0002_bad\.sql/);
  });
});
