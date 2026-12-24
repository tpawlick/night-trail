/**
 * Horse and camp dog sculpted as signed-distance fields, like the people, with hair laid on as separate locks.
 * Pure: runs in the workers. Skeletons are in `beastPlan.ts`, the coat is painted by `beastBody.ts`.
 *
 * Vertex channels
 *   color: r baked light, g/r dark parts (eyes, nose, inside of ears), b/r lightness of a lock of hair
 *   ext:   x how freely it sways, y hair of mane and tail, z hoof, w thin bare skin (muzzle, inner ears)
 */
import { Noise, clamp, lerp, rng, smooth, type Rng } from '../engine/noise';
import type { V3 } from '../kit/human/bones';
import { sculptForm, type Form, type Group, type Prim } from '../kit/human/sculpt';
import { BB, BEAST_BONES, PLANS, type BeastKind, type BeastPlan } from './beastPlan';

export type BeastLod = 'near' | 'mid' | 'far';
/** What a worker is asked for. `build` 0 stocky and thick-maned .. 1 light and leggy. */
export interface BeastSpec { kind: BeastKind; lod: BeastLod; build?: number }
export interface BeastMesh {
  position: Float32Array; normal: Float32Array; color: Float32Array; ext: Float32Array;
  skinIndex: Uint16Array; skinWeight: Float32Array; index: Uint32Array;
}

const HIDE = 0, HOOF = 1, MANE = 2, TAIL = 3, EAR = 4;
const nz = new Noise(47);
const TAU = Math.PI * 2;

const cone = (a: V3, b: V3, r1: number, r2: number, k = 0.03, sx = 1): Prim => ({ t: 0, a, b, r1, r2, k, bone: 0, sx });
const ell = (a: V3, r: V3, k = 0.04): Prim => ({ t: 1, a, b: r, r1: 0, r2: 0, k, bone: 0, sx: 1 });
/** Left and right copies. */
const both = <V>(f: (s: 1 | -1) => V[]): V[] => [...f(1), ...f(-1)];
const part = (prims: Prim[], cut?: Group['cut'], solid?: Group['solid']): Group => ({ region: 0, prims, color: [1, 1, 1], cut, solid });
/** The same volumes, only where `f` is negative. Two such halves overlap a little, so no seam shows. */
const clip = (groups: Group[], f: (x: number, y: number, z: number) => number): Group[] => groups.map((g) => ({ ...g, cut: (x: number, y: number, z: number, d: number) => Math.max(g.cut ? g.cut(x, y, z, d) : d, f(x, y, z)) }));

/** A point on the head: `x` sideways, `u` metres from the poll toward the muzzle, `v` out of the brow. */
const headPoint = (p: BeastPlan) => (x: number, u: number, v: number): V3 => [x, p.head[1] + p.dir[0] * u + p.nrm[0] * v, p.head[2] + p.dir[1] * u + p.nrm[1] * v];

interface Soup { p: number[]; n: number[]; c: number[]; e: number[]; i: number[]; g: number[] }

function addForm(o: Soup, f: Form, parts: number[]): void {
  const base = o.p.length / 3;
  for (let i = 0; i < f.position.length; i++) { o.p.push(f.position[i]); o.n.push(f.normal[i]); o.c.push(f.color[i]); }
  for (let i = 0; i < f.ext.length; i++) o.e.push(f.ext[i]);
  for (let i = 0; i < f.index.length; i++) o.i.push(f.index[i] + base);
  for (const g of parts) o.g.push(g);
}

/** A tapering lock of hair along a path, flat against `out`. */
function lock(o: Soup, path: V3[], w: number, out: V3, g: number, shade: number): void {
  const n = path.length, base = o.p.length / 3;
  for (let j = 0; j < n; j++) {
    const a = path[Math.max(0, j - 1)], b = path[Math.min(n - 1, j + 1)], q = path[j], u = j / (n - 1);
    let tx = b[0] - a[0], ty = b[1] - a[1], tz = b[2] - a[2];
    const tl = Math.hypot(tx, ty, tz) || 1; tx /= tl; ty /= tl; tz /= tl;
    let sx = out[1] * tz - out[2] * ty, sy = out[2] * tx - out[0] * tz, sz = out[0] * ty - out[1] * tx;
    const sl = Math.hypot(sx, sy, sz) || 1; sx /= sl; sy /= sl; sz /= sl;
    const ux = ty * sz - tz * sy, uy = tz * sx - tx * sz, uz = tx * sy - ty * sx, r = w * (0.72 + 0.28 * smooth(0, 0.3, u)) * Math.sqrt(Math.max(0.012, 1 - u * u));
    for (let k = 0; k < 3; k++) {
      const an = (k / 3) * TAU + Math.PI / 2, c = Math.cos(an), s = Math.sin(an);
      o.p.push(q[0] + (sx * c + ux * s * 0.42) * r, q[1] + (sy * c + uy * s * 0.42) * r, q[2] + (sz * c + uz * s * 0.42) * r);
      const nx = sx * c * 0.55 + ux * s, ny = sy * c * 0.55 + uy * s, nzz = sz * c * 0.55 + uz * s, l = Math.hypot(nx, ny, nzz) || 1;
      o.n.push(nx / l, ny / l, nzz / l);
      const lit = lerp(0.62, 1, smooth(0, 0.35, u)) * (0.86 + 0.14 * s);
      o.c.push(lit, 0, lit * shade); o.e.push(u * u * 0.9 + u * 0.1, 1, 0, 0); o.g.push(g);
    }
  }
  for (let j = 0; j < n - 1; j++) for (let k = 0; k < 3; k++) {
    const a = base + j * 3 + k, d = base + j * 3 + ((k + 1) % 3), b = a + 3, c = d + 3;
    o.i.push(a, d, c, a, c, b);
  }
}

