import { Noise, clamp, lerp, rng, smooth } from '../../engine/noise';
import { ARM, B, BONES, joints, type V3 } from './bones';

/**
 * People are sculpted as signed-distance fields (muscle, fat, hair and cloth as
 * smoothly blended volumes) and meshed with surface nets. Runs in a worker, so no Three.js here.
 */
export interface HumanSpec {
  seed: number;
  sex: 'm' | 'f';
  /** 0 slight .. 1 powerful */
  muscle: number;
  /** 0 lean .. 1 heavy */
  weight: number;
  /** 0 young .. 1 old */
  age: number;
  /** 1 for adults, larger for children. */
  headScale: number;
  skin: number;
  /** `loose`: falls past the shoulders; `bob`: cut at the jaw; `short`: under a hat. `length` is metres below the shoulder line. */
  hair: { style: 'loose' | 'tied' | 'bob' | 'short'; length: number; color: number; bangs: boolean };
  moustache?: boolean;
  /** `breech`: a long cloth or hide drawn between the legs over a belt, its ends hanging before and behind. `hem`: how low they hang on a 1.75 m body (0.5 is the knee). */
  lower: { kind: 'breech' | 'trousers'; color: number; hem: number; hide?: boolean };
  /** `shirt` reaches over the hips. `hide`: buckskin rather than cotton. */
  top: { kind: 'none' | 'shirt'; color: number; hide?: boolean; /** Sleeve length, 0 elbow .. 1 wrist. */ sleeve?: number };
  /** Serape hung over the shoulders. `trim` colours its stripes. */
  mantle?: { color: number; trim: number; hem?: number };
  /** Cloth folded and tied round the brow. A guard's hat is a trimming, see `hat`. */
  headband?: number;
  hat?: number;
  /** `moccasin`: to the knee, folded over, the toe turned up in a small disc. `huarache`: hide sole and thongs. */
  feet: { kind: 'moccasin' | 'huarache'; color: number };
  belt: number;
  gripL: number;
  gripR: number;
}
export type Lod = 'near' | 'mid' | 'far' | 'self';

export interface HumanMesh {
  position: Float32Array; normal: Float32Array; color: Float32Array;
  /** Undeformed canonical position (face, straps and woven patterns are drawn from it) and baked occlusion. */
  bind: Float32Array;
  /** skin, hair, garment, outer cloth and headgear weights; plain leather and wood are what remains. */
  region: Uint8Array;
  /** Same for a whole body: packed trim colour, seed 0..1, hem height, pattern + flags. */
  person: Float32Array;
  skinIndex: Uint16Array; skinWeight: Float32Array;
  index: Uint32Array;
}

type Region = 0 | 1 | 2 | 3 | 4; // skin hair garment outer plain
export interface Prim { t: 0 | 1; a: V3; b: V3; r1: number; r2: number; k: number; bone: number; sx: number }
export interface Group { region: Region; prims: Prim[]; color: V3; cut?: (x: number, y: number, z: number, d: number) => number; solid?: (x: number, y: number, z: number) => number; skin?: (x: number, y: number, z: number, w: Float32Array) => void }

const nz = new Noise(77);
const srgb = (h: number): V3 => [(h >> 16) & 255, (h >> 8) & 255, h & 255].map((c) => Math.pow(c / 255, 2.2)) as V3;

function prim(p: Prim, x0: number, y: number, z: number): number {
  const x = x0 * p.sx;
  if (p.t === 1) {
    const e = p.b;
    const dx = (x - p.a[0]) / e[0], dy = (y - p.a[1]) / e[1], dz = (z - p.a[2]) / e[2];
    const gx = dx / e[0], gy = dy / e[1], gz = dz / e[2];
    const k0 = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const k1 = Math.sqrt(gx * gx + gy * gy + gz * gz);
    return k1 < 1e-6 ? -Math.min(e[0], e[1], e[2]) : (k0 * (k0 - 1)) / k1;
  }
  const bx = (p.b[0] - p.a[0]) * p.sx, by = p.b[1] - p.a[1], bz = p.b[2] - p.a[2];
  const px = x - p.a[0] * p.sx, py = y - p.a[1], pz = z - p.a[2];
  const h = clamp((px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz + 1e-9));
  const dx = px - bx * h, dy = py - by * h, dz = pz - bz * h;
  return Math.sqrt(dx * dx + dy * dy + dz * dz) - (p.r1 + (p.r2 - p.r1) * h);
}

const smin = (a: number, b: number, k: number): number => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};

function groupDist(g: Group, prims: Prim[], x: number, y: number, z: number): number {
  let d = g.solid ? g.solid(x, y, z) : 1e3;
  for (let i = 0; i < prims.length; i++) { const p = prims[i]; d = smin(d, prim(p, x, y, z), p.k); }
  return g.cut ? g.cut(x, y, z, d) : d;
}

/** The volumes that can matter within `reach` of a point; everything else is skipped there. */
interface Local { groups: Group[]; prims: Prim[][] }
function localise(from: Local, x: number, y: number, z: number, reach: number): Local {
  const out: Local = { groups: [], prims: [] };
  const { groups, prims } = from;
  const ds = groups.map((g, i) => {
    const each = prims[i].map((p) => prim(p, x, y, z));
    let d = g.solid ? g.solid(x, y, z) : 1e3;
    for (const v of each) d = Math.min(d, v);
    return { each, d };
  });
  const near = Math.min(...ds.map((q) => q.d));
  groups.forEach((g, i) => {
    // Cuts only ever remove material, so an uncut distance is a safe lower bound for others.
    if (ds[i].d > Math.max(near, 0) + reach * 2 + 0.04) return;
    out.groups.push(g);
    out.prims.push(prims[i].filter((_, j) => ds[i].each[j] < Math.max(ds[i].d, 0) + reach * 2 + 0.05));
  });
  return out;
}
const localDist = (l: Local, x: number, y: number, z: number): number => {
  let d = 1e3;
  for (let i = 0; i < l.groups.length; i++) { const v = groupDist(l.groups[i], l.prims[i], x, y, z); if (v < d) d = v; }
  return d;
};

