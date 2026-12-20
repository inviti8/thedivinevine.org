import { defineCollection, reference } from 'astro:content';
import { z } from 'astro/zod';
import { glob } from 'astro/loaders';
// The rules themselves live in src/schema, shared with the owner editor app.
import { categorySchema, journalSchema, productSchema } from './schema/content';

const products = defineCollection({
  loader: glob({ pattern: '**/*.mdx', base: './src/content/products' }),
  schema: productSchema(z, reference('categories')),
});

const categories = defineCollection({
  loader: glob({ pattern: '**/*.mdx', base: './src/content/categories' }),
  schema: categorySchema(z),
});

const journal = defineCollection({
  loader: glob({ pattern: '**/*.mdx', base: './src/content/journal' }),
  schema: journalSchema(z),
});

export const collections = { products, categories, journal };
