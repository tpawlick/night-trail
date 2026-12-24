/**
 * The living body of a four-legged animal. Feet are locked to the ground where they land and stay there until the
 * stride takes them up again; trunk, neck, ears and tail follow from the gait, the slope and the animal's mood.
 *
 * Bones are solved by hand in the space of `root` (metres of the unscaled model) and handed to a shared skeleton.
 * A step has two halves: `trunk` first, so a rider knows at once where he sits, then `legs`.
 */
import { Bone, Group, Matrix4, Quaternion, Skeleton, Vector3 } from 'three/webgpu';
import type { Ground } from '../core/terrainQuery';
import { angleDelta, clamp, damp, lerp, smooth } from '../engine/noise';
import { BB, BEAST_BONES, LEG0, LEG_SIDE, PLANS, bindJoints, type BeastKind, type BeastPlan } from './beastPlan';

const TAU = Math.PI * 2, NB = BEAST_BONES.length;
const PARENT: readonly number[] = [-1, 0, 0, BB.fore, BB.neck1, BB.neck2, BB.neck3, BB.head, BB.head, BB.head, BB.hind, BB.tail1, BB.tail2,
  BB.fore, BB.foreL0, BB.foreL1, BB.foreL2, BB.fore, BB.foreR0, BB.foreR1, BB.foreR2, BB.hind, BB.hindL0, BB.hindL1, BB.hindL2, BB.hind, BB.hindR0, BB.hindR1, BB.hindR2];

/** Speed in m/s and the ground one whole stride covers then, for an animal the size of a horse. */
const PACE = [0, 1, 1.7, 2.4, 3.8, 5, 7, 9, 12], STRIDE = [0.8, 1.2, 1.5, 1.8, 2.35, 2.9, 3.7, 4.5, 5.6];
function strideAt(v: number): number {
  let i = 0;
  while (i < PACE.length - 2 && v > PACE[i + 1]) i++;
  return lerp(STRIDE[i], STRIDE[i + 1], clamp((v - PACE[i]) / (PACE[i + 1] - PACE[i]), 0, 1.3));
}
/** Walk, trot, canter, gallop. When in the stride each foot lands: left fore, right fore, left hind, right hind. */
const LANDS = [[0.25, 0.75, 0, 0.5], [0.5, 1, 0, 0.5], [0.3, 1, 0, 0.7], [0.24, 1.1, -0.16, 0.7]];
/** On hobbles the forefeet go almost together. */
const HOBBLED = [0.27, 0.41, 0, 0.5];
/** Share of the stride a foot stands, how high it is carried, how far it folds back: fore and hind. */
const DUTY = [0.6, 0.41, 0.29, 0.205], PUSH = [0.6, 0.55, 0.6, 0.72];
const LIFT_F = [0.085, 0.15, 0.2, 0.26], LIFT_H = [0.07, 0.12, 0.17, 0.2], FOLD_F = [0.75, 1.05, 1.3, 1.55], FOLD_H = [0.5, 0.8, 1, 1.15];

/** What the animal's mind asks of its body. The rig eases toward it, so it may change from one frame to the next. */
export interface Mien {
  /** 0..1 nose on the ground. */
  graze: number;
  /** Radians the neck is carried lower than at ease; negative is higher. */
  neck: number;
  /** Radians the head turns to the right. */
  look: number;
  /** 1 pricked .. 0 easy .. -1 flat back, and where each ear points, radians to the right. */
  ears: number; earL: number; earR: number;
  /** 0 hanging .. 1 carried high; negative clamped down. */
  tail: number;
  /** 0..1 up on the hind legs. */
  rear: number;
  /** 0..1 gathered low, ready to go. */
  sink: number;
  /** 1 or -1: the left or right hind foot resting on its toe. */
  rest: number;
  /** Mouth open, radians. */
  jaw: number;
  /** 0..1 lying down (dogs). */
  lie: number;
  /** 0..1 wagging. */
  wag: number;
  /** 0..1 how hard it breathes. */
  blow: number;
}
export const newMien = (): Mien => ({ graze: 0, neck: 0, look: 0, ears: 0.3, earL: 0, earR: 0, tail: 0, rear: 0, sink: 0, rest: 0, jaw: 0, lie: 0, wag: 0, blow: 0 });

