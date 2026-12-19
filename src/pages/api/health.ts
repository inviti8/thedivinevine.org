// Liveness check: the server runs, settings parse and the database answers. Fly calls this (fly.toml).
import type { APIRoute } from 'astro';
import { lastBackupDay } from '~/lib/backup';
import { getEnv } from '~/lib/env';

export const prerender = false;

export const GET: APIRoute = async ({ locals }) => {
  const env = getEnv(locals);
  const row = await env.db.prepare('SELECT count(*) AS n FROM schema_migrations').first<{ n: number }>();
  return Response.json(
    // lastBackup: the most recent day (UTC) a database backup was uploaded, or null.
    { ok: true, migrations: row?.n ?? 0, lastBackup: await lastBackupDay(env.db) },
    { headers: { 'Cache-Control': 'no-store' } }
  );
};
