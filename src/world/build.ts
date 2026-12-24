/**
 * How still things are put together. A `Model` collects geometry per material and per distance at which it
 * is worth drawing; a `Batch` pours many models into a few big meshes, and gives the moon one bare mesh per
 * area to throw shadows with. Plus the few shapes everything here is made of: poles, cords, split rock.
 */
import { DoubleSide, Matrix4, Mesh, MeshBasicNodeMaterial, Vector3, type Group, type Material } from 'three/webgpu';
import type { Frame, TextureKey, TextureLibrary } from '../core/contracts';
import { clamp, lerp, rng, smooth, type Rng } from '../engine/noise';
import type { Geo, Vec } from '../kit/geoKit';
import { Pile, Soup } from '../kit/soup';
import { SHADOW_LAYER } from './floraField';
import { TILE } from './texels';

/** A texture with flags: seen from both sides, lit from within. */
export type MatKey = TextureKey | `${TextureKey}:double` | `${TextureKey}:glow`;
interface Part { key: MatKey; geo: Geo; far: number; shadow: boolean }

export class Model {
  readonly parts = new Map<string, Part>();
  private part(key: MatKey, far: number, shadow: boolean): Geo {
    const id = `${key}/${far}`;
    let p = this.parts.get(id);
    if (!p) this.parts.set(id, (p = { key, geo: new Soup(), far, shadow }));
    return p.geo;
  }
  /** The body of a thing: seen from the bench, throws a shadow. */
  g(key: MatKey): Geo { return this.part(key, 400, true); }
  /** Jars, cords, sticks. */
  mid(key: MatKey): Geo { return this.part(key, 70, true); }
  /** What only matters at arm's length. */
  near(key: MatKey): Geo { return this.part(key, 26, false); }
}

export function materialFor(tex: TextureLibrary, key: MatKey): Material {
  const [k, flag] = key.split(':');
  return tex.material(k as TextureKey, { double: flag === 'double', emissive: flag === 'glow' ? 1 : undefined });
}

const caster = new MeshBasicNodeMaterial({ side: DoubleSide });
caster.name = 'camp-caster';

export class Batch {
  private bins = new Map<string, { material: Material; pile: Pile; far: number }>();
  private shades = new Map<string, Pile>();
  private placed: { mesh: Mesh; at: Vector3; r: number; far: number }[] = [];
  private eye = new Vector3(1e9, 0, 0);
  constructor(private tex: TextureLibrary, private cell = 40) {}

  /** `at` says which area the model belongs to; one that is modelled in world coordinates has no matrix. */
  add(m: Model, at: { x: number; z: number }, matrix?: Matrix4): void {
    for (const p of m.parts.values()) {
      if (!p.geo.count) continue;
      const C = p.far > 100 ? 1e4 : this.cell, where = `${Math.floor(at.x / C)},${Math.floor(at.z / C)}`, id = `${p.key}|${p.far}|${where}`;
      let b = this.bins.get(id);
      if (!b) this.bins.set(id, (b = { material: materialFor(this.tex, p.key), pile: new Pile(), far: p.far }));
      b.pile.add(p.geo, matrix);
      if (!p.shadow) continue;
      const sid = `${Math.floor(at.x / 48)},${Math.floor(at.z / 48)}`;
      let q = this.shades.get(sid);
      if (!q) this.shades.set(sid, (q = new Pile(true)));
      q.add(p.geo, matrix);
    }
  }

  flush(root: Group, name: string): void {
    for (const b of this.bins.values()) {
      const g = b.pile.build(), mesh = new Mesh(g, b.material);
      g.computeBoundingSphere();
      mesh.receiveShadow = true; mesh.matrixAutoUpdate = false; mesh.name = `${name}-${b.material.name}`;
      root.add(mesh);
      this.placed.push({ mesh, at: g.boundingSphere!.center.clone(), r: g.boundingSphere!.radius, far: b.far });
    }
    for (const q of this.shades.values()) {
      const g = q.build(), mesh = new Mesh(g, caster);
      g.computeBoundingSphere();
      mesh.layers.set(SHADOW_LAYER); mesh.castShadow = true; mesh.matrixAutoUpdate = false; mesh.name = `${name}-shadow`;
      root.add(mesh);
    }
    this.bins.clear(); this.shades.clear();
  }

  update(f: Frame): void {
    if (this.eye.distanceToSquared(f.eye) < 1) return;
    this.eye.copy(f.eye);
    for (const p of this.placed) p.mesh.visible = p.at.distanceTo(f.eye) - p.r < p.far;
  }
}

// ---------------------------------------------------------------- shapes

export const RAWHIDE: Vec = [0.98, 0.84, 0.6];

