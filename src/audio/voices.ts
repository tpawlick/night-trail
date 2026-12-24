/**
 * Throats: men, horses, a dog, the birds and the coyotes. Those with a mouth are a buzzing source sent through the
 * resonances of a head; those that whistle are tones. No words anywhere, only what a voice means.
 */
import { clamp, lerp, smooth } from '../engine/noise';
import type { Sketch } from './sketch';

/** A curve through evenly spaced points, 0..1. */
const line = (...p: number[]) => (u: number): number => { const x = clamp(u) * (p.length - 1), i = Math.min(p.length - 2, Math.floor(x)), t = x - i; return lerp(p[i], p[i + 1], t * t * (3 - 2 * t)); };
/** Up in `a`, down over the last `b`, as shares of the whole. */
const swell = (a: number, b: number) => (u: number): number => smooth(0, a, u) * smooth(1, 1 - b, u);
const flat = (v: number) => (): number => v;

interface Cry {
  len: number;
  /** Pitch in Hz and loudness, over its life 0..1. */
  hz(u: number): number; amp(u: number): number;
  /** Resonances of throat and mouth: centre in Hz over its life, width in Hz, strength. */
  form: readonly (readonly [(u: number) => number, number, number])[];
  /** Share of plain breath 0..1, unevenness of the cords 0..1, and how far up the buzz reaches, Hz. */
  breath: number; rough: number; edge: number;
  /** Fluttering lips or nostrils: how often a second, how deep. */
  flutter?: readonly [number, number];
}

function cry(s: Sketch, at: number, c: Cry): void {
  const { rate, r } = s, n = Math.floor(c.len * rate), i0 = Math.floor(at * rate), F = c.form.length;
  const a = new Float64Array(F), b = new Float64Array(F), k = new Float64Array(F), a1 = new Float64Array(F), a2 = new Float64Array(F), a3 = new Float64Array(F);
  const soft = 1 - Math.exp((-2 * Math.PI * c.edge) / rate);
  let ph = r(), wob = 1, size = 1, even = false, lp = 0, lp2 = 0;
  for (let i = 0; i < n; i++) {
    const u = i / n, t = i / rate;
    if (!(i & 31)) for (let j = 0; j < F; j++) {
      const f = Math.min(c.form[j][0](u), rate * 0.42), g = Math.tan((Math.PI * f) / rate);
      k[j] = c.form[j][1] / f; a1[j] = 1 / (1 + g * (g + k[j])); a2[j] = g * a1[j]; a3[j] = g * a2[j];
    }
    const step = Math.min(0.2, (c.hz(u) * wob) / rate);
    ph += step;
    if (ph >= 1) { ph -= 1; even = !even; wob = 1 + (r() - 0.5) * c.rough * 0.14; size = 1 - r() * c.rough * 0.45 - (even ? c.rough * 0.3 : 0); }
    // The jump of the saw is rounded off, or high voices would whistle with tones that are not theirs.
    let saw = 2 * ph - 1;
    if (ph < step) { const q = ph / step; saw -= q + q - q * q - 1; } else if (ph > 1 - step) { const q = (ph - 1) / step; saw -= q * q + q + q + 1; }
    lp += (saw * size - lp) * soft; lp2 += (lp - lp2) * soft;
    const x = lp2 * (1 - c.breath) * 1.6 + (r() * 2 - 1) * c.breath * (0.45 + 0.55 * (1 - ph));
    let v = 0;
    for (let j = 0; j < F; j++) {
      const v3 = x - b[j], v1 = a1[j] * a[j] + a2[j] * v3, v2 = b[j] + a2[j] * a[j] + a3[j] * v3;
      a[j] = 2 * v1 - a[j]; b[j] = 2 * v2 - b[j];
      v += c.form[j][2] * v1 * k[j];
    }
    const shake = c.flutter ? 1 - c.flutter[1] * (0.5 + 0.5 * Math.sin(Math.PI * 2 * c.flutter[0] * t)) : 1;
    s.add(i0 + i, c.amp(u) * shake * Math.min(1, t / 0.004, (n - i) / (rate * 0.01)) * v);
  }
}

// ------------------------------------------------------------------ the three calls and their wild cousins

