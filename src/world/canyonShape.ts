/**
 * The canyon as pure mathematics: what height the land has at any point. No Three, so it runs in the
 * workers. West is +x, north is +z. The basin is a room between two edge curves, the draw a room round
 * a winding line; beyond their edges the ground climbs through layers of hard and soft sandstone.
 */
import type { MissionLayout } from '../core/contracts';
import { Noise, clamp, lerp, smooth } from '../engine/noise';
import type { Grid } from './grid';

/** Height grid: half a metre apart, a little larger than the playable bounds, whole patches of 32 m. */
export const CELL = 0.5, X0 = -144, Z0 = -140, NX = 577, NZ = 961;
export const X1 = X0 + (NX - 1) * CELL, Z1 = Z0 + (NZ - 1) * CELL;

export const BASIN: Grid = { cell: CELL, x0: X0, z0: Z0, nx: NX, nz: NZ };

export type XZ = { x: number; z: number };

/** Cheap integer hash, 32 random bits. */
function bits(i: number, j: number, k: number): number {
  let h = Math.imul(i | 0, 374761393) ^ Math.imul(j | 0, 668265263) ^ Math.imul(k | 0, 2147483629);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = Math.imul(h ^ (h >>> 16), 2246822519);
  return (h ^ (h >>> 15)) >>> 0;
}

/** Small tilted planes: the convex roof of random slabs. Roughly -0.5..0.5, piecewise flat, like split rock. */
export function slabs(x: number, z: number, seed: number): number {
  const ci = Math.floor(x), cj = Math.floor(z);
  let best = -9;
  for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) {
    const b = bits(i, j, seed), dx = x - i - 0.15 - (b & 63) * 0.0111, dz = z - j - 0.15 - ((b >>> 6) & 63) * 0.0111;
    const ax = dx < 0 ? -dx : dx, az = dz < 0 ? -dz : dz;
    const v = ((b >>> 24) & 127) * 0.0055 + (((b >>> 12) & 63) * 0.0238 - 0.75) * dx + (((b >>> 18) & 63) * 0.0238 - 0.75) * dz - (ax > az ? ax : az) * 0.95;
    if (v > best) best = v;
  }
  return best;
}

/** A value along the valley, given at a few points and rounded off in between. */
export class Rail {
  private v = new Float32Array(1400);
  constructor(pts: readonly (readonly [number, number])[], blur = 4) {
    const v = this.v, n = v.length, t = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const z = i - 500;
      let k = 0;
      while (k < pts.length - 2 && z > pts[k + 1][0]) k++;
      const a = pts[k], b = pts[k + 1];
      v[i] = lerp(a[1], b[1], clamp((z - a[0]) / (b[0] - a[0])));
    }
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < n; i++) {
        let s = 0;
        for (let o = -blur; o <= blur; o++) s += v[clamp(i + o, 0, n - 1)];
        t[i] = s / (2 * blur + 1);
      }
      v.set(t);
    }
  }
  at(z: number): number { const f = clamp(z + 500, 0, 1398), i = Math.floor(f); return lerp(this.v[i], this.v[i + 1], f - i); }
  slope(z: number): number { const i = Math.floor(clamp(z + 500, 0, 1398)); return this.v[i + 1] - this.v[i]; }
}

const TILE = 12;
/** A smooth line through given points that answers "how far, how far along, on which side" quickly. */
export class Line {
  /** x, z and distance along, per point. */
  readonly p: Float64Array;
  readonly n: number;
  readonly length: number;
  private tiles = new Map<number, number[]>();
  /** Answer of the last `near`: distance, distance along, side (+1 or -1) and the nearest point itself. */
  readonly hit = { d: 0, s: 0, side: 1, x: 0, z: 0 };

  constructor(pts: readonly XZ[], step = 2, closed = false) {
    const q: number[] = [], m = pts.length, at = (i: number): XZ => (closed ? pts[((i % m) + m) % m] : pts[clamp(i, 0, m - 1)]);
    const last = closed ? m : m - 1;
    for (let i = 0; i < last; i++) {
      const a = at(i - 1), b = at(i), c = at(i + 1), d = at(i + 2), k = Math.max(1, Math.round(Math.hypot(c.x - b.x, c.z - b.z) / step));
      for (let j = 0; j < k; j++) {
        const t = j / k, t2 = t * t, t3 = t2 * t;
        const w0 = -0.5 * t3 + t2 - 0.5 * t, w1 = 1.5 * t3 - 2.5 * t2 + 1, w2 = -1.5 * t3 + 2 * t2 + 0.5 * t, w3 = 0.5 * t3 - 0.5 * t2;
        q.push(a.x * w0 + b.x * w1 + c.x * w2 + d.x * w3, a.z * w0 + b.z * w1 + c.z * w2 + d.z * w3);
      }
    }
    const e = at(last);
    q.push(e.x, e.z);
    this.n = q.length / 2;
    this.p = new Float64Array(this.n * 3);
    let s = 0;
    for (let i = 0; i < this.n; i++) {
      if (i) s += Math.hypot(q[i * 2] - q[i * 2 - 2], q[i * 2 + 1] - q[i * 2 - 1]);
      this.p[i * 3] = q[i * 2]; this.p[i * 3 + 1] = q[i * 2 + 1]; this.p[i * 3 + 2] = s;
    }
    this.length = s;
  }