function sculptGroups(s: HumanSpec, sw: number, hw: number, fine: boolean): Group[] {
  const r = rng(s.seed);
  const J = joints(sw, hw);
  const male = s.sex === 'm';
  const mu = s.muscle, fat = s.weight;
  const skin: Prim[] = [];
  const cone = (list: Prim[], a: V3, b: V3, r1: number, r2: number, k: number, bone: number, sx = 1): void => { list.push({ t: 0, a, b, r1, r2, k, bone, sx }); };
  const ell = (list: Prim[], a: V3, rr: V3, k: number, bone: number): void => { list.push({ t: 1, a, b: rr, r1: 0, r2: 0, k, bone, sx: 1 }); };
  const both = (fn: (k: 1 | -1, L: boolean) => void): void => { fn(1, true); fn(-1, false); };

  // Torso.
  const torso: Prim[] = [];
  const g = 1 + fat * 0.22;
  ell(torso, [0, 0.965, -0.005], [(male ? 0.148 : 0.165) * g, 0.1, 0.102 * g], 0.05, B.hips);
  ell(torso, [0, 1.09, 0.004 + fat * 0.018], [(male ? 0.13 : 0.122) * g, 0.13, 0.086 * g + fat * 0.02], 0.07, B.spine);
  ell(torso, [0, 1.28, -0.008], [(male ? 0.146 : 0.13) + mu * 0.012 + fat * 0.012, 0.17, 0.1 + mu * 0.006 + fat * 0.01], 0.07, B.chest);
  both((k) => {
    if (male) ell(torso, [k * 0.068, 1.327, 0.068], [0.078, 0.054, 0.034 + mu * 0.008], 0.03, B.chest);
    cone(torso, [k * 0.028, 1.485, -0.024], [k * (sw - 0.025), 1.438, -0.018], 0.04 + mu * 0.006, 0.04 + mu * 0.006, 0.05, B.chest);
    cone(torso, [k * (sw - 0.06), 1.35, -0.035], [k * 0.075, 1.13, -0.03], 0.05 + mu * 0.014, 0.05, 0.05, B.chest);
    ell(torso, [k * 0.066, 0.925, -0.05], [0.082 * g, 0.088, 0.078], 0.05, B.hips);
  });
  skin.push(...torso);

  // Arms.
  const wr = 0.0245 + mu * 0.003;
  both((k, L) => {
    const o = L ? 5 : 8;
    const [S, E, W] = [J[o], J[o + 1], J[o + 2]];
    ell(skin, [S[0] - k * 0.002, S[1] - 0.012, S[2]], [0.056 + mu * 0.008, 0.062, 0.056 + mu * 0.006], 0.04, B.upperArmL + o - 5);
    cone(skin, S, E, 0.044 + mu * 0.006 + fat * 0.006, 0.035 + mu * 0.003, 0.03, o);
    const m = (t: number, dz: number): V3 => [lerp(S[0], E[0], t), lerp(S[1], E[1], t), S[2] + dz];
    ell(skin, m(0.55, 0.012), [0.036 + mu * 0.01, 0.085, 0.038 + mu * 0.012], 0.03, o);
    const f = (t: number, dz: number): V3 => [lerp(E[0], W[0], t), lerp(E[1], W[1], t), S[2] + dz];
    cone(skin, E, f(0.3, 0.002), 0.036 + mu * 0.002, 0.038 + mu * 0.005, 0.03, o + 1);
    cone(skin, f(0.3, 0.002), W, 0.038 + mu * 0.005, wr, 0.03, o + 1);
    // Hand: a runs down the forearm, z is the thumb side, q points to the palm.
    const [sn, cs] = [Math.sin(ARM.tilt), Math.cos(ARM.tilt)];
    const h = (a: number, t: number, q: number): V3 => [W[0] + k * sn * a - k * cs * q, W[1] - cs * a - sn * q, W[2] + t];
    const grip = L ? s.gripL : s.gripR;
    cone(skin, h(0, 0, 0), h(0.035, 0.002, 0.002), wr * 0.95, 0.024, 0.02, o + 2);
    cone(skin, h(0.04, 0.018, 0.002), h(0.082, 0.021, 0.004), 0.017, 0.0135, 0.016, o + 2);
    cone(skin, h(0.04, -0.012, 0.002), h(0.08, -0.019, 0.004), 0.017, 0.013, 0.016, o + 2);
    for (let i = 0; i < 4; i++) {
      const t = 0.03 - i * 0.0185;
      const len = [0.068, 0.075, 0.07, 0.056][i];
      const c1 = 0.25 + grip * 1.25, c2 = c1 + 0.35 + grip * 1.3;
      const base: [number, number, number] = [0.086 - Math.abs(i - 1.2) * 0.004, t, 0.004];
      const mid: [number, number, number] = [base[0] + Math.cos(c1) * len * 0.5, t, base[2] + Math.sin(c1) * len * 0.5];
      const tip: [number, number, number] = [mid[0] + Math.cos(c2) * len * 0.5, t * 0.95, mid[2] + Math.sin(c2) * len * 0.5];
      cone(skin, h(...base), h(...mid), 0.0092, 0.0084, 0.006, o + 2);
      cone(skin, h(...mid), h(...tip), 0.0084, 0.0066, 0.004, o + 2);
    }
    cone(skin, h(0.022, 0.024, 0.006), h(0.058, 0.043 - grip * 0.012, 0.016 + grip * 0.012), 0.0145, 0.0105, 0.014, o + 2);
    cone(skin, h(0.058, 0.043 - grip * 0.012, 0.016 + grip * 0.012), h(0.09, 0.047 - grip * 0.034, 0.022 + grip * 0.024), 0.0102, 0.0076, 0.005, o + 2);
  });

  // Legs.
  both((k, L) => {
    const o = L ? 11 : 14;
    const [H, K, A] = [J[o], J[o + 1], J[o + 2]];
    cone(skin, [H[0], H[1] - 0.01, 0], [K[0], K[1] + 0.03, 0.004], 0.078 * g + mu * 0.004, 0.05 + fat * 0.006, 0.04, o);
    ell(skin, [H[0] + k * 0.008, 0.7, 0.026], [0.056 + mu * 0.008, 0.15, 0.052 + mu * 0.008], 0.04, o);
    ell(skin, [K[0], K[1], 0.016], [0.044, 0.05, 0.042], 0.03, o + 1);
    cone(skin, [K[0], K[1], 0], [A[0], A[1] + 0.02, -0.004], 0.047, 0.031, 0.03, o + 1);
    ell(skin, [K[0] + k * 0.003, 0.365, -0.026], [0.044 + mu * 0.005, 0.1, 0.042 + mu * 0.007], 0.03, o + 1);
    cone(skin, [A[0], 0.05, -0.034], [A[0], 0.075, 0.01], 0.034, 0.033, 0.03, o + 2);
    cone(skin, [A[0], 0.058, 0.012], [A[0] + k * 0.008, 0.028, 0.1], 0.035, 0.028, 0.03, o + 2);
    cone(skin, [A[0] - k * 0.004, 0.022, 0.1], [A[0] + k * 0.034, 0.02, 0.085], 0.024, 0.02, 0.02, o + 2);
    for (let i = 0; i < 5; i++) {
      const u = i / 4;
      const x = A[0] + k * lerp(-0.024, 0.046, u);
      cone(skin, [x, 0.02, 0.1 - u * 0.014], [x + k * 0.002, 0.013, lerp(0.166, 0.122, u * u * 0.6 + u * 0.4)], 0.0125, lerp(0.0125, 0.0085, u), 0.007, o + 2);
    }
  });

  // Head and face.
  const jaw = (male ? 0.004 : -0.002) + (r() - 0.5) * 0.005 + fat * 0.004;
  const nose = (r() - 0.5) * 0.004;
  const cheek = (r() - 0.5) * 0.004 + fat * 0.004;
  const H = B.head;
  cone(skin, [0, 1.45, -0.022], [0, 1.585, -0.014], (male ? 0.052 : 0.045) + mu * 0.005 + fat * 0.006, (male ? 0.05 : 0.044) + fat * 0.005, 0.03, B.neck);
  ell(skin, [0, 1.672, -0.014], [0.071, 0.08, 0.09], 0.02, H);
  ell(skin, [0, 1.61, 0.022], [0.057 + jaw * 0.5, 0.074, 0.062], 0.03, H);
  both((k) => {
    cone(skin, [k * (0.049 + jaw), 1.6, 0], [k * (0.041 + jaw), 1.566, 0.028], 0.02, 0.018, 0.024, H);
    cone(skin, [k * (0.041 + jaw), 1.566, 0.028], [k * 0.013, 1.547, 0.067], 0.018, 0.0155, 0.022, H);
    ell(skin, [k * (0.043 + cheek), 1.617, 0.052], [0.021, 0.015, 0.02], 0.02, H);
    cone(skin, [k * 0.012, 1.6555, 0.077], [k * 0.046, 1.656, 0.056], male ? 0.0105 : 0.0088, 0.0095, 0.014, H);
    ell(skin, [k * 0.031, 1.637, 0.0655], [0.0145, 0.0135, 0.0135], 0.006, H);
    ell(skin, [k * 0.0115, 1.6065, 0.0885 + nose], [0.0082, 0.0072, 0.0105], 0.006, H);
    ell(skin, [k * 0.0735, 1.628, -0.008], [0.0075, 0.027, 0.0165], 0.006, H);
    ell(skin, [k * 0.077, 1.638, -0.012], [0.0055, 0.015, 0.0145], 0.006, H);
  });
  cone(skin, [0, 1.652, 0.0785], [0, 1.6125, 0.097 + nose], 0.0078, 0.0098, 0.012, H);
  ell(skin, [0, 1.5815, 0.0795], [0.0235, 0.0065, 0.0105], 0.008, H);
  ell(skin, [0, 1.5695, 0.0775], [0.0205, 0.0068, 0.0105], 0.007, H);
  ell(skin, [0, 1.547, 0.0725], [0.0165, 0.0125, 0.0125], 0.016, H);

  const groups: Group[] = [{
    region: 0, prims: skin, color: srgb(s.skin),
    cut: (x, y, z, d) => {
      let q = d;
      if (y > 1.6 && y < 1.68 && z > 0.04) {
        // Eye sockets, leaving the lids standing in them.
        const e = Math.hypot(Math.abs(x) - 0.0285, (y - 1.638) * 1.25, z - 0.0995) - 0.021;
        q = Math.max(q, -e) * 1;
        const ball = Math.hypot(Math.abs(x) - 0.031, y - 1.6375, z - 0.0665) - 0.0142;
        q = smin(q, ball, 0.004);
      }
      // Feet stand on their soles.
      return y < 0.04 ? Math.max(q, 0.013 - y) : q;
    },
  }];

  // Hair.
  const hair: Prim[] = [];
  const hl = s.hair.length;
  if (s.hair.style === 'loose') {
    cone(hair, [0, 1.67, -0.07], [0, 1.5, -0.082], 0.052, 0.046, 0.03, H, 0.62);
    cone(hair, [0, 1.5, -0.082], [0, 1.4, -0.128], 0.046, 0.04, 0.04, B.chest, 0.55);
    cone(hair, [0, 1.4, -0.128], [0, 1.4 - hl, -0.138], 0.04, 0.02, 0.04, B.chest, 0.42);
    both((k) => cone(hair, [k * 0.07, 1.66, -0.02], [k * 0.078, 1.5, -0.045], 0.021, 0.024, 0.03, H));
    both((k) => cone(hair, [k * 0.078, 1.5, -0.045], [k * 0.082, 1.4 - hl * 0.35, -0.115], 0.024, 0.014, 0.03, B.chest));
  } else if (s.hair.style === 'tied') {
    cone(hair, [0, 1.63, -0.1], [0, 1.5, -0.108], 0.026, 0.021, 0.02, H);
    cone(hair, [0, 1.5, -0.108], [0, 1.44 - hl, -0.142], 0.023, 0.012, 0.02, B.chest, 0.8);
  } else if (s.hair.style === 'bob') {
    // Cut square at the jaw, thick over the ears and nape.
    cone(hair, [0, 1.68, -0.062], [0, 1.545 - hl * 0.4, -0.072], 0.058, 0.05, 0.03, H, 0.7);
    both((k) => cone(hair, [k * 0.066, 1.66, -0.024], [k * 0.07, 1.555 - hl * 0.4, -0.03], 0.026, 0.026, 0.03, H));
  } else {
    cone(hair, [0, 1.66, -0.075], [0, 1.57, -0.072], 0.05, 0.036, 0.03, H, 0.75);
  }
  const line = s.hair.bangs ? 1.662 : 1.708 + s.age * 0.004;
  ell(hair, [0, 1.6755, -0.0165], [0.0785, 0.0865, 0.0975], 0.012, H);
  if (s.hair.bangs) ell(hair, [0, 1.69, 0.012], [0.074, 0.062, 0.079], 0.01, H);
  groups.push({
    region: 1, prims: hair, color: srgb(s.hair.color),
    cut: (x, y, z, d) => {
      const lock = 0.0035 * nz.at(x * 90 + 7, y * 8 + z * 30) + 0.003 * nz.at((x + z) * 60, y * 5 + 3);
      if (s.hair.style === 'bob') { const cut = 1.527 - hl * 0.4 + 0.006 * nz.at(x * 70 + z * 50, 9) - y; if (y < 1.6) return Math.max(d + lock, cut, y < 1.55 ? z - 0.012 : -1); }
      if (y < 1.55) return d + lock;
      // Open the face: everything in front of the ears and below the hairline.
      const w = 0.058 - Math.max(0, y - 1.66) * 0.25;
      const face = Math.max(Math.abs(x) - w - 0.004 * nz.at(y * 60, 2), 0.012 + (y > 1.66 ? 0 : 0) - z, y - line - 0.16 * Math.abs(x) * (s.hair.bangs ? 0.1 : -1) + x * x * 5 * (s.hair.bangs ? 0 : 1) + 0.004 * nz.at(x * 120, 5));
      const ear = Math.max(Math.hypot(y - 1.628, z + 0.004) - 0.025, 0.066 - Math.abs(x));
      return Math.max(d + lock, -face, s.hair.style === 'tied' || s.hair.style === 'short' ? -ear : -1);
    },
  });

  if (s.moustache) {
    const m: Prim[] = [];
    both((k) => cone(m, [k * 0.003, 1.5925, 0.0935], [k * 0.026, 1.582, 0.081], 0.0058, 0.0036, 0.004, H));
    groups.push({ region: 1, prims: m, color: srgb(s.hair.color) });
  }
  dress(s, groups, torso, skin, J, waistOf(male, g), fine);
  return groups;
}

