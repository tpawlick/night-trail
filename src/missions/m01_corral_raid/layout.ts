/** Mission 01, "Quiet Corral": where everything stands. West is +x, north is +z. Pure data. */
import { rng } from '../../engine/noise';
import type { MissionLayout, NightPlan } from '../../core/contracts';

const deg = (d: number): number => (d * Math.PI) / 180;

export const LAYOUT: MissionLayout = {
  bounds: { minX: -130, maxX: 130, minZ: -135, maxZ: 335 },
  // A bench of rock on the west side, ten metres above the camp. Yaw +90 degrees looks east, along -x.
  start: { x: 86, z: -26, yaw: deg(96) },
  crewStart: { veteran: { x: 83.5, z: -22.5, yaw: deg(100) }, youth: { x: 88, z: -29.5, yaw: deg(88) } },
  corral: { x: 0, z: -36, rx: 14, rz: 11, gate: { x: 4, z: -25.4, yaw: 0, width: 3.4 }, trough: { x: -8, z: -40, yaw: deg(60) } },
  horses: [
    { x: 3.5, z: -33, yaw: deg(20) }, // the bay mare, near the gate
    { x: -5.5, z: -31.5, yaw: deg(-70) },
    { x: 7.5, z: -40, yaw: deg(150) },
    { x: -3, z: -42.5, yaw: deg(-130) },
  ],
  ponies: [{ x: -9, z: 93, yaw: deg(30) }, { x: -12.5, z: 90.5, yaw: deg(-15) }],
  fire: { x: -15, z: -20 },
  house: { x: -31, z: -40, yaw: deg(90) },
  ramada: { x: -25, z: -30, yaw: deg(60) },
  cart: { x: -26, z: -13, yaw: deg(35) },
  sentries: {
    fireside: { x: -16.4, z: -21.6, yaw: deg(-40) },
    rounds: [
      { x: 22, z: -37, wait: 4, yaw: deg(-90) }, { x: 18.5, z: -17, wait: 0 }, { x: 5, z: -13, wait: 6, yaw: 0 }, { x: -11.5, z: -16.5, wait: 13, yaw: deg(150) },
      { x: -30, z: -22, wait: 0 }, { x: -39, z: -46, wait: 5, yaw: deg(90) }, { x: -17, z: -58, wait: 0 }, { x: 7, z: -58, wait: 7, yaw: deg(180) }, { x: 21, z: -50, wait: 0 },
    ],
  },
  dog: [
    { x: -12.5, z: -23.5, wait: 24 }, { x: 7, z: -19.5, wait: 9 }, { x: 19.5, z: -31, wait: 8 }, { x: 11, z: -53, wait: 13 }, { x: -13, z: -53, wait: 8 }, { x: -23, z: -34, wait: 15 },
  ],
  road: [{ x: -6, z: -128 }, { x: -2, z: -104 }, { x: -12, z: -80 }, { x: -22, z: -60 }, { x: -20, z: -30 }, { x: -4, z: 4 }, { x: 4, z: 60 }],
  wash: [{ x: 2, z: 150 }, { x: -5, z: 118 }, { x: 7, z: 92 }, { x: 27, z: 66 }, { x: 43, z: 40 }, { x: 51, z: 10 }, { x: 49, z: -20 }, { x: 42, z: -52 }, { x: 32, z: -84 }, { x: 18, z: -110 }, { x: 12, z: -134 }],
  draw: [{ x: -5, z: 112 }, { x: 4, z: 146 }, { x: 25, z: 172 }, { x: 15, z: 206 }, { x: -14, z: 232 }, { x: -21, z: 262 }, { x: -7, z: 290 }, { x: 0, z: 314 }],
  saddle: { x: -1, z: 308, r: 13 },
  scree: [{ x: -20, z: 30, r: 15 }, { x: 25, z: 24, r: 11 }, { x: -46, z: 4, r: 14 }, { x: 60, z: -62, r: 10 }, { x: 70, z: 22, r: 12 }, { x: 12, z: 188, r: 7 }, { x: -20, z: 246, r: 7 }],
  brush: [
    { x: 58, z: -34, r: 2.6, kind: 'mesquite' }, { x: 60, z: -14, r: 2.2, kind: 'juniper' }, { x: 36, z: -36, r: 2.4, kind: 'mesquite' }, { x: 31, z: -20, r: 2.2, kind: 'juniper' }, { x: 26.5, z: -43, r: 1.9, kind: 'sage' },
    { x: 25, z: -28, r: 1.8, kind: 'sage' }, { x: 29, z: -6, r: 2.6, kind: 'juniper' }, { x: 17.5, z: -8, r: 2.0, kind: 'sage' }, { x: 11.5, z: -3, r: 2.3, kind: 'juniper' }, { x: 1.5, z: 1, r: 1.9, kind: 'sage' },
    { x: -9, z: 9, r: 2.4, kind: 'juniper' }, { x: 13, z: 14, r: 2.2, kind: 'mesquite' }, { x: 5, z: 31, r: 2.2, kind: 'juniper' }, { x: 27, z: -60, r: 2.5, kind: 'mesquite' }, { x: 12, z: -66, r: 2.2, kind: 'juniper' },
    { x: -6, z: -70, r: 2.1, kind: 'sage' }, { x: -30, z: -68, r: 2.6, kind: 'mesquite' }, { x: -52, z: -48, r: 2.4, kind: 'juniper' }, { x: -50, z: -18, r: 2.4, kind: 'juniper' }, { x: 38, z: 58, r: 2.6, kind: 'mesquite' },
    { x: -14, z: 62, r: 2.5, kind: 'juniper' }, { x: 14, z: 52, r: 2.2, kind: 'sage' }, { x: 22, z: 92, r: 2.6, kind: 'juniper' }, { x: -24, z: 96, r: 2.6, kind: 'juniper' }, { x: -8, z: 85.5, r: 2.8, kind: 'juniper' }, { x: -14, z: 84.5, r: 2.4, kind: 'mesquite' },
  ],
  boulders: [
    { x: 40, z: -25, r: 2.3, h: 2.6 }, { x: 33, z: -51, r: 1.9, h: 2.1 }, { x: 24, z: -12, r: 1.6, h: 1.7 }, { x: 3, z: 14, r: 1.8, h: 2.0 }, { x: -24, z: 8, r: 2.2, h: 2.4 }, { x: 18, z: 42, r: 2.0, h: 2.2 },
    { x: -4, z: 48, r: 2.4, h: 2.8 }, { x: -2, z: -78, r: 2.2, h: 2.4 }, { x: 64, z: 4, r: 3.0, h: 3.4 }, { x: 14, z: 78, r: 1.7, h: 1.6 }, { x: -12, z: 104, r: 2.4, h: 2.6 },
    // The draw: something to steer round at a gallop.
    { x: 6, z: 134, r: 1.8, h: 1.8 }, { x: 12, z: 160, r: 1.9, h: 2.2 }, { x: 28, z: 184, r: 1.7, h: 1.6 }, { x: 9, z: 200, r: 2.1, h: 2.4 }, { x: -2, z: 226, r: 1.8, h: 1.8 }, { x: -24, z: 238, r: 1.9, h: 2.0 }, { x: -14, z: 262, r: 1.8, h: 2.0 }, { x: -14, z: 284, r: 1.6, h: 1.5 },
  ],
};

/** The same seed always gives the same night. Attempt one is a kind one: the air drains steadily south, away from the approach. */
export function nightPlan(seed: number): NightPlan {
  const r = rng(seed * 7907 + 11);
  const first = seed === 1;
  return {
    seed,
    // Toward the south (yaw 180), give or take. Later nights lean further east or west.
    windYaw: Math.PI + (first ? 0.1 : (r() - 0.5) * 1.5),
    windSpeed: first ? 2.1 : 1.6 + r() * 1.6,
    roundsFrom: first ? 3 : Math.floor(r() * LAYOUT.sentries.rounds.length),
    dogFrom: first ? 3 : Math.floor(r() * LAYOUT.dog.length),
    cloudEvery: first ? 62 : 55 + r() * 40, cloudFor: 17 + r() * 9, cloudPhase: first ? 38 : r() * 50,
  };
}
