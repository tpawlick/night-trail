/**
 * Pure texel synthesis: no Three.js here, so it runs inside the workers. Every texture tiles.
 * Stone is built from fitted power-diagram cells, cloth from thread-by-thread motifs, straw and grass
 * from thousands of stamped strokes, so nothing reads as plain noise.
 */
import type { TextureKey } from '../core/contracts';
import { clamp, lerp, rng, smooth } from '../engine/noise';
import { Grain } from './grain';

export type TextureJob =
  | { kind: 'pbr'; key: TextureKey }
  | { kind: 'ground'; layer: number; size: number }
  | { kind: 'noise'; size: number }
  | { kind: 'puff'; size: number };

/** Raw bytes for one material; roughness is half resolution, nobody can tell. */
export interface RawPBR {
  w: number; h: number; col: Uint8Array; nor: Uint8Array; rou: Uint8Array;
}

/**
 * Mean colour of each finished ground layer, as sRGB bytes averaged in linear light, in the order of `GROUND_LAYER`.
 * The terrain divides by these means before the layers exist. After repainting a layer, measure it again.
 */
export const GROUND_MEAN: readonly (readonly [number, number, number])[] = [
  [88.25, 101.55, 48.41], [150.17, 127.23, 74.35], [140.34, 90.70, 59.45], [77.38, 82.15, 82.08],
  [144.20, 137.17, 128.20], [178.71, 150.79, 116.01], [157.00, 150.13, 138.09], [145.07, 126.14, 106.39],
];

/** Pixels of each finished map. */
export const sizeOf = (key: TextureKey): [number, number] => (key === 'rope' ? [256, 256] : key === 'wood' || key === 'bark' ? [256, 512] : [512, 512]);

/** Metres covered by one repeat of each texture. Builders use uv = metres / TILE. */
export const TILE: Record<TextureKey, number> = {
  adobe: 2, fieldstone: 2.2, granite: 1.5, slate: 2, wood: 0.9, bark: 0.8, thatch: 1.6, rope: 0.12, basket: 1, wool: 0.5, wovenRed: 0.9, wovenIndigo: 0.9,
};

type RGB = [number, number, number];
/** Colours are 0..1 sRGB, `h` is height 0..1, `rough` is roughness 0..1. */
interface Texel { c: RGB; h: number; rough: number }
type Shader = (u: number, v: number, o: Texel) => void;

const n1 = new Grain(71), n2 = new Grain(72), n3 = new Grain(73);

const hex = (h: number): RGB => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255];
const frac = (v: number): number => v - Math.floor(v);
const mod = (a: number, n: number): number => ((a % n) + n) % n;
const set = (c: RGB, a: RGB): void => { c[0] = a[0]; c[1] = a[1]; c[2] = a[2]; };
const mix = (c: RGB, a: RGB, t: number): void => {
  if (t <= 0) return;
  const k = t > 1 ? 1 : t;
  c[0] += (a[0] - c[0]) * k; c[1] += (a[1] - c[1]) * k; c[2] += (a[2] - c[2]) * k;
};
const mul = (c: RGB, k: number): void => { c[0] *= k; c[1] *= k; c[2] *= k; };
const hash = (a: number, b = 0): number => {
  let h = Math.imul(a + 374761393, 668265263) ^ Math.imul(b + 1274126177, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/** Slope of a height field (0..1 per texel times `strength`) packed as a tangent-space normal. */
function normals(hgt: Float32Array, w: number, h: number, strength: number): Uint8Array {
  const nor = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const k = (y * w + x) * 4;
    const dx = (hgt[y * w + ((x + 1) % w)] - hgt[y * w + ((x + w - 1) % w)]) * strength;
    const dy = (hgt[((y + 1) % h) * w + x] - hgt[((y + h - 1) % h) * w + x]) * strength;
    const l = Math.sqrt(dx * dx + dy * dy + 1);
    nor[k] = (-dx / l * 0.5 + 0.5) * 255; nor[k + 1] = (-dy / l * 0.5 + 0.5) * 255; nor[k + 2] = (1 / l * 0.5 + 0.5) * 255; nor[k + 3] = 255;
  }
  return nor;
}

/** Evaluate a texel shader into colour, normal and roughness maps. */
function synth(w: number, h: number, strength: number, shade: Shader): RawPBR {
  const col = new Uint8Array(w * h * 4), rou = new Uint8Array(w * h), hgt = new Float32Array(w * h);
  const o: Texel = { c: [0, 0, 0], h: 0, rough: 1 };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const k = y * w + x;
    o.rough = 0.9; o.h = 0.5;
    shade(x / w, y / h, o);
    hgt[k] = o.h;
    col[k * 4] = clamp(o.c[0]) * 255; col[k * 4 + 1] = clamp(o.c[1]) * 255; col[k * 4 + 2] = clamp(o.c[2]) * 255; col[k * 4 + 3] = 255;
    rou[k] = clamp(o.rough) * 255;
  }
  return { w, h, col, nor: normals(hgt, w, h, strength), rou: halfRough(rou, w, h) };
}

function halfRough(r: Uint8Array, w: number, h: number): Uint8Array {
  const W = w / 2, H = h / 2, out = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const k = (y * W + x) * 4, q = y * 2 * w + x * 2;
    out[k] = 255; out[k + 1] = (r[q] + r[q + 1] + r[q + w] + r[q + w + 1]) / 4; out[k + 2] = 0; out[k + 3] = 255;
  }
  return out;
}

// Colours used inside the texel shaders, made once.
const X86664a = hex(0x86664a), Xc9ab74 = hex(0xc9ab74), Xa39d92 = hex(0xa39d92), Xbdb3a3 = hex(0xbdb3a3), X87857f = hex(0x87857f), Xae8b6c = hex(0xae8b6c), Xb18a50 = hex(0xb18a50), Xe8cd96 = hex(0xe8cd96), X7a5c33 = hex(0x7a5c33), X8f8a72 = hex(0x8f8a72), Xb18d4c = hex(0xb18d4c), Xdcc184 = hex(0xdcc184), X7d6a3e = hex(0x7d6a3e), X6b4d35 = hex(0x6b4d35), Xa98359 = hex(0xa98359), X8f8574 = hex(0x8f8574), X5a2c1e = hex(0x5a2c1e), Xd2ab8b = hex(0xd2ab8b), X8d8a78 = hex(0x8d8a78), Xa67f59 = hex(0xa67f59), Xc7a27a = hex(0xc7a27a), X8a6244 = hex(0x8a6244), Xe0c48c = hex(0xe0c48c), X4a2412 = hex(0x4a2412), X8a4a22 = hex(0x8a4a22);