const waistOf = (male: boolean, g: number): [number, number] => [(male ? 0.146 : 0.142) * g + 0.012, 0.108 * g + 0.01];

/** Clothes and footgear. Weave, creases and stripes are drawn later in the material from bind space. */
function dress(s: HumanSpec, groups: Group[], torso: Prim[], skin: Prim[], J: V3[], waist: [number, number], fine: boolean): void {
  const cone = (list: Prim[], a: V3, b: V3, r1: number, r2: number, k: number, bone: number): void => { list.push({ t: 0, a, b, r1, r2, k, bone, sx: 1 }); };
  const ell = (list: Prim[], a: V3, rr: V3, k: number, bone: number): void => { list.push({ t: 1, a, b: rr, r1: 0, r2: 0, k, bone, sx: 1 }); };
  const both = (fn: (k: 1 | -1, arm: number, leg: number) => void): void => { fn(1, 5, 11); fn(-1, 8, 14); };
  const sw = J[5][0], hw = J[11][0], ph = s.seed * 1.7;
  const swell = (list: Prim[], v: number): Prim[] => list.map((p) => (p.t === 1 ? { ...p, b: p.b.map((q) => q + v) as V3 } : { ...p, r1: p.r1 + v * 0.8, r2: p.r2 + v }));
  const crease = (x: number, y: number, z: number, n: number, amp: number): number => amp * (Math.sin(Math.atan2(z, x) * n + ph + 1.7 * Math.sin(y * 11)) + 0.5 * nz.at(x * 24 + ph, y * 17 + z * 20));

  // Belt: a broad strip of rawhide with a knife sheath at the right hip and a small pouch at the left.
  const belt = swell(torso, 0.017);
  groups.push({ region: 4, prims: belt, color: srgb(s.belt), cut: (_x, y, _z, d) => Math.max(d, Math.abs(y - 1.005) - 0.02) });
  if (s.lower.kind === 'breech') {
    const bag: Prim[] = [];
    ell(bag, [waist[0] + 0.022, 0.93, 0.025], [0.024, 0.056, 0.046], 0.01, B.hips);
    cone(bag, [-waist[0] - 0.012, 1.0, 0.02], [-waist[0] - 0.03, 0.84, 0.045], 0.02, 0.012, 0.01, B.hips);
    groups.push({ region: 4, prims: bag, color: srgb(0x6a4a30) });
  }

  if (s.lower.kind === 'breech') {
    // Round the loins it follows the body; before and behind it hangs free over the belt.
    const loin = swell([...torso, ...skin.filter((p) => p.bone === B.thighL || p.bone === B.thighR)], 0.007);
    const region: Region = s.lower.hide ? 4 : 2, color = srgb(s.lower.color);
    groups.push({ region, prims: loin, color, cut: (x, y, z, d) => Math.max(d, y - 1.0, 0.83 - y, Math.abs(x) - 0.07 - Math.max(0, y - 0.83) * 0.15) });
  } else {
    // Loose cotton trousers, bagged at the seat, ending above the ankle.
    const q = swell(torso, 0.02);
    both((k, _arm, leg) => {
      const [H, K, A] = [J[leg], J[leg + 1], J[leg + 2]];
      cone(q, [H[0], H[1] - 0.02, -0.006], [K[0] + k * 0.006, K[1], 0.004], 0.101, 0.079, 0.05, leg);
      cone(q, [K[0] + k * 0.006, K[1], 0.004], [A[0] + k * 0.006, A[1] + 0.075, -0.008], 0.077, 0.066, 0.05, leg + 1);
    });
    groups.push({ region: 2, prims: q, color: srgb(s.lower.color), cut: (x, y, z, d) => Math.max(d + crease(Math.abs(x) - hw, y, z, 7, 0.0032 + 0.003 * smooth(0.5, 0.2, y)), y - 1.015, 0.135 + 0.006 * Math.sin(Math.atan2(z, Math.abs(x) - hw) * 5 + ph) - y) });
  }

  if (s.top.kind === 'shirt') {
    const hide = !!s.top.hide, under = s.mantle ? 0.009 : hide ? 0.017 : 0.021, q = swell(torso, under), end = lerp(0.12, 0.93, s.top.sleeve ?? 0.85);
    ell(q, [0, 1.02, 0], [waist[0] + under * 1.6, 0.17, waist[1] + under * 1.6], 0.08, B.hips);
    both((k, arm) => {
      const [S, E, W] = [J[arm], J[arm + 1], J[arm + 2]];
      cone(q, [k * 0.05, 1.462, -0.02], [k * (sw + 0.004), 1.432, -0.014], 0.046, 0.058, 0.05, B.chest);
      cone(q, S, E, 0.069, 0.056, 0.05, arm);
      cone(q, E, [lerp(E[0], W[0], end), lerp(E[1], W[1], end), W[2]], 0.056, hide ? 0.041 : 0.049, 0.03, arm + 1);
    });
    const low = s.lower.kind === 'breech' ? 0.86 : 0.84;
    groups.push({
      region: hide ? 4 : 2, prims: q, color: srgb(s.top.color),
      cut: (x, y, z, d) => {
        const ax = Math.abs(x), arm = ax > sw + 0.03;
        const wide = s.mantle ? 1.35 : 1, neck = Math.min((Math.hypot(x / (0.079 * wide), (z + 0.02) / (0.071 * wide)) - 1) * 0.071, z > 0 ? (ax - (y - 1.375) * 0.42) * 0.87 : 1);
        // Gathered by the belt, open at the neck, a ragged tail over the hips.
        const pinch = arm ? 0 : 0.016 * Math.exp(-(((y - 1.005) / 0.03) ** 2));
        const e = d + pinch + crease(x, y, z, arm ? 3 : 9, hide ? 0.0022 : 0.0036);
        const past = (ax - J[7][0]) * Math.sin(ARM.tilt) - (y - J[7][1]) * Math.cos(ARM.tilt);
        return Math.max(e, arm ? past + (1 - end) * ARM.low - 0.005 * Math.sin(z * 90 + ph) : low + (hide ? 0.012 : 0.006) * Math.sin(Math.atan2(z, x) * (hide ? 23 : 6) + ph) - y, y > 1.34 ? -neck : -1);
      },
    });
  }

  // Serape: the body's own volumes, grown and trimmed.
  if (s.mantle) {
    const q = swell(torso, 0.05), low = s.mantle.hem ?? 0.72;
    ell(q, [0, 1.3, 0.045], [0.15, 0.14, 0.105], 0.06, B.chest);
    both((k, arm) => {
      const [S, E] = [J[arm], J[arm + 1]];
      cone(q, [k * 0.04, 1.462, -0.02], S, 0.068, 0.076, 0.05, B.chest);
      cone(q, S, [lerp(S[0], E[0], 0.92) - k * 0.012, lerp(S[1], E[1], 0.92), S[2]], 0.08, 0.108, 0.13, arm);
      for (const z of [0.07, -0.08]) cone(q, [k * 0.1, 1.38, z * 0.7], [k * 0.14, low + 0.04, z * 1.35], 0.082, 0.07, 0.07, B.chest);
    });
    for (const z of [0.07, -0.08]) cone(q, [0, 1.36, z * 0.8], [0, low + 0.03, z * 1.5], 0.08, 0.07, 0.07, B.chest);
    groups.push({
      region: 3, prims: q, color: srgb(s.mantle.color),
      cut: (x, y, z, d) => {
        const ax = Math.abs(x), t = clamp((1.4 - y) / 0.5);
        const fold = (0.003 + 0.01 * t) * Math.sin(x * 46 + ph + 1.4 * Math.sin(y * 7));
        // Lower at the middle, before and behind; a slit for the head.
        const edge = low + smooth(0.08, 0.34, ax) * 0.2 + 0.005 * Math.sin(x * 40 + ph);
        return Math.max(d + fold, edge - y, y > 1.38 ? (1 - Math.hypot(x / 0.086, (z + 0.022) / 0.07)) * 0.068 : -1);
      },
      skin: (x, y, z, w) => {
        const f = smooth(1.05, 0.72, y) * 0.6, ax = Math.abs(x);
        const arm = smooth(sw - 0.05, sw + 0.05, ax) * smooth(1.05, 1.3, y) * 0.8, side = smooth(-hw * 1.2, hw * 1.2, x);
        w[B.chest] = (1 - f) * (1 - arm); w[x > 0 ? B.upperArmL : B.upperArmR] = (1 - f) * arm;
        w[z > 0 ? B.clothFL : B.clothBL] = f * side; w[z > 0 ? B.clothFR : B.clothBR] = f * (1 - side);
      },
    });
  }

  if (s.headband !== undefined) band(s, groups);
  if (s.feet.kind === 'moccasin') {
    for (let i = skin.length - 1; i >= 0; i--) if (skin[i].bone === B.footL || skin[i].bone === B.footR) skin.splice(i, 1);
    moccasins(s, groups, J);
  } else soles(groups, hw);
}

