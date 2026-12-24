/**
 * Every sound of the night, drawn sample by sample: feet, hooves, rawhide, poles, bow and arrow, throats, the bed of
 * wind and leaves. Pure arithmetic, no Web Audio, so each one is worked out once in a worker and then costs a single
 * buffer source to play.
 */
import type { Surface } from '../core/contracts';
import { clamp, lerp, rng, type Rng } from '../engine/noise';
import { Sketch } from './sketch';
import { CRICKETS, bark, chorus, cricket, gasp, growl, hey, nicker, owl, poorwill, puff, quail, shout, snort, whinny, will, yelp, yips } from './voices';

interface Fall { readonly len: number; readonly loud: number; draw(s: Sketch, r: Rng): void }

// ------------------------------------------------------------------ moccasins

/** Soft buckskin over a rawhide sole: no click, only the heel's weight and the ball rolling after it. Returns when the ball lands. */
function sole(s: Sketch, amp: number, bright: number): number {
  const { r } = s, toe = 0.058 + r() * 0.03;
  s.hiss(0, 0.034, 'band', 820 * bright, 520 * bright, 0.9, amp, 0.003, 5);
  s.hiss(toe, 0.03, 'band', 1250 * bright, 800 * bright, 1, amp * 0.5, 0.003, 5);
  s.hiss(toe - 0.02, 0.07, 'high', 3200, 4400, 0.6, amp * 0.05, 0.025, 3);
  return toe;
}

const STEP: Record<Surface, Fall> = {
  rock: { len: 0.22, loud: 0.14, draw(s, r) {
    const k = 0.94 + r() * 0.2, toe = sole(s, 0.75, k * 1.2);
    s.ring(0, 128 * k, 0.018, 0.4, 1.4); s.ring(0.001, 460 * k, 0.011, 0.12);
    s.hiss(toe, 0.11, 'band', 2300 * k, 1700 * k, 0.8, 0.14, 0.02, 3);
    s.pebble(0.03 + r() * 0.09, 0.05);
  } },
  dirt: { len: 0.24, loud: 0.13, draw(s, r) {
    const k = 0.9 + r() * 0.2;
    sole(s, 0.2, k);
    s.ring(0, 84 * k, 0.03, 0.62, 1.7);
    s.hiss(0, 0.09, 'low', 800 * k, 340, 0.7, 0.75, 0.005, 5);
    s.hiss(0.05, 0.08, 'band', 1400 * k, 1000, 0.8, 0.2, 0.014, 4);
    for (let i = 0; i < 5; i++) s.pebble(0.02 + r() * 0.12, 0.03 + r() * 0.03, 1200, 3200);
  } },
  grass: { len: 0.3, loud: 0.11, draw(s, r) {
    const k = 0.9 + r() * 0.2;
    s.ring(0, 80 * k, 0.026, 0.26, 1.6);
    s.hiss(0, 0.07, 'low', 620 * k, 300, 0.7, 0.5, 0.006, 5);
    // Dry blades part and close again.
    for (let i = 0; i < 9; i++) s.hiss(r() * 0.14, 0.03 + r() * 0.05, 'band', 2500 + r() * 3300, 2200 + r() * 2000, 1.2, 0.12 + r() * 0.14, 0.008, 4);
    s.hiss(0.01, 0.2, 'high', 2600, 3600, 0.6, 0.09, 0.045, 3);
  } },
  scree: { len: 0.55, loud: 0.17, draw(s, r) {
    const k = 0.9 + r() * 0.2;
    s.ring(0, 96 * k, 0.024, 0.32, 1.5);
    s.hiss(0, 0.13, 'band', 1250 * k, 800, 0.7, 0.75, 0.004, 4);
    s.hiss(0.03, 0.22, 'band', 2700 * k, 1900, 0.7, 0.24, 0.02, 4);
    // Loosened stones trickle away after the foot.
    for (let i = 0; i < 26; i++) { const t = -Math.log(1 - r() * 0.97) * 0.09; s.pebble(0.008 + t, (0.1 + r() * 0.22) * Math.exp(-t * 5), 1100, 5200); }
  } },
  sand: { len: 0.3, loud: 0.07, draw(s, r) {
    const k = 0.9 + r() * 0.2;
    s.ring(0, 70 * k, 0.026, 0.3, 1.5);
    s.hiss(0, 0.14, 'low', 760 * k, 300, 0.6, 0.55, 0.014, 4);
    s.hiss(0.05, 0.16, 'band', 1900 * k, 1300, 0.7, 0.16, 0.03, 3);
  } },
  brush: { len: 0.5, loud: 0.16, draw(s, r) {
    const k = 0.9 + r() * 0.2;
    s.ring(0, 82 * k, 0.024, 0.3, 1.5);
    s.hiss(0, 0.07, 'low', 700 * k, 320, 0.7, 0.4, 0.005, 5);
    // Dry twigs: a few snap, the rest scrape past the shin.
    for (let i = 0; i < 16; i++) s.hiss(r() * 0.3, 0.02 + r() * 0.06, 'band', 2200 + r() * 3600, 1900 + r() * 2000, 1.4, 0.1 + r() * 0.16, 0.005, 4);
    for (let i = 0; i < 2 + r() * 3; i++) twig(s, 0.02 + r() * 0.18, 0.3);
  } },
  water: { len: 0.7, loud: 0.13, draw(s, r) {
    const k = 0.9 + r() * 0.2;
    s.ring(0, 96 * k, 0.026, 0.26, 1.5);
    s.hiss(0, 0.2, 'band', 640 * k, 1500, 0.7, 0.6, 0.012, 4);
    s.hiss(0.03, 0.36, 'high', 2300, 3600, 0.6, 0.16, 0.05, 4);
    // Droplets and small bubbles, each one a rising chirp.
    for (let i = 0; i < 11; i++) { const f = 480 + r() * 1100; s.ring(0.04 + r() * 0.34, f * 1.5, 0.012 + r() * 0.014, 0.05 + r() * 0.1, 0.55); }
  } },
};
function twig(s: Sketch, at: number, amp: number): void { s.ring(at, 1500 + s.r() * 1600, 0.006, amp, 1.2); s.hiss(at, 0.012, 'high', 3200, 3000, 0.8, amp * 1.3, 0.0006, 5); }

