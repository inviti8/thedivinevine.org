import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { productSchema } from '$schema/content';
import { parseDoc } from './mdx';
import { emptyProduct, priceLabel, readProduct, slugify, toFile, validate, type ProductForm } from './products';
import { claimWords } from './wording';

const CATEGORIES = ['teas', 'tinctures', 'salves'];
const dir = fileURLToPath(new URL('../../../src/content/products/', import.meta.url));
const real = readdirSync(dir).filter((f) => f.endsWith('.mdx'));

const good = (): ProductForm => ({
  ...emptyProduct('teas'),
  name: 'Morning Tea', priceUsd: '12.5', size: '40 g', weightOz: '3',
  ingredients: ['Nettle', ' '], usage: 'Steep.', cautions: ['Ask your doctor if pregnant.'],
});

describe("the shop's real product files", () => {
  it.each(real)('%s opens in the form and saves to a file the site accepts', (name) => {
    const path = `src/content/products/${name}`;
    const original = readFileSync(dir + name, 'utf8');
    const entry = readProduct(path, original);
    expect(entry.readOnly).toBeUndefined();
    const form = entry.form!;
    expect(validate(form, CATEGORIES, real.map((f) => f.replace('.mdx', '')))).toEqual({});

    const saved = toFile(form);
    expect(saved.path).toBe(path);
    // Same values as before, as the site's own rules read them.
    const rules = productSchema(z, z.string());
    expect(rules.parse(parseDoc(saved.text).data)).toEqual(rules.parse(parseDoc(original).data));
    // And saving again changes nothing.
    expect(toFile(readProduct(path, saved.text).form!).text).toBe(saved.text);
  });
});

describe('product form', () => {
  it('accepts a complete product and names its file from the product name', () => {
    expect(validate(good(), CATEGORIES, [])).toEqual({});
    const file = toFile(good());
    expect(file.path).toBe('src/content/products/morning-tea.mdx');
    expect(parseDoc(file.text).data).toMatchObject({ name: 'Morning Tea', priceUsd: 12.5, weightOz: 3, ingredients: ['Nettle'], inStock: true });
    expect(file.text).not.toContain('gallery');
  });

  it('keeps the address of an existing product when it is renamed', () => {
    const form = { ...good(), isNew: false, slug: 'old-name', name: 'Completely New Name' };
    expect(toFile(form).path).toBe('src/content/products/old-name.mdx');
    expect(validate(form, CATEGORIES, ['old-name', 'completely-new-name'])).toEqual({});
  });

  it('explains each problem in plain words', () => {
    const errors = validate(
      { ...emptyProduct(''), priceUsd: 'abc', weightOz: '-2' },
      CATEGORIES,
      []
    );
    expect(Object.keys(errors).sort()).toEqual(['category', 'cautions', 'ingredients', 'name', 'priceUsd', 'size', 'usage', 'weightOz']);
    expect(errors.cautions).toMatch(/at least one caution/);
    for (const message of Object.values(errors)) expect(message).not.toMatch(/zod|expected|invalid_type/i);
  });

  it('checks prices', () => {
    expect(validate({ ...good(), priceUsd: '0' }, CATEGORIES, []).priceUsd).toBeDefined();
    expect(validate({ ...good(), priceUsd: '$14' }, CATEGORIES, []).priceUsd).toBeDefined();
    expect(validate({ ...good(), priceUsd: '14.999' }, CATEGORIES, []).priceUsd).toMatch(/two digits/);
    expect(validate({ ...good(), priceUsd: ' 14.50 ' }, CATEGORIES, []).priceUsd).toBeUndefined();
  });

  it('will not create a second product at the same address', () => {
    expect(validate(good(), CATEGORIES, ['morning-tea']).name).toMatch(/already/);
    expect(validate({ ...good(), name: '!!!' }, CATEGORIES, []).name).toBeDefined();
  });

  it('keeps settings it has no field for', () => {
    const text = '---\nname: Tea\ncategory: teas\npriceUsd: 5\nsize: 1 oz\nweightOz: 2\ningredients: [a]\nusage: u\ncautions: [c]\nprimaryImage: /images/x.jpg\nseasonal: true\n---\n';
    expect(parseDoc(toFile(readProduct('src/content/products/tea.mdx', text).form!).text).data.seasonal).toBe(true);
  });

  it('opens a product with a component in it read-only', () => {
    const entry = readProduct('src/content/products/x.mdx', '---\nname: X\n---\n\n<Badge />\n');
    expect(entry.form).toBeUndefined();
    expect(entry.readOnly).toMatch(/can't be edited here/);
    expect(readProduct('src/content/products/y.mdx', 'no settings').readOnly).toBeDefined();
  });

  it('shows prices the way the shop does', () => {
    expect([priceLabel('14'), priceLabel('15.5'), priceLabel('6.95'), priceLabel('abc')]).toEqual(['$14', '$15.50', '$6.95', '']);
  });

  it('makes page addresses from names', () => {
    expect(slugify('Evening Calm Tea')).toBe('evening-calm-tea');
    expect(slugify("  St. John's Wort & Rosé — 2 oz ")).toBe('st-john-s-wort-and-rose-2-oz');
  });
});

describe('wording check', () => {
  it('finds disease claims', () => {
    expect(claimWords('Cures colds and prevents flu.', 'An anti-inflammatory salve that treats eczema')).toEqual(['Cures', 'prevents', 'anti-inflammatory', 'treats']);
  });
  it('leaves ordinary wording alone', () => {
    expect(claimWords('A soothing retreat for the evening. Supports healthy digestion.')).toEqual([]);
    expect(claimWords('Soothing, calming and gentle. Traditionally used to support rest.')).toEqual([]);
  });
});