const Q = new Quaternion(), M = new Matrix4(), ONE = new Vector3(1, 1, 1);
const A = new Vector3(), D = new Vector3(), E = new Vector3(), F = new Vector3(), H = new Vector3(), J = new Vector3(), K = new Vector3(), LAT = new Vector3(), X = new Vector3(), Y = new Vector3(), Z = new Vector3();

/** Turn a rotation about its own x, y or z axis. */
function rotX(q: Quaternion, a: number): void { const s = Math.sin(a / 2), c = Math.cos(a / 2), { x, y, z, w } = q; q.set(x * c + w * s, y * c + z * s, z * c - y * s, w * c - x * s); }
function rotY(q: Quaternion, a: number): void { const s = Math.sin(a / 2), c = Math.cos(a / 2), { x, y, z, w } = q; q.set(x * c - z * s, y * c + w * s, z * c + x * s, w * c - y * s); }
function rotZ(q: Quaternion, a: number): void { const s = Math.sin(a / 2), c = Math.cos(a / 2), { x, y, z, w } = q; q.set(x * c + y * s, y * c - x * s, z * c + w * s, w * c - z * s); }
/** Rotation whose y axis runs from `to` up to `from` and whose x axis keeps to `lat`. */
function basis(from: Vector3, to: Vector3, lat: Vector3, out: Quaternion): void {
  Y.subVectors(from, to).normalize();
  X.copy(lat).addScaledVector(Y, -lat.dot(Y)).normalize();
  Z.crossVectors(X, Y);
  out.setFromRotationMatrix(M.makeBasis(X, Y, Z));
}

export class BeastRig {
  readonly root = new Group();
  readonly plan: BeastPlan;
  readonly skeleton: Skeleton;
  /** Solved joints and rotations in root space. */
  readonly pos: Vector3[]; readonly rot: Quaternion[];
  /** What the body should look like; write to it freely. */
  readonly want: Mien = newMien();
  private m: Mien = newMien();
  private bones: Bone[];
  private bind: Vector3[]; private off: Vector3[]; private bindInv: Quaternion[];
  private len: { a: number; b: number }[];

  yaw = 0; speed = 0;
  /** Radians a second to the right, smoothed. */
  turn = 0;
  /** Strides travelled. */
  phase = 0;
  /** 0 walk, 1 trot, 2 canter, 3 gallop, and everything between. */
  gait = 0;
  /** Forefeet tied together. */
  hobbled = false;
  /** Lean of the trunk: nose down and left side up are positive. */
  pitch = 0; roll = 0;
  /** -1..1 the ribs going out and in, already scaled by effort. */
  breath = 0;
  /** Called when a foot comes down: leg 0..3, how hard 0..1, where. */
  onBeat: ((leg: number, weight: number, x: number, z: number) => void) | null = null;

  private going = false; private go = 0; private hob = 0; private stride = 1; private pace = 0;
  private slope = 0; private lift = 0; private pf = 0; private ph = 0; private trim = 0; private t = 0; private lung = 0;
  private swA = 0; private swV = 0; private sw2 = 0; private sw3 = 0;
  private tossT = 9; private tossK = 0; private snortT = 9; private stumbleT = 9;
  private wx = new Float64Array(4); private wy = new Float64Array(4); private wz = new Float64Array(4); private wyaw = new Float64Array(4);
  private sx = new Float64Array(4); private sz = new Float64Array(4); private syaw = new Float64Array(4);
  private air = new Uint8Array(4); private u = new Float64Array(4); private u0 = new Float64Array(4); private w = new Float64Array(4); private p0 = new Float64Array(4);

  /** `beat` sets it apart from the others: no two shift their weight or flick an ear together. */
  constructor(readonly kind: BeastKind, readonly scale: number, private ground: Ground, beat: number) {
    const plan = (this.plan = PLANS[kind]);
    this.bind = bindJoints(plan).map((v) => new Vector3(...v));
    this.off = this.bind.map((b, i) => (PARENT[i] < 0 ? b.clone() : b.clone().sub(this.bind[PARENT[i]])));
    this.pos = this.bind.map((b) => b.clone());
    this.rot = this.bind.map(() => new Quaternion());
    this.bones = BEAST_BONES.map((n) => { const b = new Bone(); b.name = n; b.matrixAutoUpdate = false; b.matrixWorldAutoUpdate = false; return b; });
    this.skeleton = new Skeleton(this.bones, this.bind.map((p) => new Matrix4().makeTranslation(-p.x, -p.y, -p.z)));
    this.bindInv = this.bind.map(() => new Quaternion());
    this.len = [];
    LAT.set(1, 0, 0);
    for (const b of LEG0) {
      for (const k of [1, 2]) { basis(this.bind[b + k], this.bind[b + k + 1], LAT, Q); this.bindInv[b + k].copy(Q).invert(); }
      this.len.push({ a: this.bind[b + 1].distanceTo(this.bind[b + 2]), b: this.bind[b + 2].distanceTo(this.bind[b + 3]) });
    }
    this.root.scale.setScalar(scale);
    this.t = beat * 7.31; this.lung = beat * 0.37;
  }

