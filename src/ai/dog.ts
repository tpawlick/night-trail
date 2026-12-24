/**
 * The camp dog: nose first, then ears, then eyes. It says what it thinks in good time: head up, a few steps up the wind,
 * a growl with its back raised toward whatever is out there, one bark, another, and only then the noise that wakes men.
 */
import type { Vector3 } from 'three/webgpu';
import type { BuildContext, Dog, DogMood, Frame, NightPlan } from '../core/contracts';
import type { GameEvents } from '../core/eventBus';
import { heard, scent, sightRate } from '../core/senses';
import { angleDelta, clamp, damp, rng, smooth, type Rng } from '../engine/noise';
import { BeastBody, beastShapes, makeHide, type Shapes } from './beastBody';
import { BeastRig } from './beastRig';
import { Foot, type Nav } from './foot';
import { elbow } from './people';
import { theirs, type Camp } from './vigil';

/** Balancing. Metres, seconds. */
export const HOUND = {
  /** Against a man's hearing: awake, asleep. How far and how wide it sees by night. */
  ears: 1.7, asleep: 1, sight: 12, half: 1.65,
  /** Sureness at which it growls and gives single barks, and how long it barks without a break until the men are up. */
  growl: 0.5, warn: 0.8, patience: 3.2,
  /** Sureness a second: a trace of scent, and the rest of a full nose; how fast it forgets. */
  trace: 0.035, nose: 0.24, fall: 0.1,
  /** Horses walking off with strangers bother it inside this distance. */
  herd: 10,
  trot: 1.75, run: 6.2,
  /** A blow or an arrow this close sends it off, for this long. */
  near: 4, cowed: 40,
};
const GAIN: Record<GameEvents['noise']['kind'], number> = { whistle: 0.18, arrow: 0.35, rail: 0.14, hoof: 0.1, shot: 0, shout: 0, bark: 0, whinny: 0.3, body: 0.3 };

type Act = 'sleep' | 'trot' | 'sniff' | 'track' | 'point' | 'bark' | 'flee' | 'hide' | 'harry';

export class Hound implements Dog {
  mood: DogMood = 'roaming'; awareness = 0;
  readonly foot: Foot;
  readonly rig: BeastRig;
  private body: BeastBody;
  private act: Act = 'trot'; private t = 0; private span = 0; private idle = 0;
  /** Where the thing is, as far as it can tell. */
  private lx = 0; private lz = 0; private open = 0; private peek = 0; private still = 0;
  private stop = 0; private bark = 0; private barking = 0; private jaw = 9; private gx = 0; private gz = 0; private round = 1; private live = false;
  private r: Rng = rng(5);

  /** `tell` lets the men hear it: where it points and how much that adds. */
  constructor(private ctx: BuildContext, private camp: Camp, nav: Nav, shapes: Shapes, private tell: (x: number, z: number, loud: number) => void) {
    this.foot = new Foot(ctx.ground, nav, 0.2, 14);
    this.rig = new BeastRig('dog', 1, ctx.ground, 3.3);
    this.body = new BeastBody(this.rig, shapes, makeHide({ coat: 0x7d6a52, points: 0x2e2722, hair: 0x3d3329 }), ctx.textures.noise);
    ctx.root.add(this.rig.root);
  }
  static shapes(ctx: BuildContext): Promise<Shapes> { return beastShapes(ctx.pool, 'dog'); }

  get pos(): Vector3 { return this.foot.pos; }
  get yaw(): number { return this.foot.yaw; }
  set yaw(v: number) { this.foot.yaw = v; }

  private to(act: Act, span = 0): void { this.act = act; this.t = 0; this.span = span; }
  private feel(mood: DogMood): void {
    if (mood === this.mood) return;
    this.mood = mood;
    if (this.live) this.ctx.bus.emit('dog', { mood, x: this.pos.x, z: this.pos.z });
  }

  // ------------------------------------------------------------------ every frame

  hide(): void { this.body.show(null); }

  update(f: Frame, radius: number): void {
    const { dt } = f;
    this.t += dt; this.jaw += dt; this.live = f.playing;
    if (f.playing && this.mood !== 'cowed') { if (this.camp.alarmed) this.rouse(); else { this.sense(f); this.decide(dt); } }
    elbow(this.foot, this.camp.herd, f.playing ? f.player : null, dt);
    this.move(f);
    this.show(f, radius);
  }