// ------------------------------------------------------------------ unshod hooves

/** Horn, not iron: a hollow knock on hard ground, a drum on earth, hardly more than a breath in sand. `hard` 0..1. */
function hoof(s: Sketch, k: number, hard: number, deep: number): void {
  s.ring(0, 74 * k, 0.042, 0.9 * deep, 1.9); s.ring(0, 152 * k, 0.022, 0.42 * deep, 1.35);
  s.hiss(0, 0.05, 'low', 620 * k, 240, 0.7, 0.55 * deep, 0.002, 5);
  if (hard <= 0) return;
  // The toe rolls after the heel, a hair later and higher.
  const roll = 0.011 + s.r() * 0.009;
  s.ring(0.001, 610 * k, 0.012, 0.5 * hard, 1.1); s.ring(0.001, 1130 * k, 0.008, 0.28 * hard); s.ring(roll, 860 * k, 0.009, 0.26 * hard, 1.06);
  s.hiss(0, 0.018, 'band', 2100 * k, 1500, 1, 0.4 * hard, 0.0008, 5);
}

const HOOF: Record<Surface, Fall> = {
  rock: { len: 0.28, loud: 0.2, draw(s, r) { hoof(s, 0.92 + r() * 0.2, 1, 0.5); s.pebble(0.03 + r() * 0.08, 0.08); } },
  dirt: { len: 0.32, loud: 0.2, draw(s, r) {
    hoof(s, 0.9 + r() * 0.2, 0.16, 1);
    s.hiss(0.03, 0.12, 'band', 1300, 800, 0.8, 0.12, 0.02, 3);
    for (let i = 0; i < 7; i++) s.pebble(0.03 + r() * 0.18, 0.03 + r() * 0.04, 900, 3000);
  } },
  grass: { len: 0.32, loud: 0.16, draw(s, r) {
    hoof(s, 0.86 + r() * 0.2, 0.04, 1);
    for (let i = 0; i < 9; i++) s.hiss(r() * 0.16, 0.03 + r() * 0.05, 'band', 2300 + r() * 2600, 2000 + r() * 1500, 1.2, 0.07 + r() * 0.08, 0.008, 4);
  } },
  scree: { len: 0.7, loud: 0.21, draw(s, r) {
    hoof(s, 0.92 + r() * 0.2, 0.5, 0.75);
    s.hiss(0.01, 0.24, 'band', 1500, 900, 0.7, 0.5, 0.005, 4);
    for (let i = 0; i < 34; i++) { const t = -Math.log(1 - r() * 0.97) * 0.12; s.pebble(0.01 + t, (0.12 + r() * 0.26) * Math.exp(-t * 4), 700, 4200); }
  } },
  sand: { len: 0.34, loud: 0.12, draw(s, r) {
    hoof(s, 0.8 + r() * 0.16, 0, 0.8);
    s.hiss(0.01, 0.2, 'low', 900, 360, 0.6, 0.4, 0.02, 3); s.hiss(0.08, 0.2, 'band', 2100, 1500, 0.7, 0.1, 0.04, 3);
  } },
  brush: { len: 0.45, loud: 0.19, draw(s, r) {
    hoof(s, 0.88 + r() * 0.2, 0.08, 1);
    for (let i = 0; i < 14; i++) s.hiss(r() * 0.24, 0.02 + r() * 0.05, 'band', 2000 + r() * 3200, 1800 + r() * 1800, 1.4, 0.1 + r() * 0.16, 0.005, 4);
    for (let i = 0; i < 3; i++) twig(s, 0.01 + r() * 0.14, 0.35);
  } },
  water: { len: 0.75, loud: 0.19, draw(s, r) {
    hoof(s, 0.9 + r() * 0.2, 0.2, 0.7);
    s.hiss(0, 0.28, 'band', 520, 1700, 0.6, 0.9, 0.012, 4); s.hiss(0.03, 0.42, 'high', 2000, 3600, 0.6, 0.3, 0.04, 4);
    for (let i = 0; i < 16; i++) { const f = 380 + r() * 1100; s.ring(0.05 + r() * 0.42, f * 1.5, 0.012 + r() * 0.016, 0.06 + r() * 0.12, 0.55); }
  } },
};

