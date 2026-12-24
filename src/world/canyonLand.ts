/**
 * The canyon on the screen and under the feet. Workers cut it; here it becomes textures, three instanced
 * detail levels shaped on the graphics card, the country beyond, and the thread of water. The CPU keeps the
 * heights, so that everything that stands on the ground asks one exact source.
 */
import {
  BufferAttribute, BufferGeometry, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, MeshStandardNodeMaterial, Sphere, Vector3, type Material, type Texture,
} from 'three/webgpu';
import type { BuildContext, Frame, MissionLayout, QualityPreset, Solid, Surface, TerrainQuery } from '../core/contracts';
import { env } from '../engine/env';
import type { GenJob } from '../engine/gen.worker';
import { clamp, lerp, rng, smooth } from '../engine/noise';
import { T } from '../engine/tsl';
import { SURFACES, type Apron, type Band, type Dress } from './canyonGen';
import { landMaterials } from './canyonMaterial';
import { BASIN, Line, Z0 } from './canyonShape';
import { drawMaps, land, wearMaps } from './canyonTextures';
import type { Grid } from './grid';
import { MOON } from './nightSky';
import { viewOf } from './view';

const PATCH = 64;
/** Metres at which each detail level hands over to the next one. */
const REACH = [92, 210];
/** Metres outside the grid of each ring of the land beyond. */
const RINGS = [-1.5, 0, 3, 7, 13, 22, 36, 56, 86, 130, 190, 270, 380, 520, 700, 950, 1400, 2200, 3300];

/** How one country is cut: its map, its workers' jobs, how its far mountains stand, and its water. */
export interface LandPlan {
  grid: Grid;
  height(from: number, to: number): GenJob; dress(h: Float32Array, edge: Float32Array): GenJob; beyond(rings: readonly number[]): GenJob;
  mesas: { y: number; z: number; great: boolean };
  /** Its last ground channel holds pine needles, not a wagon road. */
  high?: boolean;
  water(query: TerrainQuery, noise: Texture): Mesh[];
}
export const basinPlan = (layout: MissionLayout): LandPlan => {
  const moon = MOON.toArray();
  return {
    grid: BASIN, mesas: { y: -62, z: 110, great: true }, water: (q, noise) => [water(layout, q, noise)],
    height: (from, to) => ({ type: 'terrain', job: { kind: 'height', layout, moon, from, to } }), dress: (h, edge) => ({ type: 'terrain', job: { kind: 'dress', layout, moon, h, edge } }),
    beyond: (rings) => ({ type: 'terrain', job: { kind: 'beyond', layout, moon, rings, step: 3 } }),
  };
};

export interface Land {
  /** Point the shared materials at this country's maps. */
  wear(): void;
  query: TerrainQuery;
  dress: Dress;
  /** Posts that keep everyone off ground too steep to climb and inside the map. */
  fence: Solid[];
  update(f: Frame): void;
  setQuality(q: QualityPreset): void;
}

/** Heights and what lies underfoot. */
class Terrain implements TerrainQuery {
  constructor(private g: Grid, private h: Float32Array, private kinds: Uint8Array, private hide: Uint8Array) {}

  /** The same triangles as the finest detail level, so feet and pixels agree. */
  height(x: number, z: number): number {
    const { cell: CELL, x0: X0, z0: Z0, nx: NX, nz: NZ } = this.g, h = this.h, fx = clamp((x - X0) / CELL, 0, NX - 1.001), fz = clamp((z - Z0) / CELL, 0, NZ - 1.001);
    const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, k = j * NX + i, b = h[k + 1], c = h[k + NX];
    if (u + v < 1) return h[k] + (b - h[k]) * u + (c - h[k]) * v;
    const d = h[k + NX + 1];
    return d + (c - d) * (1 - u) + (b - d) * (1 - v);
  }
  normal(x: number, z: number, out: Vector3): Vector3 {
    const e = 0.4;
    return out.set(this.height(x - e, z) - this.height(x + e, z), 2 * e, this.height(x, z - e) - this.height(x, z + e)).normalize();
  }
  surface(x: number, z: number): Surface {
    const { cell: CELL, x0: X0, z0: Z0, nx: NX, nz: NZ } = this.g;
    return SURFACES[this.kinds[clamp(Math.round((z - Z0) / CELL), 0, NZ - 1) * NX + clamp(Math.round((x - X0) / CELL), 0, NX - 1)]];
  }
  cover(x: number, z: number): number {
    const { cell: CELL, x0: X0, z0: Z0, nx: NX, nz: NZ } = this.g, c = this.hide, fx = clamp((x - X0) / CELL, 0, NX - 1.001), fz = clamp((z - Z0) / CELL, 0, NZ - 1.001), i = Math.floor(fx), j = Math.floor(fz), k = j * NX + i, u = fx - i;
    return lerp(lerp(c[k], c[k + 1], u), lerp(c[k + NX], c[k + NX + 1], u), fz - j) / 255;
  }
}