  private sense(f: Frame): void {
    const { dt, player: p, wind } = f, { foot, camp } = this, asleep = this.act === 'sleep', d = foot.dist(p.pos.x, p.pos.z);
    let rate = 0;
    const nose = scent(p.pos, foot.pos, wind);
    if (nose > 0.03) { rate += (HOUND.trace + HOUND.nose * nose) * (asleep ? 0.55 : 1); this.mark(p.pos.x, p.pos.z); }
    const k = heard(p.noise, d, asleep ? HOUND.asleep : HOUND.ears);
    if (k > 0.04 && this.awareness < (p.noise > 13 ? 1.1 : 0.9)) { rate += 0.07 + 0.55 * k; this.mark(p.pos.x, p.pos.z); }
    if (!asleep) {
      const off = angleDelta(foot.yaw, foot.yawTo(p.pos.x, p.pos.z));
      if ((this.peek -= dt) <= 0) { this.peek = 0.26; this.open = d < HOUND.sight * p.exposure && Math.abs(off) < HOUND.half * 1.25 ? this.ctx.ground.sees(foot.pos.x, foot.pos.y + 0.62, foot.pos.z, p.pos.x, p.pos.y + (p.stance === 'crouch' ? 0.6 : 1.1), p.pos.z) : 0; }
      const see = sightRate(d, HOUND.sight, off, HOUND.half, p.exposure, this.open) * 0.8;
      if (see > 0) { rate += see; this.mark(p.pos.x, p.pos.z); }
    }
    // The horses are its horses. That they leave with people it does not know is another matter.
    for (const h of camp.herd.horses) {
      if (!theirs(h) || h.speed < 0.3 || camp.pen(h.pos.x, h.pos.z) < 1.05) continue;
      const q = foot.dist(h.pos.x, h.pos.z);
      if (q < HOUND.herd) { rate += (0.02 + 0.1 * (1 - q / HOUND.herd)) * (asleep ? 0.5 : 1); if (nose <= 0.03) this.mark(h.pos.x, h.pos.z); }
    }
    if (rate > 0) { this.awareness = Math.min(1, this.awareness + rate * dt); this.still = 0.7; }
    // Nothing moves and nothing smells: perhaps there was nothing.
    else if ((this.still -= dt) < 0) this.awareness = Math.max(0, this.awareness - (HOUND.fall + (p.still > 1 ? 0.1 : 0)) * dt);
  }
  private mark(x: number, z: number): void { this.lx = x; this.lz = z; }

  hear(e: GameEvents['noise']): void {
    if (this.mood === 'cowed') return;
    const d = this.foot.dist(e.x, e.z), gain = GAIN[e.kind];
    if (e.kind === 'body' && d < HOUND.near) { this.cow(e.x, e.z); return; }
    const k = heard(e.range, d, this.act === 'sleep' ? HOUND.asleep : HOUND.ears);
    if (k <= 0 || gain <= 0 || this.camp.alarmed || this.awareness > 0.75) return;
    this.awareness = Math.min(0.75, this.awareness + gain * (0.4 + 0.6 * k)); this.still = 1.2; this.mark(e.x, e.z);
  }

  /** Something struck the ground beside it. It is a dog, not a hero. */
  cow(x: number, z: number): void {
    const { dog } = this.ctx.layout, { pos } = this, { bus } = this.ctx;
    if (this.mood === 'cowed') return;
    let far = -1;
    for (const s of dog) { const d = Math.hypot(s.x - x, s.z - z); if (d > far) { far = d; this.gx = s.x; this.gz = s.z; } }
    this.feel('cowed'); this.awareness = 0; this.barking = 0; this.to('flee');
    bus.emit('noise', { x: pos.x, z: pos.z, range: 28, kind: 'bark', from: 'camp' });
    this.tell(x, z, 0.22);
  }

  private decide(dt: number): void {
    const a = this.awareness, { act, camp } = this;
    if (act === 'bark') {
      if (a > 0.82) this.barking += dt; else this.barking = Math.max(0, this.barking - dt);
      if (this.barking > HOUND.patience) { camp.spotted(this.lx, this.lz); camp.wake('the dog would not stop barking'); }
      else if (a < 0.72) { this.feel('growling'); this.to('point'); }
    } else if (a >= 1) { this.feel('barking'); this.barking = 0; this.bark = 0; this.to('bark'); }
    else if (act === 'point') { if (a < 0.36) { this.feel('sniffing'); this.to('track', 5); } }
    else if (a >= HOUND.growl) { this.feel('growling'); this.bark = 0.7; this.to('point'); }
    else if (act === 'track') { if (a < 0.1 && this.t > this.span) { this.feel('roaming'); this.to('trot'); } }
    else if (a > (act === 'sleep' ? 0.26 : 0.18)) { this.feel('sniffing'); this.gx = this.pos.x; this.gz = this.pos.z; this.to('track', 3.5); }
  }

