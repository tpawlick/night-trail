/**
 * The grama grass around the eye. Tufts live in 4 m squares that are sown when they come within reach, one or
 * two a frame, and only squares in view are copied to the GPU, so a gallop never stalls. Two draws: full
 * tufts close by, broad cheap ones further out. How thick and how tall it stands comes from the canyon's own
 * maps, the same ones that say how well it hides a crouching man.
 */
import { InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBufferAttribute, Mesh, Vector3, type BufferGeometry, type Group, type Material } from 'three/webgpu';
import type { Frame, QualityPreset, TerrainQuery } from '../core/contracts';
import { clamp, lerp, rng } from '../engine/noise';
import { QUALITY } from '../engine/quality';
import type { Vec } from '../kit/geoKit';
import { Soup } from '../kit/soup';
import type { Dress } from './canyonGen';
import type { Grid } from './grid';
import { addBlade, flora, vanish } from './floraKit';

const TILE = 4, NEAR = 10, SIZE = 8;
/** Metres where tufts have shrunk away, before `reach` scales it: just inside `grassRadius` in every preset. */
const FADE = 40;

const ROOT: Vec = [0.075, 0.06, 0.026], STRAW: Vec = [0.42, 0.33, 0.165], PALE: Vec = [0.56, 0.48, 0.3], GREEN: Vec = [0.2, 0.205, 0.085];

/** Blue grama: fine curling blades, and thin stalks that carry a seed head like a small flag. */
function tuft(seed: number, near: boolean): BufferGeometry {
  const r = rng(seed), g = new Soup(), n = near ? 13 : 4;
  for (let i = 0; i < n; i++) {
    const a = i * 2.4 + r(), q = 0.02 + r() * 0.1, old = r();
    addBlade(g, {
      p: [Math.sin(a) * q, -0.03, Math.cos(a) * q], a: a + r() - 0.5, len: (0.3 + r() * 0.24) * (near ? 1 : 0.92), w: (near ? 0.013 : 0.05) * (0.8 + r() * 0.5),
      lean: 0.08 + r() * 0.35, droop: 0.5 + r() * 1.1, segs: near ? 3 : 1, c0: near ? ROOT : [0.14, 0.11, 0.05], c1: old < 0.25 ? GREEN : old < 0.5 ? PALE : STRAW, flex: 0.8, crisp: 0.15,
    });
  }
  if (near) for (let i = 0; i < 3; i++) {
    const a = r() * 6.28, lean = 0.06 + r() * 0.2, len = 0.5 + r() * 0.14, x = Math.sin(a) * 0.03, z = Math.cos(a) * 0.03;
    addBlade(g, { p: [x, 0, z], a, len, w: 0.006, lean, droop: lean + 0.12, segs: 2, c0: ROOT, c1: PALE, flex: 1, crisp: 0.3 });
    const tip: Vec = [x + Math.sin(a) * Math.sin(lean + 0.05) * len * 0.97, Math.cos(lean + 0.05) * len * 0.97, z + Math.cos(a) * Math.sin(lean + 0.05) * len * 0.97];
    addBlade(g, { p: tip, a: a + 1.2, len: 0.05, w: 0.012, lean: 1.2, droop: 1.75, segs: 1, c0: PALE, c1: PALE, flex: 1, flex0: 1, crisp: 0.3 });
  }
  return flora(vanish(g, FADE));
}

interface Plot { i: number; j: number; data: Float32Array; n: number }
interface Draw { mesh: Mesh; geo: InstancedBufferGeometry; buf: InstancedInterleavedBuffer; a: Float32Array; cap: number; n: number }

const perTile = (q: QualityPreset): number => Math.max(8, Math.round((q.grassCount / (Math.PI * q.grassRadius ** 2)) * TILE * TILE * 1.9));