/** Cord along a line of points. */
export function cord(g: Geo, pts: Vec[], r = 0.018, tint: Vec = RAWHIDE, sides = 4): void { g.tint(tint); g.tube(pts, r, sides, 1 / (r * 12), false); }

/** A few turns of wet rawhide, shrunk tight, round a pole that runs along `axis`. */
export function lashing(g: Geo, at: Vec, axis: Vec, radius: number, turns = 3, r = 0.012): void {
  const a = new Vector3(...axis).normalize(), s = new Vector3(0, 1, 0).cross(a);
  if (s.lengthSq() < 0.05) s.set(1, 0, 0).cross(a);
  s.normalize();
  const u = new Vector3().crossVectors(a, s);
  for (let i = 0; i < turns; i++) {
    const o = (i - (turns - 1) / 2) * r * 2.3, p: Vec[] = [];
    for (let k = 0; k <= 7; k++) {
      const q = (k / 7) * Math.PI * 2, c = Math.cos(q) * radius, d = Math.sin(q) * radius;
      p.push([at[0] + a.x * o + s.x * c + u.x * d, at[1] + a.y * o + s.y * c + u.y * d, at[2] + a.z * o + s.z * c + u.z * d]);
    }
    cord(g, p, r);
  }
}

/** A peeled or barked pole as it grew: never quite straight, thinner at one end, axe-cut at both. */
export function pole(g: Geo, a: Vec, b: Vec, r: number, q: Rng, o: { bend?: number; taper?: number; sides?: number; segs?: number; tint?: Vec } = {}): void {
  const n = o.segs ?? 4, L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), bend = (o.bend ?? 0.022) * L, k = 0.82 + q() * 0.3, t = o.tint ?? [1, 0.95, 0.88], pts: Vec[] = [];
  const bx = (q() - 0.5) * 2 * bend, by = (q() - 0.5) * 2 * bend, bz = (q() - 0.5) * 2 * bend, w = q() * 6;
  for (let i = 0; i <= n; i++) { const u = i / n, s = Math.sin(u * Math.PI) + 0.35 * Math.sin(u * 9 + w) * (u * (1 - u) * 4); pts.push([lerp(a[0], b[0], u) + bx * s, lerp(a[1], b[1], u) + by * s, lerp(a[2], b[2], u) + bz * s]); }
  g.tint([t[0] * k, t[1] * k, t[2] * k]);
  g.tube(pts, (u) => r * lerp(1, o.taper ?? 0.8, u) * (1 + 0.05 * Math.sin(u * 17 + w)), o.sides ?? 6, 1 / TILE.wood, true);
}

/**
 * Split sandstone: the shape every direction reaches before it meets one of a dozen random cuts, so it has
 * flat faces and true edges and is never a lump. `size` is the half extent in x, y, z.
 */