// ------------------------------------------------------------------ hide, wood, sinew, stone

/** Hide, rope or wood under strain: stick and slip, a train of tiny releases through a few modes. */
function fibre(s: Sketch, at: number, len: number, hz: number, amp: number, pitch = 1): void {
  const { r } = s, tone = pitch * (0.85 + r() * 0.4);
  let t = 0;
  while (t < len) {
    const u = t / len, a = amp * Math.sin(Math.PI * u) ** 1.4 * (0.6 + r() * 0.5);
    s.ring(at + t, 312 * tone, 0.009, a); s.ring(at + t, 705 * tone, 0.007, a * 0.7, 1.05); s.ring(at + t, 1330 * tone, 0.005, a * 0.45); s.ring(at + t, 2240 * tone, 0.003, a * 0.22);
    t += (1 / (hz * (0.75 + 0.9 * Math.sin(Math.PI * u * 0.8)))) * (0.8 + r() * 0.4);
  }
}
/** A dry pole knocking on another. */
function pole(s: Sketch, at: number, k: number, amp: number): void {
  s.ring(at, 176 * k, 0.034, 0.7 * amp, 1.12); s.ring(at, 431 * k, 0.02, 0.45 * amp); s.ring(at, 905 * k, 0.011, 0.26 * amp); s.ring(at, 1580 * k, 0.006, 0.14 * amp);
  s.hiss(at, 0.02, 'band', 1300 * k, 800, 0.9, 0.4 * amp, 0.001, 5);
}

interface Take { readonly n: number; readonly sec: number; readonly loud: number; readonly rumble?: number; readonly loop?: boolean; draw(s: Sketch, v: number): void }
export type TakeName =
  | 'creak' | 'blade' | 'snap' | 'slide' | 'knock' | 'bend' | 'string' | 'stick' | 'clatter' | 'body' | 'blow' | 'musket' | 'thump' | 'pulse'
  | 'leaves' | 'crackle' | 'cricket' | 'owl' | 'quail' | 'yips' | 'chorus' | 'poorwill' | 'will'
  | 'snort' | 'puff' | 'nicker' | 'whinny' | 'bark' | 'growl' | 'yelp' | 'hey' | 'shout' | 'gasp';

