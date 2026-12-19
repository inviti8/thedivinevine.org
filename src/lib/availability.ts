// Which consultation times can be booked (DESIGN.md §7):
//
//   open = weekly hours − existing bookings (with a gap around each)
//          − busy times from the owner's calendar − blocked dates
//          − anything sooner than the notice period or beyond the horizon
//
// Pure: everything it needs is passed in, so it is tested without a database or a clock.
import type { BookingConfig, ConsultationType } from './site-config';
import { addDays, localDate, weekdayOf, zonedToUtc } from './tz';

/** A span of time in ms since the epoch; `end` is not included. */
export interface Interval {
  start: number;
  end: number;
}

export interface SlotQuery {
  config: BookingConfig;
  type: Pick<ConsultationType, 'durationMin'>;
  /** Only slots starting in [from, to) are returned. */
  from: number;
  to: number;
  now: number;
  /** Active bookings. The configured gap is kept clear on both sides of each. */
  booked: Interval[];
  /** Busy times from the owner's calendar. No extra gap. */
  busy: Interval[];
  /** YYYY-MM-DD dates, in the booking time zone, with no appointments at all. */
  blockedDates?: Set<string>;
}

const MINUTE = 60_000;

/** Start times (ms) that can be booked, earliest first. */
export function openSlots(q: SlotQuery): number[] {
  const { config } = q;
  const tz = config.timezone;
  const duration = q.type.durationMin * MINUTE;
  const gap = config.bufferMin * MINUTE;
  const earliest = Math.max(q.from, q.now + config.minNoticeHours * 3_600_000);
  const latest = Math.min(q.to, q.now + config.horizonDays * 86_400_000);
  if (earliest >= latest) return [];

  const slots: number[] = [];
  // A day early and a day late, so a range that crosses midnight in another zone is covered.
  const lastDate = addDays(localDate(tz, latest), 1);
  for (let date = addDays(localDate(tz, earliest), -1); date <= lastDate; date = addDays(date, 1)) {
    if (q.blockedDates?.has(date)) continue;
    const [year, month, day] = date.split('-').map(Number);
    for (const [open, close] of config.weeklyHours[weekdayOf(date)] ?? []) {
      const closeMin = minutes(close);
      for (let at = minutes(open); at + q.type.durationMin <= closeMin; at += config.slotIntervalMin) {
        const start = zonedToUtc(tz, { year, month, day, hour: Math.floor(at / 60), minute: at % 60 });
        if (start === null || start < earliest || start >= latest) continue;
        const end = start + duration;
        if (q.booked.some((b) => start < b.end + gap && end > b.start - gap)) continue;
        if (q.busy.some((b) => start < b.end && end > b.start)) continue;
        slots.push(start);
      }
    }
  }
  return slots.sort((a, b) => a - b);
}

/** Whether one exact start time can be booked right now. */
export function isOpen(q: Omit<SlotQuery, 'from' | 'to'>, start: number): boolean {
  return openSlots({ ...q, from: start, to: start + 1 }).includes(start);
}

function minutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}
