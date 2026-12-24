import { clamp, lerp, smooth } from '../../engine/noise';
import { HIP_Y, LEG, P, type Pose } from './rig';

/** What a pose needs to know about the moment. Lengths are canonical metres (a 1.75 m body). */
export interface Moment {
  /** Seconds, already offset per person. */
  t: number;
  /** Gait cycles travelled. */
  phase: number;
  speed: number;
  /** Seat height for benches. */
  seat: number;
  /** Ground height under each foot relative to the root, beyond what `grade` explains. */
  groundL: number;
  groundR: number;
  /** 0 young .. 1 old: stoops and slows. */
  age: number;
  /** Rise per metre in the direction of travel. */
  grade: number;
  /** 0..1, how far a pose with a course has come: string drawn, club swung, leg over the horse. */
  k: number;
  /** 0 upright .. 1 done from a crouch, for poses that know both. */
  low: number;
}
export type PoseFn = (p: Pose, m: Moment) => void;
type V = readonly [number, number, number];

const put = (p: Pose, i: number, x: number, y: number, z: number): void => { p[i] = x; p[i + 1] = y; p[i + 2] = z; };
const S = Math.sin;
const TAU = Math.PI * 2;
const mirror = (p: Pose, hand: number, elbow: number, side: 1 | -1, h: V, e: V): void => {
  put(p, hand, side * h[0], h[1], h[2]);
  put(p, elbow, side * e[0], e[1], e[2]);
};
const hands = (p: Pose, h: V, e: V, chest: number): void => {
  mirror(p, P.handL, P.elbowL, 1, h, e); mirror(p, P.handR, P.elbowR, -1, h, e);
  p[P.chestL] = p[P.chestR] = chest;
};
const right = (p: Pose, x: number, y: number, z: number, ex: number, ey: number, ez: number, chest = 1): void => { put(p, P.handR, x, y, z); put(p, P.elbowR, ex, ey, ez); p[P.chestR] = chest; };
const left = (p: Pose, x: number, y: number, z: number, ex: number, ey: number, ez: number, chest = 1): void => { put(p, P.handL, x, y, z); put(p, P.elbowL, ex, ey, ez); p[P.chestL] = chest; };
const aim = (p: Pose, x: number, y: number, z: number): void => { put(p, P.tool, x, y, z); p[P.toolFree] = 1; };

function stand(p: Pose, m: Moment): void {
  p.fill(0);
  const breath = S(m.t * 1.45);
  const shift = S(m.t * 0.31) * 0.7 + S(m.t * 0.13 + 1) * 0.3;
  put(p, P.hipX, shift * 0.026, HIP_Y + 0.024 - m.age * 0.012, 0);
  p[P.hipRoll] = -shift * 0.035;
  p[P.hipYaw] = S(m.t * 0.17) * 0.05;
  p[P.lean] = shift * 0.05;
  p[P.bend] = 0.03 + breath * 0.012 + m.age * 0.2;
  p[P.headPitch] = -0.03 - m.age * 0.1 - breath * 0.008;
  p[P.headYaw] = S(m.t * 0.23 + 2) * 0.22 + S(m.t * 0.071) * 0.2;
  p[P.shrug] = breath * 0.12;
  hands(p, [0.268, 0.915, 0.045], [0.25, 0, -1], 1);
  put(p, P.footL, 0.105, LEG.ankle + m.groundL, 0.015); put(p, P.footR, -0.105, LEG.ankle + m.groundR, -0.02);
  put(p, P.kneeL, 0.16, 0, 1); put(p, P.kneeR, -0.16, 0, 1);
  p[P.turnL] = 0.16; p[P.turnR] = -0.16;
}

/** Distance covered by one full gait cycle (two steps) at a given speed; shorter on slopes. */
export const strideFor = (speed: number, grade = 0): number => {
  const flat = lerp(0.72, 1.36, clamp(speed / 1.45)) + smooth(1.6, 4.4, speed) * 1.5 + Math.max(0, speed - 4) * 0.33;
  return flat * (grade > 0 ? 1 - 0.36 * clamp(grade / 0.6) : 1 - 0.16 * clamp(-grade / 0.6));
};

/** Catmull-Rom through a foot path sampled at uneven moments of the swing. */
const AT = [0, 0.3, 0.5, 0.75, 0.9, 1];
function path(k: ArrayLike<number>, s: number): number {
  let i = 0;
  while (i < 4 && s > AT[i + 1]) i++;
  const h = AT[i + 1] - AT[i], t = (s - AT[i]) / h;
  const slope = (j: number): number => (j <= 0 ? (k[1] - k[0]) / AT[1] : j >= 5 ? (k[5] - k[4]) / (1 - AT[4]) : (k[j + 1] - k[j - 1]) / (AT[j + 1] - AT[j - 1]));
  const a = slope(i) * h, b = slope(i + 1) * h, t2 = t * t, t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * k[i] + (t3 - 2 * t2 + t) * a + (3 * t2 - 2 * t3) * k[i + 1] + (t3 - t2) * b;
}
const kz = new Float64Array(6), ky = new Float64Array(6), ka = new Float64Array(6);

