/**
 * Fast containers for loading. `Soup` is a `Geo` that appends plain numbers instead of spreading small
 * arrays; `Pile` collects finished vertices straight into typed buffers, so a stone that is modelled once
 * is copied once on its way to the GPU.
 */
import { BufferAttribute, BufferGeometry, type Matrix4 } from 'three/webgpu';
import { Geo, type Vec } from './geoKit';

export class Soup extends Geo {
  private hue: Vec = [1, 1, 1];
  private more: number[] = [0, 0, 0, 0];
  override tint(hex: number | Vec): this {
    if (typeof hex !== 'number') { this.hue = hex; return this; }
    const g = new Geo().tint(hex); g.vert([0, 0, 0], [0, 1, 0]);
    this.hue = [g.col[0], g.col[1], g.col[2]];
    return this;
  }
  override extra(a = 0, b = 0, c = 0, d = 0): this { const e = this.more; e[0] = a; e[1] = b; e[2] = c; e[3] = d; return this; }
  override vert(p: Vec, n: Vec, u = 0, v = 0): number {
    const c = this.hue, e = this.more, P = this.pos, i = P.length / 3;
    P.push(p[0], p[1], p[2]); this.nor.push(n[0], n[1], n[2]); this.uvs.push(u, v); this.col.push(c[0], c[1], c[2]); this.ext.push(e[0], e[1], e[2], e[3]);
    return i;
  }
}

/** Anything that holds vertices the way a `Geo` does. */
export interface Vertices { pos: ArrayLike<number>; nor: ArrayLike<number>; uvs: ArrayLike<number>; col: ArrayLike<number>; ext?: ArrayLike<number>; idx: ArrayLike<number> }

const room = <A extends Float32Array | Uint32Array>(a: A, need: number): A => {
  if (need <= a.length) return a;
  const b = new (a.constructor as new (n: number) => A)(Math.max(need, a.length * 2, 1536));
  b.set(a);
  return b;
};

export class Pile {
  /** Vertices and indices in use; the arrays behind them are usually longer. */
  n = 0; m = 0;
  pos = new Float32Array(0); idx = new Uint32Array(0);
  private nor = new Float32Array(0); private uvs = new Float32Array(0); private col = new Float32Array(0); private ext = new Float32Array(0);

  /** `bare` piles hold positions only, `flex` ones the extra channel as well. */
  constructor(private bare = false, private flex = false) {}

  add(g: Vertices, M?: Matrix4): void {
    const k = g.pos.length / 3, v0 = this.n, i0 = this.m, P = (this.pos = room(this.pos, (v0 + k) * 3)), I = (this.idx = room(this.idx, i0 + g.idx.length));
    const src = g.pos, e = M?.elements, o = v0 * 3, L = k * 3;
    if (!e) for (let i = 0; i < L; i++) P[o + i] = src[i];
    else for (let i = 0; i < L; i += 3) {
      const x = src[i], y = src[i + 1], z = src[i + 2];
      P[o + i] = e[0] * x + e[4] * y + e[8] * z + e[12]; P[o + i + 1] = e[1] * x + e[5] * y + e[9] * z + e[13]; P[o + i + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
    }
    const flip = !!M && M.determinant() < 0, J = g.idx;
    for (let i = 0; i < J.length; i += 3) { I[i0 + i] = J[i] + v0; I[i0 + i + 1] = J[flip ? i + 2 : i + 1] + v0; I[i0 + i + 2] = J[flip ? i + 1 : i + 2] + v0; }
    this.n += k; this.m += J.length;
    if (this.bare) return;
    const N = (this.nor = room(this.nor, (v0 + k) * 3)), U = (this.uvs = room(this.uvs, (v0 + k) * 2)), C = (this.col = room(this.col, (v0 + k) * 3)), nor = g.nor, uvs = g.uvs, col = g.col;
    if (!e) for (let i = 0; i < L; i++) N[o + i] = nor[i];
    else for (let i = 0; i < L; i += 3) {
      const a = nor[i], b = nor[i + 1], c = nor[i + 2], x = e[0] * a + e[4] * b + e[8] * c, y = e[1] * a + e[5] * b + e[9] * c, z = e[2] * a + e[6] * b + e[10] * c, l = 1 / (Math.sqrt(x * x + y * y + z * z) || 1);
      N[o + i] = x * l; N[o + i + 1] = y * l; N[o + i + 2] = z * l;
    }
    for (let i = 0; i < L; i++) C[o + i] = col[i];
    for (let i = 0, q = v0 * 2; i < k * 2; i++) U[q + i] = uvs[i];
    if (this.flex) { const E = (this.ext = room(this.ext, (v0 + k) * 4)), ext = g.ext; if (ext) for (let i = 0, q = v0 * 4; i < k * 4; i++) E[q + i] = ext[i]; }
  }

  /** Append positions and triangles another pile received since (v0, i0). */
  tail(q: Pile, v0: number, i0: number): void {
    const k = q.n - v0, base = this.n - v0, m = q.m - i0;
    this.pos = room(this.pos, (this.n + k) * 3); this.idx = room(this.idx, this.m + m);
    this.pos.set(q.pos.subarray(v0 * 3, q.n * 3), this.n * 3);
    for (let i = 0; i < m; i++) this.idx[this.m + i] = q.idx[i0 + i] + base;
    this.n += k; this.m += m;
  }

  build(extra?: string): BufferGeometry {
    const g = new BufferGeometry(), n = this.n;
    g.setAttribute('position', new BufferAttribute(this.pos.slice(0, n * 3), 3));
    if (!this.bare) {
      g.setAttribute('normal', new BufferAttribute(this.nor.slice(0, n * 3), 3));
      g.setAttribute('uv', new BufferAttribute(this.uvs.slice(0, n * 2), 2));
      g.setAttribute('color', new BufferAttribute(this.col.slice(0, n * 3), 3));
      if (extra) g.setAttribute(extra, new BufferAttribute(this.ext.slice(0, n * 4), 4));
    }
    g.setIndex(new BufferAttribute(n > 65535 ? this.idx.slice(0, this.m) : Uint16Array.from(this.idx.subarray(0, this.m)), 1));
    return g;
  }
}