export class Grass {
  private plots = new Map<number, Plot>();
  private list: Plot[] = [];
  private near: Draw;
  private far: Draw;
  private last = new Vector3(1e9, 0, 0);
  private dir = new Vector3();
  private per = 0;
  private radius = 0;
  private dirty = true;
  private missing = true;
  /** Offsets of squares, ordered from the eye outward. */
  private di: number[] = [];
  private dj: number[] = [];
  private ci = 1e9;
  private cj = 1e9;
  /** Everything before this place in the order is already sown for the present centre. */
  private done = 0;
  private scan = 0;

  constructor(root: Group, material: Material, private ground: TerrainQuery, private dress: Pick<Dress, 'grass' | 'tall'>, private grid: Grid, q: QualityPreset) {
    const U = QUALITY.ultra, dense = perTile(U) / (TILE * TILE), wedge = 0.55;
    this.near = this.draw(root, material, tuft(811, true), Math.ceil(dense * Math.PI * (NEAR + 4) ** 2), 'grass-near');
    this.far = this.draw(root, material, tuft(812, false), Math.ceil(dense * Math.PI * (U.grassRadius + 4) ** 2 * wedge), 'grass-far');
    this.setQuality(q);
  }

  private draw(root: Group, material: Material, g: BufferGeometry, cap: number, name: string): Draw {
    const geo = new InstancedBufferGeometry(), a = new Float32Array(cap * SIZE), buf = new InstancedInterleavedBuffer(a, SIZE, 1);
    for (const [k, v] of Object.entries(g.attributes)) geo.setAttribute(k, v);
    geo.setIndex(g.getIndex());
    geo.setAttribute('iA', new InterleavedBufferAttribute(buf, 4, 0)); geo.setAttribute('iB', new InterleavedBufferAttribute(buf, 4, 4));
    geo.instanceCount = 0;
    const mesh = new Mesh(geo, material);
    mesh.name = name; mesh.frustumCulled = false; mesh.receiveShadow = true; mesh.visible = false; mesh.matrixAutoUpdate = false;
    root.add(mesh);
    return { mesh, geo, buf, a, cap, n: 0 };
  }

  setQuality(q: QualityPreset): void {
    const per = perTile(q);
    if (per === this.per && q.grassRadius === this.radius) return;
    this.per = per; this.radius = q.grassRadius;
    this.plots.clear(); this.list.length = 0;
    const R = Math.ceil(this.radius / TILE) + 1, o: [number, number, number][] = [];
    for (let i = -R; i <= R; i++) for (let j = -R; j <= R; j++) { const d = Math.hypot(i, j); if (d * TILE < this.radius + 2) o.push([i, j, d]); }
    o.sort((a, b) => a[2] - b[2]);
    this.di = o.map((e) => e[0]); this.dj = o.map((e) => e[1]);
    this.ci = 1e9; this.dirty = this.missing = true;
  }

  private key(i: number, j: number): number { return (i + 2000) * 4001 + j + 2000; }

  /** Write the tufts of one square: x y z scale, cos sin tint rnd. Returns how many grew. */
  private sow(ti: number, tj: number, out: Float32Array): number {
    const { grass, tall } = this.dress, { x0: X0, z0: Z0, cell: CELL, nx: NX, nz: NZ } = this.grid, r = rng(ti * 73856 + tj * 19349 + 977);
    let n = 0;
    for (let t = 0; t < this.per; t++) {
      const x = (ti + r()) * TILE, z = (tj + r()) * TILE, luck = r(), size = r(), yaw = r() * 6.2832, tint = r(), rnd = r();
      const i = Math.round((x - X0) / CELL), k = Math.round((z - Z0) / CELL);
      if (i < 0 || k < 0 || i >= NX || k >= NZ) continue;
      const o = k * NX + i, thick = grass[o] / 255;
      if (thick < 0.04 || luck > thick * 1.15) continue;
      const e = n++ * SIZE, high = tall[o] / 255;
      out[e] = x; out[e + 1] = this.ground.height(x, z); out[e + 2] = z;
      out[e + 3] = lerp(0.5 + 0.35 * thick, 1.45, high) * (0.72 + size * 0.5);
      out[e + 4] = Math.cos(yaw); out[e + 5] = Math.sin(yaw); out[e + 6] = clamp(tint * 0.7 + high * 0.3); out[e + 7] = rnd;
    }
    return n;
  }

