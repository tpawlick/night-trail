/**
 * The two who came along: the veteran, who opens the way, and the young one, who closes it. They keep to the dark, lie
 * still when a guard looks their way, do what the whistle asks and get themselves home when it all goes wrong.
 */
import { Vector3 } from 'three/webgpu';
import type { BuildContext, CreateCrew, Crew, CrewId, Facing, Frame, Herd, Horse, HorseId, MissionLayout, NightPlan, Order, PlayerState, QualityPreset, Raider, RideCommand, Seat, Spot, Watch, World } from '../core/contracts';
import type { GameEvents } from '../core/eventBus';
import { angleDelta, clamp, damp, rng, smooth, type Rng } from '../engine/noise';
import { Foot, campNav, type Nav } from './foot';
import { Figure, elbow, shove } from './people';

/** Balancing. Metres, seconds, m/s. */
export const BAND = {
  /** Crouched with a guard near, crouched in the dark, crouched far from everybody, upright beyond the camp, running. */
  near: 1.25, creep: 1.6, brisk: 2.3, walk: 3, run: 4.9,
  /** Someone who looks his way within this distance and half angle makes him lie still; a man beside the fire sees less far. */
  eyes: 26, blind: 15, half: 1.05,
  /** Nobody touches the rails with a guard or the dog closer than this. */
  guard: 15, dog: 10,
  /** Seconds to draw all three rails, and to cut one hobble. */
  rails: 6, cut: 4,
  /** On horseback: the veteran ahead of the player, the young one behind the last horse. */
  ahead: 15, behind: 6,
};
/** The hobbled forefeet, metres ahead of a horse's middle; seconds to swing up; spacing of the points of the lane. */
const FEET = 0.41, UP = 1.05, STEP = 3;
const WATCHING = 'watching the camp', STILL = 'lying still';

const FALL: GameEvents['step'] = { who: 'veteran', surface: 'dirt', weight: 0, x: 0, z: 0 };
const WORK: GameEvents['work'] = { what: 'gate', k: 0, x: 0, z: 0 };
const P = { x: 0, z: 0 };

/** Horses that go where the raiders go. */
const goes = (h: Horse): boolean => h.mode === 'following' || h.mode === 'ridden' || h.mode === 'spent';

/** The clean line through the draw: its middle, bent wide round every boulder. */
class Lane {
  readonly length: number;
  private x: Float64Array; private z: Float64Array; private n: number;

  constructor({ draw, boulders }: { draw: readonly Spot[]; boulders: MissionLayout['boulders'] }) {
    const a = draw[0], b = draw[1], y = draw[draw.length - 2], e = draw[draw.length - 1], l0 = Math.hypot(b.x - a.x, b.z - a.z), l1 = Math.hypot(e.x - y.x, e.z - y.z);
    // It begins a little before the mouth and runs out beyond the crest.
    const pts = [{ x: a.x - ((b.x - a.x) / l0) * 10, z: a.z - ((b.z - a.z) / l0) * 10 }, ...draw, { x: e.x + ((e.x - y.x) / l1) * 8, z: e.z + ((e.z - y.z) / l1) * 8 }], xs: number[] = [], zs: number[] = [];
    let carry = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const p = pts[i], q = pts[i + 1], l = Math.hypot(q.x - p.x, q.z - p.z);
      let s = carry;
      for (; s < l; s += STEP) { xs.push(p.x + ((q.x - p.x) * s) / l); zs.push(p.z + ((q.z - p.z) * s) / l); }
      carry = s - l;
    }
    const n = (this.n = xs.length);
    this.x = Float64Array.from(xs); this.z = Float64Array.from(zs); this.length = (n - 1) * STEP;
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 1; i < n - 1; i++) { xs[i] = (this.x[i - 1] + 2 * this.x[i] + this.x[i + 1]) / 4; zs[i] = (this.z[i - 1] + 2 * this.z[i] + this.z[i + 1]) / 4; }
      this.x.set(xs); this.z.set(zs);
      for (const r of boulders) this.bend(r.x, r.z, r.r + 2.4);
    }
  }
  /** Pushes the line sideways until it passes `want` metres from a point, always on the side it was on. */
  private bend(bx: number, bz: number, want: number): void {
    const { x, z, n } = this;
    let k = 0, d0 = Infinity;
    for (let i = 0; i < n; i++) { const d = Math.hypot(x[i] - bx, z[i] - bz); if (d < d0) { d0 = d; k = i; } }
    if (d0 > want + 2 || k === 0 || k === n - 1) return;
    const tx = x[k + 1] - x[k - 1], tz = z[k + 1] - z[k - 1], l = Math.hypot(tx, tz), ux = tx / l, uz = tz / l, side = (x[k] - bx) * uz - (z[k] - bz) * ux >= 0 ? 1 : -1;
    const short = want - ((x[k] - bx) * uz - (z[k] - bz) * ux) * side;
    if (short <= 0) return;
    for (let i = Math.max(1, k - 6); i <= Math.min(n - 2, k + 6); i++) { const g = Math.exp(-(((i - k) * STEP) ** 2) / 60) * short * side; x[i] += uz * g; z[i] -= ux * g; }
  }

  /** Metres along the lane of whoever stands at a place; below 0 before it begins. */
  near(px: number, pz: number, was = -1): number {
    const { x, z, n } = this, w = Math.round(was / STEP), lo = was < 0 ? 0 : Math.max(0, w - 14), hi = was < 0 ? n : Math.min(n, w + 15);
    let k = lo, d0 = Infinity;
    for (let i = lo; i < hi; i++) { const dx = px - x[i], dz = pz - z[i], d = dx * dx + dz * dz; if (d < d0) { d0 = d; k = i; } }
    // Where a trail doubles back on itself the part he was on counts, unless he has clearly left it.
    if (was >= 0 && d0 > 900) return this.near(px, pz);
    const j = Math.min(k, n - 2), ux = x[j + 1] - x[j], uz = z[j + 1] - z[j], on = ((px - x[k]) * ux + (pz - z[k]) * uz) / Math.hypot(ux, uz);
    return k * STEP + clamp(on, k === 0 ? -1e4 : -STEP, STEP);
  }
  at(s: number, out: { x: number; z: number }): void {
    const u = clamp(s / STEP, 0, this.n - 1.001), i = Math.floor(u), t = u - i;
    out.x = this.x[i] + (this.x[i + 1] - this.x[i]) * t; out.z = this.z[i] + (this.z[i + 1] - this.z[i]) * t;
  }
}