/** A strip of cloth folded flat, round the brow and over the hair, knotted at the back with two short ends. */
// PENDING KEEPER REVIEW: how the headband is folded and tied.
function band(s: HumanSpec, groups: Group[]): void {
  const H = B.head, bulk = s.hair.style === 'loose' ? 0.005 : 0.002;
  const skull = (x: number, y: number, z: number, g: number): number => prim({ t: 1, a: [0, 1.6755, -0.0165], b: [0.0785 + g, 0.0865 + g, 0.0975 + g], r1: 0, r2: 0, k: 0, bone: H, sx: 1 }, x, y, z);
  const knot: Prim[] = [
    { t: 1, a: [0.012, 1.688, -0.124], b: [0.017, 0.013, 0.012], r1: 0, r2: 0, k: 0.01, bone: H, sx: 1 },
    { t: 0, a: [0.014, 1.684, -0.126], b: [0.03, 1.625, -0.137], r1: 0.009, r2: 0.007, k: 0.01, bone: H, sx: 1 },
    { t: 0, a: [0.008, 1.684, -0.126], b: [-0.008, 1.64, -0.14], r1: 0.008, r2: 0.006, k: 0.01, bone: H, sx: 1 },
  ];
  groups.push({ region: 2, prims: knot, color: srgb(s.headband!), skin: (_x, _y, _z, w) => { w[H] = 1; }, solid: (x, y, z) => {
    const c = y - 1.694 - z * 0.12, fold = 0.0018 * Math.cos(c * 260 + 2 * Math.sin(Math.atan2(z, x) * 3 + s.seed));
    return Math.max(skull(x, y, z, 0.0085 + bulk + fold), Math.abs(c) - 0.0215 - 0.002 * Math.sin(x * 40 + s.seed), -skull(x, y, z, -0.012));
  } });
}

