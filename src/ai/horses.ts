/**
 * The minds of the horses. Each one weighs what it hears, sees and remembers into fear and trust, and out of those and
 * its place in the string comes where it wants to go. How it gets there is `steed.ts`, how it looks doing it `beastRig.ts`.
 */
import type { Vector3 } from 'three/webgpu';
import type { BuildContext, CreateHerd, Frame, Herd, Horse, HorseId, HorseMode, NightPlan, QualityPreset, RideCommand, RiderId, Seat, World, Spot } from '../core/contracts';
import type { GameEvents } from '../core/eventBus';
import { heard } from '../core/senses';
import { angleDelta, clamp, lerp, rng, smooth, type Rng } from '../engine/noise';
import { beastShapes, type Shapes } from './beastBody';
import type { BeastLod } from './beasts';
import { RUN, Steed, type Nature } from './steed';

const NAMES = ['the bay mare', 'the grey gelding', 'the dun', 'the black colt', 'the paint pony', 'the sorrel pony'];
const NATURES: readonly Nature[] = [
  { coat: { coat: 0x7a4426, points: 0x120d0b, hair: 0x100c0b, blaze: [0.024, 0.19], socks: [0, 0, 0, 0.17] }, build: 0, scale: 1, top: 10.6, wind: 21, nerve: 0.55, trust: 0.5 },
  { coat: { coat: 0xb4b0a8, points: 0x4b4744, hair: 0x8d8983, dapple: 1 }, build: 0, scale: 1.03, top: 10.2, wind: 24, nerve: 0.7, trust: 0.42 },
  { coat: { coat: 0xb48b54, points: 0x25180f, hair: 0x1a120d, stripe: 1 }, build: 1, scale: 0.98, top: 11, wind: 20, nerve: 1.2, trust: 0.28 },
  { coat: { coat: 0x1b191c, points: 0x0b0a0b, hair: 0x0a090a, blaze: [0.02, 0.44], socks: [0.21, 0, 0, 0] }, build: 1, scale: 1, top: 11.8, wind: 17, nerve: 1.5, trust: 0.2 },
  { coat: { coat: 0x6f3c22, points: 0x4a2817, hair: 0x231712, paint: 1 }, build: 1, scale: 0.97, top: 10.4, wind: 30, nerve: 0.3, trust: 1 },
  { coat: { coat: 0x9c4d26, points: 0x8a4422, hair: 0xb27a45, blaze: [0.04, 0.5], socks: [0, 0, 0.27, 0.24] }, build: 0, scale: 0.96, top: 10.4, wind: 30, nerve: 0.3, trust: 1 },
];

/** Balancing. Metres, seconds, fear per second. */
export const NERVES = {
  /** A man jogging among them, walking tall close by, coming up from behind, a gallop past. */
  jog: 1.5, tall: 0.15, behind: 0.2, gallop: 0.3,
  /** Fright fades by itself, faster near a calm mare, faster still when someone stands quietly beside. */
  fade: 0.055, mare: 1.7, soothe: 0.075,
  /** Trust from a slow approach, and from standing still beside. */
  approach: 0.055, beside: 0.14,
  /** How far a bolting horse's scream carries. */
  scream: 28,
  /** Alone and frightened this long, or this far from where it was frightened, a horse is gone. */
  lostAfter: 45, lostAt: 120,
};
/** What a sudden sound of each kind does to a horse of ordinary nerves right beside it. */
const FRIGHT: Record<GameEvents['noise']['kind'], number> = { whistle: 0.16, arrow: 0.12, rail: 0.05, hoof: 0, shot: 0.8, shout: 0.22, bark: 0.07, whinny: 0.3, body: 0.14 };

/** Places in the string: metres behind and to the right of whoever leads, afoot and on horseback. Two run beside a rider, near enough to change over. */
const AFOOT = [[2.5, 0.7], [4.4, -1.1], [6.3, 1], [8.1, -0.7]] as const, ASTRIDE = [[0.9, 2.15], [1.6, -2.25], [4.4, 1.1], [6, -1.2]] as const;

/** Breadcrumbs of whoever leads: a horse that cannot see its way follows them, through a gate or round a rock. */
const KEEP = 224;
class Trail {
  private x = new Float64Array(KEEP); private z = new Float64Array(KEEP);
  /** Crumbs dropped so far; only the last ones are kept. */
  n = 0;
  clear(): void { this.n = 0; }
  drop(x: number, z: number): void {
    if (this.n) { const i = (this.n - 1) % KEEP, d = Math.hypot(x - this.x[i], z - this.z[i]); if (d < 0.8) return; if (d > 12) this.n = 0; }
    this.x[this.n % KEEP] = x; this.z[this.n % KEEP] = z; this.n++;
  }
  get first(): number { return Math.max(0, this.n - KEEP); }
  atX(i: number): number { return this.x[i % KEEP]; }
  atZ(i: number): number { return this.z[i % KEEP]; }
}

type Task = 'graze' | 'stand' | 'doze' | 'look' | 'step';

class Mind implements Horse {
  readonly lead: boolean;
  mode: HorseMode = 'loose'; fear = 0; trust: number; rider: RiderId | null = null;
  // Read and written through the contract; the body keeps the numbers.
  get pos(): Vector3 { return this.steed.pos; }
  get yaw(): number { return this.steed.yaw; } set yaw(v: number) { this.steed.yaw = v; }
  get speed(): number { return this.steed.speed; } set speed(v: number) { this.steed.speed = v; }
  get stamina(): number { return this.steed.stamina; } set stamina(v: number) { this.steed.stamina = v; }
  get noise(): number { return this.steed.noise; }