/** What both of them know. */
class Band {
  alarmed = false;
  /** Time to go to their horses. */
  leaving = false;
  /** Where the player and the hindmost horse are along the lane, and how fast that changes. */
  sp = 0; rate = 0; last = 0; lastRate = 0;
  /** The way the player was last going. */
  hx = 0; hz = 1;
  /** On the way home, far from any ranch; and how far along the line the veteran may go before the player has chosen. */
  home = false; until = Infinity;
  lane: Lane;

  constructor(private readonly raid: Lane) { this.lane = raid; }
  /** Along the line, looking near where that one was before on trails that double back. */
  along(x: number, z: number, was: number): number { return this.lane.near(x, z, this.home && was > 0 ? was : -1); }

  update(f: Frame, herd: Herd): void {
    const { dt, player: p } = f, sp = this.along(p.pos.x, p.pos.z, this.sp);
    let last = sp, n = 0;
    for (const h of herd.horses) if (goes(h)) { n++; last = Math.min(last, this.along(h.pos.x, h.pos.z, sp)); }
    this.rate = damp(this.rate, clamp((sp - this.sp) / dt, -12, 12), 4, dt); this.lastRate = damp(this.lastRate, clamp((last - this.last) / dt, -12, 12), 4, dt);
    this.sp = sp; this.last = last;
    if (p.speed > 0.5) { this.hx = -Math.sin(p.yaw); this.hz = Math.cos(p.yaw); }
    if (f.playing && (n >= 2 || p.mount !== null)) this.leaving = true;
  }
  reset(): void { this.lane = this.raid; this.home = false; this.until = Infinity; this.alarmed = this.leaving = false; this.sp = this.rate = this.last = this.lastRate = 0; this.hx = 0; this.hz = 1; }
}

class Companion implements Raider {
  order: Order = 'hold'; doing: string = WATCHING; mount: HorseId | null = null;
  readonly foot: Foot;
  /** The last call he has answered: that is the one he acts on. */
  private asked: Order = 'hold'; private due = -1; private calling = 0; private called = false;
  /** Seconds he still lies low, distance to the nearest guard and to the dog, and what he keeps his eyes on. */
  private eyed = 0; private far = 99; private dog = 99; private ix = 0; private iz = 0;
  private scanT = 0; private weighT = 0; private dread: Float32Array;
  private t = 0; private half = 0; private there = false; private turning = false; private hands = false;
  private side: 1 | -1 = 1; private busy = false; private pole = -1; private tick = 0; private late = 0;
  private job: Horse | null = null; private k = 0; private freed = false;
  private up = 0; private stuck = 0; private sx = 0; private sz = 0; private round = 0; private way: 1 | -1 = 1; private spoke = false;
  private seat: Seat = { pos: new Vector3(), yaw: 0, pitch: 0, roll: 0, phase: 0, speed: 0 };
  private cmd: RideCommand = { pace: 0, yaw: 0 };
  private r: Rng = rng(1);
  private readonly pony: Horse;
  /** His place in a camp, and how far along the line he was. */
  private rest: Facing | null = null; private me = -1;
  /** Brush west of the corral. */
  private readonly hide = { x: 0, z: 0 }; private shy = false;

