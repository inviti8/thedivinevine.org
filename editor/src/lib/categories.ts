// A category as its form holds it, and the way to and from its file.
import { z } from 'zod';
import { CATEGORY_FIELD_ORDER, categorySchema } from '$schema/content';
import { backstop, num, slugOf, slugify, text, type Problems } from './form';
import { bodyToText, parseDoc, textToBody, unsupported, writeDoc } from './mdx';

export const CATEGORIES_DIR = 'src/content/categories';
const FIELDS = ['name', 'description', 'order'];

export interface CategoryForm {
  slug: string;
  isNew: boolean;
  name: string;
  /** The one-line summary shown under the name. */
  description: string;
  /** Position in menus; lower comes first. Kept as typed. */
  order: string;
  /** The longer text on the category's page. */
  body: string;
  extra: Record<string, unknown>;
}

export interface CategoryEntry {
  slug: string;
  path: string;
  name: string;
  order: number;
  form?: CategoryForm;
  readOnly?: string;
}

export const emptyCategory = (order: number): CategoryForm => ({
  slug: '', isNew: true, name: '', description: '', order: String(order), body: '', extra: {},
});

export function readCategory(path: string, source: string): CategoryEntry {
  const slug = slugOf(path);
  try {
    const { data, body } = parseDoc(source);
    const name = text(data.name) || slug;
    const order = typeof data.order === 'number' ? data.order : 99;
    const why = unsupported(body);
    if (why) return { slug, path, name, order, readOnly: `Its text can't be edited here because ${why}.` };
    return {
      slug, path, name, order,
      form: {
        slug, isNew: false, name: text(data.name), description: text(data.description),
        order: data.order === undefined ? '' : text(data.order), body: bodyToText(body),
        extra: Object.fromEntries(Object.entries(data).filter(([k]) => !FIELDS.includes(k))),
      },
    };
  } catch (e) {
    return { slug, path, name: slug, order: 99, readOnly: e instanceof Error ? e.message : String(e) };
  }
}

function toData(form: CategoryForm): Record<string, unknown> {
  return {
    ...form.extra,
    name: form.name.trim(),
    description: form.description.trim(),
    order: form.order.trim() ? num(form.order) : undefined,
  };
}

export function validateCategory(form: CategoryForm, takenSlugs: string[]): Problems {
  const problems: Problems = {};
  if (!form.name.trim()) problems.name = 'Give the category a name.';
  else if (form.isNew) {
    const slug = slugify(form.name);
    if (!slug) problems.name = 'Use some letters or numbers in the name.';
    else if (takenSlugs.includes(slug)) problems.name = 'There is already a category with this name.';
  }
  if (!form.description.trim()) problems.description = 'Add a short description. It is shown under the name.';
  if (form.order.trim() && !(num(form.order) >= 0)) problems.order = 'Enter the position as a number, like 1 or 2.';
  const result = categorySchema(z).safeParse(toData(form));
  return result.success ? problems : backstop(problems, result.error.issues);
}

export function categoryToFile(form: CategoryForm): { path: string; text: string } {
  const slug = form.isNew ? slugify(form.name) : form.slug;
  return { path: `${CATEGORIES_DIR}/${slug}.mdx`, text: writeDoc(toData(form), CATEGORY_FIELD_ORDER, textToBody(form.body)) };
}