  /** What frightened it, and how long it still thinks about that. */
  tx = 0; tz = 0; mindful = 0;
  /** What it does when nothing is asked of it. */
  task: Task = 'stand'; taskT = 0; restSide = 1; stepYaw = 0; glance = 0;
  /** Where it is going, how soon it thinks again, whether it has made up its mind to go. */
  gx = 0; gz = 0; think = 0; moving = false; react = 0;
  /** Metres of trail left beyond the point it heads for; 0 when it goes straight to its place. */
  far = 0;
  /** No headway: since when, from where, and how long it takes the other way round. */
  stuck = 0; sx = 0; sz = 0; round = 0; roundSide = 1;
  /** Seconds in the present fright, alone in it, on its hind legs, until it may plunge again, with a rider beside it. */
  spook = 0; alone = 0; rear = 0; plunge = 0; beside = 0;
  /** Where it took fright. */
  fx = 0; fz = 0;
  /** Over the saddle, since when; and out of the world for tonight. */
  done = false; after = 0; gone = false;
  /** What a rider asked for, kept until the herd moves. */
  cmd: RideCommand = { pace: 0, yaw: 0 }; asked = false; stepped = false;
  snort = 6; swish = 3; shown = 0;
  readonly r: Rng;

  constructor(readonly id: HorseId, readonly name: string, readonly steed: Steed) { this.lead = id === 0; this.trust = steed.nature.trust; this.r = rng(900 + id * 37); }
  /** One of the four in the corral. */
  get wild(): boolean { return this.id < 4; }
  dist(x: number, z: number): number { return Math.hypot(x - this.steed.pos.x, z - this.steed.pos.z); }
  yawTo(x: number, z: number): number { return Math.atan2(-(x - this.steed.pos.x), z - this.steed.pos.z); }
}

const HOOF: GameEvents['hoof'] = { horse: 0, surface: 'dirt', weight: 0, x: 0, z: 0 };

class NightHerd implements Herd {
  readonly horses: readonly Mind[]; readonly ponies: readonly Mind[];
  private trail = new Trail();
  private dt = 1 / 60; private t = 0; private live = false;
  private radius: number;
  /** Followers in their order, front first. */
  private string: (Mind | null)[] = [null, null, null, null]; private count = 0;

  constructor(private ctx: BuildContext, private world: World, private all: readonly Mind[]) {
    this.horses = all.slice(0, 4); this.ponies = all.slice(4);
    this.radius = ctx.quality.lifeRadius;
    for (const m of all) m.steed.rig.onBeat = (_leg, weight, x, z) => this.beat(m, weight, x, z);
    ctx.bus.on('noise', (e) => this.hear(e));
  }

  get(id: HorseId): Mind { return this.all[id]; }
  private mind(h: Horse): Mind { return this.all[h.id]; }

  nearest(x: number, z: number, reach: number, want?: (h: Horse) => boolean): Horse | null {
    let best: Mind | null = null, d0 = reach;
    for (const m of this.horses) {
      if (m.gone) continue;
      const d = m.dist(x, z);
      if (d < d0 && (!want || want(m))) { d0 = d; best = m; }
    }
    return best;
  }

  // ------------------------------------------------------------------ what people do to them

  cut(h: Horse): void {
    const m = this.mind(h), mare = this.horses[0];
    if (m.mode !== 'hobbled') return;
    m.trust = Math.min(1, m.trust + 0.1);
    this.free(m);
    this.set(m, m.trust >= 0.35 || (m !== mare && mare.mode === 'following' && mare.fear < 0.5) ? 'following' : 'loose');
    m.react = 0.6;
  }
  private free(m: Mind): void { m.steed.rig.hobbled = false; m.steed.body.put('hobble', false); }
  private set(m: Mind, mode: HorseMode): void {
    if (m.mode === mode) return;
    m.mode = mode; m.think = m.stuck = m.round = 0; m.moving = false;
    if (mode === 'following') m.alone = m.spook = 0;
  }

  /** Whoever already sat on another horse leaves it by this alone; that one runs on with the rest. */
  mount(h: Horse, rider: RiderId): void {
    const m = this.mind(h);
    for (const o of this.all) if (o.rider === rider && o !== m) this.leave(o);
    this.free(m); this.set(m, 'ridden');
    m.rider = rider; m.trust = Math.max(m.trust, 0.7); m.asked = m.stepped = m.gone = false; m.cmd.pace = 0; m.cmd.yaw = m.yaw; m.rear = 0;
    m.steed.body.put('rope', true);
  }
  dismount(rider: RiderId): void { for (const m of this.all) if (m.rider === rider) this.leave(m); }
  private leave(m: Mind): void { m.rider = null; m.steed.body.put('rope', false); this.set(m, m.done ? 'out' : m.wild ? 'following' : 'loose'); m.react = 0.15; }