  constructor(readonly id: CrewId, private slot: 0 | 1, private ctx: BuildContext, private world: World, private herd: Herd, private watch: Watch, private nav: Nav, private band: Band, private fig: Figure) {
    const { corral: c } = ctx.layout;
    this.foot = new Foot(ctx.ground, nav);
    this.dread = new Float32Array(nav.n);
    this.pony = herd.ponies[slot];
    let best = Infinity;
    // The young one lies west of the pen, the veteran north-west of the gate, where he sees along the front of it.
    if (this.slot) { this.hide.x = c.x + c.rx + 11; this.hide.z = c.z + 6; } else { this.hide.x = c.gate.x + 14; this.hide.z = c.gate.z + 14; }
    const { x, z } = this.hide;
    for (let i = 0; i < nav.n; i++) { const d = Math.hypot(nav.x[i] - x, nav.z[i] - z); if (nav.hidden[i] && d < best) { best = d; this.hide.x = nav.x[i]; this.hide.z = nav.z[i]; } }
  }

  get pos(): Vector3 { return this.mount === null ? this.foot.pos : this.pony.pos; }
  get yaw(): number { return this.mount === null ? this.foot.yaw : this.pony.yaw; }
  set yaw(v: number) { if (this.mount === null) this.foot.yaw = v; else this.pony.yaw = v; }

  /** A call in the night. He lets a moment pass before he answers, the young one a little longer. */
  hear(o: Order): void { this.order = o; this.called = true; this.due = this.slot ? 1.05 + this.r() * 0.35 : 0.7 + this.r() * 0.25; }
  /** No call needed. */
  urge(o: Order): void { this.order = this.asked = o; this.called = true; this.due = -1; }
  // PENDING KEEPER REVIEW: every line the companions speak is ours.

  // ------------------------------------------------------------------ every frame

  update(f: Frame, radius: number): void {
    const { dt, player: p } = f, { foot, fig, herd } = this;
    this.t += dt; this.calling -= dt;
    if (this.due >= 0 && (this.due -= dt) < 0) { this.asked = this.order; this.calling = 0.95; this.ctx.bus.emit('whistle:answer', { order: this.order, x: this.pos.x, z: this.pos.z }); }
    if (this.mount !== null) { this.ride(f, radius); return; }
    this.scan(dt);
    if (this.hands) shove(foot, p.pos.x, p.pos.z, 0.62, 2.2 * dt); else elbow(foot, herd, p, dt);
    for (const s of this.watch.sentries) if (s.active && s.mood !== 'down') shove(foot, s.pos.x, s.pos.z, 1, 2.2 * dt);
    fig.look = fig.bow = 0; this.hands = false;
    if (f.playing) this.think(f); else this.wait(dt, WATCHING);
    if (this.mount !== null) return;
    this.steps(f);
    fig.walk(f, foot, radius);
  }

  /** The ride home: up already when a part of the story begins, or on foot in the camp. */
  travel(mounted: boolean): void {
    this.order = this.asked = 'regroup'; this.called = this.spoke = true; this.rest = null; this.me = -1; this.late = 0;
    if (mounted && this.mount === null) { this.swingUp(); this.up = 9; }
  }
  camp(at: Facing | null): void { this.rest = at; this.there = false; this.late = 0; }
  /** Off the pony beside his place, then down on the ground, watching the dark. */
  private encamp(dt: number, at: Facing): void {
    const { foot, fig } = this;
    this.there = foot.dist(at.x, at.z) < (this.there ? 1 : 0.35);
    if (!this.there) { this.doing = 'making camp'; this.move(dt, at.x, at.z, 1.5, false); return; }
    foot.stand(dt); foot.face(dt, at.yaw, 1.5);
    this.doing = this.slot ? 'keeping watch' : 'resting';
    fig.look = Math.sin(this.t * 0.31 + this.slot * 2) * 0.7; fig.play(this.calling > 0 ? 'whistle' : this.slot ? 'crouch' : 'sit', 0.6); fig.at(0, 1);
  }
  say(text: string): void { this.ctx.bus.emit('say', { who: this.id, text }); }

  private think(f: Frame): void {
    if (this.band.home) { if (this.rest) this.encamp(f.dt, this.rest); else this.away(f); return; }
    const { band, asked } = this;
    if (asked !== 'advance' || band.alarmed) { this.busy = false; if (this.k > 0) this.putAway(); }
    if (band.alarmed || (asked === 'regroup' && band.leaving)) this.away(f);
    else if (asked === 'hold') this.wait(f.dt, this.called ? 'holding' : WATCHING);
    else if (asked === 'regroup') this.join(f);
    else if (this.slot) this.flank(f);
    else this.open(f.dt);
  }