// ---- fitted stone ------------------------------------------------------------

/**
 * A tileable power diagram on a loose brick grid, measured in metres. `edge` is the true distance to
 * the joint with corners rounded off, which is what makes blocks look dressed instead of cracked.
 * Merged neighbours give the L-shaped, many-cornered stones of fine Cusco walls.
 */
class Cells {
  // Sites are stored with a border of wrapped copies, so the inner loop needs no modulo.
  private x: Float32Array; private y: Float32Array; private w: Float32Array; private g: Int32Array;
  private round: number;
  private stride: number;
  id = 0; edge = 0; dx = 0; dy = 0;
  constructor(readonly W: number, readonly H: number, readonly cols: number, readonly rows: number, seed: number, o: { jitter?: number; brick?: number; weight?: number; merge?: number; round?: number } = {}) {
    const r = rng(seed), n = cols * rows, j = o.jitter ?? 0.35;
    const X = new Float32Array(n), Y = new Float32Array(n), P = new Float32Array(n), G = new Int32Array(n);
    this.round = o.round ?? 0.012;
    const cw = W / cols, ch = H / rows;
    for (let b = 0; b < rows; b++) for (let a = 0; a < cols; a++) {
      const i = b * cols + a;
      X[i] = (a + 0.5 + (b % 2 ? (o.brick ?? 0.5) : 0) + (r() - 0.5) * 2 * j) * cw;
      Y[i] = (b + 0.5 + (r() - 0.5) * 2 * j) * ch;
      P[i] = (r() - 0.5) * (o.weight ?? 0) * cw * ch;
      G[i] = i;
    }
    for (let k = 0; k < (o.merge ?? 0); k++) {
      const a = Math.floor(r() * cols), b = Math.floor(r() * rows), i = b * cols + a;
      const q = r() < 0.5 ? b * cols + ((a + 1) % cols) : ((b + 1) % rows) * cols + a;
      if (G[i] === i && G[q] === q) G[q] = i;
    }
    const S = (this.stride = cols + 7), N = S * (rows + 5);
    this.x = new Float32Array(N); this.y = new Float32Array(N); this.w = new Float32Array(N); this.g = new Int32Array(N);
    for (let b = -2; b < rows + 3; b++) for (let a = -3; a < cols + 4; a++) {
      const i = mod(b, rows) * cols + mod(a, cols), k = (b + 2) * S + a + 3;
      this.x[k] = X[i] + Math.floor(a / cols) * W; this.y[k] = Y[i] + Math.floor(b / rows) * H; this.w[k] = P[i]; this.g[k] = G[i];
    }
  }
  /** Which cell a point is in, and the offset from its heart. */
  near(u: number, v: number): number {
    const { cols, rows, x: X, y: Y, w: P, stride: S } = this;
    u -= Math.floor(u); v -= Math.floor(v);
    const px = u * this.W, py = v * this.H, ca = Math.min(cols - 1, Math.floor(u * cols)), cb = Math.min(rows - 1, Math.floor(v * rows));
    let bi = 0, bd = 1e9;
    for (let b = cb + 1; b <= cb + 3; b++) for (let k = b * S + ca + 1, e = k + 4; k < e; k++) {
      const x = X[k] - px, y = Y[k] - py, d = x * x + y * y - P[k];
      if (d < bd) { bd = d; bi = k; }
    }
    this.id = this.g[bi]; this.dx = px - X[bi]; this.dy = py - Y[bi];
    this.best = bi; this.power = bd;
    return bi;
  }
  private best = 0; private power = 0;
  at(u: number, v: number): void {
    this.near(u, v);
    const { cols, rows, x: X, y: Y, w: P, g: G, stride: S, best, power, id, round } = this;
    u -= Math.floor(u); v -= Math.floor(v);
    const px = u * this.W, py = v * this.H, ca = Math.min(cols - 1, Math.floor(u * cols)), cb = Math.min(rows - 1, Math.floor(v * rows));
    const bx = X[best], by = Y[best], far = round * 9, reach = far * 5 * Math.max(this.W / cols, this.H / rows);
    // Soft minimum over the bisectors rounds the corners.
    let sum = 0;
    for (let b = cb; b <= cb + 4; b++) for (let k = b * S + ca, z = k + 6; k < z; k++) {
      if (G[k] === id) continue;
      const x = X[k] - px, y = Y[k] - py, q = x * x + y * y - P[k] - power;
      if (q > reach) continue;
      const ex = X[k] - bx, ey = Y[k] - by, e = q / (2 * Math.sqrt(ex * ex + ey * ey));
      if (e < far) sum += Math.exp(-e / round);
    }
    this.edge = sum > 0 ? Math.max(0, -Math.log(sum) * round) : far;
  }
}
/** Quarter-round shoulder: 0 at the joint, 1 on the flat of the face. */
const pillow = (edge: number, width: number): number => { const p = clamp(edge / width); return Math.sqrt(1 - (1 - p) * (1 - p)); };

const FIELD: RGB[] = [0x9b958a, 0x82817a, 0xab9b86, 0x8a7f71, 0xa3866c, 0x7d8280, 0xb5a893, 0x92745e].map(hex);
const LICHEN = hex(0xb9b894), LICHEN_GOLD = hex(0xb98f3a);

