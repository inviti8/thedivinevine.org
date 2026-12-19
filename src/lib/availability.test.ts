import { beforeEach, describe, expect, it } from 'vitest';
import { isOpen, openSlots, type SlotQuery } from './availability';
import { busyTimes, clearFeedCache, ownerBusyTimes } from './calendar-feed';
import { inviteIcs } from './invite';
import type { BookingConfig } from './site-config';
import { addDays, formatWhen, isTimeZone, localDate, startOfDay, weekdayOf, zonedToUtc } from './tz';

const LA = 'America/Los_Angeles';
const utc = (s: string) => Date.parse(s);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 16) + 'Z';

const config: BookingConfig = {
  timezone: LA,
  weeklyHours: { tue: [['10:00', '12:00']], wed: [['10:00', '11:00'], ['14:00', '15:00']] },
  slotIntervalMin: 30,
  bufferMin: 15,
  minNoticeHours: 24,
  horizonDays: 60,
  holdMinutes: 15,
  meeting: { format: 'video', url: '', note: '' },
  types: [{ slug: 'full', name: 'Full', mode: 'paid', durationMin: 60, priceUsd: 75, description: 'd' }],
};
const hour = { durationMin: 60 };
// Monday 4 January 2027, 09:00 in Los Angeles (winter: UTC−8).
const NOW = utc('2027-01-04T17:00:00Z');
const week = (over: Partial<SlotQuery> = {}): SlotQuery => ({
  config, type: hour, from: NOW, to: NOW + 7 * 86_400_000, now: NOW, booked: [], busy: [], ...over,
});

describe('time zones', () => {
  it('converts wall time to an instant on both sides of a clock change', () => {
    expect(iso(zonedToUtc(LA, { year: 2027, month: 3, day: 13, hour: 10, minute: 0 })!)).toBe('2027-03-13T18:00Z');
    expect(iso(zonedToUtc(LA, { year: 2027, month: 3, day: 14, hour: 10, minute: 0 })!)).toBe('2027-03-14T17:00Z');
    expect(iso(zonedToUtc(LA, { year: 2027, month: 11, day: 7, hour: 10, minute: 0 })!)).toBe('2027-11-07T18:00Z');
  });

  it('knows the hour that does not exist and takes the first of the hour that happens twice', () => {
    expect(zonedToUtc(LA, { year: 2027, month: 3, day: 14, hour: 2, minute: 30 })).toBeNull();
    expect(iso(zonedToUtc(LA, { year: 2027, month: 11, day: 7, hour: 1, minute: 30 })!)).toBe('2027-11-07T08:30Z');
  });

  it('handles dates', () => {
    expect(localDate(LA, utc('2027-01-05T07:59:00Z'))).toBe('2027-01-04');
    expect(localDate(LA, utc('2027-01-05T08:00:00Z'))).toBe('2027-01-05');
    expect(addDays('2027-02-28', 1)).toBe('2027-03-01');
    expect(weekdayOf('2027-01-05')).toBe('tue');
    expect(iso(startOfDay(LA, '2027-03-14'))).toBe('2027-03-14T08:00Z');
    expect(isTimeZone('Europe/Paris')).toBe(true);
    expect(isTimeZone('Mars/Olympus')).toBe(false);
    expect(formatWhen(LA, utc('2027-03-16T17:00:00Z'))).toBe('Tuesday, March 16, 2027 at 10:00 AM PDT');
  });
});

