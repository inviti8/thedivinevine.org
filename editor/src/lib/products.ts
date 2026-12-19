// A product as the form holds it, and the way to and from its file.
import { z } from 'zod';
import { PRODUCT_FIELD_ORDER, productSchema } from '$schema/content';
import { bodyToText, parseDoc, textToBody, unsupported, writeDoc } from './mdx';

export const PRODUCTS_DIR = 'src/content/products';
export const PLACEHOLDER_IMAGE = '/images/placeholder-product.svg';

export interface ProductForm {
  /** The file name without ".mdx", which is also the page address. Fixed once created. */
  slug: string;
  isNew: boolean;
  name: string;
  category: string;
  /** Numbers are kept as typed, so "14." or an empty box can be shown back. */
  priceUsd: string;
  size: string;
  weightOz: string;
  botanicalNames: string[];
  ingredients: string[];
  usage: string;
  cautions: string[];
  primaryImage: string;
  gallery: string[];
  inStock: boolean;
  featured: boolean;
  tags: string[];
  description: string;
  /** Settings in the file that the form has no field for; written back untouched. */
  extra: Record<string, unknown>;
}

export interface ProductEntry {
  slug: string;
  path: string;
  name: string;
  /** Present when the form can edit this product. */
  form?: ProductForm;
  /** Present when it can't: why, in plain words. */
  readOnly?: string;
}

export type Errors = Partial<Record<keyof ProductForm, string>>;

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => String(x)) : []);
const string = (v: unknown): string => (v === undefined || v === null ? '' : String(v));

export function emptyProduct(category: string): ProductForm {
  return {
    slug: '', isNew: true, name: '', category, priceUsd: '', size: '', weightOz: '',
    botanicalNames: [], ingredients: [''], usage: '', cautions: [''],
    primaryImage: PLACEHOLDER_IMAGE, gallery: [], inStock: true, featured: false, tags: [],
    description: '', extra: {},
  };
}

export const slugOf = (path: string) => path.slice(path.lastIndexOf('/') + 1).replace(/\.mdx$/, '');
export const pathOf = (slug: string) => `${PRODUCTS_DIR}/${slug}.mdx`;

/** "Evening Calm Tea" → "evening-calm-tea". */
export function slugify(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\u{300}-\u{36f}]/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
}

export function readProduct(path: string, text: string): ProductEntry {
  const slug = slugOf(path);
  try {
    const { data, body } = parseDoc(text);
    const name = string(data.name) || slug;
    const why = unsupported(body);
    if (why) return { slug, path, name, readOnly: `Its description can't be edited here because ${why}.` };
    const known = new Set<string>(PRODUCT_FIELD_ORDER);
    return {
      slug, path, name,
      form: {
        slug, isNew: false, name: string(data.name), category: string(data.category),
        priceUsd: string(data.priceUsd), size: string(data.size), weightOz: string(data.weightOz),
        botanicalNames: strings(data.botanicalNames), ingredients: strings(data.ingredients),
        usage: string(data.usage), cautions: strings(data.cautions),
        primaryImage: string(data.primaryImage) || PLACEHOLDER_IMAGE, gallery: strings(data.gallery),
        inStock: data.inStock !== false, featured: data.featured === true, tags: strings(data.tags),
        description: bodyToText(body),
        extra: Object.fromEntries(Object.entries(data).filter(([k]) => !known.has(k))),
      },
    };
  } catch (e) {
    return { slug, path, name: slug, readOnly: e instanceof Error ? e.message : String(e) };
  }
}

const clean = (list: string[]) => list.map((s) => s.trim()).filter(Boolean);
const number = (s: string) => (/^\d+(\.\d+)?$/.test(s.trim()) ? Number(s.trim()) : NaN);

/** The values as they go into the file. */
function toData(form: ProductForm): Record<string, unknown> {
  const optional = (list: string[]) => (clean(list).length ? clean(list) : undefined);
  return {
    ...form.extra,
    name: form.name.trim(),
    category: form.category,
    priceUsd: number(form.priceUsd),
    size: form.size.trim(),
    weightOz: number(form.weightOz),
    botanicalNames: optional(form.botanicalNames),
    ingredients: clean(form.ingredients),
    usage: form.usage.trim(),
    cautions: clean(form.cautions),
    primaryImage: form.primaryImage,
    gallery: optional(form.gallery),
    inStock: form.inStock,
    featured: form.featured,
    tags: optional(form.tags),
  };
}

/**
 * What is wrong with the form, by field, in plain words. Empty when it can be saved.
 * `takenSlugs` are the products that already exist (for a new product's address).
 */
export function validate(form: ProductForm, categories: string[], takenSlugs: string[]): Errors {
  const errors: Errors = {};
  const data = toData(form);

  if (!data.name) errors.name = 'Give the product a name.';
  else if (form.isNew) {
    const slug = slugify(form.name);
    if (!slug) errors.name = 'Use some letters or numbers in the name.';
    else if (takenSlugs.includes(slug)) errors.name = 'There is already a product with this name.';
  }
  if (!categories.includes(form.category)) errors.category = 'Choose a category.';
  if (!form.priceUsd.trim()) errors.priceUsd = 'Enter a price.';
  else if (!(number(form.priceUsd) > 0)) errors.priceUsd = 'Enter the price as a number, like 14 or 14.50.';
  else if (!/^\d+(\.\d{1,2})?$/.test(form.priceUsd.trim())) errors.priceUsd = 'A price can have at most two digits after the point.';
  if (!data.size) errors.size = 'Say how much is in it, like "40 g loose leaf" or "2 oz".';
  if (!form.weightOz.trim()) errors.weightOz = 'Enter the packed weight in ounces. It is used for shipping.';
  else if (!(number(form.weightOz) > 0)) errors.weightOz = 'Enter the weight as a number of ounces, like 3 or 4.5.';
  if (!clean(form.ingredients).length) errors.ingredients = 'Add at least one ingredient.';
  if (!data.usage) errors.usage = 'Explain how to use it.';
  if (!clean(form.cautions).length) errors.cautions = 'Add at least one caution, such as pregnancy, allergies or medicines it may interact with.';
  if (!form.primaryImage) errors.primaryImage = 'Choose a photo.';

  // The same rules the site build applies. Anything they catch that the checks
  // above didn't is still stopped here, with a general message.
  const rules = productSchema(z, z.string());
  const result = rules.safeParse(data);
  if (!result.success) {
    for (const issue of result.error.issues) {
      const field = issue.path[0] as keyof ProductForm;
      if (field && !errors[field]) errors[field] = 'This value is not valid.';
    }
  }
  return errors;
}

/** The file to write. Call only when validate() found nothing. */
export function toFile(form: ProductForm): { path: string; text: string } {
  const slug = form.isNew ? slugify(form.name) : form.slug;
  return { path: pathOf(slug), text: writeDoc(toData(form), PRODUCT_FIELD_ORDER, textToBody(form.description)) };
}

/** "14" → "$14", "15.5" → "$15.50". */
export function priceLabel(price: string): string {
  const n = Number(price);
  if (!Number.isFinite(n)) return '';
  return `$${Number.isInteger(n) ? n : n.toFixed(2)}`;
}

/** "/images/products/tea.jpg" on the site is "public/images/products/tea.jpg" in the files. */
export const imageFile = (url: string) => `public${url}`;
