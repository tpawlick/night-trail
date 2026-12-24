/**
 * What an animal looks like: coats drawn from the undeformed body, levels of detail on one skeleton, and the things
 * people put on horses. One material serves every horse; each horse brings its own colours in `userData.hide`.
 */
import { BufferAttribute, BufferGeometry, Color, Matrix4, MeshStandardNodeMaterial, SkinnedMesh, Sphere, Vector3, Vector4, type Object3D, type Texture } from 'three/webgpu';
import { ambientFor, env } from '../engine/env';
import type { GenPool } from '../engine/genPool';
import { smooth } from '../engine/noise';
import { T, type N } from '../engine/tsl';
import { Geo, type Vec } from '../kit/geoKit';
import { BB, PLANS, type BeastKind } from './beastPlan';
import type { BeastRig } from './beastRig';
import type { BeastLod, BeastMesh } from './beasts';
import { SHADOW_LAYER } from '../world/floraField';

export interface Hide {
  coat: Color; points: Color; hair: Color;
  /** Height of the white on each leg, metres: left fore, right fore, left hind, right hind. */
  socks: Vector4;
  /** White on the face: half width in metres, how far down the head; then paint patches 0..1, stripe along the back 0..1. */
  marks: Vector4;
  /** Changing: ribs -1..1, mane and tail streaming 0..1; fixed: dapples 0..1; changing: sweat 0..1. */
  live: Vector4;
}
export interface Coat { coat: number; points: number; hair: number; socks?: [number, number, number, number]; blaze?: [number, number]; paint?: number; stripe?: number; dapple?: number }
export const makeHide = (c: Coat): Hide => ({
  coat: new Color(c.coat), points: new Color(c.points), hair: new Color(c.hair), socks: new Vector4(c.socks?.[0] ?? 0, c.socks?.[1] ?? 0, c.socks?.[2] ?? 0, c.socks?.[3] ?? 0),
  marks: new Vector4(c.blaze?.[0] ?? 0, c.blaze?.[1] ?? 0, c.paint ?? 0, c.stripe ?? 0), live: new Vector4(0, 0, c.dapple ?? 0, 0),
});

// ------------------------------------------------------------------ materials

const own = (key: keyof Hide, start: Color | Vector4): N => T.uniform(start).onObjectUpdate(({ object }: { object: Object3D }) => (object.userData.hide as Hide | undefined)?.[key]);

let horseMat: MeshStandardNodeMaterial | null = null, dogMat: MeshStandardNodeMaterial | null = null, tackMat: MeshStandardNodeMaterial | null = null;
export const hideMaterial = (kind: BeastKind, noise: Texture): MeshStandardNodeMaterial => (kind === 'horse' ? (horseMat ??= hideOf('horse', noise)) : (dogMat ??= hideOf('dog', noise)));

