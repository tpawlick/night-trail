import { BufferAttribute, BufferGeometry, Color, Matrix4, Quaternion, Vector3 } from 'three/webgpu';

/**
 * Small procedural modelling kit. A `Geo` is a growable triangle soup with
 * normals, uvs and vertex colours; everything in the world is modelled with it.
 */
export type Vec = [number, number, number];

const _v = new Vector3();
const _n = new Vector3();

export class Geo {
  pos: number[] = [];
  nor: number[] = [];
  uvs: number[] = [];
  col: number[] = [];
  idx: number[] = [];
  /** Optional per-vertex extra channel (wind flex, bone id, limb weight...). */
  ext: number[] = [];
  private c: Vec = [1, 1, 1];
  private e: number[] = [0, 0, 0, 0];

  get count(): number { return this.pos.length / 3; }

  tint(hex: number | Vec): this {
    if (typeof hex === 'number') { const q = new Color(hex); this.c = [q.r, q.g, q.b]; } else this.c = hex;
    return this;
  }

  extra(...e: number[]): this { this.e = e; return this; }

  vert(p: Vec, n: Vec, u = 0, v = 0): number {
    this.pos.push(...p); this.nor.push(...n); this.uvs.push(u, v); this.col.push(...this.c);
    this.ext.push(this.e[0] ?? 0, this.e[1] ?? 0, this.e[2] ?? 0, this.e[3] ?? 0);
    return this.count - 1;
  }

  tri(a: number, b: number, c: number): void { this.idx.push(a, b, c); }
  quad(a: number, b: number, c: number, d: number): void { this.idx.push(a, b, c, a, c, d); }

  /** Append another Geo transformed by a matrix. */
  add(g: Geo, m?: Matrix4): this {
    const base = this.count;
    if (!m) {
      for (const v of g.pos) this.pos.push(v);
      for (const v of g.nor) this.nor.push(v);
    } else {
      const flip = m.determinant() < 0;
      for (let i = 0; i < g.pos.length; i += 3) {
        _v.set(g.pos[i], g.pos[i + 1], g.pos[i + 2]).applyMatrix4(m);
        _n.set(g.nor[i], g.nor[i + 1], g.nor[i + 2]).transformDirection(m);
        this.pos.push(_v.x, _v.y, _v.z);
        this.nor.push(_n.x, _n.y, _n.z);
      }
      if (flip) {
        for (let i = 0; i < g.idx.length; i += 3) this.idx.push(g.idx[i] + base, g.idx[i + 2] + base, g.idx[i + 1] + base);
        for (const v of g.uvs) this.uvs.push(v);
        for (const v of g.col) this.col.push(v);
        for (const v of g.ext) this.ext.push(v);
        return this;
      }
    }
    for (const v of g.uvs) this.uvs.push(v);
    for (const v of g.col) this.col.push(v);
    for (const v of g.ext) this.ext.push(v);
    for (const v of g.idx) this.idx.push(v + base);
    return this;
  }

  box(w: number, h: number, d: number, at: Vec = [0, 0, 0], uvScale = 1): this {
    const [x, y, z] = [w / 2, h / 2, d / 2];
    const f = (n: Vec, a: Vec, b: Vec, c: Vec, e: Vec, us: number, vs: number): void => {
      const p = (q: Vec): Vec => [q[0] + at[0], q[1] + at[1], q[2] + at[2]];
      this.quad(this.vert(p(a), n, 0, 0), this.vert(p(b), n, us * uvScale, 0), this.vert(p(c), n, us * uvScale, vs * uvScale), this.vert(p(e), n, 0, vs * uvScale));
    };
    f([0, 0, 1], [-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z], w, h);
    f([0, 0, -1], [x, -y, -z], [-x, -y, -z], [-x, y, -z], [x, y, -z], w, h);
    f([1, 0, 0], [x, -y, z], [x, -y, -z], [x, y, -z], [x, y, z], d, h);
    f([-1, 0, 0], [-x, -y, -z], [-x, -y, z], [-x, y, z], [-x, y, -z], d, h);
    f([0, 1, 0], [-x, y, z], [x, y, z], [x, y, -z], [-x, y, -z], w, d);
    f([0, -1, 0], [-x, -y, -z], [x, -y, -z], [x, -y, z], [-x, -y, z], w, d);
    return this;
  }

