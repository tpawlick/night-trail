/** The one source of truth for what is under, in front of and between things: terrain plus solids. */
import type { Vector3 } from 'three/webgpu';
import { clamp } from '../engine/noise';
import type { Solid, Surface, TerrainQuery } from './contracts';

const CELL = 8;
const key = (i: number, j: number): number => (i + 512) * 1024 + (j + 512);

export class Ground implements TerrainQuery {
  private cells = new Map<number, Solid[]>();
  private list: Solid[] = [];
  private land!: TerrainQuery;
  /** Everything registered, for debugging and tests. */
  get solids(): readonly Solid[] { return this.list; }

  /** The world hands over its terrain as soon as it exists. */
  setLand(land: TerrainQuery): void { this.land = land; }

  /** Begin another country with nothing in it. The one that was here is returned; `enter` goes back to it. */
  leave(): Country { const old = { cells: this.cells, solids: this.list, land: this.land }; this.cells = new Map(); this.list = []; return old; }
  /** Be in that country from now on; returns the one left. */
  enter(c: Country): Country { const old = { cells: this.cells, solids: this.list, land: this.land }; this.cells = c.cells; this.list = c.solids; this.land = c.land; return old; }

  height(x: number, z: number): number { return this.land.height(x, z); }
  normal(x: number, z: number, out: Vector3): Vector3 { return this.land.normal(x, z, out); }
  surface(x: number, z: number): Surface { return this.land.surface(x, z); }
  cover(x: number, z: number): number { return this.land.cover(x, z); }

  /** Rise per metre when heading along `yaw`. */
  grade(x: number, z: number, yaw: number, over = 1.2): number {
    const dx = -Math.sin(yaw) * over, dz = Math.cos(yaw) * over;
    return (this.height(x + dx, z + dz) - this.height(x - dx, z - dz)) / (2 * over);
  }

  add(...solids: Solid[]): void {
    for (const s of solids) {
      this.list.push(s);
      const R = s.r ?? Math.hypot(s.hx ?? 0, s.hz ?? 0);
      for (let i = Math.floor((s.x - R - 1) / CELL); i <= Math.floor((s.x + R + 1) / CELL); i++) for (let j = Math.floor((s.z - R - 1) / CELL); j <= Math.floor((s.z + R + 1) / CELL); j++) {
        const k = key(i, j), c = this.cells.get(k);
        if (c) c.push(s); else this.cells.set(k, [s]);
      }
    }
  }

  private near(x: number, z: number): readonly Solid[] { return this.cells.get(key(Math.floor(x / CELL), Math.floor(z / CELL))) ?? NONE; }

  /** Pushes a body of radius `r` standing at height `y` out of every solid. Returns true if it touched one. Low things under `step` metres are stepped over. */
  resolve(p: { x: number; z: number }, y: number, r: number, step = 0.35): boolean {
    let hit = false;
    for (let pass = 0; pass < 2; pass++) for (const s of this.near(p.x, p.z)) {
      if (s.off || s.top < y + step || s.base > y + 1.7) continue;
      const dx = p.x - s.x, dz = p.z - s.z;
      if (s.r !== undefined) {
        const d = Math.hypot(dx, dz), want = s.r + r;
        if (d >= want) continue;
        const k = d > 1e-4 ? want / d : 0;
        if (k) { p.x = s.x + dx * k; p.z = s.z + dz * k; } else p.x += want;
        hit = true;
      } else {
        // Into the box's own frame, where its local z axis looks along its yaw.
        const c = Math.cos(s.yaw ?? 0), n = Math.sin(s.yaw ?? 0), hx = s.hx!, hz = s.hz!;
        const u = dx * c + dz * n, v = -dx * n + dz * c;
        const cu = clamp(u, -hx, hx), cv = clamp(v, -hz, hz);
        let ou = u - cu, ov = v - cv;
        const d = Math.hypot(ou, ov);
        if (d >= r) continue;
        if (d > 1e-5) { ou = cu + (ou / d) * r; ov = cv + (ov / d) * r; }
        else if (hx - Math.abs(u) < hz - Math.abs(v)) { ou = Math.sign(u || 1) * (hx + r); ov = v; } else { ou = u; ov = Math.sign(v || 1) * (hz + r); }
        p.x = s.x + ou * c - ov * n; p.z = s.z + ou * n + ov * c;
        hit = true;
      }
    }
    return hit;
  }

  /** Is there something solid at this point, grown by `r`? */
  blocked(x: number, y: number, z: number, r = 0): boolean {
    for (const s of this.near(x, z)) {
      if (s.off || y > s.top || y < s.base - 0.5) continue;
      if (this.inside(s, x, z, r)) return true;
    }
    return false;
  }
  private inside(s: Solid, x: number, z: number, r: number): boolean {
    const dx = x - s.x, dz = z - s.z;
    if (s.r !== undefined) return dx * dx + dz * dz < (s.r + r) * (s.r + r);
    const c = Math.cos(s.yaw ?? 0), n = Math.sin(s.yaw ?? 0);
    return Math.abs(dx * c + dz * n) < s.hx! + r && Math.abs(-dx * n + dz * c) < s.hz! + r;
  }

  /**
   * How much of the view between two points is open: 0 hidden by land, wall or rock .. 1 clear. Brush on the way
   * thins it. Marches in steps of about a metre, so call it a few times a second per pair of eyes, not every frame.
   */
  sees(ax: number, ay: number, az: number, bx: number, by: number, bz: number): number {
    const dx = bx - ax, dy = by - ay, dz = bz - az, L = Math.hypot(dx, dz), n = Math.min(90, Math.max(2, Math.ceil(L / 0.9)));
    let open = 1;
    for (let i = 1; i < n; i++) {
      const u = i / n, x = ax + dx * u, y = ay + dy * u, z = az + dz * u, g = this.land.height(x, z);
      if (y < g) return 0;
      for (const s of this.near(x, z)) if (!s.off && s.sight !== false && y < s.top && y > s.base - 0.5 && this.inside(s, x, z, 0)) return 0;
      // Brush is about chest high; the ends of the line belong to the watcher and to `exposure`.
      if (y < g + 1.3 && u > 0.06 && u < 0.94) { const c = this.land.cover(x, z); if (c > 0.05) open *= 1 - 0.34 * c * (L / n); }
      if (open < 0.03) return 0;
    }
    return open;
  }
}
const NONE: readonly Solid[] = [];
/** A land with everything that stands on it. */
export interface Country { cells: Map<number, Solid[]>; solids: Solid[]; land: TerrainQuery }