  /** Put the animal somewhere at once, standing square. */
  place(x: number, y: number, z: number, yaw: number): void {
    this.yaw = yaw; this.speed = this.turn = this.gait = this.go = this.pace = this.trim = 0; this.going = false;
    this.swA = this.swV = this.sw2 = this.sw3 = 0; this.tossT = this.snortT = this.stumbleT = 9;
    Object.assign(this.m, this.want);
    this.hob = this.hobbled ? 1 : 0;
    const sn = Math.sin(yaw), cs = Math.cos(yaw);
    for (let i = 0; i < 4; i++) {
      const leg = i < 2 ? this.plan.foreLeg : this.plan.hindLeg, hx = leg[4][0] * LEG_SIDE[i] * this.scale, hz = leg[4][2] * this.scale;
      this.wx[i] = x + hx * cs - hz * sn; this.wz[i] = z + hx * sn + hz * cs; this.wy[i] = this.ground.height(this.wx[i], this.wz[i]); this.wyaw[i] = yaw;
      this.air[i] = 0; this.u[i] = this.u0[i] = this.w[i] = this.p0[i] = 0;
    }
    this.trunk(0, x, y, z, yaw, 0); this.legs(0);
  }

  // ------------------------------------------------------------------ short things it does

  /** Throws the head up and down. */
  toss(power = 1): void { this.tossT = 0; this.tossK = power; }
  snort(): void { this.snortT = 0; }
  /** A forefoot catches: the front goes down and comes up again. */
  stumble(): void { this.stumbleT = 0; }
  swish(power = 1): void { this.swV += (this.swA > 0 ? -1 : 1) * 7 * power; }

  // ------------------------------------------------------------------ trunk

  private joint(b: number): Quaternion {
    const p = PARENT[b];
    this.pos[b].copy(this.off[b]).applyQuaternion(this.rot[p]).add(this.pos[p]);
    return this.rot[b].copy(this.rot[p]);
  }

  private ease(dt: number): void {
    const { m, want: w } = this, up = this.kind === 'dog' ? 1.6 : 1;
    m.graze = damp(m.graze, w.graze, w.graze < m.graze ? 5 : 1.9 * up, dt); m.neck = damp(m.neck, w.neck, 5 * up, dt); m.look = damp(m.look, w.look, 5.5 * up, dt);
    m.ears = damp(m.ears, w.ears, 13, dt); m.earL = damp(m.earL, w.earL, 12, dt); m.earR = damp(m.earR, w.earR, 11, dt);
    m.tail = damp(m.tail, w.tail, 4.5, dt); m.rear = damp(m.rear, w.rear, w.rear > m.rear ? 7 : 5, dt); m.sink = damp(m.sink, w.sink, 9, dt);
    m.rest = damp(m.rest, w.rest, 2.6, dt); m.jaw = damp(m.jaw, w.jaw, 14, dt); m.lie = damp(m.lie, w.lie, w.lie < m.lie ? 6 : 2.2, dt); m.wag = damp(m.wag, w.wag, 5, dt); m.blow = damp(m.blow, w.blow, 1.2, dt);
  }