/** `n` variants each, so that nothing is heard twice in a row. */
export const TAKES: Record<TakeName, Take> = {
  /** Rawhide, belts and a horse's rope. */
  creak: { n: 4, sec: 1.05, loud: 0.09, rumble: 120, draw(s, v) {
    const { r } = s;
    fibre(s, 0.02, 0.4 + r() * 0.45, 30 + r() * 26, 0.6);
    if (v % 2) fibre(s, 0.3, 0.4, 52 + r() * 20, 0.3);
    s.hiss(0.02, 0.7, 'band', 1500, 2300, 0.9, 0.05, 0.2, 2.5);
  } },
  /** One pull of the knife through rawhide. */
  blade: { n: 5, sec: 0.26, loud: 0.07, rumble: 160, draw(s, v) {
    const { r } = s, up = v % 2 === 0;
    s.hiss(0, 0.17, 'band', up ? 2500 : 3300, up ? 3500 : 2400, 1.1, 0.5, 0.04, 2.2); s.hiss(0.01, 0.15, 'high', 5200, 6000, 0.7, 0.12, 0.05, 2);
    fibre(s, 0.01, 0.15, 118 + r() * 50, 0.3, 1.5);
  } },
  /** The hobble lets go and drops in the dust. */
  snap: { n: 2, sec: 0.5, loud: 0.13, rumble: 60, draw(s) {
    s.ring(0, 540, 0.012, 0.5, 1.5); s.ring(0, 1240, 0.007, 0.35, 1.2); s.hiss(0, 0.03, 'band', 2200, 900, 0.9, 0.7, 0.0008, 5);
    s.hiss(0.16, 0.07, 'low', 700, 300, 0.7, 0.55, 0.004, 5); s.ring(0.16, 92, 0.026, 0.3, 1.5); s.hiss(0.19, 0.09, 'band', 1700, 1200, 0.8, 0.1, 0.02, 4);
  } },
  /** A gate pole drawn through its notch. */
  slide: { n: 3, sec: 0.75, loud: 0.1, rumble: 80, draw(s) {
    const { r } = s, k = 0.9 + r() * 0.25;
    s.hiss(0.01, 0.62, 'band', 390 * k, 560 * k, 2.4, 0.7, 0.14, 1.6); s.hiss(0.01, 0.6, 'band', 1250 * k, 1700 * k, 1.3, 0.2, 0.16, 1.6);
    fibre(s, 0.03, 0.55, 46 + r() * 20, 0.34, 0.62);
  } },
  knock: { n: 3, sec: 0.42, loud: 0.17, rumble: 70, draw(s, v) { const { r } = s, k = 0.9 + r() * 0.22; pole(s, 0, k, 1); pole(s, 0.1 + r() * 0.05, k * 1.07, 0.34); if (v === 1) pole(s, 0.21, k * 0.96, 0.18); } },
  /** Bow limbs and sinew taking the strain. */
  bend: { n: 2, sec: 0.95, loud: 0.05, rumble: 140, draw(s) { fibre(s, 0.02, 0.8, 24, 0.5, 0.85); fibre(s, 0.35, 0.5, 60, 0.24, 1.6); s.hiss(0, 0.8, 'band', 2100, 3100, 1.1, 0.06, 0.3, 1.5); } },
  /** Loosed: the string's slap, the hum of the limbs, the arrow leaving. */
  string: { n: 3, sec: 0.5, loud: 0.15, rumble: 60, draw(s, v) {
    const k = 0.95 + v * 0.05;
    s.ring(0, 168 * k, 0.05, 0.6, 1.3); s.ring(0, 337 * k, 0.03, 0.32, 1.2); s.ring(0.001, 690 * k, 0.012, 0.2);
    s.hiss(0, 0.045, 'band', 1900 * k, 600, 0.9, 0.7, 0.001, 5); s.hiss(0.012, 0.3, 'band', 3400, 1300, 1.3, 0.22, 0.02, 4);
  } },
  /** An arrow driven into earth, the shaft shivering after. */
  stick: { n: 3, sec: 0.6, loud: 0.13, draw(s) {
    const k = 0.92 + s.r() * 0.18;
    s.ring(0, 138 * k, 0.018, 0.7, 1.7); s.hiss(0, 0.06, 'low', 1300, 420, 0.7, 0.8, 0.001, 5); s.ring(0.002, 640 * k, 0.018, 0.22);
    for (let i = 0; i < 9; i++) s.ring(0.012 + i * 0.03, 268 * k, 0.012, 0.2 * Math.exp(-i * 0.42));
  } },
  /** An arrow on stone: a hard tick, then cane skipping away. */
  clatter: { n: 3, sec: 0.75, loud: 0.15, rumble: 120, draw(s) {
    const { r } = s;
    s.ring(0, 2350, 0.01, 0.6, 1.05); s.ring(0, 3720, 0.006, 0.4); s.hiss(0, 0.014, 'high', 3000, 3000, 0.8, 0.5, 0.0005, 5);
    for (let i = 0, t = 0.05; i < 6; i++, t += 0.045 + r() * 0.07) { const a = 0.5 * Math.exp(-i * 0.35), f = 820 + r() * 700; s.ring(t, f, 0.011, a); s.ring(t, f * 2.3, 0.006, a * 0.5); s.hiss(t, 0.01, 'band', 3000, 2600, 1, a * 0.4, 0.0006, 5); }
    for (let i = 0; i < 6; i++) s.pebble(0.05 + r() * 0.4, 0.05 + r() * 0.07);
  } },
  /** A man goes down: knees, then the rest of him. */
  body: { n: 2, sec: 0.8, loud: 0.2, rumble: 34, draw(s) {
    const { r } = s, at = 0.17 + r() * 0.05;
    s.ring(0, 78, 0.035, 0.45, 1.5); s.hiss(0, 0.1, 'low', 620, 260, 0.7, 0.5, 0.006, 4);
    s.ring(at, 56, 0.07, 1, 1.7); s.hiss(at, 0.17, 'low', 520, 170, 0.7, 1, 0.005, 4); s.hiss(at + 0.03, 0.3, 'band', 1500, 900, 0.7, 0.12, 0.05, 3);
    s.ring(at + 0.13, 88, 0.03, 0.35, 1.4);
  } },
  /** Hardwood on a skull or a shoulder. Short and dull; nothing to enjoy. */
  blow: { n: 2, sec: 0.25, loud: 0.21, rumble: 40, draw(s) { s.ring(0, 112, 0.024, 0.9, 1.7); s.ring(0.001, 330, 0.01, 0.35); s.hiss(0, 0.045, 'low', 1100, 320, 0.8, 0.9, 0.001, 5); s.hiss(0.004, 0.05, 'band', 1500, 700, 0.8, 0.22, 0.002, 5); } },
  /** Black powder: the crack, then the boom that pushes the air. */
  musket: { n: 2, sec: 1.9, loud: 0.34, rumble: 26, draw(s, v) {
    const k = v ? 0.93 : 1;
    s.hiss(0, 0.02, 'high', 2400, 2400, 0.7, 2.2, 0.0004, 4); s.hiss(0, 0.09, 'band', 1500 * k, 500, 0.6, 1.8, 0.0006, 5);
    s.ring(0.003, 47 * k, 0.17, 1.5, 2.3); s.ring(0.003, 94 * k, 0.07, 0.8, 1.7);
    s.hiss(0.004, 0.75, 'low', 1700 * k, 130, 0.7, 2.4, 0.004, 5.5); s.hiss(0.05, 1.8, 'low', 420, 90, 0.7, 0.7, 0.08, 4);
  } },
  /** Landing on both feet from a horse's back, or a rider's weight arriving on one. */
  thump: { n: 2, sec: 0.35, loud: 0.15, draw(s) { s.ring(0, 82, 0.034, 0.7, 1.6); s.hiss(0, 0.1, 'low', 720, 280, 0.7, 0.7, 0.004, 5); fibre(s, 0.05, 0.2, 60, 0.12); } },
  /** One's own heart, low in the ears. */
  pulse: { n: 1, sec: 0.55, loud: 0.2, rumble: 18, draw(s) { s.ring(0.004, 47, 0.045, 1, 1.35); s.ring(0.19, 42, 0.038, 0.66, 1.3); } },

  /** Grama grass and mesquite leaves rubbing together, in small companies. */
  leaves: { n: 1, sec: 7.3, loud: 0.14, loop: true, draw(s) {
    const { r } = s;
    for (let c = 0; c < 46; c++) { const at = r() * 7.3, spread = 0.2 + r() * 0.7, a = 0.05 + r() * 0.13; for (let i = 0; i < 22; i++) s.hiss(at + r() * spread, 0.015 + r() * 0.06, 'band', 2100 + r() * 4200, 1900 + r() * 2600, 1.2, a * (0.4 + r()), 0.008, 3); }
  } },
  /** Dry juniper burning: many faint ticks, a few round pops. */
  crackle: { n: 1, sec: 6.5, loud: 0.16, loop: true, draw(s) {
    const { r } = s;
    for (let i = 0; i < 210; i++) s.hiss(r() * 6.5, 0.004 + r() * 0.012, 'band', 1200 + r() * 4200, 1600, 1.6, 0.05 + r() ** 5 * 0.7, 0.0006, 4);
    for (let i = 0; i < 13; i++) { const t = r() * 6.5, a = 0.12 + r() * 0.24; s.ring(t, 320 + r() * 500, 0.007, a, 1.6); s.hiss(t, 0.03, 'band', 1500, 700, 0.9, a, 0.0008, 5); }
  } },
  cricket: { n: 4, sec: 0, loud: 0.12, loop: true, draw: cricket },

  owl: { n: 1, sec: 2.6, loud: 0.24, rumble: 90, draw: owl },
  quail: { n: 1, sec: 0.75, loud: 0.2, rumble: 300, draw: quail },
  yips: { n: 2, sec: 1.75, loud: 0.21, rumble: 200, draw: yips },
  chorus: { n: 1, sec: 7.6, loud: 0.2, rumble: 200, draw: chorus },
  will: { n: 1, sec: 2.6, loud: 0.24, rumble: 300, draw: will },
  poorwill: { n: 1, sec: 8.6, loud: 0.2, rumble: 300, draw: poorwill },

  snort: { n: 3, sec: 0.75, loud: 0.17, draw: snort },
  puff: { n: 2, sec: 0.26, loud: 0.12, rumble: 90, draw: puff },
  nicker: { n: 2, sec: 1.05, loud: 0.15, draw: nicker },
  whinny: { n: 2, sec: 2.1, loud: 0.22, rumble: 110, draw: whinny },
  bark: { n: 4, sec: 0.3, loud: 0.27, rumble: 80, draw: bark },
  growl: { n: 1, sec: 3.1, loud: 0.17, loop: true, draw: growl },
  yelp: { n: 2, sec: 0.65, loud: 0.21, rumble: 200, draw: yelp },
  hey: { n: 2, sec: 0.55, loud: 0.2, rumble: 80, draw: hey },
  shout: { n: 3, sec: 0.9, loud: 0.28, rumble: 90, draw: shout },
  gasp: { n: 2, sec: 0.7, loud: 0.13, rumble: 80, draw: gasp },
};