  /** Who is near, who looks this way, and what every place on the net is worth right now. */
  private scan(dt: number): void {
    this.eyed -= dt;
    if ((this.scanT -= dt) <= 0) {
      const { foot, watch: { sentries, dog } } = this, { fire } = this.world;
      this.scanT = 0.2 + this.slot * 0.03; this.far = 99; this.ix = fire.x; this.iz = fire.z;
      for (const s of sentries) {
        if (!s.active || s.mood === 'down') continue;
        const d = foot.dist(s.pos.x, s.pos.z);
        if (d < this.far) { this.far = d; if (d < 45) { this.ix = s.pos.x; this.iz = s.pos.z; } }
        if (d < (s.id === 'fireside' ? BAND.blind : BAND.eyes) && Math.abs(angleDelta(s.yaw, Math.atan2(s.pos.x - foot.pos.x, foot.pos.z - s.pos.z))) < BAND.half) this.eyed = 0.9;
      }
      this.dog = dog.mood === 'cowed' ? 99 : foot.dist(dog.pos.x, dog.pos.z);
      if (this.dog < 7 && dog.mood !== 'asleep') this.eyed = 0.9;
    }
    if ((this.weighT -= dt) <= 0) { this.weighT = 0.9 + this.slot * 0.1; this.weigh(); }
  }
  private weigh(): void {
    const { nav, dread, world: { fire }, watch: { sentries, dog } } = this, lit = fire.glow * 1.5;
    for (let i = 0; i < nav.n; i++) {
      const x = nav.x[i], z = nav.z[i];
      let c = nav.hidden[i] ? 0 : 3;
      if (Math.hypot(x - fire.x, z - fire.z) < lit) c += 200;
      for (const s of sentries) if (s.active && s.mood !== 'down') c += Math.max(0, 15 - Math.hypot(x - s.pos.x, z - s.pos.z)) * 6;
      if (dog.mood !== 'cowed') c += Math.max(0, 13 - Math.hypot(x - dog.pos.x, z - dog.pos.z)) * 5;
      dread[i] = c;
    }
  }

  // ------------------------------------------------------------------ getting about

  private play(low: boolean): void { const c = this.calling > 0; this.fig.play(c ? 'whistle' : low ? 'crouch' : 'gait', c ? 0.25 : 0.4); this.fig.at(0, low ? 1 : 0); }

  /** Down on his haunches, eyes on whoever is nearest. */
  private wait(dt: number, doing: string): void {
    const { foot, fig } = this, yaw = foot.yawTo(this.ix, this.iz), off = angleDelta(foot.yaw, yaw);
    this.doing = doing; foot.stand(dt);
    if (Math.abs(off) > 1.05) this.turning = true;
    if (this.turning && foot.face(dt, yaw, 1.5)) this.turning = false;
    fig.look = clamp(off + Math.sin(this.t * 0.42 + this.slot * 2) * 0.28, -1.1, 1.1);
    this.play(true);
  }
  private move(dt: number, x: number, z: number, pace: number, low: boolean): void {
    const { foot } = this, d = foot.dist(x, z), yaw = foot.yawTo(x, z);
    if (d < 2.4 && foot.clear(yaw, d) >= d - 0.7) foot.step(dt, d < 0.1 ? foot.yaw : yaw, d < 0.1 ? 0 : Math.min(pace, d * 1.8 + 0.15));
    else if (this.band.home) foot.toward(dt, x, z, pace);
    else foot.go(dt, x, z, pace, this.dread);
    this.play(low);
  }
  /** Low and quiet toward a place; stock still while someone looks this way. */
  private creep(dt: number, x: number, z: number, doing: string): void {
    if (this.eyed > 0) { this.wait(dt, STILL); return; }
    this.doing = doing;
    this.move(dt, x, z, this.far < 22 ? BAND.near : this.far < 48 ? BAND.creep : BAND.brisk, true);
  }
  /** Goes to a place and stays there. */
  private post(dt: number, x: number, z: number, going: string, there: string): void {
    this.there = this.foot.dist(x, z) < (this.there ? 1.3 : 0.4);
    if (this.there) this.wait(dt, there); else this.creep(dt, x, z, going);
  }
  private inPen(x: number, z: number): boolean { const { corral: c } = this.ctx.layout; return ((x - c.x) / c.rx) ** 2 + ((z - c.z) / c.rz) ** 2 < 1; }
  /** At the foot of the fence beside the gate; `s` 1 is its west side. */
  private beside(dt: number, s: number, going: string, there: string): void {
    const { gate } = this.world, c = Math.cos(gate.yaw), n = Math.sin(gate.yaw), w = (this.ctx.layout.corral.gate.width / 2 + 1.2) * s;
    this.post(dt, gate.x - n * 1.4 + c * w, gate.z + c * 1.4 + n * w, going, there);
  }

