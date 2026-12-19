// The site's database: one SQLite file, opened with Node's built-in driver
// (DESIGN.md §2 "Hosting"). The small promise-based interface is what the rest of
// the code was written against, so queries read the same as before the move off D1.
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

export interface Statement {
  bind(...values: unknown[]): Statement;
  /** The first row, or one column of it; null when there is none. */
  first<T = Record<string, unknown>>(column?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta: { changes: number } }>;
}

export interface Db {
  prepare(sql: string): Statement;
  close(): void;
}

const MEMORY = ':memory:';

/** Runs each migrations/*.sql file once, in name order, each in its own transaction. */
function migrate(sqlite: DatabaseSync, dir: string) {
  sqlite.exec(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
       name TEXT PRIMARY KEY,
       applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
     )`
  );
  const applied = new Set(sqlite.prepare('SELECT name FROM schema_migrations').all().map((r) => String(r.name)));
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    if (applied.has(file)) continue;
    sqlite.exec('BEGIN');
    try {
      sqlite.exec(readFileSync(resolve(dir, file), 'utf8'));
      sqlite.prepare('INSERT INTO schema_migrations (name) VALUES (?)').run(file);
      sqlite.exec('COMMIT');
    } catch (err) {
      sqlite.exec('ROLLBACK');
      throw new Error(`Migration ${file} failed: ${err instanceof Error ? err.message : err}`);
    }
  }
}

/** Opens (creating if needed) the database at `path` and brings its schema up to date. */
export function openDatabase(path: string, migrationsDir = resolve(process.cwd(), 'migrations')): Db {
  if (path !== MEMORY) mkdirSync(dirname(resolve(path)), { recursive: true });
  const sqlite = new DatabaseSync(path);
  if (path !== MEMORY) {
    // WAL lets a backup read the file while the server writes to it.
    sqlite.exec('PRAGMA journal_mode = WAL');
    sqlite.exec('PRAGMA busy_timeout = 5000');
  }
  migrate(sqlite, migrationsDir);

  const statement = (sql: string, params: SQLInputValue[] = []): Statement => ({
    bind: (...values) => statement(sql, values as SQLInputValue[]),
    async first<T>(column?: string) {
      const row = sqlite.prepare(sql).get(...params) as Record<string, unknown> | undefined;
      if (!row) return null;
      return (column ? row[column] : row) as T;
    },
    async all<T>() {
      return { results: sqlite.prepare(sql).all(...params) as T[] };
    },
    async run() {
      return { meta: { changes: Number(sqlite.prepare(sql).run(...params).changes) } };
    },
  });

  return { prepare: (sql) => statement(sql), close: () => sqlite.close() };
}

let shared: { path: string; db: Db } | null = null;

/** The server's one connection, opened on first use. */
export function getDb(path: string): Db {
  if (shared?.path !== path) {
    shared?.db.close();
    shared = { path, db: openDatabase(path) };
  }
  return shared.db;
}
