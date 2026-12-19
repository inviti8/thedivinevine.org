// The wording check (docs/EDITOR.md §3, DESIGN.md §9). Herbal products may not
// be described as treating a disease. This warns; it never blocks a save.
const CLAIMS = [
  'cure', 'cures', 'cured', 'curing', 'treat', 'treats', 'treated', 'treating', 'treatment',
  'prevent', 'prevents', 'prevented', 'preventing', 'prevention', 'heal', 'heals', 'healed', 'healing',
  'diagnose', 'diagnoses', 'diagnosis', 'mitigate', 'mitigates', 'remedy for', 'medicine for',
  'antibiotic', 'antiviral', 'anti-viral', 'antibacterial', 'anti-bacterial', 'anti-inflammatory',
  'fights infection', 'fights infections', 'disease', 'diseases',
];

const PATTERN = new RegExp(`\\b(${CLAIMS.map((c) => c.replace(/[-\s]/g, '[-\\s]')).join('|')})\\b`, 'gi');

/** The claim words found in these texts, each once, as written. */
export function claimWords(...texts: string[]): string[] {
  const found = new Map<string, string>();
  for (const text of texts) {
    for (const match of text.matchAll(PATTERN)) {
      const key = match[0].toLowerCase();
      if (!found.has(key)) found.set(key, match[0]);
    }
  }
  return [...found.values()];
}