describe('open slots', () => {
  it('offers the weekly hours, at the slot interval, where the whole session fits', () => {
    // Tuesday 10–12 fits a one-hour session at 10:00, 10:30 and 11:00; Wednesday has two one-hour windows.
    expect(openSlots(week()).map(iso)).toEqual([
      '2027-01-05T18:00Z', '2027-01-05T18:30Z', '2027-01-05T19:00Z',
      '2027-01-06T18:00Z', '2027-01-06T22:00Z',
    ]);
    expect(openSlots(week({ type: { durationMin: 20 } })).filter((s) => iso(s).startsWith('2027-01-06')).map(iso)).toEqual([
      '2027-01-06T18:00Z', '2027-01-06T18:30Z', '2027-01-06T22:00Z', '2027-01-06T22:30Z',
    ]);
  });

  it('respects the notice period and the horizon', () => {
    // At Monday 10:30 LA, Tuesday 10:00 is less than 24 hours away.
    const later = NOW + 90 * 60_000;
    expect(openSlots(week({ now: later })).map(iso)[0]).toBe('2027-01-05T18:30Z');
    const far = openSlots(week({ to: NOW + 400 * 86_400_000 }));
    expect(far[far.length - 1]).toBeLessThan(NOW + 60 * 86_400_000);
    expect(openSlots(week({ now: NOW, from: NOW, to: NOW + 3_600_000 }))).toEqual([]);
  });

  it('keeps a gap around existing bookings', () => {
    // Booked Tuesday 10:00–11:00. With a 15-minute gap the next start is 11:15 at the earliest,
    // and the hour must end by 12:00, so nothing else fits on Tuesday.
    const booked = [{ start: utc('2027-01-05T18:00:00Z'), end: utc('2027-01-05T19:00:00Z') }];
    expect(openSlots(week({ booked })).map(iso)).toEqual(['2027-01-06T18:00Z', '2027-01-06T22:00Z']);
    // A 20-minute session can start at 11:30 (11:15 isn't on the half-hour grid).
    expect(openSlots(week({ booked, type: { durationMin: 20 } })).map(iso).slice(0, 2)).toEqual(['2027-01-05T19:30Z', '2027-01-06T18:00Z']);
    const noGap = { ...config, bufferMin: 0 };
    expect(openSlots(week({ booked, config: noGap })).map(iso)[0]).toBe('2027-01-05T19:00Z');
  });

  it('removes times the owner is busy, and whole blocked dates', () => {
    const busy = [{ start: utc('2027-01-05T18:45:00Z'), end: utc('2027-01-05T19:15:00Z') }];
    expect(openSlots(week({ busy })).map(iso)).toEqual(['2027-01-06T18:00Z', '2027-01-06T22:00Z']);
    expect(openSlots(week({ blockedDates: new Set(['2027-01-06']) })).map(iso)).toEqual([
      '2027-01-05T18:00Z', '2027-01-05T18:30Z', '2027-01-05T19:00Z',
    ]);
  });

  it('keeps 10:00 at 10:00 when the clocks change', () => {
    const spring = utc('2027-03-08T17:00:00Z'); // Monday before the change
    const slots = openSlots({ ...week(), now: spring, from: spring, to: spring + 9 * 86_400_000 }).map(iso);
    expect(slots).toContain('2027-03-09T18:00Z'); // Tuesday before: 10:00 PST
    expect(slots).toContain('2027-03-16T17:00Z'); // Tuesday after: 10:00 PDT
    expect(slots).not.toContain('2027-03-16T19:00Z'); // noon PDT: 11:00 by the old offset, and past the last start
  });

  it('checks one exact time', () => {
    const q = { config, type: hour, now: NOW, booked: [], busy: [] };
    expect(isOpen(q, utc('2027-01-05T18:30:00Z'))).toBe(true);
    expect(isOpen(q, utc('2027-01-05T18:15:00Z'))).toBe(false); // off the grid
    expect(isOpen(q, utc('2027-01-05T19:30:00Z'))).toBe(false); // would run past closing
    expect(isOpen(q, utc('2027-01-04T18:00:00Z'))).toBe(false); // a Monday
  });
});

