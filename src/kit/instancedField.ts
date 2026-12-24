import {
  Frustum, InstancedBufferAttribute, InstancedBufferGeometry, Matrix4, Mesh, Scene, Sphere, Vector3,
  type BufferGeometry, type Material, type PerspectiveCamera,
} from 'three/webgpu';
import { T, type N } from '../engine/tsl';

const { attribute, vec3, positionGeometry, normalGeometry, transformNormalToView } = T;

export interface Placement { x: number; y: number; z: number; s: number; yaw: number; tint: number; rnd: number; variant: number }

/** Vertex-stage nodes for a compact 8-float instance: xyz+scale, cos+sin+tint+random. */
export function instanceNodes(): { world: N; normal: N; origin: N; scale: N; tint: N; rnd: N } {
  const a = attribute('iA', 'vec4');
  const b = attribute('iB', 'vec4');
  const spin = (v: N): N => vec3(v.x.mul(b.x).add(v.z.mul(b.y)), v.y, v.z.mul(b.x).sub(v.x.mul(b.y)));
  return {
    world: spin(positionGeometry).mul(a.w).add(a.xyz),
    normal: transformNormalToView(spin(normalGeometry)),
    origin: a.xyz, scale: a.w, tint: b.z, rnd: b.w,
  };
}

export interface Lod { geometry: BufferGeometry[]; far: number; shadow: boolean }

interface Slot { mesh: Mesh; geo: InstancedBufferGeometry; a: InstancedBufferAttribute; b: InstancedBufferAttribute; n: number }
interface Cell { sphere: Sphere; items: Placement[] }

/**
 * Thousands of placed things, a handful of draw calls. Placements are bucketed
 * into cells; each refresh streams only visible ones into per-LOD buffers.
 */
export class InstancedField {
  private cells = new Map<string, Cell>();
  private slots: Slot[][] = [];
  private frustum = new Frustum();
  private m = new Matrix4();
  private lastPos = new Vector3(1e9, 0, 0);
  private lastDir = new Vector3();
  private lastScale = 0;

  constructor(scene: Scene, material: Material, private lods: Lod[], items: Placement[], opts: { cell?: number; radius: number; name: string; renderOrder?: number }) {
    const C = opts.cell ?? 48;
    for (const p of items) {
      const k = `${Math.floor(p.x / C)},${Math.floor(p.z / C)}`;
      let c = this.cells.get(k);
      if (!c) this.cells.set(k, (c = { sphere: new Sphere(), items: [] }));
      c.items.push(p);
    }
    for (const c of this.cells.values()) {
      const lo = new Vector3(1e9, 1e9, 1e9);
      const hi = new Vector3(-1e9, -1e9, -1e9);
      for (const p of c.items) { const v = new Vector3(p.x, p.y, p.z); lo.min(v); hi.max(v); }
      c.sphere.center.addVectors(lo, hi).multiplyScalar(0.5);
      c.sphere.radius = lo.distanceTo(hi) / 2 + opts.radius;
    }
    const variants = lods[0].geometry.length;
    const per = new Array(variants).fill(0);
    items.forEach((p) => per[p.variant]++);
    lods.forEach((lod, l) => {
      this.slots.push(lod.geometry.map((g, v) => {
        const geo = new InstancedBufferGeometry();
        for (const [k, attr] of Object.entries(g.attributes)) geo.setAttribute(k, attr);
        geo.setIndex(g.getIndex());
        // Never DynamicDrawUsage: Three re-uploads such buffers for every draw, changed or not.
        const a = new InstancedBufferAttribute(new Float32Array(Math.max(1, per[v]) * 4), 4);
        const b = new InstancedBufferAttribute(new Float32Array(Math.max(1, per[v]) * 4), 4);
        geo.setAttribute('iA', a);
        geo.setAttribute('iB', b);
        geo.instanceCount = 0;
        const mesh = new Mesh(geo, material);
        mesh.frustumCulled = false;
        mesh.castShadow = lod.shadow;
        mesh.receiveShadow = true;
        mesh.visible = false;
        mesh.name = `${opts.name}-lod${l}-${v}`;
        if (opts.renderOrder) mesh.renderOrder = opts.renderOrder;
        scene.add(mesh);
        return { mesh, geo, a, b, n: 0 };
      }));
    });
  }

  update(camera: PerspectiveCamera, scale: number, force = false): void {
    const dir = camera.getWorldDirection(new Vector3());
    if (!force && scale === this.lastScale && camera.position.distanceToSquared(this.lastPos) < 1.4 && dir.dot(this.lastDir) > 0.9985) return;
    this.lastPos.copy(camera.position);
    this.lastDir.copy(dir);
    this.lastScale = scale;
    // Slightly widened frustum: refreshes are lazy, and shadows reach in from the side.
    this.frustum.setFromProjectionMatrix(this.m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    for (const row of this.slots) for (const s of row) s.n = 0;
    const max = this.lods[this.lods.length - 1].far * scale;
    const cam = camera.position;
    for (const c of this.cells.values()) {
      const cd = cam.distanceTo(c.sphere.center) - c.sphere.radius;
      if (cd > max) continue;
      if (cd > 40) {
        c.sphere.radius += 6;
        const seen = this.frustum.intersectsSphere(c.sphere);
        c.sphere.radius -= 6;
        if (!seen) continue;
      }
      for (const p of c.items) {
        const d = Math.hypot(p.x - cam.x, p.y - cam.y, p.z - cam.z);
        let l = 0;
        // Per-instance jitter staggers transitions so whole groves never pop together.
        while (l < this.lods.length && d > this.lods[l].far * scale * (0.9 + p.rnd * 0.2)) l++;
        if (l >= this.lods.length) continue;
        const s = this.slots[l][p.variant];
        const i = s.n++ * 4;
        const a = s.a.array as Float32Array;
        const b = s.b.array as Float32Array;
        a[i] = p.x; a[i + 1] = p.y; a[i + 2] = p.z; a[i + 3] = p.s;
        b[i] = Math.cos(p.yaw); b[i + 1] = Math.sin(p.yaw); b[i + 2] = p.tint; b[i + 3] = p.rnd;
      }
    }
    for (const row of this.slots) for (const s of row) {
      s.geo.instanceCount = s.n;
      s.mesh.visible = s.n > 0;
      if (!s.n) continue;
      for (const at of [s.a, s.b]) { at.clearUpdateRanges(); at.addUpdateRange(0, s.n * 4); at.needsUpdate = true; }
    }
  }
}
