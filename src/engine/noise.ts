/** Deterministic random and noise helpers. Everything in the world derives from these. */

export const WORLD_SEED = 1500;

export type Rng = () => number;

export function rng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const clamp = (v: number, a = 0, b = 1): number => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smooth = (a: number, b: number, v: number): number => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const gauss = (d: number): number => Math.exp(-d * d);
/** Frame-rate independent exponential approach. */
export const damp = (a: number, b: number, lambda: number, dt: number): number =>
  lerp(a, b, 1 - Math.exp(-lambda * dt));
export const angleDelta = (from: number, to: number): number => {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
};

const GX = [1, -1, 1, -1, 1.4142, -1.4142, 0, 0];
const GY = [1, 1, -1, -1, 0, 0, 1.4142, -1.4142];

/** 2D gradient noise, optionally tileable, returning roughly -1..1. */
export class Noise {
  private p = new Uint8Array(512);

  constructor(seed: number) {
    const r = rng(seed);
    const s = Array.from({ length: 256 }, (_, i) => i);
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [s[i], s[j]] = [s[j], s[i]];
    }
    for (let i = 0; i < 512; i++) this.p[i] = s[i & 255];
  }

  at(x: number, y: number): number {
    return this.tile(x, y, 256);
  }

  /** Same noise, repeating every `period` lattice units (period <= 256). */
  tile(x: number, y: number, period: number): number {
    const fx0 = Math.floor(x);
    const fy0 = Math.floor(y);
    const x0 = ((fx0 % period) + period) % period;
    const y0 = ((fy0 % period) + period) % period;
    const x1 = (x0 + 1) % period;
    const y1 = (y0 + 1) % period;
    const fx = x - fx0;
    const fy = y - fy0;
    const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
    const v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const p = this.p;
    const h00 = p[p[x0] + y0] & 7;
    const h10 = p[p[x1] + y0] & 7;
    const h01 = p[p[x0] + y1] & 7;
    const h11 = p[p[x1] + y1] & 7;
    const a = GX[h00] * fx + GY[h00] * fy;
    const b = GX[h10] * (fx - 1) + GY[h10] * fy;
    const c = GX[h01] * fx + GY[h01] * (fy - 1);
    const d = GX[h11] * (fx - 1) + GY[h11] * (fy - 1);
    const ab = a + (b - a) * u;
    const cd = c + (d - c) * u;
    return ab + (cd - ab) * v;
  }

  fbm(x: number, y: number, oct = 4, gain = 0.5): number {
    let s = 0;
    let a = 1;
    let n = 0;
    for (let i = 0; i < oct; i++) {
      s += a * this.at(x, y);
      n += a;
      a *= gain;
      x = x * 2.03 + 17.1;
      y = y * 2.03 - 9.7;
    }
    return s / n;
  }

  /** Tileable fbm over the unit square, `freq` integer lattice cells across. */
  tfbm(u: number, v: number, freq: number, oct = 4, gain = 0.5): number {
    let s = 0;
    let a = 1;
    let n = 0;
    let f = freq;
    for (let i = 0; i < oct && f <= 256; i++) {
      s += a * this.tile(u * f + i * 3.7, v * f + i * 5.3, f);
      n += a;
      a *= gain;
      f *= 2;
    }
    return s / n;
  }

  ridged(x: number, y: number, oct = 4): number {
    let s = 0;
    let a = 1;
    let n = 0;
    for (let i = 0; i < oct; i++) {
      const r = 1 - Math.abs(this.at(x, y));
      s += a * r * r;
      n += a;
      a *= 0.5;
      x = x * 2.07 + 31.7;
      y = y * 2.07 - 12.3;
    }
    return s / n;
  }
}