/** Small smooth ellipsoids laid into a finished face: eyes and nose. */
function bead(o: Soup, at: V3, r: V3, dark: number, seg = 12): void {
  const R = Math.max(5, Math.round(seg * 0.7)), base = o.p.length / 3;
  for (let j = 0; j <= R; j++) for (let i = 0; i <= seg; i++) {
    const v = (j / R) * Math.PI, u = (i / seg) * TAU, d: V3 = [Math.sin(v) * Math.cos(u), Math.cos(v), Math.sin(v) * Math.sin(u)];
    const m: V3 = [d[0] / r[0], d[1] / r[1], d[2] / r[2]], l = Math.hypot(...m);
    o.p.push(at[0] + d[0] * r[0], at[1] + d[1] * r[1], at[2] + d[2] * r[2]); o.n.push(m[0] / l, m[1] / l, m[2] / l);
    o.c.push(1, dark, 0.5); o.e.push(0, 0, 0, 0); o.g.push(HIDE);
  }
  for (let j = 0; j < R; j++) for (let i = 0; i < seg; i++) { const k = base + j * (seg + 1) + i; o.i.push(k, k + 1, k + seg + 1, k + 1, k + seg + 2, k + seg + 1); }
}

// ------------------------------------------------------------------ skin weights

const NB = BEAST_BONES.length;
const w = new Float32Array(NB);

function bodyWeights(p: BeastPlan, x: number, y: number, z: number): void {
  const { u, foreLeg: F, hindLeg: H, neck: K, head: P } = p, ax = Math.abs(x), left = x >= 0;
  w.fill(0);
  let leg = 0;
  if (z > (F[4][2] + H[4][2]) / 2) {
    const m = y < F[1][1] - 0.13 * u ? 1 : smooth(0.045 * u, 0.1 * u, ax) * smooth(F[1][2] - 0.185 * u, F[1][2] - 0.085 * u, z) * smooth(F[0][1] + 0.1 * u, F[0][1] - 0.23 * u, y) * smooth(F[0][2] + 0.34 * u, F[0][2] + 0.2 * u, z);
    if (m > 0) {
      const b = left ? BB.foreL0 : BB.foreR0;
      const a3 = smooth(F[3][1] + 0.035 * u, F[3][1] - 0.035 * u, y), a2 = smooth(F[2][1] + 0.045 * u, F[2][1] - 0.045 * u, y), a1 = smooth(F[1][1] + 0.07 * u, F[1][1] - 0.07 * u, y);
      w[b + 3] = m * a3; w[b + 2] = m * (a2 - a3); w[b + 1] = m * (a1 - a2); w[b] = m * (1 - a1) * 0.85;
      leg = w[b] + w[b + 1] + w[b + 2] + w[b + 3];
    }
  } else {
    const m = y < H[1][1] - 0.185 * u ? 1 : smooth(0.03 * u, 0.09 * u, ax) * smooth(H[1][2] + 0.14 * u, H[1][2] + 0.02 * u, z) * smooth(H[0][1] + 0.16 * u, H[0][1] - 0.16 * u, y);
    if (m > 0) {
      const b = left ? BB.hindL0 : BB.hindR0;
      // The point of the hock belongs to the cannon below it, although it stands higher than the joint.
      const q = ((y - H[2][1]) * 0.8 + (z - H[2][2]) * 0.9) / u, lift = y + Math.max(0, H[0][2] + 0.04 * u - z) * 0.3;
      const a3 = smooth(H[3][1] + 0.035 * u, H[3][1] - 0.035 * u, y), a2 = Math.max(a3, smooth(0.05, -0.05, q)), a1 = Math.max(a2, smooth(H[1][1] + 0.02 * u, H[1][1] - 0.165 * u, lift));
      w[b + 3] = m * a3; w[b + 2] = m * (a2 - a3); w[b + 1] = m * (a1 - a2); w[b] = m * (1 - a1) * 0.8;
      leg = w[b] + w[b + 1] + w[b + 2] + w[b + 3];
    }
  }
  const rest = 1 - leg;
  if (rest <= 0.001) return;
  const dy = P[1] - K[0][1], dz = P[2] - K[0][2], len = Math.hypot(dy, dz);
  const along = (Y: number, Z: number): number => ((Y - K[0][1]) * dy + (Z - K[0][2]) * dz) / len;
  const s = along(y, z), neck = rest * smooth(-0.12 * u, 0.1 * u, s) * smooth(F[0][2] - 0.08 * u, F[0][2] + 0.1 * u, z);
  if (neck > 0) {
    const s2 = along(K[1][1], K[1][2]), s3 = along(K[2][1], K[2][2]), c2 = smooth(s2 - 0.09 * u, s2 + 0.09 * u, s), c3 = smooth(s3 - 0.08 * u, s3 + 0.08 * u, s);
    const ry = y - P[1], rz = z - P[2], hu = ry * p.dir[0] + rz * p.dir[1], hv = ry * p.nrm[0] + rz * p.nrm[1];
    const hd = smooth(-0.02 * u, 0.075 * u, hu + 0.35 * (hv + 0.1 * u)), jaw = smooth(0.46 * p.len, 0.7 * p.len, hu) * smooth(-0.04 * p.len, -0.075 * p.len, hv);
    w[BB.head] = neck * hd * (1 - jaw); w[BB.jaw] = neck * hd * jaw;
    const n = neck * (1 - hd);
    w[BB.neck1] = n * (1 - c2); w[BB.neck2] = n * c2 * (1 - c3); w[BB.neck3] = n * c2 * c3;
  }
  const body = rest - neck, hind = smooth(p.hind[2] + 0.3 * u, p.hind[2], z), fore = smooth(p.fore[2] - 0.24 * u, p.fore[2], z);
  w[BB.hind] = body * hind; w[BB.fore] = body * fore; w[BB.barrel] = body * (1 - hind - fore);
}

