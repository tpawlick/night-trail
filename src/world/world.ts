/** The night's stage, put together: land, rocks, camp, plants, fire and air. */
import type { Vector3 } from 'three/webgpu';
import type { BuildContext, World } from '../core/contracts';
import { env } from '../engine/env';
import { createAir } from './air';
import { createCamp } from './camp';
import { createLand } from './canyonLand';
import { createFire } from './fire';
import { createPlants } from './plants';
import { createRocks } from './rocks';

export const createWorld = async (ctx: BuildContext): Promise<World & { /** Point the shared ground at this country. */ wear(): void }> => {
  const { ground } = ctx;
  // The land comes first: everything else asks it how high it lies.
  const land = await createLand(ctx);
  ground.setLand(land.query);
  ground.add(...land.fence);
  await ctx.breathe();
  const rocks = createRocks(ctx, land.dress);
  await ctx.breathe();
  const camp = await createCamp(ctx);
  await ctx.breathe();
  const plants = await createPlants(ctx, land.dress), fire = createFire(ctx), air = createAir(ctx);
  let foliage = ctx.quality.foliage;
  await ctx.breathe();

  return {
    gate: camp.gate, fire: fire.fire, wear: land.wear,
    update(f) {
      // Grass parts round whoever is being played.
      (env.player.value as Vector3).copy(f.player.pos);
      land.update(f); rocks.update(f, foliage); camp.update(f); plants.update(f); fire.update(f); air.update(f);
    },
    reset() { camp.reset(); fire.reset(); air.reset(); },
    setQuality(q) { foliage = q.foliage; land.setQuality(q); plants.setQuality(q); air.setQuality(q); },
  };
};