export function boulder(g: Geo, size: Vec, m: Matrix4 | undefined, seed: number, o: { seg?: number; rings?: number; cuts?: number; tint?: Vec; tile?: number } = {}): void {
  const r = rng(seed), n = o.cuts ?? 13, tile = o.tile ?? TILE.granite, P: Vec[] = [], D: number[] = [], k = 34;
  for (let i = 0; i < n; i++) {
    const y = clamp(1 - ((i + 0.5) / n) * 2 + (r() - 0.5) * 0.66, -1, 1), a = i * 2.39996 + (r() - 0.5) * 1.98, q = Math.sqrt(Math.max(0, 1 - y * y));
    P.push([Math.cos(a) * q, y, Math.sin(a) * q]); D.push(0.52 + r() * 0.46);
  }
  const s = new Soup(), t = o.tint ?? [1, 0.84, 0.68], v = new Vector3(), nor: number[] = [];
  s.ellipsoid(1, 1, 1, [0, 0, 0], o.seg ?? 16, o.rings ?? 11);
  let wide = 1e-3, tall = 1e-3;
  for (let i = 0; i < s.count; i++) {
    v.fromArray(s.pos, i * 3).normalize();
    let sum = 0, nx = 0, ny = 0, nz = 0;
    for (let c = 0; c < n; c++) {
      const p = P[c], q = v.x * p[0] + v.y * p[1] + v.z * p[2];
      if (q > 0.15) { sum += Math.exp(-k * (D[c] / q)); const w = Math.exp(-k * 1.7 * (D[c] / q)); nx += p[0] * w; ny += p[1] * w; nz += p[2] * w; }
    }
    const R = Math.min(1.35, -Math.log(sum + 1e-30) / k) * (1 + 0.05 * Math.sin(v.x * 9 + seed) * Math.sin(v.y * 7 + v.z * 8));
    s.pos[i * 3] = v.x * R; s.pos[i * 3 + 1] = v.y * R; s.pos[i * 3 + 2] = v.z * R;
    wide = Math.max(wide, Math.hypot(v.x, v.z) * R); tall = Math.max(tall, v.y * R);
    nx /= size[0]; ny /= size[1]; nz /= size[2];
    const l = Math.hypot(nx, ny, nz);
    if (l > 1e-90) nor.push(nx / l, ny / l, nz / l); else nor.push(v.x, v.y, v.z);
  }
  // Brought to the size that was asked for, so what stops a horse is what it sees.
  const sx = size[0] / wide, sy = size[1] / tall, sz = size[2] / wide, u0 = r() * 4, big = Math.max(...size);
  for (let i = 0; i < s.count; i++) {
    const x = (s.pos[i * 3] *= sx), y = (s.pos[i * 3 + 1] *= sy), z = (s.pos[i * 3 + 2] *= sz), ax = Math.abs(nor[i * 3]), ay = Math.abs(nor[i * 3 + 1]), az = Math.abs(nor[i * 3 + 2]);
    s.uvs[i * 2] = (ay > ax && ay > az ? x : ax > az ? z : x) / tile + u0; s.uvs[i * 2 + 1] = (ay > ax && ay > az ? z : y) / tile;
    const f = lerp(0.6, 1.04, smooth(-0.8, 0.5, y / size[1])) * (0.95 + 0.1 * Math.sin(((x + z) * 3) / big)) * (0.88 + 0.12 * Math.sin(y * 7 + seed));
    s.col[i * 3] = t[0] * f; s.col[i * 3 + 1] = t[1] * f; s.col[i * 3 + 2] = t[2] * f;
  }
  // Half hard-edged: planes that take the light whole, joined by worn corners.
  const f = new Soup(), a: Vec = [0, 0, 0], b: Vec = [0, 0, 0], c: Vec = [0, 0, 0], corner = [a, b, c];
  for (let i = 0; i < s.idx.length; i += 3) {
    for (let q = 0; q < 3; q++) for (let e = 0; e < 3; e++) corner[q][e] = s.pos[s.idx[i + q] * 3 + e];
    const e0 = b[0] - a[0], e1 = b[1] - a[1], e2 = b[2] - a[2], h0 = c[0] - a[0], h1 = c[1] - a[1], h2 = c[2] - a[2];
    const X = e1 * h2 - e2 * h1, Y = e2 * h0 - e0 * h2, Z = e0 * h1 - e1 * h0, l = Math.hypot(X, Y, Z);
    if (l < 1e-9) continue;
    const id = [0, 0, 0];
    for (let q = 0; q < 3; q++) {
      const w = s.idx[i + q], x = X / l + nor[w * 3] * 0.55, y = Y / l + nor[w * 3 + 1] * 0.55, z = Z / l + nor[w * 3 + 2] * 0.55, d = Math.hypot(x, y, z) || 1;
      f.tint([s.col[w * 3], s.col[w * 3 + 1], s.col[w * 3 + 2]]);
      id[q] = f.vert([corner[q][0], corner[q][1], corner[q][2]], [x / d, y / d, z / d], s.uvs[w * 2], s.uvs[w * 2 + 1]);
    }
    f.tri(id[0], id[1], id[2]);
  }
  g.add(f, m);
}

/**
 * A sheet of points given by a function, turned into a smooth skin. `skip` leaves holes. Rows run along `j`.
 */
export function skin(g: Geo, cols: number, rows: number, at: (i: number, j: number) => Vec, o: { tile: number; tint?: (i: number, j: number) => Vec; skip?: (i: number, j: number) => boolean; flip?: boolean; uv?: (i: number, j: number) => [number, number] }): void {
  const s = new Soup();
  let along = 0;
  const p0: Vec[] = [];
  for (let i = 0; i <= cols; i++) p0.push(at(i, 0));
  const run = p0.map((p, i) => (i ? (along += Math.hypot(p[0] - p0[i - 1][0], p[1] - p0[i - 1][1], p[2] - p0[i - 1][2])) : 0)), up = new Array<number>(cols + 1).fill(0);
  let last: Vec[] = p0;
  for (let j = 0; j <= rows; j++) {
    const row: Vec[] = [];
    for (let i = 0; i <= cols; i++) {
      const p = j ? at(i, j) : p0[i], q = last[i], uv = o.uv?.(i, j);
      up[i] += Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
      s.tint(o.tint ? o.tint(i, j) : [1, 1, 1]);
      s.vert(p, [0, 1, 0], uv ? uv[0] : run[i] / o.tile, uv ? uv[1] : up[i] / o.tile);
      row.push(p);
    }
    last = row;
  }
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    if (o.skip?.(i, j)) continue;
    const a = j * (cols + 1) + i, b = a + 1, c = a + cols + 2, d = a + cols + 1;
    if (o.flip) s.quad(a, d, c, b); else s.quad(a, b, c, d);
  }
  s.smoothNormals();
  g.add(s);
}