/** One square of the grid at a given step, with a dropped skirt that hides hairlines between neighbours. */
function patchGeometry(step: number): BufferGeometry {
  const n = PATCH / step, pos: number[] = [], odd: number[] = [], idx: number[] = [], edge: number[] = [];
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
    pos.push(i * step, 0, j * step);
    // The two neighbours between which this vertex would lie on the next coarser grid.
    const a = i & 1, b = j & 1;
    odd.push(a ? step : 0, b ? (a ? -step : step) : 0);
  }
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * (n + 1) + i; idx.push(a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2); }
  for (let i = 0; i < n; i++) edge.push(i);
  for (let j = 0; j < n; j++) edge.push(j * (n + 1) + n);
  for (let i = n; i > 0; i--) edge.push(n * (n + 1) + i);
  for (let j = n; j > 0; j--) edge.push(j * (n + 1));
  const base = pos.length / 3;
  edge.forEach((e) => { pos.push(pos[e * 3], -1, pos[e * 3 + 2]); odd.push(odd[e * 2], odd[e * 2 + 1]); });
  edge.forEach((e, q) => { const q2 = (q + 1) % edge.length; idx.push(e, edge[q2], base + q, edge[q2], base + q2, base + q); });
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('aOdd', new BufferAttribute(new Float32Array(odd), 2));
  g.setIndex(idx);
  return g;
}

interface Patch { ox: number; oz: number; x: number; z: number; lo: number; hi: number; ball: Sphere; away: number }
const nearer = (a: Patch, b: Patch): number => a.away - b.away;
/** Ground is dear to shade and nearly everything stands on it, so it is drawn after all other solid things; the sky follows at 1. */
const ORDER = { land: 0.5, beyond: 0.8 };

