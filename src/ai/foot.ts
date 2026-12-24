/**
 * Getting about on foot (or paw): a coarse net of places one can walk between, and a body that finds its way along it,
 * bends round what stands in between and never gives up in a corner.
 */
import { Vector3 } from 'three/webgpu';
import type { BuildContext, MissionLayout, Surface, World } from '../core/contracts';
import type { Ground } from '../core/terrainQuery';
import { angleDelta, clamp, damp } from '../engine/noise';
import { FORDS, PATH } from '../world/canyonShape';

/** Rise per metre nobody walks up, and drop nobody walks down. */
const STEEP = 0.85, DROP = 1.1;

/** Places and the open ways between them. Built once; asking for the way costs a few microseconds and no memory. */
export class Nav {
  readonly n: number;
  readonly x: Float64Array; readonly z: Float64Array;
  /** 1 where brush or rock gives cover. */
  readonly hidden: Uint8Array;
  private way: Float32Array; private dist: Float64Array; private back: Int16Array; private shut: Uint8Array; private tried: Uint8Array;
  private inside = -1; private outside = -1;

  constructor(private ground: Ground, private world: World, layout: MissionLayout) {
    const xs: number[] = [], zs: number[] = [], hid: number[] = [];
    const add = (x: number, z: number, cover = 0): number => {
      if (ground.blocked(x, ground.height(x, z) + 0.5, z, 0.4)) return -1;
      for (let i = 0; i < xs.length; i++) if (Math.hypot(xs[i] - x, zs[i] - z) < 1.2) { hid[i] = Math.max(hid[i], cover); return i; }
      xs.push(x); zs.push(z); hid.push(cover);
      return xs.length - 1;
    };
    const { corral: c, sentries, dog, wash, draw, brush, boulders, start, crewStart, ponies, fire } = layout, { gate } = c, gx = -Math.sin(gate.yaw), gz = Math.cos(gate.yaw);
    this.outside = add(gate.x + gx * 2.1, gate.z + gz * 2.1); this.inside = add(gate.x - gx * 2.1, gate.z - gz * 2.1);
    for (const s of sentries.rounds) add(s.x, s.z);
    for (const s of dog) add(s.x, s.z);
    for (let i = 0; i < 14; i++) { const a = (i / 14) * Math.PI * 2; add(c.x + Math.cos(a) * (c.rx + 2.6), c.z + Math.sin(a) * (c.rz + 2.6)); }
    for (const [u, v] of [[0, 0], [0.5, 0.35], [-0.5, 0.35], [0.5, -0.4], [-0.45, -0.45]]) add(c.x + u * c.rx, c.z + v * c.rz);
    for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; add(fire.x + Math.cos(a) * 4.2, fire.z + Math.sin(a) * 4.2); }
    for (const line of [wash, draw]) for (let i = 0; i < line.length - 1; i++) {
      const a = line[i], b = line[i + 1], k = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.z - a.z) / 15));
      for (let j = 0; j < k; j++) add(a.x + ((b.x - a.x) * j) / k, a.z + ((b.z - a.z) * j) / k);
    }
    // On the side away from the fire, where a man lies in its shadow.
    for (const b of brush) { const d = Math.hypot(b.x - fire.x, b.z - fire.z) || 1; add(b.x + ((b.x - fire.x) / d) * b.r * 0.55, b.z + ((b.z - fire.z) / d) * b.r * 0.55, 1); }
    for (const b of boulders) { const d = Math.hypot(b.x - fire.x, b.z - fire.z) || 1; add(b.x + ((b.x - fire.x) / d) * (b.r + 0.75), b.z + ((b.z - fire.z) / d) * (b.r + 0.75), 1); }
    for (const p of ponies) add(p.x + 1.4, p.z - 1.2);
    for (const p of [start, crewStart.veteran, crewStart.youth]) add(p.x, p.z);
    // One way down from the bench, and the places where the banks of the wash are broken: both sides of each.
    for (const p of PATH) add(p.x, p.z);
    for (const [x, z] of FORDS) {
      let i = 0, best = Infinity;
      for (let j = 0; j < wash.length - 1; j++) { const d = Math.hypot((wash[j].x + wash[j + 1].x) / 2 - x, (wash[j].z + wash[j + 1].z) / 2 - z); if (d < best) { best = d; i = j; } }
      const dx = wash[i + 1].x - wash[i].x, dz = wash[i + 1].z - wash[i].z, d = Math.hypot(dx, dz);
      for (const s of [-9, -4.5, 0, 4.5, 9]) add(x + (dz / d) * s, z - (dx / d) * s);
    }
    this.n = xs.length;
    this.x = Float64Array.from(xs); this.z = Float64Array.from(zs); this.hidden = Uint8Array.from(hid);
    const n = this.n;
    this.way = new Float32Array(n * n).fill(Infinity); this.dist = new Float64Array(n); this.back = new Int16Array(n); this.shut = new Uint8Array(n); this.tried = new Uint8Array(n);
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const d = Math.hypot(xs[i] - xs[j], zs[i] - zs[j]);
      if (d < 27 && this.open(xs[i], zs[i], xs[j], zs[j], 0.36)) this.way[i * n + j] = this.way[j * n + i] = d;
    }
    if (this.inside >= 0 && this.outside >= 0) this.way[this.inside * n + this.outside] = this.way[this.outside * n + this.inside] = 4.2;
  }

  /** Can one walk straight from one place to the other? */
  open(ax: number, az: number, bx: number, bz: number, r: number): boolean {
    const { ground } = this, dx = bx - ax, dz = bz - az, d = Math.hypot(dx, dz), n = Math.max(1, Math.ceil(d / 0.7));
    let h = ground.height(ax, az);
    for (let i = 1; i <= n; i++) {
      const x = ax + (dx * i) / n, z = az + (dz * i) / n, y = ground.height(x, z), rise = ((y - h) * n) / Math.max(d, 0.1);
      if (rise > STEEP || rise < -DROP || ground.blocked(x, y + 0.45, z, i === n ? r * 0.5 : r)) return false;
      h = y;
    }
    return true;
  }

  /** Marks what can be reached directly from a place, nearest first, a handful at most. */
  private attach(x: number, z: number, put: boolean): number {
    const { tried, dist } = this;
    let best = -1, bestD = Infinity;
    tried.fill(0);
    for (let k = 0, found = 0; k < 14 && found < 5; k++) {
      let i = -1, d0 = 34;
      for (let j = 0; j < this.n; j++) if (!tried[j]) { const d = Math.hypot(this.x[j] - x, this.z[j] - z); if (d < d0) { d0 = d; i = j; } }
      if (i < 0) break;
      tried[i] = 1;
      if (d0 > 1 && !this.open(x, z, this.x[i], this.z[i], 0.34)) continue;
      found++;
      if (put) { dist[i] = d0; this.back[i] = -1; }
      else if (dist[i] + d0 < bestD) { bestD = dist[i] + d0; best = i; }
    }
    return best;
  }

  /** The first place to head for on the way from a to b, written into `out`. `dread` adds metres to places one would rather avoid. */
  next(ax: number, az: number, bx: number, bz: number, out: { x: number; z: number }, dread: Float32Array | null = null): void {
    out.x = bx; out.z = bz;
    if (!dread && this.open(ax, az, bx, bz, 0.34)) return;
    const { n, dist, back, shut, way } = this, barred = this.world.gate.open < 0.99;
    dist.fill(Infinity); shut.fill(0);
    this.attach(ax, az, true);
    for (;;) {
      let i = -1, d = Infinity;
      for (let j = 0; j < n; j++) if (!shut[j] && dist[j] < d) { d = dist[j]; i = j; }
      if (i < 0) break;
      shut[i] = 1;
      for (let j = 0; j < n; j++) {
        const w = way[i * n + j];
        if (w === Infinity || shut[j] || (barred && ((i === this.inside && j === this.outside) || (i === this.outside && j === this.inside)))) continue;
        const e = d + w + (dread ? dread[j] : 0);
        if (e < dist[j]) { dist[j] = e; back[j] = i; }
      }
    }
    let i = this.attach(bx, bz, false);
    if (i < 0 || dist[i] === Infinity) return;
    // Straight there only if that is no longer than what the net offers.
    if (dread && dist[i] > Math.hypot(bx - ax, bz - az) && Math.hypot(bx - ax, bz - az) < 9 && this.open(ax, az, bx, bz, 0.34)) return;
    while (back[i] >= 0) i = back[i];
    // Standing on it already: the one after, or the goal itself.
    if (Math.hypot(this.x[i] - ax, this.z[i] - az) < 1.1) {
      let j = this.attach(bx, bz, false);
      if (j === i) return;
      while (back[j] >= 0 && back[j] !== i) j = back[j];
      i = j;
    }
    out.x = this.x[i]; out.z = this.z[i];
  }
}