/** Speckled crystal: feldspar, quartz and dark mica at three sizes. */
function crystal(c: RGB, u: number, v: number, f: number, k = 1): number {
  const a = n1.tile(u * f, v * f, f), b = n2.tile(u * f * 2, v * f * 2, Math.min(256, f * 2)), d = n3.tile(u * f + 9.5, v * f + 3.5, f);
  mix(c, [0.86, 0.83, 0.78], smooth(0.35, 0.6, a) * 0.32 * k);
  mix(c, [0.2, 0.2, 0.21], smooth(0.4, 0.6, b) * 0.5 * k);
  mix(c, [0.75, 0.62, 0.54], smooth(0.42, 0.62, d) * 0.25 * k);
  return a * 0.5 + b * 0.5;
}
/** Crusty lichen discs, pale and gold, each with a darker rim. */
const discs = new Cells(1, 1, 9, 9, 311, { jitter: 0.5 });
function lichen(c: RGB, u: number, v: number, amount: number): number {
  discs.near(u, v);
  const s = hash(discs.id, 5);
  if (s > amount) return 0;
  const R = 0.012 + hash(discs.id, 6) * 0.035;
  const d = Math.sqrt(discs.dx * discs.dx + discs.dy * discs.dy) / R + n2.tile(u * 48, v * 48, 48) * 0.5;
  const k = smooth(1, 0.72, d);
  mix(c, hash(discs.id, 7) < 0.3 ? LICHEN_GOLD : LICHEN, k * (0.4 + 0.25 * smooth(0.3, 0.9, d)));
  return k;
}

/** Rubble set in mud: rounded stones of every colour, straw in the mortar. */
const fieldCells = new Cells(2.2, 2.2, 8, 10, 42, { jitter: 0.42, weight: 0.9, merge: 6, round: 0.02 });
function fieldFace(u: number, v: number, o: Texel, dry = false): void {
  const wu = u + n1.tfbm(u, v, 12, 2) * 0.006, wv = v + n2.tfbm(u, v, 12, 2) * 0.006;
  const F = fieldCells; F.at(wu, wv);
  const gap = 0.012 + hash(F.id, 9) * 0.012;
  const e = F.edge - gap, p = pillow(e, 0.055), s = smooth(-0.002, 0.004, e);
  const grit = n3.tfbm(u, v, 50, 2);
  // Mortar first.
  const straw = smooth(0.86, 0.97, 1 - Math.abs(n1.tile(u * 70 + n2.tile(u * 9, v * 9, 9) * 3, v * 22, 70)) * 1.7);
  if (dry) set(o.c, [0.1, 0.085, 0.07]); else { set(o.c, X86664a); mul(o.c, 0.82 + grit * 0.35); mix(o.c, Xc9ab74, straw * 0.5); }
  const mortarH = dry ? 0.05 : 0.2 + grit * 0.05 + straw * 0.04;
  const c: RGB = [0, 0, 0];
  set(c, FIELD[Math.floor(hash(F.id, 1) * FIELD.length)]);
  mul(c, 0.86 + hash(F.id, 2) * 0.3);
  // Some stones show bedding, others crystals.
  const band = hash(F.id, 3) < 0.4 ? n2.tile(2.5, frac((F.dy + F.dx * (hash(F.id, 8) - 0.5)) * 11 + 50) * 8, 8) : 0;
  mul(c, 1 + band * 0.18 + n1.tfbm(u, v, 18, 3) * 0.28);
  crystal(c, u, v, 110, 0.5);
  lichen(c, u, v, 0.3);
  mul(c, 0.6 + 0.4 * smooth(0, 0.035, e));
  mix(o.c, c, s);
  const facet = Math.max((hash(F.id, 4) - 0.5) * F.dx, (hash(F.id, 5) - 0.5) * F.dy) * 1.4;
  o.h = lerp(mortarH, 0.3 + p * 0.5 + facet + grit * 0.05 + band * 0.03, s);
  o.rough = lerp(0.97, 0.84, s);
}

const facets = [[3, 4, 91], [6, 7, 92], [13, 14, 93]].map(([nu, nv, seed]) => new Cells(4, 4, nu, nv, seed, { jitter: 0.49, weight: 0.8, merge: 3, round: 0.002 }));
function graniteFace(u: number, v: number, o: Texel, big = false): void {
  const broad = n1.tfbm(u, v, 3, 5), mid = n2.tfbm(u, v, 12, 4);
  set(o.c, Xa39d92);
  mix(o.c, Xbdb3a3, smooth(-0.1, 0.35, broad)); mix(o.c, X87857f, smooth(0.05, 0.4, -broad));
  mix(o.c, Xae8b6c, smooth(0.12, 0.45, n3.tfbm(u, v, 4, 4)) * 0.4);
  const cr = crystal(o.c, u, v, big ? 160 : 110, 1);
  mul(o.c, 1 + mid * 0.22);
  lichen(o.c, u, v, big ? 0.34 : 0.22);
  // Natural rock breaks in planes: big facets, each cut again by smaller ones, straight cracks between.
  let crack = 0, step = 0;
  if (big) {
    // Tilted ledges at three sizes. Inside each facet they run straight, in a direction of its own; every break runs a while
    // and then heals, and facets meet without a joint, so nothing closes into a paving stone.
    const wu = u + mid * 0.016, wv = v + n3.tfbm(u, v, 9, 3) * 0.016;
    for (let l = 0; l < 3; l++) {
      const F = facets[l]; F.at(wu, wv);
      const a = (hash(F.id, 5 + l) - 0.5) * 2.2 + (l === 1 ? 1.5 : 0.2), g = Math.sin(a) * F.dx + Math.cos(a) * F.dy, lvl = hash(F.id, 7 + l);
      const f = g * [1.5, 1.7, 1.2][l] + lvl + (l === 1 ? n3 : n2).tfbm(u, v, [4, 7, 15][l], 3) * [1.1, 1, 0.8][l] + 20, t = frac(f);
      const live = smooth(-0.2, 0.22, n1.tile(u * 7 + l * 1.7, v * 7 + l * 3.1, 7)), w = [1, 0.72, 0.42][l] * live;
      const lip = smooth(0.8, 0.96, t) * (1 - smooth(0.985, 1, t)), under = smooth(0.16, 0, t);
      step += (t - 0.5) * 0.4 * w + g * 0.16 * (l ? 0.5 : 1);
      crack = Math.max(crack, smooth(0.05, 0, t) * w * 0.8);
      mul(o.c, 1 + (0.13 * lip - 0.18 * under) * w + (lvl - 0.5) * [0.15, 0.12, 0.07][l] - Math.cos(a) * 0.03);
    }
    mul(o.c, 1 - crack * 0.34);
    const drip = smooth(0.12, 0.45, n2.tfbm(u, v * 0.25, 16, 3));
    mul(o.c, 1 - drip * 0.2);
  }
  o.h = clamp((big ? 0.24 + step : 0.45) + broad * 0.12 + mid * 0.14 + cr * 0.05 - crack * 0.22);
  o.rough = 0.8 + cr * 0.1;
}

