/**
 * The way home, as plain data: from the mouth of a dry wash, up a canyon, over the switchbacks and through the pines
 * to the last ridge. The land is cut round these ways, the companions ride them, and the riders behind read them.
 */
import type { MissionLayout, Spot } from '../core/contracts';
import type { Grid } from '../world/grid';

export const HIGH: Grid = { cell: 0.75, x0: -210, z0: -60, nx: 561, nz: 1281 };

/** What a way is made of. */
export type Tread = 'sand' | 'earth' | 'rock' | 'grass' | 'duff';
export interface Way {
  readonly id: string;
  /** x, z, height. */
  readonly pts: readonly (readonly [number, number, number])[];
  /** Metres from the middle to the edge of the tread, and of gentle ground beyond it. */
  readonly half: number; readonly apron: number;
  readonly tread: Tread;
}
export const WAYS: readonly Way[] = [
  { id: 'mouth', tread: 'sand', half: 9, apron: 15, pts: [[-3, -75, -1.2], [0, -30, -0.4], [0, 0, 0.4], [8, 35, 1.2], [2, 66, 2]] },
  { id: 'sand', tread: 'sand', half: 7.5, apron: 9, pts: [[2, 66, 2], [22, 95, 2.6], [31, 130, 3.4], [21, 168, 4.4], [4, 200, 5.4]] },
  { id: 'shelf', tread: 'rock', half: 5.5, apron: 2, pts: [[2, 66, 2], [-16, 84, 4.6], [-30, 112, 7.6], [-35, 145, 8.8], [-24, 178, 7.4], [4, 200, 5.4]] },
  { id: 'narrows', tread: 'earth', half: 8, apron: 4, pts: [[4, 200, 5.4], [-6, 232, 7.5], [-16, 265, 9.5], [-8, 300, 12], [8, 335, 14.5], [10, 370, 17], [0, 395, 19]] },
  { id: 'turn1', tread: 'earth', half: 4.2, apron: 1.5, pts: [[0, 395, 19], [38, 412, 27], [62, 428, 33], [66, 440, 35.5]] },
  { id: 'turn2', tread: 'earth', half: 4.2, apron: 1.5, pts: [[66, 440, 35.5], [40, 452, 41], [0, 462, 49], [-40, 470, 57], [-54, 482, 60.5]] },
  { id: 'turn3', tread: 'earth', half: 4.2, apron: 1.5, pts: [[-54, 482, 60.5], [-36, 494, 64], [0, 502, 72], [36, 508, 80], [50, 520, 83.5]] },
  { id: 'turn4', tread: 'earth', half: 4.5, apron: 2, pts: [[50, 520, 83.5], [34, 534, 87], [0, 548, 94], [-20, 566, 99], [-12, 588, 101]] },
  { id: 'swale', tread: 'grass', half: 11, apron: 9, pts: [[-12, 588, 101], [16, 612, 101.5], [30, 645, 102.5], [18, 690, 104.5]] },
  { id: 'rib', tread: 'rock', half: 5, apron: 2.5, pts: [[-12, 588, 101], [-36, 606, 104], [-54, 634, 107], [-42, 664, 107], [-12, 682, 105.5], [18, 690, 104.5]] },
  { id: 'pines', tread: 'duff', half: 13, apron: 15, pts: [[18, 690, 104.5], [8, 715, 106], [-4, 745, 108], [4, 775, 110], [0, 800, 112]] },
  { id: 'near', tread: 'duff', half: 8, apron: 4, pts: [[8, 715, 106], [28, 717, 105.4], [46, 716, 104]] },
  { id: 'deep', tread: 'duff', half: 8, apron: 3, pts: [[-4, 745, 108], [-40, 748, 105], [-62, 745, 100], [-80, 742, 98.4]] },
  { id: 'high', tread: 'duff', half: 7, apron: 3, pts: [[4, 775, 110], [34, 780, 115.5], [60, 782, 121]] },
  { id: 'pass', tread: 'duff', half: 13, apron: 9, pts: [[0, 800, 112], [4, 822, 115], [-4, 846, 120]] },
  { id: 'ridge', tread: 'rock', half: 14, apron: 14, pts: [[-4, 846, 120], [0, 866, 125], [0, 884, 125.5]] },
];
/** The water in the narrows; it goes under the sand at its lower end. */
export const STREAM: readonly Spot[] = [{ x: 1, z: 400 }, { x: 4.5, z: 372 }, { x: 2, z: 336 }, { x: -13.5, z: 300 }, { x: -21.5, z: 266 }, { x: -11.5, z: 233 }, { x: -1, z: 211 }];
export const STREAM_HALF = 2.3;