// ------------------------------------------------------------------ the beds

/** Endless soft noise, tilted toward the low end and cross-faded at the seam. */
function drawNoise(rate: number, seconds: number, seed: number): Float32Array<ArrayBuffer> {
  const n = Math.floor(rate * seconds), fade = Math.floor(rate * 0.25), raw = new Float32Array(n + fade), out = new Float32Array(n), r = rng(seed);
  let a = 0, b = 0, c = 0, d = 0;
  for (let i = 0; i < raw.length; i++) {
    const w = r() * 2 - 1;
    a = 0.9976 * a + w * 0.099; b = 0.963 * b + w * 0.2965; c = 0.57 * c + w * 1.0527;
    d = 0.9995 * d + 0.0005 * (a + b + c);
    raw[i] = (a + b + c + w * 0.1848 - d) * 0.16;
  }
  for (let i = 0; i < n; i++) { const k = i < fade ? i / fade : 1; out[i] = raw[i] * Math.sqrt(k) + (k < 1 ? raw[n + i] * Math.sqrt(1 - k) : 0); }
  return out;
}

/** What a stone canyon gives back: a few clear slaps off far walls, then a long darkening wash. */
function drawCanyon(rate: number, seconds: number, seed: number): Float32Array<ArrayBuffer> {
  const n = Math.floor(rate * seconds), out = new Float32Array(n), r = rng(seed);
  let lp = 0, lp2 = 0;
  for (let i = 0; i < n; i++) {
    const t = i / rate, k = 1 - Math.exp((-2 * Math.PI * lerp(4800, 520, clamp(t / (seconds * 0.7)))) / rate);
    lp += (r() * 2 - 1 - lp) * k; lp2 += (lp - lp2) * k;
    out[i] = lp2 * Math.min(1, t / 0.09) * Math.exp((-6.2 * t) / seconds) / Math.sqrt(k);
  }
  for (let q = 0; q < 9; q++) {
    const at = 0.05 + 0.9 * (q / 9) ** 1.3 + r() * 0.05, w = Math.floor(rate * (0.002 + at * 0.007)), i0 = Math.floor(at * rate), a = (r() > 0.5 ? 1 : -1) * 3.2 * Math.exp(-2.6 * at);
    for (let i = 0; i < w && i0 + i < n; i++) out[i0 + i] += a * Math.sin((Math.PI * i) / w) / Math.sqrt(w / 60);
  }
  return out;
}

