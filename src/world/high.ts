/** The high country, put together like the ranch's valley: land, rocks, plants, and one small fire that the raiders have yet to make. */
import { Group, Vector3 } from 'three/webgpu';
import type { BuildContext, CampFire, GateHandle, World } from '../core/contracts';
import { env } from '../engine/env';
import { RIDE, STREAM, STREAM_HALF } from '../ride/route';
import { createLand, thread, type LandPlan } from './canyonLand';
import { Line } from './canyonShape';
import { HIGH } from '../ride/route';
import type { HighDress } from './highGen';
import { createHighPlants } from './highPlants';
import { MOON } from './nightSky';
import { createRocks } from './rocks';

const PLAN: LandPlan = {
  grid: HIGH, high: true, mesas: { y: -52, z: 300, great: false },
  height: (from, to) => ({ type: 'high', job: { kind: 'height', from, to } }), dress: (h, edge) => ({ type: 'high', job: { kind: 'dress', moon: MOON.toArray(), h, edge } }),
  beyond: (rings) => ({ type: 'high', job: { kind: 'beyond', rings, step: 4 } }),
  water: (q, noise) => { const w = thread(new Line(STREAM, 2), q, noise, STREAM_HALF + 0.3, 0.3, (z) => z > 213 && z < 399); w.name = 'stream'; return [w]; },
};

export interface HighWorld extends World { readonly root: Group; /** Point the shared ground at this country. */ wear(): void }

/** `step` is told how far along it is, 0..1. */
export async function createHigh(base: BuildContext, step: (k: number) => void): Promise<HighWorld> {
  const root = new Group(), ctx: BuildContext = { ...base, root, layout: RIDE }, { ground } = ctx;
  root.name = 'high'; root.visible = false;
  base.scene.add(root);
  const land = await createLand(ctx, PLAN), dress = land.dress as unknown as HighDress;
  step(0.55);
  ground.setLand(land.query);
  ground.add(...land.fence);
  await ctx.breathe();
  const rocks = createRocks(ctx, dress);
  step(0.65);
  await ctx.breathe();
  const plants = await createHighPlants(ctx, dress);
  step(0.9);
  let foliage = ctx.quality.foliage;
  const gate: GateHandle = { x: 0, z: -9000, yaw: 0, open: 1 }, fire: CampFire = { x: 0, y: -500, z: -9000, level: 0, glow: 0 };
  return {
    root, gate, fire, wear: land.wear,
    update(f) { (env.player.value as Vector3).copy(f.player.pos); land.update(f); rocks.update(f, foliage); plants.update(f); },
    reset() { gate.open = 1; },
    setQuality(q) { foliage = q.foliage; land.setQuality(q); plants.setQuality(q); },
  };
}
