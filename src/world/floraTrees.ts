/**
 * Woody plants of the high Sonoran desert: juniper, pinon, mesquite, four-wing saltbush (`sage` in the code: the same silver dome), and the big cottonwoods
 * along the wash. Limbs are real tubes that reach for the lobes of the crown; leaves are cards from one small
 * atlas painted here.
 *
 * `aFlex` for this material: x bend, y kind (0 bark, 1 leaf card), z light through, w vanishing distance.
 */
import { ClampToEdgeWrapping, DataTexture, DoubleSide, LinearFilter, LinearMipmapLinearFilter, MeshLambertNodeMaterial, Quaternion, RGBAFormat, SRGBColorSpace, UnsignedByteType, Vector3, type BufferGeometry, type Material } from 'three/webgpu';
import type { TextureLibrary } from '../core/contracts';
import { ambientFor, backlight } from '../engine/env';
import { clamp, lerp, rng, smooth, type Rng } from '../engine/noise';
import { T } from '../engine/tsl';
import type { Geo, Vec } from '../kit/geoKit';
import { Soup } from '../kit/soup';
import { flora, grow, vanish } from './floraKit';

// ---- the leaf atlas -----------------------------------------------------------------

const TILE = 512, COLS = 3, ROWS = 2;
const LEAF = { juniper: 0, pinon: 1, mesquite: 2, sage: 3, cotton: 4, sprig: 5 } as const;
type LeafTile = (typeof LEAF)[keyof typeof LEAF];
/** What fills the gaps between leaves, as sRGB bytes, so that small mip levels keep the plant's colour. */
const GROUND: readonly Vec[] = [[74, 88, 62], [66, 86, 56], [104, 114, 66], [136, 146, 124], [128, 130, 74], [142, 140, 108]];

type Ctx = OffscreenCanvasRenderingContext2D;
const css = (r: number, g: number, b: number): string => `rgb(${Math.round(clamp(r) * 255)},${Math.round(clamp(g) * 255)},${Math.round(clamp(b) * 255)})`;

function leaf(c: Ctx, x: number, y: number, a: number, l: number, w: number, fill: string, vein: string | null): void {
  c.save(); c.translate(x, y); c.rotate(a);
  c.fillStyle = fill; c.beginPath(); c.moveTo(0, -l);
  c.bezierCurveTo(w, -l * 0.5, w, l * 0.35, 0, l); c.bezierCurveTo(-w, l * 0.35, -w, -l * 0.5, 0, -l); c.fill();
  if (vein) { c.strokeStyle = vein; c.lineWidth = Math.max(1, w * 0.14); c.beginPath(); c.moveTo(0, -l * 0.9); c.lineTo(0, l); c.stroke(); }
  c.restore();
}
/** Twigs running out from the middle of a tile. */
function twigs(c: Ctx, r: Rng, n: number, colour: string, width: number): void {
  const S = TILE;
  c.strokeStyle = colour; c.lineWidth = width;
  for (let i = 0; i < n; i++) { const a = (i / n) * 6.28 + r() * 0.5; c.beginPath(); c.moveTo(S / 2, S / 2); c.quadraticCurveTo(S / 2 + Math.cos(a + 0.4) * S * 0.2, S / 2 + Math.sin(a + 0.4) * S * 0.2, S / 2 + Math.cos(a) * S * 0.42, S / 2 + Math.sin(a) * S * 0.42); c.stroke(); }
}
/** A place in a ragged clump, thicker toward the middle. */
function spot(r: Rng, lobes: number): [number, number, number] {
  const a = r() * 6.28, d = Math.pow(r(), 0.58) * TILE * 0.45 * (0.66 + 0.2 * Math.sin(a * lobes + 1) + 0.14 * Math.sin(a * 13));
  return [TILE / 2 + Math.cos(a) * d, TILE / 2 + Math.sin(a) * d, a];
}