  /** Moves the body to `x, y, z` (the ground under its middle) and solves everything but the legs. */
  trunk(dt: number, x: number, y: number, z: number, yaw: number, speed: number): void {
    const { plan: P, root, m, rot, pos, ground, scale: sc } = this, u = P.u, horse = this.kind === 'horse';
    this.t += dt;
    this.ease(dt);
    const raw = dt > 0 ? clamp(angleDelta(this.yaw, yaw) / dt, -6, 6) : 0;
    this.turn = damp(this.turn, raw, 14, dt); this.yaw = yaw; this.speed = speed;
    root.position.set(x, y, z); root.rotation.y = -yaw;

    // ---------------------------------------------------------------- stride
    // Turning on the spot is walking too, as far as the feet are concerned.
    const vl = Math.max(speed / sc, Math.abs(this.turn) * 0.5 * u), v = vl / Math.sqrt(u), going = this.going ? v > 0.11 : v > 0.22;
    this.hob = damp(this.hob, this.hobbled ? 1 : 0, 5, dt);
    this.gait = damp(this.gait, smooth(1.9, 2.5, v) + smooth(4.2, 4.9, v) + smooth(6.6, 8, v), 4.5, dt);
    this.stride = strideAt(v) * u * lerp(1, 0.6, this.hob); this.pace = vl;
    if (going && !this.going) { this.phase = Math.floor(this.phase) + 0.61; for (let i = 0; i < 4; i++) this.u[i] = -1; }
    if (!going && this.going) for (let i = 0; i < 4; i++) if (this.air[i]) this.w[i] = clamp(this.w[i]);
    this.going = going;
    if (going) { this.phase += (dt * vl) / this.stride; if (this.phase > 4096) this.phase -= 4096; }
    this.go = damp(this.go, going ? smooth(0, 0.8, v) : 0, 6, dt);
    const g = this.gait, go = this.go, w0 = clamp(1 - g), w1 = clamp(1 - Math.abs(g - 1)), w2 = clamp(1 - Math.abs(g - 2)), w3 = clamp(g - 2), q = this.phase * TAU;
    const c1 = Math.cos, s1 = Math.sin;
    const bob = -go * u * (0.011 * w0 * c1(2 * q - 0.63) + 0.042 * w1 * c1(2 * q - 2.58) + 0.052 * w2 * c1(q - 0.75) + 0.045 * w3 * c1(q - 0.38));
    const rock = go * (0.012 * w0 * s1(2 * q) + 0.008 * w1 * s1(2 * q) + 0.075 * w2 * s1(q - 1.07) + 0.058 * w3 * s1(q - 0.31));
    const flex = go * (0.05 * w2 + 0.13 * w3) * c1(q - 4.02), sway = go * u * (0.014 * w0 + 0.006 * w1) * s1(q + 0.8);

    // ---------------------------------------------------------------- ground
    const sn = Math.sin(yaw), cs = Math.cos(yaw), zf = P.foreLeg[4][2], zh = P.hindLeg[4][2];
    const hf = (ground.height(x - sn * zf * sc, z + cs * zf * sc) - y) / sc, hh = (ground.height(x - sn * zh * sc, z + cs * zh * sc) - y) / sc;
    this.slope = damp(this.slope, clamp(Math.atan2(hf - hh, zf - zh), -0.65, 0.65), 22, dt || 1);
    this.lift = damp(this.lift, clamp(hh + ((hf - hh) * -zh) / (zf - zh), -0.5, 0.5), 22, dt || 1);

    // ---------------------------------------------------------------- weight
    this.tossT += dt; this.snortT += dt; this.stumbleT += dt;
    const trip = this.stumbleT < 0.9 ? s1(clamp(this.stumbleT / 0.9) ** 0.7 * Math.PI) : 0, idle = 1 - go;
    const shift = s1(this.t * 0.37) * 0.6 + s1(this.t * 0.23 + 2) * 0.4;
    const lean = clamp(this.turn * speed * 0.07, -0.3, 0.3), up = m.rear * 0.85;
    this.pitch = -this.slope * 0.92 + rock + trip * 0.2 - up + m.graze * (horse ? 0.045 : 0.1) + m.sink * -0.05;
    this.roll = lean + go * (0.022 * w0 + 0.016 * w1) * s1(q + 0.4) + idle * (shift * 0.012 + m.rest * 0.034) + m.lie * 0.14;
    // On its hind legs the whole body swings up about the hips.
    const d = P.barrel[2] - P.hind[2], down = m.sink * 0.13 * u + trip * 0.07 * u + m.lie * 0.272 * (u / 0.42) + m.rear * 0.07 * u + go * 0.016 * u;
    pos[0].set(sway + idle * shift * 0.012 * u, P.barrel[1] + this.lift + bob - down + Math.sin(up) * d, P.barrel[2] + (Math.cos(up) - 1) * d - m.rear * 0.06 * u);
    rot[0].identity(); rotX(rot[0], this.pitch); rotZ(rot[0], this.roll);
    const bend = clamp(this.turn * 0.1, -0.17, 0.17);
    const hind = this.joint(BB.hind); rotX(hind, -flex * 0.9 - m.sink * 0.14); rotY(hind, bend * 0.6);
    const fore = this.joint(BB.fore); rotX(fore, flex * 0.25); rotY(fore, -bend * 0.4);
    this.ph = this.pitch - flex * 0.9 - m.sink * 0.14; this.pf = this.pitch + flex * 0.25;

    this.front(dt, go, w0, w1, w2, w3, q, trip);
    this.tail(dt, go, w1, w2, w3);

    // ---------------------------------------------------------------- lungs
    const effort = Math.max(m.blow, go * w3 * 0.6);
    this.lung += dt * lerp(0.23, 1.7, effort);
    this.breath = (this.snortT < 0.5 ? -1.6 * s1((this.snortT / 0.5) * Math.PI) : s1(this.lung * TAU)) * (0.35 + 0.95 * effort);
  }