/** Walking below ~2 m/s, distance running above ~3: low bounce, quiet head, compact arms. */
function gait(p: Pose, m: Moment): void {
  stand(p, m);
  const v = m.speed;
  const run = smooth(1.9, 3.1, v), fast = smooth(5.6, 10.6, v), amt = smooth(0, 0.7, v);
  const up = clamp(m.grade / 0.55), down = clamp(-m.grade / 0.55);
  const stride = strideFor(v, m.grade);
  // The planted foot must travel exactly as fast as the ground, so contact time follows from stride.
  const reach = lerp(0.61 * stride, lerp(0.84, 0.92, fast) * (1 - 0.16 * up), run);
  const duty = reach / stride;
  const front = lerp(reach * 0.52, reach * 0.385, run), back = front - reach;
  const lift = lerp(0.33, 0.52, fast) + up * 0.05 - down * 0.06;
  const leg = (foot: number, knee: number, toe: number, turn: number, side: number, off: number, ground: number): void => {
    const ph = (((m.phase + off) % 1) + 1) % 1;
    let z: number, y: number, a: number;
    if (ph < duty) {
      const s = ph / duty;
      const roll = smooth(lerp(0.55, 0.42, run), 1, s);
      z = lerp(front, back, s) + roll * lerp(0.07, 0.05, run);
      y = roll * lerp(0.085, 0.11, run);
      a = roll * lerp(0.75, 0.95, run) - smooth(0.16, 0, s) * lerp(0.28, 0.1 + down * 0.16, run);
    } else {
      const s = (ph - duty) / (1 - duty);
      const e = s * s * (3 - 2 * s);
      const wz = lerp(back + 0.07, front, e), wy = lerp(0.085, 0, e) + S(s * Math.PI) * 0.055, wa = lerp(0.75, -0.28, smooth(0, 0.75, s));
      if (run > 0) {
        // Heel gathers under the hip, the knee drives through, the foot reaches and pulls back to land.
        kz[0] = back + 0.05; kz[1] = lerp(-0.42, -0.46, fast); kz[2] = lerp(-0.2, -0.17, fast); kz[3] = lerp(0.13, 0.2, fast) + up * 0.05; kz[4] = front + 0.035; kz[5] = front;
        ky[0] = 0.11; ky[1] = lift; ky[2] = lift * 0.98; ky[3] = lerp(0.17, 0.27, fast) + up * 0.08; ky[4] = 0.06 + fast * 0.035; ky[5] = 0;
        ka[0] = 0.95; ka[1] = lerp(1.45, 1.75, fast); ka[2] = lerp(1.15, 1.35, fast); ka[3] = 0.3; ka[4] = -0.08; ka[5] = -0.1 - down * 0.16;
        z = lerp(wz, path(kz, s), run); y = lerp(wy, path(ky, s), run); a = lerp(wa, path(ka, s), run);
      } else { z = wz; y = wy; a = wa; }
    }
    put(p, foot, side * lerp(0.085, 0.062, run), LEG.ankle + y * amt + ground + m.grade * z * amt, z * amt);
    put(p, knee, side * lerp(0.06, 0.03, run), 0.1, 1);
    // The sole meets the slope while it is planted.
    p[toe] = (a - Math.atan(m.grade) * smooth(0.12, 0, y)) * amt; p[turn] = side * lerp(0.08, 0.03, run);
  };
  leg(P.footL, P.kneeL, P.toeL, P.turnL, 1, 0, m.groundL);
  leg(P.footR, P.kneeR, P.toeR, P.turnR, -1, 0.5, m.groundR);
  // Walking vaults over the planted leg; running sinks into it and flies between steps.
  const walkBob = -Math.cos((m.phase + 0.02) * TAU * 2) * 0.014, runBob = -Math.cos((m.phase - duty * 0.5) * TAU * 2) * lerp(0.034, 0.028, fast) * (1 - up * 0.3);
  const L = Math.cos(m.phase * TAU), load = Math.cos((m.phase - duty * 0.5) * TAU);
  put(p, P.hipX, load * 0.012 * amt, HIP_Y + lerp(0.008 - 0.018 * amt, -0.016 - fast * 0.012 - up * 0.02 - down * 0.035, run) + lerp(walkBob, runBob, run) * amt + Math.min(m.groundL, m.groundR) * 0.6, lerp(0, 0.015 + up * 0.03 - down * 0.02, run));
  p[P.hipYaw] = -L * lerp(0.1, 0.13, run) * amt;
  p[P.twist] = L * lerp(0.2, 0.3 + fast * 0.08, run) * amt;
  p[P.hipRoll] = load * lerp(0.03, 0.045, run) * amt; p[P.lean] = -load * 0.05 * amt;
  p[P.hipPitch] = (lerp(0.02, 0.08 + fast * 0.13, run) + up * 0.14 * lerp(0.6, 1, run) - down * 0.1) * amt;
  p[P.bend] = (lerp(0.035, 0.1 + fast * 0.11, run) + up * 0.12 - down * 0.03) * amt + 0.02 + m.age * 0.18;
  p[P.headPitch] = -(p[P.hipPitch] + p[P.bend]) * 0.8 - m.age * 0.06 - run * up * 0.06;
  p[P.headYaw] = p[P.headYaw] * (1 - amt * 0.85) - (p[P.hipYaw] + p[P.twist]) * 0.9 * amt;
  const arm = (hand: number, elbow: number, side: number, w: number): void => {
    // w: 1 hand forward .. -1 elbow back.
    const f = w * 0.5 + 0.5, g = Math.max(w, 0);
    const big = 1 + fast * 0.5;
    put(p, hand, side * lerp(0.262, lerp(0.235, 0.125, f), run), lerp(0.925 + g * 0.05, lerp(1.055 - fast * 0.03, 1.29 + fast * 0.1, f) - down * 0.03, run), lerp(0.05 + w * 0.17, lerp(0.005 - 0.11 * fast, 0.235 * big, f), run * amt));
    put(p, elbow, side * lerp(0.35, 0.42 + down * 0.35, run), -0.15, -1);
  };
  arm(P.handL, P.elbowL, 1, -Math.cos((m.phase + 0.03) * TAU) * amt); arm(P.handR, P.elbowR, -1, Math.cos((m.phase + 0.03) * TAU) * amt);
  // Cloth streams a little behind a runner and swings with the hips.
  p[P.hemZ] = -(0.05 + fast * 0.16) * run; p[P.hemX] = -S(m.phase * TAU) * 0.05 * amt;
}