  /** Swept circular tube along a polyline. */
  tube(pts: Vec[], radius: number | ((t: number) => number), sides = 6, uvLen = 1, caps = true): this {
    const P = pts.map((p) => new Vector3(...p));
    const rAt = typeof radius === 'number' ? (): number => radius : radius;
    const up = new Vector3();
    const side = new Vector3();
    const tan = new Vector3();
    let along = 0;
    const rows: number[] = [];
    tan.subVectors(P[1], P[0]).normalize();
    up.set(0, 1, 0);
    if (Math.abs(tan.y) > 0.9) up.set(1, 0, 0);
    side.crossVectors(tan, up).normalize();
    for (let i = 0; i < P.length; i++) {
      const a = P[Math.max(0, i - 1)];
      const b = P[Math.min(P.length - 1, i + 1)];
      tan.subVectors(b, a).normalize();
      // Parallel transport keeps the seam from twisting.
      side.addScaledVector(tan, -side.dot(tan)).normalize();
      up.crossVectors(side, tan);
      if (i > 0) along += P[i].distanceTo(P[i - 1]);
      const r = rAt(P.length > 1 ? i / (P.length - 1) : 0);
      rows.push(this.count);
      for (let s = 0; s <= sides; s++) {
        const an = (s / sides) * Math.PI * 2;
        const cx = Math.cos(an);
        const sy = Math.sin(an);
        const n: Vec = [side.x * cx + up.x * sy, side.y * cx + up.y * sy, side.z * cx + up.z * sy];
        this.vert([P[i].x + n[0] * r, P[i].y + n[1] * r, P[i].z + n[2] * r], n, s / sides, along * uvLen);
      }
    }
    for (let i = 0; i < rows.length - 1; i++) for (let s = 0; s < sides; s++) {
      const a = rows[i] + s;
      const b = rows[i + 1] + s;
      this.quad(a, b, b + 1, a + 1);
    }
    if (caps) for (const end of [0, P.length - 1]) {
      const dir = new Vector3().subVectors(P[end], P[end === 0 ? 1 : end - 1]).normalize();
      const c = this.vert([P[end].x, P[end].y, P[end].z], [dir.x, dir.y, dir.z], 0.5, 0.5);
      const ring = rows[end];
      for (let s = 0; s < sides; s++) if (end === 0) this.tri(c, ring + s, ring + s + 1); else this.tri(c, ring + s + 1, ring + s);
    }
    return this;
  }

  /** Surface of revolution from a [radius, y] profile, running bottom to top on the outside. */
  lathe(profile: [number, number][], segs = 20, uRep = 1, vRep = 1, wobble?: (a: number, y: number) => number): this {
    const rows: number[] = [];
    let len = 0;
    const lens = profile.map((p, i) => (i ? (len += Math.hypot(p[0] - profile[i - 1][0], p[1] - profile[i - 1][1])) : 0));
    profile.forEach(([r, y], i) => {
      const a = profile[Math.max(0, i - 1)];
      const b = profile[Math.min(profile.length - 1, i + 1)];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const nr = (b[1] - a[1]) / l;
      const ny = -(b[0] - a[0]) / l;
      rows.push(this.count);
      for (let s = 0; s <= segs; s++) {
        const an = (s / segs) * Math.PI * 2;
        const k = wobble ? wobble(an, y) : 1;
        this.vert([Math.cos(an) * r * k, y, -Math.sin(an) * r * k], [Math.cos(an) * nr, ny, -Math.sin(an) * nr], (s / segs) * uRep, (lens[i] / (len || 1)) * vRep);
      }
    });
    for (let i = 0; i < rows.length - 1; i++) for (let s = 0; s < segs; s++) {
      const a = rows[i] + s;
      const b = rows[i + 1] + s;
      this.quad(a, a + 1, b + 1, b);
    }
    return this;
  }

