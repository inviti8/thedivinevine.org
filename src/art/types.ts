// The art layer's contract (DESIGN.md §5). One canvas is drawn over every page;
// each piece of art is an "asset" handled by an adapter for its format.
import type { Camera, Scene } from 'three';

/** What an adapter is given to draw into. Coordinates: x from -aspect to +aspect, y from -1 (bottom) to +1 (top). */
export interface ArtContext {
  scene: Scene;
  camera: Camera;
  /** Viewport width divided by height; updated on resize before `resize` is called. */
  aspect: number;
  /**
   * Where a page element marked `data-art-anchor="name"` currently is, in the
   * same coordinates, or null when the page has no such element (or it is off screen).
   * Always null when the layer is drawing still frames, which can't follow a scrolling page.
   */
  anchor(name: string): { x: number; y: number; width: number; height: number } | null;
}

export interface PlayOptions {
  /** Seconds to blend from the current state to the new one. 0 switches at once. */
  crossfade: number;
}

/** Every art format implements this. */
export interface ArtAdapter {
  load(ctx: ArtContext): Promise<void>;
  /** Move to a named animation state. Unknown names are ignored. */
  play(state: string, options: PlayOptions): void;
  /** Advance by `dt` seconds. Called once per drawn frame. */
  update(dt: number): void;
  /** The viewport changed shape. */
  resize?(): void;
  dispose(): void;
}

export interface ArtAsset {
  id: string;
  type: 'placeholder' | 'gltf' | 'skelform';
  /** The file, for formats that have one. */
  src?: string;
  /** gltf: size on screen, where 1 is half the viewport height. */
  scale?: number;
  /** gltf: where it sits, in the coordinates described on ArtContext. */
  position?: [x: number, y: number];
}

export interface ArtSceneConfig {
  /** false switches the layer off for everyone (no canvas work, no Three.js download), except a browser opened with ?art=on. */
  enabled: boolean;
  assets: ArtAsset[];
  /** The state each asset is in when a page asks for nothing: { assetId: stateName }. */
  defaultState: Record<string, string>;
  /** States asked for by page address. A longer address wins; "/shop" also covers "/shop/anything". */
  views: Record<string, Record<string, string>>;
  transition: { crossfade: number };
}