/** High moccasins of buckskin: soft leg folded over below the knee, hard rawhide sole, and at the toe a small upturned disc. */
// PENDING KEEPER REVIEW: cut, fold and toe tab of the moccasins.
function moccasins(s: HumanSpec, groups: Group[], J: V3[]): void {
  const leg: Prim[] = [], sole: Prim[] = [];
  const cone = (list: Prim[], a: V3, b: V3, r1: number, r2: number, k: number, bone: number): void => { list.push({ t: 0, a, b, r1, r2, k, bone, sx: 1 }); };
  for (const [k, o] of [[1, 11], [-1, 14]] as const) {
    const K = J[o + 1], A = J[o + 2];
    cone(leg, [K[0], 0.455, -0.008], [K[0] + k * 0.002, 0.33, -0.012], 0.062, 0.06, 0.02, o + 1);
    cone(leg, [K[0] + k * 0.002, 0.33, -0.012], [A[0], 0.12, -0.006], 0.058, 0.043, 0.03, o + 1);
    // The leg is longer than the shin: folded down once, it makes a thick double cuff that serves as a pocket.
    cone(leg, [K[0], 0.452, -0.008], [K[0], 0.372, -0.01], 0.071, 0.0745, 0.006, o + 1);
    cone(leg, [A[0], 0.062, -0.034], [A[0], 0.085, 0.012], 0.041, 0.041, 0.03, o + 2);
    cone(leg, [A[0], 0.066, 0.012], [A[0] + k * 0.009, 0.034, 0.112], 0.042, 0.033, 0.03, o + 2);
    leg.push({ t: 1, a: [A[0] + k * 0.012, 0.028, 0.118], b: [0.046, 0.024, 0.048], r1: 0, r2: 0, k: 0.02, bone: o + 2, sx: 1 });
    // The disc.
    leg.push({ t: 1, a: [A[0] + k * 0.011, 0.047, 0.1735], b: [0.018, 0.021, 0.0065], r1: 0, r2: 0, k: 0.012, bone: o + 2, sx: 1 });
  }
  const phase = s.seed * 2.3;
  groups.push({
    region: 4, prims: leg, color: srgb(s.feet.color),
    cut: (x, y, z, d) => {
      const lx = Math.abs(x) - J[11][0], a = Math.atan2(z, lx);
      // Soft hide sags in rings above the ankle.
      const sag = y > 0.1 && y < 0.36 ? 0.0032 * Math.sin(y * 120 + 1.6 * Math.sin(a * 2 + phase)) * smooth(0.36, 0.2, y) : 0;
      return Math.max(d + sag, y - 0.462 - 0.006 * Math.sin(a * 5 + phase), 0.012 - y);
    },
  });
  soles(groups, J[11][0], 0x4d3622, 0.006, sole);
}

