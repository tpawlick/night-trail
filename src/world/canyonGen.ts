/**
 * Everything about the land that takes time to work out, done in the workers. `height` cuts a band of
 * the canyon, `dress` looks at the finished land and decides what lies on it, what grows on it, where
 * the moon does not reach and where nobody can walk. Pure: no Three in here.
 */
import type { MissionLayout, Surface } from '../core/contracts';
import { Noise, clamp, lerp, rng, smooth, type Rng } from '../engine/noise';
import { COTTONWOODS, HOUSE, campBlocks, inBlock, outsideCorral } from './campPlan';
import { BASIN, BENCH, CELL, Line, NX, NZ, PATH_HALF, Shape, X0, Z0, slabs } from './canyonShape';
import type { Grid } from './grid';

export type CanyonJob =
  | { kind: 'height'; layout: MissionLayout; moon: readonly number[]; from: number; to: number }
  | { kind: 'dress'; layout: MissionLayout; moon: readonly number[]; h: Float32Array; edge: Float32Array }
  | { kind: 'beyond'; layout: MissionLayout; moon: readonly number[]; rings: readonly number[]; step: number };

/** Rows `from` to `to` of the grid: heights, and metres outside the edge of the room. */
export interface Band { h: Float32Array; edge: Float32Array }
export interface Apron { pos: Float32Array; columns: number }

/** What a plant list holds per plant. */
export const STRIDE = 5;
export const SPECIES = ['sage', 'juniper', 'pinon', 'mesquite', 'yucca', 'pear', 'dead', 'stone'] as const;
export type Species = (typeof SPECIES)[number];
/** x, z, scale, yaw, random; per plant, one list per species. */
export type Sown = Record<Species, Float32Array>;

export const SURFACES: readonly Surface[] = ['sand', 'dirt', 'grass', 'brush', 'scree', 'rock', 'water'];
const S = { sand: 0, dirt: 1, grass: 2, brush: 3, scree: 4, rock: 5, water: 6 } as const;

export interface Dress {
  /** Half floats, two per point: x and z of the surface normal. */
  relief: Uint16Array;
  /** Half floats, four per point: height the moon's shade reaches from the land alone, the same with trees and walls, the land itself, openness. */
  veil: Uint16Array;
  /** Bytes, four per point: sand, earth, gravel, scree. */
  layA: Uint8Array;
  /** Bytes, four per point: damp, churned by hooves, bare rock, distance from the middle of the wagon road (64 per metre, 255 = no road). */
  layB: Uint8Array;
  kinds: Uint8Array;
  cover: Uint8Array;
  /** How thick the grass stands, and how tall it is, 0..255. */
  grass: Uint8Array;
  tall: Uint8Array;
  /** x, z of every post of the invisible fence at the foot of ground too steep to climb. */
  fence: Float32Array;
  sown: Sown;
}

// ---- numbers a graphics card can filter ------------------------------------------

const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
export function half(v: number): number {
  f32[0] = v;
  const b = u32[0], sign = (b >>> 16) & 0x8000, e = ((b >>> 23) & 255) - 112, m = b & 0x7fffff;
  if (e <= 0) return sign;
  if (e >= 31) return sign | 0x7bff;
  const r = ((e << 10) | (m >>> 13)) + ((m >>> 12) & 1);
  return sign | Math.min(r, 0x7bff);
}
export const byte = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 255 : (v * 255 + 0.5) | 0);

// ---- jobs ------------------------------------------------------------------------

export function canyonJob(j: CanyonJob): unknown {
  const shape = new Shape(j.layout, j.moon);
  if (j.kind === 'height') {
    const n = (j.to - j.from) * NX, out: Band = { h: new Float32Array(n), edge: new Float32Array(n) };
    for (let r = j.from, k = 0; r < j.to; r++) for (let i = 0; i < NX; i++, k++) { out.h[k] = shape.at(X0 + i * CELL, Z0 + r * CELL); out.edge[k] = shape.edge; }
    return out;
  }
  if (j.kind === 'beyond') return apron(shape, j.rings, j.step);
  return dress(shape, j.layout, j.moon, j.h, j.edge);
}

