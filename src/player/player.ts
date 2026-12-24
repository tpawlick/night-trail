/**
 * The scout in the player's hands: afoot, at work, on horseback and in trouble. Decides what he does and says so in
 * `state`; `legs.ts` moves him, `deeds.ts` knows what is in reach, `arrows.ts` flies the arrows, `body.ts` shows him.
 */
import { Vector3 } from 'three/webgpu';
import type { Hands, BuildContext, CreatePlayer, Frame, Horse, Order, PlayerDeps, PlayerState, PlayerSystem, RideCommand, Seat, Sentry, Watch } from '../core/contracts';
import type { GameEvents } from '../core/eventBus';
import { footNoise } from '../core/senses';
import { angleDelta, clamp, damp, lerp, rng, smooth } from '../engine/noise';
import type { PropName } from '../kit/human/Human';
import { QUIVER, Quiver } from './arrows';
import { ScoutBody } from './body';
import { Deeds, FOREFEET, type Deed } from './deeds';
import { Legs, PACE } from './legs';

const FWD = ['KeyW', 'ArrowUp'], BACK = ['KeyS', 'ArrowDown'], LEFT = ['KeyA', 'ArrowLeft'], RIGHT = ['KeyD', 'ArrowRight'];
/** Seconds a man can jog before he has to walk, and seconds until a winded one is fresh again: still, walking. */
const WIND = { jog: 14, still: 7, walk: 11 };
/** Seconds: to draw the bow, to nock the next arrow, until the arm begins to shake. */
const BOW = { draw: 0.9, nock: 0.55, steady: 2.2 };
/** Seconds the blow takes and when in it the club lands; there is no taking it back. */
const CLUB = { time: 1.1, lands: 0.6 };
/** Seconds between two calls, and how long the hands stay at the mouth. */
const CALL = { rest: 1.2, hands: 1.1 };
/** What one pull at a guard's grip is worth; 1 is free, as long as he does not have you properly yet. */
const TWIST = { tap: 0.22, run: 0.7, lost: 0.6 };
/** How far A and D turn a horse away from where the eyes look, radians. */
const REIN = 0.95;
/** Places to come down beside a horse: metres to its side and ahead. */
const DOWN = [[1, 0.1], [-1, 0.1], [1, -0.9], [-1, -0.9], [1, 1], [-1, 1], [0, -1.8]] as const;

const STEP: GameEvents['step'] = { who: 'player', surface: 'dirt', weight: 0, x: 0, z: 0 };
const WORK: GameEvents['work'] = { what: 'hobble', k: 0, x: 0, z: 0 };
const O = new Vector3(), D = new Vector3();

class Scout implements PlayerSystem {
  readonly state: PlayerState;
  private legs: Legs; private quiver: Quiver; private deeds: Deeds;
  /** In play and on the right side of the ground. */
  private live = false;
  /** He means to stay low; jogging lifts him out of it for as long as it lasts. */
  private low = true;
  private winded = false; private jogging = false; private back = false; private turning = false;
  private half = 0; private thump = 0; private stroke = 0; private pole = 0;
  /** Height of the body's root above the ground while climbing up or coming down. */
  private lift = 0;
  private led: Horse | null = null;

  private horse: Horse | null = null;
  private seat: Seat = { pos: new Vector3(), yaw: 0, pitch: 0, roll: 0, phase: 0, speed: 0 };
  private cmd: RideCommand = { pace: 0, yaw: 0 };
  /** On the way home C holds the horse in. */
  private reined = false;
  private urge = 0; private coast = 0; private lean = 0; private aboard = 0;
  /** A body on its way between two places: what is left of the way shrinks from `x, y, z` to nothing as `u` runs to 1. */
  private swing = { u: 1, time: 0.3, x: 0, y: 0, z: 0, arc: 0 };
  private spot = new Vector3();

  private button = false; private ease = false; private nock = 0; private strain = 0;
  private club = -1; private struck = false; private victim: Sentry | null = null;
  private cool = 0; private calling = 0; private tap = 0;
  /** The last call made, and one asked for while he was still out of breath: it follows as soon as he can. */
  private said: Order | null = null; private wish: Order | null = null;
  /** A guard's hold: how sure it is, frames since he last tightened it, how far the player has twisted out. */
  private grip = 0; private gripped = 0; private struggle = 0; private slip = 0;
  private sore = 0; private reel = 0;
  private toldFear = false;
  private r = rng(311); private glance = 0; private glanceTo = 0;

  constructor(private ctx: BuildContext, private d: PlayerDeps, private body: ScoutBody) {
    const { start, corral } = ctx.layout;
    this.state = {
      pos: new Vector3(start.x, 0, start.z), vel: new Vector3(), speed: 0, yaw: start.yaw, stance: 'crouch', gentle: false, surface: 'dirt', noise: 0, still: 0, exposure: 0,
      mount: null, breath: 1, bow: 'slung', draw: 0, arrows: QUIVER, wounds: 0, down: null, action: null, view: 1,
    };
    this.legs = new Legs(ctx.ground, ctx);
    this.quiver = new Quiver(ctx.root, ctx.ground, d.watch, ctx.bus);
    this.deeds = new Deeds(d.herd, d.world, this.quiver, corral.gate.width, d.chores);
    this.keys();
  }

  // ------------------------------------------------------------------ keys and mouse