/** Great horned owl, deep and soft: hoo-hoo-hooo, hooo, hooo. */
export function owl(s: Sketch): void {
  const { r } = s;
  for (const [at, len, amp, up] of [[0.02, 0.2, 0.62, 1], [0.32, 0.15, 0.55, 1.03], [0.52, 0.46, 1, 1.02], [1.24, 0.42, 0.86, 0.99], [1.92, 0.5, 0.8, 0.97]]) {
    const f = 304 * up;
    s.tone(at, len, (u) => f * (0.95 + 0.07 * Math.sin(Math.PI * Math.min(1, u * 1.25)) + 0.003 * Math.sin(u * len * 38)), amp, [1, 0.1, 0.045], 0.3, 0.45);
    // A little air round the note, or it would be a flute.
    s.hiss(at, len, 'band', f, f, 9, 0.16 * amp + r() * 0.02, len * 0.35, 1.2);
  }
}

/** Quail: chi-CA-go, the middle one highest. Nasal, a little reedy. */
export function quail(s: Sketch): void {
  const reed = [1, 0.62, 0.4, 0.2, 0.1];
  s.tone(0.01, 0.1, line(1180, 1420, 1360), 0.55, reed, 0.2, 0.4);
  s.tone(0.17, 0.21, line(1300, 1960, 2080, 1760), 1, reed, 0.18, 0.4);
  s.tone(0.43, 0.2, line(1560, 1430, 1180), 0.7, reed, 0.15, 0.55);
  s.hiss(0.17, 0.16, 'band', 3900, 3500, 2.2, 0.07, 0.03, 2);
}

/** One coyote's yip: a crack upward and back. */
function yip(s: Sketch, at: number, hz: number, amp: number): void { s.tone(at, 0.095, line(hz * 0.72, hz * 1.3, hz * 1.12, hz * 0.7), amp, [1, 0.5, 0.26, 0.1], 0.14, 0.4); }
/** And the wail that follows, breaking as it climbs. */
function wail(s: Sketch, at: number, len: number, hz: number, amp: number): void {
  const climb = line(0.62, 1.12, 1.2, 1.06, 1.1, 0.94, 0.7);
  s.tone(at, len, (u) => hz * climb(u) * (1 + 0.014 * Math.sin(u * len * 41)) * (u > 0.3 && u < 0.36 ? 1.18 : 1), amp, [1, 0.42, 0.2, 0.07], 0.14, 0.4);
}
/** Yip, yip, yip and a short wail: come together. */
export function yips(s: Sketch, v: number): void {
  const { r } = s, f = v ? 880 : 940;
  for (let i = 0; i < 3 + v; i++) yip(s, 0.02 + i * 0.17 + r() * 0.02, f * (1 + i * 0.05), 0.75 + r() * 0.2);
  wail(s, 0.6 + v * 0.16, 0.85, f * 0.98, 1);
}
/** A whole family far off, all talking at once. */
export function chorus(s: Sketch): void {
  const { r } = s;
  wail(s, 0.05, 2.1, 640, 0.9);
  for (const [from, f] of [[1.1, 820], [1.7, 980], [2.3, 1130], [2.0, 720]]) {
    let t = from;
    while (t < 6.2 - r()) { if (r() < 0.24) { wail(s, t, 0.6 + r() * 0.9, f * (0.85 + r() * 0.3), 0.55); t += 0.7 + r() * 0.8; } else { yip(s, t, f * (0.85 + r() * 0.4), 0.3 + r() * 0.35); t += 0.12 + r() * 0.2; } }
  }
}
/** Poorwill, over and over, half asleep. */
export function poorwill(s: Sketch): void {
  const { r } = s;
  for (let i = 0; i < 7; i++) {
    const at = 0.03 + i * 1.16 + r() * 0.03, a = 0.6 + 0.4 * Math.sin((Math.PI * (i + 1)) / 8);
    s.tone(at, 0.17, line(1190, 1240, 1120), 0.8 * a, [1, 0.06], 0.25, 0.4);
    s.tone(at + 0.2, 0.24, line(1180, 1560, 1500, 1210), a, [1, 0.07], 0.25, 0.4);
    s.tone(at + 0.46, 0.06, flat(960), 0.25 * a);
  }
}
/** Two poorwill calls from a man's own mouth: rounder than the bird, and a little breath in it. */
export function will(s: Sketch): void {
  for (let i = 0; i < 2; i++) {
    const at = 0.04 + i * 1.08;
    s.tone(at, 0.18, line(1130, 1190, 1070), 0.75, [1, 0.12, 0.03], 0.25, 0.4);
    s.tone(at + 0.21, 0.26, line(1130, 1500, 1440, 1160), 0.95, [1, 0.14, 0.04], 0.25, 0.4);
    s.tone(at + 0.49, 0.06, flat(930), 0.22);
  }
}
/** One cricket: a few strokes, a rest, a few strokes, seamless. Each voice has its own pitch and its own patience. */
export const CRICKETS: readonly { readonly hz: number; readonly strokes: number; readonly chirps: number; readonly loop: number }[] = [
  { hz: 4280, strokes: 4, chirps: 5, loop: 3.1 }, { hz: 4760, strokes: 3, chirps: 7, loop: 3.7 }, { hz: 3860, strokes: 5, chirps: 4, loop: 3.4 }, { hz: 5210, strokes: 3, chirps: 5, loop: 4.3 },
];
export function cricket(s: Sketch, v: number): void {
  const { r } = s, c = CRICKETS[v];
  for (let i = 0; i < c.chirps; i++) {
    const at = (i / c.chirps) * c.loop + r() * 0.02, a = 0.85 + r() * 0.15;
    for (let j = 0; j < c.strokes; j++) s.tone(at + j * 0.034, 0.021, line(c.hz * 0.985, c.hz * 1.004, c.hz * 0.99), a * (0.6 + 0.4 * Math.min(1, j)), [1, 0.05], 0.4, 0.5);
  }
}