  ride(h: Horse, cmd: RideCommand): void {
    const m = this.mind(h);
    m.cmd.pace = cmd.pace; m.cmd.yaw = cmd.yaw; m.asked = true;
    // The player asks where he sits in the same breath, so his horse moves at once; the others wait for the herd.
    if (m.rider === 'player' && !m.stepped) { this.carry(m, this.dt); m.steed.trunk(this.dt); m.stepped = true; }
  }
  private carry(m: Mind, dt: number): void {
    const s = m.steed, { cmd } = m, pace = m.asked ? cmd.pace : 0, want = pace === 0 ? 0 : pace === 1 ? RUN.walk : pace === 2 ? RUN.trot : s.nature.top;
    let yaw = pace ? s.steer(dt, cmd.yaw, s.speed > 6 ? 0.6 : 1.3) : m.yaw;
    // A frightened one is hard to hold straight.
    if (m.fear > 0.5 && pace) yaw += Math.sin(this.t * 5.3 + m.id) * 0.2 * (m.fear - 0.4);
    s.step(dt, yaw, m.fear > 0.8 && pace ? Math.max(want, RUN.trot) : want, 1);
    m.asked = false;
  }

  /** Nose down and left side up are positive, as the axes of the model have it. */
  seat(h: Horse, out: Seat): Seat {
    const { rig, speed } = this.mind(h).steed;
    rig.seat(out.pos);
    out.yaw = rig.yaw; out.pitch = rig.pitch; out.roll = rig.roll; out.phase = rig.phase; out.speed = speed;
    return out;
  }

  yard: (Spot & { readonly r: number }) | null = null;
  travel(along: ReadonlySet<HorseId>): void {
    for (const m of this.horses) {
      if (!along.has(m.id)) { m.rider = null; this.free(m); m.mode = 'lost'; m.gone = true; continue; }
      this.free(m); this.set(m, 'following'); m.trust = Math.max(m.trust, 0.75); m.fear = 0; m.done = m.gone = false;
    }
  }
  /** A camp for the night: to a place of its own beside it, then grass and sleep. */
  private pasture(m: Mind, dt: number): void {
    const s = m.steed, y = this.yard!, a = m.id * 2.4 + 0.6, x = y.x + Math.cos(a) * y.r, z = y.z + Math.sin(a) * y.r, d = m.dist(x, z);
    if (m.moving ? d > 1.2 : d > 4) { m.moving = true; s.step(dt, s.steer(dt, m.yawTo(x, z)), clamp(d * 0.6, 0.7, 1.7), 0.3); return; }
    m.moving = false;
    this.idle(m, dt, true); s.step(dt, m.yaw, 0, 0.2);
  }

  startle(x: number, z: number, power: number): void {
    const reach = 6 + 34 * power;
    for (const m of this.horses) {
      if (m.done || m.gone) continue;
      const near = 1 - m.dist(x, z) / reach;
      if (near > 0) this.scare(m, power * (0.35 + 0.75 * near) * m.steed.nature.nerve, x, z);
    }
  }
  private scare(m: Mind, by: number, x: number, z: number): void {
    if (by <= 0) return;
    m.fear = Math.min(1, m.fear + by * (m.rider ? 0.5 : 1));
    m.tx = x; m.tz = z; m.mindful = Math.max(m.mindful, 2 + by * 14);
  }

  gather(x: number, z: number): void {
    for (const m of this.horses) {
      if (m.done || m.gone || m.rider || (m.mode !== 'loose' && m.mode !== 'spooked' && m.mode !== 'spent')) continue;
      const d = m.dist(x, z);
      if (d > 62) continue;
      m.fear *= 0.55; m.trust = Math.min(1, m.trust + 0.08); this.set(m, 'following');
      m.react = 0.35 + d * 0.016 + m.r() * 0.4;
    }
  }

  place(h: Horse, x: number, z: number, mode?: HorseMode): void {
    const m = this.mind(h);
    m.steed.place(x, z, m.yaw); m.gone = false; m.think = 0;
    if (!mode) return;
    if (mode === 'hobbled') { m.steed.rig.hobbled = true; m.steed.body.put('hobble', true); } else this.free(m);
    if (mode !== 'ridden') { m.rider = null; m.steed.body.put('rope', false); }
    this.set(m, mode);
  }

  // ------------------------------------------------------------------ what they hear

  private hear(e: GameEvents['noise']): void {
    if (!this.live) return;
    for (const m of this.horses) {
      if (m.done || m.gone) continue;
      const d = m.dist(e.x, e.z);
      if (e.kind === 'whinny' && d < 1) continue; // its own voice
      // The yip is a call to those who know it, and a coyote to one who stands beside it.
      const near = e.kind === 'whistle' ? clamp(1 - d / 11) : heard(e.range, d, 1.2);
      if (near > 0) this.scare(m, FRIGHT[e.kind] * near * m.steed.nature.nerve * (e.kind === 'whistle' ? 1 - 0.7 * m.trust : 1), e.x, e.z);
    }
  }

  // ------------------------------------------------------------------ every frame

  update(f: Frame): void {
    const { dt } = f, p = f.player;
    if (dt <= 0) return;
    this.dt = dt; this.t = f.t; this.live = f.playing;
    this.trail.drop(p.pos.x, p.pos.z);
    if (this.live) for (const m of this.horses) if (!m.gone) this.feel(m, f);
    this.order();
    for (const m of this.all) if (!m.gone) this.act(m, f);
    this.apart(dt);
    if (this.live) for (const m of this.horses) if (!m.done) this.cross(m);
    for (const m of this.all) this.show(m, f);
  }