  private keys(): void {
    const { input } = this.d;
    const key = (code: string, fn: () => void): void => input.onKey(code, () => { if (this.live && input.enabled) fn(); });
    key('KeyC', () => { if (!this.horse) this.low = !this.low; else if (this.reined) this.state.gentle = !this.state.gentle; });
    key('KeyE', () => { this.tap = 0.35; if (this.gripped > 0) this.struggle += TWIST.tap; });
    key('KeyQ', () => this.takeBow());
    key('KeyF', () => this.blow());
    for (const pad of ['Digit', 'Numpad']) { key(`${pad}1`, () => this.call('hold')); key(`${pad}2`, () => this.call('advance')); key(`${pad}3`, () => this.call('regroup')); }
    addEventListener('mousedown', (e) => { if (e.button === 0 && input.enabled && this.live) this.button = true; });
    // Letting go while a menu is open lets the string down instead of loosing an arrow nobody aimed.
    addEventListener('mouseup', (e) => { if (e.button === 0) { this.button = false; if (!input.enabled) this.ease = true; } });
    addEventListener('blur', () => { this.button = false; this.ease = true; });
  }

  // ------------------------------------------------------------------ every frame

  update(f: Frame): void {
    const { dt } = f, p = this.state;
    if (dt <= 0) return;
    this.live = f.playing && p.down === null;
    this.tap -= dt; this.cool -= dt; this.calling -= dt; this.slip -= dt; this.sore -= dt; this.reel -= dt; this.nock -= dt;
    if (this.wish && this.cool <= 0) { const o = this.wish; this.wish = null; this.call(o); }
    this.thump = damp(this.thump, 0, 6, dt);
    if (this.gripped > 0) this.gripped--; else { this.grip = 0; this.struggle = 0; }
    p.action = null;
    if (this.horse) this.ride(f, this.horse); else this.afoot(f);
    this.archery(f);
    this.quiver.update(dt);
    p.still = p.speed < 0.12 ? p.still + dt : 0;
    this.show(f);
  }

  private eased(): number { return 1 - smooth(0, 1, this.swing.u); }

  private afoot(f: Frame): void {
    const { dt } = f, p = this.state, { input, look } = this.d, w = this.swing;
    if (w.u < 1) {
      // Coming down off a horse: the ground is where he will stand, the rest of the way is on the move.
      w.u = Math.min(1, w.u + dt / w.time);
      const e = this.eased();
      p.pos.set(this.spot.x + w.x * e, this.spot.y, this.spot.z + w.z * e);
      this.lift = Math.max(0, w.y * e + w.arc * 4 * w.u * (1 - w.u));
      p.stance = 'stand'; p.speed = 0; p.vel.set(0, 0, 0); this.jogging = this.back = false;
      if (w.u >= 1) { this.lift = 0; this.legs.put(p, this.spot.x, this.spot.z); this.body.settle(); this.thump = 7; this.footfall(0.85, 0); this.footfall(0.7, 1); }
      p.noise = this.live ? this.thump : 0;
      return;
    }
    if (this.d.chores.hands && this.live && this.gripped <= 0) { this.crafting(dt, this.d.chores.hands); return; }
    const held = this.live && input.held('KeyE'), fwd = this.live ? input.axis(BACK, FWD) : 0, side = this.live ? input.axis(LEFT, RIGHT) : 0;
    if (this.gripped > 0) this.held(dt, fwd !== 0 || side !== 0);
    const free = this.live && this.gripped <= 0 && this.club < 0;
    let done: Deed | null = null;
    if (free && this.reel <= 0 && p.bow !== 'drawing') done = this.deeds.onFoot(p, look.yaw, held, fwd !== 0 || side !== 0, dt);
    else this.deeds.drop();
    this.frightened(held);

    if (this.club >= 0) this.clubbing(dt);
    else if (this.deeds.on || done) this.work(dt);
    else {
      this.lift = damp(this.lift, 0, 10, dt); if (this.lift < 0.01) this.lift = 0;
      this.walk(f, free ? fwd : 0, free ? side : 0);
    }
    if (done) this.finish(done);
    else if (this.deeds.kind && this.gripped <= 0) { this.deeds.shown.k = this.deeds.on ? clamp(this.deeds.k) : 0; p.action = this.deeds.shown; }

    const g = Math.max(0, this.legs.grade);
    if (this.jogging && p.speed > 3) p.breath = Math.max(0, p.breath - (dt / WIND.jog) * (1 + g * 2.2) * (p.wounds ? 1.5 : 1));
    else p.breath = Math.min(p.wounds ? 0.7 : 1, p.breath + dt / (p.still > 0.4 ? WIND.still : WIND.walk));
    if (p.breath <= 0.01) this.winded = true; else if (p.breath > 0.24) this.winded = false;
    if (!this.horse) p.noise = this.live ? Math.max(footNoise(p.stance, p.speed, p.surface), this.thump > 0.6 ? this.thump : 0) : 0;
    if (this.led && (this.led.mode !== 'following' || Math.hypot(this.led.pos.x - p.pos.x, this.led.pos.z - p.pos.z) > 4.5)) this.led = null;
  }

