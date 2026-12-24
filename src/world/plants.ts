/**
 * Everything that grows, set out where the canyon's worker sowed it: juniper and pinon on the ledges, mesquite
 * and cottonwood along the wash, saltbush on the flats, yucca, agave and prickly pear on the stony slopes, and the
 * limbs that floods left behind. The mission's hiding places are among them, at their exact place and size.
 */
import type { BuildContext, Frame, QualityPreset, Solid } from '../core/contracts';
import { lerp, rng } from '../engine/noise';
import type { Placement } from '../kit/instancedField';
import { xf, type Geo, type Vec } from '../kit/geoKit';
import { Soup } from '../kit/soup';
import { COTTONWOODS } from './campPlan';
import { STRIDE, type Dress, type Species } from './canyonGen';
import { BASIN } from './canyonShape';
import { Planting, type PlantLod } from './floraField';
import { addBlade, bladeMaterial, flora, reach, stem, vanish } from './floraKit';
import { COTTONWOOD, JUNIPER, MESQUITE, PINON, SAGE, leafMaterial, snag, tree, type Habit } from './floraTrees';
import { Grass } from './grass';

export interface Plants { update(f: Frame): void; setQuality(q: QualityPreset): void }

const frac = (v: number): number => v - Math.floor(v);

export async function createPlants(ctx: BuildContext, dress: Dress): Promise<Plants> {
  const { ground, root, textures, quality } = ctx, leaf = leafMaterial(textures), blade = bladeMaterial(textures), field = new Planting(root, 'plants', 2), solids: Solid[] = [];
  /** One list of the worker's as placements, set a little into the ground. */
  const list = (k: Species, variants: number, sink: number): Placement[] => {
    const v = dress.sown[k], out: Placement[] = [];
    for (let o = 0; o < v.length; o += STRIDE) { const x = v[o], z = v[o + 1], s = v[o + 2], rnd = v[o + 4]; out.push({ x, y: ground.height(x, z) - sink * s, z, s, yaw: v[o + 3], tint: frac(rnd * 17.3), rnd, variant: Math.floor(frac(rnd * 7.7) * variants) }); }
    return out;
  };
  /** Three levels of detail; the last one is a single shape that all variants share. */
  const lods = (h: Habit, seed: number, variants: number, far: readonly [number, number, number]): PlantLod[] => ([0, 1, 2] as const).map((l) => ({ geometry: Array.from({ length: l === 2 ? 1 : variants }, (_, i) => tree(seed + i, h, l, l === 2 ? far[2] : 0)), far: far[l] }));
  const trunks = (items: Placement[], r: number, sight: boolean): void => { for (const p of items) solids.push({ x: p.x, z: p.z, r: r * p.s, base: p.y - 1, top: p.y + 2.4 * p.s, sight }); };

  const woody = async (k: Species, h: Habit, seed: number, variants: number, far: readonly [number, number, number], shade: number, radius: number, trunk: number): Promise<void> => {
    const items = list(k, variants, 0.05);
    field.add(leaf, lods(h, seed, variants, far), items, { radius, name: k, shadow: { geometry: [tree(seed, h, 1, 0)], far: shade } });
    if (trunk) trunks(items, trunk, false);
    await ctx.breathe();
  };
  await woody('juniper', JUNIPER, 310, 3, [20, 62, 460], 92, 3.6, 0.3);
  await woody('pinon', PINON, 320, 2, [20, 62, 460], 92, 5.2, 0.2);
  await woody('mesquite', MESQUITE, 330, 2, [20, 60, 460], 92, 3.6, 0.26);
  await woody('sage', SAGE, 340, 3, [13, 40, 190], 50, 1.4, 0);

  const big: Placement[] = COTTONWOODS.map((t, i) => ({ x: t.x, y: ground.height(t.x, t.z), z: t.z, s: t.h / COTTONWOOD.H, yaw: t.yaw, tint: frac(i * 0.37 + 0.2), rnd: frac(i * 0.61 + 0.1), variant: i % 2 }));
  field.add(leaf, ([0, 1, 2] as const).map((l) => ({ geometry: [tree(350, COTTONWOOD, l, 0), tree(351, COTTONWOOD, l, 0)], far: [44, 130, 900][l] })), big, { radius: 13, name: 'cottonwood', shadow: { geometry: [tree(350, COTTONWOOD, 1, 0), tree(351, COTTONWOOD, 1, 0)], far: 112 } });
  trunks(big, 0.58, true);
  await ctx.breathe();

  field.add(leaf, [{ geometry: [snag(360, 0, 0), snag(361, 0, 0)], far: 18 }, { geometry: [snag(360, 1, 95)], far: 95 }], list('dead', 2, 0), { radius: 1.6, name: 'snag', shadow: { geometry: [snag(360, 1, 0)], far: 34 } });
  field.add(blade, [{ geometry: [yucca(371, 0, 0), agave(372, 0, 0)], far: 17 }, { geometry: [yucca(371, 1, 125), agave(372, 1, 125)], far: 125 }], list('yucca', 2, 0.02), { radius: 2.2, name: 'yucca', shadow: { geometry: [yucca(371, 1, 0), agave(372, 1, 0)], far: 34 } });
  field.add(blade, [{ geometry: [pear(381, 0, 0), pear(382, 0, 0)], far: 17 }, { geometry: [pear(381, 1, 110)], far: 110 }], list('pear', 2, 0.02), { radius: 1.2, name: 'pear', shadow: { geometry: [pear(381, 1, 0)], far: 34 } });
  ground.add(...solids);
  await ctx.breathe();

  const grass = new Grass(root, blade, ground, dress, BASIN, quality);
  let scale = quality.foliage;
  const setQuality = (q: QualityPreset): void => { scale = q.foliage; reach.value = scale; grass.setQuality(q); };
  setQuality(quality);
  return { setQuality, update(f) { field.update(f, scale); grass.update(f); } };
}

