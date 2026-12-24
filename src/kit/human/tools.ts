import { rng } from '../../engine/noise';
import { Geo, xf, type Vec } from '../geoKit';

/**
 * What hands hold and backs carry. Hand-held things are built round the palm with their long axis on +z, toward the
 * thumb, or along `P.tool` when a pose aims them. The left hand's frame has +y running up the forearm.
 */
const WOOD = 0x6e4d2f, PALE = 0x9a7c52, HIDE = 0x8a6540, RAW = 0xb59a6c, DARK = 0x3a281b, STONE = 0x6f6a62, IRON = 0x9a9a98, SINEW = 0xc9b58c, PITCH = 0x5a2f17, FEATHER = 0x7a6f62;

/** A cord wound round something at `z`. */
const wrap = (g: Geo, z: number, r: number, turns: number, c: number, w = 0.005): Geo => { for (let i = 0; i < turns; i++) g.tint(c).tube([[0, 0, z + i * w], [0, 0, z + i * w + w * 0.82]], r + (i % 2) * 0.0007, 8, 1, false); return g; };

// PENDING KEEPER REVIEW: arrows, bow, quiver, water jug and club, from printed descriptions. The jug stays plain: painted shoulders belonged to one clan.
/** Cane shaft with a hardwood foreshaft, three feathers, sinew at every joint. The nock is at z = 0, the point at 0.76. */
export function arrowShape(detail = 1): Geo {
  const g = new Geo().tint(PALE).tube([[0, 0, 0], [0, 0, 0.56]], 0.0042, 5 + detail).tint(WOOD).tube([[0, 0, 0.55], [0, 0, 0.725]], 0.0033, 5);
  g.tint(0x4a4640).add(new Geo().tint(0x4a4640).ellipsoid(0.0085, 0.0018, 0.021, [0, 0, 0], 6, 4), xf([0, 0, 0.738]));
  for (const z of [0.012, 0.16, 0.548, 0.712]) g.tint(SINEW).tube([[0, 0, z], [0, 0, z + 0.012]], 0.0052, 6);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), at = (r: number, z: number): Vec => [c * r, s * r, z], n: Vec = [-s, c, 0], m: Vec = [s, -c, 0];
    g.tint(i ? FEATHER : 0xb9ab96);
    for (const [q, flip] of [[n, false], [m, true]] as const) {
      const v = [at(0.004, 0.028), at(0.0165, 0.042), at(0.015, 0.135), at(0.004, 0.158)].map((p) => g.vert(p, q));
      if (flip) g.quad(v[3], v[2], v[1], v[0]); else g.quad(v[0], v[1], v[2], v[3]);
    }
  }
  return g;
}

/** Points along one limb, belly toward +y. `pull` 0 strung and at rest .. 1 fully drawn. */
function limb(side: 1 | -1, pull: number): Vec[] {
  const out: Vec[] = [];
  for (let i = 0; i <= 9; i++) {
    const t = i / 9, reach = 0.64 - pull * 0.13;
    // Set back a little at the grip, sweeping toward the archer, the tips turned away again.
    out.push([0, -0.018 + (0.115 + pull * 0.17) * Math.pow(t, 1.75) - 0.02 * Math.pow(t, 6), side * (0.03 + (reach - 0.03) * t)]);
  }
  return out;
}
const TIP = (pull: number): number => limb(1, pull)[9][1];
/** Short wooden bow backed with sinew, about 1.3 m strung. `string` false leaves it off, for the drawn one whose string runs to the other hand. */
function bow(pull: number, string: boolean): Geo {
  const g = new Geo();
  for (const s of [1, -1] as const) {
    const P = limb(s, pull);
    g.tint(WOOD).tube(P, (t) => 0.0125 - t * 0.0065, 7).tint(SINEW).tube(P.map(([x, y, z]) => [x, y - 0.006, z] as Vec), (t) => 0.0088 - t * 0.0046, 6);
    g.tint(DARK).tube([P[8], P[9]], 0.0078, 6);
  }
  wrap(g, -0.045, 0.0165, 14, HIDE, 0.0065);
  if (string) g.tint(SINEW).tube([[0, TIP(0), 0.63], [0, TIP(0), -0.63]], 0.0016, 4);
  return g;
}