let atlas: DataTexture | null = null;
function leafAtlas(): DataTexture {
  if (atlas) return atlas;
  const W = TILE * COLS, H = TILE * ROWS, cv = new OffscreenCanvas(W, H), c = cv.getContext('2d', { willReadFrequently: true })!, r = rng(4242);
  const tile = (i: LeafTile, draw: () => void): void => { c.save(); c.translate((i % COLS) * TILE, Math.floor(i / COLS) * TILE); c.beginPath(); c.rect(6, 6, TILE - 12, TILE - 12); c.clip(); draw(); c.restore(); };
  // Later strokes lie on top, so each clump is painted from its dark heart to its lit tips.
  const lit = (i: number, n: number): number => 0.34 + (i / n) * 0.6 + r() * 0.16;
  tile(LEAF.juniper, () => {
    twigs(c, r, 9, '#40301f', 4);
    for (let i = 0, n = 420; i < n; i++) {
      // Short scaly fans, like fingers held together.
      const [x, y, a] = spot(r, 5), g = lit(i, n), turn = a + 1.57 + (r() - 0.5) * 1.6;
      for (let k = -2; k <= 2; k++) { const q = turn + k * 0.3, l = 9 + r() * 6; leaf(c, x + Math.sin(q) * l, y - Math.cos(q) * l, q, l, 2.7, css((0.35 + r() * 0.05) * g, (0.42 + r() * 0.04) * g, 0.29 * g), null); }
      if (r() < 0.12) { c.fillStyle = css(0.42 * g, 0.47 * g, 0.55 * g); c.beginPath(); c.arc(x, y, 3.6, 0, 6.3); c.fill(); }
    }
  });
  tile(LEAF.pinon, () => {
    twigs(c, r, 13, '#4a3a2a', 5);
    c.lineCap = 'round';
    for (let i = 0, n = 210; i < n; i++) {
      const [x, y, a] = spot(r, 6), g = lit(i, n);
      for (let k = 0; k < 13; k++) { const q = a + (r() - 0.5) * 2.5, l = 20 + r() * 17; c.strokeStyle = css(0.31 * g, (0.42 + r() * 0.05) * g, 0.27 * g); c.lineWidth = 2.1; c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.cos(q) * l, y + Math.sin(q) * l); c.stroke(); }
    }
  });
  tile(LEAF.mesquite, () => {
    twigs(c, r, 11, '#4b3826', 3.4);
    for (let i = 0, n = 92; i < n; i++) {
      // Each leaf is a feather of tiny leaflets.
      const [x, y, a] = spot(r, 4), g = lit(i, n), q = a + (r() - 0.5) * 1.8, l = 58 + r() * 44, dx = Math.cos(q), dy = Math.sin(q), sag = 10 + r() * 14;
      for (let k = 0; k < 17; k++) { const t = (k + 1) / 17, px = x + dx * l * t, py = y + dy * l * t + sag * t * t, w = 11 * Math.sin(t * 2.6 + 0.4); for (const s of [-1, 1]) leaf(c, px - dy * s * w * 0.6, py + dx * s * w * 0.6, q + 1.57 + s * 1.25, w, 2.3, css((0.42 + r() * 0.07) * g, 0.5 * g, 0.26 * g), null); }
    }
  });
  tile(LEAF.sage, () => {
    twigs(c, r, 15, '#6a5c4a', 3.4);
    for (let i = 0, n = 900; i < n; i++) { const [x, y] = spot(r, 5), g = lit(i, n); leaf(c, x, y, r() * 6.28, 8 + r() * 6, 2.9 + r() * 1.3, css((0.57 + r() * 0.06) * g, (0.62 + r() * 0.04) * g, 0.52 * g), 'rgba(235,240,225,.16)'); }
  });
  tile(LEAF.cotton, () => {
    twigs(c, r, 12, '#7a6c58', 4);
    for (let i = 0, n = 240; i < n; i++) { const [x, y] = spot(r, 4), g = lit(i, n), gold = r() < 0.22 ? 1 : 0, l = 16 + r() * 9; leaf(c, x, y, r() * 6.28, l, l * 0.95, css(lerp(0.5, 0.74, gold) * g, lerp(0.56, 0.6, gold) * g, 0.27 * g), 'rgba(240,235,190,.35)'); }
  });
  tile(LEAF.sprig, () => {
    for (let i = 0; i < 46; i++) {
      const a = -Math.PI / 2 + (r() - 0.5) * 1.7, len = TILE * (0.5 + r() * 0.44), x0 = TILE / 2 + (r() - 0.5) * TILE * 0.2, y0 = TILE - 4;
      c.strokeStyle = '#8a7a5e'; c.lineWidth = 2.6; c.beginPath(); c.moveTo(x0, y0); c.lineTo(x0 + Math.cos(a) * len, y0 + Math.sin(a) * len); c.stroke();
      for (let k = 5; k < 26; k++) { const t = k / 26, g = 0.55 + 0.35 * t + r() * 0.25; leaf(c, x0 + Math.cos(a) * len * t + (r() - 0.5) * 11, y0 + Math.sin(a) * len * t, a + 1.57 + (r() - 0.5) * 1.6, 7 + r() * 4, 2.6 + r(), css((0.6 + r() * 0.08) * g, 0.6 * g, 0.45 * g), null); }
    }
  });
  const img = c.getImageData(0, 0, W, H).data, out = new Uint8Array(img.length);
  // Leaf colour bleeds into the gaps so mip levels never show a dark rim; rows are flipped so v runs up within a tile.
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4, B = GROUND[Math.floor(x / TILE) + Math.floor(y / TILE) * COLS], a = img[i + 3], k = Math.min(1, (a / 255) * 1.5), o = ((H - 1 - y) * W + x) * 4;
    for (let q = 0; q < 3; q++) out[o + q] = lerp(B[q], img[i + q], k);
    out[o + 3] = a;
  }
  const t = new DataTexture(out, W, H, RGBAFormat, UnsignedByteType);
  t.colorSpace = SRGBColorSpace; t.wrapS = t.wrapT = ClampToEdgeWrapping; t.magFilter = LinearFilter; t.minFilter = LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 2; t.needsUpdate = true; t.name = 'leaves';
  return (atlas = t);
}
/** Corner of a tile: u, v in 0..1 within it. */
const uvOf = (tile: LeafTile, u: number, v: number): [number, number] => [((tile % COLS) + u) / COLS, (ROWS - 1 - Math.floor(tile / COLS) + v) / ROWS];

