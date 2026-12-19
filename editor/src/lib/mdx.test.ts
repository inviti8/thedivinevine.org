import { describe, expect, it } from 'vitest';
import { bodyToText, parseDoc, textToBody, unsupported, writeDoc } from './mdx';

describe('content files', () => {
  it('reads the settings and the text', () => {
    const doc = parseDoc('---\nname: Tea\ntags: [a, b]\n---\n\nHello *there*.\n');
    expect(doc.data).toEqual({ name: 'Tea', tags: ['a', 'b'] });
    expect(doc.body).toBe('\nHello *there*.\n');
  });

  it('reads files saved on Windows', () => {
    expect(parseDoc('---\r\nname: Tea\r\n---\r\nHi\r\n').data).toEqual({ name: 'Tea' });
  });

  it('refuses a file without settings', () => {
    expect(() => parseDoc('Just text')).toThrow();
    expect(() => parseDoc('---\n- a\n---\n')).toThrow();
  });

  it('writes settings in the given order and keeps unknown ones', () => {
    const text = writeDoc({ zeta: 1, name: 'Tea: the best', price: 14, gone: undefined }, ['name', 'price'], 'Body\n');
    expect(text).toBe('---\nname: "Tea: the best"\nprice: 14\nzeta: 1\n---\n\nBody\n');
    expect(parseDoc(text).data).toEqual({ name: 'Tea: the best', price: 14, zeta: 1 });
  });

  it('does not fold long lines', () => {
    const long = 'word '.repeat(60).trim();
    expect(writeDoc({ usage: long }, ['usage'], '')).toBe(`---\nusage: ${long}\n---\n`);
  });

  it('turns wrapped paragraphs into one line each and back', () => {
    const text = bodyToText('\n*Note.*\n\nA gentle blend\nfor the evening.\n\n\nSecond.\n');
    expect(text).toBe('*Note.*\n\nA gentle blend for the evening.\n\nSecond.');
    expect(textToBody(text)).toBe('*Note.*\n\nA gentle blend for the evening.\n\nSecond.\n');
    expect(textToBody('  \n ')).toBe('');
  });

  it('accepts plain paragraphs with bold and italic', () => {
    expect(unsupported('A **bold** and *soft* blend — 5–7 minutes.\n\nSecond one.')).toBeNull();
  });

  it.each([
    "import X from './x'\n\nText",
    'Text <Badge /> more',
    'Text {price} more',
    '## Heading',
    '- item',
    '* item',
    '1. item',
    '> quote',
    'See [our page](https://example.com)',
    'Some `code`',
  ])('opens %j read-only', (body) => {
    expect(unsupported(body)).not.toBeNull();
  });
});