  /** Neck, head, jaw and ears. */
  private front(dt: number, go: number, w0: number, w1: number, w2: number, w3: number, q: number, trip: number): void {
    const { m, rot, pos, plan: P } = this, horse = this.kind === 'horse', still = 1 - m.graze;
    let toss = 0;
    if (this.tossT < 1.1) { const k = this.tossT / 1.1; toss = Math.sin(k * TAU * 2) * (1 - k) * 0.34 * this.tossK; }
    const snort = this.snortT < 0.5 ? Math.sin((this.snortT / 0.5) * Math.PI) : 0;
    // The head balances the stride: twice at a walk, once at a gallop, hardly at a trot.
    const nod = go * (0.05 * w0 * Math.sin(2 * q + 0.4) + 0.012 * w1 * Math.sin(2 * q) - 0.075 * w2 * Math.sin(q - 0.5) - 0.085 * w3 * Math.sin(q + 0.1));
    const reach = horse ? 2.12 : 1.9, stretch = go * (0.05 * w1 + 0.12 * w2 + 0.34 * w3) * (horse ? 1 : 0.8);
    const n = m.neck + stretch + nod + m.graze * reach + this.trim - this.pitch * 0.55 * still + trip * 0.4 - toss * 0.5 + m.rear * 0.25 + m.lie * 1.15 + Math.sin(this.t * 0.9) * 0.012;
    const look = m.look * (1 - 0.55 * m.graze), f = -m.graze * (horse ? 1.42 : 0.69) - (m.neck + stretch) * 0.5 - this.pitch * 0.25 * still + toss + snort * 0.1 - m.lie * 1.05;
    for (let i = 0; i < 3; i++) { const b = BB.neck1 + i, r = this.joint(b); rotX(r, n * (i === 0 ? 0.42 : i === 1 ? 0.33 : 0.25)); rotY(r, -look * 0.18); }
    const head = this.joint(BB.head); rotX(head, f); rotY(head, -look * 0.46); rotZ(head, look * 0.1 + Math.sin(this.t * 0.31) * 0.02);
    // Chewing goes on for a while after the head comes up.
    const chew = horse ? smooth(0.05, 0.6, m.graze) * 0.05 * (1 + Math.sin(this.t * 8.2)) : 0;
    rotX(this.joint(BB.jaw), m.jaw + chew + snort * 0.06);
    for (let i = 0; i < 2; i++) {
      const s = i ? -1 : 1, r = this.joint(BB.earL + i), flick = Math.max(0, Math.sin(this.t * (0.83 + i * 0.21) + i * 2) - 0.965) * 14;
      rotY(r, -(i ? m.earR : m.earL) * (1 - Math.max(0, -m.ears)));
      rotX(r, (m.ears > 0 ? 0.24 * m.ears : 1.2 * m.ears) - flick * 0.4); rotZ(r, -s * (0.24 * (1 - Math.abs(m.ears)) + flick * 0.3));
    }
    // Keep the lips on the grass whatever the slope does.
    if (m.graze > 0.5 && dt > 0) {
      A.set(0, P.dir[0] * P.len, P.dir[1] * P.len).applyQuaternion(rot[BB.head]).add(pos[BB.head]);
      const sc = this.scale, sn = Math.sin(this.yaw), cs = Math.cos(this.yaw), { x, y, z } = this.root.position;
      const gap = A.y - (this.ground.height(x + (A.x * cs - A.z * sn) * sc, z + (A.x * sn + A.z * cs) * sc) - y) / sc - 0.03 * P.u;
      this.trim = clamp(this.trim + clamp(gap / P.u, -0.4, 0.4) * dt * 3, -0.45, 0.4);
    } else this.trim = damp(this.trim, 0, 4, dt);
  }

