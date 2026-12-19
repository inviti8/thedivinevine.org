// Liveness check: the server runs, settings parse and the database answers. Fly calls this (fly.toml).
import type { APIRoute } from 'astro';
import { getEnv } from '~/lib/env';

export const prerender = false;

export const GET: APIRoute = async ({ locals }) => {
  const env = getEnv(locals);
  const row = await env.db.prepare('SELECT count(*) AS n FROM schema_migrations').first<{ n: number }>();
  return Response.json(
    { ok: true, migrations: row?.n ?? 0 },
    { headers: { 'Cache-Control': 'no-store' } }
  );
};
