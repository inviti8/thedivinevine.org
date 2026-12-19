// Stand-in art until real art exists (DESIGN.md §5 "v1: stubbed"): slow drifting
// gold stars and a crescent moon. Its four states look different on purpose, so
// page triggers, persistence across pages and the reduced-motion fallback can all
// be seen working now.
import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Group, Mesh, MeshBasicMaterial, Points, PointsMaterial, Shape,
  ShapeGeometry, Vector2,
} from 'three';
import type { ArtAdapter, ArtContext, PlayOptions } from './types';

const GILT = 0xc9a24b;
const STARS = 120;

interface Look {
  /** How fast the stars drift upward (screen heights per second). */
  drift: number;
  /** Side-to-side swing of the stars. */
  sway: number;
  /** Turn of the whole star field (radians per second). */
  swirl: number;
  starOpacity: number;
  moonScale: number;
  /** The moon's tilt, in radians. */
  moonTilt: number;
  moonOpacity: number;
}

const LOOKS: Record<string, Look> = {
  idle: { drift: 0.012, sway: 0, swirl: 0, starOpacity: 0.45, moonScale: 1, moonTilt: 0.35, moonOpacity: 0.5 },
  bloom: { drift: 0.03, sway: 0.004, swirl: 0, starOpacity: 0.8, moonScale: 1.3, moonTilt: 0.2, moonOpacity: 0.7 },
  sway: { drift: 0.012, sway: 0.03, swirl: 0, starOpacity: 0.55, moonScale: 0.9, moonTilt: 0.6, moonOpacity: 0.45 },
  curl: { drift: 0.006, sway: 0, swirl: 0.05, starOpacity: 0.6, moonScale: 1.1, moonTilt: -0.5, moonOpacity: 0.6 },
};
const KEYS = Object.keys(LOOKS.idle) as (keyof Look)[];

/** A crescent with its points at the top and bottom, opening to the right. */
function crescent(): ShapeGeometry {
  const points: Vector2[] = [];
  const steps = 32;
  // Outer edge: the left half of a circle of radius 1, top to bottom.
  for (let i = 0; i <= steps; i++) {
    const a = Math.PI / 2 + (Math.PI * i) / steps;
    points.push(new Vector2(Math.cos(a), Math.sin(a)));
  }
  // Inner edge: back up along a wider circle through the same two points.
  const c = 0.6;
  const r = Math.hypot(c, 1);
  const half = Math.atan2(1, c);
  for (let i = 1; i < steps; i++) {
    const a = Math.PI + half - (2 * half * i) / steps;
    points.push(new Vector2(c + r * Math.cos(a), r * Math.sin(a)));
  }
  return new ShapeGeometry(new Shape(points));
}

export class PlaceholderAdapter implements ArtAdapter {
  private ctx!: ArtContext;
  private group = new Group();
  private stars!: Points<BufferGeometry, PointsMaterial>;
  private moon!: Mesh<ShapeGeometry, MeshBasicMaterial>;
  /** Each star's own place and pace: x, y, speed, phase. */
  private seeds = new Float32Array(STARS * 4);
  private now: Look = { ...LOOKS.idle };
  private target: Look = LOOKS.idle;
  private blend = 0;
  private time = 0;
  private turn = 0;

  async load(ctx: ArtContext) {
    this.ctx = ctx;
    for (let i = 0; i < STARS; i++) {
      this.seeds[i * 4] = Math.random() * 2 - 1;
      this.seeds[i * 4 + 1] = Math.random() * 2 - 1;
      this.seeds[i * 4 + 2] = 0.5 + Math.random();
      this.seeds[i * 4 + 3] = Math.random() * Math.PI * 2;
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(STARS * 3), 3));
    this.stars = new Points(
      geometry,
      new PointsMaterial({ color: GILT, size: 2.5, sizeAttenuation: false, transparent: true, depthTest: false, blending: AdditiveBlending })
    );
    this.moon = new Mesh(crescent(), new MeshBasicMaterial({ color: GILT, transparent: true, depthTest: false }));
    this.group.add(this.stars, this.moon);
    ctx.scene.add(this.group);
    this.update(0);
  }

  play(state: string, { crossfade }: PlayOptions) {
    const look = LOOKS[state];
    if (!look) return;
    this.target = look;
    this.blend = crossfade;
    if (crossfade <= 0) this.now = { ...look };
  }

  update(dt: number) {
    this.time += dt;
    // Ease each value toward its target; `blend` seconds gets most of the way there.
    const k = this.blend > 0 ? 1 - Math.exp((-3 * dt) / this.blend) : 1;
    for (const key of KEYS) this.now[key] += (this.target[key] - this.now[key]) * k;
    const look = this.now;
    const { aspect } = this.ctx;

    this.turn += look.swirl * dt;
    const cos = Math.cos(this.turn);
    const sin = Math.sin(this.turn);
    const positions = this.stars.geometry.attributes.position as BufferAttribute;
    for (let i = 0; i < STARS; i++) {
      const s = i * 4;
      // Drift upward and wrap round, so the field never empties.
      this.seeds[s + 1] += look.drift * this.seeds[s + 2] * dt;
      if (this.seeds[s + 1] > 1.05) this.seeds[s + 1] = -1.05;
      const x = this.seeds[s] * aspect + Math.sin(this.time * 0.8 + this.seeds[s + 3]) * look.sway * 4;
      const y = this.seeds[s + 1];
      positions.setXYZ(i, x * cos - y * sin, x * sin + y * cos, 0);
    }
    positions.needsUpdate = true;
    this.stars.material.opacity = look.starOpacity * (0.85 + 0.15 * Math.sin(this.time * 1.3));

    // The moon hangs at the top right corner of the page's marked element when there is one
    // (so it follows the page as it scrolls), otherwise at the top right of the screen. Either
    // way it keeps to the edge, clear of the text in the middle.
    const size = 0.09 * look.moonScale * Math.min(1, aspect * 1.2); // smaller on a narrow screen
    const anchor = this.ctx.anchor('hero') ?? this.ctx.anchor('booking');
    const edge = aspect - size * 1.6;
    const x = anchor ? Math.min(edge, anchor.x + anchor.width - size) : edge;
    const y = anchor ? anchor.y + anchor.height - size * 1.4 : 0.62;
    this.moon.position.set(x, y, 0);
    this.moon.scale.setScalar(size);
    this.moon.rotation.z = look.moonTilt + Math.sin(this.time * 0.4) * 0.03;
    this.moon.material.opacity = look.moonOpacity;
  }

  dispose() {
    this.ctx.scene.remove(this.group);
    this.stars.geometry.dispose();
    this.stars.material.dispose();
    this.moon.geometry.dispose();
    this.moon.material.dispose();
  }
}
