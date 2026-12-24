/**
 * Two ranch hands doing a cold job: one keeps the fire, one walks the round. Neither is looking for trouble. What they
 * notice shows in the body long before it matters: the head turns, then the man, then he calls, then he comes to look.
 */
import type { Vector3 } from 'three/webgpu';
import type { Frame, NightPlan, PlayerState, Sentry, SentryMood } from '../core/contracts';
import type { GameEvents } from '../core/eventBus';
import { heard, sightRate } from '../core/senses';
import { angleDelta, clamp, lerp, rng, smooth, type Rng } from '../engine/noise';
import type { PoseName } from '../kit/human/Human';
import { PROPS } from '../world/campPlan';
import { Foot } from './foot';
import { elbow, type Figure } from './people';
import { theirs, type Camp } from './vigil';

/** Balancing. Metres, seconds, radians. */
export const GUARD = {
  /** Beside the fire he sees little of the dark; on his feet with his back to it a bit more; the walker's eyes are used to the night. */
  sit: { reach: 13, half: 1.31, ears: 0.7 }, up: { reach: 17, half: 1.1, ears: 0.9 }, walk: { reach: 30, half: 0.87, ears: 1 },
  pace: 1.12, seek: 1.55, run: 4.3,
  /** However plain the sight, from first doubt to certainty takes him at least this much per second (not in the firelight or at arm's length). */
  most: 0.85,
  /** How fast doubt fades. */
  fall: 0.12,
  /** An open gate, a missing horse, horses walking off: noticed within this distance. */
  notice: 14,
  /** The gun is up this long before it speaks, takes this long to load, and is not tried beyond this distance. */
  tell: 1.3, reload: 36, range: 32,
  /** From first grip to caught. */
  seize: 1.6,
  /** None of them runs further from the fire than this. */
  leash: 62,
};
/** How much one sudden sound close by adds, and how far such sounds alone can take him. */
const GAIN: Record<GameEvents['noise']['kind'], readonly [number, number]> = { whistle: [0.3, 0.5], arrow: [0.55, 0.68], rail: [0.3, 0.6], hoof: [0.2, 0.6], shot: [0, 0], shout: [0, 0], bark: [0, 0], whinny: [0.6, 0.8], body: [0.6, 0.8] };

type Act = 'sit' | 'rise' | 'wood' | 'pick' | 'bring' | 'feed' | 'look' | 'home' | 'settle' | 'round' | 'listen' | 'stop' | 'halt' | 'seek' | 'comb' | 'cry' | 'run' | 'aim' | 'load' | 'hold' | 'reel' | 'down';
type Why = 'eyes' | 'ears' | 'hooves' | 'horses' | 'gate';
const CAUSE: Record<Why, readonly [string, string]> = {
  eyes: ['the man at the fire saw you', 'the walking guard saw you'], ears: ['the man at the fire heard you', 'the walking guard heard you'],
  hooves: ['hooves drummed through the camp', 'hooves drummed through the camp'], horses: ['the man at the fire saw horses walking off', 'the walking guard saw horses walking off'],
  gate: ['a guard found the rails down', 'a guard found the rails down'],
};
const LOOKS = [-1.15, 0.1, 1.2];

export class Guard implements Sentry {
  mood: SentryMood = 'calm'; awareness = 0; active = true;
  readonly foot: Foot;
  private act: Act = 'round'; private t = 0; private span = 0;
  /** Where he thinks something is, and what made him think so. */
  private lx = 0; private lz = 0; private why: Why = 'ears';
  private open = 0; private peek = 0; private check = 0; private item = 0; private still = 0; private calls = 0; private called = false;
  private gx = 0; private gz = 0; private base = 0; private again = false;
  private stop = 0; private pause = 20;
  private armed = false; private loaded = true; private charge = 0; private cool = 0; private shots = 0; private grip = 0; private blind = 0;
  private r: Rng = rng(1);
  private readonly walker: boolean;
  /** In front of the log, before the woodpile, and where the wood goes on. */
  private readonly front = { x: 0, z: 0 }; private readonly pile = { x: 0, z: 0 }; private readonly hearth = { x: 0, z: 0 };