  /** Fear and trust. */
  private feel(m: Mind, f: Frame): void {
    if (m.done) { m.fear = Math.max(0, m.fear - f.dt * 0.1); m.mindful -= f.dt; return; }
    const { dt, player: p } = f, { nerve } = m.steed.nature, d = m.dist(p.pos.x, p.pos.z), own = m.rider !== null, friend = own || m.mode === 'following' || m.mode === 'spent', mare = this.horses[0];
    const rel = angleDelta(m.yaw, m.yawTo(p.pos.x, p.pos.z)), behind = Math.abs(rel) > 2.05;
    let rate = 0, soothed = false;
    if (!own && p.mount === null) {
      if (p.speed > 3.2 && d < 11) rate += NERVES.jog * (1 - d / 11) * (friend ? 0.2 : 1);
      else if (!friend && p.stance === 'stand' && p.speed > 1.7 && d < 4.5) rate += NERVES.tall * (1 - d / 4.5) * (1 - 0.8 * m.trust);
      if (behind && d < 2.7 && p.speed > 0.5) rate += NERVES.behind * (1 - 0.7 * m.trust) * (friend ? 0.3 : 1);
      if (!behind && rate < 0.02 && d < 4.2 && p.speed < 1.8) {
        if (p.speed > 0.15) m.trust += NERVES.approach * dt;
        if (d < 2.6 && p.still > 0.4) { m.trust += NERVES.beside * dt; soothed = true; }
      }
    } else if (!friend && p.speed > 5 && d < 6) rate += NERVES.gallop * (1 - d / 6);
    rate *= nerve;
    if (rate > 0.02) { m.fear += rate * dt; m.trust -= rate * 0.3 * dt; m.tx = p.pos.x; m.tz = p.pos.z; m.mindful = Math.max(m.mindful, 1.5); }
    else {
      const calm = m !== mare && !mare.gone && mare.fear < 0.35 && m.dist(mare.pos.x, mare.pos.z) < 12;
      // Alone in the dark with its fright a horse does not get over it.
      const lonely = m.mode === 'spooked' && m.alone > 0.5;
      m.fear -= dt * ((lonely ? 0.012 : NERVES.fade * (calm ? NERVES.mare : 1)) + (soothed ? NERVES.soothe : 0));
    }
    m.mindful -= dt; m.plunge -= dt;
    m.trust = clamp(m.trust); m.fear = clamp(m.fear);
    if (m.fear >= 1) this.fright(m);
  }

  /** The moment it is too much. */
  private fright(m: Mind): void {
    const { x, z } = m.pos, { bus } = this.ctx;
    if (m.mode === 'spooked' || m.mode === 'lost' || m.plunge > 0) return;
    m.plunge = 4.5; m.rear = 0.75;
    bus.emit('horse:spook', { horse: m.id, x, z });
    bus.emit('noise', { x, z, range: m.rider ? 20 : NERVES.scream, kind: 'whinny', from: 'raiders' });
    if (m.mode === 'hobbled') { m.fear = 0.94; return; }
    if (m.rider) { m.fear = 0.6; m.rear = 0; m.steed.rig.toss(1.2); return; }
    this.set(m, 'spooked');
    m.spook = m.alone = m.beside = 0; m.fx = x; m.fz = z;
  }

  /** Who follows, and in which place: the mare first, then the rest; one that is blown lets the others past. */
  private order(): void {
    const { string } = this;
    this.count = 0;
    for (const m of this.horses) if (m.mode === 'following' && !m.gone) string[this.count++] = m;
    for (const m of this.horses) if (m.mode === 'spent' && !m.gone) string[this.count++] = m;
    for (let i = this.count; i < 4; i++) string[i] = null;
  }

  private act(m: Mind, f: Frame): void {
    const { dt } = f, s = m.steed;
    m.react -= dt; m.rear -= dt;
    if (this.yard && !m.rider && !m.done && (m.mode === 'following' || m.mode === 'spent' || (!m.wild && m.mode === 'loose'))) { this.pasture(m, dt); return; }
    if (m.stepped) { m.stepped = false; return; }
    switch (m.mode) {
      case 'ridden': this.carry(m, dt); if (m.rider === 'player') s.trunk(dt); return;
      case 'following': case 'spent':
        if (s.blown !== (m.mode === 'spent')) this.set(m, s.blown ? 'spent' : 'following');
        this.follow(m, f); return;
      case 'spooked': this.flee(m, f); return;
      case 'out': this.settle(m, dt); return;
      case 'hobbled': this.shuffle(m, f); return;
      case 'lost': this.vanish(m, f); return;
      default: this.linger(m, f);
    }
  }

  // ------------------------------------------------------------------ standing about

  /** Small doings of a horse left to itself. Returns the pace of a step it feels like taking; `tied` ones take none. */
  private idle(m: Mind, dt: number, tied: boolean): number {
    if ((m.taskT -= dt) <= 0) {
      const q = m.r();
      m.task = m.task === 'graze' && q < 0.4 && !tied ? 'step' : q < 0.5 ? 'graze' : q < 0.7 ? 'stand' : q < 0.86 ? 'doze' : 'look';
      m.taskT = m.task === 'graze' ? 9 + m.r() * 16 : m.task === 'step' ? 1.4 + m.r() * 2 : m.task === 'doze' ? 12 + m.r() * 14 : 3 + m.r() * 6;
      m.restSide = m.r() < 0.5 ? -1 : 1; m.glance = (m.r() - 0.5) * 1.8; m.stepYaw = m.yaw + (m.r() - 0.5) * 1.6;
      if (m.task === 'step' && m.steed.clear(m.stepYaw, 3) < 2.4) m.stepYaw = m.yaw + Math.PI * 0.6 * m.restSide;
    }
    // Something has its attention: no grass now.
    return tied || m.fear > 0.3 || m.mindful > 0.5 || m.task !== 'step' ? 0 : 0.75;
  }