/** Top line of the neck of the horse: `t` 0 at the withers, 1 at the poll. */
const crestY = (z: number): number => 1.42 + 0.305 * clamp((z - 0.34) / 0.52, -0.2, 1.1);

function weigh(p: BeastPlan, x: number, y: number, z: number, g: number): void {
  if (g === EAR) {
    w.fill(0);
    const k = smooth(p.ear[1] - 0.012 * p.u, p.ear[1] + 0.034 * p.u, y);
    w[x >= 0 ? BB.earL : BB.earR] = k; w[BB.head] = 1 - k;
  } else if (g === TAIL) {
    w.fill(0);
    const [a, b, c] = p.tail, dy = c[1] - a[1], dz = c[2] - a[2], l = Math.hypot(dy, dz), along = (Y: number, Z: number): number => ((Y - a[1]) * dy + (Z - a[2]) * dz) / l;
    const s = along(y, z), s2 = along(b[1], b[2]), k = smooth(-0.05 * p.u, 0.05 * p.u, s), k2 = smooth(s2 - 0.1 * p.u, s2 + 0.1 * p.u, s), k3 = smooth(l - 0.11 * p.u, l + 0.11 * p.u, s);
    w[BB.hind] = 1 - k; w[BB.tail1] = k * (1 - k2); w[BB.tail2] = k * k2 * (1 - k3); w[BB.tail3] = k * k2 * k3;
  } else if (g === MANE && p.u === 1) {
    // Hanging hair goes with the piece of crest it grows from.
    bodyWeights(p, 0, crestY(z) - 0.05, z);
    const k = smooth(0.885, 0.945, z);
    for (let i = 0; i < NB; i++) w[i] *= 1 - k;
    w[BB.head] += k;
  } else bodyWeights(p, x, y, z);
}

function finish(o: Soup, p: BeastPlan): BeastMesh {
  const n = o.p.length / 3, skinIndex = new Uint16Array(n * 4), skinWeight = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    weigh(p, o.p[i * 3], o.p[i * 3 + 1], o.p[i * 3 + 2], o.g[i]);
    let sum = 0;
    for (let k = 0; k < 4; k++) {
      let b = 0;
      for (let j = 1; j < NB; j++) if (w[j] > w[b]) b = j;
      if (w[b] <= 0) break;
      skinIndex[i * 4 + k] = b; skinWeight[i * 4 + k] = w[b]; sum += w[b]; w[b] = 0;
    }
    if (sum <= 0) { skinWeight[i * 4] = 1; sum = 1; }
    for (let k = 0; k < 4; k++) skinWeight[i * 4 + k] /= sum;
  }
  return { position: new Float32Array(o.p), normal: new Float32Array(o.n), color: new Float32Array(o.c), ext: new Float32Array(o.e), skinIndex, skinWeight, index: new Uint32Array(o.i) };
}

// ------------------------------------------------------------------ horse

interface Cells { body: number; head: number; leg: number }
const HORSE_CELLS: Record<BeastLod, Cells> = { near: { body: 0.026, head: 0.0108, leg: 0.0138 }, mid: { body: 0.041, head: 0.021, leg: 0.0225 }, far: { body: 0.078, head: 0.043, leg: 0.036 } };