/** Three places to lie up for the night. `hidden` 0 in plain sight .. 1 nobody finds it by looking. */
export interface Hollow extends Spot { readonly id: 'near' | 'deep' | 'high'; readonly r: number; readonly name: string; readonly hidden: number; /** The wind takes smoke and sparks. */ readonly windy: boolean; /** Away from the hillside, as a yaw: where the shelter opens. */ readonly open: number }
export const HOLLOWS: readonly Hollow[] = [
  { id: 'near', x: 44, z: 716, r: 9, name: 'the dip beside the trail', hidden: 0.35, windy: false, open: 1.6 },
  { id: 'deep', x: -78, z: 742, r: 10, name: 'the hollow under the rocks', hidden: 0.95, windy: false, open: -1.6 },
  { id: 'high', x: 58, z: 782, r: 8, name: 'the knoll', hidden: 0.55, windy: true, open: 1.7 },
];
/** Where the fire of a hollow goes, and from there to the middle of the shelter. */
export const hearthOf = (h: Hollow): { x: number; z: number; bx: number; bz: number } => ({ x: h.x - Math.sin(h.open) * 0.7, z: h.z + Math.cos(h.open) * 0.7, bx: Math.sin(h.open) * 2.9, bz: -Math.cos(h.open) * 2.9 });
/** Where the ones behind sleep when they give up for the night, and the ridge that home begins behind. */
export const THEIR_FIRE: Spot = { x: 14, z: 826 };
export const RIDGE: Spot & { r: number } = { x: 0, z: 868, r: 13 };

/** A fork: the two ways round, and where one has to choose. */
export interface Fork { readonly at: Spot; readonly quick: string; readonly quiet: string }
export const FORKS: readonly Fork[] = [{ at: { x: 2, z: 66 }, quick: 'sand', quiet: 'shelf' }, { at: { x: -12, z: 588 }, quick: 'swale', quiet: 'rib' }];
/** Everything in riding order; a fork by its two names. */
const ORDER: readonly (string | readonly [string, string])[] = ['mouth', ['sand', 'shelf'], 'narrows', 'turn1', 'turn2', 'turn3', 'turn4', ['swale', 'rib'], 'pines', 'pass', 'ridge'];
export const way = (id: string): Way => WAYS.find((w) => w.id === id)!;
/** The whole way as one line; `quiet` says for each fork which side. */
export function lane(quiet: readonly boolean[], from = 0): Spot[] {
  const out: Spot[] = [];
  let fork = 0;
  for (const o of ORDER) {
    const w = way(typeof o === 'string' ? o : o[quiet[fork++] ? 1 : 0]);
    for (const [x, z] of w.pts) { const l = out[out.length - 1]; if (z >= from && !(l && l.x === x && l.z === z)) out.push({ x, z }); }
  }
  return out;
}

const FAR = -9000;
const away = (x: number): { x: number; z: number; yaw: number } => ({ x, z: FAR, yaw: 0 });
/** The same kind of sheet as the raid's, so that horses, companions and the player need not know where they are. What the ranch had lies out of the world. */
export const RIDE: MissionLayout = {
  bounds: { minX: -204, maxX: 204, minZ: -34, maxZ: 892 },
  start: { x: 0, z: 0, yaw: 0 }, crewStart: { veteran: { x: 2, z: 12, yaw: 0 }, youth: { x: -1, z: -16, yaw: 0 } },
  corral: { x: 0, z: FAR, rx: 1, rz: 1, gate: { x: 0, z: FAR, yaw: 0, width: 3 }, trough: away(0) },
  horses: [{ x: 2.6, z: -4, yaw: 0 }, { x: -2.6, z: -5.5, yaw: 0 }, { x: 1.6, z: -9.5, yaw: 0 }, { x: -2, z: -11, yaw: 0 }],
  ponies: [{ x: 2, z: 12, yaw: 0 }, { x: -1, z: -16, yaw: 0 }],
  fire: { x: 0, z: FAR }, house: away(20), ramada: away(20), cart: away(20), sentries: { fireside: away(0), rounds: [{ x: 0, z: FAR, wait: 1 }, { x: 4, z: FAR, wait: 1 }] }, dog: [{ x: 0, z: FAR, wait: 1 }, { x: 3, z: FAR, wait: 1 }],
  road: [{ x: 0, z: -30 }, { x: 0, z: -10 }], wash: [{ x: 0, z: -60 }, { x: 0, z: 60 }], draw: lane([false, false]),
  saddle: RIDGE, scree: [{ x: 13, z: 482, r: 9 }, { x: -14, z: 830, r: 5 }, { x: -8, z: 526, r: 8 }],
  brush: [],
  boulders: [
    { x: -9, z: 74, r: 2.2, h: 2.4 }, { x: 13, z: 214, r: 2.6, h: 2.9 }, { x: -22, z: 246, r: 2, h: 1.8 }, { x: 8, z: 306, r: 2.4, h: 2.2 }, { x: -9, z: 352, r: 2.8, h: 3 }, { x: 19, z: 380, r: 2, h: 2.1 },
    { x: -70, z: 731, r: 2.8, h: 3.2 }, { x: -87, z: 734, r: 3.2, h: 3.8 }, { x: -90, z: 748, r: 2.4, h: 2.6 }, { x: 55, z: 724, r: 1.7, h: 1.4 }, { x: 66, z: 776, r: 1.8, h: 1.5 },
    { x: 1, z: 816, r: 2.4, h: 2.5 }, { x: -3, z: 833, r: 2.6, h: 2.9 }, { x: 5, z: 842, r: 1.9, h: 1.7 }, { x: 25, z: 838, r: 2.4, h: 2.3 }, { x: -13, z: 866, r: 2.2, h: 1.6 }, { x: 14, z: 873, r: 2.6, h: 2 },
  ],
};