  constructor(readonly id: 'fireside' | 'walker', private camp: Camp, private fig: Figure, private slot: number) {
    const { ground, layout: { sentries: { fireside: s }, fire } } = camp.ctx, w = PROPS.wood, d = Math.hypot(s.x - fire.x, s.z - fire.z), ux = (s.x - fire.x) / d, uz = (s.z - fire.z) / d;
    this.walker = id === 'walker';
    this.foot = new Foot(ground, camp.nav);
    this.front.x = s.x - Math.sin(s.yaw) * 0.62; this.front.z = s.z + Math.cos(s.yaw) * 0.62;
    this.pile.x = w.x - Math.sin(w.yaw) * 1; this.pile.z = w.z + Math.cos(w.yaw) * 1;
    this.hearth.x = fire.x + (ux - uz) * 0.707 * 1.35; this.hearth.z = fire.z + (ux + uz) * 0.707 * 1.35;
    fig.sit(PROPS.log.h);
  }
  get pos(): Vector3 { return this.foot.pos; }
  get yaw(): number { return this.foot.yaw; }
  set yaw(v: number) { this.foot.yaw = v; }
  /** Eyes above the ground; and for arrows, how tall a target he is. */
  get tall(): number { return this.act === 'sit' ? 1.25 : 1.68; }

  private to(act: Act, span = 0): void { this.act = act; this.t = 0; this.span = span; this.called = this.again = false; }
  private arm(on: boolean): void { this.armed = on; this.fig.wield('gun', on); }
  private say(mood: SentryMood): void {
    if (this.mood === mood) return;
    this.mood = mood;
    this.camp.ctx.bus.emit('sentry', { id: this.id, mood, x: this.pos.x, z: this.pos.z });
  }
  private mark(x: number, z: number, why: Why): void { this.lx = x; this.lz = z; this.why = why; }

  // ------------------------------------------------------------------ every frame

  /** Left behind at the ranch. */
  hide(): void { this.fig.hide(); }

  update(f: Frame, radius: number): void {
    const { foot, camp, fig } = this, { dt, player: p } = f;
    this.t += dt; this.calls -= dt;
    if (this.mood === 'down') { fig.look = 0; fig.play('fallen', 0.55); fig.walk(f, foot, radius); return; }
    if (f.playing && !camp.alarmed) { this.notice(f); this.weigh(); }
    fig.look = fig.bow = fig.warm = 0;
    if (this.act === 'sit') foot.nx = foot.nz = 0; else elbow(foot, camp.herd, f.playing && this.act !== 'hold' ? p : null, dt);
    if (camp.alarmed) { if (f.playing) this.fight(f); else { fig.play('guard'); foot.stand(dt); } } else this.live(f);
    fig.walk(f, foot, radius);
  }

  /** Where his eyes are, with the swing the pose gives his head: what one sees him do is what he does. */
  private gaze(): number {
    const { fig, foot } = this, { current, moment: { t } } = fig.h;
    const swing = current === 'patrol' && foot.speed < 1.7 ? Math.sin(t * 0.42) * 0.45 : current === 'search' ? Math.sin(t * 0.9) * 0.45 + Math.sin(t * 0.37) * 0.2 : current === 'listen' ? 0.42 : 0;
    return foot.yaw + fig.facing - swing;
  }
  /** Chin on his chest: 1 all but asleep. The same slow wave that sinks his head. */
  private get nod(): number { return this.act === 'sit' ? smooth(0.2, 0.95, Math.sin(this.fig.h.moment.t * 0.21)) : 0; }
  private sees(p: PlayerState): number {
    const { pos } = this;
    return this.camp.ctx.ground.sees(pos.x, pos.y + (this.act === 'sit' ? 1.12 : 1.62), pos.z, p.pos.x, p.pos.y + (p.stance === 'crouch' ? 0.62 : p.stance === 'mounted' ? 2 : 1.2), p.pos.z);
  }

