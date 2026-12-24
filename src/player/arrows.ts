/** Eight arrows, made once: they fly, stick or skitter, make a sound where they land and can be gathered up again. */
import { Mesh, MeshStandardNodeMaterial, Vector3, type Group } from 'three/webgpu';
import type { Sentry, Surface, Watch } from '../core/contracts';
import type { EventBus } from '../core/eventBus';
import type { Ground } from '../core/terrainQuery';
import { env } from '../engine/env';
import { clamp, lerp } from '../engine/noise';
import { T } from '../engine/tsl';
import { arrowShape } from '../kit/human/tools';

export const QUIVER = 8;
/** Metres per second off a full draw and off the shortest one that counts; share of speed lost per metre flown. */
const FULL = 45, WEAK = 15, DRAG = 0.0045, FALL = 9.81;
/** How far a landing carries, metres. Stone answers loudly: a way to make a guard look elsewhere. */
const CLATTER: Record<Surface, number> = { sand: 5, dirt: 7, grass: 5, brush: 8, scree: 12, rock: 12, water: 6 };
const AHEAD = new Vector3(0, 0, 1), D = new Vector3();

type Fate = 'held' | 'flying' | 'tumbling' | 'lying' | 'gone';
export interface Arrow { readonly mesh: Mesh; fate: Fate; x: number; y: number; z: number; vx: number; vy: number; vz: number; age: number; turn: number }

export class Quiver {
  private list: Arrow[] = [];

