// The owner's "Unavailable" calendar (DESIGN.md §7): a published iCalendar feed
// whose events are times that can't be booked. Fetched from OWNER_ICS_URL and
// cached for a few minutes.
//
// Times are read as wall-clock values and converted with the platform's zone
// data, not the feed's own VTIMEZONE blocks, which calendars write inconsistently.
import ICAL from 'ical.js';
import type { Interval } from './availability';
import { addDays, isTimeZone, startOfDay, zonedToUtc } from './tz';

const MAX_OCCURRENCES = 3000;

type Time = InstanceType<typeof ICAL.Time>;

function toMs(time: Time, fallbackTz: string, tzid: string | null): number | null {
  if (time.isDate) {
    const pad = (n: number) => String(n).padStart(2, '0');
    return startOfDay(fallbackTz, `${time.year}-${pad(time.month)}-${pad(time.day)}`);
  }
  if (time.zone === ICAL.Timezone.utcTimezone) {
    return Date.UTC(time.year, time.month - 1, time.day, time.hour, time.minute, time.second);
  }
  const tz = tzid && isTimeZone(tzid) ? tzid : fallbackTz;
  const wall = { year: time.year, month: time.month, day: time.day, hour: time.hour, minute: time.minute };
  // A time in the hour that clocks skip: use the moment the clocks jump to.
  return zonedToUtc(tz, wall) ?? zonedToUtc(tz, { ...wall, hour: wall.hour + 1 });
}

/**
 * The busy times in an iCalendar text that touch [from, to). All-day events block
 * whole days in `ownerTz`. Events marked free ("transparent") or cancelled are skipped.
 */
export function busyTimes(icsText: string, ownerTz: string, from: number, to: number): Interval[] {
  const root = new ICAL.Component(ICAL.parse(icsText));
  const byUid = new Map<string, InstanceType<typeof ICAL.Component>[]>();
  for (const vevent of root.getAllSubcomponents('vevent')) {
    const uid = String(vevent.getFirstPropertyValue('uid') ?? Math.random());
    byUid.set(uid, [...(byUid.get(uid) ?? []), vevent]);
  }

  const out: Interval[] = [];
  const add = (start: Time, end: Time, tzid: string | null) => {
    const s = toMs(start, ownerTz, tzid);
    let e = toMs(end, ownerTz, tzid);
    if (s === null || e === null) return;
    // A one-day all-day event with no end still blocks its day.
    if (e <= s) e = start.isDate ? startOfDay(ownerTz, addDays(new Date(s + 43_200_000).toISOString().slice(0, 10), 1)) : s + 60_000;
    if (s < to && e > from) out.push({ start: s, end: e });
  };
  const skipped = (vevent: InstanceType<typeof ICAL.Component>) =>
    String(vevent.getFirstPropertyValue('status') ?? '').toUpperCase() === 'CANCELLED' ||
    String(vevent.getFirstPropertyValue('transp') ?? '').toUpperCase() === 'TRANSPARENT';
  const tzidOf = (vevent: InstanceType<typeof ICAL.Component>) => {
    const p = vevent.getFirstProperty('dtstart')?.getParameter('tzid');
    return typeof p === 'string' ? p : null;
  };

  for (const vevents of byUid.values()) {
    const main = vevents.find((v) => !v.hasProperty('recurrence-id'));
    const changed = vevents.filter((v) => v.hasProperty('recurrence-id'));
    if (!main) {
      // Changed occurrences whose series isn't in the feed: each stands alone.
      for (const v of changed) {
        if (skipped(v)) continue;
        const e = new ICAL.Event(v);
        add(e.startDate, e.endDate, tzidOf(v));
      }
      continue;
    }
    const event = new ICAL.Event(main);
    for (const v of changed) event.relateException(new ICAL.Event(v));

    if (!event.isRecurring()) {
      if (!skipped(main)) add(event.startDate, event.endDate, tzidOf(main));
      continue;
    }
    const iterator = event.iterator();
    for (let n = 0; n < MAX_OCCURRENCES; n++) {
      const next = iterator.next();
      if (!next) break;
      const occurrence = event.getOccurrenceDetails(next);
      const source = occurrence.item.component;
      const startMs = toMs(occurrence.startDate, ownerTz, tzidOf(source));
      if (startMs !== null && startMs >= to) break;
      if (!skipped(source)) add(occurrence.startDate, occurrence.endDate, tzidOf(source));
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

// ── Fetching ────────────────────────────────────────────────────────────────

const FRESH_MS = 5 * 60_000;
/** A feed that can't be fetched is trusted this long before it is given up on. */
const STALE_MS = 24 * 3_600_000;
const FETCH_TIMEOUT_MS = 8000;

const cache = new Map<string, { text: string; at: number }>();
let lastProblem: string | null = null;

/** The most recent failure to read a feed, cleared by the next success. For the health check. */
export const feedProblem = () => lastProblem;

export type Fetcher = (url: string) => Promise<string>;

const download: Fetcher = async (url) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), headers: { accept: 'text/calendar' } });
  if (!res.ok) throw new Error(`calendar feed answered ${res.status}`);
  return res.text();
};

export interface FeedResult {
  busy: Interval[];
  /** False when a feed could not be read and there was no recent copy: the busy times are incomplete. */
  complete: boolean;
}

/**
 * Busy times from every feed. A feed that fails falls back to its last good copy
 * for up to a day; after that its events are left out and `complete` is false,
 * so bookings keep working and the problem is reported (see docs/OPERATIONS.md).
 */
export async function ownerBusyTimes(
  urls: string[],
  ownerTz: string,
  from: number,
  to: number,
  now = Date.now(),
  fetcher: Fetcher = download
): Promise<FeedResult> {
  let complete = true;
  const busy: Interval[] = [];
  for (const url of urls) {
    let entry = cache.get(url);
    if (!entry || now - entry.at > FRESH_MS) {
      try {
        const text = await fetcher(url);
        busyTimes(text, ownerTz, now, now + 1); // make sure it parses before trusting it
        entry = { text, at: now };
        cache.set(url, entry);
        lastProblem = null;
      } catch (err) {
        lastProblem = err instanceof Error ? err.message : String(err);
        console.error('[booking] the owner calendar feed could not be read:', lastProblem);
        if (!entry || now - entry.at > STALE_MS) {
          complete = false;
          continue;
        }
      }
    }
    busy.push(...busyTimes(entry.text, ownerTz, from, to));
  }
  return { busy, complete };
}

/** For tests. */
export const clearFeedCache = () => {
  cache.clear();
  lastProblem = null;
};