  private tail(dt: number, go: number, w1: number, w2: number, w3: number): void {
    const { m } = this, wag = m.wag > 0.02 ? Math.sin(this.t * 11) * 0.55 * m.wag : 0;
    this.swV += (-26 * this.swA - 4.2 * this.swV - this.turn * 2.2) * dt; this.swA = clamp(this.swA + this.swV * dt, -1.3, 1.3);
    this.sw2 = damp(this.sw2, this.swA, 8, dt); this.sw3 = damp(this.sw3, this.sw2, 7, dt);
    const fly = go * (0.12 * w1 + 0.45 * w2 + 0.75 * w3), r1 = this.joint(BB.tail1);
    rotX(r1, m.tail * 0.95 + fly - this.pitch * 0.6); rotZ(r1, this.swA * 0.5 + wag);
    const r2 = this.joint(BB.tail2); rotX(r2, m.tail * (this.kind === 'dog' ? 0.45 : -0.25) + fly * 0.3); rotZ(r2, this.sw2 * 0.75 + wag * 0.7);
    const r3 = this.joint(BB.tail3); rotX(r3, m.tail * (this.kind === 'dog' ? 0.4 : -0.3) + fly * 0.2); rotZ(r3, this.sw3 * 0.8 + wag * 0.5);
  }

  // ------------------------------------------------------------------ legs

