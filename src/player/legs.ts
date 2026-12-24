/**
 * Feet on uneven ground at night: quick to answer, heavy enough to feel, stopped by walls, horses and slopes that
 * nobody can climb. Knows nothing about keys or poses; it is told a wanted velocity and moves the man.
 */
import { Vector3 } from 'three/webgpu';
import type { Herd, Horse, MissionLayout, PlayerState } from '../core/contracts';
import type { Ground } from '../core/terrainQuery';
import { clamp, damp, smooth } from '../engine/noise';

/** Metres per second on good level ground. */
export const PACE = { crouch: 1.5, walk: 2.6, jog: 5.2 } as const;
/** Rise per metre at which feet give way: the tangent of 42 degrees. */
const STEEP = 0.9;
/** Half width of a man, and how close to a horse's spine he can stand. */
const BODY = 0.3, FLANK = 0.6;
/** Nobody slides faster than this, m/s. */
const SLIDE = 6;

const N = new Vector3();
/** Slope at a point: rise per metre toward +x and +z, and how steep altogether. */
const S = { x: 0, z: 0, steep: 0 };

export class Legs {
  /** Velocity the legs make, m/s. */
  vx = 0; vz = 0;
  /** Rise per metre the way the body faces, smoothed. */
  grade = 0;
  /** 0 firm .. 1 carried away down a slope. */
  sliding = 0;
  private sx = 0; private sz = 0;

  constructor(private ground: Ground, private place: { layout: MissionLayout }) {}

  stop(): void { this.vx = this.vz = this.sx = this.sz = this.sliding = 0; }

  /** Stand at a place at once. */
  put(p: PlayerState, x: number, z: number): void {
    const { bounds: b } = this.place.layout;
    p.pos.x = clamp(x, b.minX + 3, b.maxX - 3); p.pos.z = clamp(z, b.minZ + 3, b.maxZ - 3);
    p.pos.y = this.ground.height(p.pos.x, p.pos.z);
    p.vel.set(0, 0, 0); p.speed = 0; p.surface = this.ground.surface(p.pos.x, p.pos.z);
    this.stop();
    this.grade = clamp(this.ground.grade(p.pos.x, p.pos.z, p.yaw, 0.8), -1, 1);
  }

  private slope(x: number, z: number): void {
    this.ground.normal(x, z, N);
    const q = 1 / Math.max(0.12, N.y);
    S.x = -N.x * q; S.z = -N.z * q; S.steep = Math.hypot(S.x, S.z);
  }

  /** One step of the way with a wanted velocity `wx, wz`. Pass no herd and horses are walked through (while working at one). */
  move(p: PlayerState, wx: number, wz: number, dt: number, herd: Herd | null): void {
    const { ground } = this, { pos } = p, x0 = pos.x, y0 = pos.y, z0 = pos.z;

    // ---------------------------------------------------------------- slopes
    this.slope(x0, z0);
    if (S.steep > STEEP) {
      // Loose ground carries him down the fall line; he can still steer across it, never up.
      const pull = (Math.min(10, 3 + (S.steep - STEEP) * 12) * dt) / S.steep, up = (wx * S.x + wz * S.z) / S.steep;
      this.sx -= S.x * pull; this.sz -= S.z * pull;
      if (up > 0) { wx -= (S.x / S.steep) * up; wz -= (S.z / S.steep) * up; }
    } else { const k = Math.exp(-7 * dt); this.sx *= k; this.sz *= k; }
    let slide = Math.hypot(this.sx, this.sz);
    if (slide > SLIDE) { this.sx *= SLIDE / slide; this.sz *= SLIDE / slide; slide = SLIDE; }
    this.sliding = smooth(0.6, 2.6, slide);
    const want = Math.hypot(wx, wz);
    if (want > 0.1) {
      // A face too steep to climb turns him along it before he stands on it.
      this.slope(x0 + (wx / want) * 0.45, z0 + (wz / want) * 0.45);
      const up = (wx * S.x + wz * S.z) / Math.max(1e-4, S.steep);
      if (S.steep > STEEP && up > 0) { wx -= (S.x / S.steep) * up; wz -= (S.z / S.steep) * up; }
    }

    // ---------------------------------------------------------------- weight
    const had = Math.hypot(this.vx, this.vz), go = Math.hypot(wx, wz);
    // A crouched step answers at once; a run takes three strides to build and one to stop.
    const k = go > had ? (go > 3.4 ? 5 : 10) : go > 0.1 ? 8 : had > 3.4 ? 7 : 12;
    this.vx = damp(this.vx, wx, k, dt); this.vz = damp(this.vz, wz, k, dt);
    if (go < 0.01 && Math.hypot(this.vx, this.vz) < 0.07) this.vx = this.vz = 0;

    // ---------------------------------------------------------------- obstacles
    pos.x += (this.vx + this.sx) * dt; pos.z += (this.vz + this.sz) * dt;
    if (herd) { for (const h of herd.horses) this.beside(pos, h, dt); for (const h of herd.ponies) this.beside(pos, h, dt); }
    const hit = ground.resolve(pos, y0, BODY), { bounds: b } = this.place.layout;
    pos.x = clamp(pos.x, b.minX + 3, b.maxX - 3); pos.z = clamp(pos.z, b.minZ + 3, b.maxZ - 3);
    const ax = (pos.x - x0) / dt, az = (pos.z - z0) / dt, a = Math.hypot(ax, az), v = Math.hypot(this.vx + this.sx, this.vz + this.sz);
    // What a wall took from him he has to build up again.
    if (hit && a < v) { this.vx = ax - this.sx; this.vz = az - this.sz; }

    // ---------------------------------------------------------------- the ground under him
    const h = ground.height(pos.x, pos.z);
    pos.y = clamp(damp(y0, h, 26, dt), h - 0.1, h + 0.14);
    p.speed = Math.min(a, v + 0.3);
    p.vel.set(ax, (pos.y - y0) / dt, az);
    p.surface = ground.surface(pos.x, pos.z);
    this.grade = damp(this.grade, clamp(ground.grade(pos.x, pos.z, p.yaw, 0.8), -1, 1), 9, dt);
  }

  /** Horses are large and warm and in the way. A walking one shoulders him aside rather than through. */
  private beside(pos: Vector3, h: Horse, dt: number): void {
    const dx = pos.x - h.pos.x, dz = pos.z - h.pos.z;
    if (dx * dx + dz * dz > 2.9 || Math.abs(pos.y - h.pos.y) > 1.6) return;
    const fx = -Math.sin(h.yaw), fz = Math.cos(h.yaw), along = clamp(dx * fx + dz * fz, -0.75, 0.8);
    const ex = dx - fx * along, ez = dz - fz * along, d = Math.hypot(ex, ez);
    if (d >= FLANK) return;
    const k = (FLANK - d) * (1 - Math.exp(-16 * dt));
    if (d > 1e-3) { pos.x += (ex / d) * k; pos.z += (ez / d) * k; } else { pos.x -= fz * k; pos.z += fx * k; }
  }
}