  ellipsoid(rx: number, ry: number, rz: number, at: Vec = [0, 0, 0], seg = 10, rings = 7): this {
    const base = this.count;
    for (let j = 0; j <= rings; j++) for (let i = 0; i <= seg; i++) {
      const v = j / rings;
      const u = i / seg;
      const ph = v * Math.PI;
      const th = u * Math.PI * 2;
      const d: Vec = [Math.sin(ph) * Math.cos(th), Math.cos(ph), -Math.sin(ph) * Math.sin(th)];
      const n = new Vector3(d[0] / rx, d[1] / ry, d[2] / rz).normalize();
      this.vert([at[0] + d[0] * rx, at[1] + d[1] * ry, at[2] + d[2] * rz], [n.x, n.y, n.z], u, 1 - v);
    }
    for (let j = 0; j < rings; j++) for (let i = 0; i < seg; i++) {
      const a = base + j * (seg + 1) + i;
      this.quad(a, a + seg + 1, a + seg + 2, a + 1);
    }
    return this;
  }

  /** Displace every vertex, then rebuild smooth normals (welding by position). */
  displace(fn: (p: Vector3, n: Vector3) => void): this {
    for (let i = 0; i < this.pos.length; i += 3) {
      _v.set(this.pos[i], this.pos[i + 1], this.pos[i + 2]);
      _n.set(this.nor[i], this.nor[i + 1], this.nor[i + 2]);
      fn(_v, _n);
      this.pos[i] = _v.x; this.pos[i + 1] = _v.y; this.pos[i + 2] = _v.z;
    }
    return this.smoothNormals();
  }

  smoothNormals(): this {
    const acc = new Map<string, Vector3>();
    const key = (i: number): string => `${Math.round(this.pos[i * 3] * 2000)},${Math.round(this.pos[i * 3 + 1] * 2000)},${Math.round(this.pos[i * 3 + 2] * 2000)}`;
    const keys = Array.from({ length: this.count }, (_, i) => key(i));
    const a = new Vector3(), b = new Vector3(), c = new Vector3();
    for (let t = 0; t < this.idx.length; t += 3) {
      const [i, j, k] = [this.idx[t], this.idx[t + 1], this.idx[t + 2]];
      a.fromArray(this.pos, i * 3); b.fromArray(this.pos, j * 3).sub(a); c.fromArray(this.pos, k * 3).sub(a);
      b.cross(c);
      for (const q of [i, j, k]) {
        const v = acc.get(keys[q]);
        if (v) v.add(b); else acc.set(keys[q], b.clone());
      }
    }
    keys.forEach((q, i) => {
      const v = acc.get(q);
      if (!v) return;
      const l = v.length() || 1;
      this.nor[i * 3] = v.x / l; this.nor[i * 3 + 1] = v.y / l; this.nor[i * 3 + 2] = v.z / l;
    });
    return this;
  }

  build(withExtra?: string): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.nor), 3));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(this.uvs), 2));
    g.setAttribute('color', new BufferAttribute(new Float32Array(this.col), 3));
    if (withExtra) g.setAttribute(withExtra, new BufferAttribute(new Float32Array(this.ext), 4));
    g.setIndex(this.idx);
    return g;
  }
}

const _q = new Quaternion();
const _e = new Vector3();
const _s = new Vector3();
/** Matrix from position, yaw/pitch/roll (applied Y, X, Z) and scale. */
export function xf(p: Vec, ry = 0, rx = 0, rz = 0, s: number | Vec = 1): Matrix4 {
  const m = new Matrix4();
  _q.identity();
  _q.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), ry));
  _q.multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), rx));
  _q.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), rz));
  if (typeof s === 'number') _s.setScalar(s); else _s.set(...s);
  return m.compose(_e.set(...p), _q, _s);
}
