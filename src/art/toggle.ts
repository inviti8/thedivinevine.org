// Whether the art layer is on for this visitor. The site-wide switch is `enabled`
// in ./scene.ts. A browser can override it for itself by opening any page with
// `?art=on` or `?art=off` (remembered until `?art=default`), which is how the art
// is worked on and previewed while it is switched off for everyone else.
const KEY = 'art-layer';

export type ArtChoice = 'on' | 'off' | null;

/** What a page address asks for: 'on', 'off', 'default' (forget the choice) or nothing. */
export function choiceFrom(search: string): 'on' | 'off' | 'default' | null {
  const value = new URLSearchParams(search).get('art');
  return value === 'on' || value === 'off' || value === 'default' ? value : null;
}

/** The decision, given the site-wide switch and this browser's remembered choice. */
export const decide = (siteDefault: boolean, remembered: ArtChoice) => (remembered ? remembered === 'on' : siteDefault);

/** Reads the address and the remembered choice (updating it), and returns whether to show the layer. */
export function artLayerOn(siteDefault: boolean): boolean {
  let remembered: ArtChoice = null;
  try {
    const asked = choiceFrom(location.search);
    if (asked === 'default') localStorage.removeItem(KEY);
    else if (asked) localStorage.setItem(KEY, asked);
    const stored = localStorage.getItem(KEY);
    remembered = stored === 'on' || stored === 'off' ? stored : null;
  } catch {
    // Storage is blocked (private browsing in some browsers): the address alone decides, for this page only.
    const asked = choiceFrom(location.search);
    remembered = asked === 'on' || asked === 'off' ? asked : null;
  }
  return decide(siteDefault, remembered);
}