/** A hide sole under every foot. A huarache's thongs are drawn in the material. */
function soles(groups: Group[], hw: number, color = 0x5b4029, grow = 0, prims: Prim[] = []): void {
  groups.push({
    region: 4, prims, color: srgb(color), skin: (x, _y, _z, w) => { w[x > 0 ? B.footL : B.footR] = 1; },
    solid: (x, y, z) => {
      const k = x > 0 ? 1 : -1, lx = x * k - hw;
      const t = clamp((z + 0.055) / 0.21);
      const mid = lerp(0, 0.012, t), half = lerp(0.034, 0.05, smooth(0.2, 0.85, t)) + grow;
      const heel = -0.058 - grow - z, toe = Math.hypot(Math.max(0, z - 0.115) * 0.85, Math.max(0, Math.abs(lx - mid) - 0.004)) - 0.048 - grow;
      return Math.max(Math.abs(lx - mid) - half + Math.max(0, -z - 0.02) * 0.35, heel, z > 0.115 ? toe : -1, Math.abs(y - 0.007) - 0.0075);
    },
  });
}

export const bodyWidths = (s: HumanSpec): [number, number] => [s.sex === 'm' ? 0.172 + s.muscle * 0.02 : 0.15 + s.muscle * 0.01, s.sex === 'm' ? 0.088 : 0.095];

interface Soup { pos: number[]; idx: number[]; local: Local[] }

/** Naive surface nets with coarse block rejection. */
function net(groups: Group[], lo: V3, hi: V3, cell: number, keep: (x: number, y: number, z: number) => boolean, out: Soup): void {
  const n = [0, 1, 2].map((i) => Math.ceil((hi[i] - lo[i]) / cell) + 1);
  const [nx, ny, nz2] = n;
  const val = new Float32Array(nx * ny * nz2).fill(1);
  const at = (i: number, j: number, k: number): number => i + nx * (j + ny * k);
  const [bx, by] = [Math.ceil(nx / 2), Math.ceil(ny / 2)];
  const locals: Local[] = [];
  const block = (i: number, j: number, k: number): number => (i >> 1) + bx * ((j >> 1) + by * (k >> 1));
  // Coarse blocks shortlist volumes, fine blocks shortlist again, and only fine
  // blocks that may hold the surface are sampled cell by cell.
  const all: Local = { groups, prims: groups.map((g) => g.prims) };
  const BIG = 8;
  const half = (cells: number): number => (cells * cell * Math.sqrt(3)) / 2;
  const scan = (i0: number, j0: number, k0: number, size: number, from: Local): void => {
    const mx = lo[0] + (i0 + size / 2) * cell, my = lo[1] + (j0 + size / 2) * cell, mz = lo[2] + (k0 + size / 2) * cell;
    const l = localise(from, mx, my, mz, half(size));
    const c = localDist(l, mx, my, mz);
    const skip = Math.abs(c) > half(size) * 1.4 + 0.008;
    if (!skip && size > 2) {
      for (let k = k0; k < Math.min(nz2, k0 + size); k += 2) for (let j = j0; j < Math.min(ny, j0 + size); j += 2) for (let i = i0; i < Math.min(nx, i0 + size); i += 2) scan(i, j, k, 2, l);
      return;
    }
    if (size === 2) locals[block(i0, j0, k0)] = l;
    for (let k = k0; k < Math.min(nz2, k0 + size); k++) for (let j = j0; j < Math.min(ny, j0 + size); j++) for (let i = i0; i < Math.min(nx, i0 + size); i++) {
      val[at(i, j, k)] = skip ? c : localDist(l, lo[0] + i * cell, lo[1] + j * cell, lo[2] + k * cell);
    }
  };
  for (let k = 0; k < nz2; k += BIG) for (let j = 0; j < ny; j += BIG) for (let i = 0; i < nx; i += BIG) scan(i, j, k, BIG, all);
  const vid = new Int32Array(val.length).fill(-1);
  const base = out.pos.length / 3;
  let count = 0;
  for (let k = 0; k < nz2 - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let mask = 0;
    const c: number[] = [];
    for (let q = 0; q < 8; q++) { const v = val[at(i + (q & 1), j + ((q >> 1) & 1), k + (q >> 2))]; c.push(v); if (v < 0) mask |= 1 << q; }
    if (mask === 0 || mask === 255) continue;
    let sx = 0, sy = 0, sz = 0, m = 0;
    for (const [a, b] of EDGES) {
      if (((mask >> a) & 1) === ((mask >> b) & 1)) continue;
      const t = c[a] / (c[a] - c[b]);
      sx += lerp(a & 1, b & 1, t); sy += lerp((a >> 1) & 1, (b >> 1) & 1, t); sz += lerp(a >> 2, b >> 2, t); m++;
    }
    vid[at(i, j, k)] = base + count++;
    out.local.push(locals[block(i, j, k)] ?? all);
    out.pos.push(lo[0] + (i + sx / m) * cell, lo[1] + (j + sy / m) * cell, lo[2] + (k + sz / m) * cell);
  }
  const face = (a: number, b: number, c: number, d: number, flip: boolean): void => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    const P = out.pos;
    if (!keep((P[a * 3] + P[c * 3]) / 2, (P[a * 3 + 1] + P[c * 3 + 1]) / 2, (P[a * 3 + 2] + P[c * 3 + 2]) / 2)) return;
    if (flip) out.idx.push(a, c, b, a, d, c); else out.idx.push(a, b, c, a, c, d);
  };
  for (let k = 1; k < nz2 - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const v = val[at(i, j, k)] < 0;
    if (v !== val[at(i + 1, j, k)] < 0) face(vid[at(i, j - 1, k - 1)], vid[at(i, j, k - 1)], vid[at(i, j, k)], vid[at(i, j - 1, k)], !v);
    if (v !== val[at(i, j + 1, k)] < 0) face(vid[at(i - 1, j, k - 1)], vid[at(i - 1, j, k)], vid[at(i, j, k)], vid[at(i, j, k - 1)], !v);
    if (v !== val[at(i, j, k + 1)] < 0) face(vid[at(i - 1, j - 1, k)], vid[at(i, j - 1, k)], vid[at(i, j, k)], vid[at(i - 1, j, k)], !v);
  }
}
const EDGES: [number, number][] = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];

const DETAIL: Record<Lod, { body: number; head: number; hand: number; foot: number }> = {
  near: { body: 0.0191, head: 0.0064, hand: 0.0082, foot: 0.0105 },
  self: { body: 0.016, head: 0, hand: 0.0062, foot: 0.0085 },
  mid: { body: 0.026, head: 0.012, hand: 0.015, foot: 0.02 },
  far: { body: 0.05, head: 0.034, hand: 0.05, foot: 0.05 },
};