export async function createLand(ctx: BuildContext, plan: LandPlan = basinPlan(ctx.layout)): Promise<Land> {
  const { pool, root } = ctx, { cell: CELL, x0: X0, z0: Z0, nx: NX, nz: NZ } = plan.grid, t0 = performance.now();
  const bands: [number, number][] = [], rows = Math.ceil(NZ / 10);
  for (let k = 0; k < NZ; k += rows) bands.push([k, Math.min(NZ, k + rows)]);
  const apron = pool.run<Apron>(plan.beyond(RINGS));
  const cut = await Promise.all(bands.map(([from, to]) => pool.run<Band>(plan.height(from, to))));
  const h = new Float32Array(NX * NZ), edge = new Float32Array(NX * NZ);
  cut.forEach((b, i) => { h.set(b.h, bands[i][0] * NX); edge.set(b.edge, bands[i][0] * NX); });
  const dress = await pool.run<Dress>(plan.dress(h, edge));
  performance.measure('canyon', { start: t0, end: performance.now() });
  await ctx.breathe();
  const maps = drawMaps(plan.grid, h, dress.relief, dress.veil, dress.layA, dress.layB, plan.high);
  wearMaps(maps);

  const query = new Terrain(plan.grid, h, dress.kinds, dress.cover), mats = landMaterials(ctx.textures);
  const fence: Solid[] = [];
  for (let i = 0; i < dress.fence.length; i += 2) {
    const x = dress.fence[i], z = dress.fence[i + 1], y = query.height(x, z);
    fence.push({ x, z, r: 0.78, base: y - 20, top: y + 90, sight: false });
  }

  // ---- squares of ground ----
  const patches: Patch[] = [], size = PATCH * CELL;
  for (let oz = 0; oz < NZ - 1; oz += PATCH) for (let ox = 0; ox < NX - 1; ox += PATCH) {
    let lo = 1e9, hi = -1e9;
    for (let j = 0; j <= PATCH; j += 2) for (let i = 0; i <= PATCH; i += 2) { const v = h[(oz + j) * NX + ox + i]; if (v < lo) lo = v; if (v > hi) hi = v; }
    const x = X0 + (ox + PATCH / 2) * CELL, z = Z0 + (oz + PATCH / 2) * CELL;
    patches.push({ ox, oz, x, z, lo, hi, ball: new Sphere(new Vector3(x, (lo + hi) / 2, z), Math.hypot(size * 0.7072, (hi - lo) / 2 + 2)), away: 0 });
  }
  const levels = [1, 2, 4].map((step, l) => {
    const p = patchGeometry(step), geo = new InstancedBufferGeometry(), off = new InstancedBufferAttribute(new Float32Array(patches.length * 3), 3);
    geo.setAttribute('position', p.getAttribute('position')); geo.setAttribute('aOdd', p.getAttribute('aOdd')); geo.setIndex(p.getIndex());
    geo.setAttribute('aOffset', off);
    geo.instanceCount = 0;
    const mesh = new Mesh(geo, l ? mats.far : mats.near);
    mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; mesh.receiveShadow = l === 0; mesh.name = `land-${step}`; mesh.renderOrder = ORDER.land + l * 0.05;
    root.add(mesh);
    return { mesh, geo, off, n: 0, dirty: true };
  });
  await ctx.breathe();
  root.add(...farCountry(await apron, mats.beyond, plan.mesas), ...plan.water(query, ctx.textures.noise));

  const sorted = new Vector3(0, 1e9, 0);
  let detail = 1;
  return {
    query, dress, fence, wear: () => wearMaps(maps),
    setQuality(q) { detail = clamp(q.shadowRadius / 52, 0.75, 1.35); },
    update(f) {
      const view = viewOf(f), c = f.eye;
      // Nearest first, so rocks hide what is behind them before it is painted.
      if (c.distanceToSquared(sorted) > 36) {
        sorted.copy(c);
        for (const p of patches) p.away = (p.x - c.x) ** 2 + (p.z - c.z) ** 2;
        patches.sort(nearer);
      }
      for (const l of levels) { l.n = 0; l.dirty = false; }
      for (const p of patches) {
        if (!view.intersectsSphere(p.ball)) continue;
        const dx = Math.max(0, Math.abs(c.x - p.x) - size / 2), dz = Math.max(0, Math.abs(c.z - p.z) - size / 2), dy = Math.max(0, p.lo - c.y, c.y - p.hi);
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz) / detail, q = d < REACH[0] ? 0 : d < REACH[1] ? 1 : 2;
        const L = levels[q], a = L.off.array as Float32Array, o = L.n++ * 3;
        // Easing in 64 steps is still seamless and lets a standing camera upload nothing.
        const melt = q < 2 ? Math.round(smooth(REACH[q] * 0.72, REACH[q] * 0.98, d) * 64) / 64 : 0;
        if (a[o] !== p.ox || a[o + 1] !== p.oz || a[o + 2] !== melt) { a[o] = p.ox; a[o + 1] = p.oz; a[o + 2] = melt; L.dirty = true; }
      }
      for (const l of levels) {
        l.geo.instanceCount = l.n; l.mesh.visible = l.n > 0;
        if (l.dirty) { l.off.clearUpdateRanges(); l.off.addUpdateRange(0, l.n * 3); l.off.needsUpdate = true; }
      }
      // The same bubble the moon's shadow camera covers (lighting.ts).
      const p = f.player.pos, from = c.distanceToSquared(p) > 55 * 55 || !f.playing ? c : p, R = f.quality.shadowRadius;
      (land.bubble.value as Vector3).set(from.x + f.forward.x * R * 0.52, from.z + f.forward.z * R * 0.52, R);
    },
  };
}