  /** Where the keys want him to go, how fast the ground and his state allow it, and which way he faces meanwhile. */
  private walk(f: Frame, fwd: number, side: number): void {
    const { dt } = f, p = this.state, { input, look } = this.d, any = fwd !== 0 || side !== 0;
    // With an arrow on the string, or through his own eyes, the body stays with the view and the legs go where they must.
    const eyes = p.view < 0.5 || p.bow !== 'slung', back = any && eyes && fwd < 0;
    this.jogging = any && !back && !this.winded && p.bow !== 'drawing' && this.reel <= 0 && input.held('ShiftLeft', 'ShiftRight');
    p.stance = this.low && !this.jogging ? 'crouch' : 'stand';
    let v = 0, wx = 0, wz = 0, face = p.yaw;
    if (any) {
      const rel = Math.atan2(side, fwd), wish = look.yaw + rel, g = back ? -this.legs.grade : this.legs.grade;
      v = this.jogging ? lerp(3.5, PACE.jog, smooth(0, 0.3, p.breath)) : p.stance === 'crouch' ? PACE.crouch : PACE.walk;
      // Uphill costs, and nobody hurries down a steep bank in the dark, least of all over loose stones.
      v *= g > 0 ? 1 / (1 + g * 1.5) : 1 - 0.45 * smooth(0.3, 0.85, -g);
      if (p.surface === 'scree') v *= lerp(0.88, 0.68, smooth(0.15, 0.6, Math.abs(g))); else if (p.surface === 'brush') v *= 0.88; else if (p.surface === 'water') v *= 0.82;
      if (back) v *= 0.7;
      // The pose plants both feet for the shot, so he may only creep.
      if (p.bow === 'drawing') v = Math.min(v, 0.7);
      // A bad leg: slower, and every other step is short.
      if (p.wounds) v *= 0.72 * (1 - 0.2 * Math.max(0, Math.sin(this.body.phase * Math.PI * 2)));
      if (this.reel > 0) v *= 0.35;
      wx = -Math.sin(wish) * v; wz = Math.cos(wish) * v;
      face = eyes ? look.yaw + clamp(back ? Math.atan2(-side, -fwd) : rel, -0.8, 0.8) : wish;
      this.turning = false;
    } else if (eyes && this.live) {
      const off = Math.abs(angleDelta(p.yaw, look.yaw));
      if (off > 0.9 || p.bow !== 'slung') this.turning = true; else if (off < 0.08) this.turning = false;
      if (this.turning) face = look.yaw;
    }
    this.back = back;
    p.yaw = angleDelta(0, p.yaw + angleDelta(p.yaw, face) * (1 - Math.exp(-(p.stance === 'crouch' ? 9 : 12) * dt)));
    this.legs.move(p, wx, wz, dt, this.d.herd);
    if (this.legs.sliding > 0.3) this.thump = Math.max(this.thump, 9 * this.legs.sliding);
  }

  // ------------------------------------------------------------------ work of the hands

  /** Both hands and every key belong to it; a step back lets go. */
  private crafting(dt: number, h: Hands): void {
    const p = this.state, { input, chores } = this.d, k = 1 - Math.exp(-7 * dt);
    p.speed = 0; p.vel.set(0, 0, 0); this.legs.stop(); this.jogging = this.back = false; p.stance = 'crouch'; p.noise = 1.5;
    if (p.bow !== 'slung') this.sling();
    this.deeds.drop(false); this.lift = damp(this.lift, 0, 10, dt);
    p.pos.x += (h.x - p.pos.x) * k; p.pos.z += (h.z - p.pos.z) * k; p.pos.y = this.ctx.ground.height(p.pos.x, p.pos.z);
    p.yaw = angleDelta(0, p.yaw + angleDelta(p.yaw, h.yaw) * k);
    if (input.held('KeyS', 'ArrowDown', 'KeyC')) { chores.leave(); return; }
    chores.work(dt, input.held('KeyA', 'ArrowLeft'), input.held('KeyD', 'ArrowRight'), input.held('KeyW', 'ArrowUp'), input.held('KeyE', 'Space'));
    CRAFT.label = h.label; CRAFT.k = h.bar; p.action = CRAFT;
  }

  private work(dt: number): void {
    const p = this.state, { deeds } = this, h = deeds.horse, { pos } = p, { ground } = this.ctx;
    p.speed = 0; p.vel.set(0, 0, 0); this.legs.stop(); this.jogging = this.back = false;
    if (p.bow !== 'slung') this.sling();
    this.stroke -= dt;
    let face = p.yaw;
    if (deeds.kind === 'mount' && h) { this.climb(h, dt); return; }
    this.lift = damp(this.lift, 0, 10, dt);
    if (deeds.kind === 'cut' && h) {
      // Down on one knee, the hobble half an arm ahead of him.
      const hx = h.pos.x - Math.sin(h.yaw) * FOREFEET, hz = h.pos.z + Math.cos(h.yaw) * FOREFEET, dx = pos.x - hx, dz = pos.z - hz, l = Math.max(0.05, Math.hypot(dx, dz));
      pos.x = damp(pos.x, hx + (dx / l) * 0.52, 8, dt); pos.z = damp(pos.z, hz + (dz / l) * 0.52, 8, dt);
      ground.resolve(pos, pos.y, 0.28);
      face = Math.atan2(dx, -dz); p.stance = 'crouch';
      if (this.stroke <= 0) { this.stroke = 0.24; this.tell('hobble', deeds.k, hx, hz); }
    } else if (deeds.kind === 'gate') {
      const { gate } = this.d.world, facing = Math.cos(gate.yaw) * (gate.z - pos.z) - Math.sin(gate.yaw) * (gate.x - pos.x);
      face = facing > 0 ? gate.yaw : gate.yaw + Math.PI; p.stance = 'stand';
      if (this.stroke <= 0) { this.stroke = 0.42; this.tell('gate', gate.open, pos.x, pos.z); }
      const n = Math.min(3, Math.floor(gate.open * 3 + 1e-4));
      if (n > this.pole) this.ctx.bus.emit('noise', { x: gate.x, z: gate.z, range: 6, kind: 'rail', from: 'raiders' });
      this.pole = n;
    } else if (deeds.kind === 'rope' && h) {
      face = Math.atan2(pos.x - h.pos.x, h.pos.z - pos.z); p.stance = this.low ? 'crouch' : 'stand';
      if (this.stroke <= 0) { this.stroke = 0.3; this.tell('rope', deeds.k, h.pos.x, h.pos.z); }
    } else if (deeds.task) {
      const { x, z, pose } = deeds.task;
      face = Math.atan2(pos.x - x, z - pos.z); p.stance = pose === 'rails' || pose === 'lead' ? 'stand' : 'crouch';
      if (this.stroke <= 0) { this.stroke = 0.38; this.tell(pose === 'rails' ? 'rope' : 'hobble', deeds.k, x, z); }
    } else if (deeds.arrow) { face = Math.atan2(pos.x - deeds.arrow.x, deeds.arrow.z - pos.z); p.stance = 'crouch'; }
    p.yaw = angleDelta(0, p.yaw + angleDelta(p.yaw, face) * (1 - Math.exp(-9 * dt)));
    pos.y = ground.height(pos.x, pos.z);
  }