  private linger(m: Mind, f: Frame): void {
    const { dt, player: p } = f, s = m.steed, mare = this.horses[0];
    if (!m.wild) { this.idle(m, dt, true); s.step(dt, m.yaw, 0, 0); return; }
    // Where the mare goes the others would rather be too.
    if (this.live && m !== mare && mare.mode === 'following' && mare.moving && m.fear < 0.55 && m.dist(mare.pos.x, mare.pos.z) < 26) {
      if (m.react <= 0) { this.set(m, 'following'); m.react = 0.5 + m.r() * 1.5; return; }
    } else m.react = 1.2 + m.id * 0.4;
    if (m.fear > 0.55) { s.step(dt, s.steer(dt, m.yawTo(m.tx, m.tz) + Math.PI), m.dist(m.tx, m.tz) < 14 ? 3.2 * smooth(0.5, 0.9, m.fear) + 0.8 : 0, 0.4); return; }
    const go = this.idle(m, dt, false);
    // One that does not know him yet steps away from a man who walks right up to it.
    if (this.live && m.trust < 0.3 && p.speed > 1 && p.mount === null && m.dist(p.pos.x, p.pos.z) < 2.4) s.step(dt, s.steer(dt, m.yawTo(p.pos.x, p.pos.z) + Math.PI), 1.2, 0.4);
    else s.step(dt, go ? s.steer(dt, m.stepYaw) : m.yaw, go, 0.4);
  }

  /** Forefeet tied: a few short steps for grass, a shuffle away from what it does not like, a plunge when it is too much. */
  private shuffle(m: Mind, f: Frame): void {
    const { dt, player: p } = f, s = m.steed, d = m.dist(p.pos.x, p.pos.z);
    if (m.plunge > 3.3) { s.step(dt, m.yawTo(m.tx, m.tz) + Math.PI, 1.5, 0.3); return; }
    if (this.live && m.fear > 0.4 && m.mindful > 0 && m.dist(m.tx, m.tz) < 9 && !(d < 2 && p.still > 0.3 && m.fear < 0.62)) { s.step(dt, s.steer(dt, m.yawTo(m.tx, m.tz) + Math.PI), 0.35 + 0.5 * smooth(0.4, 0.9, m.fear), 0.3); return; }
    // With someone at its feet it stands.
    const go = this.idle(m, dt, this.live && d < 3);
    s.step(dt, go ? s.steer(dt, m.stepYaw) : m.yaw, go * 0.6, 0.3);
  }

  /** Over the saddle: a little further, then it stands and blows. */
  private settle(m: Mind, dt: number): void {
    const s = m.steed, { saddle } = this.ctx.layout;
    m.after += dt;
    if (m.after < 6 && (m.pos.z < saddle.z + 7 || m.after < 1.5)) s.step(dt, s.steer(dt, m.yawTo(saddle.x + (m.id - 1.5) * 3.4, saddle.z + 16)), lerp(4.5, 1.2, smooth(2, 6, m.after)), 0.3);
    else { this.idle(m, dt, true); s.step(dt, m.yaw, 0, 0.3); }
  }

  // ------------------------------------------------------------------ following

  private follow(m: Mind, f: Frame): void {
    const { dt, player: p } = f, s = m.steed, astride = p.mount !== null;
    let rank = 0;
    while (rank < 3 && this.string[rank] !== m) rank++;
    const slot = (astride ? ASTRIDE : AFOOT)[rank], fx = -Math.sin(p.yaw), fz = Math.cos(p.yaw), lead = p.speed, d = m.dist(p.pos.x, p.pos.z);

    // ---------------------------------------------------------------- does it go at all
    // Close enough to a leader who stands is close enough; each notices in its own time that he has left.
    const stay = astride ? 4.2 + rank * 1.2 : 3.2 + rank * 1.1;
    if (m.moving) { if (lead < 0.5 && d < stay && s.speed < 2.5) m.moving = false; }
    else if (d > stay + 1.6 || (lead > 0.7 && (d > stay * 0.75 || s.speed > 2))) { m.moving = true; m.react = Math.max(m.react, 0.25 + rank * 0.3 + 0.2 * m.r()); m.think = 0; }
    if (!m.moving || m.react > 0) {
      if (m.moving || lead > 0.5) { m.task = 'look'; m.taskT = 1.5; } else if (m.mindful <= 0) this.idle(m, dt, true);
      // One whose rider has just leapt off runs on as it was until it understands.
      if (m.moving && s.speed > 2) s.step(dt, s.steer(dt, m.yaw), s.speed, 0.45);
      else s.step(dt, m.moving ? m.yawTo(p.pos.x, p.pos.z) : m.yaw, 0, 0.45);
      return;
    }
    m.task = 'look'; m.taskT = 1;

    // ---------------------------------------------------------------- where to
    if ((m.think -= dt) <= 0) { m.think = 0.24 + 0.05 * rank; this.way(m, p.pos.x, p.pos.z, fx, fz, slot[0], slot[1], lead); }
    const { gx, gz } = m, near = m.dist(gx, gz);
    // Its place moves on with the leader: aim ahead of it, and the two run side by side.
    const onto = m.far <= 0 && lead > 0.5 ? lead * 0.12 + 1.5 + s.speed * 0.55 : 0;
    const gap = m.far > 0 ? near + m.far : onto ? (gx - m.pos.x) * fx + (gz - m.pos.z) * fz + lead * 0.12 : near;
    let v = clamp(lead + (gap - 0.3) * 0.75, 0, s.nature.top * 1.05);
    if (m.far <= 0 && !onto) v = Math.min(v, near * 1.3);
    // Behind a walking man it walks; it does not run him down.
    if (!astride && m.far <= 0) v = Math.min(v, Math.max(2.1, lead + 1.4));
    let yaw = m.yawTo(gx + fx * onto, gz + fz * onto);

    // ---------------------------------------------------------------- never stuck
    if (m.round > 0) { m.round -= dt; yaw += m.roundSide * 1.35 * smooth(0, 0.6, m.round); v = Math.max(v, 1.8); }
    else if (v > 0.9) {
      if ((m.stuck += dt) > 1.5) {
        if (m.dist(m.sx, m.sz) < 0.55) { m.round = 1.7; m.roundSide = -m.roundSide; s.otherSide(); m.think = 0; }
        m.stuck = 0; m.sx = m.pos.x; m.sz = m.pos.z;
      }
    } else { m.stuck = 0; m.sx = m.pos.x; m.sz = m.pos.z; }
    s.step(dt, s.steer(dt, yaw), this.room(m, v), 0.45);
  }

