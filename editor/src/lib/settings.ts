// The two settings files (src/data/shop.json and booking.json) as their forms
// hold them. Anything in a file that the form has no field for is kept as it is.
import { z } from 'zod';
import { WEEKDAYS, bookingSchema, shopSchema } from '$schema/config';
import { backstop, num, slugify, text, whole, type Problems } from './form';

export const SHOP_FILE = 'src/data/shop.json';
export const BOOKING_FILE = 'src/data/booking.json';

type Json = Record<string, unknown>;
const object = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
/** A short list (texts, numbers, or pairs of them) stays on one line, as the files are written by hand. */
const short = (v: unknown): boolean =>
  v === null || typeof v !== 'object' || (Array.isArray(v) && v.every((x) => x === null || typeof x !== 'object'));

/** JSON laid out the way the settings files already are, so a save only changes the lines that changed. */
export function layout(value: unknown, indent = ''): string {
  const inner = indent + '  ';
  if (Array.isArray(value)) {
    if (!value.length) return '[]';
    if (value.every(short)) return `[${value.map((v) => layout(v)).join(', ')}]`;
    return `[\n${value.map((v) => inner + layout(v, inner)).join(',\n')}\n${indent}]`;
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined);
    if (!entries.length) return '{}';
    return `{\n${entries.map(([k, v]) => `${inner}${JSON.stringify(k)}: ${layout(v, inner)}`).join(',\n')}\n${indent}}`;
  }
  return JSON.stringify(value);
}

const write = (data: unknown) => layout(data) + '\n';

function parse(source: string): Json {
  const data = JSON.parse(source);
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('This settings file could not be read.');
  return data as Json;
}

/** A short name for a new row that no other row has. */
function freshId(name: string, taken: string[], fallback: string): string {
  const base = slugify(name) || fallback;
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
  return id;
}

// ── Shipping ────────────────────────────────────────────────────────────────

export interface ShippingOption {
  /** Fixed once created; orders refer to it. Empty for a row just added. */
  id: string;
  name: string;
  amountUsd: string;
  minDays: string;
  maxDays: string;
  freeOverThreshold: boolean;
  raw: Json;
}

export interface ShopForm {
  maxQuantityPerItem: string;
  freeShippingThresholdUsd: string;
  options: ShippingOption[];
  raw: Json;
}

export const emptyOption = (): ShippingOption => ({
  id: '', name: '', amountUsd: '', minDays: '', maxDays: '', freeOverThreshold: false, raw: {},
});

export function readShop(source: string): ShopForm {
  const raw = parse(source);
  return {
    maxQuantityPerItem: text(raw.maxQuantityPerItem),
    freeShippingThresholdUsd: text(raw.freeShippingThresholdUsd),
    options: list(raw.shippingOptions).map((o) => {
      const r = object(o);
      return {
        id: text(r.id), name: text(r.name), amountUsd: text(r.amountUsd), minDays: text(r.minDays),
        maxDays: text(r.maxDays), freeOverThreshold: r.freeOverThreshold === true, raw: r,
      };
    }),
    raw,
  };
}

function shopData(form: ShopForm): Json {
  const taken = form.options.map((o) => o.id).filter(Boolean);
  return {
    ...form.raw,
    maxQuantityPerItem: whole(form.maxQuantityPerItem),
    freeShippingThresholdUsd: num(form.freeShippingThresholdUsd),
    shippingOptions: form.options.map((o) => {
      const id = o.id || freshId(o.name, taken, 'shipping');
      if (!o.id) taken.push(id);
      return {
        ...o.raw, id, name: o.name.trim(), amountUsd: num(o.amountUsd), minDays: whole(o.minDays),
        maxDays: whole(o.maxDays), freeOverThreshold: o.freeOverThreshold,
      };
    }),
  };
}

const money = (s: string) => /^\d+(\.\d{1,2})?$/.test(s.trim());

export function validateShop(form: ShopForm): Problems {
  const problems: Problems = {};
  if (!(whole(form.maxQuantityPerItem) > 0)) problems.maxQuantityPerItem = 'Enter a whole number, like 10.';
  if (!money(form.freeShippingThresholdUsd)) problems.freeShippingThresholdUsd = 'Enter an amount, like 50. Use 0 for no free shipping.';
  if (!form.options.length) problems.options = 'The shop needs at least one way to ship.';
  form.options.forEach((o, i) => {
    const at = `options.${i}`;
    if (!o.name.trim()) problems[`${at}.name`] = 'Give this shipping choice a name.';
    if (!money(o.amountUsd)) problems[`${at}.amountUsd`] = 'Enter the price, like 6.95. Use 0 if it is free.';
    if (!(whole(o.minDays) > 0)) problems[`${at}.minDays`] = 'Enter a number of days, like 3.';
    if (!(whole(o.maxDays) > 0)) problems[`${at}.maxDays`] = 'Enter a number of days, like 7.';
    else if (whole(o.minDays) > whole(o.maxDays)) problems[`${at}.maxDays`] = 'The longest time can not be shorter than the shortest.';
  });
  const result = shopSchema(z).safeParse(shopData(form));
  if (!result.success) {
    backstop(problems, result.error.issues.map((i) => ({ path: i.path[0] === 'shippingOptions' ? ['options', ...i.path.slice(1)] : i.path })));
  }
  return problems;
}

export const shopToFile = (form: ShopForm) => ({ path: SHOP_FILE, text: write(shopData(form)) });

// ── Booking ─────────────────────────────────────────────────────────────────

export type Weekday = (typeof WEEKDAYS)[number];
export const DAY_NAMES: Record<Weekday, string> = {
  mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday',
};
export { WEEKDAYS };

export interface Hours { from: string; to: string }

