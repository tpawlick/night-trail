/** Worker side of the high country: its heights, what lies on it, what grows on it at every height, moon shade and fence. Pure: no Three in here. */
import { Noise, clamp, lerp, rng, smooth, type Rng } from '../engine/noise';
import { HIGH, HOLLOWS, hearthOf, RIDE, RIDGE, STREAM_HALF, THEIR_FIRE } from '../ride/route';
import { Plot, SURFACES, apron, blur, byte, half, shade, type Band, type Dress } from './canyonGen';
import { slabs } from './canyonShape';
import { HighShape } from './highShape';

export type HighJob =
  | { kind: 'height'; from: number; to: number }
  | { kind: 'dress'; moon: readonly number[]; h: Float32Array; edge: Float32Array }
  | { kind: 'beyond'; rings: readonly number[]; step: number };
export const HIGH_SPECIES = ['saguaro', 'mesquite', 'pear', 'yucca', 'sage', 'juniper', 'pinon', 'oak', 'pine', 'sapling', 'dead', 'log', 'stone'] as const;
export type HighSpecies = (typeof HIGH_SPECIES)[number];
export type HighDress = Omit<Dress, 'sown'> & { sown: Record<HighSpecies, Float32Array> };

const { cell: CELL, x0: X0, z0: Z0, nx: NX, nz: NZ } = HIGH, N = NX * NZ;
const S = Object.fromEntries(SURFACES.map((s, i) => [s, i])) as Record<(typeof SURFACES)[number], number>;

export function highJob(j: HighJob): unknown {
  const shape = new HighShape();
  if (j.kind === 'height') {
    const n = (j.to - j.from) * NX, out: Band = { h: new Float32Array(n), edge: new Float32Array(n) };
    for (let r = j.from, k = 0; r < j.to; r++) for (let i = 0; i < NX; i++, k++) { out.h[k] = shape.at(X0 + i * CELL, Z0 + r * CELL); out.edge[k] = shape.edge; }
    return out;
  }
  return j.kind === 'beyond' ? apron(shape, j.rings, j.step, HIGH) : dress(shape, j.moon, j.h, j.edge);
}