// ---------------------------------------------------------------- stiff things of the stony slopes

/** Soapweed: a ball of narrow bayonets, and last summer's stalk with its split pods. */
export function yucca(seed: number, lod: 0 | 1, far: number): ReturnType<typeof flora> {
  const r = rng(seed), g = new Soup(), n = lod ? 22 : 64;
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n, lean = Math.acos(1 - t * 1.18), dead = t > 0.86, k = 0.8 + r() * 0.4;
    addBlade(g, { p: [0, 0.12, 0], a: i * 2.39996, len: (0.58 + r() * 0.16) * (dead ? 0.8 : 1), w: lod ? 0.04 : 0.019, lean, droop: lean + (dead ? 0.7 : 0.12), segs: lod ? 1 : 2, fold: lod ? 0 : 0.5, c0: [0.1 * k, 0.12 * k, 0.07 * k], c1: dead ? [0.4 * k, 0.33 * k, 0.22 * k] : [0.25 * k, 0.29 * k, 0.17 * k], hue: -1, flex: 0.08, crisp: 0.75, glow: 0.4 });
  }
  const top: Vec = [0.12, 1.72, 0.05], pods = lod ? 5 : 15;
  stem(g, [[0, 0.1, 0], [0.03, 0.8, 0.01], top], lod ? 0.018 : 0.014, [0.3, 0.25, 0.18], { flex: 0.25, hue: -1, sides: lod ? 3 : 5 });
  g.extra(0.2, -1, 0.2, 0);
  for (let i = 0; i < pods; i++) { const t = i / pods, a = i * 2.4, y = 1.02 + t * 0.68, k = 0.8 + r() * 0.4; g.tint([0.3 * k, 0.24 * k, 0.16 * k]).ellipsoid(lod ? 0.034 : 0.02, lod ? 0.055 : 0.037, lod ? 0.034 : 0.02, [0.03 + 0.09 * t + Math.cos(a) * 0.05, y, 0.02 + Math.sin(a) * 0.05], lod ? 3 : 5, lod ? 2 : 4); }
  return flora(vanish(g, far));
}