  // ------------------------------------------------------------------ what the calls mean

  /** The veteran at the gate. The rails come down only while nobody is near and nobody looks. */
  private open(dt: number): void {
    const { foot, fig, world: { gate }, ctx: { bus } } = this;
    if (gate.open >= 1) { this.busy = false; this.post(dt, this.hide.x, this.hide.z, 'slipping back into cover', 'watching the gate'); return; }
    // Company on its way: back into cover until it has gone by.
    this.shy = this.far < BAND.guard + (this.shy ? 9 : 2) || this.dog < BAND.dog + (this.shy ? 8 : 2);
    if (this.shy && !this.busy) { this.post(dt, this.hide.x, this.hide.z, 'slipping back into cover', 'waiting for them to pass'); return; }
    const n = Math.sin(gate.yaw), c = Math.cos(gate.yaw), x = gate.x - n * 0.74, z = gate.z + c * 0.74, d = foot.dist(x, z), slack = this.busy ? 1.5 : 0;
    if (this.eyed > 0 || this.far < BAND.guard - slack || this.dog < BAND.dog - slack || d > 5) { this.busy = false; this.beside(dt, 1, 'going to the gate', 'waiting at the gate'); return; }
    this.there = false;
    if (d > (this.busy ? 0.6 : 0.22)) { this.creep(dt, x, z, 'going to the gate'); return; }
    this.busy = true; this.doing = 'drawing the rails';
    foot.stand(dt);
    if (!foot.face(dt, gate.yaw + Math.PI, 4)) { this.play(false); return; }
    gate.open = Math.min(1, gate.open + dt / BAND.rails);
    const pole = Math.min(2, Math.floor(gate.open * 3));
    fig.play('rails', 0.45); fig.at(clamp(gate.open * 3 - pole)); fig.look = Math.sin(this.t * 0.9) * 0.6;
    if ((this.tick -= dt) < 0) { this.tick = 0.4; WORK.what = 'gate'; WORK.k = gate.open; WORK.x = gate.x; WORK.z = gate.z; bus.emit('work', WORK); }
    if (pole !== this.pole) { this.pole = pole; bus.emit('noise', { x: gate.x, z: gate.z, range: 5, kind: 'rail', from: 'raiders' }); }
    if (gate.open >= 1) { this.busy = false; bus.emit('gate:open', { by: this.id }); this.say('The rails are down.'); }
  }

  /** The young one: round to the west side, and once the rails are down in for one horse, not the one the player is at. */
  private flank(f: Frame): void {
    const { dt, player: p } = f, { foot, fig, herd, hide, world } = this;
    if (this.freed) { this.post(dt, hide.x, hide.z, 'going back to the brush', 'in the brush'); return; }
    if (this.job && (this.job.mode !== 'hobbled' || Math.hypot(p.pos.x - this.job.pos.x, p.pos.z - this.job.pos.z) < 2.6)) this.putAway();
    if (!this.job && world.gate.open >= 1) this.job = this.choose(p);
    const h = this.job;
    if (!h || (this.far < 14 && !this.inPen(foot.pos.x, foot.pos.z))) { this.post(dt, hide.x, hide.z, 'going round to the west', 'waiting in the brush'); return; }

    const c = Math.cos(h.yaw), n = Math.sin(h.yaw), hx = h.pos.x - n * FEET, hz = h.pos.z + c * FEET;
    this.there = false;
    if (foot.dist(h.pos.x, h.pos.z) > 2.2) this.side = (foot.pos.x - h.pos.x) * c + (foot.pos.z - h.pos.z) * n >= 0 ? 1 : -1;
    const x = hx + c * this.side * 0.58, z = hz + n * this.side * 0.58, d = foot.dist(x, z);
    this.hands = d < 0.9;
    if (this.eyed > 0) { this.wait(dt, STILL); return; }
    if (d > (this.k > 0 ? 0.75 : 0.22)) { this.creep(dt, x, z, 'going in to the horses'); return; }
    // On one knee at its feet; when it shifts he shifts with it.
    const ease = Math.min(1, 6 * dt);
    foot.nx += (x - foot.pos.x) * ease; foot.nz += (z - foot.pos.z) * ease;
    foot.stand(dt); foot.face(dt, foot.yawTo(hx, hz), 5);
    if (this.k === 0) fig.wield('knife', true);
    this.doing = 'cutting a hobble'; this.k += dt / BAND.cut;
    fig.play('cut', 0.4); fig.at(0);
    if ((this.tick -= dt) < 0) { this.tick = 0.3; WORK.what = 'hobble'; WORK.k = clamp(this.k); WORK.x = hx; WORK.z = hz; this.ctx.bus.emit('work', WORK); }
    if (this.k < 1) return;
    this.freed = true; this.putAway();
    herd.cut(h); this.ctx.bus.emit('hobble:cut', { horse: h.id, by: this.id }); this.say('This one is free.');
  }
  private putAway(): void { this.job = null; this.k = 0; this.fig.wield('knife', false); }
  /** The one furthest from the player's hands; the mare is left to him while there are others. */
  private choose(p: PlayerState): Horse | null {
    let best: Horse | null = null, far = 5;
    for (const h of this.herd.horses) {
      if (h.mode !== 'hobbled') continue;
      const d = Math.hypot(p.pos.x - h.pos.x, p.pos.z - h.pos.z), score = h.lead ? Math.min(d, 5.1) : d;
      if (score > far) { far = score; best = h; }
    }
    return best;
  }

