/**
 * The texture library: pixels come from the workers (`texels.ts`), this file turns them into GPU
 * textures and a small set of shared materials. Everything here lives for the whole session.
 *
 * Convention: one uv unit is one repeat of a texture; `TILE[key]` gives its size in metres.
 */
import {
  ClampToEdgeWrapping, DataArrayTexture, DataTexture, DoubleSide, FrontSide, LinearFilter, LinearMipmapLinearFilter, MeshStandardNodeMaterial, NoColorSpace,
  RGBAFormat, RepeatWrapping, SRGBColorSpace, UnsignedByteType, Vector2, type Material, type Texture,
} from 'three/webgpu';
import { GROUND_LAYER, type PBRSet, type TextureKey, type TextureLibrary } from '../core/contracts';
import { ambientFor, env } from '../engine/env';
import type { GenPool } from '../engine/genPool';
import { T, type N } from '../engine/tsl';
import { GROUND_MEAN, sizeOf, type RawPBR, type TextureJob } from './texels';

export { TILE } from './texels';

function finish<X extends Texture>(t: X, name: string, srgb: boolean, aniso = 4): X {
  t.name = name;
  t.wrapS = t.wrapT = RepeatWrapping;
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = aniso;
  t.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
  return t;
}
/** A texture that knows everything but its pixels. Until `fill` it has never been marked for upload, so it goes to the GPU once. */
const blank = (name: string, w: number, h: number, srgb: boolean): DataTexture => finish(new DataTexture(null, w, h, RGBAFormat, UnsignedByteType), name, srgb);
function fill(t: DataTexture, d: Uint8Array): void {
  const { width, height } = t.image;
  if (d.length !== width * height * 4) throw new Error(`Texture "${t.name}" came back in the wrong size`);
  t.image = { data: d as Uint8Array<ArrayBuffer>, width, height };
  t.needsUpdate = true;
}

interface Look {
  /** Strength of the normal map. */
  normal?: number;
  /** Pale dust settles on its upward faces. */
  dust?: boolean;
  env?: number;
}
const LOOK: Record<TextureKey, Look> = {
  adobe: { normal: 0.9, dust: true }, fieldstone: { normal: 1, dust: true }, granite: { normal: 0.9, dust: true }, slate: { normal: 1, dust: true },
  wood: { normal: 0.9 }, bark: { normal: 1 }, thatch: { normal: 0.9 }, rope: { normal: 1 }, basket: { normal: 0.8, env: 1.1 },
  wool: { normal: 0.6 }, wovenRed: { normal: 0.6 }, wovenIndigo: { normal: 0.6 },
};

/** Colour of firelight behind a doorway. */
const HEARTH = [1.0, 0.34, 0.075] as const;

function buildMaterial(set: PBRSet, noise: Texture, key: TextureKey, double: boolean, glow: number): Material {
  const { texture, uv, vertexColor, mix, smoothstep, positionWorld, normalWorldGeometry, float, vec3 } = T;
  const L = LOOK[key];
  const m = new MeshStandardNodeMaterial({ vertexColors: true, metalness: 0, side: double ? DoubleSide : FrontSide });
  m.name = `${key}${double ? '-double' : ''}${glow ? '-glow' : ''}`;
  m.normalMap = set.normalMap;
  m.normalScale = new Vector2(L.normal ?? 1, L.normal ?? 1);
  m.envMapIntensity = L.env ?? 1;
  let col: N = texture(set.map, uv()).rgb.mul(vertexColor().rgb), rough: N = texture(set.roughnessMap, uv()).g;
  if (L.dust) {
    const n = texture(noise, positionWorld.xz.mul(0.37).add(positionWorld.y.mul(0.21))), k = smoothstep(0.62, 1.15, normalWorldGeometry.y.mul(0.62).add(n.r.mul(0.7)));
    col = mix(col, vec3(0.42, 0.29, 0.19), k.mul(0.55));
    rough = mix(rough, float(0.97), k);
  }
  m.colorNode = col;
  m.roughnessNode = rough;
  // Moonlit nights are never quite black: a starlit floor under everything, the same one the ground has.
  const floor = col.mul(ambientFor(normalWorldGeometry)).mul(env.night.mul(0.62));
  m.emissiveNode = floor;
  if (glow) {
    const flick = T.sin(env.time.mul(2.1).add(positionWorld.x.mul(1.7)).add(positionWorld.z.mul(2.3))).mul(0.12).add(T.sin(env.time.mul(5.3).add(positionWorld.x.mul(3.1))).mul(0.06)).add(0.9);
    m.emissiveNode = vec3(...HEARTH).mul(vertexColor().rgb).mul(flick).mul(glow * 2.1).add(floor);
  }
  return m;
}

