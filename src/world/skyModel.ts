/**
 * Single-scattering Rayleigh/Mie sky seen from 3 600 m, integrated on the CPU into two small tables.
 * Rows can be spread over frames so that a gliding sun never costs a hitch. Pure numbers, no garbage.
 */
import { clamp } from '../engine/noise';

const RG = 6360, RT = 6420, ALT = 3.6;
const BR = [5.8e-3, 13.5e-3, 33.1e-3], BO = [0.65e-3, 1.88e-3, 0.085e-3], BM = 3.4e-3;
/** Irradiance of the sun above the air, in scene units. */
export const E0 = 6.4;
const TW = 128, TH = 32;
export const LW = 48, LH = 40;
const STEPS = 18;

const table = new Float32Array(TW * TH * 3);
for (let j = 0; j < TH; j++) for (let i = 0; i < TW; i++) {
  const h = (j / (TH - 1)) ** 2 * (RT - RG), mu = -0.25 + (i / (TW - 1)) * 1.25;
  const r = RG + h, len = -r * mu + Math.sqrt(Math.max(0, r * r * (mu * mu - 1) + RT * RT)), n = 40;
  let dr = 0, dm = 0, oz = 0, hit = false;
  for (let s = 0; s < n; s++) {
    const t = ((s + 0.5) / n) * len, y = Math.sqrt(r * r + t * t + 2 * r * mu * t) - RG;
    if (y < -2) { hit = true; break; }
    dr += Math.exp(-y / 8); dm += Math.exp(-y / 1.4); oz += Math.max(0, 1 - Math.abs(y - 25) / 15);
  }
  for (let c = 0; c < 3; c++) table[(j * TW + i) * 3 + c] = hit ? 0 : Math.exp((-(BR[c] * dr + BM * 1.1 * dm + BO[c] * oz) * len) / n);
}

const tr = [0, 0, 0], hi = [0, 0, 0];
/** Light left after crossing the air from altitude `h` km toward a body at sine elevation `mu`. */
export function transmittance(h: number, mu: number, out: number[]): number[] {
  const i = clamp((mu + 0.25) / 1.25) * (TW - 1.001), j = Math.sqrt(clamp(h / (RT - RG))) * (TH - 1.001);
  const i0 = i | 0, j0 = j | 0, fi = i - i0, fj = j - j0, a = (j0 * TW + i0) * 3, b = a + TW * 3;
  for (let c = 0; c < 3; c++) out[c] = (table[a + c] * (1 - fi) + table[a + 3 + c] * fi) * (1 - fj) + (table[b + c] * (1 - fi) + table[b + 3 + c] * fi) * fj;
  return out;
}
export const groundTransmittance = (mu: number, out: number[]): number[] => transmittance(ALT, mu, out);

/** Rayleigh light (phase applied) in 0..2 and Mie light (phase left out) in 3..5. */
export const ray = new Float64Array(6);
export function sky(y: number, cosAz: number, sunY: number): Float64Array {
  const mu = Math.max(y, 0.002), horiz = Math.sqrt(1 - mu * mu), sunH = Math.sqrt(1 - sunY * sunY);
  const cosT = mu * sunY + horiz * sunH * cosAz, pr = (3 / (16 * Math.PI)) * (1 + cosT * cosT);
  const r0 = RG + ALT, len = -r0 * mu + Math.sqrt(r0 * r0 * (mu * mu - 1) + RT * RT);
  let odR = 0, odM = 0, odO = 0, prev = 0;
  // Light from more than one bounce keeps shining a little after the sun has gone.
  const lit = clamp((sunY + 0.24) / 0.36), glow = 0.045 * lit * lit * (3 - 2 * lit);
  ray.fill(0);
  for (let s = 1; s <= STEPS; s++) {
    const t1 = len * Math.pow(s / STEPS, 2.2), dt = t1 - prev, t = prev + dt * 0.5;
    prev = t1;
    const rr = Math.sqrt(r0 * r0 + t * t + 2 * r0 * mu * t), alt = rr - RG;
    const dr = Math.exp(-alt / 8), dm = Math.exp(-alt / 1.4), oz = Math.max(0, 1 - Math.abs(alt - 25) / 15);
    odR += dr * dt * 0.5; odM += dm * dt * 0.5; odO += oz * dt * 0.5;
    const muS = (r0 * sunY + t * cosT) / rr;
    transmittance(alt, muS, tr); transmittance(alt, Math.max(muS, 0.12), hi);
    for (let c = 0; c < 3; c++) {
      const tv = Math.exp(-(BR[c] * odR + BM * 1.1 * odM + BO[c] * odO)), ms = glow * hi[c];
      ray[c] += tv * ((tr[c] * pr + ms) * BR[c] * dr + ms * BM * dm) * dt;
      ray[c + 3] += tv * tr[c] * BM * dm * dt;
    }
    odR += dr * dt * 0.5; odM += dm * dt * 0.5; odO += oz * dt * 0.5;
  }
  for (let c = 0; c < 6; c++) ray[c] *= E0;
  return ray;
}
export const phase = (c: number, g: number): number => (1 - g * g) / (4 * Math.PI * Math.pow(1 + g * g - 2 * g * c, 1.5));