function horseGroups(p: BeastPlan, b: number, lod: BeastLod): Group[] {
  const h = headPoint(p), g = lerp(1.05, 0.93, b), nk = lerp(1.06, 0.92, b), thick = lod === 'far' ? 0.006 : 0;
  const [, E, K, F] = p.foreLeg, [, St, Ho, Fh] = p.hindLeg;
  const at = (v: V3, s: number, dy = 0, dz = 0, dx = 0): V3 => [s * (v[0] + dx), v[1] + dy, v[2] + dz];
  const hide: Prim[] = [
    // Barrel, deep chest, loin tucked up a little on the light ones, round croup.
    ell([0, 1.055, -0.04], [0.262 * g, 0.282 * lerp(1.02, 0.97, b), 0.46], 0.12), ell([0, 1.06, 0.29], [0.212 * g, 0.298, 0.29], 0.12), ell([0, 1.105 + b * 0.012, -0.34], [0.238 * g, 0.238 * g, 0.32], 0.1),
    ell([0, 1.145, -0.55], [0.2 * g, 0.252, 0.265], 0.1), ell([0, 1.33, 0.27], [0.052, 0.1, 0.21], 0.1), ell([0, 1.0, 0.505], [0.165 * g, 0.185, 0.125], 0.09),
    // Neck: a flattened column rising from between the shoulders, muscle along the crest, windpipe below.
    cone([0, 1.17, 0.44], [0, 1.34, 0.64], 0.2 * nk, 0.162 * nk, 0.1, 1.38), cone([0, 1.34, 0.64], [0, 1.52, 0.8], 0.162 * nk, 0.126 * nk, 0.06, 1.38), cone([0, 1.52, 0.8], [0, 1.64, 0.9], 0.126 * nk, 0.1, 0.05, 1.32),
    cone([0, 1.4, 0.42], [0, 1.655, 0.83], 0.05 * nk, 0.038, 0.05), cone([0, 1.06, 0.6], [0, 1.475, 0.885], 0.05, 0.04, 0.06),
    // Head: broad brow, dished face, fine square muzzle with full lips.
    ell(h(0, 0.085, 0.005), [0.079, 0.08, 0.096], 0.04), ell(h(0, 0.15, 0.022), [0.086, 0.066, 0.068], 0.04), cone(h(0, 0.15, 0.022), h(0, 0.33, -0.006), 0.056, 0.041, 0.04), cone(h(0, 0.33, -0.006), h(0, 0.5, 0.01), 0.041, 0.039, 0.03),
    cone(h(0, 0.15, -0.06), h(0, 0.4, -0.036), 0.052, 0.036, 0.04), ell(h(0, 0.508, 0.002), [0.049, 0.05, 0.053], 0.03), ell(h(0, 0.545, -0.004), [0.039, 0.029, 0.031], 0.02), ell(h(0, 0.512, -0.05), [0.03, 0.026, 0.034], 0.018),
    ...both((s) => [
      ell(h(s * 0.046, 0.165, -0.08), [0.035, 0.092, 0.092], 0.04), cone(h(s * 0.044, 0.2, -0.115), h(s * 0.026, 0.44, -0.06), 0.027, 0.0195, 0.03), cone(h(s * 0.064, 0.2, -0.018), h(s * 0.043, 0.33, -0.02), 0.0135, 0.009, 0.02),
      ell(h(s * 0.036, 0.512, 0.022), [0.021, 0.026, 0.023], 0.012), ell(h(s * 0.075, 0.15, 0.046), [0.021, 0.017, 0.033], 0.014), ell(h(s * 0.079, 0.186, 0.01), [0.014, 0.012, 0.028], 0.012),
      // Breast, shoulder blade, upper arm.
      ell([s * 0.075, 0.935, 0.535], [0.083, 0.115, 0.085], 0.05), cone([s * 0.1, 1.29, 0.26], [s * 0.158, 1.01, 0.49], 0.098, 0.1, 0.08), cone([s * 0.158, 1.0, 0.485], [s * 0.15, 0.86, 0.335], 0.092, 0.08, 0.06),
      // Foreleg: forearm muscle, flat knee, cannon with the tendon standing off behind, fetlock, pastern.
      cone(at(E, s, 0.02), at(K, s, 0.03), 0.071, 0.041 + thick, 0.05), ell(at(E, s, -0.09, 0.02, 0.004), [0.058, 0.13, 0.07], 0.05), ell(at(K, s), [0.041 + thick, 0.054, 0.044 + thick], 0.02),
      cone(at(K, s, -0.03), at(F, s, 0.03), 0.0265 + thick, 0.0235 + thick, 0.02), cone(at(K, s, -0.045, -0.03), at(F, s, 0.035, -0.03), 0.0165 + thick, 0.0155 + thick, 0.02), ell(at(F, s, 0, -0.003), [0.032 + thick, 0.035, 0.036 + thick], 0.015),
      cone(at(F, s), [s * 0.148, 0.072, 0.388], 0.0255 + thick, 0.029 + thick, 0.015), ell(at(F, s, -0.018, -0.036), [0.012, 0.022, 0.014], 0.012),
      // Quarters: thigh, ham, stifle, gaskin, sharp hock with its string.
      ell([s * 0.11, 1.12, -0.585], [0.132 * g, 0.242, 0.225], 0.08), cone([s * 0.125, 1.08, -0.55], at(St, s, -0.02, -0.055), 0.15 * g, 0.105, 0.08), cone([s * 0.1, 1.07, -0.695], [s * 0.138, 0.77, -0.62], 0.104 * g, 0.056, 0.07), ell(at(St, s, 0, 0, 0.004), [0.066, 0.083, 0.072], 0.05),
      cone(at(St, s, -0.04, -0.06), at(Ho, s, 0.045, 0.02), 0.083, 0.043 + thick, 0.05), cone([s * 0.14, 0.77, -0.655], [s * 0.143, 0.605, -0.728], 0.03, 0.0185 + thick, 0.04), ell(at(Ho, s, -0.008, -0.004), [0.04 + thick, 0.062, 0.054], 0.02), ell([s * 0.143, 0.603, -0.722], [0.0195 + thick, 0.032, 0.023 + thick], 0.02),
      cone(at(Ho, s, -0.03, -0.01), at(Fh, s, 0.03), 0.031 + thick, 0.026 + thick, 0.02), cone(at(Ho, s, -0.055, -0.042), at(Fh, s, 0.035, -0.032), 0.0155 + thick, 0.0155 + thick, 0.02), ell(at(Fh, s, 0, -0.003), [0.033 + thick, 0.036, 0.037 + thick], 0.015),
      cone(at(Fh, s), [s * 0.143, 0.072, -0.618], 0.0265 + thick, 0.03 + thick, 0.015), ell(at(Fh, s, -0.018, -0.037), [0.012, 0.024, 0.014], 0.012),
    ]),
  ];
  const fine = lod !== 'far', eye = h(0.083, 0.176, 0.03), nose = h(0.047, 0.524, 0.028);
  const skin = (x: number, y: number, z: number, d: number): number => {
    // Slack hide over muscle; then the sockets and the wide nostrils of a horse that has run.
    let q = d + (y > 0.6 && z < 0.7 ? 0.0032 * nz.at(z * 9 + x * 3, y * 8 + x * 5) : 0);
    if (!fine || z < 0.9) return q;
    const ax = Math.abs(x);
    q = Math.max(q, 0.0185 - Math.hypot(ax - eye[0] - 0.004, y - eye[1], z - eye[2]));
    return Math.max(q, 0.0125 - Math.hypot((ax - nose[0]) * 0.9, (y - nose[1]) * 0.75, z - nose[2]));
  };
  // Small unshod hooves, a little worn at the toe.
  const hoof = (x: number, y: number, z: number): number => {
    const ax = Math.abs(x);
    let d = 1e3;
    for (let i = 0; i < 2; i++) {
      const c = i ? p.hindLeg[4] : p.foreLeg[4], k = clamp(y / 0.078), zc = c[2] + lerp(0.006, -0.018, k), r = lerp(i ? 0.053 : 0.057, 0.041, k) + thick;
      const l = Math.hypot((ax - c[0]) * (i ? 1.06 : 1), (z - zc) * 0.94) - r;
      d = Math.min(d, Math.max(l * 0.93, 0.003 - y + Math.max(0, z - zc - 0.03) * -0.25, y - 0.078 - (z - zc) * 0.16));
    }
    return d;
  };
  const strand = (x: number, y: number, z: number, d: number): number => d + 0.007 * nz.at(z * 46 + y * 9, y * 5 + x * 20) + 0.004 * nz.at(z * 95 + y * 14, x * 40);
  // Mane falling to the right, a short fringe on the left, forelock between the ears.
  const mane: Prim[] = [];
  const count = 9, long = lerp(1.08, 0.84, b);
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1), z = 0.37 + 0.5 * t, y = crestY(z), hw = lerp(0.125, 0.082, t) * nk, L = (0.2 + 0.05 * Math.sin(i * 2.3)) * long;
    mane.push(cone([0.004, y - 0.004, z], [-hw * 0.62, y - 0.045, z + 0.004], 0.026, 0.026, 0.03), cone([-hw * 0.62, y - 0.045, z + 0.004], [-hw - 0.012, y - 0.045 - L * 0.55, z + 0.02], 0.026, 0.021, 0.028), cone([-hw - 0.012, y - 0.045 - L * 0.55, z + 0.02], [-hw - 0.006, y - 0.05 - L, z + 0.045], 0.021, 0.008, 0.02));
  }
  mane.push(cone(h(0, -0.01, 0.075), h(0.004, 0.09, 0.096), 0.026, 0.024, 0.03), cone(h(0.004, 0.09, 0.096), h(-0.012, 0.2, 0.076), 0.024, 0.007, 0.02));
  const T = p.tail, tail: Prim[] = [
    cone([0, T[0][1] + 0.025, T[0][2] + 0.03], [0, 1.17, -0.888], 0.04, 0.046, 0.04), cone([0, 1.17, -0.888], [0, 0.88, -0.946], 0.046, 0.064, 0.05), cone([0, 0.88, -0.946], [0, 0.56, -0.938], 0.064, 0.05, 0.05), cone([0, 0.56, -0.938], [0, lerp(0.3, 0.38, b), -0.915], 0.05, 0.013, 0.04),
  ];
  const tailStrand = (x: number, y: number, z: number, d: number): number => { const a = Math.atan2(x, z + 0.93); return d + 0.012 * nz.at(a * 4.2 + 3, y * 2.4) + 0.006 * nz.at(a * 10, y * 5) - 0.003; };
  // Ears: short, curved inward at the tips, hollow in front.
  const ears = both((s) => [cone([s * 0.044, 1.708, 0.915], [s * 0.057, 1.782, 0.92], 0.021, 0.0265, 0.02), cone([s * 0.057, 1.782, 0.92], [s * 0.05, 1.872, 0.94], 0.0265, 0.005, 0.02)]);
  const cup = (x: number, y: number, z: number, d: number): number => {
    if (!fine) return d;
    const ax = Math.abs(x), t = clamp((y - 1.735) / 0.12), r = 0.0195 * Math.sin(clamp(t * 0.86 + 0.14) * Math.PI) ** 0.7;
    return Math.max(d, r - Math.hypot(ax - lerp(0.052, 0.053, t), z - lerp(0.94, 0.957, t)));
  };
  return [part(hide, skin), part([], undefined, hoof), part(mane, strand), part(tail, tailStrand), part(ears, cup)];
}

