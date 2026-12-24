/** What grows on the way home, from the hot wash to the last ridge: giant cactus and mesquite, oak and juniper, then tall pines, and everything small between them. */
import type { BuildContext, Solid } from '../core/contracts';
import { rng } from '../engine/noise';
import type { Placement } from '../kit/instancedField';
import type { Vec } from '../kit/geoKit';
import { Soup } from '../kit/soup';
import { HIGH } from '../ride/route';
import { STRIDE } from './canyonGen';
import { Planting, type PlantLod } from './floraField';
import { bladeMaterial, flora, reach, vanish } from './floraKit';
import { JUNIPER, MESQUITE, OAK, PINON, PONDEROSA, SAGE, SAPLING, leafMaterial, snag, tree, type Habit } from './floraTrees';
import { Grass } from './grass';
import type { HighDress, HighSpecies } from './highGen';
import { agave, pear, yucca, type Plants } from './plants';

const frac = (v: number): number => v - Math.floor(v);

export async function createHighPlants(ctx: BuildContext, dress: HighDress): Promise<Plants> {
  const { ground, root, textures, quality } = ctx, leaf = leafMaterial(textures), blade = bladeMaterial(textures), field = new Planting(root, 'high-plants', 2), solids: Solid[] = [];
  const list = (k: HighSpecies, variants: number, sink: number): Placement[] => {
    const v = dress.sown[k], out: Placement[] = [];
    for (let o = 0; o < v.length; o += STRIDE) { const x = v[o], z = v[o + 1], s = v[o + 2], rnd = v[o + 4]; out.push({ x, y: ground.height(x, z) - sink * s, z, s, yaw: v[o + 3], tint: frac(rnd * 17.3), rnd, variant: Math.floor(rnd * variants) }); }
    return out;
  };
  const lods = (h: Habit, seed: number, variants: number, far: readonly [number, number, number]): PlantLod[] => ([0, 1, 2] as const).map((l) => ({ geometry: Array.from({ length: l === 2 ? 1 : variants }, (_, i) => tree(seed + i, h, l, l === 2 ? far[2] : 0)), far: far[l] }));
  const trunks = (items: Placement[], r: number, high: number, sight: boolean): void => { for (const p of items) solids.push({ x: p.x, z: p.z, r: r * p.s, base: p.y - 1, top: p.y + high * p.s, sight }); };
  const woody = async (k: HighSpecies, h: Habit, seed: number, variants: number, far: readonly [number, number, number], shade: number, radius: number, trunk = 0, sight = false): Promise<void> => {
    const items = list(k, variants, 0.05);
    field.add(leaf, lods(h, seed, variants, far), items, { radius, name: k, cell: k === 'pine' ? 30 : undefined, shadow: { geometry: [tree(seed, h, k === 'pine' ? 2 : 1, 0)], far: shade } });
    if (trunk) trunks(items, trunk, k === 'pine' ? 10 : 2.4, sight);
    await ctx.breathe();
  };
  await woody('pine', PONDEROSA, 410, 3, [24, 72, 520], 74, 24, 0.44, true);
  await woody('sapling', SAPLING, 420, 2, [15, 46, 230], 60, 4);
  await woody('oak', OAK, 430, 2, [18, 56, 380], 70, 3.8, 0.24);
  await woody('juniper', JUNIPER, 310, 3, [20, 62, 460], 80, 3.6, 0.3);
  await woody('pinon', PINON, 320, 2, [20, 62, 460], 80, 5.2, 0.2);
  await woody('mesquite', MESQUITE, 330, 2, [20, 60, 420], 80, 3.6, 0.26);
  await woody('sage', SAGE, 340, 3, [13, 40, 190], 46, 1.4);

  const giants = list('saguaro', 3, 0.04);
  field.add(blade, [{ geometry: [0, 1, 2].map((i) => saguaro(440 + i, 0, 0)), far: 40 }, { geometry: [0, 1, 2].map((i) => saguaro(440 + i, 1, 520)), far: 520 }], giants, { radius: 8.5, name: 'saguaro', shadow: { geometry: [0, 1, 2].map((i) => saguaro(440 + i, 1, 0)), far: 90 } });
  trunks(giants, 0.3, 6, false);
  const logs = list('log', 2, 0);
  field.add(leaf, [{ geometry: [log(450, 0, 0), log(451, 0, 0)], far: 26 }, { geometry: [log(450, 1, 160)], far: 160 }], logs, { radius: 5, name: 'log', shadow: { geometry: [log(450, 1, 0)], far: 50 } });
  for (const p of logs) for (const e of [-2.4, -0.8, 0.8, 2.4]) solids.push({ x: p.x + Math.cos(p.yaw) * e * p.s, z: p.z + Math.sin(p.yaw) * e * p.s, r: 0.5 * p.s, base: p.y - 1, top: p.y + 0.62 * p.s, sight: false });
  field.add(leaf, [{ geometry: [snag(360, 0, 0), snag(361, 0, 0)], far: 18 }, { geometry: [snag(360, 1, 95)], far: 95 }], list('dead', 2, 0), { radius: 1.6, name: 'snag', shadow: { geometry: [snag(360, 1, 0)], far: 34 } });
  field.add(blade, [{ geometry: [yucca(371, 0, 0), agave(372, 0, 0)], far: 17 }, { geometry: [yucca(371, 1, 125), agave(372, 1, 125)], far: 125 }], list('yucca', 2, 0.02), { radius: 2.2, name: 'yucca', shadow: { geometry: [yucca(371, 1, 0), agave(372, 1, 0)], far: 34 } });
  field.add(blade, [{ geometry: [pear(381, 0, 0), pear(382, 0, 0)], far: 17 }, { geometry: [pear(381, 1, 110)], far: 110 }], list('pear', 2, 0.02), { radius: 1.2, name: 'pear', shadow: { geometry: [pear(381, 1, 0)], far: 34 } });
  ground.add(...solids);
  await ctx.breathe();

  const grass = new Grass(root, blade, ground, dress, HIGH, quality);
  let scale = quality.foliage;
  return { setQuality(q) { scale = q.foliage; reach.value = scale; grass.setQuality(q); }, update(f) { field.update(f, scale); grass.update(f); } };
}

