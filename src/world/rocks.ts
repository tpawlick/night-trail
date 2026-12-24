/**
 * Loose rock: the mission's boulders, each cut to the size its layout gives, and the stones that lie at the foot
 * of the walls and on the scree. All of it is split sandstone from the same cutter.
 */
import { MeshLambertNodeMaterial, type Material } from 'three/webgpu';
import type { BuildContext, Frame, Solid, TextureLibrary } from '../core/contracts';
import { ambientFor } from '../engine/env';
import { rng } from '../engine/noise';
import { T } from '../engine/tsl';
import { instanceNodes, type Placement } from '../kit/instancedField';
import { xf } from '../kit/geoKit';
import { Soup } from '../kit/soup';
import { Batch, Model, boulder } from './build';
import { STRIDE, type Dress } from './canyonGen';
import { Planting } from './floraField';

/** Stones this big stop people; smaller ones are stepped over. */
const STOPS = 0.6;

let mat: Material | null = null;
/** Many stones in one draw: the same rock as the boulders, placed by instance. */
function rockMaterial(tex: TextureLibrary): Material {
  if (mat) return mat;
  const { attribute, normalGeometry: n, texture, uv, varying, vec3, vertexColor } = T;
  const m = new MeshLambertNodeMaterial(), i = instanceNodes(), b = attribute('iB', 'vec4');
  m.name = 'stones';
  m.positionNode = i.world;
  m.normalNode = i.normal;
  const col = texture(tex.pbr('granite').map, uv()).rgb.mul(vertexColor().rgb).mul(varying(i.rnd.mul(0.4).add(0.8)));
  m.colorNode = col;
  m.emissiveNode = col.mul(ambientFor(varying(vec3(n.x.mul(b.x).add(n.z.mul(b.y)), n.y, n.z.mul(b.x).sub(n.x.mul(b.y))))));
  return (mat = m);
}

export interface Rocks { update(f: Frame, scale: number): void }

export function createRocks(ctx: BuildContext, dress: { sown: Pick<Dress['sown'], 'stone'> }): Rocks {
  const { ground, layout, root, textures } = ctx, batch = new Batch(textures), solids: Solid[] = [], r = rng(4001);
  layout.boulders.forEach((b, i) => {
    const m = new Model(), y = ground.height(b.x, b.z);
    // Widest where it meets the ground, so the ring that stops a horse is the ring one sees.
    boulder(m.g('granite'), [b.r, b.h, b.r], xf([b.x, y, b.z], r() * 6.28), 4100 + i, { seg: 24, rings: 16, cuts: 15 });
    batch.add(m, b);
    solids.push({ x: b.x, z: b.z, r: b.r * 0.93, base: y - 2, top: y + b.h * 0.86 });
  });
  batch.flush(root, 'boulders');

  const big: Placement[] = [], small: Placement[] = [], v = dress.sown.stone;
  for (let o = 0; o < v.length; o += STRIDE) {
    const x = v[o], z = v[o + 1], s = v[o + 2], rnd = v[o + 4], y = ground.height(x, z), p: Placement = { x, y, z, s, yaw: v[o + 3], tint: 0.5, rnd, variant: 0 };
    if (s < STOPS) { p.variant = Math.floor(rnd * 100) % 2; small.push(p); continue; }
    p.variant = Math.floor(rnd * 100) % 3; big.push(p);
    solids.push({ x, z, r: 0.72 * s, base: y - 2, top: y + 0.62 * s, sight: s > 1.3 });
  }
  const stone = (seed: number, seg: number, rings: number) => {
    const g = new Soup();
    boulder(g, [0.8, 0.62, 0.8], xf([0, 0.08, 0]), seed, { seg, rings, cuts: 11, tile: 1.1 });
    return g.build();
  };
  const field = new Planting(root, 'stones', 1), rock = rockMaterial(textures);
  field.add(rock, [{ geometry: [stone(51, 14, 9), stone(52, 14, 9), stone(53, 14, 9)], far: 30 }, { geometry: [stone(51, 7, 5), stone(52, 7, 5)], far: 300 }], big, { radius: 1.7, name: 'stone-big', shadow: { geometry: [stone(51, 7, 5)], far: 84 } });
  field.add(rock, [{ geometry: [stone(54, 9, 6), stone(55, 9, 6)], far: 13 }, { geometry: [stone(54, 5, 4)], far: 52 }], small, { cell: 16, radius: 0.4, name: 'stone-small' });
  ground.add(...solids);
  return { update(f, scale) { batch.update(f); field.update(f, scale); } };
}