// ------------------------------------------------------------------ horses

const nose = (k: number) => [[flat(430 * k), 260, 1], [flat(1080 * k), 520, 0.55], [flat(2350 * k), 900, 0.3]] as const;
/** Air driven out through loose nostrils. */
export function snort(s: Sketch, v: number): void {
  const k = 0.92 + v * 0.09;
  cry(s, 0.01, { len: 0.42 + v * 0.1, hz: flat(60), amp: (u) => smooth(0, 0.06, u) * Math.exp(-3.2 * u), form: nose(k), breath: 1, rough: 0, edge: 800, flutter: [25 + v * 4, 0.82] });
  s.hiss(0.01, 0.3, 'low', 330, 180, 0.8, 0.5, 0.01, 4);
}
/** One hard breath in time with a gallop. */
export function puff(s: Sketch, v: number): void { cry(s, 0, { len: 0.24, hz: flat(60), amp: swell(0.2, 0.7), form: nose(0.86 + v * 0.1), breath: 1, rough: 0, edge: 800 }); }
/** The low flutter kept for friends. */
export function nicker(s: Sketch, v: number): void {
  cry(s, 0.01, { len: 0.85 + v * 0.15, hz: line(128, 162 + v * 10, 150, 118), amp: swell(0.18, 0.45), form: [[line(360, 440, 380), 150, 1], [flat(930), 260, 0.4], [flat(2100), 600, 0.12]], breath: 0.2, rough: 0.3, edge: 900, flutter: [15 + v * 2, 0.8] });
}
/** Fright: up at once, then shaking all the way down. */
export function whinny(s: Sketch, v: number): void {
  const top = 980 + v * 130, fall = line(0.45, 1, 1.04, 0.92, 0.76, 0.58, 0.42), loud = swell(0.06, 0.4);
  cry(s, 0.01, {
    len: 1.75, hz: (u) => top * fall(u) * (1 + 0.075 * smooth(0.1, 0.3, u) * Math.sin(u * 1.75 * Math.PI * 2 * 11)), amp: (u) => loud(u) * (1 - 0.3 * u),
    form: [[line(900, 1250, 1050, 720), 420, 1], [flat(2150), 620, 0.55], [flat(3500), 900, 0.25]], breath: 0.13, rough: 0.28, edge: 3400, flutter: [11, 0.5],
  });
  cry(s, 1.45, { len: 0.6, hz: line(210, 170, 130), amp: swell(0.2, 0.6), form: nose(0.9), breath: 0.35, rough: 0.4, edge: 900, flutter: [15, 0.8] });
}

// ------------------------------------------------------------------ the dog