/** Low and quiet: a crouched walk, or resting on the haunches when still. */
function crouch(p: Pose, m: Moment): void {
  gait(p, m);
  const go = smooth(0.1, 0.7, m.speed);
  put(p, P.hipX, p[P.hipX], lerp(0.5, 0.63, go), lerp(-0.12, -0.08, go));
  p[P.hipPitch] = lerp(0.35, 0.42, go); p[P.bend] = 0.45; p[P.headPitch] = -0.66;
  put(p, P.footL, lerp(0.13, 0.1, go), lerp(LEG.ankle + m.groundL, p[P.footL + 1], go), lerp(0.12, p[P.footL + 2] * 0.85, go));
  put(p, P.footR, lerp(-0.13, -0.1, go), lerp(LEG.ankle + 0.05 + m.groundR, p[P.footR + 1], go), lerp(-0.16, p[P.footR + 2] * 0.85, go));
  p[P.toeR] = lerp(0.5, p[P.toeR], go); p[P.toeL] *= go;
  put(p, P.kneeL, 0.32, 0.1, 1); put(p, P.kneeR, -0.32, 0, 1);
  hands(p, [0.2, lerp(0.55, 0.7, go), 0.32], [0.7, 0.1, -0.7], 0);
}

/** Leading an animal: the rope hand rides at the waist, slightly behind. */
const lead: PoseFn = (p, m) => {
  gait(p, m);
  const pull = S(m.phase * TAU) * 0.025 + S(m.t * 0.7) * 0.015;
  right(p, -0.27, 1.02 + pull, 0.06 - pull, -0.5, -0.1, -0.9);
  p[P.palmR] = 0.4;
};

function crossLegs(p: Pose, m: Moment): void {
  stand(p, m);
  const b = S(m.t * 1.35);
  put(p, P.hipX, 0, 0.155, -0.05);
  p[P.hipRoll] = 0; p[P.hipPitch] = -0.12; p[P.bend] = 0.3 + b * 0.012 + m.age * 0.12; p[P.headPitch] = -0.14; p[P.lean] = S(m.t * 0.2) * 0.02;
  put(p, P.footL, -0.13, 0.055, 0.27); put(p, P.footR, 0.13, 0.05, 0.19);
  put(p, P.kneeL, 1, 0.22, 0.42); put(p, P.kneeR, -1, 0.22, 0.42);
  p[P.toeL] = p[P.toeR] = 0.9; p[P.turnL] = -1.25; p[P.turnR] = 1.25;
  hands(p, [0.31, 0.29, 0.27], [0.8, -0.25, -0.6], 0);
}

function bench(p: Pose, m: Moment): void {
  stand(p, m);
  const s = m.seat || 0.34;
  put(p, P.hipX, 0, s + 0.105, -0.06);
  p[P.hipRoll] = 0; p[P.bend] = 0.2 + S(m.t * 1.35) * 0.012 + m.age * 0.12; p[P.headPitch] = -0.1;
  put(p, P.footL, 0.125, LEG.ankle, 0.4); put(p, P.footR, -0.13, LEG.ankle, 0.31);
  put(p, P.kneeL, 0.2, 1, 0.6); put(p, P.kneeR, -0.25, 1, 0.6);
  hands(p, [0.15, s + 0.22, 0.3], [0.8, -0.2, -0.6], 0);
}

