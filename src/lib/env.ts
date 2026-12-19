// Server-side settings for src/pages/api/*. Values come from the server's
// environment (.env locally, `fly secrets` in production), never from the client bundle.
// Optional keys are null when unset so a feature can answer "unavailable"
// instead of the whole site failing (e.g. no Stripe key yet → no checkout).
import { existsSync } from 'node:fs';
import { getDb, type Db } from './db';

export interface RuntimeEnv {
  DB: Db;
  PUBLIC_SITE_URL?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  FORWARD_EMAIL_PASSWORD?: string;
  EMAIL_FROM?: string;
  OWNER_EMAIL?: string;
  OWNER_ICS_URL?: string;
  SIGNING_SECRET?: string;
  DEBUG?: string;
}

export interface ServerEnv {
  db: Db;
  siteUrl: string;
  stripeSecretKey: string | null;
  stripeWebhookSecret: string | null;
  /** Generated Forward Email password for the `emailFrom` mailbox. */
  forwardEmailPassword: string | null;
  emailFrom: string;
  ownerEmail: string | null;
  ownerIcsUrls: string[];
  signingSecret: string | null;
  /** Log emails instead of sending. Defaults to on in `astro dev`, off in production. */
  debug: boolean;
}

export class ConfigError extends Error {
  name = 'ConfigError';
}

const blank = (v: string | undefined) => (v && v.trim() ? v.trim() : null);

export function parseEnv(raw: RuntimeEnv, { dev }: { dev: boolean }): ServerEnv {
  if (!raw.DB) throw new ConfigError('The database is missing from the settings');

  const debug = raw.DEBUG ? raw.DEBUG === 'true' : dev;
  const stripeSecretKey = blank(raw.STRIPE_SECRET_KEY);
  const signingSecret = blank(raw.SIGNING_SECRET);

  // heavymeta's guard: a dev or debug run must never touch live money.
  // Restricted keys (rk_…) are preferred over secret keys (sk_…).
  if ((dev || debug) && stripeSecretKey && !/^(rk|sk)_test_/.test(stripeSecretKey)) {
    throw new ConfigError('Dev/DEBUG requires a Stripe test key (rk_test_… or sk_test_…)');
  }
  if (signingSecret && signingSecret.length < 32) {
    throw new ConfigError('SIGNING_SECRET must be at least 32 characters');
  }

  return {
    db: raw.DB,
    siteUrl: (blank(raw.PUBLIC_SITE_URL) ?? (dev ? 'http://localhost:4321' : 'https://thedivinevine.org')).replace(/\/$/, ''),
    stripeSecretKey,
    stripeWebhookSecret: blank(raw.STRIPE_WEBHOOK_SECRET),
    forwardEmailPassword: blank(raw.FORWARD_EMAIL_PASSWORD),
    emailFrom: blank(raw.EMAIL_FROM) ?? 'orders@thedivinevine.org',
    ownerEmail: blank(raw.OWNER_EMAIL),
    ownerIcsUrls: (raw.OWNER_ICS_URL ?? '')
      .split(',')
      .map((u) => u.trim().replace(/^webcal:\/\//, 'https://'))
      .filter(Boolean),
    signingSecret,
    debug,
  };
}

const DEFAULT_DATABASE_PATH = '.data/thedivinevine.db';
let envFileLoaded = false;

/** The server's own database connection (not for tests, which pass theirs in). */
export const serverDb = (): Db => getDb(process.env.DATABASE_PATH?.trim() || DEFAULT_DATABASE_PATH);

/** The real settings: the process environment plus the shared database connection. */
function serverEnv(): RuntimeEnv {
  // `astro dev` doesn't put .env into process.env, so load it here. Values already
  // in the environment win, and production has no .env file.
  if (!envFileLoaded) {
    envFileLoaded = true;
    if (existsSync('.env')) process.loadEnvFile('.env');
  }
  return { ...process.env, DB: serverDb() };
}

/** The server's settings outside a request, for background jobs. */
export const serverSettings = (): ServerEnv => parseEnv(serverEnv(), { dev: import.meta.env.DEV });

/** Tests pass their own settings in `locals.runtime.env`; the server leaves it unset. */
export function getEnv(locals: App.Locals): ServerEnv {
  return parseEnv(locals.runtime?.env ?? serverEnv(), { dev: import.meta.env.DEV });
}

/** Narrow an optional setting, failing loudly where a feature can't run without it. */
export function required<T>(value: T | null, name: string): T {
  if (value === null) throw new ConfigError(`${name} is not set`);
  return value;
}
