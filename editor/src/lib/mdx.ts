// Reading and writing content files: a block of settings between two "---"
// lines (the frontmatter), then the text.
//
// The forms only understand plain paragraphs with **bold** and *italic*. A file
// with anything else in its text opens read-only (docs/EDITOR.md §3): the app
// never rewrites what it doesn't understand.
import { parse, stringify } from 'yaml';

export interface Doc {
  data: Record<string, unknown>;
  body: string;
}

const FRONTMATTER = /^\u{FEFF}?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/u;

export function parseDoc(text: string): Doc {
  const match = FRONTMATTER.exec(text);
  if (!match) throw new Error('This file has no settings block at the top.');
  const data = parse(match[1]);
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('The settings block at the top of this file could not be read.');
  }
  return { data: data as Record<string, unknown>, body: match[2] };
}

/**
 * Why the forms can't edit this text, or null when they can.
 */
export function unsupported(body: string): string | null {
  const lines = body.split(/\r?\n/);
  if (lines.some((l) => /^\s*(import|export)\s/.test(l))) return 'it loads code';
  if (/<[A-Za-z/!]/.test(body)) return 'it contains HTML or a component';
  if (/[{}]/.test(body)) return 'it contains code in curly brackets';
  if (lines.some((l) => /^\s*(#{1,6}\s|>|```|~~~|[-+]\s|\d+[.)]\s|\|)/.test(l) || /^\s*\*\s/.test(l))) {
    return 'it has headings, lists, quotes or tables';
  }
  if (/!?\[[^\]]*\]\([^)]*\)/.test(body)) return 'it contains a link or a picture';
  if (/`/.test(body)) return 'it contains code';
  return null;
}

/** The file's text as the description box shows it: one line per paragraph. */
export function bodyToText(body: string): string {
  return body
    .replace(/\r\n/g, '\n')
    .split(/\n\s*\n/)
    .map((p) => p.split('\n').map((l) => l.trim()).filter(Boolean).join(' '))
    .filter(Boolean)
    .join('\n\n');
}

/** The description box's text as it is saved: paragraphs separated by an empty line. */
export function textToBody(text: string): string {
  const paragraphs = text
    .replace(/\r\n/g, '\n')
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);
  return paragraphs.length ? paragraphs.join('\n\n') + '\n' : '';
}

/**
 * The whole file. Settings are written in `order`; anything else that was in
 * the file is kept, after them. Settings that are undefined are left out.
 */
export function writeDoc(data: Record<string, unknown>, order: readonly string[], body: string): string {
  const ordered: Record<string, unknown> = {};
  for (const key of [...order, ...Object.keys(data).filter((k) => !order.includes(k))]) {
    if (data[key] !== undefined) ordered[key] = data[key];
  }
  const front = stringify(ordered, { lineWidth: 0 });
  return `---\n${front}---\n${body ? '\n' + body : ''}`;
}
