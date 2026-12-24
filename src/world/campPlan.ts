/**
 * Where every part of the outpost stands and how big it is. Pure data and arithmetic, shared by the
 * builder that draws it, the solids that stop people, and the worker that keeps plants off it and
 * bakes its shade.
 */
import type { MissionLayout } from '../core/contracts';

const deg = Math.PI / 180;

/** Half sizes across and along the way a thing faces, and its height. */
export const HOUSE = { hx: 4.6, hz: 2.7, h: 2.75 };
export const RAMADA = { hx: 2.1, hz: 1.55, h: 2.35 };
export const CART = { hx: 0.95, hz: 1.45, h: 1.5 };
/** Angles round the oval, counted from west (+x) over north (+z). The gate opens between the two fences. */
export const WALL = { from: 128 * deg, to: 318 * deg, h: 1.5, half: 0.27 };
export const FENCES: readonly (readonly [number, number])[] = [[-42 * deg, 65.2 * deg], [81.3 * deg, 128 * deg]];
export const FENCE_H = 1.45;

export const PROPS = {
  oven: { x: -29.6, z: -31.6, yaw: -40 * deg, r: 0.85, h: 1.3 },
  wood: { x: -21.4, z: -24.8, yaw: 24 * deg, hx: 1.25, hz: 0.4, h: 0.95 },
  /** Rawhide laced into a pole frame. */
  hide: { x: -19.4, z: -11.8, yaw: -28 * deg, hx: 1.05, hz: 0.22, h: 1.95 },
  /** What the fireside guard sits on: across the way he looks. */
  log: { x: -16.4, z: -21.6, yaw: -40 * deg, hx: 1.05, hz: 0.2, h: 0.42 },
  jars: [{ x: -26.9, z: -28.1, s: 1 }, { x: -26.35, z: -27.75, s: 0.72 }, { x: -23.0, z: -31.6, s: 0.86 }, { x: -28.05, z: -34.6, s: 1.08 }],
  block: { x: -20.1, z: -26.9, r: 0.27, h: 0.42 },
} as const;

/** Point on the corral oval at angle `a`; `out` metres further out. */
export function rim(L: MissionLayout, a: number, out = 0): { x: number; z: number; tx: number; tz: number; nx: number; nz: number } {
  const { x, z, rx, rz } = L.corral, c = Math.cos(a), s = Math.sin(a);
  let nx = c / rx, nz = s / rz, tx = -s * rx, tz = c * rz;
  const n = Math.hypot(nx, nz), t = Math.hypot(tx, tz);
  nx /= n; nz /= n; tx /= t; tz /= t;
  return { x: x + c * rx + nx * out, z: z + s * rz + nz * out, tx, tz, nx, nz };
}
/** Distance outside the corral oval, negative inside; good near the rim. */
export function outsideCorral(L: MissionLayout, x: number, z: number): number {
  const c = L.corral, u = (x - c.x) / c.rx, v = (z - c.z) / c.rz, l = Math.hypot(u, v);
  if (l < 1e-6) return -c.rz;
  // First-order distance: how far off the unit circle, divided by how fast that changes here.
  const gx = u / (l * c.rx), gz = v / (l * c.rz);
  return (l - 1) / Math.hypot(gx, gz);
}

export interface Block { x: number; z: number; yaw: number; hx: number; hz: number; h: number }
/** Everything in camp that throws shade or keeps plants away, as upright boxes. */
export function campBlocks(L: MissionLayout): Block[] {
  const out: Block[] = [
    { ...L.house, ...HOUSE }, { ...L.ramada, ...RAMADA }, { ...L.cart, ...CART },
    { x: PROPS.oven.x, z: PROPS.oven.z, yaw: 0, hx: 0.8, hz: 0.8, h: PROPS.oven.h },
    { ...PROPS.wood }, { ...PROPS.hide }, { ...PROPS.log },
    { x: L.corral.trough.x, z: L.corral.trough.z, yaw: L.corral.trough.yaw, hx: 0.36, hz: 1.4, h: 0.55 },
  ];
  const n = 30;
  for (let i = 0; i < n; i++) {
    const a = WALL.from + ((i + 0.5) / n) * (WALL.to - WALL.from), p = rim(L, a);
    out.push({ x: p.x, z: p.z, yaw: Math.atan2(-p.tx, p.tz), hx: 0.35, hz: 1.35, h: WALL.h });
  }
  return out;
}
/** Is the point inside the box grown by `by`? */
export function inBlock(b: Block, x: number, z: number, by = 0): boolean {
  const c = Math.cos(b.yaw), s = Math.sin(b.yaw), dx = x - b.x, dz = z - b.z;
  return Math.abs(dx * c + dz * s) < b.hx + by && Math.abs(-dx * s + dz * c) < b.hz + by;
}

/** The big pale cottonwoods along the wash, seen from everywhere. `h` is the height of the crown. */
export const COTTONWOODS = [
  { x: 38.5, z: -43.8, h: 13.5, yaw: 0.6 }, { x: 57.5, z: 13, h: 15, yaw: 2.2 }, { x: 36, z: 37.5, h: 12.5, yaw: 4 }, { x: 31, z: -65, h: 12, yaw: 1.4 },
  { x: 41, z: -89, h: 14, yaw: 5.2 }, { x: 11, z: -107, h: 13, yaw: 3 }, { x: 24.5, z: 80.5, h: 11.5, yaw: 0.2 },
] as const;