/** Thrown off balance: pitched forward, arms out, feet hunting for ground. */
const stumble: PoseFn = (p, m) => {
  gait(p, m);
  const w = S(m.t * 17);
  p[P.bend] += 0.62; p[P.headPitch] -= 0.3; p[P.lean] += w * 0.16;
  put(p, P.handL, 0.55, 1.02 + w * 0.16, 0.34); put(p, P.handR, -0.55, 1.02 - w * 0.16, 0.3);
};

function kneel(p: Pose, m: Moment): void {
  stand(p, m);
  put(p, P.hipX, 0, 0.3, -0.12);
  p[P.hipRoll] = 0; p[P.hipPitch] = 0.1; p[P.bend] = 0.22 + S(m.t * 1.35) * 0.012 + m.age * 0.08; p[P.headPitch] = 0.12; p[P.headYaw] *= 0.4;
  put(p, P.footL, 0.1, 0.07, -0.3); put(p, P.footR, -0.1, 0.07, -0.3);
  put(p, P.kneeL, 0.25, -0.5, 1); put(p, P.kneeR, -0.25, -0.5, 1);
  p[P.toeL] = p[P.toeR] = 1.7;
  hands(p, [0.17, 0.42, 0.2], [0.8, -0.1, -0.6], 0);
}

const talk: PoseFn = (p, m) => {
  stand(p, m);
  const on = smooth(-0.2, 0.5, S(m.t * 0.37) + 0.4 * S(m.t * 0.9));
  const g = S(m.t * 2.3), g2 = S(m.t * 1.7 + 1);
  put(p, P.handR, lerp(-0.262, -0.22 - g * 0.05, on), lerp(0.915, 1.19 + g2 * 0.05, on), lerp(0.045, 0.31 + g * 0.04, on)); put(p, P.elbowR, -0.5, -0.4, -0.8);
  p[P.palmR] = -0.7 * on;
  const l = on * smooth(0.2, 0.9, S(m.t * 0.53));
  put(p, P.handL, lerp(0.262, 0.2 + g2 * 0.05, l), lerp(0.915, 1.13 - g * 0.05, l), lerp(0.045, 0.3, l)); put(p, P.elbowL, 0.5, -0.4, -0.8);
  p[P.headPitch] += S(m.t * 1.9) * 0.04 * on; p[P.headYaw] *= 0.35;
};

/** Legs from standing or walking down to a crouch, by `low`. */
function stance(p: Pose, m: Moment, low = m.low): void { if (low > 0.5) crouch(p, m); else gait(p, m); }

/** On one knee at a horse's forefeet, sawing through rawhide; the left hand holds the hobble taut. */
const cut: PoseFn = (p, m) => {
  stand(p, m);
  const q = S(m.t * 13) , tug = S(m.t * 3.1) * 0.01;
  put(p, P.hipX, 0, 0.47, -0.14);
  p[P.hipRoll] = 0; p[P.hipYaw] = 0.08; p[P.hipPitch] = 0.5; p[P.bend] = 0.5 + tug; p[P.twist] = -0.05 + q * 0.012; p[P.headPitch] = -0.1; p[P.headYaw] = S(m.t * 0.7) * 0.16;
  put(p, P.footL, 0.15, LEG.ankle + m.groundL, 0.2); put(p, P.kneeL, 0.4, 0.6, 1);
  put(p, P.footR, -0.12, 0.09 + m.groundR, -0.42); put(p, P.kneeR, -0.25, -0.4, 1); p[P.toeR] = 1.3;
  left(p, 0.09, 0.17 + tug, 0.52, 0.9, 0.35, -0.4, 0); p[P.palmL] = 0.5;
  right(p, -0.045 + q * 0.012, 0.19 + tug, 0.47 + q * 0.035, -0.9, 0.4, -0.4, 0); p[P.palmR] = -0.7;
  aim(p, 0.75, -0.25, 0.35);
};

/** On his knees over the fire drill, the stick between flat palms. `k` is how high up the stick they are, `low` how far the right one is ahead. */
const drill: PoseFn = (p, m) => {
  kneel(p, m);
  const y = lerp(0.2, 0.54, m.k), s = (m.low - 0.5) * 2;
  put(p, P.hipX, 0, 0.36, -0.2); p[P.hipPitch] = 0.42; p[P.bend] = 0.42 - 0.1 * m.k; p[P.headPitch] = 0.05; p[P.headYaw] = 0; p[P.twist] = s * 0.03;
  left(p, 0.022, y, 0.44 - s * 0.055, 0.95, 0.25, -0.35, 0); right(p, -0.022, y, 0.44 + s * 0.055, -0.95, 0.25, -0.35, 0);
  p[P.palmL] = p[P.palmR] = 0.2;
};
/** Down on his elbows, breathing on a nest of tinder held in both hands. `k` is the breath. */
const blow: PoseFn = (p, m) => {
  kneel(p, m);
  put(p, P.hipX, 0, 0.36, -0.24); p[P.hipPitch] = 0.62; p[P.bend] = 0.62 + 0.05 * m.k; p[P.headPitch] = -0.2 + 0.08 * m.k; p[P.headYaw] = 0;
  left(p, 0.07, 0.2 + 0.03 * m.k, 0.5, 0.9, -0.2, -0.3, 0); right(p, -0.07, 0.2 + 0.03 * m.k, 0.5, -0.9, -0.2, -0.3, 0);
  p[P.palmL] = p[P.palmR] = 1.2;
};

