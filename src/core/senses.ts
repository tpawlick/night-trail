/**
 * What eyes, ears and noses can tell on a night like this. Pure rules shared by guards, dog, companions and the
 * interface, so the ring on the screen and the man by the fire never disagree. All balancing of stealth lives here.
 */
import { clamp, smooth } from '../engine/noise';
import type { CampFire, PlayerState, Stance, Surface, WindState } from './contracts';

/** How much each kind of ground adds to a footfall. */
export const LOUD: Record<Surface, number> = { sand: 0.55, dirt: 1, grass: 0.8, brush: 1.5, scree: 2.5, rock: 0.75, water: 1.6 };

/** How far a person on foot is heard, metres. */
export function footNoise(stance: Stance, speed: number, surface: Surface): number {
  if (speed < 0.15) return 0;
  const base = stance === 'crouch' ? 1.2 + speed * 1.15 : speed < 3.2 ? 3 + speed * 2.1 : 14 + (speed - 3.2) * 4.6;
  return base * LOUD[surface];
}
export type NoiseLevel = 'SILENT' | 'SOFT' | 'LOUD';
export const noiseLevel = (m: number): NoiseLevel => (m < 5 ? 'SILENT' : m < 13 ? 'SOFT' : 'LOUD');

/** Light on a body at a place: 0.4 under cloud, 1 in the moon, above 2 close to the fire. */
export function lightAt(x: number, z: number, moon: number, fire: CampFire): number {
  const d = Math.hypot(x - fire.x, z - fire.z);
  return 0.12 + 0.88 * moon + 1.7 * fire.level * smooth(fire.glow * 1.25, fire.glow * 0.25, d);
}

/** How much of a person there is to see. */
export function exposure(p: Pick<PlayerState, 'stance' | 'speed' | 'still'>, light: number, cover: number): number {
  const size = p.stance === 'crouch' ? 0.46 : p.stance === 'mounted' ? 1.45 : 1;
  const move = 0.55 + 0.45 * clamp(p.speed / 2.4) + (p.still > 1.5 ? -0.12 : 0);
  // Brush only hides someone who gets down into it.
  const hidden = cover * (p.stance === 'crouch' ? 0.86 : p.stance === 'stand' ? 0.34 : 0.12);
  return size * move * light * (1 - hidden);
}

/**
 * How fast a watcher grows sure of what he sees, per second (0: cannot see it). `reach` is how far he makes out a
 * man standing in moonlight; `off` is the angle from where he looks; `open` comes from `Ground.sees`.
 */
export function sightRate(distance: number, reach: number, off: number, halfAngle: number, exposed: number, open: number): number {
  const r = reach * exposed;
  if (open <= 0 || distance >= r) return 0;
  const edge = smooth(halfAngle * 1.25, halfAngle * 0.75, Math.abs(off));
  if (edge <= 0) return distance < 1.6 ? 1.2 : 0; // a hand's breadth behind him he feels someone there
  const near = 1 - distance / r;
  return edge * open * (0.16 + 1.9 * near * near);
}

/** 0..1 how clearly a sound that carries `range` metres is heard at `distance`; `ears` 1 for a waking man, 1.7 for a dog. */
export const heard = (range: number, distance: number, ears = 1): number => clamp(1 - distance / Math.max(0.01, range * ears));

/** 0..1 scent of a body at `src` for a nose at `dog`. It drifts with the wind in a widening cone. */
export function scent(src: { x: number; z: number }, dog: { x: number; z: number }, w: WindState): number {
  const dx = dog.x - src.x, dz = dog.z - src.z, d = Math.hypot(dx, dz);
  if (d < 2.4) return 1;
  const carry = SCENT_REACH * smooth(0.35, 1.6, w.speed);
  if (d > carry) return 0;
  const along = (dx * w.x + dz * w.z) / d; // 1 when the dog stands straight downwind
  return smooth(SCENT_EDGE, 0.97, along) * (1 - d / carry) ** 0.7;
}
export const SCENT_REACH = 40;
/** Cosine of the half angle at which a trace is left: about 32 degrees. */
export const SCENT_EDGE = 0.85;