function dress(shape: HighShape, moon: readonly number[], h: Float32Array, edge: Float32Array): HighDress {
  const n1 = new Noise(8201), n2 = new Noise(8202), L = RIDE;
  const at = (x: number, z: number): number => clamp(Math.round((z - Z0) / CELL), 0, NZ - 1) * NX + clamp(Math.round((x - X0) / CELL), 0, NX - 1);
  const out: HighDress = {
    relief: new Uint16Array(N * 2), veil: new Uint16Array(N * 4), layA: new Uint8Array(N * 4), layB: new Uint8Array(N * 4), kinds: new Uint8Array(N), cover: new Uint8Array(N),
    grass: new Uint8Array(N), tall: new Uint8Array(N), fence: new Float32Array(0), sown: {} as HighDress['sown'],
  };
  const hearths = HOLLOWS.map(hearthOf);
  const { layA, layB, kinds, cover, grass, tall, relief } = out, slope = new Float32Array(N), tread = new Float32Array(N).fill(99);

  // ---- what the ground is made of ----
  for (let k = 0, o = 0; k < NZ; k++) for (let i = 0; i < NX; i++, o++) {
    const x = X0 + i * CELL, z = Z0 + k * CELL, y = h[o], d = edge[o];
    const l = i ? h[o - 1] : y, r = i < NX - 1 ? h[o + 1] : y, b = k ? h[o - NX] : y, f = k < NZ - 1 ? h[o + NX] : y, gx = (r - l) / (2 * CELL), gz = (f - b) / (2 * CELL), g = Math.hypot(gx, gz), q = 1 / Math.sqrt(1 + g * g);
    relief[o * 2] = half(-gx * q); relief[o * 2 + 1] = half(-gz * q); slope[o] = g;
    const a = n1.at(x / 9, z / 9), c = n2.at(x / 3.1, z / 3.1), wide = n1.at(x / 31 + 40, z / 31), wood = smooth(556, 612, z + 14 * a), dry = smooth(330, 170, z + 20 * a);
    let sand = 0, earth = 0, bare = 0, turf = 0, duff = 0, e = 99;
    if (d < 9) {
      shape.read(x, z); e = tread[o] = shape.out;
      const m = shape.mix, on = smooth(1.4, -0.6, e + 0.9 * c), line = smooth(3.4, 0.8, Math.abs(e + 4.4) + c);
      sand = m[0] * smooth(1.6, 0, e + 1.1 * c); bare = m[2] * smooth(0.9, -0.5, e + 1.3 * a); earth = m[1] * on * (0.42 + 0.3 * smooth(-0.35, 0.3, a + 0.4 * c)) + (m[3] + m[4]) * 0.35 * line; turf = m[3] * on; duff = m[4] * 0.9;
    }
    let sd = 99;
    if (z > 204 && z < 404 && Math.abs(x) < 40) sd = shape.stream.near(x, z).d;
    const water = sd < STREAM_HALF - 0.15 && z > 214 && z < 397, wet = z > 214 ? smooth(STREAM_HALF + 2.6, STREAM_HALF, sd) : 0;
    // Where the water goes under, the sand takes over.
    sand = Math.max(sand, smooth(STREAM_HALF + 1.4, STREAM_HALF - 0.4, sd) * smooth(224, 212, z)); sand *= 1 - 0.7 * bare;
    duff = Math.max(duff, wood * smooth(0.95, 0.6, g) * (0.55 + 0.45 * smooth(-0.3, 0.2, wide))) * (1 - 0.8 * turf);
    let scree = 0;
    for (const s of L.scree) { const w = Math.hypot(x - s.x, z - s.z); if (w < s.r + 4) scree = Math.max(scree, smooth(s.r + 1, s.r - 1.6, w + 1.8 * c + 1.4 * a)); }
    if (d > -2.5 && wood < 0.7) scree = Math.max(scree, smooth(-1.5, 2, d + a * 2.4) * smooth(1, 0.55, g) * (1 - wood) * (0.55 + 0.45 * smooth(-0.2, 0.3, wide)));
    if (e < 0.5 && z < 560) scree *= 0.25;
    let rock = Math.max(smooth(0.66, 0.98, g), bare * smooth(-0.55, -0.1, slabs(x / 2.7, z / 2.7, 84) + 0.35));
    if (wood > 0.4 && d > 6) rock = Math.max(rock, 0.7 * smooth(0.38, 0.52, slabs(x / 3.8, z / 3.8, 83) + 0.25 * a));
    const gravel = clamp(Math.max(0.8 * smooth(0.05, 0.4, a + 0.25 * c), 0.75 * dry, 0.55 * earth * smooth(0.3, -0.2, a + 0.5 * c)) * (1 - wood) * (1 - sand) * (1 - 0.6 * turf)), loam = Math.max(earth * (1 - sand), 0.4 * dry * smooth(0, 0.4, c + a), 0.22 * duff);
    layA[o * 4] = byte(sand); layA[o * 4 + 1] = byte(loam); layA[o * 4 + 2] = byte(gravel); layA[o * 4 + 3] = byte(scree);
    layB[o * 4] = byte(Math.max(wet, 0.25 * wood * smooth(0.1, 0.5, -wide))); layB[o * 4 + 1] = 0; layB[o * 4 + 2] = byte(rock); layB[o * 4 + 3] = byte(duff * (1 - rock));
    const open = (1 - loam * 0.9) * (1 - sand) * (1 - 0.92 * scree) * (1 - 0.65 * gravel) * (1 - rock) * smooth(0.85, 0.45, g) * (1 - 0.8 * duff) * (1 - 0.65 * dry);
    const thick = open * (0.45 + 0.55 * smooth(-0.3, 0.3, wide + 0.4 * a)) * (1 + 0.6 * wet + 0.35 * turf), high = smooth(0.08, 0.34, n1.at(x / 15 + 30, z / 15) + 0.2 * c) * smooth(0.3, 0.6, thick);
    // Where a camp will stand the ground is trodden bare.
    let trod = 1;
    for (const q of hearths) { const d = Math.min(Math.hypot(x - q.x, z - q.z) / 1.25, Math.hypot(x - q.x - q.bx, z - q.z - q.bz) / 1.9); if (d < 1.5) { const k = smooth(0.9, 1.5, d); trod = k; } }
    grass[o] = byte(thick * trod); tall[o] = byte(high * trod); cover[o] = byte(thick * (0.1 + 0.36 * high));
    kinds[o] = water ? S.water : g > 0.85 || rock > 0.55 ? S.rock : sand > 0.5 ? S.sand : scree > 0.5 ? S.scree : thick > 0.36 || duff > 0.45 ? S.grass : S.dirt;
  }

  // ---- what grows on it ----
  const plot = new Plot(), lists = Object.fromEntries(HIGH_SPECIES.map((k) => [k, [] as number[]])) as Record<HighSpecies, number[]>;
  for (const b of L.boulders) plot.take(b.x, b.z, Math.min(4, b.r));
  for (const q of HOLLOWS) plot.take(q.x, q.z, q.r * 0.62);
  plot.take(THEIR_FIRE.x, THEIR_FIRE.z, 6.5); plot.take(RIDGE.x, RIDGE.z, 7);
  const stamp = (x: number, z: number, r: number, c: number, brush: boolean): void => {
    const R = Math.ceil((r * 1.15) / CELL), i0 = Math.round((x - X0) / CELL), k0 = Math.round((z - Z0) / CELL);
    for (let k = Math.max(0, k0 - R); k <= Math.min(NZ - 1, k0 + R); k++) for (let i = Math.max(0, i0 - R); i <= Math.min(NX - 1, i0 + R); i++) {
      const e = Math.hypot(X0 + i * CELL - x, Z0 + k * CELL - z), o = k * NX + i;
      cover[o] = Math.max(cover[o], byte(c * smooth(r * 1.12, r * 0.74, e)));
      if (brush && e < r * 0.96 && kinds[o] !== S.water) kinds[o] = S.brush;
    }
  };
  const r = rng(8301);
  /** Throw plants at a stretch of the map until enough have found a place they like; `keep` metres off the middle of every tread. */
  const sow = (k: HighSpecies, count: number, z0: number, z1: number, size: (r: Rng) => number, wide: number, keep: number, like: (x: number, z: number, o: number) => number, each?: (x: number, z: number, s: number) => void): void => {
    for (let n = 0, tries = count * 50; n < count && tries > 0; tries--) {
      const x = lerp(-205, 205, r()), z = lerp(z0, z1, r()), o = at(x, z);
      if (tread[o] < keep || r() > like(x, z, o)) continue;
      const s = size(r);
      if (!plot.free(x, z, s * wide)) continue;
      lists[k].push(x, z, s, r() * 6.2832, r()); plot.take(x, z, s * wide); n++; each?.(x, z, s);
    }
  };
  const flat = (o: number, g = 0.6): number => (slope[o] < g && layB[o * 4 + 2] < 150 && kinds[o] !== S.water ? 1 : 0), patch = (x: number, z: number, w: number): number => smooth(-0.1, 0.3, n1.at(x / w + 9, z / w));
  const near = (o: number, far = 45): number => (edge[o] < far ? 1 : 0.25);
  sow('pine', 800, 592, 899, (q) => 0.68 + q() * 0.55, 2.5, -9.4, (x, z, o) => flat(o, 0.75) * near(o, 70) * (z > 858 && Math.abs(x) < 26 ? 0 : 1) * smooth(592, 650, z + 30 * n1.at(x / 40, z / 40)) * (0.35 + 0.65 * patch(x, z, 26)));
  sow('pine', 130, 420, 600, (q) => 0.55 + q() * 0.4, 2.5, 1.6, (_x, _z, o) => (edge[o] > 5 ? flat(o, 0.6) : 0));
  sow('sapling', 260, 590, 895, (q) => 0.35 + q() * 0.55, 1.4, -2, (x, z, o) => flat(o, 0.7) * near(o, 30) * patch(x + 50, z, 19), (x, z, s) => stamp(x, z, 0.95 * s, 0.75, true));
  sow('oak', 210, 330, 700, (q) => 0.6 + q() * 0.6, 1.7, 0.6, (x, z, o) => flat(o, 0.75) * near(o) * patch(x, z + 80, 23), (x, z, s) => stamp(x, z, 1.25 * s, 0.8, true));
  sow('juniper', 300, 215, 660, (q) => 0.7 + q() * 0.7, 1.6, 0.8, (_x, z, o) => flat(o, 0.75) * near(o, 60) * smooth(200, 300, z), (x, z, s) => stamp(x, z, 1.45 * s, 0.8, true));
  sow('pinon', 170, 250, 650, (q) => 0.8 + q() * 0.6, 1.5, 0.6, (_x, _z, o) => flat(o, 0.75) * near(o, 60));
  sow('saguaro', 150, -58, 250, (q) => 0.62 + q() * 0.5, 0.9, -1, (_x, z, o) => flat(o, 0.8) * (edge[o] > -26 ? 1 : 0.2) * near(o, 60) * smooth(255, 190, z));
  sow('mesquite', 74, -50, 236, (q) => 0.7 + q() * 0.6, 1.8, 0.2, (_x, _z, o) => (tread[o] < 11 ? flat(o) : 0.05), (x, z, s) => stamp(x, z, 1.8 * s, 0.8, true));
  sow('sage', 760, -50, 700, (q) => 0.5 + q() * q() * 0.65, 0.55, -0.6, (x, z, o) => flat(o, 0.7) * near(o, 14) * (0.1 + 0.9 * patch(x, z, 17)), (x, z, s) => stamp(x, z, 0.62 * s, 0.75, true));
  sow('pear', 210, -50, 430, (q) => 0.6 + q() * 0.7, 0.55, -0.4, (_x, _z, o) => flat(o, 0.7) * near(o, 18));
  sow('yucca', 280, -20, 600, (q) => 0.6 + q() * 0.7, 0.45, 0, (x, z, o) => flat(o, 0.8) * near(o, 20) * (0.3 + 0.7 * patch(x, z + 40, 14)));
  sow('dead', 130, 0, 890, (q) => 0.6 + q() * 0.8, 0.7, -5, (_x, _z, o) => flat(o) * near(o, 14));
  sow('log', 70, 600, 885, (q) => 0.7 + q() * 0.6, 2.4, 0.5, (_x, _z, o) => flat(o, 0.5) * near(o, 30));
  sow('stone', 260, -40, 890, (q) => 0.7 + q() * q() * 1.5, 0.85, 0.6, (_x, _z, o) => flat(o, 0.95) * (edge[o] > -4 && edge[o] < 9 ? 1 : 0.1));
  sow('stone', 2100, -40, 890, (q) => 0.1 + q() * q() * 0.34, 0.5, -4.2, (_x, z, o) => (edge[o] < 9 ? clamp(layA[o * 4 + 3] / 255 + 0.35 * (layA[o * 4 + 2] / 255) + 0.05 + (z > 214 && z < 400 ? 0.4 : 0)) : 0));
  for (const k of HIGH_SPECIES) out.sown[k] = Float32Array.from(lists[k]);

  // ---- where the moon does not reach ----
  const tops = h.slice();
  const dome = (x: number, z: number, R: number, H: number): void => {
    const q = Math.ceil(R / CELL), i0 = Math.round((x - X0) / CELL), k0 = Math.round((z - Z0) / CELL);
    for (let k = Math.max(0, k0 - q); k <= Math.min(NZ - 1, k0 + q); k++) for (let i = Math.max(0, i0 - q); i <= Math.min(NX - 1, i0 + q); i++) {
      const e = ((X0 + i * CELL - x) ** 2 + (Z0 + k * CELL - z) ** 2) / (R * R), o = k * NX + i;
      if (e < 1) tops[o] = Math.max(tops[o], h[o] + H * Math.sqrt(1 - e));
    }
  };
  for (const b of L.boulders) dome(b.x, b.z, b.r, b.h);
  for (const [k, R, H] of [['juniper', 1.5, 2.8], ['pinon', 1.2, 4.6], ['oak', 1.4, 3.2], ['mesquite', 1.8, 2.2], ['pine', 1.35, 20], ['sapling', 0.8, 3.4], ['saguaro', 0.45, 7]] as const) { const v = lists[k]; for (let i = 0; i < v.length; i += 5) dome(v[i], v[i + 1], R * v[i + 2], H * v[i + 2]); }
  const own = shade(h, moon, HIGH), full = shade(tops, moon, HIGH), soft = blur(h, 3, HIGH), broad = blur(h, 10, HIGH);
  for (let o = 0; o < N; o++) {
    const q = o * 4;
    out.veil[q] = half(own[o]); out.veil[q + 1] = half(full[o]); out.veil[q + 2] = half(h[o]); out.veil[q + 3] = half(clamp(1 - 0.2 * (soft[o] - h[o]) - 0.03 * (broad[o] - h[o]), 0.4, 1.25));
  }
  out.fence = fence(h, edge);
  return out;
}