function hideOf(kind: BeastKind, noise: Texture): MeshStandardNodeMaterial {
  const { attribute, texture, float, vec2, vec3, mix, smoothstep, abs, max, clamp, dot, normalize, pow, sin, step, varying, positionGeometry, positionLocal, normalLocal, normalWorld } = T;
  const m = new MeshStandardNodeMaterial();
  m.name = `hide-${kind}`;
  const p = varying(positionGeometry), c = attribute('color', 'vec3'), e = attribute('ext', 'vec4'), nz = (uv: N): N => texture(noise, uv);
  const coat = own('coat', new Color(0.2, 0.1, 0.05)), points = own('points', new Color(0.02, 0.02, 0.02)), hairCol = own('hair', new Color(0.02, 0.02, 0.02)), live = own('live', new Vector4());
  const lit = c.r, back = float(1).div(max(lit, 0.05)), dark = clamp(c.g.mul(back), 0, 1), shade = clamp(c.b.mul(back), 0, 1);
  const hair = clamp(e.y, 0, 1), horn = clamp(e.z, 0, 1), bare = clamp(e.w, 0, 1), ax = abs(p.x);
  // The lie of the hair: long soft streaks, finer ones over them.
  const lay = nz(vec2(p.z.mul(1.2).add(p.x.mul(0.7)), p.y.mul(2.6))).g, fine = nz(vec2(p.z.mul(6).add(p.x.mul(4)), p.y.mul(13))).a, big = nz(vec2(p.z.mul(0.55).add(p.x), p.y.mul(0.7))).r;
  let body: N, sweat: N = float(0);
  if (kind === 'horse') {
    const socks = own('socks', new Vector4()), marks = own('marks', new Vector4());
    body = coat.mul(mix(float(1.14), float(0.84), smoothstep(0.86, 1.36, p.y))).mul(big.mul(0.36).add(0.82));
    // Rings on the grey, clearest over the quarters.
    const ring = smoothstep(0.38, 0.56, nz(vec2(p.z.mul(1.9), p.y.mul(1.9).add(p.x.mul(0.8)))).b), where = smoothstep(0.75, 0.95, p.y).mul(smoothstep(0.75, 0.3, p.z));
    body = body.mul(mix(float(1), ring.mul(0.52).add(0.52), live.z.mul(where)));
    // Paint: a few large patches with clean edges, not the same on both sides.
    const patch = smoothstep(0.47, 0.5, nz(vec2(p.z.mul(0.62).add(step(0, p.x).mul(0.37)), p.y.mul(0.55).add(0.21))).r.add(fine.sub(0.5).mul(0.05)));
    const WHITE = vec3(0.62, 0.59, 0.53);
    const u = p.y.sub(1.665).mul(-0.643).add(p.z.sub(0.93).mul(0.766)), v = p.y.sub(1.665).mul(0.766).add(p.z.sub(0.93).mul(0.643)), head = step(0.88, p.z).mul(step(1.1, p.y));
    // Dark legs, muzzle and ear tips; the stripe of the old wild colour, with bars above the knee.
    const leg = smoothstep(0.74, 0.4, p.y), muzzle = smoothstep(0.32, 0.52, u).mul(head), tips = smoothstep(1.8, 1.86, p.y).mul(head);
    const spine = smoothstep(0.026, 0.014, ax.add(fine.sub(0.5).mul(0.012))).mul(step(1.18, p.y)).mul(step(p.z, 0.5)), bars = smoothstep(0.25, 0.7, sin(p.y.mul(95).add(big.mul(9)))).mul(smoothstep(0.86, 0.74, p.y)).mul(smoothstep(0.46, 0.56, p.y));
    body = mix(body, points.mul(lay.mul(0.5).add(0.75)), clamp(max(max(leg, muzzle.mul(0.8)), max(tips, max(spine, bars.mul(0.6)).mul(marks.w))), 0, 1));
    const sock = mix(mix(socks.w, socks.z, step(0, p.x)), mix(socks.y, socks.x, step(0, p.x)), step(-0.12, p.z));
    const face = smoothstep(marks.x.add(0.0003), marks.x.mul(0.62), ax.add(lay.sub(0.5).mul(0.022)).add(smoothstep(0.1, 0.3, u).mul(0.006))).mul(smoothstep(0.035, 0.07, u)).mul(smoothstep(marks.y, marks.y.sub(0.05), u)).mul(step(0.012, v)).mul(head).mul(step(0.001, marks.x));
    const white = clamp(max(max(face, patch.mul(marks.z)), smoothstep(sock, sock.sub(0.025), p.y.add(lay.sub(0.5).mul(0.05))).mul(step(0.01, sock))), 0, 1);
    body = mix(body, WHITE.mul(big.mul(0.3).add(0.82)), white);
    // Sweat darkens neck, shoulder and flank first.
    sweat = live.w.mul(smoothstep(0.35, 0.65, big.add(smoothstep(0.7, 1.1, p.y).mul(0.35)))).toVar();
    body = body.mul(sweat.mul(0.4).oneMinus());
    body = mix(body, vec3(0.2, 0.135, 0.085), smoothstep(0.42, 0.04, p.y).mul(0.4).mul(big.add(0.3)));
  } else {
    // A dark saddle over grey-brown, pale below, on the cheeks and between the forelegs.
    const top = smoothstep(0.42, 0.53, p.y.add(big.sub(0.5).mul(0.12))).mul(smoothstep(0.42, 0.3, p.z)), under = smoothstep(0.36, 0.28, p.y).add(smoothstep(0.6, 0.55, p.y).mul(smoothstep(0.42, 0.5, p.z)));
    body = mix(coat, points, clamp(top.mul(0.8), 0, 1)).mul(lay.mul(0.5).add(0.74)).mul(shade.mul(0.7).add(0.62));
    body = mix(body, vec3(0.34, 0.27, 0.19).mul(lay.mul(0.4).add(0.75)), clamp(under, 0, 1).mul(0.55));
  }
  body = body.mul(fine.mul(0.42).add(0.79));
  let col: N = mix(body, hairCol.mul(shade.mul(1.1).add(0.42)).mul(nz(vec2(p.z.mul(14).add(p.x.mul(11)), p.y.mul(1.6))).g.mul(0.9).add(0.55)), hair);
  col = mix(col, vec3(0.105, 0.078, 0.056).mul(nz(vec2(p.x.mul(3), p.y.mul(22))).r.mul(0.8).add(0.5)), horn);
  col = mix(col, vec3(0.052, 0.042, 0.04), bare.mul(kind === 'horse' ? 0.6 : 0.8));
  col = mix(col, vec3(0.0035), dark).toVar();
  m.colorNode = max(col.mul(lit), vec3(0.0015));
  const wetEye = smoothstep(0.85, 0.98, dark);
  m.roughnessNode = mix(mix(mix(float(kind === 'horse' ? 0.6 : 0.86), float(0.36), sweat), float(0.5), hair), float(0.07), wetEye);
  m.metalnessNode = float(0);
  const view = normalize(T.cameraPosition.sub(T.positionWorld)), rim = pow(clamp(dot(normalWorld, view), 0, 1).oneMinus(), 3);
  // The starlit floor that people and walls have too, and moonlight caught in the coat's edge.
  m.emissiveNode = col.mul(lit).mul(ambientFor(normalWorld)).mul(0.55).add(col.add(0.012).mul(env.ambientSky).mul(rim).mul(0.9).mul(wetEye.oneMinus()));

  const q = positionGeometry, wave = sin(env.time.mul(2.3).add(q.z.mul(7)).add(q.y.mul(5))).mul(0.6).add(sin(env.time.mul(3.9).add(q.z.mul(15))).mul(0.4)).mul(env.gust.mul(0.6).add(0.3));
  let move: N = vec3(wave.mul(0.026).mul(e.x), live.y.mul(e.x).mul(0.06), live.y.mul(e.x).mul(-0.17).sub(wave.mul(0.01).mul(e.x)));
  if (kind === 'horse') move = move.add(normalLocal.mul(live.x.mul(0.0105).mul(smoothstep(0.42, 0.1, abs(q.z.add(0.08)))).mul(smoothstep(0.7, 0.92, q.y)).mul(smoothstep(1.36, 1.2, q.y)).mul(max(e.y, e.z).oneMinus())));
  else move = move.add(normalLocal.mul(live.x.mul(0.0065).mul(smoothstep(0.2, 0.05, abs(q.z.sub(0.02)))).mul(smoothstep(0.26, 0.34, q.y))));
  m.positionNode = positionLocal.add(move);
  return m;
}