// ---- straw, rope, wood -------------------------------------------------------

/** Brush and straw laid in courses, v climbing the roof: each course ends in a ragged, sun-bleached fringe. */
function thatchFace(u: number, v: number, o: Texel): void {
  const rows = 4;
  const lean = n1.tile(u * 5, v * 4, 20) * 0.02 + n2.tile(u * 14, v * 4, 28) * 0.006;
  const x = u + lean;
  const st = x * 230, rag = n3.tile(x * 22, 1.5, 22) * 0.14 + lerp(hash(mod(Math.floor(st), 230), 11), hash(mod(Math.floor(st) + 1, 230), 11), smooth(0.35, 0.65, frac(st))) * 0.2;
  const q = v * rows + rag, row = Math.floor(q), t = frac(q);
  const sx = x + hash(mod(row, rows), 3);
  const a = n1.tile(sx * 220, v * 5 + mod(row, rows) * 7, 220), b = n2.tile(sx * 96, v * 3 + mod(row, rows) * 5, 96), d = n3.tile(sx * 28, v * 2, 28);
  const stem = 1 - Math.abs(a) * 1.5;
  set(o.c, Xb18a50);
  mix(o.c, Xe8cd96, clamp(stem * 0.55 + b * 0.8));
  mix(o.c, X7a5c33, smooth(0.05, 0.5, -b) * 0.6);
  mix(o.c, X8f8a72, smooth(0.05, 0.35, d + n1.tfbm(u, v, 4, 3)) * 0.4);
  // The next course down lies in the shadow of this fringe.
  const under = smooth(0.6, 1, t), tip = smooth(0.3, 0, t);
  mul(o.c, (0.74 + stem * 0.3) * (1 - under * under * 0.42) * (1 + tip * 0.16));
  o.h = clamp(0.62 - t * 0.42 + stem * 0.16 + b * 0.12 + d * 0.1);
  o.rough = 0.94;
}

/** Four-ply plaited cord: u goes round, v along. */
function ropeFace(u: number, v: number, o: Texel): void {
  const x = u * 6, col = Math.floor(x), fx = frac(x), dir = col % 2 ? 1 : -1;
  const s = v * 6 + dir * (fx - 0.5) * 0.95 + (col % 2) * 0.5, id = mod(Math.floor(s), 6) * 7 + col, t = frac(s);
  const across = Math.sqrt(Math.max(0, 1 - (t * 2 - 1) ** 2)), side = Math.sqrt(Math.max(0, 1 - Math.pow(Math.abs(fx * 2 - 1), 3)));
  const fibre = n1.tile(t * 9 + id * 3.1, fx * 1.5 + id, 256), hair = n2.tile(u * 90 + v * dir * 40, v * 30, 90);
  set(o.c, Xb18d4c); mix(o.c, Xdcc184, clamp(0.45 + fibre * 0.9 + (hash(id, 1) - 0.5) * 0.5));
  mix(o.c, X7d6a3e, smooth(0.2, 0.6, hair) * 0.4);
  o.h = across * 0.55 * side + side * 0.2 + fibre * 0.08;
  mul(o.c, 0.34 + 0.72 * Math.min(1, across * side * 1.15));
  o.rough = 0.93;
}

/** Adzed timber, grain along v. */
function woodFace(u: number, v: number, o: Texel): void {
  const w = n1.tfbm(u, v, 2, 3) * 0.05, g = n2.tile((u + w) * 44, v * 3, 132), ring = n3.tile((u + w) * 13, v * 2 + 1.5, 26);
  const scallop = Math.abs(frac(v * 5 + n1.tile(u * 5, 2.5, 5) * 0.9 + hash(Math.floor(u * 5), 3)) - 0.5) * 2;
  set(o.c, X6b4d35); mix(o.c, Xa98359, clamp(0.5 + g * 0.55 + ring * 0.5));
  mix(o.c, X8f8574, smooth(0, 0.4, n1.tfbm(u, v, 3, 4)) * 0.45);
  const split = smooth(0.05, 0, Math.abs(n3.tile((u + w) * 9 + 3.5, v * 1, 9))) * smooth(0, 0.3, n2.tile(u * 4, v * 3, 12));
  mul(o.c, (0.86 + scallop * 0.18) * (1 - split * 0.55));
  o.h = 0.4 + g * 0.16 + ring * 0.08 + scallop * scallop * 0.22 - split * 0.35;
  o.rough = 0.82;
}

const SHEETS = [0x74402e, 0x8f5138, 0xa3684a, 0xb58466].map(hex);
/** Shaggy bark in papery sheets, layer on layer, torn into long ragged strips that lift at the edges. */
function barkFace(u: number, v: number, o: Texel): void {
  const wu = u + n1.tfbm(u, v, 6, 3) * 0.045, wv = v + n2.tfbm(u, v, 4, 3) * 0.08;
  const fray = n3.tile(u * 32, v * 20, 160) * 0.1 + n2.tile(u * 64, v * 32, 64) * 0.06, grain = n1.tile(u * 60, v * 5, 60);
  let h = 0.1;
  set(o.c, X5a2c1e); mul(o.c, 1 + n1.tile(u * 40, v * 6, 120) * 0.3);
  for (let l = 0; l < 4; l++) {
    const fu = 6 + l * 2, fv = 2 + (l % 2), f = (l & 1 ? n2 : n3).tile(wu * fu + l * 0.37, wv * fv + l * 0.21, fu * fv) + fray, e = f - (l * 0.09 - 0.02), s = smooth(0, 0.035, e);
    mul(o.c, 1 - 0.5 * smooth(-0.11, 0, e) * (1 - s)); // shadow under the lifted sheet
    if (s <= 0) continue;
    const c: RGB = [0, 0, 0], tone = n1.tile(wu * fu + 3.3, wv * fv + 1.7, fu * fv);
    set(c, SHEETS[l]); mul(c, 0.92 + tone * 0.4 + grain * 0.14);
    mix(c, Xd2ab8b, smooth(0.13, 0.02, e) * 0.42); // the curling lip catches light
    mix(o.c, c, s);
    h = lerp(h, 0.2 + l * 0.16 + smooth(0.14, 0, e) * 0.16, s);
  }
  mix(o.c, X8d8a78, smooth(0.2, 0.5, n2.tfbm(u, v, 5, 4)) * 0.4);
  o.h = h + grain * 0.03;
  o.rough = 0.84;
}

