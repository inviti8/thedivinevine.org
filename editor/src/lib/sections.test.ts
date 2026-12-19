import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { bookingSchema, shopSchema } from '$schema/config';
import { categorySchema, journalSchema } from '$schema/content';
import { categoryToFile, emptyCategory, readCategory, validateCategory } from './categories';
import { emptyPost, postToFile, readPost, today, validatePost } from './journal';
import { parseDoc } from './mdx';
import {
  bookingToFile, emptyOption, emptyType, readBooking, readShop, shopToFile, validateBooking, validateShop,
} from './settings';

const root = fileURLToPath(new URL('../../../src/', import.meta.url));
const filesIn = (dir: string) => readdirSync(root + dir).filter((f) => f.endsWith('.mdx')).map((f) => [f, readFileSync(root + dir + f, 'utf8')] as const);
const asDate = (data: Record<string, unknown>) => ({ ...data, publishedDate: new Date(String(data.publishedDate)) });

describe('categories', () => {
  it.each(filesIn('content/categories/'))('%s opens and saves to a file the site accepts', (name, original) => {
    const path = `src/content/categories/${name}`;
    const form = readCategory(path, original).form!;
    expect(validateCategory(form, [])).toEqual({});
    const saved = categoryToFile(form);
    expect(saved.path).toBe(path);
    const rules = categorySchema(z);
    expect(rules.parse(parseDoc(saved.text).data)).toEqual(rules.parse(parseDoc(original).data));
    expect(categoryToFile(readCategory(path, saved.text).form!).text).toBe(saved.text);
  });

  it('creates a new category and explains problems', () => {
    const form = { ...emptyCategory(4), name: 'Bath & Body', description: 'Soaks and scrubs.' };
    expect(validateCategory(form, [])).toEqual({});
    const file = categoryToFile(form);
    expect(file.path).toBe('src/content/categories/bath-and-body.mdx');
    expect(parseDoc(file.text).data).toEqual({ name: 'Bath & Body', description: 'Soaks and scrubs.', order: 4 });
    expect(validateCategory(form, ['bath-and-body']).name).toMatch(/already/);
    expect(Object.keys(validateCategory({ ...emptyCategory(1), order: 'first' }, []))).toEqual(['name', 'description', 'order']);
  });
});

describe('journal', () => {
  it.each(filesIn('content/journal/'))('%s opens and saves to a file the site accepts', (name, original) => {
    const path = `src/content/journal/${name}`;
    const form = readPost(path, original).form!;
    expect(validatePost(form, [])).toEqual({});
    const saved = postToFile(form);
    const rules = journalSchema(z);
    expect(rules.parse(asDate(parseDoc(saved.text).data))).toEqual(rules.parse(asDate(parseDoc(original).data)));
    expect(postToFile(readPost(path, saved.text).form!).text).toBe(saved.text);
  });

  it('writes the date without quotes so the site reads it as a date', () => {
    const form = { ...emptyPost(), title: 'Spring Notes', excerpt: 'What is growing.', date: '2027-03-01', body: 'Hello.', shown: false };
    expect(validatePost(form, [])).toEqual({});
    const file = postToFile(form);
    expect(file.path).toBe('src/content/journal/spring-notes.mdx');
    expect(file.text).toContain('\npublishedDate: 2027-03-01\n');
    expect(file.text).toContain('\ndraft: true\n');
    expect(file.text).not.toContain('author');
  });

  it('keeps a time on the date unless the day is changed', () => {
    const source = '---\ntitle: T\nexcerpt: E\npublishedDate: 2026-09-27T10:30:00Z\n---\n\nBody.\n';
    const form = readPost('src/content/journal/t.mdx', source).form!;
    expect(form.date).toBe('2026-09-27');
    expect(postToFile(form).text).toContain('publishedDate: 2026-09-27T10:30:00Z');
    expect(postToFile({ ...form, date: '2026-10-01' }).text).toContain('publishedDate: 2026-10-01\n');
  });

  it('explains problems', () => {
    expect(Object.keys(validatePost({ ...emptyPost(), date: '' }, []))).toEqual(['title', 'excerpt', 'date', 'body']);
    expect(validatePost({ ...emptyPost(), title: 'T', excerpt: 'E', body: 'B', date: '2027-02-31x' }, []).date).toBeDefined();
    expect(today(new Date(2027, 0, 5))).toBe('2027-01-05');
  });
});