  /** Square of the distance to one piece of the line; `t` keeps where along it. */
  private t = 0;
  private piece(i: number, x: number, z: number): number {
    const p = this.p, a = i * 3, ax = p[a], az = p[a + 1], dx = p[a + 3] - ax, dz = p[a + 4] - az, L = dx * dx + dz * dz;
    const t = L > 1e-9 ? clamp(((x - ax) * dx + (z - az) * dz) / L) : 0, ox = x - ax - dx * t, oz = z - az - dz * t;
    this.t = t;
    return ox * ox + oz * oz;
  }

  near(x: number, z: number): Line['hit'] {
    const ti = Math.floor(x / TILE), tj = Math.floor(z / TILE), key = (ti + 2048) * 4096 + tj + 2048;
    let list = this.tiles.get(key);
    if (!list) {
      // Only pieces that can be nearest for some point of this tile are worth asking.
      const cx = (ti + 0.5) * TILE, cz = (tj + 0.5) * TILE, all: number[] = [];
      let m = 1e9;
      for (let i = 0; i < this.n - 1; i++) { const d = Math.sqrt(this.piece(i, cx, cz)); all.push(d); if (d < m) m = d; }
      list = [];
      for (let i = 0; i < all.length; i++) if (all[i] <= m + TILE * 1.42) list.push(i);
      this.tiles.set(key, list);
    }
    let best = 1e18, at = 0, u = 0;
    for (let k = 0; k < list.length; k++) { const d = this.piece(list[k], x, z); if (d < best) { best = d; at = list[k]; u = this.t; } }
    const p = this.p, a = at * 3, dx = p[a + 3] - p[a], dz = p[a + 4] - p[a + 1], h = this.hit;
    h.d = Math.sqrt(best); h.s = lerp(p[a + 2], p[a + 5], u);
    h.x = p[a] + dx * u; h.z = p[a + 1] + dz * u;
    h.side = dx * (z - p[a + 1]) - dz * (x - p[a]) < 0 ? -1 : 1;
    return h;
  }
}

/** Where the room ends in the east (-x) and in the west (+x), along the valley. Past z = 126 they cross and only the draw is left. */
const EAST: [number, number][] = [[-400, -30], [-134, -20], [-116, -19], [-104, -23], [-88, -37], [-72, -51], [-56, -61], [-40, -65], [-22, -63], [-8, -61], [8, -59], [24, -56], [40, -50], [56, -45], [72, -41], [88, -38], [99, -35], [109, -27], [117, -18], [130, 2], [150, 44], [700, 60]];
const WEST: [number, number][] = [[-400, 36], [-134, 26], [-116, 36], [-104, 40], [-88, 48], [-72, 59], [-56, 67], [-40, 69], [-10, 70], [5, 74], [22, 77], [38, 68], [54, 58], [70, 51], [86, 45], [98, 37], [108, 23], [117, 11], [130, -10], [150, -52], [700, -70]];
const FLOOR: [number, number][] = [[-400, -6], [-135, -1.7], [-100, -0.9], [-70, -0.2], [-52, 0], [-4, 0], [30, 0.7], [60, 1.7], [90, 2.95], [112, 4], [160, 6], [700, 6]];
/** Level along the draw, by metres from its mouth; the two steep stretches rise at 17 in a hundred. */
const LEVEL: [number, number][] = [[-60, 1.6], [-20, 3.1], [0, 4], [55, 7.3], [85, 12.4], [135, 15.65], [165, 20.75], [222, 26], [230, 26], [258, 22.4], [300, 13], [420, -8]];
/** How deep the wash is cut, by z. */
const CUT: [number, number][] = [[-400, 1.2], [-134, 1.3], [-84, 1.6], [-52, 1.7], [10, 1.7], [40, 1.6], [66, 1.5], [92, 1.15], [118, 0.7], [150, 0.12], [170, 0]];