let net: Nav | null = null;
/** One net for guards, dog and companions. */
export const campNav = (ctx: BuildContext, world: World): Nav => (net ??= new Nav(ctx.ground, world, ctx.layout));

const TRY = [0.4, 0.8, 1.25, 1.75, 2.3];

/** A body that walks. */
export class Foot {
  readonly pos = new Vector3();
  yaw = 0; speed = 0;
  /** Rise per metre the way it goes, smoothed. */
  grade = 0; surface: Surface = 'dirt';
  /** Pushes from others, spent at the next step. */
  nx = 0; nz = 0;
  private way = { x: 0, z: 0 }; private goalX = 1e9; private goalZ = 1e9; private route = 0;
  private bend = 0; private side = 1; private plan = 0; private feel = 0;
  private stuck = 0; private sx = 0; private sz = 0; private round = 0;

  constructor(readonly ground: Ground, readonly nav: Nav, private girth = 0.3, private quick = 9) {}

  place(x: number, z: number, yaw: number): void {
    this.pos.set(x, this.ground.height(x, z), z); this.yaw = angleDelta(0, yaw); this.speed = this.nx = this.nz = this.bend = this.stuck = this.round = this.route = 0; this.goalX = this.goalZ = 1e9;
    this.sx = x; this.sz = z; this.surface = this.ground.surface(x, z); this.grade = 0;
  }
  dist(x: number, z: number): number { return Math.hypot(x - this.pos.x, z - this.pos.z); }
  yawTo(x: number, z: number): number { return Math.atan2(-(x - this.pos.x), z - this.pos.z); }