/** Both hands under a gate pole: lift it from its notch, walk it aside. `k` runs over one pole. */
const rails: PoseFn = (p, m) => {
  stand(p, m);
  const lift = smooth(0, 0.3, m.k) * (1 - smooth(0.8, 1, m.k)), side = smooth(0.25, 0.8, m.k), y = lerp(0.86, 0.98, lift);
  put(p, P.hipX, -side * 0.12, 0.82 + lift * 0.06, -0.06);
  p[P.hipYaw] = -side * 0.35; p[P.twist] = -side * 0.4; p[P.hipPitch] = 0.18; p[P.bend] = 0.32 - lift * 0.1; p[P.headPitch] = -0.3; p[P.headYaw] = S(m.t * 0.8) * 0.4; p[P.hipRoll] = 0;
  put(p, P.footL, 0.17, LEG.ankle + m.groundL, 0.12); put(p, P.footR, -0.2 - side * 0.05, LEG.ankle + m.groundR, -0.12);
  left(p, 0.24 - side * 0.32, y, 0.4 - side * 0.05, 0.8, -0.3, -0.5, 0); right(p, -0.2 - side * 0.34, y, 0.36 - side * 0.12, -0.8, -0.3, -0.5, 0);
  p[P.palmL] = 0.9; p[P.palmR] = -0.9;
};

/** Hands cupped before the mouth: poorwill, quail or coyote. */
const whistle: PoseFn = (p, m) => {
  const low = m.k > 0.5 || m.low > 0.5;
  stance(p, m, low ? 1 : 0);
  const b = S(m.t * 5) * 0.004;
  p[P.headYaw] *= 0.3; p[P.shrug] = 0.35;
  if (low) p[P.headPitch] = -0.78;
  left(p, 0.028, 1.545 + b, 0.165, 0.75, -0.75, 0.05); right(p, -0.022, 1.54 + b, 0.172, -0.75, -0.75, 0.05);
  p[P.palmL] = 0.9; p[P.palmR] = -0.9;
};

/** Bow low before the body, an arrow on the string. */
const bowReady: PoseFn = (p, m) => {
  stance(p, m);
  const go = smooth(0.2, 2, m.speed), sway = S(m.phase * TAU) * 0.02 * go;
  p[P.twist] -= 0.22; p[P.headYaw] += 0.2;
  left(p, 0.2, 1.06 + sway, 0.36, 0.8, -0.45, -0.4); right(p, 0.0, 1.1 + sway, 0.2, -0.85, -0.35, -0.4);
  p[P.palmL] = 0.15; p[P.palmR] = 0.2;
  aim(p, 0.62, -0.06, 0.78);
};

/** Side-on, bow arm out, string to the cheek by `k`. */
const bowDraw: PoseFn = (p, m) => {
  stance(p, m);
  const e = smooth(0, 1, m.k), low = m.low > 0.5, hold = S(m.t * 11) * 0.0015 * e;
  p[P.hipYaw] = -0.55; p[P.twist] = -0.52; p[P.headYaw] = 1.0; p[P.headRoll] = -0.08 * e;
  if (low) { p[P.hipPitch] = 0.06; p[P.bend] = 0.1; p[P.headPitch] = -0.12; put(p, P.hipX, 0, 0.5, -0.06); put(p, P.footL, 0.06, LEG.ankle + m.groundL, 0.3); put(p, P.footR, -0.14, 0.09 + m.groundR, -0.3); p[P.toeR] = 1.2; }
  else { p[P.bend] = 0.02; p[P.headPitch] = -0.02; put(p, P.footL, 0.03, LEG.ankle + m.groundL, 0.2); put(p, P.footR, -0.1, LEG.ankle + m.groundR, -0.2); p[P.turnR] = -1.1; p[P.turnL] = -0.4; }
  const y = 1.44 - (low ? 0.4 : 0) + hold;
  left(p, 0.045, y, lerp(0.52, 0.64, e), 0.9, -0.35, 0.1, 0); p[P.palmL] = 0;
  right(p, lerp(0.03, -0.05, e), y + 0.012, lerp(0.42, 0.06, e), -0.9, 0.12, -0.5, 0); p[P.palmR] = 0.1;
  p[P.shrug] = e * 0.2;
  aim(p, 0.06 * e, -0.012, 1);
};