/** Rings of points round the grid, wider and wider apart, for the land nobody ever reaches. */
export function apron(shape: { beyond(x: number, z: number): number }, rings: readonly number[], step: number, { cell: CELL, x0: X0, z0: Z0, nx: NX, nz: NZ }: Grid = BASIN): Apron {
  const W = (NX - 1) * CELL, D = (NZ - 1) * CELL, border: number[] = [];
  const side = (x: number, z: number, dx: number, dz: number, l: number): void => { for (let s = 0; s < l; s += step) border.push(x + dx * s, z + dz * s); };
  side(X0, Z0, 1, 0, W); side(X0 + W, Z0, 0, 1, D); side(X0 + W, Z0 + D, -1, 0, W); side(X0, Z0 + D, 0, -1, D);
  const n = border.length / 2, pos = new Float32Array(rings.length * n * 3);
  let o = 0;
  for (const r of rings) for (let i = 0; i < n; i++) {
    const x = border[i * 2], z = border[i * 2 + 1], cz = clamp(z, Z0 + W / 2, Z0 + D - W / 2), l = Math.hypot(x, z - cz) || 1;
    const px = x + (x / l) * r, pz = z + ((z - cz) / l) * r;
    pos[o++] = px; pos[o++] = shape.beyond(px, pz) - (r < 1 ? 0.12 : 0); pos[o++] = pz;
  }
  return { pos, columns: n };
}

/** Which parts of the ground are taken, so that nothing grows through anything else. */
export class Plot {
  private m = new Map<number, number[]>();
  private key(x: number, z: number): number { return (Math.floor(x / 4) + 500) * 2000 + Math.floor(z / 4) + 500; }
  free(x: number, z: number, r: number): boolean {
    for (let i = -1; i <= 1; i++) for (let k = -1; k <= 1; k++) {
      const c = this.m.get(this.key(x + i * 4, z + k * 4));
      if (c) for (let q = 0; q < c.length; q += 3) { const dx = c[q] - x, dz = c[q + 1] - z, w = c[q + 2] + r; if (dx * dx + dz * dz < w * w) return false; }
    }
    return true;
  }
  take(x: number, z: number, r: number): void { const k = this.key(x, z), c = this.m.get(k); if (c) c.push(x, z, r); else this.m.set(k, [x, z, r]); }
}