/** Places where the banks of the wash are broken down and easy. */
export const FORDS: [number, number, number][] = [[49.5, -20, 7], [45, -41, 6], [48, 26, 6], [36, 53, 6], [17, 79, 7], [1, 105, 8], [37, -70, 6], [24, -100, 6]];

/** Side canyons, choked with rubble: from the foot of the wall into it, and how wide at the mouth. */
export const NOTCHES: { ax: number; az: number; bx: number; bz: number; w: number }[] = [
  { ax: -58, az: 20, bx: -108, bz: 42, w: 7 }, { ax: -46, az: 64, bx: -84, bz: 82, w: 5 }, { ax: -56, az: -68, bx: -92, bz: -92, w: 5 },
  { ax: 66, az: -66, bx: 100, bz: -88, w: 5.5 }, { ax: 76, az: 32, bx: 112, bz: 52, w: 5.5 }, { ax: 50, az: 76, bx: 84, bz: 98, w: 5 },
  { ax: 30, az: 196, bx: 58, bz: 214, w: 4.5 }, { ax: -35, az: 262, bx: -66, bz: 280, w: 4.5 }, { ax: 2, az: 190, bx: -26, bz: 176, w: 4 }, { ax: 5, az: 268, bx: 34, bz: 258, w: 4 },
];

/** Thickness of the sandstone layers from the bottom up: hard ones stand as walls, soft ones lie as ledges. */
const BEDS: [number, boolean][] = [[3.2, true], [1.4, false], [6.5, true], [2.6, false], [4.2, true], [1.2, false], [9, true], [3.4, false], [5.5, true], [1.6, false], [8.5, true], [3, false], [6, true], [2, false], [10, true]];
const TALL = BEDS.reduce((s, b) => s + b[0], 0), SOFT = BEDS.reduce((s, b) => s + (b[1] ? 0 : b[0]), 0), HARD = 0.3;
const RISE = new Float32Array(1025);
{
  // Hard beds take a third of the run they would on an even slope, soft ones take what is left over.
  const lie = (TALL - (TALL - SOFT) * HARD) / SOFT;
  for (let i = 0; i <= 1024; i++) {
    let run = (i / 1024) * TALL, y = 0;
    for (const [t, hard] of BEDS) {
      const w = t * (hard ? HARD : lie);
      if (run <= w) { y += (run / w) * t; run = 0; break; }
      run -= w; y += t;
    }
    RISE[i] = Math.min(y, TALL);
  }
}
/** Turns an even slope into steps of rock. Works on absolute height, so ledges run level round the whole canyon. */
export function strata(y: number): number {
  const v = (y + 12) / TALL, k = Math.floor(v), f = (v - k) * 1024, i = Math.min(1023, Math.floor(f));
  return k * TALL + lerp(RISE[i], RISE[i + 1], f - i) - 12;
}

/** Centre of the bench, its half axes, and the one way down from it with the height at every turn. */
export const BENCH = { x: 89, z: -25, rx: 13, rz: 17 };
export const PATH: { x: number; z: number; y: number }[] = [
  { x: 82, z: -21, y: 9.6 }, { x: 77, z: -17.8, y: 8.9 }, { x: 71.8, z: -16.4, y: 6.3 }, { x: 66.8, z: -18.4, y: 3.5 }, { x: 61.8, z: -21, y: 1.2 }, { x: 57, z: -20.5, y: 0.15 },
];
/** Half of the width that can be walked on the way down. */
export const PATH_HALF = 2.3;

const drawHalf = (s: number): number => 9.9 + 1.5 * Math.sin(s * 0.066 + 0.8) + smooth(200, 222, s) * 3 + Math.max(0, s - 236) * 0.9 + smooth(14, -6, s) * 3;

export class Shape {
  private a = new Noise(4101);
  private b = new Noise(4102);
  private east = new Rail(EAST, 5);
  private west = new Rail(WEST, 5);
  private floor = new Rail(FLOOR, 8);
  private rise = new Rail(LEVEL, 4);
  private cut = new Rail(CUT, 5);
  readonly draw: Line;
  readonly wash: Line;
  readonly path = new Line(PATH, 1);
  private pathS: number[] = [];
  private s0: number;
  private sk: number;
  private lv: Float64Array;
  private mx: number;
  private mz: number;
  /** What the last `at` found out on the way: distance outside the edge of the room. */
  edge = 0;