  /** Decides where each foot is, bends the legs to reach it, and hands the finished pose to the skeleton. */
  legs(dt: number): void {
    const { plan: P, ground, scale: sc, m, going, stride } = this, u = P.u, { x: ox, y: oy, z: oz } = this.root.position, sn = Math.sin(this.yaw), cs = Math.cos(this.yaw);
    const i0 = Math.min(2, Math.floor(this.gait)), k = this.gait - i0, duty = lerp(lerp(DUTY[i0], DUTY[i0 + 1], k), 0.72, this.hob);
    const period = stride / Math.max(0.05, this.pace), half = going ? 0.5 * duty * period : 0, ahead = half * (this.speed / sc), swung = going ? clamp(this.turn * half, -0.5, 0.5) : 0;
    const push = lerp(PUSH[i0], PUSH[i0 + 1], k) * this.go, kick = going ? Math.min((1 - duty) * stride * 0.38, 0.95 * u) : 0;
    let busy = 0;
    for (let i = 0; i < 4; i++) busy += this.air[i];
    for (let i = 0; i < 4; i++) {
      const front = i < 2, leg = front ? P.foreLeg : P.hindLeg, side = LEG_SIDE[i];
      const hx = leg[4][0] * side * (front ? 1 - 0.3 * this.hob : 1), hz = leg[4][2] + (front ? m.graze * 0.07 * side - 0.04 * this.go : 0) * u + m.lie * (front ? 0.17 : 0.03);
      const ex = hx - hz * swung - ahead * swung * 0.5, ez = hz + hx * swung + ahead;
      const dx = this.wx[i] - ox, dz = this.wz[i] - oz;
      let lx = (dx * cs + dz * sn) / sc, lz = (-dx * sn + dz * cs) / sc, press = 0, t = 0;

      // -------------------------------------------------------------- standing or swinging
      if (going) {
        const at = this.phase - lerp(lerp(LANDS[i0][i], LANDS[i0 + 1][i], k), HOBBLED[i], this.hob), uu = at - Math.floor(at), before = this.u[i], round = before >= 0 && uu < before - 0.5;
        this.u[i] = uu;
        if (this.air[i]) {
          // A foot already on its way when the stride began carries on from where it is.
          if (before < 0) this.u0[i] = (uu - this.w[i]) / Math.max(0.05, 1 - this.w[i]);
          t = clamp((uu - this.u0[i]) / Math.max(0.02, 1 - this.u0[i])); this.w[i] = t;
          if (round || t >= 1) { this.land(i, ex, ez, ox, oz, sn, cs); lx = ex; lz = ez; t = 0; }
        } else if (uu >= duty || hz - lz > 0.6 * u || lz - hz > 0.8 * u || Math.abs(lx - hx) > 0.34 * u) { this.raise(i, lx, lz, push * smooth(0.6, 1, uu / duty)); this.u0[i] = uu; }
        if (!this.air[i]) press = push * smooth(0.6, 1, uu / duty) - 0.1 * this.go * (1 - smooth(0, 0.2, uu / duty));
      } else if (this.air[i]) {
        this.w[i] += dt / 0.4; t = clamp(this.w[i]);
        if (t >= 1) { this.land(i, ex, ez, ox, oz, sn, cs); lx = ex; lz = ez; t = 0; busy--; }
      } else {
        const far = Math.hypot(lx - hx, lz - hz);
        if (far > (busy ? 0.3 : 0.13) * u && busy < 2 && m.rear < 0.1) { this.raise(i, lx, lz, 0); this.w[i] = 0; busy++; }
        // A hind foot at rest stands on its toe, the hip above it dropped.
        if (!front) press = 0.85 * clamp(m.rest * side);
      }

      let ly: number, fold = 0, lift = 0, veer: number;
      if (this.air[i]) {
        const e = t * t * (3 - 2 * t), slow = going ? 1 : 0.6;
        lx = lerp(this.sx[i], ex, e); lz = lerp(this.sz[i], ez, e) - kick * t * (1 - t) * (1 - t) + kick * t * t * (1 - t);
        lift = Math.sin(Math.PI * t ** 0.8) * u * (front ? lerp(LIFT_F[i0], LIFT_F[i0 + 1], k) : lerp(LIFT_H[i0], LIFT_H[i0 + 1], k)) * slow;
        fold = Math.sin(Math.PI * t ** 0.62) * (front ? lerp(FOLD_F[i0], FOLD_F[i0 + 1], k) : lerp(FOLD_H[i0], FOLD_H[i0 + 1], k)) * slow - 0.1 * smooth(0.6, 0.95, t);
        press = this.p0[i] * (1 - smooth(0, 0.55, t)); veer = this.syaw[i] * (1 - e);
        ly = (ground.height(ox + (lx * cs - lz * sn) * sc, oz + (lx * sn + lz * cs) * sc) - oy) / sc;
      } else { ly = (this.wy[i] - oy) / sc; veer = clamp(angleDelta(this.yaw, this.wyaw[i]), -0.8, 0.8); }

      // -------------------------------------------------------------- from the sole to the fetlock
      const tilt = press - this.slope * (1 - smooth(0, 0.3, lift / u)), toe = 0.045 * u, fy = leg[3][1], fz = leg[3][2] - leg[4][2] - toe, c = Math.cos(tilt), s = Math.sin(tilt), back = fy * s + fz * c + toe;
      F.set(lx - back * Math.sin(veer), ly + lift + fy * c - fz * s, lz + back * Math.cos(veer));
      if (front && m.rear > 0.04) {
        // Forefeet strike at the air, then come down where they belong.
        const b = LEG0[i], q = smooth(0.04, 0.5, m.rear);
        this.wx[i] = damp(this.wx[i], ox + (hx * cs - hz * sn) * sc, 10, dt); this.wz[i] = damp(this.wz[i], oz + (hx * sn + hz * cs) * sc, 10, dt); this.wy[i] = ground.height(this.wx[i], this.wz[i]); this.air[i] = 0;
        A.copy(this.off[b]).applyQuaternion(this.rot[BB.fore]).add(this.pos[BB.fore]);
        F.lerp(H.set(A.x, A.y + (-0.6 + 0.09 * Math.sin(this.t * 8 + i * 2.6)) * u, A.z + (0.34 + 0.13 * Math.cos(this.t * 8 + i * 2.6)) * u), q); fold += q * 1.1;
      }
      this.reach(i, front, fold, tilt, veer);
    }
    for (let b = 0; b < NB; b++) this.bones[b].matrixWorld.compose(this.pos[b], this.rot[b], ONE);
  }