  /** At the player's side, a step behind. */
  private join(f: Frame): void {
    const { dt, player: p } = f, { foot, band: { hx, hz }, far, ctx: { ground } } = this, s = this.slot ? 1 : -1;
    if (this.inPen(p.pos.x, p.pos.z)) { this.beside(dt, s, 'coming to you', 'beside the gate'); return; }
    let x = p.pos.x - hx * 1.2 + hz * s * 2.3, z = p.pos.z - hz * 1.2 - hx * s * 2.3;
    if (ground.blocked(x, ground.height(x, z) + 0.45, z, 0.35)) { x = p.pos.x; z = p.pos.z; }
    const d = foot.dist(x, z), away = foot.dist(p.pos.x, p.pos.z), low = p.stance === 'crouch' || far < 40;
    this.there = p.speed < 0.4 && (this.there ? away < 5 : away < 3 || d < 0.5);
    if (this.there) { this.wait(dt, 'with you'); return; }
    if (this.eyed > 0) { this.wait(dt, STILL); return; }
    this.doing = away > 7 ? 'coming to you' : 'with you';
    this.move(dt, x, z, away > 9 ? (!low ? 3.6 : far < 22 ? BAND.creep : BAND.brisk) : clamp(p.speed + (d - 0.6) * 0.7, 0.8, low ? 2.6 : BAND.run), low);
  }

  /** To their horses and up: low through the camp's ears, on his feet beyond them, running if the camp is awake. */
  private away(f: Frame): void {
    const { dt, eye } = f, { foot, pony, far } = this, run = this.band.alarmed, c = Math.cos(pony.yaw), n = Math.sin(pony.yaw), at = pony.pos;
    if (foot.dist(at.x, at.z) > 2.5) this.side = (foot.pos.x - at.x) * c + (foot.pos.z - at.z) * n >= 0 ? 1 : -1;
    const x = at.x + c * this.side * 0.6 - n * 0.12, z = at.z + n * this.side * 0.6 + c * 0.12, d = foot.dist(x, z), facing = pony.yaw + this.side * (Math.PI / 2);
    this.hands = d < 1; this.there = d < (this.there ? 0.6 : 0.25);
    if (this.there) {
      foot.stand(dt); this.play(false); this.doing = 'mounting';
      if (foot.face(dt, facing, 5)) this.swingUp();
      return;
    }
    if (!run && this.eyed > 0) { this.wait(dt, STILL); return; }
    // Out of everyone's sight at both ends of the way: nobody has to watch him walk it.
    this.late += dt;
    if (this.late > 8 && Math.hypot(eye.x - foot.pos.x, eye.z - foot.pos.z) > 60 && Math.hypot(eye.x - at.x, eye.z - at.z) > 60) { foot.place(x, z, facing); return; }
    const up = run || this.band.home || foot.pos.z > this.world.gate.z + 42;
    this.doing = run ? 'running for their horses' : 'going to their horses';
    this.move(dt, x, z, run ? BAND.run : up ? BAND.walk : far < 22 ? BAND.near : BAND.creep, !up);
  }
  private swingUp(): void {
    const { pony, herd } = this;
    herd.mount(pony, this.id); this.mount = pony.id;
    this.up = this.stuck = this.round = 0; this.sx = pony.pos.x; this.sz = pony.pos.z; this.there = this.hands = false;
    this.ctx.bus.emit('mount', { horse: pony.id, by: this.id, swap: false });
  }

  // ------------------------------------------------------------------ on horseback