// ---------------------------------------------------------------- the country beyond

function farCountry(a: Apron, material: Material, at: LandPlan['mesas']): Mesh[] {
  const out: Mesh[] = [];
  const mesh = (pos: Float32Array, idx: number[], name: string): void => {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals(); g.computeBoundingSphere();
    const m = new Mesh(g, material);
    m.name = name; m.renderOrder = ORDER.beyond; m.matrixAutoUpdate = false;
    out.push(m);
  };
  // Rings round the map, in eight pieces that are culled one by one.
  const n = a.columns, rings = RINGS.length, parts = 8;
  for (let q = 0; q < parts; q++) {
    const c0 = Math.floor((q * n) / parts), c1 = Math.floor(((q + 1) * n) / parts), w = c1 - c0 + 1, pos = new Float32Array(w * rings * 3), idx: number[] = [];
    for (let r = 0; r < rings; r++) for (let c = 0; c < w; c++) { const s = (r * n + ((c0 + c) % n)) * 3, o = (r * w + c) * 3; pos[o] = a.pos[s]; pos[o + 1] = a.pos[s + 1]; pos[o + 2] = a.pos[s + 2]; }
    for (let r = 0; r < rings - 1; r++) for (let c = 0; c < w - 1; c++) { const o = r * w + c; idx.push(o, o + 1, o + w, o + 1, o + w + 1, o + w); }
    mesh(pos, idx, `beyond-${q}`);
  }
  // Mesas in three rows, each paler than the one before it.
  const rows: { r: number; low: number; high: number; count: number; seed: number }[] = [
    { r: 880, low: 62, high: 135, count: 13, seed: 11 }, { r: 1600, low: 120, high: 245, count: 12, seed: 23 }, { r: 2700, low: 230, high: 430, count: 11, seed: 37 },
  ];
  for (const row of rows) {
    const r = rng(row.seed), cols = 960, bumps: { a: number; w: number; h: number; step: number }[] = [];
    for (let i = 0; i < row.count; i++) bumps.push({ a: ((i + (r() - 0.5) * 0.8) / row.count) * Math.PI * 2, w: (0.1 + r() * 0.2) * (r() < 0.25 ? 0.35 : 1), h: lerp(row.low, row.high, r() ** 1.4), step: 0.35 + r() * 0.4 });
    // One great table mountain straight across from the bench, tall enough to look over the east rim.
    if (row.r > 2000 && at.great) bumps.push({ a: Math.atan2(0.1, -1), w: 0.17, h: 660, step: 0.55 }, { a: Math.atan2(0.42, -1), w: 0.045, h: 560, step: 0.3 });
    const wob = Array.from({ length: 6 }, () => r() * 6.28);
    const pos = new Float32Array(cols * 4 * 3), idx: number[] = [];
    for (let i = 0; i < cols; i++) {
      const t = (i / cols) * Math.PI * 2;
      let y = row.low * 0.16 * (1.3 + Math.sin(t * 7 + wob[0]) + 0.5 * Math.sin(t * 19 + wob[1])), foot = y;
      for (const b of bumps) {
        let d = Math.abs(t - b.a) % (Math.PI * 2);
        if (d > Math.PI) d = Math.PI * 2 - d;
        // Flat top, a sheer edge, a shoulder half way down, then rubble running out to the plain.
        const u = d / b.w + 0.03 * Math.sin(t * 120 + b.h), top = u < 0.62 ? 1 : lerp(1, b.step, smooth(0.62, 0.68, u)) * (u < 0.9 ? 1 : lerp(1, 0.55, smooth(0.9, 0.97, u))) * smooth(1.75, 0.95, u);
        y = Math.max(y, b.h * top * (1 + 0.012 * Math.sin(t * 210 + wob[2])));
        foot = Math.max(foot, b.h * 0.42 * smooth(1.75, 0.7, u));
      }
      foot = Math.min(foot, y * 0.9);
      // Buttresses and bays, so that some faces turn to the moon and others away.
      const R = row.r * (1 + 0.035 * Math.sin(t * 23 + wob[3]) + 0.018 * Math.sin(t * 61 + wob[4]) + 0.008 * Math.sin(t * 137 + wob[5])), s = row.r / 900;
      const put = (k: number, rad: number, hgt: number): void => { const o = (k * cols + i) * 3; pos[o] = Math.cos(t) * rad; pos[o + 1] = hgt + at.y; pos[o + 2] = at.z + Math.sin(t) * rad; };
      put(0, R - 110 * s, -14); put(1, R - 8 * s, foot); put(2, R, y); put(3, R + 60 * s, y + 1);
    }
    for (let k = 0; k < 3; k++) for (let i = 0; i < cols; i++) { const j = (i + 1) % cols, p = k * cols; idx.push(p + i, p + j, p + cols + i, p + j, p + cols + j, p + cols + i); }
    mesh(pos, idx, `mesas-${row.r}`);
  }
  return out;
}

