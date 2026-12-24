import type { QualityName, QualityPreset } from '../core/contracts';

/** Tuned on Intel Iris Xe at 1440 x 900. `high` is the default. */
export const QUALITY: Record<QualityName, QualityPreset> = {
  balanced: { label: 'Balanced', dprCap: 1, shadowSize: 1024, shadowRadius: 42, shadowEvery: 3, bloom: false, foliage: 0.65, grassCount: 14000, grassRadius: 30, particles: 900, lifeRadius: 55 },
  high: { label: 'High', dprCap: 1.25, shadowSize: 2048, shadowRadius: 52, shadowEvery: 2, bloom: true, foliage: 0.9, grassCount: 24000, grassRadius: 40, particles: 1800, lifeRadius: 80 },
  ultra: { label: 'Ultra', dprCap: 1.75, shadowSize: 4096, shadowRadius: 72, shadowEvery: 1, bloom: true, foliage: 1.4, grassCount: 52000, grassRadius: 56, particles: 4000, lifeRadius: 130 },
};
/** Buffers whose size depends on quality are allocated once for the largest preset. */
export const MAX_GRASS = QUALITY.ultra.grassCount;
export const MAX_PARTICLES = QUALITY.ultra.particles;
