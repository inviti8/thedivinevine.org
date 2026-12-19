// Requests pass straight through. This file exists because it is loaded once by
// the running server, which makes it the place to start background jobs.
import { defineMiddleware } from 'astro:middleware';
import { startBackupSchedule } from '~/lib/backup';
import { startBookingJobs } from '~/lib/booking';
import { serverDb, serverSettings } from '~/lib/env';

// Production only, so neither `astro dev` nor the build starts timers.
if (import.meta.env.PROD) {
  startBackupSchedule(serverDb); // does nothing unless a backup bucket is configured
  startBookingJobs(serverSettings); // expires unpaid holds, sends 24-hour reminders
}

export const onRequest = defineMiddleware((_context, next) => next());
