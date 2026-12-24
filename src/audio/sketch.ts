/** Drawing sound sample by sample: filtered noise, struck modes, pure tones. Plain arithmetic, so it runs in the workers. */
import { rng, type Rng } from '../engine/noise';

export type Tap = 'low' | 'band' | 'high';
const PURE: readonly number[] = [1];

/** A strip of samples that sounds are added to. `wrap` makes additions run round the end, for loops. */
export class Sketch {
  readonly d: Float32Array;
  readonly r: Rng;
  constructor(readonly rate: number, readonly seconds: number, seed: number, private wrap = false) { this.d = new Float32Array(Math.ceil(rate * seconds)); this.r = rng(seed); }

  add(i: number, v: number): void {
    if (i < 0) return;
    if (i < this.d.length) this.d[i] += v; else if (this.wrap) this.d[i % this.d.length] += v;
  }

  /** Filtered noise with its own rise and fall. `f1` sweeps the filter over its life. */
  hiss(at: number, len: number, tap: Tap, f0: number, f1: number, q: number, amp: number, rise = 0.002, curve = 5): void {
    const { rate, r } = this, n = Math.floor(len * rate), i0 = Math.floor(at * rate), k = 1 / q;
    let a = 0, b = 0, a1 = 0, a2 = 0, a3 = 0;
    for (let i = 0; i < n; i++) {
      const u = i / n;
      if (!(i & 31)) { const g = Math.tan((Math.PI * Math.min(f0 * (f1 / f0) ** u, rate * 0.45)) / rate); a1 = 1 / (1 + g * (g + k)); a2 = g * a1; a3 = g * a2; }
      const x = r() * 2 - 1, v3 = x - b, v1 = a1 * a + a2 * v3, v2 = b + a2 * a + a3 * v3;
      a = 2 * v1 - a; b = 2 * v2 - b;
      const env = Math.min(1, i / rate / rise) * Math.exp(-curve * u) * Math.min(1, (1 - u) * 8);
      this.add(i0 + i, amp * env * (tap === 'low' ? v2 : tap === 'band' ? v1 * k : x - k * v1 - v2));
    }
  }

  /** One struck mode: a sine that dies away. `bend` is the pitch at the start relative to the end. */
  ring(at: number, hz: number, decay: number, amp: number, bend = 1): void {
    const { rate } = this, n = Math.floor(decay * 6 * rate), i0 = Math.floor(at * rate);
    let ph = this.r() * 0.6;
    for (let i = 0; i < n; i++) {
      const t = i / rate, e = Math.exp(-t / decay);
      ph += (Math.PI * 2 * hz * (1 + (bend - 1) * e)) / rate;
      this.add(i0 + i, amp * e * Math.min(1, t / 0.0012) * Math.sin(ph));
    }
  }

  /** A blown or sung note that swells and fades. `hz` follows its life 0..1, `partials` are the strengths of its harmonics. */
  tone(at: number, len: number, hz: (u: number) => number, amp: number, partials = PURE, rise = 0.25, fall = 0.35): void {
    const { rate } = this, n = Math.floor(len * rate), i0 = Math.floor(at * rate);
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const u = i / n, e = Math.sin((Math.PI / 2) * Math.min(1, u / rise, (1 - u) / fall)) ** 2;
      ph += (Math.PI * 2 * hz(u)) / rate;
      let v = 0;
      for (let k = 0; k < partials.length; k++) v += partials[k] * Math.sin(ph * (k + 1));
      this.add(i0 + i, amp * e * v);
    }
  }

  /** A pebble: a click with one high mode. */
  pebble(at: number, amp: number, lo = 1500, hi = 5200): void {
    const f = lo * (hi / lo) ** this.r();
    this.ring(at, f, 0.0025 + this.r() * 0.006, amp, 1.06);
    this.hiss(at, 0.006, 'high', 2600, 2600, 0.7, amp * 0.5, 0.0004, 4);
  }

  /** Bring the loudest 40 ms to a known level, keep peaks in range, clear rumble and the last few samples. */
  finish(level: number, rumble = 45): Float32Array<ArrayBuffer> {
    const { d, rate } = this, c = Math.exp((-2 * Math.PI * rumble) / rate);
    if (!this.wrap) { let x1 = 0, y = 0; for (let i = 0; i < d.length; i++) { const x = d[i]; y = c * (y + x - x1); x1 = x; d[i] = y; } }
    const w = Math.floor(rate * 0.04);
    let sum = 0, best = 1e-9, peak = 1e-9;
    for (let i = 0; i < d.length; i++) { sum += d[i] * d[i]; if (i >= w) sum -= d[i - w] * d[i - w]; if (sum > best) best = sum; peak = Math.max(peak, Math.abs(d[i])); }
    const k = Math.min(level / Math.sqrt(best / w), 0.92 / peak), tail = Math.max(1, Math.floor(rate * 0.012));
    for (let i = 0; i < d.length; i++) d[i] *= this.wrap ? k : k * Math.min(1, (d.length - 1 - i) / tail);
    return d as Float32Array<ArrayBuffer>;
  }
}