/** One heavy blow from above, the weight of the body behind it. */
const club: PoseFn = (p, m) => {
  gait(p, m);
  const up = smooth(0, 0.42, m.k) * (1 - smooth(0.46, 0.62, m.k)), hit = smooth(0.46, 0.64, m.k) * (1 - smooth(0.82, 1, m.k));
  p[P.bend] += hit * 0.42 - up * 0.12; p[P.twist] += up * 0.45 * -1 + hit * 0.4; p[P.hipPitch] += hit * 0.18; p[P.headPitch] = -hit * 0.35;
  put(p, P.footL, 0.1, LEG.ankle + m.groundL, 0.12 + (up + hit) * 0.18); put(p, P.footR, -0.11, LEG.ankle + m.groundR, -0.16 - hit * 0.08);
  p[P.hipY] -= hit * 0.09;
  right(p, lerp(lerp(-0.26, -0.3, up), 0.02, hit), lerp(lerp(0.98, 1.78, up), 0.98, hit), lerp(lerp(0.12, -0.12, up), 0.52, hit), -0.8, lerp(-0.4, 0.4, up), -0.6, 0);
  left(p, lerp(0.2, 0.12, hit), 1.24, lerp(0.3, 0.42, up + hit), 0.8, -0.4, -0.4);
  p[P.palmR] = 0.3; aim(p, 0.1, lerp(0.75, -0.45, hit) + up * 0.2, lerp(0.55, 0.85, hit) - up * 0.9);
};

/** Held from behind or in front, twisting to get loose. */
const seized: PoseFn = (p, m) => {
  stand(p, m);
  const a = S(m.t * 9.3), b = S(m.t * 6.1 + 1);
  put(p, P.hipX, a * 0.05, 0.8 + b * 0.02, -0.03);
  p[P.hipYaw] = a * 0.24; p[P.twist] = b * 0.4; p[P.bend] = 0.3 + a * 0.12; p[P.lean] = b * 0.2; p[P.headPitch] = -0.2; p[P.headYaw] = -b * 0.5;
  put(p, P.footL, 0.2, LEG.ankle, 0.16 + b * 0.05); put(p, P.footR, -0.2, LEG.ankle + Math.max(0, a) * 0.08, -0.14);
  left(p, 0.33 + a * 0.05, 1.22 + b * 0.12, 0.2, 0.9, 0.1, -0.5); right(p, -0.33 + b * 0.05, 1.2 - a * 0.12, 0.22, -0.9, 0.1, -0.5);
};

/** On the ground on one side, one arm under. */
const fallen: PoseFn = (p, m) => {
  p.fill(0);
  const breath = S(m.t * 1.1) * 0.008;
  put(p, P.hipX, 0, 0.16, -0.05);
  p[P.hipPitch] = 1.45; p[P.hipRoll] = 0.5; p[P.bend] = -0.02 + breath; p[P.twist] = 0.25; p[P.headPitch] = 0.1; p[P.headYaw] = 0.7;
  put(p, P.footL, 0.16, 0.09, -0.84); put(p, P.footR, -0.12, 0.08, -0.62); put(p, P.kneeL, 0.4, -0.2, 0.4); put(p, P.kneeR, -1, 0.1, 0.5);
  p[P.toeL] = 1.5; p[P.toeR] = 1.4;
  left(p, 0.42, 0.06, 0.62, 1, 0.3, 0, 0); right(p, -0.3, 0.06, 0.28, -1, 0.4, -0.2, 0);
};

/** Asleep on one side, knees drawn up, hands under the cheek. */
const asleep: PoseFn = (p, m) => {
  p.fill(0);
  const breath = S(m.t * 1.1) * 0.014;
  put(p, P.hipX, 0, 0.17 + breath * 0.3, -0.05);
  p[P.hipPitch] = 1.46; p[P.hipRoll] = 0.9; p[P.bend] = 0.16 + breath; p[P.twist] = 0.1; p[P.headPitch] = 0.22; p[P.headYaw] = 0.35;
  put(p, P.footL, 0.3, 0.1, -0.6); put(p, P.footR, 0.22, 0.08, -0.72); put(p, P.kneeL, 1, 0.1, 0.35); put(p, P.kneeR, 1, 0.05, 0.3);
  p[P.toeL] = 1.3; p[P.toeR] = 1.3;
  left(p, 0.22, 0.1, 0.6, 0.9, 0.1, -0.5, 0); right(p, 0.14, 0.07, 0.62, 0.4, 0.2, -0.9, 0);
};

