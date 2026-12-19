// Nightly database backups to a storage bucket (docs/OPERATIONS.md "Backups").
// The volume is one disk on one machine, so a copy has to live somewhere else.
//
// Object names repeat, so old copies are replaced without any clean-up job:
//   daily/DD.db.gz        the last copy taken on that day of the month (about a month of history)
//   monthly/YYYY-MM.db.gz the last copy taken in that month (kept for good)
import { readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { Db } from './db';
import { putObject, type S3Config } from './s3';

/** The settings `fly storage create` puts on the app; null when backups aren't set up. */
export function backupConfig(env: Record<string, string | undefined> = process.env): S3Config | null {
  const { AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_ENDPOINT_URL_S3, BUCKET_NAME } = env;
  if (!AWS_ACCESS_KEY_ID || !AWS_SECRET_ACCESS_KEY || !AWS_ENDPOINT_URL_S3 || !BUCKET_NAME) return null;
  return {
    endpoint: AWS_ENDPOINT_URL_S3,
    region: env.AWS_REGION || 'auto',
    bucket: BUCKET_NAME,
    accessKeyId: AWS_ACCESS_KEY_ID,
    secretAccessKey: AWS_SECRET_ACCESS_KEY,
  };
}

type Upload = (cfg: S3Config, key: string, body: Uint8Array, contentType: string) => Promise<void>;

const dayOf = (d: Date) => d.toISOString().slice(0, 10);

export async function lastBackupDay(db: Db): Promise<string | null> {
  return db.prepare('SELECT max(day) AS day FROM backup_log').first<string>('day');
}

/** Snapshots the database, uploads it, and records the day. */
export async function runBackup(db: Db, cfg: S3Config, now = new Date(), upload: Upload = putObject) {
  const day = dayOf(now);
  const snapshot = join(tmpdir(), `vine-backup-${now.getTime()}.db`);
  let body: Uint8Array;
  try {
    // A consistent copy even while the server is writing.
    await db.prepare('VACUUM INTO ?').bind(snapshot).run();
    body = gzipSync(readFileSync(snapshot));
  } finally {
    rmSync(snapshot, { force: true });
  }

  const key = `daily/${day.slice(8)}.db.gz`;
  await upload(cfg, key, body, 'application/gzip');
  await upload(cfg, `monthly/${day.slice(0, 7)}.db.gz`, body, 'application/gzip');

  await db
    .prepare(
      `INSERT INTO backup_log (day, key, bytes) VALUES (?, ?, ?)
       ON CONFLICT(day) DO UPDATE SET key = excluded.key, bytes = excluded.bytes, at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`
    )
    .bind(day, key, body.byteLength)
    .run();
  return { day, key, bytes: body.byteLength };
}

/** Runs a backup unless one was already taken today (UTC). Returns what it did. */
export async function backupIfDue(db: Db, cfg: S3Config, now = new Date(), upload: Upload = putObject) {
  if ((await lastBackupDay(db)) === dayOf(now)) return null;
  return runBackup(db, cfg, now, upload);
}

const CHECK_EVERY_MS = 60 * 60 * 1000;
const FIRST_CHECK_MS = 30 * 1000;
let started = false;

/**
 * Checks shortly after the server starts and then every hour, so a restart or
 * an outage at "backup time" can't make a day go missing. Restarting the server
 * is also the way to force a backup on a day that has none yet.
 */
export function startBackupSchedule(getDb: () => Db, cfg: S3Config | null = backupConfig()) {
  if (started || !cfg) return;
  started = true;
  const check = async () => {
    try {
      const done = await backupIfDue(getDb(), cfg);
      if (done) console.log(`[backup] uploaded ${done.key} (${done.bytes} bytes) for ${done.day}`);
    } catch (err) {
      console.error('[backup] failed:', err);
    }
  };
  // unref: the timers must never keep a finished process (such as the build) alive.
  setTimeout(check, FIRST_CHECK_MS).unref();
  setInterval(check, CHECK_EVERY_MS).unref();
}