  private ride(f: Frame, radius: number): void {
    const { dt, player: p } = f, { pony, seat, fig, band, herd } = this, me = (this.me = band.along(pony.pos.x, pony.pos.z, this.me)), { rest } = this;
    let want = 0;
    // Near his place in the camp: down.
    if (rest && f.playing && pony.speed < 2.6 && Math.hypot(pony.pos.x - rest.x, pony.pos.z - rest.z) < 11) { this.getDown(); return; }
    this.up += dt;
    const k = Math.min(1, this.up / UP);
    if (k < 1) this.doing = 'mounting';
    else if (f.playing) { if (this.asked === 'hold' && !band.alarmed) this.doing = 'holding'; else if (rest) { this.doing = 'making camp'; this.toRest(dt, rest); } else want = this.slot ? this.rear(me) : this.front(me); }
    if (!rest || k < 1 || !f.playing) this.drive(dt, me, want);
    herd.seat(pony, seat);
    if (k < 1) { seat.yaw += this.side * (Math.PI / 2) * (1 - smooth(0.35, 0.95, k)); fig.play('mountUp', 0.2); fig.at(k); } else { fig.play('astride', 0.35); fig.at(smooth(5, 10, pony.speed) * 0.7); }
    // Now and then the veteran looks back for them; the young one watches the horses, and the dark behind.
    const glance = Math.sin(this.t * 0.55 + this.slot * 1.7);
    fig.look = k < 1 ? 0 : glance > 0.8 ? (this.slot ? -1.3 : 1.3) : Math.sin(this.t * 0.37) * 0.3; fig.bow = 0;
    fig.ride(f, seat, radius, k, this.foot);
    if (!this.slot && !this.spoke && f.playing && k >= 1 && p.mount !== null && band.sp > -20 && me > band.sp && me - band.sp < 45) { this.spoke = true; this.say('Follow my line.'); }
  }
  private toRest(dt: number, at: Facing): void {
    const { pony, cmd, herd } = this, d = Math.hypot(at.x - pony.pos.x, at.z - pony.pos.z);
    cmd.pace = d > 26 ? 2 : 1; cmd.yaw = Math.atan2(-(at.x - pony.pos.x), at.z - pony.pos.z);
    if (d < 13 && pony.speed > 1.6) pony.speed = Math.max(1.6, pony.speed - 4.5 * dt);
    herd.ride(pony, cmd);
  }
  private getDown(): void {
    const { pony, foot, herd, id } = this, c = Math.cos(pony.yaw), n = Math.sin(pony.yaw);
    herd.dismount(id); this.mount = null; this.there = false;
    foot.place(pony.pos.x + c * 0.95, pony.pos.z + n * 0.95, pony.yaw);
    this.ctx.bus.emit('dismount', { horse: pony.id, by: id });
  }
  /** Ahead of the player by a few lengths; waits inside the draw until he comes. */
  private front(me: number): number {
    const { band } = this, end = band.lane.length;
    if (band.home) {
      const spot = Math.min(band.sp + BAND.ahead, band.until, end), gap = spot - me;
      this.doing = me > end - 5 ? 'over the ridge' : spot === band.until && gap < 3 ? 'waiting for you' : me > band.sp ? 'riding ahead' : 'catching up';
      return clamp((spot < band.until && spot < end ? band.rate : 0) + gap * 0.6, 0, 12);
    }
    const spot = band.sp + BAND.ahead, gap = clamp(spot, 12, end) - me;
    this.doing = me > end - 5 ? 'over the saddle' : spot < 12 ? (gap > 2 ? 'riding to the draw' : 'waiting in the draw') : me > band.sp ? 'riding ahead' : 'catching up';
    return clamp((spot > 12 && spot < end ? band.rate : 0) + gap * 0.6, 0, 12);
  }
  /** Behind the last horse; lets them all go by first. */
  private rear(me: number): number {
    const { band } = this, end = band.lane.length - 10, spot = band.last - BAND.behind, gap = Math.min(spot, end) - me;
    this.doing = me > end - 5 ? (band.home ? 'over the ridge' : 'over the saddle') : gap < -4 ? 'waiting for the horses' : 'bringing up the rear';
    return clamp((spot < end ? band.lastRate : 0) + gap * 0.6, 0, 12);
  }
  private drive(dt: number, me: number, want: number): void {
    const { pony, cmd, herd } = this, { x, z } = pony.pos;
    cmd.pace = want < 0.4 ? 0 : want <= 1.8 ? 1 : want <= 4.1 ? 2 : 3;
    if (cmd.pace === 0) { cmd.yaw = pony.yaw; this.stuck = 0; this.sx = x; this.sz = z; }
    else {
      this.band.lane.at(Math.max(1, me + 5 + pony.speed * 0.9), P);
      let yaw = Math.atan2(-(P.x - x), P.z - z);
      if (this.round > 0) { this.round -= dt; yaw += this.way * 1.4; }
      else if ((this.stuck += dt) > 1.6) {
        if (want > 1 && Math.hypot(x - this.sx, z - this.sz) < 0.7) { this.round = 1.5; this.way = this.way === 1 ? -1 : 1; }
        this.stuck = 0; this.sx = x; this.sz = z;
      }
      cmd.yaw = angleDelta(0, yaw);
      // The horse knows four paces; the hand on the rope finds what lies between them.
      if (pony.speed > want + 0.2) pony.speed = Math.max(want, pony.speed - 4.5 * dt);
    }
    herd.ride(pony, cmd);
  }