/** Giant cactus: a ribbed column, and on the old ones arms that turn up like candles. About 7.5 m tall. */
function saguaro(seed: number, lod: 0 | 1, far: number): ReturnType<typeof flora> {
  const r = rng(seed), g = new Soup(), ribs = lod ? 7 : 15, sides = lod ? 7 : ribs * 2;
  const column = (pts: Vec[], rad: number): void => {
    const b = g.count, k = 0.86 + r() * 0.24;
    g.tint([0.13 * k, 0.185 * k, 0.1 * k]).extra(0, -1, 0.1, 0);
    g.tube(pts, (t) => rad * (t < 0.12 ? 0.8 + t * 1.7 : t > 0.86 ? Math.sqrt(Math.max(0.02, 1 - ((t - 0.86) / 0.142) ** 2)) : 1), sides, 1, true);
    if (lod) return;
    // Every other line of points is drawn in: ribs, dark between them.
    const ringN = sides + 1;
    for (let i = b; i < g.count; i++) {
      const j = (i - b) % ringN;
      if (j % 2 === 0) continue;
      const row = Math.min(pts.length - 1, Math.floor((i - b) / ringN)), c = pts[row], o = i * 3;
      g.pos[o] = c[0] + (g.pos[o] - c[0]) * 0.8; g.pos[o + 1] = c[1] + (g.pos[o + 1] - c[1]) * 0.98; g.pos[o + 2] = c[2] + (g.pos[o + 2] - c[2]) * 0.8;
      for (let q = 0; q < 3; q++) g.col[o + q] *= 0.42;
    }
  };
  const H = 6.6 + r() * 1.6, up = (x: number, z: number, y0: number, y1: number, n: number): Vec[] => Array.from({ length: n + 1 }, (_, i) => { const t = i / n; return [x + 0.05 * Math.sin(t * 5 + seed), y0 + (y1 - y0) * (t > 0.86 ? 0.86 + (t - 0.86) : t), z + 0.05 * Math.cos(t * 4 + seed)] as Vec; });
  column(up(0, 0, -0.3, H, lod ? 8 : 18), 0.3);
  const arms = 1 + Math.floor(r() * 4);
  for (let i = 0; i < arms; i++) {
    const a = (i / arms) * 6.28 + r(), y = H * (0.34 + r() * 0.22), e = 0.75 + r() * 0.3, top = y + 1.4 + r() * 2.2, c = Math.cos(a), s = Math.sin(a), pts: Vec[] = [];
    for (let k = 0; k <= 4; k++) { const t = (k / 4) * 1.571; pts.push([c * (0.2 + e * Math.sin(t)), y + 0.5 * (1 - Math.cos(t)), s * (0.2 + e * Math.sin(t))]); }
    for (let k = 1, n = lod ? 3 : 7; k <= n; k++) pts.push([c * (0.2 + e), y + 0.5 + (top - y - 0.5) * (k / n), s * (0.2 + e)]);
    column(pts, 0.19);
  }
  return flora(vanish(g, far));
}

/** A pine the wind laid down, broken off, its bark still on. 6.4 m long, along x. */
function log(seed: number, lod: 0 | 1, far: number): ReturnType<typeof flora> {
  const r = rng(seed), g = new Soup(), pts: Vec[] = [];
  for (let i = 0; i <= 8; i++) { const t = i / 8; pts.push([(t - 0.5) * 6.4, 0.24 + 0.05 * Math.sin(t * 5 + seed), 0.16 * Math.sin(t * 3 + seed)]); }
  g.tint([1.35, 0.98, 0.72]).extra(0, 0, 0, 0);
  g.tube(pts, (t) => 0.36 * (1 - 0.42 * t), lod ? 6 : 12, 1.1, true);
  if (!lod) for (let i = 0; i < 9; i++) { const t = 0.3 + r() * 0.66, a = r() * 2.6 + 0.3, x = (t - 0.5) * 6.4, l = 0.3 + r() * 0.8; g.tint([1.5, 1.35, 1.15]).extra(0, 0, 0, 0).tube([[x, 0.3, 0], [x + 0.15 * l, 0.3 + Math.sin(a) * l * 0.7, Math.cos(a) * l * 0.7], [x + 0.4 * l, 0.3 + Math.sin(a) * l, Math.cos(a) * l]], (q) => 0.04 * (1 - 0.7 * q), 5, 1, false); }
  return flora(vanish(g, far));
}