export interface ConsultType {
  /** Fixed once created; bookings refer to it. Empty for a row just added. */
  slug: string;
  name: string;
  /** 'paid' is booked and paid for online; 'request' is asked for and confirmed by email. */
  mode: 'paid' | 'request';
  durationMin: string;
  priceUsd: string;
  description: string;
  raw: Json;
}

export interface BookingForm {
  hours: Record<Weekday, Hours[]>;
  slotIntervalMin: string;
  bufferMin: string;
  minNoticeHours: string;
  horizonDays: string;
  meeting: { format: string; url: string; note: string };
  types: ConsultType[];
  raw: Json;
}

export const emptyType = (): ConsultType => ({
  slug: '', name: '', mode: 'paid', durationMin: '', priceUsd: '', description: '', raw: {},
});

export function readBooking(source: string): BookingForm {
  const raw = parse(source);
  const weekly = object(raw.weeklyHours);
  const meeting = object(raw.meeting);
  return {
    hours: Object.fromEntries(
      WEEKDAYS.map((d) => [d, list(weekly[d]).map((r) => ({ from: text(list(r)[0]), to: text(list(r)[1]) }))])
    ) as Record<Weekday, Hours[]>,
    slotIntervalMin: text(raw.slotIntervalMin),
    bufferMin: text(raw.bufferMin),
    minNoticeHours: text(raw.minNoticeHours),
    horizonDays: text(raw.horizonDays),
    meeting: { format: text(meeting.format) || 'video', url: text(meeting.url), note: text(meeting.note) },
    types: list(raw.types).map((t) => {
      const r = object(t);
      return {
        slug: text(r.slug), name: text(r.name), mode: r.mode === 'request' ? 'request' : 'paid',
        durationMin: text(r.durationMin), priceUsd: text(r.priceUsd), description: text(r.description), raw: r,
      };
    }),
    raw,
  };
}

function bookingData(form: BookingForm): Json {
  const taken = form.types.map((t) => t.slug).filter(Boolean);
  const weeklyHours: Record<string, [string, string][]> = {};
  for (const day of WEEKDAYS) {
    const ranges = form.hours[day].map((h): [string, string] => [h.from, h.to]).sort((a, b) => a[0].localeCompare(b[0]));
    if (ranges.length) weeklyHours[day] = ranges;
  }
  return {
    ...form.raw,
    weeklyHours,
    slotIntervalMin: whole(form.slotIntervalMin),
    bufferMin: whole(form.bufferMin),
    minNoticeHours: num(form.minNoticeHours),
    horizonDays: whole(form.horizonDays),
    meeting: { ...object(form.raw.meeting), format: form.meeting.format, url: form.meeting.url.trim(), note: form.meeting.note.trim() },
    types: form.types.map((t) => {
      const slug = t.slug || freshId(t.name, taken, 'consultation');
      if (!t.slug) taken.push(slug);
      return {
        ...t.raw, slug, name: t.name.trim(), mode: t.mode, durationMin: whole(t.durationMin),
        priceUsd: t.mode === 'request' && !t.priceUsd.trim() ? 0 : num(t.priceUsd), description: t.description.trim(),
      };
    }),
  };
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export function validateBooking(form: BookingForm): Problems {
  const problems: Problems = {};
  for (const day of WEEKDAYS) {
    const ranges = form.hours[day];
    ranges.forEach((h, i) => {
      const at = `hours.${day}.${i}`;
      if (!TIME.test(h.from) || !TIME.test(h.to)) problems[at] = 'Choose a start and an end time.';
      else if (h.from >= h.to) problems[at] = 'The end time must be after the start time.';
      else if (ranges.some((o, j) => j < i && TIME.test(o.from) && TIME.test(o.to) && h.from < o.to && o.from < h.to)) {
        problems[at] = `These hours overlap with other hours on ${DAY_NAMES[day]}.`;
      }
    });
  }
  if (!(whole(form.slotIntervalMin) > 0)) problems.slotIntervalMin = 'Enter a number of minutes, like 30.';
  if (!(whole(form.bufferMin) >= 0)) problems.bufferMin = 'Enter a number of minutes, like 15. Use 0 for none.';
  if (!(num(form.minNoticeHours) >= 0)) problems.minNoticeHours = 'Enter a number of hours, like 24.';
  if (!(whole(form.horizonDays) > 0)) problems.horizonDays = 'Enter a number of days, like 60.';
  const url = form.meeting.url.trim();
  if (url && !/^https?:\/\/\S+\.\S+/.test(url)) problems['meeting.url'] = 'A link starts with https:// — paste the whole link, or leave this empty.';
  if (!form.types.length) problems.types = 'Offer at least one kind of consultation.';
  form.types.forEach((t, i) => {
    const at = `types.${i}`;
    if (!t.name.trim()) problems[`${at}.name`] = 'Give this consultation a name.';
    if (!(whole(t.durationMin) > 0)) problems[`${at}.durationMin`] = 'Enter its length in minutes, like 60.';
    if (t.mode === 'paid' && !(num(t.priceUsd) > 0)) problems[`${at}.priceUsd`] = 'A paid consultation needs a price, like 75.';
    else if (t.priceUsd.trim() && !(num(t.priceUsd) >= 0)) problems[`${at}.priceUsd`] = 'Enter the price as a number, or leave it empty.';
    if (!t.description.trim()) problems[`${at}.description`] = 'Describe it in a sentence or two.';
  });
  const result = bookingSchema(z).safeParse(bookingData(form));
  if (!result.success) {
    backstop(problems, result.error.issues.map((i) => ({ path: i.path[0] === 'weeklyHours' ? ['hours', ...i.path.slice(1, 3)] : i.path })));
  }
  return problems;
}

export const bookingToFile = (form: BookingForm) => ({ path: BOOKING_FILE, text: write(bookingData(form)) });