/** The back kit in the pieces that move apart: `chest` rides with the ribs, `body` stretches along the trunk, `hips` hangs from the belt. */
export function kitParts(): { geo: Geo; on: 'chest' | 'body' | 'hips' }[] {
    const g = new Geo(), straps = new Geo(), rope = new Geo(), r = rng(31);

    // Tus: round-shouldered, a waist where the strap sits, a flaring neck, a grass stopper.
    const jug = new Geo().tint(PITCH).lathe([[0.001, -0.118], [0.05, -0.114], [0.088, -0.078], [0.101, -0.028], [0.092, 0.018], [0.068, 0.044], [0.046, 0.066], [0.04, 0.082], [0.052, 0.104], [0.049, 0.106], [0.03, 0.094]], 18, 1, 1, (a, y) => 1 + 0.012 * Math.sin(a * 9 + y * 60) + 0.01 * Math.sin(y * 170));
    jug.tint(0x8a7a4c).ellipsoid(0.034, 0.03, 0.034, [0, 0.104, 0], 8, 6);
    for (const s of [1, -1]) jug.tint(HIDE).tube([[s * 0.088, 0.02, 0.02], [s * 0.112, 0.045, 0.012], [s * 0.072, 0.056, 0.018]], 0.0062, 5);
    g.add(jug, xf([0.045, 1.075, -0.205], 0.35, 0.1, -0.12));
    straps.tint(HIDE).tube([[0.115, 1.115, -0.175], [0.16, 1.28, -0.15], [0.135, 1.44, -0.085], [0.085, 1.492, 0.0], [0.03, 1.42, 0.098], [-0.05, 1.27, 0.135], [-0.13, 1.12, 0.1], [-0.165, 1.04, 0.0], [-0.1, 1.05, -0.13], [-0.03, 1.07, -0.17]], 0.0085, 6);
    // Quiver and bow case, sewn together, slung from the left hip to the right shoulder.
    const q = new Geo().tint(0x7c5a38).tube([[0, -0.3, 0], [0, 0.0, 0], [0, 0.3, 0.004]], (t) => 0.037 + t * 0.013, 11).tint(0x5d4026).tube([[0, 0.285, 0.004], [0, 0.315, 0.004]], 0.0535, 11);
    q.tint(0x86623e).tube([[0.062, -0.42, -0.012], [0.062, 0.1, -0.012], [0.062, 0.36, -0.01]], (t) => 0.019 + t * 0.006, 8);
    for (let i = 0; i < 8; i++) { const a = r() * 6.28, d = Math.sqrt(r()) * 0.03; q.add(arrowShape(0), xf([Math.cos(a) * d, 0.36 + r() * 0.05, Math.sin(a) * d * 0.8], r() * 6, Math.PI / 2 + (r() - 0.5) * 0.08, (r() - 0.5) * 0.1)); }
    for (let i = 0; i < 9; i++) q.tint(0x7c5a38).tube([[-0.03 + i * 0.0075, -0.3, 0.012], [-0.036 + i * 0.009, -0.37 - (i % 3) * 0.018, 0.014]], 0.0022, 4);
    g.add(q, xf([-0.055, 1.27, -0.2], 0, 0.1, 0.62));
    straps.tint(0x5d4026).tube([[-0.19, 1.44, -0.15], [-0.15, 1.5, -0.03], [-0.09, 1.43, 0.095], [0.02, 1.27, 0.14], [0.12, 1.12, 0.105], [0.165, 1.08, 0.0], [0.13, 1.1, -0.13]], 0.0095, 6);
    // Rope at the belt.
    for (let k = 0; k < 3; k++) rope.tint(k % 2 ? HIDE : RAW).tube(Array.from({ length: 13 }, (_, i) => { const a = (i / 12) * Math.PI * 2; return [0.178 + 0.008 * k + Math.abs(Math.sin(a)) * 0.012, 0.93 + Math.cos(a) * 0.08, -0.05 + Math.sin(a) * 0.05] as Vec; }), 0.0055, 5, 1, false);
    return [{ geo: g, on: 'chest' }, { geo: straps, on: 'body' }, { geo: rope, on: 'hips' }];
}