/** Paint for every piece of a horse. `parts` collects which volume each vertex came from. */
function horsePaint(p: BeastPlan, parts: number[]): (v: V3, n: V3, g: number) => { c: V3; e: [number, number, number, number] } {
  const h = headPoint(p), nose = h(0.047, 0.524, 0.028), eye = h(0.083, 0.176, 0.03);
  return ([x, y, z], n, g) => {
    parts.push(g);
    const lit = 0.8 + 0.2 * clamp(n[1] * 0.5 + 0.5);
    if (g === HOOF) return { c: [lit, 0, lit * 0.5], e: [0, 0, 1, 0] };
    if (g === MANE || g === TAIL) {
      const root = g === TAIL ? smooth(1.2, 0.4, y) : clamp((crestY(z) - y) / 0.26), shade = 0.5 + 0.5 * nz.at(z * 30 + x * 14, y * 4);
      return { c: [lit, 0, lit * shade], e: [z > 0.93 ? root * 0.4 : root * root, 1, 0, 0] };
    }
    if (g === EAR) { const inner = n[2] > 0.25 && y > 1.74 ? smooth(0.25, 0.7, n[2]) : 0; return { c: [lit, lit * inner * 0.55, lit * 0.5], e: [0, 0, 0, inner] }; }
    const ry = y - p.head[1], rz = z - p.head[2], hu = ry * p.dir[0] + rz * p.dir[1], onHead = z > 0.88 && y > 1.1;
    const nostril = onHead ? smooth(0.0215, 0.011, Math.hypot(Math.abs(x) - nose[0], y - nose[1], z - nose[2])) : 0, lid = onHead ? smooth(0.036, 0.022, Math.hypot(Math.abs(x) - eye[0], y - eye[1], z - eye[2])) : 0;
    return { c: [lit, lit * Math.max(nostril * 0.9, lid * 0.45), lit * 0.5], e: [0, 0, 0, onHead ? Math.max(smooth(0.42, 0.52, hu), lid * 0.7) : 0] };
  };
}

