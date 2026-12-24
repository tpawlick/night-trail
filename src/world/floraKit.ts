/**
 * Shared ground for every plant: how it bends and shrinks away, one opaque blade material, and helpers that
 * grow blades and stems from real geometry (so nothing shimmers). `floraField.ts` streams the instances.
 *
 * Vertex extra channel `aFlex`: x = how far it bends, y = what it is (see the two materials), z = light passing
 * through, w = distance in metres where it has shrunk away (0 never).
 */
import { DoubleSide, MeshLambertNodeMaterial, Vector3, type BufferGeometry, type Material } from 'three/webgpu';
import type { TextureLibrary } from '../core/contracts';
import { ambientFor, backlight, env, windAt } from '../engine/env';
import { T, shared, type N } from '../engine/tsl';
import { lerp } from '../engine/noise';
import { instanceNodes } from '../kit/instancedField';
import type { Geo, Vec } from '../kit/geoKit';

/** Follows `quality.foliage`; plants shrink away just inside the distance where they stop being drawn. */
export const reach: N = shared(0.9);

export interface Grown { pos: N; i: ReturnType<typeof instanceNodes>; aux: N; /** Which way the surface faces, in the world. */ up: N }
/** World position with wind, footsteps and shrinking applied. */
export function grow(tex: TextureLibrary, amp: number): Grown {
  const { attribute, vec3, smoothstep, max, cameraPosition, float, normalize, normalGeometry: n } = T;
  const i = instanceNodes(), aux = attribute('aFlex', 'vec4'), turn = attribute('iB', 'vec4');
  const dist = i.origin.sub(cameraPosition).length(), end = aux.w.mul(reach);
  const k = aux.w.greaterThan(0.5).select(smoothstep(end, end.mul(0.78), dist), float(1));
  const p = i.origin.add(i.world.sub(i.origin).mul(k));
  // Stems part around the walker's legs.
  const away = vec3(p.x.sub(env.player.x), 0, p.z.sub(env.player.z)), d = away.length();
  const push = smoothstep(1.05, 0.15, d).mul(smoothstep(1.6, 0.6, p.y.sub(env.player.y).abs())).mul(aux.x.min(1)).mul(0.42);
  const shove = normalize(away.add(vec3(0.0001, 0, 0))).mul(push).sub(vec3(0, max(push.mul(0.55), 0), 0));
  const up = vec3(n.x.mul(turn.x).add(n.z.mul(turn.y)), n.y, n.z.mul(turn.x).sub(n.x.mul(turn.y)));
  return { pos: p.add(windAt(tex.noise, p.xz, aux.x, amp)).add(shove), i, aux, up };
}

let blade: Material | null = null;
/** Grass, yucca, cactus: vertex colours only. `aFlex.y`: 0 takes the hue of its instance, -1 keeps its own colour. */
export function bladeMaterial(tex: TextureLibrary): Material {
  if (blade) return blade;
  const { vec3, mix, varying, normalize, vertexColor, texture } = T;
  const m = new MeshLambertNodeMaterial({ side: DoubleSide });
  m.name = 'flora-blade';
  const { pos, i, aux } = grow(tex, 0.8);
  m.positionNode = pos;
  const hue = varying(mix(mix(vec3(0.84, 0.94, 0.9), vec3(1.26, 1.08, 0.86), i.tint), vec3(1, 1, 1), aux.y.negate().clamp(0, 1)).mul(i.rnd.mul(0.3).add(0.85)));
  const n = varying(normalize(i.world.sub(i.origin).mul(vec3(1, 0.3, 1)).add(vec3(0, i.scale, 0))));
  // Drifting patches of light and dark keep a flat from looking sown by machine.
  const patchy = varying(texture(tex.noise, i.origin.xz.mul(0.021)).level(0).r.mul(0.6).add(0.7));
  const col = vertexColor().rgb.mul(hue).mul(patchy);
  m.colorNode = col;
  m.normalNode = i.normal;
  m.emissiveNode = col.mul(ambientFor(n)).add(col.mul(backlight(0.34)).mul(varying(aux.z)));
  return (blade = m);
}

// ---- growing things ----------------------------------------------------------------