  // ------------------------------------------------------------------ eyes and ears

  private notice(f: Frame): void {
    const { dt, player: p } = f, { camp, foot } = this, view = this.act === 'sit' ? GUARD.sit : this.walker ? GUARD.walk : GUARD.up, { nod } = this, ears = view.ears * (1 - 0.35 * nod);
    const d = foot.dist(p.pos.x, p.pos.z), off = angleDelta(this.gaze(), foot.yawTo(p.pos.x, p.pos.z));
    let rate = 0;
    if ((this.peek -= dt) <= 0) { this.peek = 0.2 + this.slot * 0.03; this.open = d < view.reach * p.exposure && (Math.abs(off) < view.half * 1.25 || d < 1.6) ? this.sees(p) : 0; }
    let see = sightRate(d, view.reach, off, view.half, p.exposure, this.open) * (1 - 0.7 * nod);
    if (see > 0) {
      // In the firelight there is no doubt about what it is.
      if (p.exposure > 1.7) see *= 1.6; else if (d > 3.5) see = Math.min(see, GUARD.most);
      rate += see; this.mark(p.pos.x, p.pos.z, 'eyes');
    }
    // A footfall brings him to look, never further by itself; a gallop needs no looking.
    const k = heard(p.noise, d, ears), sure = p.mount !== null && p.noise > 20 ? 1.1 : 0.72;
    if (k > 0.04 && this.awareness < sure) { rate += 0.1 + 0.8 * k; if (see <= 0) this.mark(p.pos.x, p.pos.z, sure > 1 ? 'hooves' : 'ears'); }
    for (const h of camp.herd.horses) {
      if (!theirs(h) || h.rider === 'player' || h.noise <= 0) continue;
      const q = heard(h.noise, foot.dist(h.pos.x, h.pos.z), ears);
      if (q > 0.05 && this.awareness < (h.noise > 20 ? 1.1 : 0.72)) { rate += 0.08 + 0.6 * q; if (see <= 0) this.mark(h.pos.x, h.pos.z, 'hooves'); }
    }
    if ((this.check -= dt) <= 0) { this.check = 0.36; this.item = (this.item + 1) % 6; this.things(this.item); }

    if (rate > 0) { this.awareness = Math.min(1, this.awareness + rate * dt); this.still = 0.9; }
    else if ((this.still -= dt) < 0) {
      const floor = this.act === 'seek' ? 0.5 : this.act === 'comb' ? 0.32 : 0;
      if (this.awareness > floor) this.awareness = Math.max(floor, this.awareness - GUARD.fall * dt);
    }
  }

  /** One thing at a time: the gate, each horse, the gaps among them. */
  private things(i: number): void {
    const { camp, foot, pos } = this, { ground } = camp.ctx, { gate } = camp.world, eye = pos.y + 1.62, look = this.gaze(), half = GUARD.up.half;
    if (i === 0) {
      if (gate.open < 0.3 || foot.dist(gate.x, gate.z) > GUARD.notice || Math.abs(angleDelta(look, foot.yawTo(gate.x, gate.z))) > half) return;
      if (ground.sees(pos.x, eye, pos.z, gate.x, ground.height(gate.x, gate.z) + 1, gate.z) > 0.3) this.doubt(0.24, 0.72, gate.x - Math.sin(gate.yaw) * 1.8, gate.z + Math.cos(gate.yaw) * 1.8, 'gate');
    } else if (i < 5) {
      const h = camp.herd.horses[i - 1];
      if (h.rider === 'player' || h.mode === 'out' || h.mode === 'lost' || camp.pen(h.pos.x, h.pos.z) < 1.05 || foot.dist(h.pos.x, h.pos.z) > GUARD.notice || Math.abs(angleDelta(look, foot.yawTo(h.pos.x, h.pos.z))) > half) return;
      if (ground.sees(pos.x, eye, pos.z, h.pos.x, h.pos.y + 1.1, h.pos.z) > 0.3) this.doubt(0.36, 1, h.pos.x, h.pos.z, 'horses');
    } else if (camp.missing > 0) {
      const { corral: c } = camp.ctx.layout;
      if (foot.dist(c.x, c.z) < 20 && Math.abs(angleDelta(look, foot.yawTo(c.x, c.z))) < half && ground.sees(pos.x, eye, pos.z, c.x, ground.height(c.x, c.z) + 1, c.z) > 0.3) this.doubt(0.12 * camp.missing, 0.72, gate.x - Math.sin(gate.yaw) * 1.8, gate.z + Math.cos(gate.yaw) * 1.8, 'gate');
    }
  }
  /** Something adds to what he already wonders about, up to `most`. */
  private doubt(by: number, most: number, x: number, z: number, why: Why): void {
    if (this.awareness >= most) return;
    this.awareness = Math.min(most, this.awareness + by); this.still = 1.2; this.mark(x, z, why);
  }