let mat: Material | null = null;
export function leafMaterial(tex: TextureLibrary): Material {
  if (mat) return mat;
  const { uv, vec3, mix, varying, vertexColor, smoothstep, float, texture, step, positionWorld, cameraPosition } = T;
  const m = new MeshLambertNodeMaterial({ side: DoubleSide });
  m.name = 'flora-leaf';
  const { pos, i, aux, up } = grow(tex, 0.75);
  m.positionNode = pos;
  const isLeaf = step(0.5, varying(aux.y)), L = texture(leafAtlas(), uv()), B = texture(tex.pbr('bark').map, uv());
  const hue = varying(mix(vec3(0.9, 0.98, 0.98), vec3(1.16, 1.04, 0.84), i.tint).mul(i.rnd.mul(0.24).add(0.88)));
  // Every rind here is grey-brown and furrowed; its vertex colour makes it dark or pale.
  const rind = vec3(0.2, 0.17, 0.135).mul(B.rgb.dot(vec3(0.3, 0.6, 0.1)).mul(3.4).add(0.5));
  const col = mix(rind, L.rgb.mul(hue), isLeaf).mul(vertexColor().rgb);
  m.colorNode = col;
  // Leaves thin out in the small mip levels, so far crowns accept fainter texels.
  const far = smoothstep(14, 110, positionWorld.sub(cameraPosition).length());
  m.opacityNode = mix(float(1), L.a, isLeaf);
  m.alphaTestNode = mix(float(0.46), float(0.2), far);
  // The shadow pass knows nothing of `alphaTestNode`, so it gets its own cut-out.
  m.maskShadowNode = L.a.greaterThan(0.4).or(isLeaf.lessThan(0.5));
  m.normalNode = i.normal;
  m.emissiveNode = col.mul(ambientFor(varying(up))).add(col.mul(backlight(0.2)).mul(varying(aux.z)));
  return (mat = m);
}

// ---- growing -----------------------------------------------------------------------

/** One leaf card, turned any way; `n` is the way the crown faces here, so that it shades as a mass. */
function card(g: Geo, tile: LeafTile, at: Vec, size: number, r: Rng, n: Vec): void {
  const q = new Quaternion().setFromAxisAngle(new Vector3(r() - 0.5, (r() - 0.5) * 0.35, r() - 0.5 + 1e-4).normalize(), r() * 6.28), ax = new Vector3(1, 0, 0).applyQuaternion(q), ay = new Vector3(0, 1, 0).applyQuaternion(q), h = size / 2;
  const c = (a: number, b: number): Vec => [at[0] + (ax.x * a + ay.x * b) * h, at[1] + (ax.y * a + ay.y * b) * h, at[2] + (ax.z * a + ay.z * b) * h];
  g.quad(g.vert(c(-1, -1), n, ...uvOf(tile, 0.01, 0.01)), g.vert(c(1, -1), n, ...uvOf(tile, 0.99, 0.01)), g.vert(c(1, 1), n, ...uvOf(tile, 0.99, 0.99)), g.vert(c(-1, 1), n, ...uvOf(tile, 0.01, 0.99)));
}

