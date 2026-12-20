// The rules for the owner-editable settings files (src/data/*.json), shared by
// the site (src/lib/site-config.ts) and the owner editor app (editor/).
// Functions of `z` for the same reason as ./content.ts.
import type { z as Zod } from 'zod';

type Z = typeof Zod;

export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;

export const bookingSchema = (z: Z) => {
  const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'expected HH:MM (24h)');
  const weekday = z.enum(WEEKDAYS);
  const meeting = z.object({
    format: z.enum(['video', 'phone', 'in-person']),
    url: z.url().or(z.literal('')),
    note: z.string(),
  });
  return z.object({
    timezone: z.string(),
    // A day that is left out is a closed day.
    weeklyHours: z.partialRecord(weekday, z.array(z.tuple([hhmm, hhmm]))),
    slotIntervalMin: z.number().int().positive(),
    bufferMin: z.number().int().nonnegative(),
    minNoticeHours: z.number().nonnegative(),
    horizonDays: z.number().int().positive(),
    holdMinutes: z.number().int().positive(),
    meeting,
    types: z
      .array(
        z.object({
          slug: z.string().regex(/^[a-z0-9-]+$/),
          name: z.string(),
          mode: z.enum(['paid', 'request']),
          durationMin: z.number().int().positive(),
          priceUsd: z.number().nonnegative(),
          description: z.string(),
          meeting: meeting.optional(),
        })
      )
      .min(1)
      .refine((types) => types.every((t) => t.mode !== 'paid' || t.priceUsd > 0), 'paid types need priceUsd > 0'),
  });
};

export const shopSchema = (z: Z) =>
  z.object({
    allowedCountries: z.array(z.string().length(2)).min(1),
    maxQuantityPerItem: z.number().int().positive(),
    freeShippingThresholdUsd: z.number().nonnegative(),
    shippingOptions: z
      .array(
        z.object({
          id: z.string(),
          name: z.string(),
          amountUsd: z.number().nonnegative(),
          minDays: z.number().int().positive(),
          maxDays: z.number().int().positive(),
          freeOverThreshold: z.boolean(),
        })
      )
      .min(1),
  });