  private tell(what: 'hobble' | 'gate' | 'rope', k: number, x: number, z: number): void { WORK.what = what; WORK.k = clamp(k); WORK.x = x; WORK.z = z; this.ctx.bus.emit('work', WORK); }

  /** Hands on the withers, a spring, a leg across. The root of the body goes from the ground to the seat, as the pose expects. */
  private climb(h: Horse, dt: number): void {
    const p = this.state, { pos } = p, s = this.d.herd.seat(h, this.seat), e = smooth(0.35, 0.95, this.deeds.k), c = Math.cos(h.yaw), n = Math.sin(h.yaw);
    const q = -(pos.x - h.pos.x) * c - (pos.z - h.pos.z) * n >= 0 ? 1 : -1;
    // Beside the shoulder at first, over the back at the end.
    pos.x = damp(pos.x, lerp(h.pos.x - c * q * 0.6 - n * 0.12, s.pos.x, e), 13, dt); pos.z = damp(pos.z, lerp(h.pos.z - n * q * 0.6 + c * 0.12, s.pos.z, e), 13, dt);
    pos.y = this.ctx.ground.height(pos.x, pos.z); this.lift = Math.max(0, s.pos.y - pos.y) * e;
    p.stance = 'stand'; p.yaw = angleDelta(0, p.yaw + angleDelta(p.yaw, h.yaw - q * (Math.PI / 2) * (1 - e)) * (1 - Math.exp(-14 * dt)));
  }

  private finish(done: Deed): void {
    const { deeds, state: p } = this, { herd, world } = this.d, { bus } = this.ctx, h = deeds.horse, a = deeds.arrow, job = deeds.task;
    deeds.drop(false); this.tap = 0;
    if (done === 'cut' && h) { herd.cut(h); bus.emit('hobble:cut', { horse: h.id, by: 'player' }); }
    else if (done === 'gate') { world.gate.open = 1; bus.emit('gate:open', { by: 'player' }); }
    else if (done === 'mount' && h) this.swingUp(h);
    else if (done === 'rope' && h) {
      // A quiet word and a hand on the neck: from here on it goes where he goes.
      h.mode = 'following'; h.trust = Math.max(h.trust, 0.55); this.led = h;
    } else if (done === 'pick' && a) { this.quiver.take(a); p.arrows++; bus.emit('arrow:pick', { left: p.arrows }); }
    else if (done === 'task' && job) job.done();
    else if (done === 'leap' && h) this.leap(h);
    else if (done === 'off') this.getOff(false);
  }

  /** Why nothing happens, told once a night. */
  private frightened(held: boolean): void {
    if (!this.deeds.shied) return;
    this.deeds.shied = false;
    if (this.toldFear || !held) return;
    this.toldFear = true;
    this.ctx.bus.emit('hint', { text: 'It is too frightened to be touched. Get low, keep still beside it and let it settle.', key: 'fear' });
  }

  // ------------------------------------------------------------------ on horseback

  private swingUp(h: Horse): void {
    const p = this.state, x = p.pos.x, y = p.pos.y + this.lift, z = p.pos.z;
    this.d.herd.mount(h, 'player');
    this.settleOn(h, x, y, z, 0.16, 0);
    this.ctx.bus.emit('mount', { horse: h.id, by: 'player', swap: false });
  }

  /** In the saddle already, so to speak. */
  board(h: Horse): void { this.swingUp(h); this.swing.u = 1; this.aboard = 1; this.low = false; this.reined = true; }

  /** From one running horse to another. The one left behind runs on with the rest. */
  private leap(h: Horse): void {
    const from = this.horse!, { x, y, z } = this.seat.pos, d = Math.hypot(h.pos.x - from.pos.x, h.pos.z - from.pos.z), v = from.speed;
    this.d.herd.mount(h, 'player');
    // The fresh horse has been running alongside: nothing of the pace is lost in the leap.
    h.speed = Math.max(h.speed, v * 0.94);
    this.settleOn(h, x, y, z, 0.34 + 0.06 * d, 0.42);
    if (this.gripped > 0) this.letGo(1.2);
    this.ctx.bus.emit('mount', { horse: h.id, by: 'player', swap: true });
  }

  /** Belongs to this horse now; the body arrives from `x, y, z` a moment later. */
  private settleOn(h: Horse, x: number, y: number, z: number, time: number, arc: number): void {
    const p = this.state, s = this.d.herd.seat(h, this.seat), w = this.swing;
    this.horse = h; p.mount = h.id; p.stance = 'mounted'; this.led = null; this.lift = 0; this.aboard = 0; this.jogging = this.back = false;
    this.sling(); this.legs.stop();
    w.x = x - s.pos.x; w.y = y - s.pos.y; w.z = z - s.pos.z; w.u = 0; w.time = time; w.arc = arc;
    this.cmd.yaw = h.yaw;
    if (!arc) this.cmd.pace = 0;
  }