// ---- cloth -------------------------------------------------------------------

const YARN = { R: hex(0x8f2a22), I: hex(0x26345e), B: hex(0xe2d6bc), K: hex(0x2a1d18), W: hex(0x8a6a4c) };
type Yarn = keyof typeof YARN;
/** Threads per stripe across a 128-thread repeat: plain striped homespun, as serapes and saddle blankets of the 1850s mostly were. */
const STRIPES: Record<'wovenRed' | 'wovenIndigo', [Yarn, number][]> = {
  wovenRed: [['R', 26], ['K', 2], ['B', 5], ['K', 2], ['R', 9], ['I', 7], ['B', 2], ['I', 7], ['R', 9], ['K', 2], ['B', 5], ['K', 2], ['R', 50]],
  wovenIndigo: [['I', 22], ['B', 3], ['I', 5], ['B', 9], ['W', 4], ['B', 9], ['I', 5], ['B', 3], ['I', 30], ['W', 3], ['I', 35]],
};
const rowsOf = (k: 'wovenRed' | 'wovenIndigo'): Yarn[] => STRIPES[k].flatMap(([c, n]) => Array<Yarn>(n).fill(c));
const ROWS = { wovenRed: rowsOf('wovenRed'), wovenIndigo: rowsOf('wovenIndigo') };
const pattern = (key: 'wovenRed' | 'wovenIndigo', y: number): Yarn => ROWS[key][y] ?? ROWS[key][0];

function clothFace(key: 'wovenRed' | 'wovenIndigo' | 'wool', u: number, v: number, o: Texel): void {
  const N = 128, X = u * N, Y = v * N, x = Math.floor(X), y = Math.floor(Y), fx = X - x, fy = Y - y;
  // Warp-faced cloth: plump two-ply yarns running with v, each dipping under a hidden weft.
  const yarn = Math.sqrt(Math.max(0, 1 - (fx * 2 - 1) ** 2)), dip = 0.5 + 0.5 * Math.cos((fy + (x % 2) * 0.5) * Math.PI * 2);
  const ply = 0.5 + 0.5 * Math.sin((fx * 1.1 + fy * 1.4) * Math.PI * 2);
  if (key === 'wool') { set(o.c, [0.87, 0.85, 0.81]); mul(o.c, 0.93 + hash(x, 3) * 0.1); }
  else { set(o.c, YARN[pattern(key, y)]); mul(o.c, 0.86 + hash(x, y >> 4) * 0.2 + n1.tile(u * 64, v * 16, 64) * 0.12); }
  // Uneven natural dye.
  mul(o.c, 1 + n2.tfbm(u, v, 3, 3) * 0.2);
  mul(o.c, 0.68 + yarn * 0.24 + ply * 0.08 + (1 - dip) * 0.05);
  o.h = yarn * 0.6 + (1 - dip) * 0.25 + ply * 0.12;
  o.rough = 0.92;
}

// ---- basketry and plaster ------------------------------------------------------

/** Twined sumac splints under a rubbed-in coat of pinon pitch: u goes round, v from foot to lip. The weave only just shows. */
function basketFace(u: number, v: number, o: Texel): void {
  const wob = n1.tile(u * 6, v * 5, 6) * 0.006, Y = (v + wob) * 34, row = Math.floor(Y), t = frac(Y), x = u * 72 + (row % 2) * 0.5, fx = frac(x);
  const coil = Math.sqrt(Math.max(0, 1 - (t * 2 - 1) ** 2)), stitch = Math.sqrt(Math.max(0, 1 - (fx * 2 - 1) ** 2)), id = hash(mod(Math.floor(x), 72), row);
  const pitch = smooth(-0.32, 0.3, n2.tfbm(u, v, 5, 4) + 0.12), run = n3.tile(u * 40, v * 5, 40);
  set(o.c, X86664a); mix(o.c, Xc9ab74, 0.25 + id * 0.5); mul(o.c, 0.5 + 0.55 * coil * (0.7 + 0.3 * stitch));
  mix(o.c, X4a2412, pitch * 0.82); mix(o.c, X8a4a22, pitch * smooth(0.1, 0.5, run) * 0.6);
  o.h = 0.3 + coil * (0.34 + stitch * 0.16) * (1 - pitch * 0.55) + pitch * 0.18 + run * 0.05;
  o.rough = lerp(0.9, 0.42 + run * 0.12, pitch);
}

/** Mud plaster swept by hand, straw showing, hairline drying cracks. */
const crackle = new Cells(2, 2, 6, 6, 78, { jitter: 0.46, weight: 0.6, round: 0.006 });
function adobeFace(u: number, v: number, o: Texel): void {
  const sweep = n1.tile(u * 5 + n2.tile(u * 3, v * 3, 3) * 1.5, v * 26 + n3.tile(u * 4, v * 4, 4) * 5, 26), broad = n2.tfbm(u, v, 4, 5), grit = n3.tfbm(u, v, 60, 2);
  const straw = smooth(0.9, 0.98, 1 - Math.abs(n2.tile(u * 60 + broad * 6, v * 24, 60)) * 1.6) * smooth(0.1, 0.3, n3.tile(u * 22, v * 22, 22));
  crackle.at(u + broad * 0.02, v + sweep * 0.004);
  const crack = smooth(0.006, 0.001, crackle.edge) * smooth(-0.1, 0.25, n1.tfbm(u, v, 5, 3) + 0.08);
  set(o.c, Xa67f59); mix(o.c, Xc7a27a, smooth(-0.3, 0.4, broad)); mix(o.c, X8a6244, smooth(0.05, 0.5, -broad) * 0.6);
  mul(o.c, 1 + sweep * 0.1 + grit * 0.14); mix(o.c, Xe0c48c, straw * 0.45); mul(o.c, 1 - crack * 0.5);
  o.h = 0.5 + sweep * 0.16 + broad * 0.12 + grit * 0.08 + straw * 0.1 - crack * 0.4;
  o.rough = 0.95;
}