export function sculptHuman(s: HumanSpec, lod: Lod): HumanMesh {
  const [sw, hw] = bodyWidths(s);
  const J = joints(sw, hw);
  const groups = sculptGroups(s, sw, hw, lod === 'near' || lod === 'self');
  const all: Local = { groups, prims: groups.map((g) => g.prims) };
  let here = all;
  const field = (x: number, y: number, z: number): number => localDist(here, x, y, z);
  const D = DETAIL[lod];
  const soup: Soup = { pos: [], idx: [], local: [] };
  const NECK = 1.512, FOOT = 0.12;
  const headTop = 1.83;
  const [sn, cs] = [Math.sin(ARM.tilt), Math.cos(ARM.tilt)];
  // Distance past the wrist along the forearm.
  const past = (x: number, y: number): number => (Math.abs(x) - J[7][0]) * sn - (y - J[7][1]) * cs;
  const isHand = (x: number, y: number): boolean => Math.abs(x) > 0.24 && past(x, y) > 0;
  const split = lod !== 'far';

  net(groups, [-0.52, split ? FOOT - 0.06 : -0.03, -0.27], [0.52, split ? NECK + 0.06 : headTop, 0.27], D.body,
    split ? (x, y) => y < NECK + 0.012 && y > FOOT - 0.008 && !isHand(x, y) : () => true, soup);
  if (split) {
    if (D.head) net(groups, [-0.13, NECK - 0.04, -0.2], [0.13, headTop, 0.15], D.head, (_x, y) => y >= NECK - D.head * 0.4, soup);
    for (const k of [1, -1]) {
      const W = J[k > 0 ? 7 : 10];
      const xs = [W[0] - k * 0.07, W[0] + k * 0.13];
      net(groups, [Math.min(...xs), W[1] - 0.2, -0.075], [Math.max(...xs), W[1] + 0.05, 0.075], D.hand, (x, y) => past(x, y) > -D.body * 0.8 && Math.abs(x) > 0.24, soup);
      net(groups, [k * hw - 0.09, -0.02, -0.12], [k * hw + 0.09, FOOT + 0.04, 0.22], D.foot, (_x, y) => y <= FOOT + D.foot * 0.4, soup);
    }
  }

  // Drop unused vertices left behind by the clipping.
  const total = soup.pos.length / 3;
  const map = new Int32Array(total).fill(-1);
  let n = 0;
  for (const i of soup.idx) if (map[i] < 0) map[i] = n++;
  const out: HumanMesh = {
    position: new Float32Array(n * 3), normal: new Float32Array(n * 3), color: new Float32Array(n * 3), bind: new Float32Array(n * 4),
    region: new Uint8Array(n * 4), person: new Float32Array(n * 4), skinIndex: new Uint16Array(n * 4), skinWeight: new Float32Array(n * 4),
    index: Uint32Array.from(soup.idx, (i) => map[i]),
  };
  const e = 0.0014;
  const grad = (x: number, y: number, z: number, d: number): V3 => {
    const v: V3 = [field(x + e, y, z) - d, field(x, y + e, z) - d, field(x, y, z + e) - d];
    const l = Math.hypot(...v) || 1;
    return [v[0] / l, v[1] / l, v[2] / l];
  };
  const headJ = J[B.head];
  const person = personAttribute(s);
  for (let i = 0; i < total; i++) {
    const o = map[i];
    if (o < 0) continue;
    here = soup.local[i];
    let [x, y, z] = [soup.pos[i * 3], soup.pos[i * 3 + 1], soup.pos[i * 3 + 2]];
    const d0 = field(x, y, z);
    const g = grad(x, y, z, d0);
    const d = clamp(d0, -0.012, 0.012);
    x -= g[0] * d; y -= g[1] * d; z -= g[2] * d;
    let best = 0, bd = 1e9;
    here.groups.forEach((q, j) => { const v = groupDist(q, here.prims[j], x, y, z); if (v < bd) { bd = v; best = j; } });
    const G = here.groups[best];
    // Cheap baked occlusion: how quickly does open space open up?
    const ao = 0.42 + 0.58 * clamp(field(x + g[0] * 0.045, y + g[1] * 0.045, z + g[2] * 0.045) / 0.045);
    const tone = G.region === 0 ? 1 : 0.86 + 0.28 * (nz.at(x * 30 + s.seed, y * 26 + z * 22) * 0.5 + 0.5);
    out.color.set([G.color[0] * tone, G.color[1] * tone, G.color[2] * tone], o * 3);
    if (G.region < 4) out.region[o * 4 + G.region] = 255;
    out.person.set(person, o * 4);
    // Feet of every width share one set of drawn sandal straps.
    const bx = y < 0.2 ? x - Math.sign(x) * (hw - 0.09) : x;
    out.bind.set([bx, y, z, ao], o * 4);
    // Children have larger heads for their height.
    const hs = 1 + (s.headScale - 1) * smooth(1.44, 1.56, y);
    out.position.set([headJ[0] + (x - headJ[0]) * hs, y > 1.44 ? headJ[1] + (y - headJ[1]) * hs : y, headJ[2] + (z - headJ[2]) * hs], o * 3);
    out.normal.set(g, o * 3);
    weigh(G, here.prims[best], x, y, z, o, out);
  }
  return s.lower.kind === 'breech' ? withFlaps(out, s, person, lod) : out;
}

/**
 * The two hanging ends of a breechcloth. Cloth this thin falls through the sculpting grid, so it is laid out as folded
 * sheets with an inside and an outside: over the belt, down in soft pleats, frayed or cut along the lower edge.
 */
