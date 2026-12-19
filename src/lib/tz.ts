// Time-zone arithmetic with the platform's own zone data (Intl), so there is no
// date library to keep up to date. Used by booking: hours are set in the owner's
// zone, stored in UTC and shown in the visitor's zone.

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    formatters.set(tz, f);
  }
  return f;
}

export interface WallTime { year: number; month: number; day: number; hour: number; minute: number }

/** The clock and calendar reading in `tz` at an instant. */
export function wallTime(tz: string, ms: number): WallTime {
  const p: Record<string, number> = {};
  for (const part of formatter(tz).formatToParts(new Date(ms))) {
    if (part.type !== 'literal') p[part.type] = Number(part.value);
  }
  return { year: p.year, month: p.month, day: p.day, hour: p.hour, minute: p.minute };
}

const asUtc = (w: WallTime) => Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute);

/**
 * The instant at which clocks in `tz` read this wall time, in ms. Null for a
 * time that never happens (the hour skipped when clocks go forward). A time that
 * happens twice (clocks going back) gives the first of the two.
 */
export function zonedToUtc(tz: string, w: WallTime): number | null {
  const wall = asUtc(w);
  // The zone's offset near that moment; two tries cover a change of offset in between.
  const candidates = new Set<number>();
  for (const probe of [wall - 86_400_000, wall, wall + 86_400_000]) {
    const offset = asUtc(wallTime(tz, probe)) - probe;
    candidates.add(wall - offset);
  }
  const matches = [...candidates].filter((ms) => asUtc(wallTime(tz, ms)) === wall).sort((a, b) => a - b);
  return matches.length ? matches[0] : null;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** YYYY-MM-DD in `tz` at an instant. */
export function localDate(tz: string, ms: number): string {
  const w = wallTime(tz, ms);
  return `${w.year}-${pad(w.month)}-${pad(w.day)}`;
}

/** A calendar date moved by whole days. */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

export function weekdayOf(date: string): (typeof WEEKDAYS)[number] {
  const [y, m, d] = date.split('-').map(Number);
  return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

/** The instant a calendar day starts in `tz` (midnight, or the first moment after it that exists). */
export function startOfDay(tz: string, date: string): number {
  const [year, month, day] = date.split('-').map(Number);
  for (let minute = 0; minute < 180; minute += 15) {
    const ms = zonedToUtc(tz, { year, month, day, hour: Math.floor(minute / 60), minute: minute % 60 });
    if (ms !== null) return ms;
  }
  return Date.UTC(year, month - 1, day);
}

export function isTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** "Tuesday, March 16, 2027 at 10:00 AM PDT" in `tz`. */
export function formatWhen(tz: string, ms: number): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: tz, weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
    hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  }).format(new Date(ms));
}
