// Which animation states a page address asks for. Kept apart from the drawing
// code so it can be tested without a browser.
import type { ArtSceneConfig } from './types';

const tidy = (path: string) => (path.length > 1 ? path.replace(/\/+$/, '') : path) || '/';

/** The entry in `views` that covers `path`: an exact match, or the longest address it sits under. */
export function viewFor(views: ArtSceneConfig['views'], path: string): Record<string, string> | null {
  const at = tidy(path);
  let best: string | null = null;
  for (const key of Object.keys(views)) {
    const base = tidy(key);
    const covers = at === base || (base !== '/' && at.startsWith(base + '/'));
    if (covers && (best === null || base.length > tidy(best).length)) best = key;
  }
  return best === null ? null : views[best];
}

/**
 * The states to move to on arriving at `path`. A page with no entry asks for
 * nothing (null): whatever is playing carries on. `first` is the first page of
 * the visit, which starts from the default state.
 */
export function statesFor(config: ArtSceneConfig, path: string, first: boolean): Record<string, string> | null {
  const view = viewFor(config.views, path);
  if (!view && !first) return null;
  return { ...(first ? config.defaultState : {}), ...(view ?? {}) };
}