  private rouse(): void { if (this.act !== 'harry') { this.feel('barking'); this.bark = 0.1; this.round = this.r() < 0.5 ? -1 : 1; this.to('harry'); } }

  /** One bark, heard by everybody. */
  private speak(loud: number): void {
    const { x, z } = this.pos, { bus } = this.ctx;
    this.jaw = 0; this.rig.toss(0.35);
    bus.emit('bark', { x, z }); bus.emit('noise', { x, z, range: 60, kind: 'bark', from: 'camp' });
    if (!this.camp.alarmed) this.tell(this.lx, this.lz, loud);
  }

  // ------------------------------------------------------------------ what it does about it

  private move(f: Frame): void {
    const { dt } = f, { foot, rig: { want: w }, t, camp } = this, { layout } = this.ctx, rel = angleDelta(foot.yaw, foot.yawTo(this.lx, this.lz));
    w.lie = w.graze = w.neck = w.look = w.sink = w.wag = w.earL = w.earR = 0; w.ears = 0.4; w.tail = 0.3; w.blow = 0.1;
    let hackles = 0;
    switch (this.act) {
      case 'sleep':
        foot.stand(dt); w.lie = 1; w.ears = -0.15; w.tail = 0;
        if (t > this.span) { this.feel('roaming'); this.onward(); this.to('trot'); }
        break;
      case 'trot': {
        const s = layout.dog[this.stop], low = Math.sin(t * 0.55) > 0.72;
        // Now and then something on the ground is worth a slower step.
        w.graze = low ? 0.85 : 0; w.tail = 0.5; w.wag = low ? 0.3 : 0;
        if (foot.go(dt, s.x, s.z, low ? 0.8 : HOUND.trot) < 0.8) { if (this.stop === 0) { this.feel('asleep'); this.to('sleep', s.wait * 1.8); } else { this.feel('sniffing'); this.to('sniff', s.wait); } }
        break;
      }
      case 'sniff': {
        const s = layout.dog[this.stop], a = Math.floor(t / 2.6) * 2.4, there = foot.go(dt, s.x + Math.cos(a) * 1.3, s.z + Math.sin(a) * 1.3, 0.7);
        w.graze = there < 0.4 && Math.sin(t * 1.9) > 0.6 ? 0.1 : 0.92; w.tail = 0.4; w.wag = 0.25;
        if (t > this.span) { this.feel('roaming'); this.onward(); this.to('trot'); }
        break;
      }
      case 'track': {
        // Nose up into the wind, then down, a few steps toward it, never far from where it began.
        const far = Math.hypot(foot.pos.x - this.gx, foot.pos.z - this.gz);
        if (t > 1.1 && this.awareness > 0.25 && far < 8 && foot.dist(this.lx, this.lz) > 5) foot.go(dt, this.lx, this.lz, 0.95); else { foot.stand(dt); if (t > 0.35) foot.face(dt, foot.yawTo(this.lx, this.lz), 3); }
        w.look = clamp(rel, -1, 1); w.ears = 1; w.tail = 0.55; w.neck = Math.sin(t * 1.3) > 0.2 ? -0.22 : 0.15; w.graze = Math.sin(t * 0.8 + 1) > 0.75 ? 0.7 : 0;
        break;
      }
      case 'point': {
        const near = foot.dist(this.lx, this.lz) < 5;
        foot.face(dt, foot.yawTo(this.lx, this.lz), 4); foot.step(dt, foot.yaw, near ? 0 : 0.28 * smooth(0.6, 0.9, this.awareness));
        w.look = clamp(rel, -0.9, 0.9); w.neck = 0.42; w.sink = 0.4; w.ears = 0.75; w.tail = 0.85; w.blow = 0.6; hackles = 1;
        if (this.awareness > HOUND.warn && (this.bark -= dt) < 0) { this.bark = 1.5 + this.r() * 0.9; this.speak(0.15); }
        break;
      }
      case 'bark':
        foot.face(dt, foot.yawTo(this.lx, this.lz), 5); foot.stand(dt);
        w.look = clamp(rel, -0.9, 0.9); w.neck = -0.12; w.ears = 0.8; w.tail = 0.9; w.blow = 0.9; hackles = 1;
        if ((this.bark -= dt) < 0) { this.bark = 0.32 + this.r() * 0.22; this.speak(0.1); }
        break;
      case 'harry': this.harry(f); hackles = 1; w.look = clamp(rel, -0.9, 0.9); w.ears = 0.6; w.tail = 0.8; w.blow = 1; break;
      case 'flee':
        w.ears = -1; w.tail = -0.7; w.sink = 0.3; w.blow = 1; w.neck = 0.15;
        if (foot.go(dt, this.gx, this.gz, HOUND.run) < 1.4 || t > 14) this.to('hide', HOUND.cowed - t);
        break;
      case 'hide':
        foot.stand(dt); w.ears = -0.8; w.tail = -0.6; w.sink = 0.5; w.lie = t > 3 ? 0.85 : 0; w.blow = 0.5 * smooth(20, 0, t); w.look = Math.sin(t * 0.7) * 0.7;
        if (t > this.span) { this.awareness = 0; this.feel(camp.alarmed ? 'barking' : 'roaming'); this.to(camp.alarmed ? 'harry' : 'trot'); }
        break;
    }
    // The jaw snaps open with each bark; a growl shows the teeth.
    w.jaw = this.jaw < 0.2 ? 0.62 * Math.sin((this.jaw / 0.2) * Math.PI) : this.act === 'point' ? 0.09 : w.blow > 0.8 ? 0.2 : 0;
    const { live } = this.body.hide;
    live.y = damp(live.y, hackles * 0.55, 5, dt); live.x = this.rig.breath;
  }
  private onward(): void { this.stop = (this.stop + 1) % this.ctx.layout.dog.length; }