  private ride(f: Frame, h: Horse): void {
    const { dt } = f, p = this.state, { input, look, herd } = this.d, { cmd } = this, { live } = this;
    this.aboard += dt;
    // Thrown, or the horse went down the canyon without asking.
    if (h.rider !== 'player' && this.aboard > 0.25) { this.getOff(true); return; }
    const fwd = live ? input.axis(BACK, FWD) : 0, side = live ? input.axis(LEFT, RIGHT) : 0, hard = live && input.held('ShiftLeft', 'ShiftRight');
    if (fwd > 0) {
      // Asked for a walk first; a moment later it understands that more is meant.
      this.urge += dt; this.coast = 0;
      if (hard) this.state.gentle = false;
      cmd.pace = hard ? 3 : this.state.gentle ? 1 : this.urge > 0.8 || h.speed > 2.4 ? 2 : 1;
    } else {
      this.urge = 0; this.coast += dt;
      // Left alone it drops to a walk and then stands. Pulled, it stops as soon as its weight lets it.
      cmd.pace = fwd < 0 || !live ? 0 : this.coast < 0.5 && cmd.pace > 1 ? 2 : side || (this.coast < 1.7 && cmd.pace > 0) ? 1 : 0;
    }
    if (fwd > 0 || side) cmd.yaw = angleDelta(0, look.yaw + side * REIN); else if (cmd.pace === 0) cmd.yaw = h.yaw;
    herd.ride(h, cmd);
    const w = this.swing;
    if (w.u < 1) w.u = Math.min(1, w.u + dt / w.time);

    p.stance = 'mounted'; p.speed = h.speed; p.noise = live ? h.noise : 0; p.vel.set(-Math.sin(h.yaw) * h.speed, 0, Math.cos(h.yaw) * h.speed);
    p.breath = Math.min(p.wounds ? 0.7 : 1, p.breath + dt / 9);
    this.lean = damp(this.lean, smooth(5.5, 10.5, h.speed), 4, dt);
    this.sit();
    p.surface = this.ctx.ground.surface(p.pos.x, p.pos.z);

    if (this.gripped > 0) this.held(dt, hard && fwd > 0);
    if (!live || w.u < 1) { this.deeds.drop(); return; }
    const done = this.deeds.onHorse(h, input.held('KeyE'), this.tap > 0, h.speed < 2.2 && fwd <= 0 && this.gripped <= 0, dt);
    if (done) this.finish(done);
    else if (this.deeds.kind) { this.deeds.shown.k = clamp(this.deeds.k); p.action = this.deeds.shown; }
  }

  /** Puts the rider on the living back. Called again when the camera asks for the eyes, because the horse has moved since. */
  private sit(): void {
    const h = this.horse!, p = this.state, w = this.swing, s = this.d.herd.seat(h, this.seat), e = this.eased(), x = s.pos.x + w.x * e, z = s.pos.z + w.z * e;
    p.pos.set(x, h.pos.y, z); p.yaw = s.yaw;
    // His back gives, so he stays nearer to upright than the horse does.
    this.body.at(x, s.pos.y + w.y * e + w.arc * 4 * w.u * (1 - w.u), z, s.yaw, s.pitch * 0.7, s.roll * 0.8);
  }

  private getOff(thrown: boolean): void {
    const h = this.horse, p = this.state, w = this.swing, { x, y, z } = this.seat.pos;
    if (!h) return;
    this.d.herd.dismount('player');
    this.horse = null; p.mount = null; this.deeds.drop(false); this.lean = 0;
    const lean = this.live ? this.d.input.axis(LEFT, RIGHT) : 0;
    this.beside(h, lean < 0 ? -1 : 1);
    p.yaw = h.yaw; this.low = false; p.stance = 'stand';
    this.legs.put(p, this.spot.x, this.spot.z);
    w.x = x - this.spot.x; w.y = y - this.spot.y; w.z = z - this.spot.z; w.u = 0; w.time = thrown ? 0.5 : 0.38; w.arc = thrown ? 0.22 : 0.08;
    p.pos.x = x; p.pos.z = z; this.lift = w.y;
    if (thrown && this.live) this.reel = 1.3;
    this.ctx.bus.emit('dismount', { horse: h.id, by: 'player' });
  }

  /** Finds a place to stand next to a horse, never inside rock. `side` 1 is its right. */
  private beside(h: Horse, side: 1 | -1): void {
    const { ground } = this.ctx, c = Math.cos(h.yaw), n = Math.sin(h.yaw);
    for (const [across, ahead] of DOWN) {
      const q = across * side * 0.95, x = h.pos.x - c * q - n * ahead, z = h.pos.z - n * q + c * ahead, y = ground.height(x, z);
      if (Math.abs(y - h.pos.y) > 0.7 || ground.blocked(x, y + 0.6, z, 0.34)) continue;
      this.spot.set(x, y, z);
      return;
    }
    this.spot.set(h.pos.x, ground.height(h.pos.x, h.pos.z), h.pos.z);
  }

  // ------------------------------------------------------------------ calls

  private call(order: Order): void {
    if (this.gripped > 0 || this.club >= 0) return;
    if (this.cool > 0) { if (order !== this.said) this.wish = order; return; }
    const { x, z } = this.state.pos, { bus } = this.ctx;
    this.said = order; this.wish = null; this.cool = CALL.rest; this.calling = CALL.hands;
    bus.emit('whistle', { order, x, z });
    // A poorwill is a poorwill. A quail at night makes a man close by wonder, and a coyote lifts every dog's head.
    let range = order === 'regroup' ? 14 : 0;
    if (order === 'advance') { const s = this.guard(25); if (s) range = Math.min(25, Math.hypot(s.pos.x - x, s.pos.z - z) + 4); }
    if (range > 0) bus.emit('noise', { x, z, range, kind: 'whistle', from: 'raiders' });
    this.d.crew.order(order);
    if (order === 'regroup') this.d.herd.gather(x, z);
  }