/** Agave: broad grey-blue leaves folded round a tight heart, each ending in a dark spine. */
export function agave(seed: number, lod: 0 | 1, far: number): ReturnType<typeof flora> {
  const r = rng(seed), g = new Soup(), n = lod ? 14 : 30;
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n, lean = 0.12 + t * 1.16, k = 0.82 + r() * 0.36, a = i * 2.39996, len = (0.3 + 0.24 * t) * (0.9 + r() * 0.2);
    addBlade(g, { p: [Math.sin(a) * 0.03, 0.02, Math.cos(a) * 0.03], a, len, w: lod ? 0.15 : 0.125, lean, droop: lean - 0.3, segs: lod ? 2 : 4, shape: 'leaf', fold: lod ? 0 : 0.4, c0: [0.15 * k, 0.18 * k, 0.13 * k], c1: [0.27 * k, 0.33 * k, 0.28 * k], hue: -1, flex: 0.02, crisp: 0.8, glow: 0.15 });
    if (!lod) { const q = lean - 0.15; stem(g, [[Math.sin(a) * Math.sin(q) * len, 0.02 + Math.cos(q) * len, Math.cos(a) * Math.sin(q) * len], [Math.sin(a) * Math.sin(q) * (len + 0.04), 0.03 + Math.cos(q) * (len + 0.04), Math.cos(a) * Math.sin(q) * (len + 0.04)]], 0.004, [0.06, 0.04, 0.03], { flex: 0.02, hue: -1 }); }
  }
  return flora(vanish(g, far));
}

/** Prickly pear: pad upon pad, the oldest lying on the ground, dark fruit along the upper rims. */
export function pear(seed: number, lod: 0 | 1, far: number): ReturnType<typeof flora> {
  const r = rng(seed), g = new Soup();
  const pad = (at: Vec, yaw: number, tilt: number, size: number, depth: number): void => {
    const k = 0.78 + r() * 0.44, p: Geo = new Soup().tint([0.19 * k, 0.24 * k, 0.13 * k]).extra(0.01, -1, 0.1, 0), m = xf(at, yaw, tilt), e = m.elements;
    p.ellipsoid(size * 0.74, size, size * 0.15, [0, size * 0.92, 0], lod ? 6 : 10, lod ? 4 : 7);
    g.add(p, m);
    /** A point of the pad's upper rim, in the plant's own space. */
    const rim = (a: number): Vec => { const x = Math.sin(a) * size * 0.68, y = size * (0.92 + Math.cos(a) * 0.9); return [e[0] * x + e[4] * y + e[12], e[1] * x + e[5] * y + e[13], e[2] * x + e[6] * y + e[14]]; };
    if (depth < 2) for (let i = 0, n = r() < 0.7 ? 2 : 1; i < n; i++) pad(rim((i ? 0.75 : -0.6) + (r() - 0.5) * 0.7), yaw + (r() - 0.5) * 1.9, tilt * 0.35 + (r() - 0.5) * 0.5, size * (0.8 + r() * 0.14), depth + 1);
    else if (!lod) for (let i = 0; i < 3; i++) { const q = rim((i - 1) * 0.5 + (r() - 0.5) * 0.2); g.tint([0.2, 0.035, 0.06]).extra(0.01, -1, 0.2, 0).ellipsoid(0.02, 0.034, 0.02, [q[0], q[1] + 0.02, q[2]], 5, 4); }
  };
  const n = 6;
  for (let i = 0; i < n; i++) { const a = (i / n) * 6.28 + r() * 0.6, q = i ? 0.24 : 0; pad([Math.sin(a) * q, -0.03, Math.cos(a) * q], a, i ? lerp(0.35, 0.8, r()) : 0.08, 0.15 + r() * 0.04, 0); }
  return flora(vanish(g, far));
}