  /** Metres of free way along `yaw`. */
  clear(yaw: number, reach: number): number {
    const { ground, pos } = this, dx = -Math.sin(yaw), dz = Math.cos(yaw), step = 0.6;
    let h = pos.y;
    for (let d = step; d <= reach; d += step) {
      const x = pos.x + dx * d, z = pos.z + dz * d, y = ground.height(x, z), rise = (y - h) / step;
      if (rise > STEEP || rise < -DROP || ground.blocked(x, y + 0.45, z, this.girth)) return d - step;
      h = y;
    }
    return reach;
  }
  private steer(dt: number, want: number): number {
    if ((this.plan -= dt) <= 0) {
      this.plan = 0.14;
      const reach = 1.3 + this.speed * 0.6, straight = this.clear(want, reach);
      this.bend = 0;
      if (straight < reach) {
        let best = straight / reach + 0.04;
        for (const off of TRY) for (let k = 0; k < 2; k++) {
          const b = off * (k ? -this.side : this.side), score = this.clear(want + b, reach) / reach - off * 0.2 - k * 0.08;
          if (score > best) { best = score; this.bend = b; }
        }
        if (this.bend) this.side = Math.sign(this.bend);
      }
    }
    return want + this.bend;
  }

  /** Turn on the spot. True when it looks that way. */
  face(dt: number, yaw: number, rate = 4): boolean {
    const d = angleDelta(this.yaw, yaw);
    this.yaw = angleDelta(0, this.yaw + clamp(d * 5, -rate, rate) * dt);
    return Math.abs(d) < 0.12;
  }