function withFlaps(m: HumanMesh, s: HumanSpec, person: [number, number, number, number], lod: Lod): HumanMesh {
  const [nu, nv] = lod === 'far' ? [4, 5] : lod === 'mid' ? [8, 10] : [18, 26], g = 1 + s.weight * 0.22, waist = waistOf(s.sex === 'm', g), ph = s.seed * 1.7;
  const color = srgb(s.lower.color), pos: number[] = [], nor: number[] = [], idx: number[] = [], uv: number[] = [];
  const at = (front: 1 | -1, u: number, v: number): V3 => {
    const low = s.lower.hem + (front > 0 ? 0.04 : 0) + 0.006 * Math.sin(u * 31 + ph) + (s.lower.hide ? 0.012 * Math.abs(Math.sin(u * 19 + ph)) : 0);
    // First a hand's breadth folded over the belt, then the fall.
    const over = Math.min(1, v / 0.12), fall = clamp((v - 0.12) / 0.88), top = 1.031;
    const y = v < 0.12 ? top - 0.012 * (1 - Math.cos((over - 1) * 1.5)) : lerp(top, low, fall);
    const half = 0.104 + 0.026 * fall, x = (u - 0.5) * 2 * half, deep = smooth(0, 0.5, fall);
    const pleat = (0.0025 + 0.0125 * deep) * Math.sin(u * 13.5 + ph + front + 0.7 * Math.sin(fall * 3)) + 0.004 * deep * Math.sin(u * 29 + ph * 2);
    const z = front * (waist[1] + 0.012 + over * 0.017 + 0.034 * smooth(0, 0.28, fall) + 0.01 * fall - x * x * (2.6 - fall * 1.1)) + pleat;
    return [x + 0.004 * Math.sin(fall * 9 + ph) * deep, y, z];
  };
  for (const front of [1, -1] as const) for (const side of [1, -1] as const) {
    const base = pos.length / 3;
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      const u = i / nu, v = j / nv, p = at(front, u, v), a = at(front, u + 0.01, v), b = at(front, u, Math.min(1, v + 0.01)), b0 = at(front, u, Math.min(1, v + 0.01) - 0.01);
      const ax = a[0] - p[0], ay = a[1] - p[1], az = a[2] - p[2], bx = b[0] - b0[0], by = b[1] - b0[1], bz = b[2] - b0[2];
      let n: V3 = [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
      const l = Math.hypot(...n) || 1, q = (n[2] * front > 0 ? 1 : -1) * side;
      n = [(n[0] / l) * q, (n[1] / l) * q, (n[2] / l) * q];
      pos.push(p[0] + n[0] * 0.0016, p[1] + n[1] * 0.0016, p[2] + n[2] * 0.0016); nor.push(...n); uv.push(u, v, side);
    }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const a = base + j * (nu + 1) + i, b = a + 1, c = b + nu + 1, d = a + nu + 1;
      // u runs along +x and v downwards, so this winding faces -z: right for the back's outside.
      if (front * side < 0) idx.push(a, b, c, a, c, d); else idx.push(a, c, b, a, d, c);
    }
  }
  const n0 = m.position.length / 3, n1 = pos.length / 3, grow = <A extends Float32Array | Uint8Array | Uint16Array>(old: A, k: number): A => { const o = new (old.constructor as new (n: number) => A)((n0 + n1) * k); o.set(old); return o; };
  const out: HumanMesh = {
    position: grow(m.position, 3), normal: grow(m.normal, 3), color: grow(m.color, 3), bind: grow(m.bind, 4), region: grow(m.region, 4), person: grow(m.person, 4),
    skinIndex: grow(m.skinIndex, 4), skinWeight: grow(m.skinWeight, 4), index: new Uint32Array(m.index.length + idx.length),
  };
  out.position.set(pos, n0 * 3); out.normal.set(nor, n0 * 3); out.index.set(m.index); out.index.set(idx.map((i) => i + n0), m.index.length);
  for (let i = 0; i < n1; i++) {
    const o = n0 + i, x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2], v = uv[i * 3 + 1], inner = uv[i * 3 + 2] < 0, front = z > 0;
    const tone = (inner ? 0.6 : 0.95) + 0.14 * nz.at(x * 30 + s.seed, y * 26);
    out.color.set([color[0] * tone, color[1] * tone, color[2] * tone], o * 3);
    if (!s.lower.hide) out.region[o * 4 + 2] = 255;
    out.bind.set([x, y, z, (inner ? 0.55 : 0.9) + 0.1 * v], o * 4); out.person.set(person, o * 4);
    const t = smooth(0.99, 0.84, y), side = smooth(-0.1, 0.1, x);
    out.skinIndex.set([B.hips, front ? B.clothFL : B.clothBL, front ? B.clothFR : B.clothBR, 0], o * 4); out.skinWeight.set([1 - t, t * side, t * (1 - side), 0], o * 4);
  }
  return out;
}

export interface Form { position: Float32Array; normal: Float32Array; color: Float32Array; ext: Float32Array; index: Uint32Array }

/** Mesh any set of volumes; `paint` returns linear colour and four animation channels per vertex. */
export function sculptForm(groups: Group[], lo: V3, hi: V3, cell: number, paint: (p: V3, n: V3, group: number) => { c: V3; e: [number, number, number, number] }): Form {
  const soup: Soup = { pos: [], idx: [], local: [] };
  net(groups, lo, hi, cell, () => true, soup);
  const n = soup.pos.length / 3;
  const out: Form = { position: new Float32Array(n * 3), normal: new Float32Array(n * 3), color: new Float32Array(n * 3), ext: new Float32Array(n * 4), index: Uint32Array.from(soup.idx) };
  for (let i = 0; i < n; i++) {
    const l = soup.local[i];
    const f = (x: number, y: number, z: number): number => localDist(l, x, y, z);
    const p: V3 = [soup.pos[i * 3], soup.pos[i * 3 + 1], soup.pos[i * 3 + 2]];
    const d = f(...p), e = cell * 0.12;
    const g: V3 = [f(p[0] + e, p[1], p[2]) - d, f(p[0], p[1] + e, p[2]) - d, f(p[0], p[1], p[2] + e) - d];
    const len = Math.hypot(...g) || 1;
    for (let k = 0; k < 3; k++) { g[k] /= len; p[k] -= g[k] * clamp(d, -cell * 0.5, cell * 0.5); }
    let best = 0, bd = 1e9;
    l.groups.forEach((q, j) => { const v = groupDist(q, l.prims[j], ...p); if (v < bd) { bd = v; best = groups.indexOf(q); } });
    const ao = 0.5 + 0.5 * clamp(f(p[0] + g[0] * cell * 3, p[1] + g[1] * cell * 3, p[2] + g[2] * cell * 3) / (cell * 3));
    const q = paint(p, g, best);
    out.position.set(p, i * 3); out.normal.set(g, i * 3); out.color.set(q.c.map((v) => v * ao), i * 3); out.ext.set(q.e, i * 4);
  }
  return out;
}

/** Per-body constants for the material: packed stripe colour (6 bits a channel), seed, moustache or beard shadow, and a code: 1 huarache thongs + 2 hide shirt. */
export function personAttribute(s: HumanSpec): [number, number, number, number] {
  const t = s.mantle?.trim ?? 0xe8dcc0;
  const six = (v: number): number => Math.round(((v & 255) / 255) * 63);
  return [six(t >> 16) * 4096 + six(t >> 8) * 64 + six(t), (s.seed % 97) / 97, s.hat !== undefined ? 1 : 0, (s.feet.kind === 'huarache' ? 1 : 0) + (s.top.hide ? 2 : 0)];
}

const NB = BONES.length;
const acc = new Float32Array(NB);
function weigh(g: Group, prims: Prim[], x: number, y: number, z: number, o: number, out: HumanMesh): void {
  acc.fill(0);
  if (g.skin) g.skin(x, y, z, acc);
  else {
    for (const p of prims) acc[p.bone] = Math.max(acc[p.bone], Math.exp(-Math.max(prim(p, x, y, z), -0.004) / 0.011));
    if (g.region === 1) {
      const h = smooth(1.46, 1.6, y);
      acc.fill(0); acc[B.head] = h; acc[B.chest] = 1 - h;
    }
  }
  const order = [0, 1, 2, 3].map(() => { let b = 0; for (let i = 1; i < NB; i++) if (acc[i] > acc[b]) b = i; const w = acc[b]; acc[b] = 0; return [b, w]; });
  if (!(order[0][1] > 0)) order[0] = [y > 1.5 ? B.head : y > 1.1 ? B.chest : B.hips, 1];
  const sum = order.reduce((a, q) => a + q[1], 0) || 1;
  order.forEach(([b, w], i) => { out.skinIndex[o * 4 + i] = w > 0 ? b : 0; out.skinWeight[o * 4 + i] = w / sum; });
}
