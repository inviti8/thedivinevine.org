// A journal post as its form holds it, and the way to and from its file.
import { z } from 'zod';
import { JOURNAL_FIELD_ORDER, journalSchema } from '$schema/content';
import { backstop, slugOf, slugify, text, type Problems } from './form';
import { bodyToText, parseDoc, textToBody, unsupported, writeDoc } from './mdx';

export const JOURNAL_DIR = 'src/content/journal';
const FIELDS = ['title', 'excerpt', 'publishedDate', 'author', 'draft'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export interface JournalForm {
  slug: string;
  isNew: boolean;
  title: string;
  excerpt: string;
  /** YYYY-MM-DD, as a date box holds it. */
  date: string;
  /** The date exactly as the file had it (it may carry a time), written back unless the day changes. */
  originalDate: string;
  author: string;
  /** False while it is a draft. */
  shown: boolean;
  body: string;
  extra: Record<string, unknown>;
}

export interface JournalEntry {
  slug: string;
  path: string;
  title: string;
  date: string;
  shown: boolean;
  form?: JournalForm;
  readOnly?: string;
}

/** Today in this computer's own time zone, as YYYY-MM-DD. */
export function today(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export const emptyPost = (): JournalForm => ({
  slug: '', isNew: true, title: '', excerpt: '', date: today(), originalDate: '', author: '', shown: true, body: '', extra: {},
});

/** The file's date as text. The reader may hand back a Date or the text as written. */
function dateText(value: unknown): string {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString();
  return text(value);
}

export function readPost(path: string, source: string): JournalEntry {
  const slug = slugOf(path);
  try {
    const { data, body } = parseDoc(source);
    const title = text(data.title) || slug;
    const originalDate = dateText(data.publishedDate);
    const date = originalDate.slice(0, 10);
    const shown = data.draft !== true;
    const why = unsupported(body);
    if (why) return { slug, path, title, date, shown, readOnly: `Its text can't be edited here because ${why}.` };
    return {
      slug, path, title, date, shown,
      form: {
        slug, isNew: false, title: text(data.title), excerpt: text(data.excerpt), date, originalDate,
        author: text(data.author), shown, body: bodyToText(body),
        extra: Object.fromEntries(Object.entries(data).filter(([k]) => !FIELDS.includes(k))),
      },
    };
  } catch (e) {
    return { slug, path, title: slug, date: '', shown: true, readOnly: e instanceof Error ? e.message : String(e) };
  }
}

const realDay = (day: string) => DAY.test(day) && !Number.isNaN(new Date(`${day}T00:00:00Z`).getTime());

function toData(form: JournalForm): Record<string, unknown> {
  const sameDay = form.originalDate.slice(0, 10) === form.date;
  return {
    ...form.extra,
    title: form.title.trim(),
    excerpt: form.excerpt.trim(),
    // Written without quotes, so the site reads it as a date.
    publishedDate: sameDay && form.originalDate ? form.originalDate : form.date,
    author: form.author.trim() || undefined,
    draft: !form.shown,
  };
}

export function validatePost(form: JournalForm, takenSlugs: string[]): Problems {
  const problems: Problems = {};
  if (!form.title.trim()) problems.title = 'Give the post a title.';
  else if (form.isNew) {
    const slug = slugify(form.title);
    if (!slug) problems.title = 'Use some letters or numbers in the title.';
    else if (takenSlugs.includes(slug)) problems.title = 'There is already a post with this title.';
  }
  if (!form.excerpt.trim()) problems.excerpt = 'Add a sentence or two that sums the post up. It is shown in the list of posts.';
  if (!realDay(form.date)) problems.date = 'Choose the date of the post.';
  if (!form.body.trim()) problems.body = 'Write the post.';
  const data = toData(form);
  const result = journalSchema(z).safeParse({ ...data, publishedDate: new Date(String(data.publishedDate)) });
  if (!result.success) {
    backstop(problems, result.error.issues.map((i) => ({ path: i.path[0] === 'publishedDate' ? ['date'] : i.path })));
  }
  return problems;
}

export function postToFile(form: JournalForm): { path: string; text: string } {
  const slug = form.isNew ? slugify(form.title) : form.slug;
  return { path: `${JOURNAL_DIR}/${slug}.mdx`, text: writeDoc(toData(form), JOURNAL_FIELD_ORDER, textToBody(form.body)) };
}