/** Bareback. The root is the horse's back under the rider: thighs grip, calves hang, the small of the back takes up the motion. */
function astride(p: Pose, m: Moment): void {
  p.fill(0);
  const go = clamp(m.speed / 10), run = smooth(4.5, 9, m.speed), w = m.phase * TAU, beat = lerp(S(w * 2), S(w), run), lean = Math.max(m.k, run * 0.5);
  put(p, P.hipX, S(w) * 0.012 * (1 - run), 0.1 + beat * (0.008 + 0.022 * go), -0.03 - lean * 0.03);
  p[P.hipPitch] = 0.1 + lean * 0.32 - beat * 0.05 * go; p[P.bend] = 0.16 + lean * 0.42 + beat * 0.05 * go; p[P.headPitch] = -(p[P.hipPitch] + p[P.bend]) * 0.86; p[P.hipYaw] = 0;
  p[P.headYaw] = S(m.t * 0.35) * 0.18 * (1 - run);
  for (const [f, k, t, u, s] of [[P.footL, P.kneeL, P.toeL, P.turnL, 1], [P.footR, P.kneeR, P.toeR, P.turnR, -1]] as const) {
    put(p, f, s * 0.29, -0.55 + lean * 0.05, 0.03 - lean * 0.16 + beat * 0.012); put(p, k, s * 0.42, 0.35, 1); p[t] = 0.25 + lean * 0.35; p[u] = s * 0.22;
  }
  // Rope in the left hand over the withers; the right takes a hold of mane when it goes fast.
  left(p, 0.05, 0.36 + beat * 0.012, 0.36 + lean * 0.12, 0.75, -0.45, -0.5, 0); right(p, lerp(-0.2, -0.05, lean), lerp(0.2, 0.33, lean), lerp(0.16, 0.44, lean), -0.8, -0.3, -0.6, 0);
  p[P.palmL] = 0.6; p[P.palmR] = -0.5; p[P.hemZ] = -0.35 * go;
}

/** Hands on the withers, a spring, the belly over, the leg across. The root travels from the ground to the seat meanwhile. */
const mountUp: PoseFn = (p, m) => {
  const e = smooth(0.35, 0.95, m.k);
  REST.t = m.t; astride(p, REST);
  const spring = smooth(0.1, 0.5, m.k), swing = S(clamp((m.k - 0.35) / 0.55) * Math.PI);
  p[P.hipPitch] = lerp(0.25, p[P.hipPitch], e) + swing * 0.75; p[P.bend] = lerp(0.2, p[P.bend], e) + swing * 0.25; p[P.headPitch] = -0.4;
  p[P.hipY] = lerp(HIP_Y - 0.12 + spring * 0.1, p[P.hipY], e) + swing * 0.12;
  put(p, P.footL, lerp(0.1, p[P.footL], e), lerp(LEG.ankle + spring * 0.1, p[P.footL + 1], e), lerp(0, p[P.footL + 2], e) - swing * 0.18);
  put(p, P.footR, lerp(-0.1, p[P.footR], e), lerp(LEG.ankle + spring * 0.05, p[P.footR + 1], e) + swing * 0.42, lerp(-0.1, p[P.footR + 2], e) - swing * 0.62);
  left(p, 0.1, lerp(1.34, 0.34, e), lerp(0.36, 0.3, e), 0.8, -0.2, -0.5, 0); right(p, -0.1, lerp(1.32, 0.3, e), lerp(0.34, 0.26, e), -0.8, -0.2, -0.5, 0);
};
const REST: Moment = { t: 0, phase: 0, speed: 0, seat: 0, groundL: 0, groundR: 0, age: 0, grade: 0, k: 0, low: 0 };