/** Split bedrock: large plates lying over one another, every edge a clean break. */
function slatePlates(): RawPBR {
  const S = 512, C = new Canvas(S).fill(earth(0x2c3234, 0x3c4345)), r = rng(507);
  for (let i = 0; i < 210; i++) {
    const f = i / 210;
    C.stone(r() * S, r() * S, 78 * Math.pow(1 - f, 1.3) + 9 + r() * 12, 7000 + i, pick(r, [0x4a5358, 0x566065, 0x41494d, 0x5f6868, 0x685e55, 0x535c56]), 0.16 + f * 0.44, 0.12);
  }
  const col = C.bytes(), rou = new Uint8Array(S * S);
  for (let k = 0; k < S * S; k++) { rou[k] = 150 + n2.tile((k % S) / 8, Math.floor(k / S) / 8, 64) * 40; col[k * 4 + 3] = 255; }
  return { w: S, h: S, col, nor: normals(C.h, S, S, 9), rou: halfRough(rou, S, S) };
}

const LIBRARY: Record<TextureKey, () => RawPBR> = {
  fieldstone: () => synth(512, 512, 8, (u, v, o) => fieldFace(u, v, o)),
  rope: () => synth(256, 256, 7, ropeFace),
  thatch: () => synth(512, 512, 5, thatchFace),
  slate: slatePlates,
  wood: () => synth(256, 512, 4, woodFace),
  granite: () => synth(512, 512, 5, (u, v, o) => graniteFace(u, v, o)),
  wovenRed: () => synth(512, 512, 1.5, (u, v, o) => clothFace('wovenRed', u, v, o)),
  wovenIndigo: () => synth(512, 512, 1.5, (u, v, o) => clothFace('wovenIndigo', u, v, o)),
  wool: () => synth(512, 512, 1.5, (u, v, o) => clothFace('wool', u, v, o)),
  bark: () => synth(256, 512, 6, barkFace),
  basket: () => synth(512, 512, 4, basketFace),
  adobe: () => synth(512, 512, 5, adobeFace),
};

// ---- ground layers ---------------------------------------------------------------

/** A layer being painted: sRGB colour and a height that later strokes can stand on. */
class Canvas {
  c: Float32Array; h: Float32Array;
  /** `S` is a power of two, so strokes wrap round the edges with a mask. */
  constructor(readonly S: number) { this.c = new Float32Array(S * S * 3); this.h = new Float32Array(S * S); }
  fill(f: Shader): this {
    const o: Texel = { c: [0, 0, 0], h: 0.5, rough: 1 }, { S, c: C, h: H } = this;
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const k = y * S + x; f(x / S, y / S, o); C[k * 3] = o.c[0]; C[k * 3 + 1] = o.c[1]; C[k * 3 + 2] = o.c[2]; H[k] = o.h; }
    return this;
  }
  /** One blade of grass or leaflet: tapered, lit along its spine, casting a small shadow. All in texels. */
  blade(x: number, y: number, a: number, len: number, wid: number, bend: number, col: RGB, z0: number, z1: number): void {
    const { S, c: C, h: H } = this, mask = S - 1, n = Math.ceil(len);
    let px = x, py = y, an = a;
    for (let i = 0; i <= n; i++) {
      const t = i / n, w = wid * (1 - t * t * 0.85), z = lerp(z0, z1, t), nx = -Math.sin(an), ny = Math.cos(an);
      for (let q = -Math.ceil(w) - 1, e = Math.ceil(w); q <= e; q++) {
        const d = Math.abs(q) / (w + 0.5);
        const k = (Math.round(py + ny * q) & mask) * S + (Math.round(px + nx * q) & mask);
        if (d > 1) { if (q < 0 && H[k] < z) { C[k * 3] *= 0.93; C[k * 3 + 1] *= 0.93; C[k * 3 + 2] *= 0.93; } continue; }
        if (H[k] > z + 0.04) continue;
        const l = (0.7 + 0.42 * t) * (1.06 - 0.3 * d * d);
        C[k * 3] = col[0] * l; C[k * 3 + 1] = col[1] * l; C[k * 3 + 2] = col[2] * l; H[k] = z * (1 - d * 0.12);
      }
      px += Math.cos(an); py += Math.sin(an); an += bend / n;
    }
  }
  /** One broken stone: an irregular polygon with a tilted top, chipped shoulders and a contact shadow. */
  stone(x: number, y: number, r: number, seed: number, col: RGB, z: number, thick: number): void {
    const { S, c: C, h: hgt } = this, mask = S - 1, q = rng(seed), n = 5 + Math.floor(q() * 3), jy = new Float64Array(n), px: number[] = [], py: number[] = [], pd: number[] = [];
    const flat = 0.6 + q() * 0.4, turn = q() * 6.28;
    for (let i = 0; i < n; i++) { const a = turn + ((i + (q() - 0.5) * 0.7) / n) * 6.283; px.push(Math.cos(a)); py.push(Math.sin(a)); pd.push(r * (0.72 + q() * 0.4) * (Math.abs(Math.cos(a - turn)) * (1 - flat) + flat)); }
    const tx = (q() - 0.5) * 0.9, ty = (q() - 0.5) * 0.9, R = Math.ceil(r * 1.35);
    for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) {
      if (i === -R) for (let m = 0; m < n; m++) jy[m] = j * py[m];
      let e = 1e9;
      for (let m = 0; m < n; m++) { const v = pd[m] - (i * px[m] + jy[m]); if (v < e) e = v; }
      if (e <= -r * 0.28) continue;
      const X = Math.round(x + i) & mask, Y = Math.round(y + j) & mask, k = Y * S + X;
      if (e < 0) { if (hgt[k] < z) { const d = 1 - 0.35 * (1 + e / (r * 0.28)); C[k * 3] *= d; C[k * 3 + 1] *= d; C[k * 3 + 2] *= d; } continue; }
      const sh = clamp(e / (r * 0.16)), H = z + thick * (0.45 + 0.55 * sh) + ((i * tx + j * ty) / r) * thick * 0.5;
      if (hgt[k] > H) continue;
      const g = n2.tile((X / S) * 128, (Y / S) * 128, 128), f = n1.tile((X / S) * 32, (Y / S) * 32, 32);
      const l = (0.64 + 0.36 * sh) * (1 + g * 0.16 + f * 0.14) * (1 - (i * tx + j * ty) / r * 0.22);
      C[k * 3] = col[0] * l; C[k * 3 + 1] = col[1] * l; C[k * 3 + 2] = col[2] * l; hgt[k] = H + g * thick * 0.05;
    }
  }
  bytes(): Uint8Array {
    const S = this.S, d = new Uint8Array(S * S * 4);
    for (let k = 0; k < S * S; k++) { for (let q = 0; q < 3; q++) d[k * 4 + q] = clamp(this.c[k * 3 + q]) * 255; d[k * 4 + 3] = clamp(this.h[k]) * 255; }
    return d;
  }
}