  /** Straight to its place if the way is open, else along the leader's own steps, else by the gate. */
  private way(m: Mind, px: number, pz: number, fx: number, fz: number, back: number, side: number, lead: number): void {
    const s = m.steed, { trail } = this, { ground } = this.ctx;
    m.far = 0;
    let x = px - fx * back - fz * side, z = pz - fz * back + fx * side;
    if (back > 3 && lead > 0.5 && trail.n - trail.first > back / 0.8 + 2) { const i = trail.n - 1 - Math.round(back / 0.8); x = trail.atX(i) - fz * side * 0.8; z = trail.atZ(i) + fx * side * 0.8; }
    if (ground.blocked(x, ground.height(x, z) + 0.48, z, 0.5)) { x = px - fx * back; z = pz - fz * back; }
    if (m.dist(x, z) < 30 && s.open(x, z)) { m.gx = x; m.gz = z; return; }
    for (let i = trail.n - 1; i >= trail.first; i -= 2) {
      const cx = trail.atX(i), cz = trail.atZ(i), d = m.dist(cx, cz);
      if (d > 13 || !s.open(cx, cz)) continue;
      // Already on top of the crumb: take the next ones on trust.
      const j = d < 1.6 ? Math.min(trail.n - 1, i + 3) : i;
      m.gx = trail.atX(j); m.gz = trail.atZ(j); m.far = Math.max(0.01, (trail.n - 1 - j) * 0.8 - back);
      return;
    }
    const { gate } = this.world, c = this.ctx.layout.corral, inside = ((m.pos.x - c.x) / c.rx) ** 2 + ((m.pos.z - c.z) / c.rz) ** 2 < 1.02, his = ((px - c.x) / c.rx) ** 2 + ((pz - c.z) / c.rz) ** 2 < 1;
    if (inside !== his) {
      // First in front of the opening, then through it.
      const gx = -Math.sin(gate.yaw), gz = Math.cos(gate.yaw), k = inside ? 1 : -1, near = m.dist(gate.x - gx * 2.4 * k, gate.z - gz * 2.4 * k) < 1.7 ? 2.6 : -2.4;
      m.gx = gate.x + gx * near * k; m.gz = gate.z + gz * near * k; m.far = 4;
      return;
    }
    m.gx = x; m.gz = z;
  }

  /** Nobody treads on the heels of the one in front. */
  private room(m: Mind, v: number): number {
    const fx = -Math.sin(m.yaw), fz = Math.cos(m.yaw);
    for (const o of this.all) {
      if (o === m || o.gone) continue;
      const dx = o.pos.x - m.pos.x, dz = o.pos.z - m.pos.z, ahead = dx * fx + dz * fz;
      if (ahead < 0.6 || ahead > 4 || Math.abs(dx * fz - dz * fx) > 0.85) continue;
      v = Math.min(v, o.speed * Math.max(0, Math.cos(o.yaw - m.yaw)) + Math.max(0, ahead - 2.2) * 1.5);
    }
    return v;
  }

  // ------------------------------------------------------------------ fright

  private flee(m: Mind, f: Frame): void {
    const { dt, player: p } = f, s = m.steed, d = m.dist(p.pos.x, p.pos.z), from = m.dist(m.tx, m.tz);
    m.spook += dt;
    let company = d < 34;
    for (const o of this.horses) if (o !== m && !o.gone && (o.mode === 'following' || o.mode === 'ridden') && m.dist(o.pos.x, o.pos.z) < 24) company = true;
    m.alone = company ? Math.max(0, m.alone - dt * 0.5) : m.alone + dt;
    // Someone it knows rides up beside it at its own pace: that is all the comfort a running horse needs.
    m.beside = p.mount !== null && d < 9 && m.spook > 1.5 ? m.beside + dt : Math.max(0, m.beside - dt);
    if (m.beside > 0.9) { m.fear = Math.min(m.fear, 0.45); m.trust = Math.min(1, m.trust + 0.15); this.set(m, 'following'); return; }
    if (this.live && (m.alone > NERVES.lostAfter || (m.dist(m.fx, m.fz) > NERVES.lostAt && d > 60))) { this.set(m, 'lost'); this.ctx.bus.emit('horse:lost', { horse: m.id }); return; }
    if (m.fear < 0.34 && m.spook > 3) { this.set(m, 'loose'); return; }
    const hard = m.spook < 5 || (from < 22 && m.fear > 0.5), v = hard ? s.nature.top * 0.93 : from < 45 ? RUN.trot : m.fear > 0.6 ? 1.5 : 0;
    // Off its hind legs first; then away, with a bend of its own so that two never flee as one.
    const yaw = m.yawTo(m.tx, m.tz) + Math.PI + Math.sin(this.t * 0.7 + m.id * 2) * 0.3;
    if ((m.stuck += dt) > 1.5) { if (v > 1 && m.dist(m.sx, m.sz) < 0.6) { m.round = 1.6; m.roundSide = -m.roundSide; s.otherSide(); } m.stuck = 0; m.sx = m.pos.x; m.sz = m.pos.z; }
    m.round -= dt;
    s.step(dt, s.steer(dt, m.round > 0 ? yaw + m.roundSide * 1.6 : yaw), m.rear > 0.25 ? 0 : v, 0.45);
  }