/** Loose locks over the sculpted mass of mane, forelock and tail. */
function horseHair(o: Soup, p: BeastPlan, b: number, r: Rng, mane: number, tail: number, width: number): void {
  const h = headPoint(p), long = lerp(1.1, 0.84, b);
  for (let i = 0; i < mane; i++) {
    const t = clamp((i + r()) / mane), z0 = 0.345 + 0.53 * t, y0 = crestY(z0) + 0.012, s = r() < 0.82 ? -1 : 1, L = (s < 0 ? 0.2 + 0.15 * r() : 0.07 + 0.06 * r()) * long;
    const hw = lerp(0.128, 0.084, t), D = lerp(0.19, 0.115, t), off = 0.02 + 0.02 * r(), lean = (r() - 0.35) * 0.09, curl = r() * 6;
    const path: V3[] = [];
    for (let j = 0; j < 6; j++) {
      const u = j / 5, drop = L * Math.pow(u, 0.92), k = 1 - Math.min(1, (0.72 * drop) / D), x = hw * Math.sqrt(1 - k * k);
      path.push([s * (x + off * smooth(0, 0.3, u)) + 0.004 * Math.sin(u * 7 + curl), y0 - drop + 0.018 * Math.sin(Math.min(1, u * 2.4) * Math.PI) * (1 - u), z0 + lean * u + 0.006 * Math.sin(u * 8 + curl)]);
    }
    lock(o, path, width * (0.7 + 0.6 * r()), [s * 0.9, 0.42, 0], MANE, 0.25 + 0.75 * r());
  }
  for (let i = 0; i < Math.round(mane / 7); i++) {
    const q = (r() - 0.5) * 0.05, L = 0.17 + 0.09 * r(), v = 0.082 + r() * 0.02;
    lock(o, [h(q * 0.6, -0.02, v), h(q, 0.05, v + 0.022), h(q * 1.3 + 0.004, 0.05 + L * 0.5, v + 0.018), h(q * 1.7, 0.05 + L, v - 0.002)], width * 0.85, [0, 0.76, 0.64], MANE, 0.3 + 0.7 * r());
  }
  for (let i = 0; i < tail; i++) {
    const a = r() * TAU, q = Math.sqrt(r()), y0 = p.tail[0][1] + 0.02 - r() * 0.16, end = lerp(0.24, 0.62, Math.pow(r(), 1.7)) + b * 0.06, path: V3[] = [], curl = r() * 6;
    for (let j = 0; j < 7; j++) {
      const u = j / 6, y = lerp(y0, end, u), k = clamp((1.3 - y) / 1), spread = lerp(0.036, 0.075, Math.sin(clamp(k * 1.25) * Math.PI)) * (0.5 + 0.55 * q);
      path.push([Math.sin(a) * spread + 0.006 * Math.sin(u * 6 + curl), y, -0.8 - 0.146 * Math.sin(Math.min(1, k * 2.4) * Math.PI * 0.5) - Math.cos(a) * spread * 0.85 + 0.02 * k]);
    }
    lock(o, path, width * (0.8 + 0.7 * r()), [Math.sin(a), 0.05, -Math.cos(a)], TAIL, 0.2 + 0.8 * r());
  }
}