const earth = (lo: number, hi: number, dark = hex(lo), light = hex(hi)): Shader => (u, v, o) => {
  const base = n1.tfbm(u, v, 5, 5), fine = n2.tfbm(u, v, 40, 3);
  set(o.c, dark); mix(o.c, light, clamp(0.5 + base * 0.7 + fine * 0.5)); mul(o.c, 0.94 + fine * 0.3);
  o.h = clamp(0.22 + base * 0.14 + fine * 0.12);
};
const pick = (r: () => number, a: number[], k0 = 0.82, k1 = 0.36): RGB => { const c = hex(a[Math.floor(r() * a.length)]), k = k0 + r() * k1; return [c[0] * k, c[1] * k, c[2] * k]; };

/** In the order of `GROUND_LAYER`. */
const GROUNDS: ((S: number) => Uint8Array)[] = [
  // turf: the little green that grows where the wash keeps some water
  (S) => {
    const C = new Canvas(S).fill(earth(0x35401f, 0x55662f)), r = rng(501), k = S / 512;
    for (let i = 0; i < 15000; i++) {
      const x = r() * S, y = r() * S, m = n3.tfbm(x / S, y / S, 6, 4), lush = clamp(0.5 + m * 1.3);
      const col = pick(r, lush > 0.5 ? [0x5f7a35, 0x6d8a3c, 0x4f6c2e, 0x7c9447] : [0x7c8644, 0x8d8b4c, 0x5d6d33, 0x6a6e3a]);
      const z = 0.25 + (i / 15000) * 0.4 + m * 0.24;
      if (i % 5 === 0) for (let q = 0; q < 3; q++) C.blade(x, y, r() * 6.28, 4.2 * k, 1.9 * k, 0, col, z, z + 0.05);
      else C.blade(x, y, r() * 6.28, (7 + r() * 9) * k, 0.75 * k, (r() - 0.5) * 1.6, col, z, z + 0.16);
    }
    return C.bytes();
  },
  // grama: dry bunchgrass seen from above, bleached straw over dark crowns
  (S) => {
    const C = new Canvas(S).fill(earth(0x6e5638, 0x957a4e)), r = rng(502), k = S / 512;
    for (let i = 0; i < 2600; i++) C.blade(r() * S, r() * S, r() * 6.28, (12 + r() * 22) * k, 0.7 * k, (r() - 0.5) * 0.8, pick(r, [0xb79a5c, 0xa08650, 0x8c7644, 0xc4ab70]), 0.26, 0.32);
    // Straw lies combed by the wind in small overlapping fans. Whole rosettes read as printed stars once they repeat.
    for (let t = 0; t < 620; t++) {
      const x = r() * S, y = r() * S, lay = n1.tfbm(x / S, y / S, 3, 2) * 5.5 + (r() - 0.5) * 0.9, R = (15 + r() * 15) * k, z = 0.3 + (t / 620) * 0.16;
      C.blade(x, y, lay, 3 * k, 2.6 * k, 0, hex(0x5e4a28), z - 0.02, z);
      for (let b = 0; b < 11; b++) {
        const a = lay + (r() + r() - 1) * 0.62;
        C.blade(x + (r() - 0.5) * 7 * k, y + (r() - 0.5) * 7 * k, a, R * (0.6 + r() * 0.7), (0.65 + r() * 0.45) * k, (r() - 0.5) * 0.7, pick(r, [0xc9a552, 0xd8b868, 0xb08e42, 0xe2c883, 0x9a8a4a]), z + r() * 0.05, z + 0.12 + r() * 0.12);
      }
    }
    return C.bytes();
  },
  // earth: trodden desert soil, half-buried pebbles, a little dry straw
  (S) => {
    const soil = earth(0x7d4a30, 0xa8683f), C = new Canvas(S).fill((u, v, o) => {
      soil(u, v, o);
      const run = n3.tfbm(u, v, 9, 4); mix(o.c, hex(0xc08a5c), smooth(0.05, 0.4, run) * 0.5); mix(o.c, hex(0x5f3826), smooth(0.1, 0.4, -run) * 0.4);
      o.h = clamp(o.h + run * 0.14);
    }), r = rng(503), k = S / 512;
    for (let i = 0; i < 620; i++) C.stone(r() * S, r() * S, (1.6 + Math.pow(r(), 5) * 10) * k, 900 + i, pick(r, [0x9a7458, 0x8d6a52, 0xa98e74, 0x7a5a48, 0xb09a84]), 0.2 + r() * 0.08, 0.16);
    for (let i = 0; i < 260; i++) C.blade(r() * S, r() * S, r() * 6.28, (8 + r() * 14) * k, 0.6 * k, (r() - 0.5), pick(r, [0xc9a868, 0xb08a50]), 0.4, 0.42);
    return C.bytes();
  },
  // slate: overlapping split shards, wet blue-grey with rust seams
  (S) => {
    const C = new Canvas(S).fill(earth(0x23282a, 0x343a3c)), r = rng(504), k = S / 512;
    for (let i = 0; i < 430; i++) { const f = i / 430; C.stone(r() * S, r() * S, (34 * Math.pow(1 - f, 1.6) + 5 + r() * 5) * k, 2000 + i, pick(r, [0x4a5358, 0x566065, 0x41494d, 0x626a6a, 0x6a5f55, 0x535c56]), 0.2 + f * 0.36, 0.13); }
    return C.bytes();
  },
  // scree: loose angular talus in every size
  (S) => {
    const C = new Canvas(S).fill(earth(0x625a50, 0x857a6c)), r = rng(505), k = S / 512;
    for (let i = 0; i < 1500; i++) { const f = i / 1500; C.stone(r() * S, r() * S, (26 * Math.pow(1 - f, 3) + 3.4 + r() * 4) * k, 4000 + i, pick(r, [0x9d968a, 0x8a867e, 0xada294, 0x7d7c78, 0xa08a74, 0x97999a]), 0.12 + f * 0.42, 0.3 * (1 - f * 0.4)); }
    return C.bytes();
  },
  // sand: the bed of the wash, wind ripples crossed by a few dimples and pebbles
  (S) => {
    const C = new Canvas(S).fill((u, v, o) => {
      const w = n1.tfbm(u, v, 3, 4), rib = n2.tile(u * 3 + w * 1.6, v * 17 + w * 3, 17), soft = n3.tfbm(u, v, 4, 5), fine = n2.tfbm(u, v, 90, 2), grit = n1.tile(u * 200, v * 200, 200);
      const crest = 1 - Math.pow(Math.abs(rib), 0.8), h = clamp(0.3 + crest * 0.16 + soft * 0.26 + fine * 0.06);
      set(o.c, hex(0xa08263)); mix(o.c, hex(0xcdb189), smooth(0.18, 0.62, h)); mul(o.c, 0.97 + fine * 0.16 + grit * 0.07);
      o.h = h;
    }), r = rng(506), k = S / 512;
    for (let i = 0; i < 90; i++) C.stone(r() * S, r() * S, (1.4 + Math.pow(r(), 6) * 9) * k, 6000 + i, pick(r, [0xa89a88, 0x8d7f70, 0xb8a48a, 0x7f756c]), 0.34, 0.14);
    return C.bytes();
  },
  // stone: bare bedrock
  (S) => new Canvas(S).fill((u, v, o) => graniteFace(u, v, o, true)).bytes(),
  // gravel: what a dry wash leaves behind, rounded and packed in sand
  (S) => {
    const C = new Canvas(S).fill(earth(0x8a6f54, 0xb0926e)), r = rng(508), k = S / 512;
    for (let i = 0; i < 1250; i++) { const f = i / 1250; C.stone(r() * S, r() * S, (15 * Math.pow(1 - f, 3) + 2.2 + r() * 3) * k, 8000 + i, pick(r, [0xa89a88, 0x8d7f70, 0xb8a48a, 0x7f756c, 0xa27c62, 0x90908a]), 0.18 + f * 0.26, 0.14); }
    return C.bytes();
  },
];