  constructor(L: MissionLayout, moon: readonly number[]) {
    const h = Math.hypot(moon[0], moon[2]);
    this.mx = moon[0] / h; this.mz = moon[2] / h;
    this.draw = new Line([{ x: -10, z: 80 }, ...L.draw, { x: 3, z: 338 }, { x: 5, z: 372 }]);
    this.wash = new Line([...L.wash, { x: 8, z: -160 }, { x: 5, z: -200 }]);
    this.s0 = this.draw.near(L.draw[0].x, L.draw[0].z).s;
    this.sk = 224 / (this.draw.near(L.saddle.x, L.saddle.z).s - this.s0);
    const p = this.draw.p, n = Math.floor((this.draw.n + 1) / 2);
    this.lv = new Float64Array(n * 3);
    for (let i = 0; i < n; i++) { this.lv[i * 3] = p[i * 6]; this.lv[i * 3 + 1] = p[i * 6 + 1]; this.lv[i * 3 + 2] = this.rise.at((p[i * 6 + 2] - this.s0) * this.sk); }
    for (const q of PATH) this.pathS.push(this.path.near(q.x, q.z).s);
  }

  /** Level of the draw floor: an average of the line's own heights, nearest first, so it never jumps between two bends. */
  private level(x: number, z: number): number {
    const v = this.lv;
    let s = 0, w = 0;
    for (let i = 0; i < v.length; i += 3) {
      const dx = x - v[i], dz = z - v[i + 1], q = 1 / (dx * dx + dz * dz + 12), k = q * q * q;
      s += k * v[i + 2]; w += k;
    }
    return s / w;
  }

  /** Half width of the sandy bed, and how far the bank reaches beyond it, at the last point asked of `wash`. */
  private bed(s: number): number { return 1 + 0.25 * Math.sin(s / 7.3) + 0.15 * Math.sin(s / 3.1); }

  /** Distance from the line of the wash divided into bed (below 0), bank (0..1) and flat land (above 1). */
  bank(x: number, z: number): number {
    const w = this.wash.near(x, z), deep = this.cut.at(w.z);
    if (w.d > 12) return 9;
    let ease = 0.7 * smooth(0.1, 0.9, Math.sin(w.s / 11 + (w.side > 0 ? 0 : 2.6)));
    for (const f of FORDS) { const dx = w.x - f[0], dz = w.z - f[1]; ease = Math.max(ease, Math.exp(-(dx * dx + dz * dz) / (f[2] * f[2]))); }
    return (w.d - this.bed(w.s)) / Math.max(0.6, deep * lerp(1.42, 3.3, ease));
  }

