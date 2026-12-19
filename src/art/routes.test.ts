import { describe, expect, it } from 'vitest';
import { statesFor, viewFor } from './routes';
import { scene } from './scene';
import type { ArtSceneConfig } from './types';

const config: ArtSceneConfig = {
  enabled: true,
  assets: [{ id: 'vine', type: 'placeholder' }, { id: 'jar', type: 'placeholder' }],
  defaultState: { vine: 'idle', jar: 'still' },
  views: { '/': { vine: 'bloom' }, '/shop': { vine: 'sway' }, '/shop/category': { vine: 'curl', jar: 'spin' } },
  transition: { crossfade: 0.6 },
};

describe('which animation a page asks for', () => {
  it('matches a page and the pages under it, the longest address winning', () => {
    expect(viewFor(config.views, '/')).toEqual({ vine: 'bloom' });
    expect(viewFor(config.views, '/shop')).toEqual({ vine: 'sway' });
    expect(viewFor(config.views, '/shop/')).toEqual({ vine: 'sway' });
    expect(viewFor(config.views, '/shop/evening-calm-tea')).toEqual({ vine: 'sway' });
    expect(viewFor(config.views, '/shop/category/teas')).toEqual({ vine: 'curl', jar: 'spin' });
  });

  it('does not treat the home page as covering everything, or a prefix of a word as a match', () => {
    expect(viewFor(config.views, '/about')).toBeNull();
    expect(viewFor(config.views, '/shopping')).toBeNull();
  });

  it('starts from the defaults on the first page and leaves things playing on pages that ask for nothing', () => {
    expect(statesFor(config, '/about', true)).toEqual({ vine: 'idle', jar: 'still' });
    expect(statesFor(config, '/shop', true)).toEqual({ vine: 'sway', jar: 'still' });
    expect(statesFor(config, '/about', false)).toBeNull();
    expect(statesFor(config, '/shop', false)).toEqual({ vine: 'sway' });
  });

  it("the site's own scene names only assets it has", () => {
    const ids = new Set(scene.assets.map((a) => a.id));
    for (const states of [scene.defaultState, ...Object.values(scene.views)]) {
      for (const id of Object.keys(states)) expect(ids.has(id)).toBe(true);
    }
  });
});