  /** Gone for tonight: it runs until nobody can see it. */
  private vanish(m: Mind, f: Frame): void {
    const s = m.steed;
    s.step(f.dt, s.steer(f.dt, m.yawTo(m.tx, m.tz) + Math.PI), 6, 0.3);
    if (m.dist(f.eye.x, f.eye.z) > 85) m.gone = true;
  }

  private cross(m: Mind): void {
    if (m.gone || m.mode === 'hobbled' || m.mode === 'lost') return;
    const { saddle } = this.ctx.layout;
    if (m.dist(saddle.x, saddle.z) > saddle.r) return;
    m.done = true; m.after = 0; m.fear = Math.min(m.fear, 0.3);
    if (!m.rider) this.set(m, 'out');
    this.ctx.bus.emit('horse:out', { horse: m.id });
  }

  /** Two circles a horse, chest and rump: where they meet, both give way. */
  private apart(dt: number): void {
    const { all } = this, most = 2.4 * dt;
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
      const a = all[i], b = all[j];
      if (a.gone || b.gone) continue;
      const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z;
      if (dx * dx + dz * dz > 4.6 || Math.abs(b.pos.y - a.pos.y) > 1.6) continue;
      const ax = -Math.sin(a.yaw) * 0.48, az = Math.cos(a.yaw) * 0.48, bx = -Math.sin(b.yaw) * 0.48, bz = Math.cos(b.yaw) * 0.48;
      const share = a.rider ? (b.rider ? 0.5 : 0.22) : b.rider ? 0.78 : 0.5;
      for (let k = 0; k < 4; k++) {
        const p = k & 1 ? 1 : -1, q = k & 2 ? 1 : -1, ex = dx + bx * q - ax * p, ez = dz + bz * q - az * p, d = Math.hypot(ex, ez), deep = 0.92 - d;
        if (deep <= 0) continue;
        const push = Math.min(deep * 0.5, most) / Math.max(d, 0.05);
        a.steed.nx -= ex * push * share; a.steed.nz -= ez * push * share; b.steed.nx += ex * push * (1 - share); b.steed.nz += ez * push * (1 - share);
      }
    }
  }

  // ------------------------------------------------------------------ how it shows

  private show(m: Mind, f: Frame): void {
    const s = m.steed, { eye, dt } = f;
    if (m.gone) { s.body.show(null); return; }
    const d = Math.hypot(eye.x - m.pos.x, eye.y - m.pos.y - 1, eye.z - m.pos.z);
    let ahead = 0;
    for (const o of this.all) if (o !== m && !o.gone && Math.hypot(eye.x - o.pos.x, eye.y - o.pos.y - 1, eye.z - o.pos.z) < d) ahead++;
    // Every hair for the three nearest, less for the rest; a little slack so that nothing flickers between two.
    const slack = s.body.lod === 'near' ? 1.5 : 0, lod: BeastLod = d < (ahead < 3 ? 6.5 : 4) + slack ? 'near' : d < 42 + slack ? 'mid' : 'far';
    this.express(m, f, d);
    // The player's horse has its trunk where he sits already; only the legs are still to do.
    if (m.rider === 'player') s.finish(dt); else s.solve(dt, f.frame, d < this.radius);
    s.dress(dt, lod);
    m.shown = d;
  }

  private express(m: Mind, f: Frame, eye: number): void {
    const { dt, player: p } = f, s = m.steed, { rig } = s, w = rig.want, still = s.speed < 0.25, run = smooth(5, 9, s.speed), d = m.dist(p.pos.x, p.pos.z);
    // ---------------------------------------------------------------- what has its attention
    const scared = m.mindful > 0, him = this.live && !m.rider && d < 8, rel = scared ? angleDelta(m.yaw, m.yawTo(m.tx, m.tz)) : him ? angleDelta(m.yaw, m.yawTo(p.pos.x, p.pos.z)) : 0;
    const rear = Math.abs(rel) > 2.05, free = m.mode !== 'ridden' && m.mode !== 'spooked' && m.mode !== 'lost' && !m.moving, grazing = m.task === 'graze' || (m.task === 'step' && still);
    w.look = scared || him ? clamp(rel, -1.05, 1.05) * (rear ? 0.7 : 0.85) * (1 - 0.7 * run) : free && m.task === 'look' ? m.glance : Math.sin(this.t * 0.21 + m.id * 1.7) * 0.18 * (1 - run);
    if (scared || him) {
      // One ear for the thing itself; the other goes over the dark behind.
      w.earL = clamp(rel, -1.7, 1.7); w.earR = scared && m.fear > 0.35 ? w.earL : clamp(rel * 0.5 + Math.sin(this.t * 0.9 + m.id) * 0.9, -1.6, 1.6);
    } else { w.earL = Math.sin(this.t * 0.47 + m.id * 2.1) * 0.8; w.earR = Math.sin(this.t * 0.39 + m.id * 1.3 + 2) * 0.8; }
    w.ears = s.blown ? -0.3 : m.mode === 'spooked' || (rear && m.fear > 0.45) ? -0.75 : run > 0.5 ? -0.35 * run : scared ? 1 : him ? 0.8 : m.task === 'doze' ? -0.15 : 0.35;
    w.graze = free && still && !scared && m.fear < 0.3 && grazing && !(him && d < 2.2) ? 1 : 0;
    w.neck = w.graze ? 0 : s.blown ? 0.55 : scared && still ? -0.3 * smooth(0.05, 0.4, m.fear) - 0.05 : m.task === 'doze' && free && still ? 0.5 : m.mode === 'spooked' ? -0.12 : m.rider ? 0.04 : 0.1;
    w.rest = free && still && m.task === 'doze' && !scared ? m.restSide : 0;
    w.tail = m.fear > 0.7 ? 0.55 : m.fear > 0.4 ? 0.2 : run * 0.3;
    w.sink = still && m.fear > 0.75 ? smooth(0.75, 1, m.fear) * 0.6 : 0;
    // A hobbled one throws up its front end again and again, a free one once.
    w.rear = m.mode === 'hobbled' && m.plunge > 2.7 ? 0.42 * Math.max(0, Math.sin((4.5 - m.plunge) * 7.2)) : m.mode !== 'hobbled' && m.rear > 0 ? 0.8 * smooth(0, 0.3, m.rear) : 0;
    w.jaw = m.rear > 0 || m.plunge > 3.6 ? 0.22 : s.blown ? 0.05 : 0;
    // ---------------------------------------------------------------- small sounds and flicks
    if ((m.swish -= dt) < 0) { m.swish = 2 + m.r() * 7; rig.swish(0.6 + m.r() * 0.7); }
    if (scared && m.fear > 0.45 && m.snort > 3) m.snort = 0.2 + m.r() * 0.6;
    if ((m.snort -= dt) < 0) {
      m.snort = scared ? 3.5 + m.r() * 4 : s.stamina < 0.4 ? 2 + m.r() * 3 : 14 + m.r() * 26;
      rig.snort();
      if (scared && m.r() < 0.6) rig.toss(0.8);
      if (eye < 45) this.ctx.bus.emit('horse:snort', { horse: m.id, x: m.pos.x, z: m.pos.z, alarmed: scared && m.fear > 0.35 });
    }
  }

  private beat(m: Mind, weight: number, x: number, z: number): void {
    const e = this.ctx.camera.position;
    if (m.shown > 60 || Math.hypot(x - e.x, z - e.z) > 45) return;
    HOOF.horse = m.id; HOOF.surface = m.steed.surface; HOOF.weight = weight; HOOF.x = x; HOOF.z = z;
    this.ctx.bus.emit('hoof', HOOF);
  }

  // ------------------------------------------------------------------ a new night

  reset(night: NightPlan): void {
    const { horses, ponies } = this.ctx.layout;
    this.live = false; this.trail.clear(); this.yard = null;
    for (const m of this.all) {
      const at = m.id < 4 ? horses[m.id] : ponies[m.id - 4], { steed: s } = m, r = rng(night.seed * 131 + m.id * 17 + 5);
      m.rider = null; m.fear = 0; m.trust = s.nature.trust; m.moving = m.done = m.gone = m.asked = m.stepped = false;
      m.mindful = m.react = m.stuck = m.round = m.rear = m.plunge = m.spook = m.alone = m.beside = m.after = m.think = m.far = 0;
      m.snort = 4 + r() * 18; m.swish = 1 + r() * 5; m.task = m.id === 0 || r() < 0.5 ? 'graze' : 'stand'; m.taskT = 3 + r() * 12;
      m.mode = m.id < 4 ? 'hobbled' : 'loose';
      s.rig.hobbled = m.id < 4; s.body.put('hobble', m.id < 4); s.body.put('rope', false);
      s.freshen(); s.place(at.x, at.z, at.yaw); m.sx = at.x; m.sz = at.z;
      s.body.show('mid');
    }
  }
  setQuality(q: QualityPreset): void { this.radius = q.lifeRadius; }
}

let shapes: Promise<[Shapes, Shapes]> | null = null;
/** Stocky and light build, sculpted once for the herd and for whoever else rides tonight. */
export const horseShapes = (ctx: BuildContext): Promise<[Shapes, Shapes]> => (shapes ??= Promise.all([beastShapes(ctx.pool, 'horse', 0), beastShapes(ctx.pool, 'horse', 1)]));

export const createHerd: CreateHerd = async (ctx, { world }) => {
  const forms = await horseShapes(ctx), all: Mind[] = [];
  for (let i = 0; i < NATURES.length; i++) {
    const n = NATURES[i];
    all.push(new Mind(i as HorseId, NAMES[i], new Steed(ctx, n, forms[n.build], i < 4 ? ['hobble', 'rope'] : ['rope'], i * 1.37 + 0.4)));
    await ctx.breathe();
  }
  return new NightHerd(ctx, world, all);
};