  at(x: number, z: number): number {
    const { a, b } = this;
    // ---- edge of the room, and which way is out ----
    const es = this.east.slope(z), ws = this.west.slope(z), eh = Math.hypot(1, es), wh = Math.hypot(1, ws);
    const dE = (this.east.at(z) - x) / eh, dW = (x - this.west.at(z)) / wh;
    let d = Math.max(dE, dW), nx = dE > dW ? -1 / eh : 1 / wh, nz = dE > dW ? es / eh : -ws / wh, draw = 0;
    if (z > 60) {
      const q = this.draw.near(x, z), dD = q.d - drawHalf((q.s - this.s0) * this.sk), k = clamp(0.5 + (0.5 * (dD - d)) / 7), l = Math.max(q.d, 1e-3);
      nx = lerp((x - q.x) / l, nx, k); nz = lerp((z - q.z) / l, nz, k);
      d = lerp(dD, d, k) - 7 * k * (1 - k);
      draw = 1 - k;
    }
    d += lerp(1, 0.42, draw) * (2.6 * a.at(x / 19, z / 19) + 1.2 * b.at(x / 7.3, z / 7.3));
    this.edge = d;

    // ---- floor ----
    const camp = smooth(64, 40, Math.hypot(x + 6, z + 36));
    let h = this.floor.at(z) + lerp(0.85, 0.06, camp) * a.at(x / 33 + 9, z / 33);
    if (z > 98) h = lerp(h, this.level(x, z) + 0.35 * a.at(x / 21, z / 21), smooth(98, 120, z));
    const w = this.wash.near(x, z);
    if (w.d < 9) {
      const deep = this.cut.at(w.z), zz = w.z, s = w.s, off = w.d * w.side, u = this.bank(x, z);
      if (u < 1) {
        // Round at the toe, straight up the bank, sharp at the lip.
        h -= deep * (u <= 0 ? 1 : u < 0.25 ? 1 - 2.286 * u * u : 1 - 1.143 * (u - 0.125));
        const wet = smooth(-90, -100, zz);
        if (wet > 0) { const q = Math.abs(off - 0.4 * Math.sin(s / 4)) / 0.75; if (q < 1) h -= 0.2 * wet * (1 - q * q); }
      }
    }
    // Loose stuff leaning on the foot of the walls, in fans.
    const A = lerp(9, 4.2, draw);
    if (d > -A) { const t = Math.min(1, (d + A) / A); h += A * 0.2 * clamp(0.9 + 1.1 * a.at(x / 13 + 7, z / 13), 0.2, 1.5) * t * t; }

    // ---- walls ----
    if (d > -1) {
      let q = d + (slabs(x / 11, z / 11, 71) * 8 + slabs(x / 4.4, z / 4.4, 72) * 3 - 1.8) * smooth(-1, 5, d);
      for (const n of NOTCHES) {
        const vx = n.bx - n.ax, vz = n.bz - n.az, L = Math.hypot(vx, vz), t = clamp(((x - n.ax) * vx + (z - n.az) * vz) / (L * L));
        const o = Math.hypot(x - n.ax - vx * t, z - n.az - vz * t);
        if (o > 40) continue;
        const f = Math.max(0.4, o - n.w * (1 - 0.45 * t) + t * L * 0.8 + 1), k = clamp(0.5 + (0.5 * (f - q)) / 3);
        q = lerp(f, q, k) - 3 * k * (1 - k);
      }
      if (q > 0) {
        // Walls between us and the moon lie back in broad steps, or their shade would swallow the floor.
        const steep = lerp(1.9, 0.74, smooth(0.3, 0.95, nx * this.mx + nz * this.mz));
        const ex = x + 104, ez = z - 34;
        let H = clamp(40 + 27 * a.at(x / 88 + 3, z / 88 - 5), 27, 56) - 15 * Math.exp(-(ex * ex + ez * ez) / 1300);
        H *= lerp(1, 0.3, smooth(312, 352, z));
        let c = q * steep;
        const top = H + (c - H) * 0.05, g = clamp(0.5 + (0.5 * (top - c)) / 5);
        c = lerp(top, c, g) - 5 * g * (1 - g);
        c += slabs(x / 23, z / 23, 73) * 6 * smooth(0.7, 1.15, c / H);
        const dip = h + 1.3 * a.at(x / 70, z / 70);
        h += strata(dip + c) - strata(dip) + slabs(x / 2.7, z / 2.7, 74) * 0.9 * smooth(0.8, 4, q);
      }
    }

    // ---- the bench, and the way down ----
    if (x > 52 && Math.abs(z - BENCH.z) < 62) {
      const back = Math.max(0, x - BENCH.x) / BENCH.rx, side = (z - BENCH.z) / BENCH.rz, m = (Math.hypot(back, side) - 1) * BENCH.rx;
      let y = 9.9 + (x - 86) * 0.075 + 0.1 * b.at(x / 4.1, z / 4.1);
      y -= 0.5 * Math.max(0, slabs(x / 2.4, z / 2.4, 75)) * smooth(80, 76, x);
      const cap = m > 0 ? y + strata(y + m * 1.9) - strata(y) : y;
      const all = (Math.hypot((x - BENCH.x) / BENCH.rx, side) - 1) * BENCH.rx;
      h = lerp(Math.min(h, cap), cap, smooth(0.5, -2, all));
      const p = this.path.near(x, z);
      if (p.d < 16 && p.s < this.path.length - 0.01) {
        let k = 0;
        while (k < PATH.length - 2 && p.s > this.pathS[k + 1]) k++;
        const py = lerp(PATH[k].y, PATH[k + 1].y, clamp((p.s - this.pathS[k]) / Math.max(0.01, this.pathS[k + 1] - this.pathS[k])));
        // The bigger the step beside the path, the wider it is laid back.
        h = lerp(h, py, smooth(2.8 + 1.95 * Math.abs(py - h), 2, p.d) * smooth(this.path.length, this.path.length - 3, p.s));
      }
    }
    return h + 0.045 * b.at(x / 1.9, z / 1.9) + lerp(0.14, 0.02, camp) * b.at(x / 6.1 + 3, z / 6.1);
  }

  /** The same land carried on beyond the grid, sinking to the open desert the canyon was cut into. */
  beyond(x: number, z: number): number {
    const ex = Math.max(0, Math.abs(x) - X1), n = Math.max(0, z - Z1), s = Math.max(0, Z0 - z), e = Math.hypot(ex, n + s), h = this.at(x, z);
    if (e <= 0) return h;
    const plain = -56 + 12 * this.a.at(x / 240, z / 240) + slabs(x / 130, z / 130, 76) * 9;
    return lerp(h, plain, Math.max(smooth(20, 330, e), smooth(0, 240, n)));
  }
}