const at = new Vector3(), fwd = new Vector3(), side = new Vector3(), nor = new Vector3();

export interface Blade {
  /** Root, compass direction it leans toward, length and widest width. */
  p: Vec; a: number; len: number; w: number;
  /** Angle from vertical at the root and at the tip, radians. */
  lean?: number; droop?: number;
  segs?: number;
  /** Width along the blade: 'grass' tapers to a point, 'leaf' swells in the middle. */
  shape?: 'grass' | 'leaf';
  /** Linear colours at root and tip. */
  c0: Vec; c1: Vec;
  flex?: number; flex0?: number; hue?: number; glow?: number;
  /** Lifts the edges into a gutter, as in yucca and agave leaves. */
  fold?: number;
  /** 0 shades like the ground, 1 like a flat ribbon. */
  crisp?: number;
}
/** One curved leaf. Its normal leans upward so a tuft shades as a whole. */
export function addBlade(g: Geo, b: Blade): void {
  const n = b.segs ?? 2, l0 = b.lean ?? 0.2, l1 = b.droop ?? 0.8, dx = Math.sin(b.a), dz = Math.cos(b.a), up = 1 - (b.crisp ?? 0.35), wide = b.shape === 'leaf';
  at.set(b.p[0], b.p[1], b.p[2]);
  side.set(dz, 0, -dx);
  let L = -1, R = -1, M = -1;
  for (let i = 0; i <= n; i++) {
    const t = i / n, q = lerp(l0, l1, t);
    if (i) at.addScaledVector(fwd, b.len / n);
    fwd.set(dx * Math.sin(q), Math.cos(q), dz * Math.sin(q));
    const w = (b.w / 2) * (wide ? Math.max(0.06, Math.sin(Math.min(1, t * 0.92 + 0.12) * Math.PI) * 1.05) : 1 - t * 0.86);
    nor.crossVectors(fwd, side).normalize(); if (nor.y < 0) nor.negate();
    nor.multiplyScalar(1 - up * 0.8); nor.x += at.x * 0.4; nor.z += at.z * 0.4; nor.y += up; nor.normalize();
    const N: Vec = [nor.x, nor.y, nor.z], f = lerp(b.flex0 ?? 0, b.flex ?? 1, t * t);
    g.tint([lerp(b.c0[0], b.c1[0], t), lerp(b.c0[1], b.c1[1], t), lerp(b.c0[2], b.c1[2], t)]).extra(f, b.hue ?? 0, b.glow ?? 1, 0);
    if (i === n) {
      const c = g.vert([at.x, at.y, at.z], N, 0.5, 1);
      if (M >= 0) { g.tri(L, M, c); g.tri(M, R, c); } else g.tri(L, R, c);
      break;
    }
    const e = (b.fold ?? 0) * w, l = g.vert([at.x - side.x * w, at.y + e, at.z - side.z * w], N, 0, t), m = b.fold ? g.vert([at.x, at.y, at.z], N, 0.5, t) : -1, r = g.vert([at.x + side.x * w, at.y + e, at.z + side.z * w], N, 1, t);
    if (i) { if (m >= 0) { g.quad(L, M, m, l); g.quad(M, R, r, m); } else g.quad(L, R, r, l); }
    L = l; R = r; M = m;
  }
}
/** Thin stem as a three-sided tube. */
export function stem(g: Geo, pts: Vec[], r: number, c: Vec, o: { flex?: number; sides?: number; hue?: number } = {}): void {
  const n0 = g.count;
  g.tint(c).extra(0, o.hue ?? 0, 0.2, 0);
  g.tube(pts, (t) => r * (1 - t * 0.45), o.sides ?? 3, 1, false);
  const y0 = pts[0][1], y1 = pts[pts.length - 1][1] - y0 || 1;
  for (let i = n0; i < g.count; i++) { const t = (g.pos[i * 3 + 1] - y0) / y1; g.ext[i * 4] = (o.flex ?? 1) * t * t; }
}

/** Set the vanishing distance on a finished plant. */
export const vanish = (g: Geo, far: number): Geo => { for (let i = 3; i < g.ext.length; i += 4) g.ext[i] = far; return g; };
export const flora = (g: Geo): BufferGeometry => g.build('aFlex');