  /** The nearest guard on his feet within `reach`. */
  private guard(reach: number): Sentry | null {
    const { pos } = this.state;
    let best: Sentry | null = null, d0 = reach;
    for (const s of this.d.watch.sentries) {
      if (!s.active || s.mood === 'down') continue;
      const d = Math.hypot(s.pos.x - pos.x, s.pos.z - pos.z);
      if (d < d0) { d0 = d; best = s; }
    }
    return best;
  }

  // ------------------------------------------------------------------ bow

  private takeBow(): void {
    const p = this.state;
    if (p.bow !== 'slung') { this.sling(); return; }
    if (this.horse || this.gripped > 0 || this.club >= 0 || this.deeds.on || this.swing.u < 1) return;
    p.bow = 'ready'; this.nock = 0.35;
  }
  private sling(): void { const p = this.state; p.bow = 'slung'; p.draw = 0; this.strain = 0; }

  private archery(f: Frame): void {
    const p = this.state, { dt } = f, letDown = this.ease;
    this.ease = false;
    if (p.bow === 'slung') return;
    if (!this.live || this.horse) { this.sling(); return; }
    const can = this.gripped <= 0 && this.club < 0 && this.reel <= 0 && !this.jogging && !this.deeds.on;
    if (p.bow === 'ready') {
      if (this.button && can && p.arrows > 0 && this.nock <= 0) { p.bow = 'drawing'; p.draw = 0; this.strain = 0; }
      return;
    }
    if (!can || letDown) { p.bow = 'ready'; p.draw = 0; return; }
    if (this.button) { p.draw = Math.min(1, p.draw + dt / BOW.draw); if (p.draw >= 1) this.strain += dt; return; }
    // Hardly drawn is only a change of mind.
    if (p.draw > 0.22) this.shoot(f);
    p.bow = 'ready'; p.draw = 0; this.strain = 0;
  }

  /** At whatever the middle of the view rests on, sighted in for the first eighteen metres; beyond that he has to hold over. */
  private shoot(f: Frame): void {
    const p = this.state, { ground } = this.ctx, { look } = this.d;
    this.eye(O);
    f.camera.getWorldDirection(D);
    let far = 60;
    for (let d = f.eye.distanceTo(O) + 0.8; d < 60; d += 0.8) {
      const x = f.eye.x + D.x * d, y = f.eye.y + D.y * d, z = f.eye.z + D.z * d;
      if (y < ground.height(x, z) || ground.blocked(x, y, z, 0)) { far = d; break; }
    }
    const tx = f.eye.x + D.x * far, ty = f.eye.y + D.y * far, tz = f.eye.z + D.z * far;
    // From the bow, an arm's length ahead of the cheek, unless a wall is that close.
    const ax = O.x - Math.sin(look.yaw) * 0.6, az = O.z + Math.cos(look.yaw) * 0.6, ay = O.y - 0.08;
    if (!ground.blocked(ax, ay, az, 0)) O.set(ax, ay, az);
    D.set(tx - O.x, ty - O.y, tz - O.z);
    const dist = Math.max(0.5, D.length()), v = this.quiver.speed(p.draw), shake = 0.022 * this.shaking();
    D.multiplyScalar(1 / dist);
    D.y += (4.905 * Math.min(dist, 18)) / (v * v) + Math.sin(f.t * 23) * shake;
    D.x += Math.sin(f.t * 31 + 1) * shake; D.z += Math.sin(f.t * 27 + 2) * shake;
    D.normalize();
    if (this.quiver.loose(O.x, O.y, O.z, D.x, D.y, D.z, p.draw)) { p.arrows = Math.max(0, p.arrows - 1); this.nock = BOW.nock; }
  }
  /** 0 steady .. 1 an arm that has held a full draw too long. */
  private shaking(): number { return smooth(BOW.steady, BOW.steady + 3.5, this.strain); }

  // ------------------------------------------------------------------ blood

  /** Knife and club. No prompt ever suggests it. */
  private blow(): void {
    const p = this.state, { watch, look } = this.d, { x, z } = p.pos;
    if (this.gripped > 0) {
      const s = this.guard(3.4);
      this.letGo(1.6);
      if (s) this.strike(s);
      // Already swinging: he was that close.
      if (!this.horse) { this.club = CLUB.lands; this.struck = true; this.victim = null; this.sling(); }
      return;
    }
    if (this.horse || this.club >= 0 || this.deeds.on || this.swing.u < 1 || this.reel > 0) return;
    const s = watch.within(x, z, look.yaw, 1.5) ?? watch.within(x, z, p.yaw, 1.5), { dog } = watch;
    if (!s && (dog.mood === 'cowed' || Math.hypot(dog.pos.x - x, dog.pos.z - z) > 1.9)) return;
    this.victim = s; this.club = 0; this.struck = false; this.low = false; this.sling();
  }

  private strike(s: Sentry): void { (this.d.watch as Watch & { strike(s: Sentry, how?: 'club' | 'arrow'): void }).strike(s, 'club'); }