  constructor(root: Group, private ground: Ground, private watch: Watch, private bus: EventBus) {
    const m = new MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.8, metalness: 0 });
    m.name = 'arrows';
    // Pale cane keeps a breath of sky on it, so the eye can follow its flight in the dark.
    m.emissiveNode = T.vertexColor().rgb.mul(env.ambientSky).mul(0.55);
    const g = arrowShape(1).build().translate(0, 0, -0.76);
    for (let i = 0; i < QUIVER; i++) {
      const mesh = new Mesh(g, m);
      mesh.name = 'arrow'; mesh.visible = false; mesh.castShadow = false; mesh.receiveShadow = true;
      root.add(mesh);
      this.list.push({ mesh, fate: 'held', x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 0, turn: 0 });
    }
  }

  reset(): void { for (const a of this.list) { a.fate = 'held'; a.mesh.visible = false; } }

  /** How fast an arrow leaves the string, for aiming. */
  speed(power: number): number { return lerp(WEAK, FULL, clamp(power)); }

  /** `dx, dy, dz` is a unit direction. False when none is left. */
  loose(x: number, y: number, z: number, dx: number, dy: number, dz: number, power: number): boolean {
    for (const a of this.list) {
      if (a.fate !== 'held') continue;
      const v = this.speed(power);
      a.fate = 'flying'; a.age = 0; a.x = x; a.y = y; a.z = z; a.vx = dx * v; a.vy = dy * v; a.vz = dz * v;
      // Drawn a little thicker than life, or moonlight would lose it.
      a.mesh.scale.set(1.5, 1.5, 1.25); a.mesh.visible = true;
      this.show(a, 0);
      this.bus.emit('arrow:loose', { x, y, z, power });
      return true;
    }
    return false;
  }

  /** An arrow lying within reach, the closest one. */
  nearest(x: number, y: number, z: number, reach: number): Arrow | null {
    let best: Arrow | null = null, d0 = reach;
    for (const a of this.list) {
      if (a.fate !== 'lying' || Math.abs(a.y - y) > 1.5) continue;
      const d = Math.hypot(a.x - x, a.z - z);
      if (d < d0) { d0 = d; best = a; }
    }
    return best;
  }
  take(a: Arrow): void { a.fate = 'held'; a.mesh.visible = false; }

  update(dt: number): void {
    for (const a of this.list) {
      if (a.fate === 'flying') this.fly(a, dt);
      else if (a.fate === 'tumbling') this.tumble(a, dt);
      else if (a.fate === 'lying' && a.age < 0.7) {
        // The shaft hums for a moment after it strikes.
        a.age += dt;
        this.show(a, Math.sin(a.age * 95) * 0.055 * Math.exp(-a.age * 7) * a.turn);
      }
    }
  }

  private fly(a: Arrow, dt: number): void {
    const { ground } = this, v0 = Math.hypot(a.vx, a.vy, a.vz), n = clamp(Math.ceil((v0 * dt) / 0.34), 1, 10), h = dt / n;
    a.age += dt;
    for (let i = 0; i < n; i++) {
      const k = Math.min(0.5, DRAG * Math.hypot(a.vx, a.vy, a.vz) * h);
      a.vx -= a.vx * k; a.vy -= a.vy * k + FALL * h; a.vz -= a.vz * k;
      const bx = a.x + a.vx * h, by = a.y + a.vy * h, bz = a.z + a.vz * h;
      const met = this.watch.hit(a.x, a.y, a.z, bx, by, bz);
      if (met === 'dog') { this.land(a, bx, by, bz, ground.surface(bx, bz), true); return; }
      if (met) { this.wound(a, met); return; }
      if (ground.blocked(bx, by, bz, 0)) { this.land(a, a.x, a.y, a.z, 'rock', true); return; }
      const g = ground.height(bx, bz);
      if (by <= g) {
        const over = Math.max(0, a.y - ground.height(a.x, a.z)), u = over / Math.max(1e-4, over + g - by), s = ground.surface(bx, bz);
        this.land(a, lerp(a.x, bx, u), lerp(a.y, by, u), lerp(a.z, bz, u), s, s === 'rock' || s === 'scree');
        return;
      }
      a.x = bx; a.y = by; a.z = bz;
    }
    this.show(a, 0);
    if (a.age > 9) { a.fate = 'gone'; a.mesh.visible = false; }
  }

  /** This is blood on a raid. The guard falls and the arrow goes with him. */
  private wound(a: Arrow, s: Sentry): void {
    a.fate = 'gone'; a.mesh.visible = false;
    // The contract's `strike` knows only the man; the second word tells a watch that listens how it was done.
    (this.watch as Watch & { strike(s: Sentry, how?: 'club' | 'arrow'): void }).strike(s, 'arrow');
  }

  private land(a: Arrow, x: number, y: number, z: number, surface: Surface, hard: boolean): void {
    const v = Math.max(1e-3, Math.hypot(a.vx, a.vy, a.vz));
    if (hard) {
      a.x = x; a.y = y + 0.02; a.z = z;
      a.vx *= -0.07; a.vz *= -0.07; a.vy = 1.1 + Math.abs(a.vy) * 0.06;
      a.turn = 9 + (Math.abs(x * 7.3 + z * 3.1) % 6); a.fate = 'tumbling'; a.age = 0;
    } else {
      // Buried to a hand's breadth.
      a.x = x + (a.vx / v) * 0.1; a.y = y + (a.vy / v) * 0.1; a.z = z + (a.vz / v) * 0.1;
      a.turn = clamp(v / 30, 0.3, 1.2); a.fate = 'lying'; a.age = 0;
    }
    a.mesh.scale.set(1.35, 1.35, 1);
    this.show(a, 0);
    this.bus.emit('arrow:land', { x, y, z, surface });
    this.bus.emit('noise', { x, z, range: CLATTER[surface], kind: 'arrow', from: 'raiders' });
  }

  /** Off stone: over and over, then flat on the ground. */
  private tumble(a: Arrow, dt: number): void {
    a.age += dt; a.vy -= FALL * dt;
    a.x += a.vx * dt; a.y += a.vy * dt; a.z += a.vz * dt;
    const g = this.ground.height(a.x, a.z) + 0.018, w = a.age * a.turn;
    if (a.y <= g || a.age > 4) {
      a.y = g; a.fate = 'lying'; a.age = 1; a.vy = 0;
      a.vx = Math.cos(w); a.vz = Math.sin(w);
      this.show(a, 0);
      return;
    }
    D.set(Math.cos(w * 0.7), Math.sin(w), Math.sin(w * 0.7)).normalize();
    a.mesh.position.set(a.x, a.y, a.z); a.mesh.quaternion.setFromUnitVectors(AHEAD, D);
  }

  /** Put the drawn arrow where the counted one is, its point leading. */
  private show(a: Arrow, shiver: number): void {
    const v = Math.max(1e-3, Math.hypot(a.vx, a.vy, a.vz));
    D.set(a.vx / v, a.vy / v + shiver, a.vz / v).normalize();
    a.mesh.position.set(a.x, a.y, a.z);
    a.mesh.quaternion.setFromUnitVectors(AHEAD, D);
  }
}