/** Gun in the crook of the left arm, weight on one leg, cold. */
const guard: PoseFn = (p, m) => {
  stand(p, m);
  cradle(p, m, 0);
};
function cradle(p: Pose, m: Moment, sway: number): void {
  p[P.shrug] = 0.3;
  right(p, -0.06, 1.0 + sway, 0.235, -0.85, -0.2, -0.55); left(p, 0.17, 1.2 + sway, 0.2, 0.75, -0.65, -0.15);
  p[P.palmR] = 0.4; p[P.palmL] = 0.5;
  aim(p, 0.72 + S(m.t * 0.5) * 0.02, 0.68, 0.08);
}
/** The same, walking the round. */
const patrol: PoseFn = (p, m) => {
  gait(p, m);
  cradle(p, m, Math.abs(S(m.phase * TAU)) * 0.012);
  if (m.speed < 1.6) p[P.headYaw] += S(m.t * 0.42) * 0.45;
};
/** Stock still, head turned and tilted to a sound. */
const listen: PoseFn = (p, m) => {
  stand(p, m);
  cradle(p, m, 0);
  p[P.hipYaw] = 0; p[P.headYaw] = 0.42 + S(m.t * 0.35) * 0.12; p[P.headRoll] = 0.2; p[P.bend] = 0.12; p[P.headPitch] = 0; p[P.hipY] -= 0.02;
};
/** Gun levelled at the hip, peering, a careful step at a time. */
const search: PoseFn = (p, m) => {
  gait(p, m);
  p[P.hipPitch] += 0.08; p[P.bend] += 0.16; p[P.hipY] -= 0.045; p[P.hipYaw] -= 0.2; p[P.twist] -= 0.15;
  const pan = S(m.t * 0.9) * 0.45 + S(m.t * 0.37) * 0.2;
  p[P.headYaw] = 0.32 + pan; p[P.headPitch] = -0.22;
  right(p, -0.2, 1.03, 0.1, -0.7, 0, -0.8); left(p, 0.09, 1.08, 0.42, 0.8, -0.6, -0.2);
  aim(p, 0.26 + pan * 0.3, 0.02, 1);
};
/** Stock to the shoulder, cheek on the wood. */
const aimGun: PoseFn = (p, m) => {
  stand(p, m);
  const q = S(m.t * 2.3) * 0.004;
  p[P.hipYaw] = -0.5; p[P.twist] = -0.35; p[P.bend] = 0.1; p[P.headYaw] = 0.72; p[P.headRoll] = -0.2; p[P.headPitch] = 0.02; p[P.hipRoll] = 0; p[P.shrug] = 0.3;
  put(p, P.footL, 0.06, LEG.ankle + m.groundL, 0.22); put(p, P.footR, -0.12, LEG.ankle + m.groundR, -0.22); p[P.turnR] = -0.9;
  right(p, -0.1, 1.42 + q, 0.24, -0.95, 0.05, -0.3, 0); left(p, -0.015, 1.4 + q, 0.56, 0.6, -0.8, 0.1, 0);
  aim(p, 0.02, 0.015 + q, 1);
};
/** Butt on the ground, powder, ball, rod: a long time to stand with an empty gun. */
const reload: PoseFn = (p, m) => {
  stand(p, m);
  const c = (m.t * 0.32) % 1, ram = c > 0.45 ? Math.abs(S((c - 0.45) * 17)) : 0, reachUp = smooth(0.0, 0.12, c) * (1 - smooth(0.3, 0.42, c));
  p[P.bend] = 0.2; p[P.headPitch] = 0.18; p[P.headYaw] = -0.05;
  left(p, 0.1, 1.05, 0.32, 0.8, -0.4, -0.4, 0);
  right(p, lerp(0.03, -0.16, reachUp), lerp(1.18 + ram * 0.24, 1.0, reachUp), lerp(0.31, 0.2, reachUp), -0.9, 0.1, -0.4, 0);
  aim(p, 0.02, 1, 0.05);
};
/** Hand to the mouth, a hoarse call across the dark. */
const shout: PoseFn = (p, m) => {
  gait(p, m);
  const h = Math.max(0, S(m.t * 5.2));
  p[P.bend] -= 0.05; p[P.headPitch] = -0.14 - h * 0.06; p[P.shrug] = 0.4 + h * 0.3; p[P.headYaw] = 0;
  left(p, 0.085, 1.56, 0.16, 0.8, -0.5, -0.2); p[P.palmL] = 0.7;
  right(p, -0.3, 1.0, 0.2, -0.6, -0.2, -0.8); aim(p, 0.1, 0.5, 0.86);
};
/** Both arms out to take hold of somebody. */
const grab: PoseFn = (p, m) => {
  gait(p, m);
  const q = S(m.t * 8) * 0.03;
  p[P.bend] += 0.22; p[P.headPitch] = -0.25; p[P.hipY] -= 0.05;
  left(p, 0.2 + q, 1.22, 0.5, 0.9, -0.1, -0.4); right(p, -0.2 + q, 1.2, 0.5, -0.9, -0.1, -0.4);
  p[P.palmL] = 0.8; p[P.palmR] = -0.8;
};
/** On a low log, hands out to the warmth, the head sinking and coming up again. */
const sitFire: PoseFn = (p, m) => {
  bench(p, m);
  const seat = m.seat || 0.34, nod = smooth(0.2, 0.95, S(m.t * 0.21)) * (0.85 + 0.15 * S(m.t * 1.3)), rub = S(m.t * 6.5) * smooth(0.5, 0.9, S(m.t * 0.33 + 1)) * 0.02;
  p[P.bend] = 0.34 + nod * 0.14; p[P.headPitch] = 0.04 + nod * 0.42; p[P.headYaw] = S(m.t * 0.19) * 0.3 * (1 - nod); p[P.shrug] = 0.45;
  hands(p, [0.075, seat + 0.36, 0.44], [0.85, -0.35, -0.4], 0);
  p[P.handL + 2] += rub; p[P.handR + 2] -= rub; p[P.palmL] = 1.1; p[P.palmR] = -1.1;
};

/** A pursuer in the saddle, lance or gun low along the horse's flank. */
const rideArmed: PoseFn = (p, m) => {
  astride(p, m);
  right(p, -0.33, 0.24, 0.12, -0.8, -0.1, -0.7, 0);
  aim(p, 0.05, 0.16, 1);
};

export const POSES = {
  stand, gait, crouch, lead, stumble, kneel, talk, sit: crossLegs, bench,
  cut, rails, drill, blow, whistle, bowReady, bowDraw, club, seized, fallen, asleep, astride, mountUp,
  guard, patrol, listen, search, aimGun, reload, shout, grab, sitFire, rideArmed,
} satisfies Record<string, PoseFn>;
export type PoseName = keyof typeof POSES;