  /** A sudden sound. */
  hear(e: GameEvents['noise']): void {
    if (this.mood === 'down') return;
    const k = heard(e.range, this.foot.dist(e.x, e.z), this.act === 'sit' ? GUARD.sit.ears * (1 - 0.35 * this.nod) : 1), [gain, most] = GAIN[e.kind];
    if (k > 0 && gain > 0) this.doubt(gain * (0.45 + 0.55 * k), most, e.x, e.z, 'ears');
  }
  /** The dog has something: he looks where it looks. */
  dogSays(x: number, z: number, loud: number): void { if (this.mood !== 'down') this.doubt(loud, 0.68, x, z, 'ears'); }

  private weigh(): void {
    const a = this.awareness, { camp } = this;
    if (a >= 1) { camp.spotted(this.lx, this.lz); camp.wake(CAUSE[this.why][this.walker ? 1 : 0]); }
    else if (this.mood === 'calm') { if (a >= 0.3) { this.say('curious'); this.arm(true); this.to('halt'); } }
    else if (this.mood === 'curious' && a >= 0.65) { this.say('searching'); this.to('seek'); this.aimFor(this.lx, this.lz); }
  }
  /** Nobody leaves the camp for a noise: the place to look at is brought inside the leash. */
  private aimFor(x: number, z: number): void {
    const { fire } = this.camp.ctx.layout, most = this.walker ? 48 : 20, d = Math.hypot(x - fire.x, z - fire.z), k = d > most ? most / d : 1;
    this.gx = fire.x + (x - fire.x) * k; this.gz = fire.z + (z - fire.z) * k;
  }
  private calm(): void { this.say('calm'); this.awareness = Math.min(this.awareness, 0.2); if (this.walker) this.to('round'); else this.to('home'); }

  // ------------------------------------------------------------------ a quiet night, and doubts