/** A rounded mass of leaves: centre, radius, half height. */
type Lobe = readonly [x: number, y: number, z: number, r: number, h: number];
export interface Habit {
  /** Height, thickness of the stem, and where it divides; at 0 every limb leaves the ground on its own. */
  H: number; trunk: number; fork: number;
  /** How much limbs wander, metres. */
  twist: number;
  lobes: (r: Rng) => Lobe[];
  tile: LeafTile; cards: readonly [number, number, number]; leaf: number;
  bark: Vec; tone: Vec;
  /** How far the leaves swing. */
  flex: number;
  /** Bare side branches inside each lobe; loose sprigs that stand up out of the crown. */
  branches?: number; sprigs?: number;
}

const ring = (r: Rng, n: number, f: (a: number, i: number) => Lobe): Lobe[] => { const t = r() * 6.28; return Array.from({ length: n }, (_, i) => f(t + ((i + (r() - 0.5) * 0.45) / n) * 6.2832, i)); };

/** Bushy to the ground, several twisted stems. 2.9 m tall, 3.7 m across. */
export const JUNIPER: Habit = {
  H: 2.9, trunk: 0.15, fork: 0, twist: 0.22, tile: LEAF.juniper, cards: [330, 120, 36], leaf: 0.66, bark: [0.85, 0.78, 0.7], tone: [0.95, 0.95, 0.9], flex: 0.22, branches: 2,
  lobes: (r) => [[0.1, 1.75, 0, 1.0, 1.12], ...ring(r, 5, (a, i) => [Math.cos(a) * 0.95, 0.95 + (i % 2) * 0.5 + r() * 0.2, Math.sin(a) * 0.95, 0.78 + r() * 0.14, 0.86]), ...ring(r, 4, (a) => [Math.cos(a) * 1.1, 0.5, Math.sin(a) * 1.1, 0.7, 0.55])],
};
/** Taller, on one short stem, open between its shelves. 4.6 m tall, 3 m across. */
export const PINON: Habit = {
  H: 4.6, trunk: 0.14, fork: 0.7, twist: 0.12, tile: LEAF.pinon, cards: [330, 120, 36], leaf: 0.74, bark: [0.62, 0.54, 0.47], tone: [0.88, 0.92, 0.86], flex: 0.25, branches: 2,
  lobes: (r) => [...ring(r, 4, (a) => [Math.cos(a) * 0.8, 1.45 + r() * 0.35, Math.sin(a) * 0.8, 0.74, 0.5]), ...ring(r, 3, (a) => [Math.cos(a) * 0.55, 2.4 + r() * 0.4, Math.sin(a) * 0.55, 0.72, 0.55]), [0.12, 3.4, 0.05, 0.62, 0.6], [0, 4.05, 0, 0.36, 0.55]],
};
/** Low, wide and feathery, its outer boughs hanging to the ground. 2.3 m tall, 4.4 m across. */
export const MESQUITE: Habit = {
  H: 2.3, trunk: 0.12, fork: 0, twist: 0.3, tile: LEAF.mesquite, cards: [270, 100, 32], leaf: 0.84, bark: [0.55, 0.48, 0.42], tone: [1, 1, 0.92], flex: 0.6, branches: 3,
  lobes: (r) => [[0, 1.6, 0.1, 1.05, 0.68], ...ring(r, 5, (a) => [Math.cos(a) * 1.2, 1.2 + r() * 0.35, Math.sin(a) * 1.2, 0.85, 0.62]), ...ring(r, 5, (a) => [Math.cos(a) * 1.45, 0.6, Math.sin(a) * 1.45, 0.72, 0.6])],
};
/** Silver dome on grey twigs. 0.95 m tall, 1.25 m across. */
export const SAGE: Habit = {
  H: 0.95, trunk: 0.022, fork: 0, twist: 0.06, tile: LEAF.sage, cards: [54, 17, 6], leaf: 0.36, bark: [1.1, 1.0, 0.88], tone: [1, 1, 1], flex: 0.3, sprigs: 7,
  lobes: (r) => [[0, 0.52, 0, 0.36, 0.34], ...ring(r, 5, (a) => [Math.cos(a) * 0.31, 0.32 + r() * 0.16, Math.sin(a) * 0.31, 0.26, 0.26])],
};
/** Ponderosa: a bare orange column, and far up short boughs with their needles in tufts. 23 m tall, 6 m across. */
export const PONDEROSA: Habit = {
  H: 23, trunk: 0.4, fork: 8, twist: 0.25, tile: LEAF.pinon, cards: [560, 230, 84], leaf: 1.35, bark: [1.95, 1.18, 0.72], tone: [0.86, 0.95, 0.86], flex: 0.35, branches: 2,
  lobes: (r) => [...ring(r, 4, (a, i) => [Math.cos(a) * 2, 9.4 + i * 0.9 + r() * 0.5, Math.sin(a) * 2, 1.25, 0.75]), ...ring(r, 4, (a, i) => [Math.cos(a) * 1.7, 13 + i * 0.85 + r() * 0.4, Math.sin(a) * 1.7, 1.25, 0.85]), ...ring(r, 3, (a, i) => [Math.cos(a) * 1.2, 16.6 + i * 0.8, Math.sin(a) * 1.2, 1.15, 0.9]), [0.2, 19.6, 0, 1.05, 1.1], [0, 21.7, 0, 0.6, 1.2]],
};
/** A young pine, green to the ground. 3.6 m tall. */
export const SAPLING: Habit = {
  H: 3.6, trunk: 0.05, fork: 0.3, twist: 0.05, tile: LEAF.pinon, cards: [150, 56, 20], leaf: 0.62, bark: [0.9, 0.66, 0.48], tone: [1, 1.08, 0.95], flex: 0.4, branches: 1,
  lobes: (r) => [...ring(r, 4, (a) => [Math.cos(a) * 0.45, 0.75 + r() * 0.2, Math.sin(a) * 0.45, 0.5, 0.42]), ...ring(r, 3, (a) => [Math.cos(a) * 0.3, 1.6 + r() * 0.25, Math.sin(a) * 0.3, 0.46, 0.45]), [0, 2.4, 0, 0.36, 0.5], [0, 3.1, 0, 0.2, 0.5]],
};
/** Scrub oak: a thicket of grey stems under small leathery leaves. 3 m tall, 3.4 m across. */
export const OAK: Habit = {
  H: 3, trunk: 0.09, fork: 0, twist: 0.32, tile: LEAF.cotton, cards: [310, 116, 36], leaf: 0.56, bark: [1.0, 0.92, 0.82], tone: [0.7, 0.84, 0.66], flex: 0.3, branches: 3,
  lobes: (r) => [[0, 2.1, 0, 0.9, 0.8], ...ring(r, 5, (a, i) => [Math.cos(a) * 0.9, 1.3 + (i % 2) * 0.45, Math.sin(a) * 0.9, 0.72, 0.66]), ...ring(r, 4, (a) => [Math.cos(a) * 1.05, 0.6, Math.sin(a) * 1.05, 0.55, 0.45])],
};
/** The landmark: pale furrowed trunk, great open limbs. 13 m tall, 9 m across. */
export const COTTONWOOD: Habit = {
  H: 13, trunk: 0.56, fork: 3.1, twist: 0.7, tile: LEAF.cotton, cards: [620, 250, 90], leaf: 1.25, bark: [2.3, 2.25, 2.1], tone: [1.12, 1.1, 1], flex: 0.75, branches: 5,
  lobes: (r) => [...ring(r, 5, (a, i) => [Math.cos(a) * 3.1, 6 + (i % 2) * 1.5 + r(), Math.sin(a) * 3.1, 1.75 + r() * 0.3, 1.45]), ...ring(r, 3, (a) => [Math.cos(a) * 1.7, 9.3 + r() * 0.9, Math.sin(a) * 1.7, 1.75, 1.5]), [0.3, 11.4, 0.2, 1.5, 1.5], [1.4, 4.9, -3.4, 1.15, 0.9]],
};