  /** One step along a course. */
  step(dt: number, wantYaw: number, wantSpeed: number): void {
    if (dt <= 0) return;
    const { ground, pos } = this;
    if (wantSpeed > 0.05) this.face(dt, wantYaw, this.speed > 3 ? 5 : 6.5);
    const d = Math.abs(angleDelta(this.yaw, wantYaw)), g = (this.grade = damp(this.grade, clamp(ground.grade(pos.x, pos.z, this.yaw, 0.8), -1, 1), 9, dt));
    let v = wantSpeed * (wantSpeed > 0.05 ? 1 - 0.75 * clamp((d - 0.5) / 1.4) : 1);
    v *= g > 0 ? 1 / (1 + g * 1.4) : 1 - 0.3 * clamp(-g);
    this.speed = damp(this.speed, v, v > this.speed ? this.quick * 0.5 : this.quick, dt);
    if (this.speed < 0.03 && wantSpeed < 0.05) this.speed = 0;
    const x0 = pos.x, z0 = pos.z;
    pos.x += -Math.sin(this.yaw) * this.speed * dt + this.nx; pos.z += Math.cos(this.yaw) * this.speed * dt + this.nz;
    this.nx = this.nz = 0;
    if (ground.resolve(pos, pos.y, this.girth)) { const a = Math.hypot(pos.x - x0, pos.z - z0) / dt; if (a < this.speed) this.speed = damp(this.speed, a, 10, dt); }
    const y = ground.height(pos.x, pos.z), run = Math.hypot(pos.x - x0, pos.z - z0);
    if (run > 1e-4 && (y - pos.y) / run > 1.3) { pos.x = x0; pos.z = z0; } else pos.y = y;
    if ((this.feel -= dt) <= 0) { this.feel = 0.2; this.surface = ground.surface(pos.x, pos.z); }
  }

  /** Walks to a place by whatever way there is. Returns the metres still to go, as the crow flies. */
  go(dt: number, x: number, z: number, pace: number, dread: Float32Array | null = null): number {
    const { way, pos } = this, left = this.dist(x, z);
    this.route -= dt;
    if (this.route <= 0 || Math.hypot(x - this.goalX, z - this.goalZ) > 2.5 || (this.dist(way.x, way.z) < 1 && left > 1)) {
      this.route = 1.3 + left * 0.01; this.goalX = x; this.goalZ = z;
      this.nav.next(pos.x, pos.z, x, z, way, dread);
    }
    let yaw = this.yawTo(way.x, way.z), v = pace * (left < 1.4 ? clamp(left * 0.75 + 0.15) : 1);
    if (left < 0.25) v = 0;
    if (this.round > 0) { this.round -= dt; yaw += this.side * 1.5; }
    else if (v > 0.4) {
      if ((this.stuck += dt) > 1.4) { if (this.dist(this.sx, this.sz) < 0.4 * Math.min(1, pace)) { this.round = 1.1; this.side = -this.side; this.route = 0; } this.stuck = 0; this.sx = pos.x; this.sz = pos.z; }
    } else { this.stuck = 0; this.sx = pos.x; this.sz = pos.z; }
    this.step(dt, v > 0 ? this.steer(dt, yaw) : this.yaw, v);
    return left;
  }
  /** Straight there round whatever stands in the way, where there is no net of paths. Returns the metres still to go. */
  toward(dt: number, x: number, z: number, pace: number): number {
    const left = this.dist(x, z);
    let yaw = this.yawTo(x, z), v = left < 0.25 ? 0 : pace * (left < 1.4 ? clamp(left * 0.75 + 0.15) : 1);
    if (this.round > 0) { this.round -= dt; yaw += this.side * 1.5; }
    else if (v > 0.4) {
      if ((this.stuck += dt) > 1.4) { if (this.dist(this.sx, this.sz) < 0.4 * Math.min(1, pace)) { this.round = 1.1; this.side = -this.side; } this.stuck = 0; this.sx = this.pos.x; this.sz = this.pos.z; }
    } else { this.stuck = 0; this.sx = this.pos.x; this.sz = this.pos.z; }
    this.step(dt, v > 0 ? this.steer(dt, yaw) : this.yaw, v);
    return left;
  }
  stand(dt: number): void { this.step(dt, this.yaw, 0); }
}