function dress(shape: Shape, L: MissionLayout, moon: readonly number[], h: Float32Array, edge: Float32Array): Dress {
  const N = NX * NZ, n1 = new Noise(5201), n2 = new Noise(5202);
  const at = (x: number, z: number): number => { const i = clamp(Math.round((x - X0) / CELL), 0, NX - 1), k = clamp(Math.round((z - Z0) / CELL), 0, NZ - 1); return k * NX + i; };
  const blocks = campBlocks(L), road = new Line(L.road, 1), rounds = new Line(L.sentries.rounds, 1, true), dog = new Line(L.dog, 1, true);
  const out: Dress = {
    relief: new Uint16Array(N * 2), veil: new Uint16Array(N * 4), layA: new Uint8Array(N * 4), layB: new Uint8Array(N * 4), kinds: new Uint8Array(N), cover: new Uint8Array(N),
    grass: new Uint8Array(N), tall: new Uint8Array(N), fence: new Float32Array(0), sown: {} as Sown,
  };
  const { layA, layB, kinds, cover, grass, tall, relief } = out, slope = new Float32Array(N), bank = new Float32Array(N).fill(9);
  const bench = (x: number, z: number): number => (Math.hypot((x - BENCH.x) / BENCH.rx, (z - BENCH.z) / BENCH.rz) - 1) * BENCH.rx;

  // ---- what the ground is made of ----
  for (let k = 0, o = 0; k < NZ; k++) for (let i = 0; i < NX; i++, o++) {
    const x = X0 + i * CELL, z = Z0 + k * CELL, y = h[o], d = edge[o];
    const l = i ? h[o - 1] : y, r = i < NX - 1 ? h[o + 1] : y, b = k ? h[o - NX] : y, f = k < NZ - 1 ? h[o + NX] : y;
    const gx = (r - l) / (2 * CELL), gz = (f - b) / (2 * CELL), g = Math.hypot(gx, gz), q = 1 / Math.sqrt(1 + g * g);
    relief[o * 2] = half(-gx * q); relief[o * 2 + 1] = half(-gz * q);
    slope[o] = g;
    const a = n1.at(x / 9, z / 9), c = n2.at(x / 3.1, z / 3.1), wide = n1.at(x / 27 + 40, z / 27);

    const w = shape.wash.near(x, z), wd = w.d, wz = w.z, ws = w.s, wo = w.d * w.side, u = wd < 12 ? shape.bank(x, z) : 9, live = smooth(150, 122, z);
    bank[o] = u;
    let sand = smooth(1.05, 0.5, u + c * 0.25) * live;
    if (u < 2.6) sand = Math.max(sand, 0.45 * smooth(2.6, 1.1, u) * smooth(-0.1, 0.35, a) * live);

    // Bare trodden earth: the yard, the pen, the road, and the beat the guard walks every night.
    const rd = road.near(x, z), rs = rd.d, onRoad = smooth(2.3, 1.1, rd.d + c * 0.3) * smooth(4, 10, Math.hypot(x - L.fire.x, z - L.fire.z)) * smooth(60, 40, z), cor = outsideCorral(L, x, z);
    let yard = Math.max(smooth(7, 1.4, cor), smooth(10, 4, Math.hypot(x - L.fire.x, z - L.fire.z)), smooth(9, 3, Math.hypot(x - L.corral.gate.x, z - L.corral.gate.z - 4)), smooth(5, 1.5, Math.hypot(x - L.ramada.x, z - L.ramada.z)), smooth(4.6, 1.6, Math.hypot(x - L.cart.x, z - L.cart.z)));
    const hx = Math.abs(x - L.house.x) - HOUSE.hz, hz = Math.abs(z - L.house.z) - HOUSE.hx;
    yard = Math.max(yard, smooth(5.5, 1, Math.hypot(Math.max(0, hx), Math.max(0, hz))));
    yard = smooth(0.25, 0.7, yard + a * 0.35 + c * 0.12);
    const beat = z < -6 && x < 32 && x > -48 ? 0.75 * smooth(0.75, 0.25, rounds.near(x, z).d + c * 0.15) : 0;
    const climb = x > 48 && z < 8 && z > -50 ? 0.85 * smooth(2.2, 1, shape.path.near(x, z).d + c * 0.4) : 0;
    const churn = Math.max(smooth(0.4, -0.6, cor), smooth(4.5, 1.5, Math.hypot(x - L.corral.gate.x, z - L.corral.gate.z - 1.5)), 0.5 * onRoad);

    let scree = 0;
    for (const s of L.scree) { const e = Math.hypot(x - s.x, z - s.z); if (e < s.r + 4) scree = Math.max(scree, smooth(s.r + 1, s.r - 1.6, e + 1.8 * c + 1.4 * a)); }
    if (d > -5) scree = Math.max(scree, smooth(-4.2, -0.4, d + a * 2.2) * 0.9 * smooth(1, 0.6, g));
    scree *= 1 - Math.max(yard, sand, climb);

    // Bare stone: anything steep, and slabs showing through on the bench.
    const m = bench(x, z);
    let rock = smooth(0.62, 0.95, g);
    if (m < 2.5) rock = Math.max(rock, smooth(2.5, 0, m) * smooth(0.36, 0.5, slabs(x / 2.4, z / 2.4, 75) + 0.4 * a) * 0.95);
    if (d > 3 && m > 1) rock = Math.max(rock, 0.55 + 0.4 * c);
    rock *= 1 - 0.8 * climb;
    const earth = Math.max(yard, onRoad * 0.9, beat, climb, 0.3 * smooth(0.1, 0.5, -wide));
    const south = smooth(-84, -110, z), high = smooth(112, 130, z);
    const gravel = clamp(Math.max(0.75 * smooth(0.12, 0.42, a + 0.25 * c), 0.7 * smooth(2.2, 1.1, u) * smooth(0.8, 1.05, u), 0.6 * south, high * (0.35 + 0.5 * smooth(-0.2, 0.3, a)))) * (1 - 0.8 * yard) * (1 - sand);
    let damp = smooth(5.5, 1.6, wd) * smooth(-86, -98, z);
    for (const t of COTTONWOODS) damp = Math.max(damp, 0.55 * smooth(6, 2, Math.hypot(x - t.x, z - t.z)));
    layA[o * 4] = byte(sand); layA[o * 4 + 1] = byte(earth); layA[o * 4 + 2] = byte(gravel); layA[o * 4 + 3] = byte(scree);
    layB[o * 4] = byte(damp); layB[o * 4 + 1] = byte(churn); layB[o * 4 + 2] = byte(rock); layB[o * 4 + 3] = clamp(Math.round(rs * 64 + (1 - onRoad) * 255), 0, 255);

    const open = (1 - earth) * (1 - sand) * (1 - 0.92 * scree) * (1 - 0.5 * gravel) * (1 - rock) * smooth(0.8, 0.45, g);
    const thick = open * (0.4 + 0.6 * smooth(-0.35, 0.3, wide + 0.4 * a)) * (1 + 0.5 * damp), high2 = smooth(0.08, 0.34, n1.at(x / 15 + 30, z / 15) + 0.2 * c) * smooth(0.3, 0.6, thick);
    grass[o] = byte(thick); tall[o] = byte(high2);
    cover[o] = byte(thick * (0.1 + 0.36 * high2));

    const thread = Math.abs(wo - 0.4 * Math.sin(ws / 4));
    kinds[o] = wz < -99 && thread < 0.5 && wd < 3 ? S.water : g > 0.85 || rock > 0.55 ? S.rock : sand > 0.5 ? S.sand : scree > 0.5 ? S.scree : thick > 0.36 ? S.grass : S.dirt;
  }

  // ---- what grows on it ----
  const plot = new Plot(), lists: Record<Species, number[]> = { sage: [], juniper: [], pinon: [], mesquite: [], yucca: [], pear: [], dead: [], stone: [] };
  const put = (k: Species, x: number, z: number, s: number, r: Rng): void => { lists[k].push(x, z, s, r() * 6.2832, r()); };
  const stamp = (x: number, z: number, r: number, c: number, brush: boolean): void => {
    const R = Math.ceil((r * 1.15) / CELL), i0 = Math.round((x - X0) / CELL), k0 = Math.round((z - Z0) / CELL);
    for (let k = Math.max(0, k0 - R); k <= Math.min(NZ - 1, k0 + R); k++) for (let i = Math.max(0, i0 - R); i <= Math.min(NX - 1, i0 + R); i++) {
      const e = Math.hypot(X0 + i * CELL - x, Z0 + k * CELL - z), o = k * NX + i;
      cover[o] = Math.max(cover[o], byte(c * smooth(r * 1.12, r * 0.74, e)));
      if (brush && e < r * 0.96 && kinds[o] !== S.water) kinds[o] = S.brush;
      if (e < r * 0.8) grass[o] = Math.min(grass[o], 110);
    }
  };
  /** Room for a plant of radius `r`: off every way that somebody walks, off the camp, out of the wash. */
  const clear = (x: number, z: number, r: number): boolean => {
    if (outsideCorral(L, x, z) < 2.4 + r || bank[at(x, z)] < 1.05) return false;
    if (rounds.near(x, z).d < 1.1 + r || dog.near(x, z).d < 0.8 + r || road.near(x, z).d < 1.5 + r || shape.path.near(x, z).d < PATH_HALF + r) return false;
    if (Math.hypot(x - L.fire.x, z - L.fire.z) < 5 + r) return false;
    for (const b of blocks) if (inBlock(b, x, z, 0.8 + r)) return false;
    for (const p of [...L.ponies, L.start, L.crewStart.veteran, L.crewStart.youth]) if (Math.hypot(x - p.x, z - p.z) < 1.5 + r) return false;
    return plot.free(x, z, r);
  };
  for (const b of L.boulders) plot.take(b.x, b.z, Math.min(4, b.r));
  for (const t of COTTONWOODS) plot.take(t.x, t.z, 0.8);

  // The hiding places first, exactly where the mission wants them.
  L.brush.forEach((b, n) => {
    const r = rng(7100 + n * 13);
    const ring = (count: number, at0: number, s: number): void => {
      const turn = r() * 6.28;
      for (let i = 0; i < count; i++) { const a = turn + ((i + (r() - 0.5) * 0.5) / count) * 6.2832, e = b.r * (at0 + (r() - 0.5) * 0.12); put('sage', b.x + Math.cos(a) * e, b.z + Math.sin(a) * e, s * (0.85 + r() * 0.35), r); }
    };
    if (b.kind === 'sage') { put('sage', b.x, b.z, 1.4, r); ring(6, 0.48, 1.25); ring(9, 0.84, 1.05); }
    else { put(b.kind, b.x, b.z, b.r / (b.kind === 'juniper' ? 1.85 : 2.2), r); ring(5, 0.5, 1.05); ring(7, 0.86, 0.95); }
    plot.take(b.x, b.z, b.r + 0.3);
    stamp(b.x, b.z, b.r, 0.95, true);
  });

  const r = rng(7301), J = COTTONWOODS.length;
  /** Throw plants at the map until enough have found a place they like. */
  const sow = (k: Species, count: number, size: (r: Rng) => number, wide: number, like: (x: number, z: number, o: number) => number, zone: readonly [number, number, number, number] = [-140, 140, -136, 336], each?: (x: number, z: number, s: number) => void): void => {
    for (let n = 0, tries = count * 60; n < count && tries > 0; tries--) {
      const x = lerp(zone[0], zone[1], r()), z = lerp(zone[2], zone[3], r()), o = at(x, z);
      if (r() > like(x, z, o)) continue;
      const s = size(r);
      if (edge[o] < 4 || bench(x, z) < 3 ? !clear(x, z, s * wide) : !plot.free(x, z, s * wide)) continue;
      put(k, x, z, s, r); plot.take(x, z, s * wide); n++;
      each?.(x, z, s);
    }
  };
  const flat = (o: number, g = 0.55): number => (slope[o] < g ? 1 : 0);
  const near = (x: number, z: number): number => (x > -70 && x < 104 ? smooth(340, 300, z) : 0);
  sow('mesquite', 16, (q) => 0.6 + q() * 0.4, 1.7, (_x, z, o) => (bank[o] > 1.4 && bank[o] < 4 && z < 116 ? 1 : 0), [10, 62, -118, 100]);
  sow('juniper', 26, (q) => 0.7 + q() * 0.5, 1.5, (_x, _z, o) => (edge[o] > -9 && edge[o] < -1.5 ? flat(o) : 0));
  sow('pinon', 16, (q) => 0.8 + q() * 0.5, 1.4, (_x, _z, o) => (edge[o] > -8 && edge[o] < -1 ? flat(o) : 0));
  // Two trees frame the view from the bench; nothing else may stand in front of it.
  put('juniper', 80.2, -9.6, 0.95, r); put('pinon', 83.4, -39.6, 1, r);
  stamp(80.2, -9.6, 1.3, 0.7, true);
  plot.take(80.2, -9.6, 1.7); plot.take(83.4, -39.6, 1.5);
  const stage = (x: number, z: number): number => (x > 62 && x < 95 && z > -47 && z < 3 ? 0 : 1);
  // Trees on ledges and along the rims: they draw the skyline.
  sow('juniper', 190, (q) => 0.7 + q() * 0.9, 1.6, (x, z, o) => (edge[o] > 5 ? flat(o, 0.7) * (edge[o] < 45 ? 1 : 0.25) * stage(x, z) : 0));
  sow('pinon', 90, (q) => 0.8 + q() * 0.7, 1.5, (x, z, o) => (edge[o] > 9 ? flat(o, 0.7) * (edge[o] < 45 ? 1 : 0.25) * stage(x, z) : 0));
  sow('sage', 620, (q) => 0.5 + q() * q() * 0.65, 0.55, (x, z, o) => (edge[o] < 3 || bench(x, z) < 1 ? flat(o, 0.7) * near(x, z) * (0.12 + 0.88 * smooth(0, 0.35, n1.at(x / 17 + 9, z / 17))) * (1 - layA[o * 4 + 1] / 255) : 0), undefined, (x, z, s) => stamp(x, z, 0.72 * s, 0.42 * s, true));
  sow('yucca', 170, (q) => 0.6 + q() * 0.6, 0.45, (x, z, o) => (edge[o] > -16 && edge[o] < 9 ? flat(o, 0.8) * near(x, z) * (0.3 + 0.7 * smooth(0, 0.3, n2.at(x / 14, z / 14))) : 0));
  sow('pear', 90, (q) => 0.6 + q() * 0.6, 0.55, (x, z, o) => (edge[o] > -22 && edge[o] < 6 ? flat(o, 0.6) * near(x, z) : 0));
  sow('dead', 70, (q) => 0.6 + q() * 0.7, 0.7, (x, z, o) => (edge[o] < 1 ? flat(o, 0.5) * near(x, z) * (bank[o] < 5 ? 1 : 0.35) : 0));
  // Loose stones where the ground says so, big blocks only at the very foot of the walls.
  sow('stone', 170, (q) => 0.7 + q() * q() * 1.3, 0.8, (x, z, o) => (edge[o] > -3 && edge[o] < 2.5 ? flat(o, 0.9) * near(x, z) : 0));
  sow('stone', 1500, (q) => 0.1 + q() * q() * 0.32, 0.5, (x, z, o) => (edge[o] < 4 || bench(x, z) < 1 ? near(x, z) * clamp(layA[o * 4 + 3] / 255 + 0.35 * (layA[o * 4 + 2] / 255) + 0.02) : 0));
  for (const k of SPECIES) out.sown[k] = Float32Array.from(lists[k]);

  // ---- where the moon does not reach ----
  const tops = h.slice();
  const raise = (x: number, z: number, reach: number, top: (x: number, z: number) => number): void => {
    const R = Math.ceil(reach / CELL), i0 = Math.round((x - X0) / CELL), k0 = Math.round((z - Z0) / CELL);
    for (let k = Math.max(0, k0 - R); k <= Math.min(NZ - 1, k0 + R); k++) for (let i = Math.max(0, i0 - R); i <= Math.min(NX - 1, i0 + R); i++) { const o = k * NX + i, t = top(X0 + i * CELL, Z0 + k * CELL); if (t > 0) tops[o] = Math.max(tops[o], h[o] + t); }
  };
  const dome = (x: number, z: number, R: number, H: number): void => raise(x, z, R, (px, pz) => { const e = ((px - x) ** 2 + (pz - z) ** 2) / (R * R); return e < 1 ? H * Math.sqrt(1 - e) : 0; });
  for (const b of blocks) raise(b.x, b.z, Math.hypot(b.hx, b.hz) + 0.5, (x, z) => (inBlock(b, x, z, 0.1) ? b.h : 0));
  for (const b of L.boulders) dome(b.x, b.z, b.r, b.h);
  for (const b of L.brush) dome(b.x, b.z, b.r, b.kind === 'sage' ? 1.2 : b.r * 1.35);
  for (let i = 0; i < J; i++) { const t = COTTONWOODS[i]; dome(t.x, t.z, t.h * 0.36, t.h); }
  for (const k of ['juniper', 'pinon', 'mesquite'] as const) { const v = lists[k]; for (let i = k === 'pinon' ? 0 : L.brush.filter((b) => b.kind === k).length * STRIDE; i < v.length; i += STRIDE) dome(v[i], v[i + 1], 1.5 * v[i + 2], (k === 'pinon' ? 4.6 : k === 'juniper' ? 2.9 : 2.3) * v[i + 2]); }
  const bare = shade(h, moon), full = shade(tops, moon), soft = blur(h, 4), broad = blur(h, 14);
  for (let o = 0; o < N; o++) {
    const q = o * 4;
    out.veil[q] = half(bare[o]); out.veil[q + 1] = half(full[o]); out.veil[q + 2] = half(h[o]);
    out.veil[q + 3] = half(clamp(1 - 0.2 * (soft[o] - h[o]) - 0.03 * (broad[o] - h[o]), 0.4, 1.25));
  }
  out.fence = fence(L, shape, h, edge, bench);
  return out;
}