export function tree(seed: number, h: Habit, lod: 0 | 1 | 2, far: number): BufferGeometry {
  const r = rng(seed), g = new Soup(), lobes = h.lobes(r), mid = h.H * 0.45;
  const limb = (pts: Vec[], rad: number, end: number, sides: number): void => {
    const b = g.count, wraps = Math.max(1, Math.round((rad * 6.28) / 0.8));
    g.tint(h.bark).extra(0, 0, 0, 0);
    g.tube(pts, (t) => lerp(rad, end, t) * (rad === h.trunk ? 1 + 0.55 * Math.pow(1 - t, 5) : 1), sides, 1.1, false);
    for (let i = b; i < g.count; i++) { const y = g.pos[i * 3 + 1], k = 0.62 + 0.38 * smooth(0, 0.12 * h.H, y); g.ext[i * 4] = clamp(y / h.H - 0.2) * 0.16; g.uvs[i * 2] *= wraps; for (let q = 0; q < 3; q++) g.col[i * 3 + q] *= k; }
  };
  /** From a to b, leaving steeply and bending outward. */
  const bow = (a: Vec, b: Vec, n: number, wander: number): Vec[] => {
    const out: Vec[] = [], cx = lerp(a[0], b[0], 0.3), cy = lerp(a[1], b[1], 0.62), cz = lerp(a[2], b[2], 0.3), p = r() * 6.28, q = r() * 6.28;
    for (let i = 0; i <= n; i++) { const t = i / n, u = 1 - t, w = wander * Math.sin(t * Math.PI), f = (e: number, c: number, d: number): number => u * u * e + 2 * u * t * c + t * t * d; out.push([f(a[0], cx, b[0]) + w * Math.sin(p + t * 5), f(a[1], cy, b[1]) + w * 0.3 * Math.sin(q), f(a[2], cz, b[2]) + w * Math.sin(q + t * 5)]); }
    return out;
  };
  const one = h.fork > 0;
  if (one) limb([[0, -0.4, 0], [h.twist * 0.12, h.fork * 0.4, h.twist * 0.05], [h.twist * 0.1, h.fork * 0.75, -h.twist * 0.08], [0, h.fork + 0.05, 0]], h.trunk, h.trunk * 0.78, lod === 0 ? 11 : lod === 1 ? 7 : 5);
  lobes.forEach((L, i) => {
    // Far off only the limbs that show against the sky are worth their triangles.
    if (lod === 2 && (!one || i % 2)) return;
    const l = Math.hypot(L[0], L[2]) || 1, from: Vec = one ? [0, h.tile === LEAF.pinon ? Math.max(0.5, L[1] - 0.45) : h.fork - 0.1, 0] : [(L[0] / l) * h.trunk * 1.2, -0.15, (L[2] / l) * h.trunk * 1.2];
    const rad = h.trunk * (one ? 0.46 : 0.8), pts = bow(from, [L[0], L[1], L[2]], lod === 0 ? 6 : 3, h.twist);
    limb(pts, rad, rad * 0.35, lod === 0 ? 6 : 3);
    if (lod < 2) for (let k = 0; k < Math.ceil((h.branches ?? 0) / (lod + 1)); k++) {
      const a = r() * 6.28, up = r() * 1.3 - 0.35, e = Math.cos(up) * L[3] * 0.92;
      limb(bow(pts[pts.length - 2], [L[0] + Math.cos(a) * e, L[1] + Math.sin(up) * L[4] * 0.92, L[2] + Math.sin(a) * e], lod ? 2 : 3, h.twist * 0.4), rad * 0.36, rad * 0.1, lod ? 3 : 4);
    }
  });
  if (h.tile === LEAF.pinon) limb([[0, h.fork, 0], [0.05, h.H * 0.5, 0.03], [0, h.H * 0.9, 0]], h.trunk * 0.75, h.trunk * 0.2, lod === 0 ? 7 : 4);

  const total = lobes.reduce((s, L) => s + L[3] * L[3], 0), size = h.leaf * [1, 1.55, 2.6][lod], n = h.cards[lod];
  for (let i = 0; i < n; i++) {
    let pick = r() * total, L = lobes[0];
    for (const q of lobes) { L = q; pick -= q[3] * q[3]; if (pick <= 0) break; }
    let p: Vec = [L[0], L[1], L[2]], d: Vec = [0, 1, 0], e = 1;
    for (let t = 0; t < 6; t++) {
      const y = r() * 1.75 - 0.75, a = r() * 6.28, s = Math.sqrt(Math.max(0, 1 - y * y));
      // One in seven sits deep inside and dark, so nobody sees the moon through the middle.
      e = i % 7 ? 0.74 + r() * 0.3 : 0.3 + r() * 0.3; d = [Math.cos(a) * s, y, Math.sin(a) * s];
      p = [L[0] + d[0] * L[3] * e, L[1] + d[1] * L[4] * e, L[2] + d[2] * L[3] * e];
      if (!lobes.some((o) => o !== L && ((p[0] - o[0]) / o[3]) ** 2 + ((p[1] - o[1]) / o[4]) ** 2 + ((p[2] - o[2]) / o[3]) ** 2 < 0.4)) break;
    }
    p[1] = Math.max(p[1], size * 0.22);
    const wide = Math.max(0.3, Math.hypot(p[0], p[2])), nx = d[0] + p[0] / wide * 0.5, ny = d[1] + (p[1] - mid) / h.H + 0.3, nz = d[2] + p[2] / wide * 0.5, l = Math.hypot(nx, ny, nz) || 1;
    const k = (0.4 + 0.62 * smooth(0.35, 1, e)) * (0.74 + 0.34 * smooth(0, h.H, p[1])) * (0.84 + r() * 0.32) * [1, 1.08, 1.25][lod];
    g.tint([h.tone[0] * k, h.tone[1] * k, h.tone[2] * k]).extra(h.flex * (0.35 + 0.65 * smooth(0, h.H, p[1])) * (0.7 + 0.5 * e), 1, k, 0);
    card(g, h.tile, p, size * (0.76 + r() * 0.48), r, [nx / l, ny / l, nz / l]);
  }
  // Loose flower stalks break the outline of the sage.
  if (h.sprigs && lod < 2) for (let i = 0; i < h.sprigs / (lod + 1); i++) {
    const a = i * 1.9 + r(), sw = h.H * 0.26, hh = h.H * (0.95 + r() * 0.3), lean = 0.1 + r() * 0.5, ox = -Math.sin(a) * sw, oz = Math.cos(a) * sw, tx = Math.cos(a) * lean * hh, tz = Math.sin(a) * lean * hh, N: Vec = [Math.cos(a) * 0.5, 0.8, Math.sin(a) * 0.5];
    g.tint([0.25, 0.25, 0.25]).extra(0, 1, 0.3, 0); const A = g.vert([-ox, 0, -oz], N, ...uvOf(LEAF.sprig, 0.02, 0.02)), B = g.vert([ox, 0, oz], N, ...uvOf(LEAF.sprig, 0.98, 0.02));
    g.tint([0.95, 0.95, 0.9]).extra(0.5, 1, 1, 0); g.quad(A, B, g.vert([ox + tx, hh, oz + tz], N, ...uvOf(LEAF.sprig, 0.98, 0.97)), g.vert([-ox + tx, hh, -oz + tz], N, ...uvOf(LEAF.sprig, 0.02, 0.97)));
  }
  return flora(vanish(g, far));
}