export const TOOLS = {
  /** Trade knife: iron blade, wooden grip bound with rawhide. */
  knife: () => {
    const g = wrap(new Geo().tint(WOOD).tube([[0, 0, -0.05], [0, 0, 0.055]], 0.0125, 8), -0.03, 0.0135, 6, RAW, 0.007);
    g.extra(1).tint(IRON);
    const b = new Geo().extra(1).tint(IRON).ellipsoid(0.0022, 0.0145, 0.098, [0, -0.002, 0.135], 6, 10);
    b.displace((p) => { if (p.z > 0.15) p.y += (p.z - 0.15) * 0.16; });
    return g.add(b).extra(0);
  },
  /** Round stone sewn into rawhide on a wooden handle, with a wrist loop. */
  club: () => {
    const g = new Geo().tint(WOOD).tube([[0, 0, -0.2], [0, 0.002, 0.05], [0, 0, 0.26]], 0.0125, 8);
    g.tint(RAW).ellipsoid(0.043, 0.041, 0.05, [0, 0, 0.32], 12, 9).tint(STONE).ellipsoid(0.034, 0.045, 0.034, [0, 0, 0.325], 10, 7);
    g.tint(RAW).tube([[0, 0, 0.12], [0, 0, 0.29]], (t) => 0.0145 + t * 0.006, 8);
    for (let i = 0; i < 6; i++) g.tint(SINEW).tube([[0.02, 0.0, 0.14 + i * 0.024], [0.0, 0.0185 + i * 0.0012, 0.15 + i * 0.024]], 0.0014, 4);
    return g.tint(HIDE).tube([[0, 0, -0.19], [0.03, -0.02, -0.25], [0.0, -0.045, -0.3], [-0.03, -0.02, -0.25], [0, 0, -0.19]], 0.0035, 5);
  },
  /** Held in the left hand. */
  bow: () => bow(0, true),
  bowDrawn: () => bow(1, false),
  /** On the string, nock at the fingers of the right hand. */
  arrow: () => arrowShape(1),
  /** Smooth-bore musket, long as a man's chest is high. Grip behind the lock at the origin. */
  gun: () => {
    const g = new Geo().tint(WOOD).tube([[0, -0.075, -0.42], [0, -0.05, -0.22], [0, -0.012, -0.06], [0, 0, 0.05], [0, 0.004, 0.72]], (t) => (t < 0.3 ? 0.032 - t * 0.04 : 0.02 - (t - 0.3) * 0.007), 8);
    g.add(new Geo().tint(WOOD).ellipsoid(0.021, 0.058, 0.085, [0, -0.072, -0.4], 8, 7));
    g.extra(1).tint(0x6e6c68).tube([[0, 0.022, 0.03], [0, 0.022, 0.98]], (t) => 0.0135 - t * 0.0035, 9);
    g.tint(0x8f7a4a); for (const z of [0.3, 0.52, 0.7]) g.tube([[0, 0.008, z], [0, 0.008, z + 0.018]], 0.0215, 9);
    g.tint(IRON).box(0.008, 0.026, 0.1, [-0.021, 0.006, 0.0]).tube([[-0.024, 0.014, -0.015], [-0.026, 0.05, -0.03], [-0.026, 0.056, -0.008]], 0.0055, 5).tube([[0, -0.018, 0.03], [0, -0.045, 0.01], [0, -0.03, -0.03]], 0.0032, 5);
    return g.extra(0).tint(HIDE).tube([[0, -0.07, -0.3], [0, -0.14, 0.1], [0, -0.03, 0.6]], 0.006, 4);
  },
  /** Ranch lance: a pole with an iron head, used from horseback on cattle and thieves alike. */
  lance: () => {
    const g = new Geo().tint(PALE).tube([[0, 0, -1.15], [0.006, 0, -0.2], [0, 0, 1.15]], (t) => 0.0165 - t * 0.003, 7);
    g.extra(1).tint(IRON).tube([[0, 0, 1.12], [0, 0, 1.2]], 0.0155, 7).add(new Geo().extra(1).tint(IRON).ellipsoid(0.017, 0.004, 0.105, [0, 0, 1.29], 7, 6)).extra(0);
    return wrap(g, -0.06, 0.019, 10, HIDE, 0.011);
  },
  /** Coiled rawhide rope with a hanging tail. */
  rope: () => {
    const g = new Geo();
    for (let k = 0; k < 4; k++) g.tint(k % 2 ? HIDE : RAW).tube(Array.from({ length: 15 }, (_, i) => { const a = (i / 14) * Math.PI * 2; return [0.009 * (k - 1.5), -0.08 + Math.cos(a) * (0.088 + k * 0.005), Math.sin(a) * 0.056] as Vec; }), 0.0056, 5, 1, false);
    return g.tint(RAW).tube([[0, 0, -0.02], [0.01, -0.12, -0.05], [0, -0.28, -0.04], [0.012, -0.4, -0.06]], 0.0055, 5);
  },
  /**
   * What a raider travels with, modelled in body space: a tus, the pitched basketry water jug, on a carrying strap;
   * a hide quiver of arrows beside the empty bow case; a coil of rawhide rope at the belt.
   */
  kit: () => { const g = new Geo(); for (const part of kitParts()) g.add(part.geo); return g; },
  /** The bow while it rides on the back, in body space: string to the spine, through the case. */
  bowSlung: () => new Geo().add(bow(0, true), xf([-0.115, 1.3, -0.235], 0, 0, 0).multiply(xf([0, 0, 0], Math.PI / 2 - 0.0, 0, 0)).multiply(xf([0, 0, 0], 0, -(Math.PI / 2 - 0.62), 0))),
} satisfies Record<string, () => Geo>;
export type ToolName = keyof typeof TOOLS;
/** Things that come and go in the hands: `Human.wield`. */
export type PropName = 'knife' | 'club' | 'bow' | 'arrow' | 'gun' | 'lance' | 'rope';