/** What takes longest is started first, so the last worker is not left alone with it. */
const SLOW: readonly TextureKey[] = ['slate', 'fieldstone', 'adobe', 'granite', 'basket', 'thatch', 'bark'];

const rank = (k: TextureKey): number => (SLOW.includes(k) ? SLOW.indexOf(k) : SLOW.length);

/**
 * Every texture object exists when this returns, so materials can be built at once. The pixels are made by
 * the workers whenever nothing more urgent is queued; `ready` resolves when the last ones are in.
 */
export async function createTextureLibrary(pool: GenPool, onProgress: (p: number) => void = () => {}): Promise<TextureLibrary> {
  const keys = (Object.keys(LOOK) as TextureKey[]).sort((a, b) => rank(a) - rank(b));
  const layers = Object.keys(GROUND_LAYER).length, size = 512, plane = size * size * 4;
  const total = keys.length + layers + 1, t0 = performance.now();
  let done = 0;
  const make = <R,>(job: TextureJob, use: (r: R) => void): Promise<void> => pool.run<R>({ type: 'texture', job }, true).then((r) => { use(r); onProgress(++done / total); });

  const noise = blank('noise', 256, 256, false), puff = blank('puff', 128, 128, false);
  puff.wrapS = puff.wrapT = ClampToEdgeWrapping;
  // The terrain averages the ground layers to tint them while it builds its material, before they are painted.
  // Until then each holds a dither with the finished layer's mean.
  const earth = new Uint8Array(plane * layers);
  GROUND_MEAN.forEach((m, l) => { for (let k = 0, o = l * plane; k < size * size; k++, o += 4) { const u = (k % 97) / 97; earth[o] = m[0] + u; earth[o + 1] = m[1] + u; earth[o + 2] = m[2] + u; earth[o + 3] = 128; } });
  const ground = finish(new DataArrayTexture(earth, size, size, layers), 'ground', true);

  const library = new Map<TextureKey, PBRSet>(), work: Promise<void>[] = [];
  let missing = layers;
  const layer = (l: number, d: Uint8Array): void => { earth.set(d, l * plane); if (--missing === 0) ground.needsUpdate = true; };
  for (const l of [6, 3, 4, 7, 1, 0, 2, 5]) work.push(make<Uint8Array>({ kind: 'ground', layer: l, size }, (d) => layer(l, d)));
  for (const key of keys) {
    const [w, h] = sizeOf(key), map = blank(`${key}-map`, w, h, true), normalMap = blank(`${key}-normal`, w, h, false), roughnessMap = blank(`${key}-rough`, w / 2, h / 2, false);
    library.set(key, { map, normalMap, roughnessMap });
    work.push(make<RawPBR>({ kind: 'pbr', key }, (r) => { fill(map, r.col); fill(normalMap, r.nor); fill(roughnessMap, r.rou); }));
  }
  work.push(make<Uint8Array>({ kind: 'noise', size: 256 }, (d) => fill(noise, d)), make<Uint8Array>({ kind: 'puff', size: 128 }, (d) => fill(puff, d)));
  const ready = Promise.all(work).then(() => { performance.measure('textures', { start: t0, end: performance.now() }); });
  ready.catch(() => {}); // whoever awaits it reports it
  const mats = new Map<string, Material>();
  return {
    noise, puff, ground, ready,
    pbr: (key) => library.get(key)!,
    material(key, o = {}) {
      const id = `${key}|${o.double ? 2 : 1}|${o.emissive ?? 0}`;
      let m = mats.get(id);
      if (!m) mats.set(id, (m = buildMaterial(library.get(key)!, noise, key, !!o.double, o.emissive ?? 0)));
      return m;
    },
  };
}