/** Rawhide, horsehair rope, saddle leather and wool: vertex colours over a worn grain. */
export function tackMaterial(noise: Texture): MeshStandardNodeMaterial {
  if (tackMat) return tackMat;
  const { attribute, texture, vec2, max, vec3, varying, positionGeometry } = T, m = new MeshStandardNodeMaterial();
  m.name = 'tack';
  const p = varying(positionGeometry), g = texture(noise, vec2(p.x.add(p.z).mul(5), p.y.mul(7))).g.mul(0.7).add(0.62), col = attribute('color', 'vec3').mul(g).toVar();
  m.colorNode = max(col, vec3(0.002)); m.roughnessNode = g.mul(-0.25).add(1); m.metalnessNode = T.float(0);
  m.emissiveNode = col.mul(ambientFor(T.normalWorld)).mul(0.55);
  return (tackMat = m);
}

// ------------------------------------------------------------------ shapes

export type Shapes = Record<BeastLod, BufferGeometry>;
export async function beastShapes(pool: GenPool, kind: BeastKind, build = 0): Promise<Shapes> {
  const [near, mid, far] = await Promise.all((['near', 'mid', 'far'] as const).map(async (lod) => {
    const b = await pool.run<BeastMesh>({ type: 'beast', spec: { kind, lod, build } }), g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(b.position, 3)); g.setAttribute('normal', new BufferAttribute(b.normal, 3)); g.setAttribute('color', new BufferAttribute(b.color, 3));
    g.setAttribute('ext', new BufferAttribute(b.ext, 4)); g.setAttribute('skinIndex', new BufferAttribute(b.skinIndex, 4)); g.setAttribute('skinWeight', new BufferAttribute(b.skinWeight, 4));
    g.setIndex(new BufferAttribute(b.index, 1));
    return g;
  }));
  return { near, mid, far };
}