export function bark(s: Sketch, v: number): void {
  const k = 0.93 + (v % 4) * 0.045, len = 0.15 + (v % 2) * 0.035;
  cry(s, 0.005, { len, hz: line(250 * k, 480 * k, 420 * k, 230 * k), amp: (u) => smooth(0, 0.08, u) * smooth(1, 0.45, u), form: [[line(520 * k, 900 * k, 560 * k), 260, 1], [flat(1500 * k), 420, 0.6], [flat(2900), 900, 0.3]], breath: 0.26, rough: 0.6, edge: 2600 });
  s.ring(0.008, 150 * k, 0.035, 0.22, 1.5);
}
/** Goes round without a seam: the end is laid over the beginning. */
export function growl(s: Sketch): void {
  const over = 0.6, len = s.seconds + over, share = over / len;
  cry(s, 0, { len, hz: (u) => 71 + 7 * Math.sin(u * 9) + 4 * Math.sin(u * 23), amp: (u) => Math.sqrt(clamp(u / share)) * Math.sqrt(clamp((1 - u) / share)) * (0.85 + 0.15 * Math.sin(u * 17)), form: [[flat(310), 170, 1], [flat(760), 260, 0.6], [flat(1850), 700, 0.25]], breath: 0.24, rough: 0.9, edge: 1500, flutter: [23, 0.45] });
}
export function yelp(s: Sketch, v: number): void {
  for (let i = 0; i < 2 + v; i++) { const k = 1 - i * 0.08; cry(s, 0.005 + i * 0.2, { len: 0.15, hz: line(640 * k, 1480 * k, 1250 * k, 700 * k), amp: swell(0.08, 0.5), form: [[flat(1250 * k), 520, 1], [flat(2600), 800, 0.5]], breath: 0.08, rough: 0.2, edge: 4200 }); }
}

// ------------------------------------------------------------------ men

/** "Hey?", the mouth opening on a question. */
export function hey(s: Sketch, v: number): void {
  const k = v ? 0.93 : 1.04;
  s.hiss(0, 0.07, 'band', 1300, 1700, 1.2, 0.09, 0.02, 2);
  cry(s, 0.04, { len: 0.46, hz: line(128 * k, 122 * k, 138 * k, 196 * k, 214 * k), amp: (u) => smooth(0, 0.1, u) * smooth(1, 0.7, u) * (1 - 0.25 * u), form: [[line(560, 500, 390), 95, 1], [line(1650, 1850, 2080), 140, 0.5], [flat(2620), 220, 0.28], [flat(3500), 320, 0.1]], breath: 0.1, rough: 0.14, edge: 1500 });
}
/** Out of a sleeping man's chest: hoarse, two beats, meant for the others. */
export function shout(s: Sketch, v: number): void {
  const k = [1, 0.9, 1.1][v % 3], two = v !== 1;
  const open = [[line(620, 800, 760), 130, 1], [line(1150, 1290, 1180), 170, 0.7], [flat(2650), 260, 0.4], [flat(3550), 380, 0.18]] as const;
  cry(s, 0.01, { len: two ? 0.26 : 0.62, hz: line(190 * k, 262 * k, 248 * k, 205 * k), amp: swell(0.1, 0.3), form: open, breath: 0.22, rough: 0.62, edge: 2300 });
  if (two) cry(s, 0.3, { len: 0.52, hz: line(232 * k, 318 * k, 300 * k, 262 * k, 196 * k), amp: swell(0.08, 0.45), form: [[line(760, 700, 520), 130, 1], [line(1250, 1080, 940), 170, 0.7], [flat(2600), 260, 0.4], [flat(3500), 380, 0.16]], breath: 0.26, rough: 0.7, edge: 2400 });
}
/** A breath knocked out of somebody, teeth together. */
export function gasp(s: Sketch, v: number): void {
  cry(s, 0.005, { len: 0.22 + v * 0.06, hz: line(150, 122, 98), amp: swell(0.07, 0.75), form: [[flat(480), 150, 1], [flat(1180), 260, 0.5], [flat(2500), 500, 0.2]], breath: 0.5, rough: 0.5, edge: 1200 });
  s.hiss(0.24 + v * 0.05, 0.34, 'band', 1150, 1900, 1.1, 0.14, 0.12, 1.5);
}