  /** The camp is up: it runs at whoever runs, keeps its distance and never stops telling. */
  private harry(f: Frame): void {
    const { dt } = f, { foot, camp } = this, { fire } = this.ctx.layout, known = f.playing && camp.ago < 12 && Math.hypot(camp.x - fire.x, camp.z - fire.z) < 78;
    if (known) {
      this.mark(camp.x, camp.z); this.awareness = 1;
      const d = foot.dist(camp.x, camp.z);
      if (d > 8) foot.go(dt, camp.x, camp.z, 5.6);
      else if (d < 4.5) foot.step(dt, foot.yawTo(camp.x, camp.z) + this.round * 2.3, 3.6);
      else { foot.face(dt, foot.yawTo(camp.x, camp.z), 6); foot.stand(dt); }
      if ((this.bark -= dt) < 0) { this.bark = 0.45 + this.r() * 0.75; this.speak(0); }
    } else {
      this.awareness = Math.max(0.3, this.awareness - 0.05 * dt);
      if (foot.go(dt, fire.x + 5, fire.z + 6, 2.6) < 1.2 && f.playing && (this.bark -= dt) < 0) { this.bark = 3 + this.r() * 5; this.speak(0); }
    }
  }

  private show(f: Frame, radius: number): void {
    const { rig, body, foot: { pos, yaw, speed } } = this, d = Math.hypot(f.eye.x - pos.x, f.eye.y - pos.y, f.eye.z - pos.z);
    this.idle += f.dt;
    if (d > radius && f.frame % 3) { rig.root.position.copy(pos); rig.root.rotation.y = -yaw; }
    else { rig.trunk(this.idle, pos.x, pos.y, pos.z, yaw, speed); rig.legs(this.idle); this.idle = 0; }
    body.show(d < (body.lod === 'near' ? 7 : 6) ? 'near' : d < (body.lod === 'far' ? 21 : 23) ? 'mid' : 'far');
  }

  reset(night: NightPlan): void {
    const { dog } = this.ctx.layout, s = dog[(this.stop = night.dogFrom % dog.length)], to = dog[(this.stop + 1) % dog.length];
    this.r = rng(night.seed * 389 + 77);
    this.live = false; this.awareness = this.open = this.peek = this.still = this.bark = this.barking = this.idle = 0; this.jaw = 9;
    this.foot.place(s.x, s.z, Math.atan2(-(to.x - s.x), to.z - s.z)); this.lx = to.x; this.lz = to.z;
    if (this.stop === 0) { this.mood = 'asleep'; this.to('sleep', 20 + this.r() * 20); } else { this.mood = 'sniffing'; this.to('sniff', s.wait); }
    this.rig.place(s.x, this.pos.y, s.z, this.foot.yaw); this.body.show('mid');
  }
}