// ---- shared noise ------------------------------------------------------------------

/** Four independent tileable noises: broad, fine, billowed cells, detail. */
function noiseBytes(S: number): Uint8Array {
  const d = new Uint8Array(S * S * 4), r = rng(12), pts: { x: Float32Array; y: Float32Array; n: number }[] = [6, 13].map((n) => {
    const x = new Float32Array(n * n), y = new Float32Array(n * n);
    for (let i = 0; i < n * n; i++) { x[i] = (i % n) + r(); y[i] = Math.floor(i / n) + r(); }
    return { x, y, n };
  });
  const worley = (p: (typeof pts)[number], u: number, v: number): number => {
    const { n } = p, X = u * n, Y = v * n, a = Math.floor(X), b = Math.floor(Y);
    let m = 9;
    for (let j = b - 1; j <= b + 1; j++) for (let i = a - 1; i <= a + 1; i++) {
      const k = mod(j, n) * n + mod(i, n), dx = p.x[k] + Math.floor(i / n) * n - X, dy = p.y[k] + Math.floor(j / n) * n - Y;
      m = Math.min(m, dx * dx + dy * dy);
    }
    return Math.sqrt(m);
  };
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S, k = (y * S + x) * 4;
    d[k] = clamp(n1.tfbm(u, v, 4, 6) * 0.85 + 0.5) * 255;
    d[k + 1] = clamp(n2.tfbm(u, v, 8, 5) * 0.85 + 0.5) * 255;
    const wu = u + n3.tfbm(u, v, 5, 3) * 0.04, wv = v + n1.tfbm(u, v, 5, 3) * 0.04;
    d[k + 2] = clamp(1.12 - worley(pts[0], wu, wv) * 0.8 - worley(pts[1], wu, wv) * 0.34) * 255;
    d[k + 3] = clamp(n3.tfbm(u, v, 24, 3) * 0.85 + 0.5) * 255;
  }
  return d;
}

function puffBytes(S: number): Uint8Array {
  const d = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const k = (y * S + x) * 4, px = (x + 0.5) / S - 0.5, py = (y + 0.5) / S - 0.5, r = Math.hypot(px, py) * 2;
    const lump = n1.fbm(px * 5 + 9, py * 5 + 4, 5) * 0.5 + (1 - Math.abs(n2.fbm(px * 4 + 3, py * 4, 3)) * 2.4) * 0.16;
    const a = smooth(0.98, 0.15, r - lump * 0.5) * smooth(1, 0.86, r);
    // Colour carries soft shading: lit from above, darker beneath the billows.
    d[k] = d[k + 1] = d[k + 2] = clamp(0.8 + py * 0.3 + lump * 0.4) * 255;
    d[k + 3] = clamp(a) * 255;
  }
  return d;
}

export function textureJob(job: TextureJob): RawPBR | Uint8Array {
  switch (job.kind) {
    case 'pbr': return LIBRARY[job.key]();
    case 'ground': return GROUNDS[job.layer](job.size);
    case 'noise': return noiseBytes(job.size);
    case 'puff': return puffBytes(job.size);
  }
}
