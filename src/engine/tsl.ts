/**
 * Three's shading language, re-exported loosely typed.
 *
 * TSL graphs are built by chaining swizzles and operators that the published
 * typings model only partially; keeping one untyped doorway here means the rest
 * of the codebase stays strictly typed. It comes from `three/webgpu` so there is
 * exactly one copy of Three in the bundle.
 */
import { TSL } from 'three/webgpu';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type N = any;
export const T: N = TSL;

/**
 * A uniform that is the same for every object. Plain `uniform()` values live in each object's own
 * buffer, so Three compares and copies them once per object per pass; with a world-wide palette of
 * light and weather values that was ~500 tiny GPU writes a frame. These are written once per pass.
 */
export const shared = (value: unknown, type?: string): N => (type ? TSL.uniform(value as never, type as never) : TSL.uniform(value as never)).setGroup(TSL.renderGroup);