function sculptHorse(lod: BeastLod, b: number): BeastMesh {
  const p = PLANS.horse, C = HORSE_CELLS[lod], groups = horseGroups(p, b, lod), o: Soup = { p: [], n: [], c: [], e: [], i: [], g: [] };
  const mesh = (gs: Group[], lo: V3, hi: V3, cell: number): void => { const parts: number[] = []; addForm(o, sculptForm(gs, lo, hi, cell, horsePaint(p, parts)), parts); };
  // Body, head and shanks are meshed at their own fineness and overlap by a hand.
  const face = (y: number, z: number): number => { const ry = y - p.head[1], rz = z - p.head[2]; return ry * p.dir[0] + rz * p.dir[1] + 0.35 * (ry * p.nrm[0] + rz * p.nrm[1] + 0.1); };
  mesh(clip(groups, (_x, y, z) => (z > 0.6 && y > 1.1 ? face(y, z) - 0.06 : -1)), [-0.36, 0.44, -1.09], [0.36, 1.84, 1.02], C.body);
  mesh(clip(groups, (_x, y, z) => -0.03 - face(y, z)), [-0.15, 1.16, 0.72], [0.15, 1.92, 1.5], C.head);
  for (const s of [1, -1]) {
    const box = (z0: number, z1: number, top: number): void => mesh(groups, [s > 0 ? 0.06 : -0.235, -0.02, z0], [s > 0 ? 0.235 : -0.06, top, z1], C.leg);
    box(0.25, 0.5, 0.52); box(-0.79, -0.5, 0.52);
  }
  if (lod !== 'far') {
    for (const s of [1, -1]) bead(o, headPoint(p)(s * 0.0815, 0.176, 0.03), [0.0185, 0.0195, 0.0205], 1, lod === 'near' ? 14 : 8);
    horseHair(o, p, b, rng(311 + Math.round(b * 10)), lod === 'near' ? 84 : 26, lod === 'near' ? 74 : 24, lod === 'near' ? 0.0105 : 0.019);
  }
  return finish(o, p);
}

// ------------------------------------------------------------------ dog

function dogGroups(p: BeastPlan, lod: BeastLod): Group[] {
  const h = headPoint(p), thick = lod === 'near' ? 0 : 0.006, [, E, K, F] = p.foreLeg, [, St, Ho, Fh, Th] = p.hindLeg, Tf = p.foreLeg[4];
  const at = (v: V3, s: number, dy = 0, dz = 0): V3 => [s * v[0], v[1] + dy, v[2] + dz];
  const hide: Prim[] = [
    // Ribs one can count in daylight, tucked belly, bony rump.
    ell([0, 0.405, 0.055], [0.084, 0.13, 0.145], 0.05), ell([0, 0.428, -0.06], [0.076, 0.1, 0.165], 0.05), ell([0, 0.456, -0.185], [0.058, 0.07, 0.12], 0.04), ell([0, 0.462, -0.262], [0.066, 0.076, 0.08], 0.04), ell([0, 0.52, 0.1], [0.036, 0.04, 0.09], 0.04),
    cone([0, 0.465, 0.165], [0, 0.56, 0.265], 0.078, 0.063, 0.04, 1.1), cone([0, 0.56, 0.265], [0, 0.638, 0.335], 0.063, 0.052, 0.03),
    ell(h(0, 0.02, -0.004), [0.05, 0.047, 0.058], 0.02), ell(h(0, 0.055, -0.004), [0.045, 0.036, 0.04], 0.02), cone(h(0, 0.08, -0.016), h(0, 0.19, -0.018), 0.031, 0.0205, 0.02), cone(h(0, 0.05, -0.045), h(0, 0.17, -0.044), 0.022, 0.0125, 0.014),
    ...both((s) => [
      ell(h(s * 0.03, 0.04, -0.03), [0.024, 0.03, 0.034], 0.02), ell(h(s * 0.026, 0.072, 0.014), [0.016, 0.01, 0.016], 0.01),
      cone([s * 0.042, 0.52, 0.12], [s * 0.066, 0.37, 0.165], 0.038, 0.034, 0.03), cone([s * 0.066, 0.37, 0.165], at(E, s), 0.034, 0.03, 0.02),
      cone(at(E, s, 0.01), at(K, s, 0.01), 0.0275, 0.0165 + thick, 0.02), ell(at(K, s), [0.0175 + thick, 0.02, 0.018 + thick], 0.01), cone(at(K, s), at(F, s), 0.0145 + thick, 0.0135 + thick, 0.01), cone(at(F, s), [s * Tf[0], 0.024, Tf[2] + 0.004], 0.0145 + thick, 0.018 + thick, 0.012),
      ell([s * Tf[0], 0.0165, Tf[2] + 0.012], [0.0235 + thick, 0.018, 0.032 + thick], 0.012),
      cone([s * 0.046, 0.455, -0.23], at(St, s, 0, -0.018), 0.062, 0.041, 0.03), cone(at(St, s, -0.01, -0.02), at(Ho, s, 0.016, 0.01), 0.036, 0.0175 + thick, 0.02), ell(at(Ho, s, 0.012, -0.016), [0.0125 + thick, 0.02, 0.014 + thick], 0.012), cone(at(Ho, s), at(Fh, s), 0.0155 + thick, 0.0135 + thick, 0.012),
      cone(at(Fh, s), [s * Th[0], 0.024, Th[2] - 0.002], 0.0145 + thick, 0.017 + thick, 0.012), ell([s * Th[0], 0.016, Th[2] + 0.01], [0.022 + thick, 0.0175, 0.03 + thick], 0.012),
    ]),
  ];
  // Wiry coat, longest on back, neck and breeches.
  const rough = (x: number, y: number, z: number, d: number): number => { const k = smooth(0.24, 0.46, y) * (z > 0.42 ? 0.35 : 1); return Math.max(d + k * (0.0075 * nz.at(z * 38 + x * 20, y * 30 + z * 14) + 0.0045 * nz.at(z * 80, y * 66 + x * 50) - 0.002), 0.002 - y); };
  const T = p.tail, tail = [cone([0, T[0][1] - 0.004, T[0][2] + 0.03], T[1], 0.02, 0.026, 0.02), cone(T[1], T[2], 0.026, 0.023, 0.02), cone(T[2], [0, 0.35, -0.6], 0.023, 0.007, 0.02)];
  const shag = (x: number, y: number, z: number, d: number): number => d + 0.009 * nz.at(z * 40, y * 28 + x * 30) + 0.004 * nz.at(z * 85, x * 80 + y * 30);
  // Half-pricked ears, the tips tumbling forward.
  const ears = both((s) => [cone([s * 0.036, 0.7, 0.352], [s * 0.052, 0.752, 0.352], 0.019, 0.02, 0.012, 1), cone([s * 0.052, 0.752, 0.352], [s * 0.06, 0.768, 0.378], 0.019, 0.014, 0.01), cone([s * 0.06, 0.768, 0.378], [s * 0.063, 0.742, 0.396], 0.014, 0.004, 0.008)]);
  return [part(hide, rough), part([], undefined, () => 1e3), part([ell([0, 0.54, 0.2], [0.05, 0.05, 0.08], 0.03)], shag), part(tail, shag), part(ears)];
}