const FEED = [
  'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Apple Inc.//iOS//EN',
  // Every Tuesday 10:00–11:00 Los Angeles time, from January, with one week skipped and one moved.
  'BEGIN:VEVENT', 'UID:weekly', 'DTSTART;TZID=America/Los_Angeles:20270105T100000', 'DTEND;TZID=America/Los_Angeles:20270105T110000',
  'RRULE:FREQ=WEEKLY', 'EXDATE;TZID=America/Los_Angeles:20270112T100000', 'SUMMARY:Class', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:weekly', 'RECURRENCE-ID;TZID=America/Los_Angeles:20270119T100000',
  'DTSTART;TZID=America/Los_Angeles:20270119T130000', 'DTEND;TZID=America/Los_Angeles:20270119T140000', 'SUMMARY:Class (moved)', 'END:VEVENT',
  // Away for two whole days.
  'BEGIN:VEVENT', 'UID:away', 'DTSTART;VALUE=DATE:20270106', 'DTEND;VALUE=DATE:20270108', 'SUMMARY:Away', 'END:VEVENT',
  // A UTC event, a cancelled one and one marked as free time.
  'BEGIN:VEVENT', 'UID:utc', 'DTSTART:20270108T200000Z', 'DTEND:20270108T210000Z', 'SUMMARY:Call', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:off', 'DTSTART:20270108T220000Z', 'DTEND:20270108T230000Z', 'STATUS:CANCELLED', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:free', 'DTSTART:20270108T230000Z', 'DTEND:20270108T233000Z', 'TRANSP:TRANSPARENT', 'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

describe("the owner's calendar feed", () => {
  beforeEach(clearFeedCache);
  const span = (from: string, to: string) => busyTimes(FEED, LA, utc(from), utc(to)).map((b) => `${iso(b.start)}–${iso(b.end)}`);

  it('reads single, all-day and repeating events', () => {
    expect(span('2027-01-04T00:00:00Z', '2027-01-21T00:00:00Z')).toEqual([
      '2027-01-05T18:00Z–2027-01-05T19:00Z', // first class
      '2027-01-06T08:00Z–2027-01-08T08:00Z', // away: two whole Los Angeles days
      '2027-01-08T20:00Z–2027-01-08T21:00Z', // the UTC call; cancelled and free ones are absent
      '2027-01-19T21:00Z–2027-01-19T22:00Z', // the moved class (1 pm); the 12th was skipped
    ]);
  });

  it('follows a repeating event across a clock change', () => {
    expect(span('2027-03-09T00:00:00Z', '2027-03-17T00:00:00Z')).toEqual([
      '2027-03-09T18:00Z–2027-03-09T19:00Z',
      '2027-03-16T17:00Z–2027-03-16T18:00Z',
    ]);
  });

  it('removes those times from what can be booked', async () => {
    const { busy, complete } = await ownerBusyTimes(['https://feed.test/a'], LA, NOW, NOW + 7 * 86_400_000, NOW, async () => FEED);
    expect(complete).toBe(true);
    // Tuesday: the class takes 10–11, leaving 11:00. Wednesday is an away day.
    expect(openSlots(week({ busy })).map(iso)).toEqual(['2027-01-05T19:00Z']);
  });

  it('caches, falls back to the last good copy, and reports when it has nothing', async () => {
    let calls = 0;
    const good = async () => (calls++, FEED);
    const broken = async () => { calls++; throw new Error('down'); };
    const range = [NOW, NOW + 7 * 86_400_000] as const;
    const urls = ['https://feed.test/b'];

    await ownerBusyTimes(urls, LA, ...range, NOW, good);
    await ownerBusyTimes(urls, LA, ...range, NOW + 60_000, good);
    expect(calls).toBe(1); // second call used the cache

    const stale = await ownerBusyTimes(urls, LA, ...range, NOW + 3_600_000, broken);
    expect(stale.complete).toBe(true);
    expect(stale.busy.length).toBeGreaterThan(0);

    const gone = await ownerBusyTimes(urls, LA, ...range, NOW + 26 * 3_600_000, broken);
    expect(gone).toEqual({ busy: [], complete: false });

    const garbage = await ownerBusyTimes(['https://feed.test/c'], LA, ...range, NOW, async () => '<html>Not a calendar</html>');
    expect(garbage.complete).toBe(false);
  });
});

describe('calendar invites', () => {
  it('writes an event a calendar app can read back', () => {
    const ics = inviteIcs({
      uid: 'bk_1', start: utc('2027-01-05T18:00:00Z'), end: utc('2027-01-05T19:00:00Z'),
      title: 'Herbal consultation; with Ada, B.', description: 'Line one\nLine two', location: 'https://facetime.apple.com/join#v=1&p=' + 'x'.repeat(80),
      organizerEmail: 'orders@thedivinevine.org', now: utc('2027-01-01T00:00:00Z'),
    });
    expect(ics).toContain('DTSTART:20270105T180000Z\r\n');
    expect(ics).toContain('SUMMARY:Herbal consultation\\; with Ada\\, B.');
    expect(ics).toContain('DESCRIPTION:Line one\\nLine two');
    expect(ics.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
    const [busy] = busyTimes(ics, LA, 0, Number.MAX_SAFE_INTEGER);
    expect(iso(busy.start)).toBe('2027-01-05T18:00Z');
    expect(inviteIcs({ uid: 'x', start: 0, end: 1, title: 't', description: '', organizerEmail: 'a@b.c', cancelled: true, sequence: 2 }))
      .toMatch(/METHOD:CANCEL[\s\S]*SEQUENCE:2[\s\S]*STATUS:CANCELLED/);
  });
});