/** Which bones carry a vertex: up to two, with the share of the first. */
type Hold = (x: number, y: number, z: number, i: number) => [number, number, number];
function dressing(geo: Geo, hold: Hold): BufferGeometry {
  const n = geo.count, g = new BufferGeometry(), si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) { const [a, b, k] = hold(geo.pos[i * 3], geo.pos[i * 3 + 1], geo.pos[i * 3 + 2], i); si[i * 4] = a; si[i * 4 + 1] = b; sw[i * 4] = k; sw[i * 4 + 1] = 1 - k; }
  g.setAttribute('position', new BufferAttribute(new Float32Array(geo.pos), 3)); g.setAttribute('normal', new BufferAttribute(new Float32Array(geo.nor), 3)); g.setAttribute('color', new BufferAttribute(new Float32Array(geo.col), 3));
  g.setAttribute('skinIndex', new BufferAttribute(si, 4)); g.setAttribute('skinWeight', new BufferAttribute(sw, 4));
  g.setIndex(geo.idx);
  return g;
}
const ringOf = (n: number, at: (a: number) => Vec): Vec[] => Array.from({ length: n + 1 }, (_, i) => at((i / n) * Math.PI * 2));

/** A figure of eight of twisted rawhide round both forelegs, below the fetlocks. */
function hobble(): BufferGeometry {
  const g = new Geo().tint(0xc2a57a), y = 0.112, z = 0.372, X = 0.148;
  for (const s of [1, -1]) for (const [dy, r] of [[0.011, 0.0385], [-0.004, 0.0395], [-0.018, 0.041]]) g.tube(ringOf(14, (a) => [s * X + Math.cos(a) * r, y + dy + Math.sin(a) * 0.004, z + Math.sin(a) * r]), 0.0072, 5, 1, false);
  g.tint(0xa98a60);
  for (const k of [0, 1]) g.tube(Array.from({ length: 15 }, (_, i): Vec => { const u = i / 14, a = u * 15 + k * Math.PI; return [(0.5 - u) * 2 * (X - 0.036), y - 0.016 * Math.sin(u * Math.PI) + Math.sin(a) * 0.0075, z + Math.cos(a) * 0.0075]; }), 0.0072, 5, 1, true);
  // The knot, with two short ends.
  g.ellipsoid(0.02, 0.016, 0.017, [0.012, y - 0.014, z + 0.012], 8, 6).tube([[0.012, y - 0.02, z + 0.02], [0.024, y - 0.052, z + 0.03], [0.021, y - 0.078, z + 0.026]], 0.0048, 4);
  return dressing(g, (x) => [BB.foreL3, BB.foreR3, smooth(-X + 0.03, X - 0.03, x)]);
}

const HP = PLANS.horse;
const headAt = (x: number, u: number, v: number): Vec => [x, HP.head[1] + HP.dir[0] * u + HP.nrm[0] * v, HP.head[2] + HP.dir[1] * u + HP.nrm[1] * v];
/** Bones for a line that runs from the mouth to the rider's hand over the withers. */
const alongNeck: Hold = (_x, _y, z) => (z > 1.08 ? [BB.jaw, BB.head, 0.6] : z > 0.84 ? [BB.head, BB.neck3, smooth(0.84, 1.08, z)] : z > 0.62 ? [BB.neck2, BB.fore, smooth(0.62, 0.84, z)] : [BB.fore, BB.barrel, 0.85]);

/** Braided horsehair: two hitches round the lower jaw and one rein to the rider's left hand. */
function jawRope(): BufferGeometry {
  const g = new Geo().tint(0x9a8262);
  for (const u of [0.392, 0.405]) g.tube(ringOf(12, (a) => headAt(Math.cos(a) * 0.041, u, -0.052 + Math.sin(a) * 0.036)), 0.0062, 5, 1, false);
  g.ellipsoid(0.013, 0.011, 0.012, headAt(0.03, 0.4, -0.086), 7, 5);
  const rein: Vec[] = [headAt(0.036, 0.4, -0.084), [0.09, 1.28, 1.06], [0.125, 1.29, 0.9], [0.135, 1.36, 0.74], [0.105, 1.5, 0.6], [0.055, 1.665, 0.49], [0.035, 1.7, 0.455], [0.075, 1.63, 0.4], [0.165, 1.4, 0.33], [0.23, 1.16, 0.3]];
  g.tube(rein, (t) => 0.0068 - 0.0016 * t, 6);
  return dressing(g, alongNeck);
}

