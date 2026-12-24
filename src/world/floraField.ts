/**
 * Streaming for thousands of plants. Instances are packed once per ground cell; when the view has moved
 * enough, whole blocks are copied into one buffer per detail level. Fields take turns, so no frame ever
 * pays for more than a couple of refreshes.
 *
 * Shadows are cast by separate meshes on `SHADOW_LAYER`, which only the sun's camera sees: one simple
 * shape per plant near the player instead of every detail level of every variant.
 */
import {
  Group, InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBufferAttribute, Mesh, Sphere, Vector3,
  type BufferGeometry, type DirectionalLight, type Material, type Object3D,
} from 'three/webgpu';
import type { Frame } from '../core/contracts';
import { QUALITY } from '../engine/quality';
import type { Placement } from '../kit/instancedField';
import { viewOf } from './view';

/** Drawn into shadow maps only. */
export const SHADOW_LAYER = 1;
/** Let the sun see the shadow-only meshes. Safe to call again and again. */
export function openShadowLayer(from: Object3D): void {
  let top = from;
  while (top.parent) top = top.parent;
  const sun = top.getObjectByName('sun') as DirectionalLight | undefined;
  sun?.shadow?.camera.layers.enable(SHADOW_LAYER);
}

export interface PlantLod {
  /** One shape per variant; a level with fewer shapes than variants shares them. */
  geometry: BufferGeometry[];
  far: number;
}
export interface FieldOptions { cell?: number; radius: number; name: string; /** Simple shapes that cast the shadows within `far` metres. */ shadow?: PlantLod }

const SIZE = 8;
interface Cell { x: number; y: number; z: number; r: number; n: number; data: Float32Array; /** squared inverse of the per-plant distance jitter */ j: Float32Array; /** first instance of each variant */ start: number[]; /** metres from the eye at the last refresh */ away: number }
interface Slot { mesh: Mesh; geo: InstancedBufferGeometry; buf: InstancedInterleavedBuffer; a: Float32Array; cap: number; n: number }

const ball = new Sphere();
const nearer = (p: Cell, q: Cell): number => p.away - q.away;

export class PlantField {
  private cells: Cell[] = [];
  private slots: Slot[][] = [];
  private shade: Slot[] = [];
  private pos = new Vector3(1e9, 0, 0);
  private dir = new Vector3();
  private shadePos = new Vector3(1e9, 0, 0);
  private scale = 0;
  private reach: number;
  private variants: number;
  /** Radius of the largest cell. */
  private widest = 0;

  constructor(root: Group, material: Material, private lods: PlantLod[], items: Placement[], private o: FieldOptions) {
    const C = o.cell ?? 24, bins = new Map<number, Placement[]>();
    this.variants = lods[0].geometry.length;
    this.reach = lods[lods.length - 1].far;
    for (const p of items) { const k = (Math.floor(p.x / C) + 20000) * 40009 + Math.floor(p.z / C) + 20000, b = bins.get(k); if (b) b.push(p); else bins.set(k, [p]); }
    for (const b of bins.values()) {
      b.sort((p, q) => p.variant - q.variant);
      const lo = new Vector3(1e9, 1e9, 1e9), hi = new Vector3(-1e9, -1e9, -1e9), data = new Float32Array(b.length * SIZE), j = new Float32Array(b.length), start: number[] = [];
      b.forEach((p, i) => {
        if (p.x < lo.x) lo.x = p.x; if (p.y < lo.y) lo.y = p.y; if (p.z < lo.z) lo.z = p.z; if (p.x > hi.x) hi.x = p.x; if (p.y > hi.y) hi.y = p.y; if (p.z > hi.z) hi.z = p.z;
        const o = i * SIZE; data[o] = p.x; data[o + 1] = p.y; data[o + 2] = p.z; data[o + 3] = p.s; data[o + 4] = Math.cos(p.yaw); data[o + 5] = Math.sin(p.yaw); data[o + 6] = p.tint; data[o + 7] = p.rnd;
        j[i] = 1 / (0.9 + p.rnd * 0.2) ** 2;
        while (start.length <= p.variant) start.push(i);
      });
      while (start.length <= this.variants) start.push(b.length);
      this.cells.push({ x: (lo.x + hi.x) / 2, y: (lo.y + hi.y) / 2, z: (lo.z + hi.z) / 2, r: lo.distanceTo(hi) / 2 + o.radius, n: b.length, data, j, start, away: 0 });
      this.widest = Math.max(this.widest, lo.distanceTo(hi) / 2 + o.radius);
    }
    const grow = QUALITY.ultra.foliage * 1.1;
    lods.forEach((l, i) => this.slots.push(l.geometry.map((g, v) => this.slot(root, material, g, this.capacity(l.far * grow, v, l.geometry.length), `${o.name}-lod${i}-${v}`, false))));
    if (o.shadow) this.shade = o.shadow.geometry.map((g, v) => this.slot(root, material, g, this.capacity(o.shadow!.far + 6, v, o.shadow!.geometry.length), `${o.name}-shadow-${v}`, true));
  }