function sculptDog(lod: BeastLod): BeastMesh {
  const p = PLANS.dog, groups = dogGroups(p, lod), o: Soup = { p: [], n: [], c: [], e: [], i: [], g: [] }, h = headPoint(p), near = lod === 'near';
  const nose = h(0, 0.205, -0.008), parts: number[] = [];
  const paint = ([x, y, z]: V3, n: V3, g: number): { c: V3; e: [number, number, number, number] } => {
    // Ruff and body share one skin; only tail and ears move by themselves.
    parts.push(g === MANE ? HIDE : g);
    const lit = 0.78 + 0.22 * clamp(n[1] * 0.5 + 0.5), shade = 0.5 + 0.5 * nz.at(z * 26 + x * 20, y * 30), inner = g === EAR && n[2] > 0.3 && y < 0.765 ? 0.6 : 0;
    const dark = Math.max(smooth(0.02, 0.013, Math.hypot(x, y - nose[1], z - nose[2])), inner);
    return { c: [lit, lit * dark, lit * shade], e: [0, g === TAIL ? 0.4 : 0, 0, inner] };
  };
  const mesh = (gs: Group[], lo: V3, hi: V3, cell: number): void => addForm(o, sculptForm(gs, lo, hi, cell, paint), []);
  if (near) {
    const front = (y: number, z: number): number => (z - 0.33) * 0.93 + (y - 0.62) * 0.36;
    mesh(clip(groups, (_x, y, z) => (z > 0.2 ? front(y, z) - 0.02 : -1)), [-0.15, -0.012, -0.65], [0.15, 0.82, 0.46], 0.0118);
    mesh(clip(groups, (_x, y, z) => -0.012 - front(y, z)), [-0.1, 0.5, 0.26], [0.1, 0.82, 0.63], 0.0072);
  } else mesh(groups, [-0.15, -0.012, -0.65], [0.15, 0.82, 0.63], lod === 'mid' ? 0.0168 : 0.0235);
  o.g.push(...parts);
  if (lod !== 'far') {
    for (const s of [1, -1]) bead(o, h(s * 0.0335, 0.077, -0.0005), [0.0075, 0.0085, 0.0085], 1, near ? 10 : 6);
    bead(o, nose, [0.0135, 0.0115, 0.0125], 0.92, near ? 10 : 6);
  }
  if (near) {
    // Loose tufts along the spine, the ruff, the breeches and the tail; a few whiskers.
    const r = rng(77);
    for (let i = 0; i < 90; i++) {
      const t = r(), a = (r() - 0.5) * 2.1, z = lerp(-0.27, 0.26, t), top = lerp(0.535, 0.565, smooth(0.0, 0.2, z)) + smooth(0.14, 0.26, z) * 0.06, R = 0.062, L = 0.028 + 0.03 * r();
      const x = Math.sin(a) * R, y = top - 0.052 + Math.cos(a) * 0.05;
      lock(o, [[x, y, z], [x * 1.12, y + 0.008, z - L * 0.6], [x * 1.2, y + 0.001, z - L * 1.3]], 0.0042, [Math.sin(a), Math.cos(a), 0], HIDE, r());
    }
    for (let i = 0; i < 46; i++) {
      const u = r(), a = r() * TAU, c: V3 = u < 0.5 ? [0, lerp(p.tail[0][1], p.tail[1][1], u * 2), lerp(p.tail[0][2], p.tail[1][2], u * 2)] : [0, lerp(p.tail[1][1], p.tail[2][1], u * 2 - 1), lerp(p.tail[1][2], p.tail[2][2], u * 2 - 1)];
      const dx = Math.sin(a), dy = Math.cos(a) - 0.45, L = 0.05 + 0.03 * r();
      lock(o, [c, [c[0] + dx * 0.022, c[1] + dy * 0.022, c[2] - L * 0.4], [c[0] + dx * 0.026, c[1] + dy * 0.03 - 0.008, c[2] - L]], 0.005, [dx, dy, 0], TAIL, r());
    }
  }
  return finish(o, p);
}

export function sculptBeast(s: BeastSpec): BeastMesh {
  return s.kind === 'dog' ? sculptDog(s.lod) : sculptHorse(s.lod, s.build ?? 0);
}