  // ------------------------------------------------------------------ steps, and a new night

  private steps(f: Frame): void {
    const { foot, fig } = this, half = Math.floor(fig.phase * 2), { x, z } = foot.pos;
    if (half === this.half) return;
    this.half = half;
    if (!f.playing || foot.speed < 0.3 || Math.hypot(f.eye.x - x, f.eye.z - z) > 25) return;
    FALL.who = this.id; FALL.surface = foot.surface; FALL.weight = clamp(0.08 + foot.speed * 0.1); FALL.x = x; FALL.z = z;
    this.ctx.bus.emit('step', FALL);
  }

  reset(night: NightPlan): void {
    const { foot, fig, slot, ctx: { layout } } = this, s = layout.crewStart[this.id];
    this.r = rng(night.seed * 73 + slot * 11 + 2);
    this.rest = null; this.me = -1;
    this.order = this.asked = 'hold'; this.doing = WATCHING; this.mount = null; this.due = -1;
    this.called = this.there = this.turning = this.hands = this.busy = this.freed = this.spoke = false;
    this.calling = this.eyed = this.scanT = this.weighT = this.tick = this.late = this.up = this.stuck = this.round = this.half = 0; this.t = slot * 3.1; this.pole = -1; this.far = this.dog = 99;
    this.ix = layout.fire.x; this.iz = layout.fire.z;
    this.putAway();
    foot.place(s.x, s.z, s.yaw); fig.settle('crouch');
  }
}

class Companions implements Crew {
  readonly raiders: readonly Raider[];
  private radius: number; private told = 0; private urged = false;

  constructor(private ctx: BuildContext, private herd: Herd, private band: Band, private veteran: Companion, private youth: Companion) {
    this.raiders = [veteran, youth]; this.radius = ctx.quality.lifeRadius;
    ctx.bus.on('alarm', () => { if (!band.alarmed && !band.home) { band.alarmed = true; this.told = 1.5; } });
  }

  order(o: Order): void { this.veteran.hear(o); this.youth.hear(o); }
  travel(line: readonly Spot[], boulders: MissionLayout['boulders'], mounted: boolean): void {
    const { band } = this;
    band.lane = new Lane({ draw: line, boulders }); band.home = band.leaving = true; band.alarmed = false; band.until = Infinity; band.sp = band.last = -1;
    this.urged = true; this.veteran.travel(mounted); this.youth.travel(mounted);
  }
  wait(at: Spot | null): void { this.band.until = at ? this.band.lane.near(at.x, at.z) : Infinity; }
  camp(veteran: Facing | null, youth?: Facing): void { this.veteran.camp(veteran); this.youth.camp(youth ?? null); }
  say(who: CrewId, text: string): void { (who === 'veteran' ? this.veteran : this.youth).say(text); }

  update(f: Frame): void {
    const { dt, player: p } = f, { band, veteran: a, youth: b, herd, ctx } = this;
    if (dt <= 0) return;
    band.update(f, herd);
    if (this.told > 0 && (this.told -= dt) <= 0 && f.playing) ctx.bus.emit('say', { who: 'veteran', text: 'They are awake. Ride!' });
    // The player rides north: nobody stays behind waiting for a call.
    if (f.playing && !this.urged && p.mount !== null && p.pos.z > ctx.layout.corral.z + 40) { this.urged = true; a.urge('regroup'); b.urge('regroup'); }
    if (a.mount === null && b.mount === null) { shove(a.foot, b.foot.pos.x, b.foot.pos.z, 0.7, 2 * dt); shove(b.foot, a.foot.pos.x, a.foot.pos.z, 0.7, 2 * dt); }
    a.update(f, this.radius); b.update(f, this.radius);
  }
  reset(night: NightPlan): void { this.told = 0; this.urged = false; this.band.reset(); this.veteran.reset(night); this.youth.reset(night); }
  setQuality(q: QualityPreset): void { this.radius = q.lifeRadius; }
}

export const createCrew: CreateCrew = async (ctx, { world, herd, watch }) => {
  const nav = campNav(ctx, world), band = new Band(new Lane(ctx.layout));
  const [old, young] = await Promise.all([Figure.create(ctx, 'veteran', 11, [], 2.2), Figure.create(ctx, 'youth', 12, ['knife'], 5.9)]);
  await ctx.breathe();
  return new Companions(ctx, herd, band, new Companion('veteran', 0, ctx, world, herd, watch, nav, band, old), new Companion('youth', 1, ctx, world, herd, watch, nav, band, young));
};
