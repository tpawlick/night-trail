/**
 * The noise of `core/noise.ts`, number for number, for painting textures: millions of samples on a few
 * periods. The gradient of every lattice point is looked up once per period, with a wrapped border, so
 * a sample needs neither the permutation nor a modulo.
 */
import { rng } from '../engine/noise';

const GX = Float64Array.of(1, -1, 1, -1, 1.4142, -1.4142, 0, 0), GY = Float64Array.of(1, 1, -1, -1, 0, 0, 1.4142, -1.4142);

function sample(t: Uint8Array, period: number, x: number, y: number): number {
  const ax = Math.floor(x), ay = Math.floor(y), fx = x - ax, fy = y - ay;
  let i = ax, j = ay;
  if (i < 0 || i >= period) i = ((i % period) + period) % period;
  if (j < 0 || j >= period) j = ((j % period) + period) % period;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10), v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const k = j * (period + 1) + i, l = k + period + 1, p = t[k], q = t[k + 1], r = t[l], s = t[l + 1];
  const a = GX[p] * fx + GY[p] * fy, b = GX[q] * (fx - 1) + GY[q] * fy;
  const c = GX[r] * fx + GY[r] * (fy - 1), d = GX[s] * (fx - 1) + GY[s] * (fy - 1);
  const ab = a + (b - a) * u, cd = c + (d - c) * u;
  return ab + (cd - ab) * v;
}

export class Grain {
  private p = new Uint8Array(512);
  private tables: (Uint8Array | undefined)[] = new Array<Uint8Array | undefined>(257).fill(undefined);

  constructor(seed: number) {
    const r = rng(seed), s = Array.from({ length: 256 }, (_, i) => i);
    for (let i = 255; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [s[i], s[j]] = [s[j], s[i]]; }
    for (let i = 0; i < 512; i++) this.p[i] = s[i & 255];
  }
  private table(period: number): Uint8Array {
    const n = period + 1, t = new Uint8Array(n * n), p = this.p;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) t[y * n + x] = p[p[x % period] + (y % period)] & 7;
    return (this.tables[period] = t);
  }
  /** Gradient noise, about -1..1, repeating every `period` lattice units (whole, up to 256). */
  tile(x: number, y: number, period: number): number { return sample(this.tables[period] ?? this.table(period), period, x, y); }
  /** Tileable fbm over the unit square, `freq` lattice cells across. */
  tfbm(u: number, v: number, freq: number, oct = 4): number {
    let s = 0, a = 1, n = 0, f = freq;
    for (let i = 0; i < oct && f <= 256; i++) {
      s += a * sample(this.tables[f] ?? this.table(f), f, u * f + i * 3.7, v * f + i * 5.3);
      n += a; a *= 0.5; f *= 2;
    }
    return s / n;
  }
  fbm(x: number, y: number, oct = 4): number {
    let s = 0, a = 1, n = 0;
    for (let i = 0; i < oct; i++) { s += a * this.tile(x, y, 256); n += a; a *= 0.5; x = x * 2.03 + 17.1; y = y * 2.03 - 9.7; }
    return s / n;
  }
}
