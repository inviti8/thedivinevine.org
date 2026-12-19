// What the art layer shows, and which animation each page asks for (DESIGN.md §5).
// No real art exists yet, so the one asset is the built-in placeholder. When art
// arrives, add it to `assets` (type 'gltf' with a file under public/art/) and
// name its animation clips in `defaultState` and `views`.
import type { ArtSceneConfig } from './types';

export const scene: ArtSceneConfig = {
  enabled: true,
  assets: [{ id: 'sky', type: 'placeholder' }],
  defaultState: { sky: 'idle' },
  views: {
    '/': { sky: 'bloom' },
    '/shop': { sky: 'sway' },
    '/booking': { sky: 'curl' },
  },
  transition: { crossfade: 0.6 },
};