/** What a ranch hand rides on: blanket, tree covered in rawhide, broad skirts, cinch, wooden stirrups, headstall and reins. */
function saddle(): BufferGeometry {
  const g = new Geo();
  // A sheet laid over the back: `lift` off the hide at height angle `a` and place `t` from front to rear.
  const drape = (z0: number, z1: number, wide: number, nu: number, nv: number, lift: (t: number, a: number) => number, edge = 0.01): void => {
    const at = (i: number, j: number, off: number): Vec => { const t = j / nv, a = ((i / nu) * 2 - 1) * wide, z = z0 + (z1 - z0) * t, o = lift(t, a) + off; return [(0.264 + o) * Math.sin(a), 1.057 + (0.29 + o) * Math.cos(a), z]; };
    for (const face of [1, -1]) {
      const rows: number[][] = [];
      for (let j = 0; j <= nv; j++) rows.push(Array.from({ length: nu + 1 }, (_, i) => {
        const p = at(i, j, face > 0 ? 0 : -edge), q = at(Math.min(nu, i + 1), j, 0), q0 = at(Math.max(0, i - 1), j, 0), r = at(i, Math.min(nv, j + 1), 0), r0 = at(i, Math.max(0, j - 1), 0);
        const n = new Vector3(r[0] - r0[0], r[1] - r0[1], r[2] - r0[2]).cross(new Vector3(q[0] - q0[0], q[1] - q0[1], q[2] - q0[2])).normalize();
        if (n.y * Math.cos(((i / nu) * 2 - 1) * wide) + n.x * Math.sin(((i / nu) * 2 - 1) * wide) < 0) n.negate();
        n.multiplyScalar(face);
        return g.vert(p, [n.x, n.y, n.z]);
      }));
      // i runs to the left of the horse and j to its tail or head; wind so that the outside faces out.
      const flip = (z1 > z0) === (face > 0);
      for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = rows[j][i], b = rows[j][i + 1], c = rows[j + 1][i + 1], d = rows[j + 1][i]; if (flip) g.quad(a, d, c, b); else g.quad(a, b, c, d); }
    }
  };
  g.tint(0x7d3a2a); drape(-0.37, 0.33, 1.28, 18, 8, (t, a) => 0.012 + 0.004 * Math.sin(a * 9 + t * 5));
  g.tint(0xbfae8c); drape(-0.374, -0.33, 1.285, 18, 1, () => 0.0165); drape(0.29, 0.334, 1.285, 18, 1, () => 0.0165);
  g.tint(0x4a2e1a); drape(-0.29, 0.25, 1.02, 16, 8, (t, a) => 0.028 - 0.006 * Math.abs(a) + 0.004 * Math.sin(t * 9));
  // The seat rises to a fork in front and a low cantle behind.
  g.tint(0x5e3c22); drape(-0.235, 0.225, 0.62, 12, 14, (t, a) => 0.036 + 0.085 * smooth(0.22, 0, t) * (1 - 0.5 * a * a) + 0.12 * smooth(0.74, 0.98, t) * Math.cos(a * 1.6), 0.03);
  g.tint(0x3a2414).tube([[0, 1.46, 0.215], [0, 1.52, 0.235], [0, 1.545, 0.245]], 0.018, 8).ellipsoid(0.034, 0.013, 0.036, [0, 1.553, 0.248], 10, 6);
  g.tint(0x9d8560);
  for (const o of [-0.016, 0, 0.016]) g.tube(ringOf(22, (a) => [Math.sin(a) * 0.272, 1.055 + Math.cos(a) * 0.3, 0.13 + o]), 0.0085, 5, 1, false);
  for (const s of [1, -1]) {
    g.tint(0x4a2e1a).tube([[s * 0.2, 1.285, 0.03], [s * 0.292, 1.12, 0.045], [s * 0.325, 0.93, 0.06], [s * 0.335, 0.83, 0.065]], 0.014, 5);
    g.tint(0x6e5436).tube(ringOf(12, (a) => [s * 0.337 + Math.cos(a) * 0.062, 0.765 + Math.sin(a) * 0.072 * (Math.sin(a) < 0 ? 0.75 : 1), 0.068]), 0.012, 5, 1, false).box(0.12, 0.014, 0.06, [s * 0.337, 0.712, 0.068]);
    // Cheek strap and rein.
    g.tint(0x3f2817).tube([headAt(s * 0.062, 0.015, 0.075), headAt(s * 0.094, 0.1, 0.01), headAt(s * 0.088, 0.24, -0.04), headAt(s * 0.05, 0.415, -0.03)], 0.0062, 4);
    g.tube([headAt(s * 0.05, 0.415, -0.03), [s * 0.115, 1.3, 1.02], [s * 0.14, 1.38, 0.78], [s * 0.095, 1.52, 0.56], [s * 0.03, 1.665, 0.42]], 0.0056, 4);
    g.tint(0xb9b2a4).tube(ringOf(8, (a) => headAt(s * 0.054, 0.415 + Math.cos(a) * 0.021, -0.03 + Math.sin(a) * 0.021)), 0.0042, 4, 1, false);
  }
  g.tint(0x3f2817).tube(ringOf(14, (a) => headAt(Math.cos(a) * 0.079, 0.3, -0.03 + Math.sin(a) * 0.078)), 0.0062, 4, 1, false).tube([headAt(0.062, 0.015, 0.075), headAt(0, 0.04, 0.106), headAt(-0.062, 0.015, 0.075)], 0.0062, 4);
  return dressing(g, (x, y, z, i) => (z > 0.36 ? alongNeck(x, y, z, i) : [BB.barrel, BB.barrel, 1]));
}