  /** The most instances any viewpoint can ask for: buffers are never larger than that. */
  private capacity(far: number, v: number, shapes: number): number {
    const own = (c: Cell): number => { let n = 0; for (let k = v; k < this.variants; k += shapes) n += c.start[k + 1] - c.start[k]; return n; };
    const L = this.cells.length, count = this.cells.map(own), total = count.reduce((a, b) => a + b, 0);
    if (L > 700) return Math.max(1, total);
    const X = Float64Array.from(this.cells, (c) => c.x), Z = Float64Array.from(this.cells, (c) => c.z), R = Float64Array.from(this.cells, (c) => c.r);
    let most = 0;
    for (let i = 0; i < L; i++) { let n = 0; for (let k = 0; k < L; k++) { const dx = X[i] - X[k], dz = Z[i] - Z[k], e = far + R[i] + R[k] + 1e-6; if (dx * dx + dz * dz < e * e) n += count[k]; } if (n > most) most = n; }
    return Math.max(1, Math.min(total, most));
  }
  private slot(root: Group, material: Material, g: BufferGeometry, cap: number, name: string, shadow: boolean): Slot {
    const geo = new InstancedBufferGeometry(), a = new Float32Array(cap * SIZE), buf = new InstancedInterleavedBuffer(a, SIZE, 1);
    for (const [k, attr] of Object.entries(g.attributes)) geo.setAttribute(k, attr);
    geo.setIndex(g.getIndex());
    geo.setAttribute('iA', new InterleavedBufferAttribute(buf, 4, 0)); geo.setAttribute('iB', new InterleavedBufferAttribute(buf, 4, 4));
    geo.instanceCount = 0;
    const mesh = new Mesh(geo, material);
    mesh.name = name; mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; mesh.visible = false;
    mesh.castShadow = shadow; mesh.receiveShadow = !shadow;
    if (shadow) mesh.layers.set(SHADOW_LAYER);
    root.add(mesh);
    return { mesh, geo, buf, a, cap, n: 0 };
  }

  /** How overdue a refresh is; 1 or more means it is wanted. */
  stale(f: Frame, scale: number): number {
    if (scale !== this.scale) return 100;
    const step = Math.min(3.2, 0.9 + this.lods[0].far * 0.06);
    return Math.max(f.eye.distanceTo(this.pos) / step, (1 - f.forward.dot(this.dir)) / 0.004);
  }

