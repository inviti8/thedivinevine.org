// Liveness check: the server runs, settings parse and the database answers. Fly calls this (fly.toml).
import type { APIRoute } from 'astro';
import { lastBackupDay } from '~/lib/backup';
import { feedProblem } from '~/lib/calendar-feed';
import { getEnv } from '~/lib/env';

export const prerender = false;

export const GET: APIRoute = async ({ locals }) => {
  const env = getEnv(locals);
  const row = await env.db.prepare('SELECT count(*) AS n FROM schema_migrations').first<{ n: number }>();
  return Response.json(
    {
      ok: true,
      migrations: row?.n ?? 0,
      // The most recent day (UTC) a database backup was uploaded, or null.
      lastBackup: await lastBackupDay(env.db),
      // The owner's "Unavailable" calendar: 'not set', 'ok', or 'failing' since the last attempt to read it.
      calendar: !env.ownerIcsUrls.length ? 'not set' : feedProblem() ? 'failing' : 'ok',
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
};