/** Everything one can ride to from the start, in steps of two cells, and a post wherever that ends. */
function fence(h: Float32Array, edge: Float32Array): Float32Array {
  const W = (NX - 1) / 2, D = (NZ - 1) / 2, state = new Uint8Array(W * D), B = RIDE.bounds, STEP = 2 * CELL, queue: number[] = [];
  const walk = (i: number, k: number): boolean => {
    const x = X0 + (i + 0.5) * STEP, z = Z0 + (k + 0.5) * STEP, o = (2 * k + 1) * NX + 2 * i + 1;
    if (x < B.minX + 2 || x > B.maxX - 2 || z < B.minZ + 4 || z > B.maxZ - 6) return false;
    if (edge[o] > lerp(4, 24, smooth(560, 600, z))) return false;
    const gx = h[o + 1] - h[o - 1], gz = h[o + NX] - h[o - NX], gu = h[o + NX + 1] - h[o - NX - 1], gv = h[o + NX - 1] - h[o - NX + 1];
    return Math.max(Math.hypot(gx, gz), Math.hypot(gu, gv) / Math.SQRT2) / STEP < 0.86;
  };
  const visit = (i: number, k: number): void => {
    if (i < 0 || k < 0 || i >= W || k >= D) return;
    const q = k * W + i;
    if (state[q]) return;
    state[q] = walk(i, k) ? 1 : 2;
    if (state[q] === 1) queue.push(q);
  };
  visit(Math.floor((RIDE.start.x - X0) / STEP), Math.floor((RIDE.start.z - Z0) / STEP));
  for (let n = 0; n < queue.length; n++) { const q = queue[n], i = q % W, k = (q - i) / W; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (a || b) visit(i + a, k + b); }
  const posts: number[] = [];
  for (let q = 0; q < state.length; q++) if (state[q] === 2) posts.push(X0 + ((q % W) + 0.5) * STEP, Z0 + (Math.floor(q / W) + 0.5) * STEP);
  return Float32Array.from(posts);
}