  private live(f: Frame): void {
    const { dt } = f, { foot, fig, camp, t, armed } = this, { layout, bus } = camp.ctx, { sentries, fire } = layout, rest: PoseName = armed ? 'guard' : 'stand', walk: PoseName = armed ? 'patrol' : 'gait';
    switch (this.act) {
      case 'sit': {
        const s = sentries.fireside, k = 1 - Math.exp(-4 * dt);
        foot.pos.x += (s.x - foot.pos.x) * k; foot.pos.z += (s.z - foot.pos.z) * k; foot.pos.y = foot.ground.height(foot.pos.x, foot.pos.z); foot.speed = 0;
        foot.face(dt, s.yaw, 3); fig.play('sitFire', 0.9);
        if (t > this.span) this.to('rise');
        break;
      }
      case 'rise': fig.play(rest, 0.8); foot.go(dt, this.front.x, this.front.z, 0.8); if (t > 1.3) this.to('wood'); break;
      case 'wood': fig.play(walk); if (foot.go(dt, this.pile.x, this.pile.z, 1) < 0.45 || t > 22) this.to('pick'); break;
      case 'pick': fig.play('kneel', 0.7); foot.face(dt, foot.yawTo(PROPS.wood.x, PROPS.wood.z)); foot.stand(dt); if (t > 2.4) this.to('bring'); break;
      case 'bring': fig.play(walk); if (foot.go(dt, this.hearth.x, this.hearth.z, 1) < 0.4 || t > 22) this.to('feed'); break;
      case 'feed': fig.play('kneel', 0.7); foot.face(dt, foot.yawTo(fire.x, fire.z)); foot.stand(dt); if (t > 2.8) this.to('look'); break;
      case 'look': {
        // Up from the flames, his back to them: now he sees something of the night.
        const i = Math.min(2, Math.floor(t / 2.7));
        fig.play(rest, 0.7); foot.face(dt, foot.yawTo(fire.x, fire.z) + Math.PI + LOOKS[i], 1.9); foot.stand(dt); fig.look = Math.sin(t * 1.1) * 0.35;
        if (t > 8.1) this.to('home');
        break;
      }
      case 'home': fig.play(walk); if (foot.go(dt, this.front.x, this.front.z, 1.05) < 0.4 || t > 40) this.to('settle'); break;
      case 'settle': fig.play(rest); foot.stand(dt); if (foot.face(dt, sentries.fireside.yaw, 3) || t > 2) { this.arm(false); this.to('sit', 50 + this.r() * 40); } break;

      case 'round': {
        const s = sentries.rounds[this.stop];
        fig.play('patrol');
        this.pause -= dt;
        if (foot.go(dt, s.x, s.z, GUARD.pace) < 0.7) { if (s.wait > 0) this.to('stop', s.wait); else this.onward(); }
        else if (this.pause < 0) { this.pause = 16 + this.r() * 16; this.to('listen', 3 + this.r() * 1.6); }
        break;
      }
      case 'listen': fig.play('listen', 0.6); foot.stand(dt); if (t > this.span) this.to('round'); break;
      case 'stop': {
        const s = sentries.rounds[this.stop], byFire = foot.dist(fire.x, fire.z) < 8;
        fig.play('guard'); foot.stand(dt);
        // At the fire he holds a hand to it; elsewhere his eyes go over the dark.
        if (byFire) { foot.face(dt, foot.yawTo(fire.x, fire.z), 2); fig.warm = 1; fig.bow = 0.12; } else { if (s.yaw !== undefined) foot.face(dt, s.yaw, 2); fig.look = Math.sin(t * 0.75) * 0.8; }
        if (t > this.span) { this.onward(); this.to('round'); }
        break;
      }

      case 'halt': {
        const yaw = foot.yawTo(this.lx, this.lz);
        foot.stand(dt);
        // The head first, then the man.
        if (t > 0.45) foot.face(dt, yaw, 2.4);
        fig.look = clamp(angleDelta(foot.yaw, yaw), -1.2, 1.2);
        if (t > 0.9 && !this.called && this.awareness > 0.38 && this.calls <= 0) { this.called = true; this.calls = 14; bus.emit('shout', { x: foot.pos.x, z: foot.pos.z, kind: 'who' }); }
        fig.play(this.called && this.calls > 12.8 ? 'shout' : 'guard', 0.35);
        if (t > 4.2 && this.awareness < 0.3) this.calm();
        break;
      }
      case 'seek':
        fig.play('search');
        if (this.awareness > 0.6) this.aimFor(this.lx, this.lz);
        if (foot.go(dt, this.gx, this.gz, GUARD.seek) < 1.5 || t > 26) { this.to('comb', 8 + this.r() * 4); this.base = foot.yaw; }
        break;
      case 'comb': {
        const u = t / this.span;
        fig.play('search');
        if (u > 0.42 && !this.again) { this.again = true; const a = this.r() * Math.PI * 2; this.gx = foot.pos.x + Math.cos(a) * 3.4; this.gz = foot.pos.z + Math.sin(a) * 3.4; }
        if (u > 0.42 && u < 0.72 && foot.go(dt, this.gx, this.gz, 0.95) > 0.6) this.base = foot.yaw;
        else { foot.stand(dt); foot.face(dt, this.base + Math.sin(t * 0.85) * 1.6, 1.7); }
        if (u >= 1) { if (camp.world.gate.open > 0.5 && foot.dist(camp.world.gate.x, camp.world.gate.z) < 10) { camp.spotted(this.lx, this.lz); camp.wake(CAUSE.gate[0]); } else this.calm(); }
        break;
      }
      default: this.calm();
    }
  }
  private onward(): void { this.stop = (this.stop + 1) % this.camp.ctx.layout.sentries.rounds.length; }