/** Height below which the moon is hidden, for every point: walked row by row away from the moon. */
export function shade(h: Float32Array, moon: readonly number[], { cell: CELL, nx: NX, nz: NZ }: Grid = BASIN): Float32Array {
  const out = new Float32Array(NX * NZ).fill(-999), flat = Math.hypot(moon[0], moon[2]), run = CELL / (moon[2] / flat), dx = ((moon[0] / flat) * run) / CELL, drop = (moon[1] / flat) * run;
  for (let k = NZ - 2; k >= 0; k--) for (let i = 0; i < NX; i++) {
    const x = clamp(i + dx, 0, NX - 1), a = Math.floor(x), b = Math.min(NX - 1, a + 1), f = x - a, p = (k + 1) * NX;
    out[k * NX + i] = lerp(Math.max(h[p + a], out[p + a]), Math.max(h[p + b], out[p + b]), f) - drop;
  }
  return out;
}

/** Box blur of `r` cells either way. */
export function blur(h: Float32Array, r: number, { nx: NX, nz: NZ }: Grid = BASIN): Float32Array {
  const t = new Float32Array(h.length), out = new Float32Array(h.length), w = 2 * r + 1;
  for (let k = 0; k < NZ; k++) {
    let s = 0;
    for (let i = -r; i <= r; i++) s += h[k * NX + clamp(i, 0, NX - 1)];
    for (let i = 0; i < NX; i++) { t[k * NX + i] = s / w; s += h[k * NX + Math.min(NX - 1, i + r + 1)] - h[k * NX + Math.max(0, i - r)]; }
  }
  for (let i = 0; i < NX; i++) {
    let s = 0;
    for (let k = -r; k <= r; k++) s += t[clamp(k, 0, NZ - 1) * NX + i];
    for (let k = 0; k < NZ; k++) { out[k * NX + i] = s / w; s += t[Math.min(NZ - 1, k + r + 1) * NX + i] - t[Math.max(0, k - r) * NX + i]; }
  }
  return out;
}