/** A limb the flood or the wind brought down, bleached like bone. About 1.6 m long. */
export function snag(seed: number, lod: 0 | 1, far: number): BufferGeometry {
  const r = rng(seed), g = new Soup(), sides = lod ? 3 : 6;
  const grow = (from: Vec, d: Vec, len: number, rad: number, depth: number): void => {
    const pts: Vec[] = [from], n = lod ? 2 : 4;
    let [x, y, z] = from, [dx, dy, dz] = d;
    for (let i = 0; i < n; i++) {
      dx += (r() - 0.5) * 0.6; dy += (r() - 0.5) * 0.4; dz += (r() - 0.5) * 0.6;
      const l = Math.hypot(dx, dy, dz) || 1; dx /= l; dy /= l; dz /= l;
      x += (dx * len) / n; y = Math.max(rad * 0.6, y + (dy * len) / n); z += (dz * len) / n; pts.push([x, y, z]);
    }
    const k = 0.85 + r() * 0.35;
    g.tint([2.1 * k, 2.0 * k, 1.8 * k]).extra(0, 0, 0, 0);
    g.tube(pts, (t) => rad * lerp(1, 0.3, t), sides, 1.1, !lod);
    if (depth < 2) for (let i = 0; i < 3 - depth; i++) { const p = pts[Math.min(n, 1 + Math.floor(r() * n))], a = r() * 6.28; grow(p, [dx * 0.6 + Math.cos(a) * 0.8, 0.15 + r() * 0.8, dz * 0.6 + Math.sin(a) * 0.8], len * (0.35 + r() * 0.2), rad * 0.5, depth + 1); }
  };
  grow([-0.8, 0.05, 0], [1, 0.05, (r() - 0.5) * 0.5], 1.6, 0.075, 0);
  return flora(vanish(g, far));
}
