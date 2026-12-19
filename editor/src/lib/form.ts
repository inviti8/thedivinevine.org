// Small helpers the forms share.

/** A number typed into a text box, or NaN. Accepts "14", "14.5", " 3 ". */
export const num = (s: string) => (/^\d+(\.\d+)?$/.test(s.trim()) ? Number(s.trim()) : NaN);

/** A whole number typed into a text box, or NaN. */
export const whole = (s: string) => (/^\d+$/.test(s.trim()) ? Number(s.trim()) : NaN);

export const text = (v: unknown): string => (v === undefined || v === null ? '' : String(v));

/** Problems by field. Nested fields use a path such as "options.1.name". */
export type Problems = Record<string, string>;

/** The file name without ".mdx". */
export const slugOf = (path: string) => path.slice(path.lastIndexOf('/') + 1).replace(/\.mdx$/, '');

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

/** Problems the shared rules found that the plain-words checks did not: a safety net. */
export function backstop(problems: Problems, issues: { path: (string | number)[] }[]): Problems {
  for (const issue of issues) {
    const key = issue.path.join('.') || 'form';
    const covered = Object.keys(problems).some((k) => k === key || key.startsWith(k + '.') || k.startsWith(key + '.'));
    if (!covered) problems[key] = 'This value is not valid.';
  }
  return problems;
}