  // ------------------------------------------------------------------ awake

  /** The alarm is up. */
  rouse(): void {
    if (this.mood === 'down') return;
    this.say('alarmed'); this.awareness = 1; this.arm(true); this.to('cry', 0.2 + this.slot * 0.55); this.peek = 0; this.open = 0; this.cool = 0.4;
  }

  private fight(f: Frame): void {
    const { dt, player: p } = f, { foot, fig, camp, t } = this, { bus, layout } = camp.ctx, up = p.down === null;
    const d = foot.dist(p.pos.x, p.pos.z), off = angleDelta(foot.yaw, foot.yawTo(p.pos.x, p.pos.z));
    this.cool -= dt;
    if ((this.peek -= dt) <= 0) { this.peek = 0.22 + this.slot * 0.03; this.open = up && d < 46 * clamp(p.exposure + 0.25, 0.3, 1.3) && Math.abs(off) < 1.9 ? this.sees(p) : 0; }
    const seen = this.open > 0.15, loose = up && (p.mount === null || p.speed < 2.2);
    if (up && (seen || heard(p.noise, d, 1.1) > 0.05)) camp.spotted(p.pos.x, p.pos.z);
    else if (camp.ago > 2) for (const h of camp.herd.horses) if (theirs(h) && heard(h.noise, foot.dist(h.pos.x, h.pos.z)) > 0.1) { camp.spotted(h.pos.x, h.pos.z); break; }

    switch (this.act) {
      case 'cry':
        fig.play('shout', 0.25); foot.stand(dt); foot.face(dt, foot.yawTo(camp.ago < 20 ? camp.x : this.lx, camp.ago < 20 ? camp.z : this.lz), 4);
        if (t > this.span && !this.called) { this.called = true; bus.emit('shout', { x: foot.pos.x, z: foot.pos.z, kind: 'alarm' }); bus.emit('noise', { x: foot.pos.x, z: foot.pos.z, range: 45, kind: 'shout', from: 'camp' }); }
        if (t > this.span + 0.9) this.to('run');
        break;

      case 'run': {
        const { gate } = camp.world, known = camp.ago < 25, tx = known ? camp.x : gate.x - Math.sin(gate.yaw) * 4, tz = known ? camp.z : gate.z + Math.cos(gate.yaw) * 4;
        if (seen && loose && d < 1.25) { this.grip = 0; this.to('hold'); break; }
        if (seen && this.loaded && this.cool <= 0 && d > 2.5 && d < GUARD.range) { this.blind = 0; this.to('aim'); break; }
        if (!this.loaded && !(seen && loose && d < 11)) { this.to('load'); break; }
        const away = Math.hypot(tx - layout.fire.x, tz - layout.fire.z) > GUARD.leash && foot.dist(layout.fire.x, layout.fire.z) > GUARD.leash - 6;
        if (away || foot.dist(tx, tz) < (seen ? 0.9 : 2.2)) { foot.stand(dt); foot.face(dt, away ? foot.yawTo(tx, tz) : foot.yaw + Math.sin(t * 0.7) * 1.4, 2.4); fig.play('search'); }
        else { foot.go(dt, tx, tz, GUARD.run); fig.play(foot.speed > 1.8 ? 'gait' : 'search'); }
        break;
      }

      case 'aim':
        // The whole man stops, turns and is still: whoever sees that has a second to drop or to swerve.
        fig.play('aimGun', 0.3); foot.stand(dt); foot.face(dt, foot.yawTo(p.pos.x, p.pos.z), 3.2);
        this.blind = seen ? 0 : this.blind + dt;
        if (this.blind > 0.5 || !up) { this.cool = 0.6; this.to('run'); } else if (t >= GUARD.tell) { this.shoot(p, d); this.to('load'); }
        break;

      case 'load':
        fig.play('reload', 0.6); foot.stand(dt); this.charge += dt;
        if (this.charge >= GUARD.reload) { this.charge = 0; this.loaded = true; this.to('run'); } else if (t > 0.8 && seen && loose && d < 7) this.to('run');
        break;

      case 'hold':
        fig.play('grab', 0.2); foot.face(dt, foot.yawTo(p.pos.x, p.pos.z), 7);
        foot.step(dt, foot.yawTo(p.pos.x, p.pos.z), clamp((d - 0.72) * 4, 0, 2.6));
        // Torn loose, or carried off by the horse: he loses his footing before he can try again.
        if (!up || d > 1.75 || p.speed > 3.4 || this.grip >= 1 || (this.grip > 0.08 && this.grip < 0.58 && p.action === null)) { this.grip = 0; if (up) this.to('reel'); else this.to('run'); break; }
        this.grip += dt / GUARD.seize; camp.victim.seize(clamp(this.grip));
        break;

      case 'reel': fig.play('stumble', 0.15); foot.step(dt, foot.yaw, 0.5 * smooth(1, 0, t)); if (t > 1.3) this.to('run'); break;
      default: this.to('run');
    }
  }