/**
 * Walk everywhere one can walk from the bench, in steps of a metre, and put a post on every square that
 * stopped us: too steep, too far up the rubble, or the edge of the map.
 */
function fence(L: MissionLayout, shape: Shape, h: Float32Array, edge: Float32Array, bench: (x: number, z: number) => number): Float32Array {
  const W = (NX - 1) / 2, D = (NZ - 1) / 2, state = new Uint8Array(W * D), B = L.bounds;
  const walk = (i: number, k: number): boolean => {
    const x = X0 + i + 0.5, z = Z0 + k + 0.5, o = (2 * k + 1) * NX + 2 * i + 1;
    if (x < B.minX + 1 || x > B.maxX - 1 || z < B.minZ + 3.5 || z > B.maxZ - 4) return false;
    if (shape.path.near(x, z).d < PATH_HALF || edge[o] < -2.6) return true;
    if (edge[o] > 3.4 && bench(x, z) > 0.8) return false;
    const gx = h[o + 1] - h[o - 1], gz = h[o + NX] - h[o - NX], gu = h[o + NX + 1] - h[o - NX - 1], gv = h[o + NX - 1] - h[o - NX + 1];
    return Math.max(Math.hypot(gx, gz), Math.hypot(gu, gv) / Math.SQRT2) < 0.88;
  };
  const queue: number[] = [];
  const visit = (i: number, k: number): void => {
    if (i < 0 || k < 0 || i >= W || k >= D) return;
    const q = k * W + i;
    if (state[q]) return;
    state[q] = walk(i, k) ? 1 : 2;
    if (state[q] === 1) queue.push(q);
  };
  for (const p of [L.start, L.fire, L.ponies[0], L.saddle]) visit(Math.floor(p.x - X0), Math.floor(p.z - Z0));
  for (let n = 0; n < queue.length; n++) {
    const q = queue[n], i = q % W, k = (q - i) / W;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (a || b) visit(i + a, k + b);
  }
  const posts: number[] = [];
  for (let q = 0; q < state.length; q++) if (state[q] === 2) posts.push(X0 + (q % W) + 0.5, Z0 + Math.floor(q / W) + 0.5);
  return Float32Array.from(posts);
}