  private clubbing(dt: number): void {
    const p = this.state, s = this.victim, at = s ? s.pos : this.d.watch.dog.pos, dx = at.x - p.pos.x, dz = at.z - p.pos.z, d = Math.max(0.05, Math.hypot(dx, dz));
    this.club += dt; p.stance = 'stand'; this.jogging = this.back = false;
    // He closes the last step himself; until the club lands there is nothing else he can do.
    const v = this.struck ? 0 : clamp((d - 0.85) * 5, 0, 2.8);
    if (!this.struck) p.yaw = angleDelta(0, p.yaw + angleDelta(p.yaw, Math.atan2(-dx, dz)) * (1 - Math.exp(-12 * dt)));
    this.legs.move(p, (dx / d) * v, (dz / d) * v, dt, this.d.herd);
    if (!this.struck && this.club >= CLUB.lands) {
      this.struck = true;
      if (s) { if (d < 2.1 && s.mood !== 'down' && s.active) this.strike(s); }
      // Swung at a dog it only hits the ground, close enough.
      else this.ctx.bus.emit('noise', { x: p.pos.x + (dx / d) * 0.9, z: p.pos.z + (dz / d) * 0.9, range: 8, kind: 'body', from: 'raiders' });
    }
    if (this.club >= CLUB.time) { this.club = -1; this.victim = null; }
  }

  // ------------------------------------------------------------------ trouble

  /** In somebody's grip: twist, pull, run. Past a certain point only blood or the others help. */
  private held(dt: number, pulling: boolean): void {
    const p = this.state;
    this.struggle = Math.max(0, this.struggle + dt * (pulling ? TWIST.run : -0.35));
    if (this.grip >= TWIST.lost) return;
    if (this.struggle >= 1) { this.breakFree(); return; }
    TWISTING.k = clamp(this.struggle); p.action = TWISTING;
  }

  private breakFree(): void {
    const { pos } = this.state, s = this.guard(4);
    this.letGo(1.2);
    if (this.horse) return;
    this.low = false;
    const dx = s ? pos.x - s.pos.x : 0, dz = s ? pos.z - s.pos.z : 1, d = Math.max(0.05, Math.hypot(dx, dz));
    this.legs.vx = (dx / d) * 5.4; this.legs.vz = (dz / d) * 5.4;
  }
  /** Out of the hands that held him, and for `time` seconds nobody gets a new hold. */
  private letGo(time: number): void { this.gripped = 0; this.grip = 0; this.struggle = 0; this.slip = time; }

  seize(k: number): void {
    if (!this.live || this.slip > 0) return;
    if (this.gripped <= 0) { this.struggle = 0; this.deeds.drop(false); }
    this.grip = clamp(k); this.gripped = 2;
    if (k >= 1) this.fall(this.horse ? 'They pulled you off the horse and held you down.' : 'The guard held on until the others came.');
  }

  hurt(cause: string): void {
    const p = this.state;
    if (!this.live || this.sore > 0) return;
    this.sore = 1.2; p.wounds = Math.min(2, p.wounds + 1);
    this.ctx.bus.emit('wound', { cause, left: 2 - p.wounds });
    this.deeds.drop(false); p.breath = Math.min(p.breath, 0.45);
    if (p.bow === 'drawing') { p.bow = 'ready'; p.draw = 0; }
    if (p.wounds >= 2) this.fall(sentence(cause)); else if (!this.horse) this.reel = 0.8;
  }

  private fall(why: string): void {
    const p = this.state;
    if (p.down !== null) return;
    this.live = false; p.down = why; p.action = null;
    this.letGo(0); this.club = -1; this.victim = null; this.sling();
    if (this.horse) this.getOff(true);
    this.ctx.bus.emit('player:down', { cause: why });
  }

  // ------------------------------------------------------------------ what is seen and heard of him

  private show(f: Frame): void {
    const { dt } = f, p = this.state, { body, deeds, swing: w } = this, n = body.now, { look } = this.d;
    n.low = p.stance === 'crouch' ? 1 : 0; n.k = 0; n.aim = 0; n.tremble = 0; n.fade = 0.28; n.planted = true; n.riding = false; n.attend = 1;
    n.speed = p.speed; n.back = this.back; n.grade = clamp(this.legs.grade, -0.75, 0.75); n.hurt = p.wounds ? 1 : 0;
    n.turn = angleDelta(p.yaw, look.yaw); n.tilt = look.pitch;
    if (!f.playing) {
      // Nobody steers: he watches the camp, and now and then something draws his eye.
      if ((this.glance -= dt) < 0) { this.glance = 2.5 + this.r() * 5; this.glanceTo = this.r() < 0.3 ? 0 : (this.r() - 0.5) * 1.5; }
      n.turn = this.glanceTo; n.tilt = 0.04; n.attend = 0.8;
    }
    let hands: PropName | null = null;
    if (this.horse) {
      n.riding = true; n.planted = false; n.grade = 0; n.back = false; n.stride = this.seat.phase; n.speed = this.seat.speed; n.k = this.lean; n.low = 0; n.attend = 0.85 - 0.35 * this.lean;
      if (w.u < 1 && w.arc > 0) { n.pose = 'mountUp'; n.k = 0.45 + 0.55 * w.u; n.fade = 0.1; n.attend = 0; } else { n.pose = 'astride'; n.fade = 0.22; }
    } else if (p.down !== null) { n.pose = 'fallen'; n.fade = 0.45; n.attend = 0; n.planted = false; n.speed = 0; }
    else if (w.u < 1) { n.pose = 'mountUp'; n.k = 1 - w.u; n.fade = 0.1; n.planted = false; n.attend = 0; }
    else if (this.gripped > 0) { n.pose = 'seized'; n.fade = 0.16; n.attend = 0; }
    else if (this.club >= 0) { n.pose = 'club'; n.k = this.club / CLUB.time; n.fade = 0.12; n.attend = 0; hands = 'club'; }
    else if (this.reel > 0) { n.pose = 'stumble'; n.fade = 0.1; n.attend = 0; }
    else if (this.d.chores.hands && this.live) { const h = this.d.chores.hands; n.pose = h.pose; n.fade = 0.3; n.k = h.k; n.low = h.swing; n.attend = 0.15; n.speed = 0; }
    else if (deeds.on) {
      n.attend = 0.35; n.k = deeds.k;
      if (deeds.kind === 'cut') { n.pose = 'cut'; n.fade = 0.32; hands = 'knife'; }
      else if (deeds.kind === 'gate') { n.pose = 'rails'; n.fade = 0.3; n.k = (this.d.world.gate.open * 3) % 1; }
      else if (deeds.kind === 'mount') { n.pose = 'mountUp'; n.fade = 0.16; n.attend = 0; n.planted = deeds.k < 0.35; }
      else if (deeds.task) { n.pose = deeds.task.pose; n.fade = 0.3; if (n.pose === 'rails') n.k = (deeds.k * 2) % 1; else if (n.pose === 'cut') hands = 'knife'; }
      else if (deeds.kind === 'rope') { n.pose = 'lead'; hands = 'rope'; }
      else { n.pose = 'kneel'; n.fade = 0.2; }
    } else if (this.calling > 0) { n.pose = 'whistle'; n.fade = 0.2; n.k = n.low; }
    else if (p.bow === 'drawing') { n.pose = 'bowDraw'; n.fade = 0.18; n.k = p.draw; n.aim = clamp(look.pitch, -0.7, 0.7); n.tremble = this.shaking(); n.attend = 0; }
    else if (p.bow === 'ready') { n.pose = 'bowReady'; n.fade = 0.24; n.attend = 0.6; }
    else if (this.led && p.stance === 'stand' && p.speed < 3.2) { n.pose = 'lead'; hands = 'rope'; }
    else n.pose = p.stance === 'crouch' ? 'crouch' : 'gait';
    if (!hands && p.bow !== 'slung') hands = 'bow';
    body.hold(hands, hands === 'bow' && p.arrows > 0 && this.nock <= 0);
    if (!this.horse) body.at(p.pos.x, p.pos.y + this.lift, p.pos.z, p.yaw, 0, 0);
    body.update(dt, f.t);
    this.steps();
  }

