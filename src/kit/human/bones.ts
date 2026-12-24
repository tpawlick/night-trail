/**
 * One rig for everybody. Bodies are sculpted at a canonical 1.75 m and scaled
 * as a whole, so every pose works for every person. Characters face +z.
 */
export const BONES = [
  'hips', 'spine', 'chest', 'neck', 'head',
  'upperArmL', 'foreArmL', 'handL', 'upperArmR', 'foreArmR', 'handR',
  'thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR', 'tool',
  // Panels of a tunic or dress: front ones ride on the leading thigh, back ones on the trailing thigh.
  'clothFL', 'clothFR', 'clothBL', 'clothBR',
] as const;
export const B = Object.fromEntries(BONES.map((n, i) => [n, i])) as Record<(typeof BONES)[number], number>;

export const ARM = { up: 0.285, low: 0.255, tilt: 0.36 };
export const LEG = { up: 0.43, low: 0.405, ankle: 0.085 };
export const HIP_Y = 0.92;

export type V3 = [number, number, number];

/** Bind-pose joint positions. `sw` is the shoulder half-width, `hw` the hip half-width. L is +x. */
export function joints(sw: number, hw: number): V3[] {
  const out: V3[] = [[0, 0.96, 0], [0, 1.07, 0], [0, 1.24, -0.005], [0, 1.475, -0.018], [0, 1.565, -0.008]];
  const [s, c] = [Math.sin(ARM.tilt), Math.cos(ARM.tilt)];
  for (const k of [1, -1]) {
    out.push([k * sw, 1.42, -0.012], [k * (sw + s * ARM.up), 1.42 - c * ARM.up, -0.012], [k * (sw + s * (ARM.up + ARM.low)), 1.42 - c * (ARM.up + ARM.low), -0.012]);
  }
  for (const k of [1, -1]) out.push([k * hw, HIP_Y, 0], [k * hw, HIP_Y - LEG.up, 0], [k * hw, LEG.ankle, 0]);
  // Where a gripped tool sits in the right palm.
  const w = out[10];
  out.push([w[0] - s * 0.078 + c * 0.03, w[1] - c * 0.078 - s * 0.03, w[2] + 0.004]);
  for (const k of [1, -1, 1, -1]) out.push([k * hw, HIP_Y, 0]);
  return out;
}