/** The string of a drawn bow: from tip to fingers to tip. Points are given per bone; see `Human`. */
export const stringTips = (): [Vec, Vec] => [[0, TIP(1), 0.5], [0, TIP(1), -0.5]];

/** Low crown, broad brim, in body space on the head. */
export function hat(color: number, straw: boolean): Geo {
  const g = new Geo().tint(color).lathe([[0.232, 1.722], [0.2, 1.712], [0.15, 1.71], [0.106, 1.716], [0.1, 1.735], [0.096, 1.775], [0.084, 1.806], [0.05, 1.822], [0.001, 1.824]], 26, 1, 1, (a, y) => (y < 1.73 ? 1 + 0.035 * Math.cos(a * 2) + 0.012 * Math.sin(a * 5) : 1));
  const top = g.idx.length;
  g.lathe([[0.001, 1.716], [0.104, 1.708], [0.15, 1.703], [0.2, 1.705], [0.232, 1.722]], 26, 1, 1, (a) => 1 + 0.035 * Math.cos(a * 2) + 0.012 * Math.sin(a * 5));
  // The lathe above faces up; its underside must face down.
  for (let i = top; i < g.idx.length; i += 3) { const t = g.idx[i + 1]; g.idx[i + 1] = g.idx[i + 2]; g.idx[i + 2] = t; }
  g.displace((p) => { const r = Math.hypot(p.x, p.z); if (r > 0.12) p.y += (r - 0.12) ** 2 * 1.2; p.z -= 0.012; });
  g.tint(straw ? 0x6a3a26 : 0x2c2018).tube(Array.from({ length: 21 }, (_, i) => { const a = (i / 20) * Math.PI * 2; return [Math.cos(a) * 0.1, 1.732, Math.sin(a) * 0.1 - 0.012] as Vec; }), 0.0075, 6, 1, false);
  return g;
}
