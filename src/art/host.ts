// Runs the art layer: one Three.js scene on one canvas, drawn over the page
// (DESIGN.md §5). Loaded only when the layer is on and the browser can draw it,
// so Three.js is never downloaded otherwise.
import { OrthographicCamera, Scene, WebGLRenderer } from 'three';
import { GltfAdapter } from './gltf';
import { PlaceholderAdapter } from './placeholder';
import { statesFor } from './routes';
import { SkelformAdapter } from './skelform';
import type { ArtAdapter, ArtAsset, ArtContext, ArtSceneConfig } from './types';

const MAX_PIXEL_RATIO = 2;
/** A frame that took longer than this (a background tab waking up) is treated as this long. */
const MAX_STEP = 0.1;

function adapterFor(asset: ArtAsset): ArtAdapter {
  switch (asset.type) {
    case 'gltf':
      return new GltfAdapter(asset);
    case 'skelform':
      return new SkelformAdapter(asset);
    default:
      return new PlaceholderAdapter();
  }
}

export interface ArtHost {
  /** The visitor arrived at a page: move to the states it asks for. */
  setRoute(path: string): void;
  /** Ask one asset for a state directly (e.g. a small reaction to "add to cart"). */
  trigger(assetId: string, state: string): void;
  dispose(): void;
}

export interface HostOptions {
  /** Draw single still frames instead of animating (reduced motion, low-power devices). */
  still: boolean;
}

/** Throws if the browser can't create a WebGL canvas; the caller then leaves the layer off. */
export async function createArtHost(canvas: HTMLCanvasElement, config: ArtSceneConfig, { still }: HostOptions): Promise<ArtHost> {
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' });
  renderer.setClearColor(0x000000, 0);
  const scene = new Scene();
  const camera = new OrthographicCamera(-1, 1, 1, -1, -10, 10);

  const ctx: ArtContext = {
    scene,
    camera,
    aspect: 1,
    anchor(name) {
      // A still picture isn't redrawn as the page scrolls, so it can't follow an element: it would be
      // left behind over whatever scrolls into that spot. Still art keeps to its place on the screen.
      if (still) return null;
      const el = document.querySelector(`[data-art-anchor="${CSS.escape(name)}"]`);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const w = window.innerWidth;
      const h = window.innerHeight;
      if (r.bottom < 0 || r.top > h || !r.width) return null;
      // Pixels to scene units: the viewport is 2 units tall and 2 × aspect wide.
      const unit = 2 / h;
      return { x: (r.left - w / 2) * unit, y: (h / 2 - r.bottom) * unit, width: r.width * unit, height: r.height * unit };
    },
  };

  const adapters = new Map<string, ArtAdapter>();
  function resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    ctx.aspect = w / h;
    camera.left = -ctx.aspect;
    camera.right = ctx.aspect;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO));
    renderer.setSize(w, h, false);
    for (const a of adapters.values()) a.resize?.();
    if (still) drawStill();
  }

  let first = true;
  function setRoute(path: string) {
    const states = statesFor(config, path, first);
    first = false;
    if (states) {
      for (const [id, state] of Object.entries(states)) {
        adapters.get(id)?.play(state, { crossfade: still ? 0 : config.transition.crossfade });
      }
    }
    if (still) drawStill();
  }

  function drawStill() {
    for (const a of adapters.values()) a.update(0);
    renderer.render(scene, camera);
  }

  let frame = 0;
  let last = 0;
  function tick(time: number) {
    frame = requestAnimationFrame(tick);
    const dt = Math.min((time - last) / 1000, MAX_STEP);
    last = time;
    for (const a of adapters.values()) a.update(dt);
    renderer.render(scene, camera);
  }
  function start() {
    if (still || frame) return;
    last = performance.now();
    frame = requestAnimationFrame(tick);
  }
  function stop() {
    cancelAnimationFrame(frame);
    frame = 0;
  }
  // Nothing is drawn while the tab can't be seen.
  const onVisibility = () => (document.hidden ? stop() : start());

  resize();
  // One asset failing to load (a missing file, an unsupported format) must not take the others down.
  await Promise.all(
    config.assets.map(async (asset) => {
      const adapter = adapterFor(asset);
      try {
        await adapter.load(ctx);
        adapters.set(asset.id, adapter);
      } catch (err) {
        console.warn(`[art] "${asset.id}" could not be loaded:`, err);
      }
    })
  );

  window.addEventListener('resize', resize);
  document.addEventListener('visibilitychange', onVisibility);
  setRoute(location.pathname);
  if (!document.hidden) start();

  return {
    setRoute,
    trigger(assetId, state) {
      adapters.get(assetId)?.play(state, { crossfade: still ? 0 : config.transition.crossfade });
      if (still) drawStill();
    },
    dispose() {
      stop();
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVisibility);
      for (const a of adapters.values()) a.dispose();
      renderer.dispose();
    },
  };
}
