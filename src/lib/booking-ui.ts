// Date helpers for the booking screens (browser side). Slots travel as ISO
// instants and are shown in whichever time zone the visitor picks.

const parts = (tz: string, iso: string) => {
  const out: Record<string, string> = {};
  const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
  for (const p of f.formatToParts(new Date(iso))) out[p.type] = p.value;
  return out;
};

/** The calendar day (YYYY-MM-DD) an instant falls on in `tz`. */
export function dayKey(tz: string, iso: string): string {
  const p = parts(tz, iso);
  return `${p.year}-${p.month}-${p.day}`;
}

export const timeLabel = (tz: string, iso: string) =>
  new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(new Date(iso));

/** "Tuesday, March 16, 2027 at 10:00 AM PDT" */
export const whenLabel = (tz: string, iso: string) =>
  new Intl.DateTimeFormat('en-US', {
    timeZone: tz, weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
    hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  }).format(new Date(iso));

const noon = (key: string) => new Date(`${key}T12:00:00Z`);

export const dayLabel = (key: string) =>
  new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' }).format(noon(key));

export const monthLabel = (month: string) =>
  new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(noon(`${month}-01`));

/** The cells of a month grid, Sunday first: null for the blanks before the 1st, then each day's key. */
export function monthCells(month: string): (string | null)[] {
  const [y, m] = month.split('-').map(Number);
  const lead = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells: (string | null)[] = Array(lead).fill(null);
  for (let d = 1; d <= days; d++) cells.push(`${month}-${String(d).padStart(2, '0')}`);
  return cells;
}

export function detectZone(fallback: string): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || fallback;
  } catch {
    return fallback;
  }
}

/** Every zone the browser knows, with `always` guaranteed to be in the list. */
export function zoneList(...always: string[]): string[] {
  const supported = (Intl as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];
  return [...new Set([...always.filter(Boolean), ...supported])].sort((a, b) => a.localeCompare(b));
}