  /** Sow up to `budget` missing squares nearest to a point. Returns true when some are still missing. */
  private fill(x: number, z: number, budget: number): boolean {
    const ci = Math.floor(x / TILE), cj = Math.floor(z / TILE), N = this.di.length;
    if (ci !== this.ci || cj !== this.cj) { this.ci = ci; this.cj = cj; this.done = 0; }
    for (; this.done < N; this.done++) {
      const i = ci + this.di[this.done], j = cj + this.dj[this.done], k = this.key(i, j);
      if (this.plots.has(k)) continue;
      if (budget-- <= 0) break;
      let p = this.recycle(ci, cj);
      if (!p) { p = { i, j, data: new Float32Array(this.per * SIZE), n: 0 }; this.list.push(p); }
      p.i = i; p.j = j;
      p.n = this.sow(i, j, p.data);
      this.plots.set(k, p);
      this.dirty = true;
    }
    return this.done < N;
  }
  /** Take back a square that has fallen well behind. */
  private recycle(ci: number, cj: number): Plot | null {
    const L = this.list, lim = (this.radius / TILE + 2.5) ** 2;
    if (L.length < this.di.length * 1.1) return null;
    for (let t = 0; t < L.length; t++) {
      const p = L[(this.scan = (this.scan + 1) % L.length)];
      if ((p.i - ci) ** 2 + (p.j - cj) ** 2 > lim) { this.plots.delete(this.key(p.i, p.j)); return p; }
    }
    return null;
  }

  update(f: Frame): void {
    const moved = f.eye.distanceToSquared(this.last), turned = 1 - f.forward.dot(this.dir);
    // After a jump the whole meadow is wrong at once and is sown in one go.
    this.missing = this.fill(f.eye.x, f.eye.z, moved > 400 ? 999 : f.player.speed > 6 ? 4 : 2);
    // New squares appear at the rim, where a short wait is invisible.
    if (moved < (this.dirty && !this.missing ? 0.5 : 2) && turned < 0.004 && !(this.dirty && moved === 0)) return;
    this.dirty = false;
    this.last.copy(f.eye); this.dir.copy(f.forward);
    const N = this.near, F = this.far;
    N.n = F.n = 0;
    // Half the horizontal view plus a margin for lazy refreshes.
    const half = Math.atan(Math.tan((f.camera.fov * Math.PI) / 360) * f.camera.aspect) + 0.16, cos = Math.cos(Math.min(half, 1.5));
    const dx = f.forward.x, dz = f.forward.z, steep = Math.abs(f.camera.matrixWorld.elements[9]) > 0.75;
    for (let q = 0; q < this.list.length; q++) {
      const p = this.list[q];
      if (!p.n) continue;
      const x = (p.i + 0.5) * TILE - f.eye.x, z = (p.j + 0.5) * TILE - f.eye.z, d = Math.sqrt(x * x + z * z);
      if (d > this.radius + 3) continue;
      if (d > 5 && !steep && x * dx + z * dz < cos * d - 3) continue;
      const b = d < NEAR ? N : F, n = Math.min(p.n, b.cap - b.n), a = b.a, D = p.data;
      for (let t = 0, o = b.n * SIZE, e = n * SIZE; t < e; t++, o++) a[o] = D[t];
      b.n += n;
    }
    this.send(N); this.send(F);
  }
  private send(b: Draw): void {
    b.geo.instanceCount = b.n; b.mesh.visible = b.n > 0;
    if (!b.n) return;
    b.buf.clearUpdateRanges(); b.buf.addUpdateRange(0, b.n * SIZE); b.buf.needsUpdate = true;
  }
}