  refresh(f: Frame, scale: number): void {
    const frustum = viewOf(f);
    this.pos.copy(f.eye); this.dir.copy(f.forward); this.scale = scale;
    const { x, y, z } = f.eye, L = this.lods.length, max = this.reach * scale * 1.1;
    for (const row of this.slots) for (const s of row) s.n = 0;
    // Nearest first: a leaf hidden behind another is then never painted at all.
    for (const c of this.cells) c.away = Math.hypot(c.x - x, c.y - y, c.z - z);
    this.cells.sort(nearer);
    for (const c of this.cells) {
      const d = c.away;
      if (d - c.r > max) { if (d - this.widest > max) break; continue; }
      if (d - c.r > 5) { ball.center.set(c.x, c.y, c.z); ball.radius = c.r + 1.5; if (!frustum.intersectsSphere(ball)) continue; }
      // Whole cells that sit inside one distance band are copied in one go.
      const near = Math.max(0, d - c.r) / 1.1, away = (d + c.r) / 0.9;
      let l = 0;
      while (l < L && near >= this.lods[l].far * scale) l++;
      if (l < L && away <= this.lods[l].far * scale) { this.block(this.slots[l], c); continue; }
      this.sift(c, x, y, z, scale);
    }
    this.commit(this.slots);
    if (this.shade.length && f.eye.distanceToSquared(this.shadePos) > 16) {
      this.shadePos.copy(f.eye);
      const far = this.o.shadow!.far;
      for (const s of this.shade) s.n = 0;
      for (const c of this.cells) if (Math.hypot(c.x - x, c.z - z) - c.r < far) this.block(this.shade, c, x, z, far);
      for (const s of this.shade) this.send(s);
    }
  }
  private block(row: Slot[], c: Cell, x = 0, z = 0, far = 0): void {
    for (let v = 0; v < this.variants; v++) {
      const a = c.start[v], b = c.start[v + 1], s = row[v % row.length];
      if (a === b) continue;
      if (!far) { const n = Math.min(b - a, s.cap - s.n); this.copy(c.data, a, s, n); s.n += n; continue; }
      for (let i = a; i < b && s.n < s.cap; i++) if ((c.data[i * SIZE] - x) ** 2 + (c.data[i * SIZE + 2] - z) ** 2 < far * far) { this.copy(c.data, i, s, 1); s.n++; }
    }
  }
  private copy(from: Float32Array, i: number, s: Slot, n: number): void {
    const a = s.a;
    for (let k = i * SIZE, e = k + n * SIZE, o = s.n * SIZE; k < e; k++, o++) a[o] = from[k];
  }
  private sift(c: Cell, x: number, y: number, z: number, scale: number): void {
    const D = c.data, L = this.lods.length;
    for (let v = 0; v < this.variants; v++) for (let i = c.start[v], e = c.start[v + 1]; i < e; i++) {
      const k = i * SIZE, dx = D[k] - x, dy = D[k + 1] - y, dz = D[k + 2] - z, d = (dx * dx + dy * dy + dz * dz) * c.j[i];
      let l = 0;
      while (l < L && d > (this.lods[l].far * scale) ** 2) l++;
      if (l === L) continue;
      const row = this.slots[l], s = row[v % row.length];
      if (s.n < s.cap) { this.copy(D, i, s, 1); s.n++; }
    }
  }
  private commit(rows: Slot[][]): void { for (const row of rows) for (const s of row) this.send(s); }
  private send(s: Slot): void {
    s.geo.instanceCount = s.n; s.mesh.visible = s.n > 0;
    if (!s.n) return;
    s.buf.clearUpdateRanges(); s.buf.addUpdateRange(0, s.n * SIZE); s.buf.needsUpdate = true;
  }
  dispose(): void { for (const row of [...this.slots, this.shade]) for (const s of row) { s.geo.dispose(); s.mesh.removeFromParent(); } }
}

/** All the fields of one system: refreshes the most overdue ones first and frees everything on dispose. */
export class Planting {
  private group = new Group();
  private fields: PlantField[] = [];
  private geos: BufferGeometry[] = [];
  private eye = new Vector3(1e9, 0, 0);
  constructor(root: Group, name: string, /** Refreshes allowed per frame. */ private budget = 1) { this.group.name = name; this.group.matrixAutoUpdate = false; root.add(this.group); }

  add(material: Material, lods: PlantLod[], items: Placement[], o: FieldOptions): void {
    for (const l of lods) this.geos.push(...l.geometry);
    if (o.shadow) this.geos.push(...o.shadow.geometry);
    if (items.length) this.fields.push(new PlantField(this.group, material, lods, items, o));
  }
  update(f: Frame, scale: number): void {
    // After a jump everything is wrong at once; otherwise the fields take turns.
    let left = f.eye.distanceToSquared(this.eye) > 144 ? 99 : this.budget;
    if (left === 99) openShadowLayer(this.group);
    this.eye.copy(f.eye);
    while (left-- > 0) {
      let worst: PlantField | null = null, w = 1;
      for (const p of this.fields) { const s = p.stale(f, scale); if (s > w) { w = s; worst = p; } }
      if (!worst) break;
      worst.refresh(f, scale);
    }
  }
  dispose(): void {
    for (const p of this.fields) p.dispose();
    for (const g of new Set(this.geos)) g.dispose();
    this.group.removeFromParent();
    this.fields.length = 0; this.geos.length = 0;
  }
}
