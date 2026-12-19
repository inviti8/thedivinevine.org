// The rules for content files (src/content/**), shared by the site build
// (src/content.config.ts) and the owner editor app (editor/), so a form can
// never save something the build would reject.
//
// Each schema is a function of `z` because the two users bring their own copy
// of zod: the site uses Astro's, the editor bundles its own.
import type { z as Zod, ZodTypeAny } from 'zod';

type Z = typeof Zod;

/**
 * `category` is how a product names its category: the site passes a reference
 * to the categories collection, the editor a list of the categories that exist.
 */
export const productSchema = <C extends ZodTypeAny>(z: Z, category: C) =>
  z.object({
    name: z.string(),
    category,
    priceUsd: z.number().positive(),
    size: z.string(),
    weightOz: z.number().positive(),
    botanicalNames: z.array(z.string()).default([]),
    ingredients: z.array(z.string()).min(1),
    usage: z.string(),
    // Required: pregnancy/nursing, interactions, allergens (DESIGN.md §9).
    cautions: z.array(z.string()).min(1),
    primaryImage: z.string(),
    gallery: z.array(z.string()).default([]),
    inStock: z.boolean().default(true),
    featured: z.boolean().default(false),
    tags: z.array(z.string()).default([]),
  });

export const categorySchema = (z: Z) =>
  z.object({
    name: z.string(),
    description: z.string(),
    heroImage: z.string().optional(),
    order: z.number().default(99),
  });

export const journalSchema = (z: Z) =>
  z.object({
    title: z.string(),
    excerpt: z.string(),
    publishedDate: z.date(),
    author: z.string().default('The Divine Vine'),
    heroImage: z.string().optional(),
    draft: z.boolean().default(false),
  });

export const CATEGORY_FIELD_ORDER = ['name', 'description', 'heroImage', 'order'] as const;
export const JOURNAL_FIELD_ORDER = ['title', 'excerpt', 'publishedDate', 'author', 'heroImage', 'draft'] as const;

/** The order fields are written in, so a saved file always reads the same way. */
export const PRODUCT_FIELD_ORDER = [
  'name', 'category', 'priceUsd', 'size', 'weightOz', 'botanicalNames', 'ingredients', 'usage',
  'cautions', 'primaryImage', 'gallery', 'inStock', 'featured', 'tags',
] as const;