  private raise(i: number, lx: number, lz: number, press: number): void {
    this.air[i] = 1; this.sx[i] = lx; this.sz[i] = lz; this.p0[i] = press; this.w[i] = 0; this.syaw[i] = clamp(angleDelta(this.yaw, this.wyaw[i]), -0.8, 0.8);
  }
  private land(i: number, lx: number, lz: number, ox: number, oz: number, sn: number, cs: number): void {
    const sc = this.scale, x = ox + (lx * cs - lz * sn) * sc, z = oz + (lx * sn + lz * cs) * sc;
    this.air[i] = 0; this.wx[i] = x; this.wz[i] = z; this.wy[i] = this.ground.height(x, z); this.wyaw[i] = this.yaw;
    this.onBeat?.(i, clamp(0.18 + this.speed * 0.085), x, z);
  }

  /** Shoulder or hip turns with the foot; elbow and stifle follow, knee and hock bend as they must. `F` holds the fetlock. */
  private reach(i: number, front: boolean, fold: number, tilt: number, veer: number): void {
    const { pos, rot, bind } = this, u = this.plan.u, b = LEG0[i], p = PARENT[b], { a, b: l } = this.len[i];
    J.copy(this.off[b]).applyQuaternion(rot[p]).add(pos[p]);
    const swing = -Math.atan2(F.z - J.z - (bind[b + 3].z - bind[b].z), Math.max(0.2 * u, J.y - F.y)), own = front ? this.pf : this.ph;
    const r = rot[b].copy(rot[p]);
    rotX(r, clamp((front ? 0.82 : 0.74) * (swing - own), -1, 1) - Math.max(0, fold) * (front ? 0.2 : 0.26));
    E.copy(this.off[b + 1]).applyQuaternion(r).add(J);
    D.subVectors(F, E);
    let d = Math.max(1e-3, D.length());
    D.divideScalar(d);
    const most = (a + l) * 0.998, least = Math.abs(a - l) + 0.035 * u;
    if (d > most) {
      // The shoulder blade slides over the ribs when a leg reaches far; past that the foot has to give.
      const slip = Math.min(d - most, 0.13 * u);
      J.addScaledVector(D, slip); E.addScaledVector(D, slip); d = Math.min(d - slip, most);
      F.copy(E).addScaledVector(D, d);
    } else if (d < least) { d = least; F.copy(E).addScaledVector(D, d); }
    const h = clamp((a * a + d * d - l * l) / (2 * a * d), -1, 1) * a, out = Math.sqrt(Math.max(0, a * a - h * h));
    // Knees bend forward, hocks back.
    H.set(0, 0, front ? 1 : -1).applyQuaternion(rot[p]); H.addScaledVector(D, -H.dot(D)).normalize();
    K.copy(E).addScaledVector(D, h).addScaledVector(H, out);
    LAT.set(1, 0, 0).applyQuaternion(rot[p]);
    pos[b].copy(J); pos[b + 1].copy(E); pos[b + 2].copy(K); pos[b + 3].copy(F);
    basis(E, K, LAT, rot[b + 1]); rot[b + 1].multiply(this.bindInv[b + 1]);
    basis(K, F, LAT, rot[b + 2]); rot[b + 2].multiply(this.bindInv[b + 2]);
    const foot = rot[b + 3].identity(); rotY(foot, -veer); rotX(foot, tilt + fold);
  }

  // ------------------------------------------------------------------ asked by others

  /** World position of the rider's place on the moving back. */
  seat(out: Vector3): Vector3 {
    const s = this.plan.seat, b = this.bind[0], sc = this.scale, sn = Math.sin(this.yaw), cs = Math.cos(this.yaw), { x, y, z } = this.root.position;
    A.set(s[0] - b.x, s[1] - b.y, s[2] - b.z).applyQuaternion(this.rot[0]).add(this.pos[0]).multiplyScalar(sc);
    return out.set(x + A.x * cs - A.z * sn, y + A.y, z + A.x * sn + A.z * cs);
  }
  /** World position of a bone's joint, or of the nose. */
  point(b: number, out: Vector3, nose = false): Vector3 {
    const sc = this.scale, sn = Math.sin(this.yaw), cs = Math.cos(this.yaw), { x, y, z } = this.root.position, P = this.plan;
    if (nose) A.set(0, P.dir[0] * P.len, P.dir[1] * P.len).applyQuaternion(this.rot[b]).add(this.pos[b]); else A.copy(this.pos[b]);
    A.multiplyScalar(sc);
    return out.set(x + A.x * cs - A.z * sn, y + A.y, z + A.x * sn + A.z * cs);
  }
  /** 0..1 on the hind legs right now, for whoever decides when it is over. */
  get reared(): number { return this.m.rear; }
}