export type TackName = 'hobble' | 'rope' | 'saddle';
const TACK: Partial<Record<TackName, BufferGeometry>> = {};
const tackShape = (name: TackName): BufferGeometry => (TACK[name] ??= name === 'hobble' ? hobble() : name === 'rope' ? jawRope() : saddle());

// ------------------------------------------------------------------ one animal

export class BeastBody {
  private meshes: SkinnedMesh[] = [];
  private shade: SkinnedMesh;
  private tack: Partial<Record<TackName, SkinnedMesh>> = {};
  private worn: Record<TackName, boolean> = { hobble: false, rope: false, saddle: false };
  lod: BeastLod | null = null;

  constructor(readonly rig: BeastRig, shapes: Shapes, readonly hide: Hide, noise: Texture, tack: readonly TackName[] = []) {
    const mat = hideMaterial(rig.kind, noise), horse = rig.kind === 'horse';
    for (const lod of ['near', 'mid', 'far'] as const) {
      const m = this.wear(new SkinnedMesh(shapes[lod], mat), horse);
      m.name = `${rig.kind}-${lod}`; m.castShadow = lod === 'mid'; m.userData.hide = hide;
      this.meshes.push(m);
    }
    // Close by, the middle shape casts the shadow of the finest one: nobody can tell, and it is a third of the work.
    this.shade = this.wear(new SkinnedMesh(shapes.mid, mat), horse);
    this.shade.name = `${rig.kind}-shadow`; this.shade.castShadow = true; this.shade.layers.set(SHADOW_LAYER); this.shade.userData.hide = hide;
    for (const name of tack) { const m = this.wear(new SkinnedMesh(tackShape(name), tackMaterial(noise)), horse); m.name = `tack-${name}`; m.castShadow = name === 'saddle'; this.tack[name] = m; }
  }
  private wear(m: SkinnedMesh, horse: boolean): SkinnedMesh {
    m.bindMode = 'detached'; m.bind(this.rig.skeleton, new Matrix4());
    m.boundingSphere = horse ? new Sphere(new Vector3(0, 1, 0.1), 1.75) : new Sphere(new Vector3(0, 0.35, 0), 0.85);
    m.receiveShadow = true; m.visible = false;
    this.rig.root.add(m);
    return m;
  }

  /** Put something on the horse or take it off. */
  put(name: TackName, on: boolean): void { this.worn[name] = on; this.dress(); }
  private dress(): void {
    const { tack, worn, lod } = this, seen = lod !== null && lod !== 'far';
    if (tack.hobble) tack.hobble.visible = seen && worn.hobble;
    if (tack.rope) tack.rope.visible = seen && worn.rope;
    if (tack.saddle) tack.saddle.visible = lod !== null && worn.saddle;
  }
  show(lod: BeastLod | null): void {
    if (lod === this.lod) return;
    this.lod = lod;
    this.meshes[0].visible = lod === 'near'; this.meshes[1].visible = lod === 'mid'; this.meshes[2].visible = lod === 'far';
    this.shade.visible = lod === 'near';
    this.dress();
  }
}
