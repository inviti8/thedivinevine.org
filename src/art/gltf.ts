// 3D art exported as glTF/GLB, with its animation clips as the named states
// (DESIGN.md §5). Written against standard Three.js; nothing uses it until a
// .glb is added to the scene in ./scene.ts, so it has not been run with real art.
import { AnimationMixer, AmbientLight, DirectionalLight, Group, LoopRepeat, type AnimationAction, type AnimationClip } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { ArtAdapter, ArtAsset, ArtContext, PlayOptions } from './types';

export class GltfAdapter implements ArtAdapter {
  private ctx!: ArtContext;
  private root = new Group();
  private mixer: AnimationMixer | null = null;
  private clips: AnimationClip[] = [];
  private current: AnimationAction | null = null;

  constructor(private asset: ArtAsset) {}

  async load(ctx: ArtContext) {
    this.ctx = ctx;
    if (!this.asset.src) throw new Error(`art asset "${this.asset.id}" has no file`);
    const gltf = await new GLTFLoader().loadAsync(this.asset.src);
    this.clips = gltf.animations;
    this.mixer = new AnimationMixer(gltf.scene);
    this.root.add(gltf.scene, new AmbientLight(0xffffff, 1.2), new DirectionalLight(0xffffff, 1.5));
    this.root.scale.setScalar(this.asset.scale ?? 1);
    const [x, y] = this.asset.position ?? [0, 0];
    this.root.position.set(x, y, 0);
    ctx.scene.add(this.root);
  }

  play(state: string, { crossfade }: PlayOptions) {
    const clip = this.clips.find((c) => c.name === state);
    if (!clip || !this.mixer) return;
    const next = this.mixer.clipAction(clip);
    if (next === this.current) return;
    next.reset().setLoop(LoopRepeat, Infinity).play();
    if (this.current && crossfade > 0) this.current.crossFadeTo(next, crossfade, false);
    else this.current?.stop();
    this.current = next;
  }

  update(dt: number) {
    this.mixer?.update(dt);
  }

  dispose() {
    this.mixer?.stopAllAction();
    this.ctx.scene.remove(this.root);
    this.root.traverse((node) => {
      const mesh = node as { geometry?: { dispose(): void }; material?: { dispose(): void } | { dispose(): void }[] };
      mesh.geometry?.dispose();
      for (const m of [mesh.material].flat()) m?.dispose();
    });
  }
}
