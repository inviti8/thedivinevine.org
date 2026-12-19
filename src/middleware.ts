// Requests pass straight through. This file exists because it is loaded once by
// the running server, which makes it the place to start background jobs.
import { defineMiddleware } from 'astro:middleware';
import { startBackupSchedule } from '~/lib/backup';
import { serverDb } from '~/lib/env';

// Production only, and only where a backup bucket is configured, so neither
// `astro dev` nor the build starts timers.
if (import.meta.env.PROD) startBackupSchedule(serverDb);

export const onRequest = defineMiddleware((_context, next) => next());