// ------------------------------------------------------------------ what the workers are asked for

export const STEP_VARIANTS = 5, HOOF_VARIANTS = 4;
export const SURFACES: readonly Surface[] = ['sand', 'dirt', 'grass', 'brush', 'scree', 'rock', 'water'];

/** Name and variant; `noise` and `canyon` give their seconds and seed instead. */
export type SoundJob = readonly ['step' | 'hoof', Surface, number] | readonly [TakeName, number] | readonly ['noise' | 'canyon', number, number];

export function drawSound(job: SoundJob, rate: number): Float32Array<ArrayBuffer> {
  switch (job[0]) {
    case 'step': case 'hoof': {
      const [kind, surface, v] = job, def = (kind === 'step' ? STEP : HOOF)[surface], s = new Sketch(rate, def.len, (kind === 'step' ? 9000 : 15000) + v * 77 + SURFACES.indexOf(surface) * 1301);
      def.draw(s, s.r);
      return s.finish(def.loud);
    }
    case 'noise': return drawNoise(rate, job[1], job[2]);
    case 'canyon': return drawCanyon(rate, job[1], job[2]);
    default: {
      const [name, v] = job, t = TAKES[name], s = new Sketch(rate, name === 'cricket' ? CRICKETS[v].loop : t.sec, 4100 + v * 31 + name.length * 997 + name.charCodeAt(0) * 13 + name.charCodeAt(1), t.loop);
      t.draw(s, v);
      return s.finish(t.loud, t.rumble);
    }
  }
}

const NAMES = Object.keys(TAKES) as TakeName[];
/** Everything the night will ask for, the longest first so the workers finish together. */
export const SOUND_LIST: readonly SoundJob[] = [
  ['noise', 6, 21], ['noise', 6, 22], ['canyon', 3.4, 11], ['canyon', 3.4, 12],
  ...[...NAMES].sort((a, b) => TAKES[b].sec - TAKES[a].sec).flatMap((name) => Array.from({ length: TAKES[name].n }, (_, v): SoundJob => [name, v])),
  ...SURFACES.flatMap((s) => Array.from({ length: HOOF_VARIANTS }, (_, v): SoundJob => ['hoof', s, v])),
  ...SURFACES.flatMap((s) => Array.from({ length: STEP_VARIANTS }, (_, v): SoundJob => ['step', s, v])),
];