  /** A foot lands at every half cycle of the gait. */
  private steps(): void {
    const p = this.state, half = Math.floor(this.body.phase * 2);
    if (half === this.half) return;
    this.half = half;
    if (this.horse || p.speed < 0.3 || p.down !== null) return;
    const base = p.stance === 'crouch' ? 0.12 + p.speed * 0.09 : p.speed < 3.2 ? 0.28 + p.speed * 0.08 : 0.55 + p.speed * 0.08;
    this.footfall(clamp(base * (p.wounds && half % 2 ? 1.3 : 1), 0.08, 1), half & 1);
  }
  private footfall(weight: number, foot: number): void {
    const p = this.state, c = Math.cos(p.yaw), s = Math.sin(p.yaw), k = foot ? -0.09 : 0.09;
    STEP.surface = p.surface; STEP.weight = weight; STEP.x = p.pos.x + c * k - s * 0.2; STEP.z = p.pos.z + s * k + c * 0.2;
    this.ctx.bus.emit('step', STEP);
  }

  // ------------------------------------------------------------------ asked by others

  eye(out: Vector3): Vector3 {
    if (this.horse) this.sit();
    return this.body.eye(out);
  }
  setView(k: number): void { this.body.setView(k); }

  place(x: number, z: number, yaw?: number): void {
    const p = this.state;
    if (this.horse) { this.d.herd.dismount('player'); this.horse = null; p.mount = null; }
    this.clear();
    if (yaw !== undefined) p.yaw = angleDelta(0, yaw);
    p.stance = this.low ? 'crouch' : 'stand';
    this.legs.put(p, x, z);
    this.body.settle(); this.body.at(p.pos.x, p.pos.y, p.pos.z, p.yaw, 0, 0);
  }

  /** Nothing in the hands, nobody at the throat, nothing half done. */
  private clear(): void {
    this.swing.u = 1; this.lift = this.lean = this.thump = this.reel = this.sore = this.slip = 0; this.club = -1; this.victim = null; this.led = null;
    this.said = this.wish = null;
    this.cool = this.calling = this.tap = this.nock = this.stroke = this.urge = this.coast = 0; this.pole = Math.min(3, Math.floor(this.d.world.gate.open * 3 + 1e-4));
    this.gripped = 0; this.grip = 0; this.struggle = 0; this.button = this.ease = this.jogging = this.back = this.turning = false;
    this.cmd.pace = 0; this.deeds.reset(); this.sling(); this.state.action = null;
  }

  reset(): void {
    const p = this.state, { start } = this.ctx.layout;
    this.low = true; this.winded = this.toldFear = this.live = false; this.half = 0;
    p.gentle = this.reined = false; p.wounds = 0; p.down = null; p.breath = 1; p.arrows = QUIVER; p.still = 0; p.noise = 0; p.exposure = 0;
    this.quiver.reset(); this.body.reset();
    this.place(start.x, start.z, start.yaw);
    this.pole = 0;
  }
}

/** Shown while a guard holds him. */
const TWISTING = { label: 'Twist free', k: 0 };
/** Shown while both hands are busy. */
const CRAFT = { label: '', k: 0 };

/** `down` stands on a line of its own in the debrief, whatever the guard module calls the cause. */
function sentence(cause: string): string {
  const s = cause.trim();
  if (!s) return 'You went down and did not get up.';
  return /^[A-Z]/.test(s) ? (/[.!?]$/.test(s) ? s : `${s}.`) : `You went down: ${s.replace(/[.!?]+$/, '')}.`;
}

export const createPlayer: CreatePlayer = async (ctx, d) => {
  const scout = new Scout(ctx, d, await ScoutBody.create(ctx));
  scout.reset();
  return scout;
};