// ---------------------------------------------------------------- the thread of water

let wet: MeshStandardNodeMaterial | null = null;
/** Dark, still water, for the wash and for the trough. */
export function waterMaterial(noise: Texture): Material {
  if (wet) return wet;
  const { texture, vec2, vec3, normalize, positionWorld, transformNormalToView } = T, m = new MeshStandardNodeMaterial({ roughness: 0.14, metalness: 0 });
  m.name = 'water';
  const a = texture(noise, positionWorld.xz.mul(0.55).add(vec2(env.time.mul(0.012), env.time.mul(-0.03))));
  m.normalNode = transformNormalToView(normalize(vec3(a.r.sub(0.5).mul(0.22), 1, a.g.sub(0.5).mul(0.22))));
  m.colorNode = vec3(0.012, 0.018, 0.022);
  m.envMapIntensity = 1.3;
  return (wet = m);
}

/** What is left of the stream in the lowest reach of the wash: still, narrow, holding a strip of sky. */
function water(L: MissionLayout, ground: TerrainQuery, noise: Texture): Mesh {
  return thread(new Line([...L.wash, { x: 8, z: -160 }, { x: 5, z: -200 }]), ground, noise, 0.8, 0.11, (z) => z <= -95 && z >= Z0 + 1);
}
/** A sheet of water laid along a line, `half` metres to each side, that never runs uphill. */
export function thread(line: Line, ground: TerrainQuery, noise: Texture, half: number, deep: number, there: (z: number) => boolean): Mesh {
  const p = line.p, pos: number[] = [], uvs: number[] = [], idx: number[] = [];
  let level = 1e9;
  for (let i = 1; i < line.n; i++) {
    const x = p[i * 3], z = p[i * 3 + 1], s = p[i * 3 + 2];
    if (!there(z)) continue;
    const dx = x - p[i * 3 - 3], dz = z - p[i * 3 - 2], l = Math.hypot(dx, dz) || 1, off = 0.4 * Math.sin(s / 4), nx = -dz / l, nz = dx / l;
    level = Math.min(level, ground.height(x + nx * off, z + nz * off) + deep);
    for (const e of [-1, 1]) { pos.push(x + nx * (off + e * half), level, z + nz * (off + e * half)); uvs.push(e * 0.5 + 0.5, s); }
    const o = pos.length / 3 - 4;
    if (o >= 0) idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3)); g.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
  g.setIndex(idx); g.computeVertexNormals(); g.computeBoundingSphere();
  // Whichever way the line runs, the sheet has to face the sky.
  const nor = g.getAttribute('normal');
  if (nor.getY(0) < 0) { for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; } g.setIndex(idx); }
  for (let i = 0; i < nor.count; i++) nor.setXYZ(i, 0, 1, 0);
  const mesh = new Mesh(g, waterMaterial(noise));
  mesh.name = 'water'; mesh.receiveShadow = true; mesh.matrixAutoUpdate = false;
  return mesh;
}