  private shoot(p: PlayerState, d: number): void {
    const { foot, camp } = this, { pos, yaw } = foot;
    this.loaded = false; this.charge = 0; this.shots++;
    camp.guns.shoot(pos.x - Math.sin(yaw) * 1.1, pos.y + 1.45, pos.z + Math.cos(yaw) * 1.1, yaw);
    if (this.open <= 0.15) return;
    // A musket at night: near and upright is bad, far, low or fast is not. The first ball is always hurried.
    const chance = lerp(0.8, 0.08, smooth(4, GUARD.range, d)) * clamp(p.exposure, 0.3, 1.15) * (1 - 0.6 * smooth(1.5, 8, p.speed)) * (p.mount === null ? 1 : 0.8) * (this.shots === 1 ? 0.6 : 1);
    if (this.r() < chance) camp.victim.hurt('shot by the guard');
  }

  /** Struck down. He lies where he fell. */
  fall(): void { this.say('down'); this.awareness = 0; this.arm(false); this.to('down'); this.foot.speed = 0; }

  reset(night: NightPlan): void {
    const { foot, fig } = this, { fireside, rounds } = this.camp.ctx.layout.sentries;
    this.r = rng(night.seed * 577 + this.slot * 91 + 3);
    this.mood = 'calm'; this.awareness = 0; this.open = this.peek = this.still = this.calls = this.shots = this.charge = this.cool = this.grip = 0; this.loaded = true; this.check = this.slot * 0.17; this.item = 0;
    this.pause = 10 + this.r() * 16;
    if (this.walker) {
      const n = rounds.length;
      this.stop = night.roundsFrom % n;
      const s = rounds[this.stop], to = rounds[(this.stop + 1) % n];
      foot.place(s.x, s.z, s.yaw ?? Math.atan2(-(to.x - s.x), to.z - s.z));
      this.to(s.wait > 0 ? 'stop' : 'round', s.wait); this.arm(true); fig.settle(s.wait > 0 ? 'guard' : 'patrol');
    } else { foot.place(fireside.x, fireside.z, fireside.yaw); this.to('sit', 30 + this.r() * 45); this.arm(false); fig.settle('sitFire'); }
  }
}