describe('shipping settings', () => {
  const original = readFileSync(root + 'data/shop.json', 'utf8');

  it('opens the real file and saves the same values', () => {
    const form = readShop(original);
    expect(validateShop(form)).toEqual({});
    const saved = shopToFile(form);
    expect(JSON.parse(saved.text)).toEqual(JSON.parse(original));
    // Laid out exactly as the file already is: an unchanged form publishes nothing.
    expect(saved.text).toBe(original.replace(/\r\n/g, '\n'));
    expect(shopSchema(z).safeParse(JSON.parse(saved.text)).success).toBe(true);
  });

  it('gives a new shipping choice an id and keeps existing ids', () => {
    const form = readShop(original);
    form.options[0].name = 'Renamed';
    form.options.push({ ...emptyOption(), name: 'Local Pickup', amountUsd: '0', minDays: '1', maxDays: '2' });
    form.options.push({ ...emptyOption(), name: 'Local pickup!', amountUsd: '0', minDays: '1', maxDays: '2' });
    expect(validateShop(form)).toEqual({});
    const ids = JSON.parse(shopToFile(form).text).shippingOptions.map((o: { id: string }) => o.id);
    expect(ids).toEqual(['standard', 'priority', 'local-pickup', 'local-pickup-2']);
  });

  it('explains problems by row', () => {
    const form = readShop(original);
    form.maxQuantityPerItem = '2.5';
    form.options[1] = { ...form.options[1], amountUsd: '$12', minDays: '5', maxDays: '3' };
    expect(validateShop(form)).toEqual({
      maxQuantityPerItem: expect.any(String),
      'options.1.amountUsd': expect.any(String),
      'options.1.maxDays': expect.stringMatching(/shorter/),
    });
    expect(validateShop({ ...form, options: [] }).options).toMatch(/at least one/);
  });
});

describe('booking settings', () => {
  const original = readFileSync(root + 'data/booking.json', 'utf8');

  it('opens the real file and saves the same values', () => {
    const form = readBooking(original);
    expect(validateBooking(form)).toEqual({});
    const saved = bookingToFile(form);
    expect(JSON.parse(saved.text)).toEqual(JSON.parse(original));
    expect(saved.text).toBe(original.replace(/\r\n/g, '\n'));
    expect(bookingSchema(z).safeParse(JSON.parse(saved.text)).success).toBe(true);
  });

  it('writes only the days that have hours, earliest first', () => {
    const form = readBooking(original);
    form.hours.tue = [];
    form.hours.mon = [{ from: '13:00', to: '17:00' }, { from: '09:00', to: '12:00' }];
    expect(validateBooking(form)).toEqual({});
    const weekly = JSON.parse(bookingToFile(form).text).weeklyHours;
    expect(Object.keys(weekly)).toEqual(['mon', 'wed', 'thu', 'fri', 'sat']);
    expect(weekly.mon).toEqual([['09:00', '12:00'], ['13:00', '17:00']]);
  });

  it('catches bad hours', () => {
    const form = readBooking(original);
    form.hours.mon = [{ from: '10:00', to: '09:00' }, { from: '', to: '12:00' }];
    form.hours.wed = [{ from: '10:00', to: '16:00' }, { from: '15:00', to: '18:00' }];
    const problems = validateBooking(form);
    expect(problems['hours.mon.0']).toMatch(/after/);
    expect(problems['hours.mon.1']).toMatch(/Choose/);
    expect(problems['hours.wed.1']).toMatch(/overlap/);
    expect(problems['hours.wed.0']).toBeUndefined();
  });

  it('checks consultation types and the meeting link', () => {
    const form = readBooking(original);
    form.types[0].priceUsd = '0';
    form.types.push({ ...emptyType(), name: 'Follow Up', mode: 'request', durationMin: '30', description: 'A check-in.' });
    form.meeting.url = 'facetime';
    const problems = validateBooking(form);
    expect(Object.keys(problems).sort()).toEqual(['meeting.url', 'types.0.priceUsd']);
    form.types[0].priceUsd = '80';
    form.meeting.url = 'https://facetime.apple.com/join#abc';
    expect(validateBooking(form)).toEqual({});
    const types = JSON.parse(bookingToFile(form).text).types;
    expect(types[2]).toMatchObject({ slug: 'follow-up', priceUsd: 0, durationMin: 30 });
    expect(types[0].slug).toBe('booking');
  });
});
