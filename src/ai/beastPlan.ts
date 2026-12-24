/**
 * The skeleton of a four-legged animal, shared by the sculptor in the worker and the rig in the game. Pure.
 * Models face +z with the ground at y 0; joints are given for the left side (+x) and mirrored.
 */
import type { V3 } from '../kit/human/bones';

export type BeastKind = 'horse' | 'dog';

export const BEAST_BONES = [
  'barrel', 'hind', 'fore', 'neck1', 'neck2', 'neck3', 'head', 'jaw', 'earL', 'earR', 'tail1', 'tail2', 'tail3',
  // Each leg: shoulder or thigh inside the body, forearm or gaskin, cannon, pastern with hoof.
  'foreL0', 'foreL1', 'foreL2', 'foreL3', 'foreR0', 'foreR1', 'foreR2', 'foreR3',
  'hindL0', 'hindL1', 'hindL2', 'hindL3', 'hindR0', 'hindR1', 'hindR2', 'hindR3',
] as const;
export const BB = Object.fromEntries(BEAST_BONES.map((n, i) => [n, i])) as Record<(typeof BEAST_BONES)[number], number>;
/** First bone of each leg, in the order used everywhere: left fore, right fore, left hind, right hind. */
export const LEG0 = [BB.foreL0, BB.foreR0, BB.hindL0, BB.hindR0] as const;
export const LEG_SIDE = [1, -1, 1, -1] as const;

export interface BeastPlan {
  /** Size against the horse: scales strides, blends and lifts. */
  u: number;
  barrel: V3; hind: V3; fore: V3;
  neck: readonly [V3, V3, V3]; head: V3;
  /** The head runs from the poll along `dir` (y, z) for `len` metres; `nrm` points out of the brow. */
  dir: readonly [number, number]; nrm: readonly [number, number]; len: number;
  ear: V3; tail: readonly [V3, V3, V3];
  /** Pivot, elbow, knee, fetlock, middle of the sole. */
  foreLeg: readonly [V3, V3, V3, V3, V3];
  /** Hip, stifle, hock, fetlock, middle of the sole. */
  hindLeg: readonly [V3, V3, V3, V3, V3];
  /** Middle of the back where a rider sits. */
  seat: V3;
}

/** A small Spanish-blooded horse, 1.42 m at the withers. */
const HORSE: BeastPlan = {
  u: 1,
  barrel: [0, 1.08, -0.05], hind: [0, 1.14, -0.42], fore: [0, 1.12, 0.3],
  neck: [[0, 1.2, 0.5], [0, 1.365, 0.655], [0, 1.535, 0.81]], head: [0, 1.665, 0.93],
  dir: [-0.643, 0.766], nrm: [0.766, 0.643], len: 0.565,
  ear: [0.046, 1.735, 0.915], tail: [[0, 1.275, -0.79], [0, 1.03, -0.925], [0, 0.76, -0.95]],
  foreLeg: [[0.13, 1.18, 0.36], [0.15, 0.83, 0.335], [0.15, 0.445, 0.365], [0.148, 0.165, 0.355], [0.148, 0, 0.405]],
  hindLeg: [[0.115, 1.17, -0.54], [0.165, 0.885, -0.36], [0.145, 0.56, -0.66], [0.143, 0.185, -0.655], [0.143, 0, -0.6]],
  seat: [0, 1.335, 0.1],
};
/** A lean camp dog, 0.56 m at the withers. */
const DOG: BeastPlan = {
  u: 0.42,
  barrel: [0, 0.42, -0.03], hind: [0, 0.455, -0.19], fore: [0, 0.44, 0.13],
  neck: [[0, 0.49, 0.205], [0, 0.555, 0.265], [0, 0.615, 0.32]], head: [0, 0.665, 0.365],
  dir: [-0.27, 0.963], nrm: [0.963, 0.27], len: 0.225,
  ear: [0.043, 0.715, 0.355], tail: [[0, 0.49, -0.315], [0, 0.46, -0.425], [0, 0.4, -0.53]],
  foreLeg: [[0.055, 0.47, 0.15], [0.062, 0.32, 0.115], [0.062, 0.165, 0.135], [0.062, 0.062, 0.125], [0.062, 0, 0.15]],
  hindLeg: [[0.05, 0.47, -0.225], [0.07, 0.345, -0.15], [0.06, 0.19, -0.3], [0.06, 0.062, -0.29], [0.06, 0, -0.262]],
  seat: [0, 0.53, 0],
};
export const PLANS: Record<BeastKind, BeastPlan> = { horse: HORSE, dog: DOG };

/** Joint of every bone in the resting pose, in the order of BEAST_BONES. */
export function bindJoints(p: BeastPlan): V3[] {
  const flip = (v: V3): V3 => [-v[0], v[1], v[2]];
  const jaw: V3 = [0, p.head[1] + p.dir[0] * p.len * 0.22 - p.nrm[0] * p.len * 0.11, p.head[2] + p.dir[1] * p.len * 0.22 - p.nrm[1] * p.len * 0.11];
  return [
    p.barrel, p.hind, p.fore, ...p.neck, p.head, jaw, p.ear, flip(p.ear), ...p.tail,
    ...p.foreLeg.slice(0, 4), ...p.foreLeg.slice(0, 4).map(flip), ...p.hindLeg.slice(0, 4), ...p.hindLeg.slice(0, 4).map(flip),
  ];
}
