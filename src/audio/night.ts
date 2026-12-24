/**
 * What the night sounds like. The player listens to it more than he looks: crickets that stop are the first warning,
 * a guard is heard before he is seen, and a call has to be a call and never a stray bird.
 */
import type { CampFire, CreateAudio, Frame, Herd, HorseId, MissionLayout, NightAudio, Order, RiderId, Surface, Watch } from '../core/contracts';
import type { EventBus, GameEvents } from '../core/eventBus';
import type { GenPool } from '../engine/genPool';
import { clamp, lerp, rng, smooth } from '../engine/noise';
import { HOOF_VARIANTS, STEP_VARIANTS, SURFACES, TAKES, type SoundJob, type TakeName } from './foley';
import { prepareSounds } from './samples';
import { Bag, Stage, type Layer } from './stage';

/** Seconds between two looks at the whole scene; sounds of the moment do not wait for it. */
const TICK = 0.05;
/** The four crickets: where they sit in the round, how loud, at which tension each falls silent and how long it then waits before it dares again. */
const CHIRP = [
  { pan: -0.78, level: 0.26, nerve: 0.12, wait: 13 }, { pan: 0.42, level: 0.2, nerve: 0.26, wait: 9 },
  { pan: 0.86, level: 0.24, nerve: 0.42, wait: 6 }, { pan: -0.3, level: 0.15, nerve: 0.6, wait: 4 },
] as const;
/** The three calls: which strip, how loud from one's own mouth, how much comes back off the walls. */
// PENDING KEEPER REVIEW: animal calls as raiding signals are our invention.
const CALLS: Record<Order, { take: TakeName; level: number; echo: number }> = { hold: { take: 'will', level: 0.72, echo: 0.14 }, advance: { take: 'quail', level: 0.62, echo: 0.1 }, regroup: { take: 'yips', level: 0.78, echo: 0.42 } };
/** Metres between the footfalls of a man on his round. */
const PACES = 0.74;

/** Built at the first click and kept for the session. */
class Room {
  readonly stage: Stage;
  private r = rng(1853);
  private takes = {} as Record<TakeName, Bag>; private feet = {} as Record<Surface, Bag>; private hooves = {} as Record<Surface, Bag>;
  private wind: Layer | null = null; private air: Layer | null = null; private leaves: Layer | null = null; private fire: Layer | null = null; private growl: Layer | null = null; private rumble: Layer | null = null;
  private crickets: Layer[] = [];
  /** Built one after another, a tick apart, so the first moment of the raid does not stutter. */
  private toBuild: (() => void)[];
  private last = 0; private silent = [0, 0, 0, 0];
  /** Hoof beats of the last moment, and how much of a rush they make together. */
  private beats = 0; private rush = 0;
  private heart = 0; private breath = 0; private inhale = false; private horseBreath = 0; private saddle = 0; private strain = 0; private bent = false;
  private signal = 0; private farAt = 20; private family = 0; private cry = 0; private pole = -1; private side = 1;
  private gx = [0, 0, 0, 0]; private gz = [0, 0, 0, 0]; private gone = [0, 0, 0, 0];
  private mount: HorseId | null = null;
  private herd: Herd | null = null; private watch: Watch | null = null;

  constructor(private layout: MissionLayout, muted: boolean) {
    const s = (this.stage = new Stage(muted)), { ctx } = s, bag = (n: number, job: (v: number) => SoundJob): Bag => new Bag(ctx, Array.from({ length: n }, (_, v) => job(v)), this.r);
    for (const name of Object.keys(TAKES) as TakeName[]) this.takes[name] = bag(TAKES[name].n, (v) => [name, v]);
    for (const f of SURFACES) { this.feet[f] = bag(STEP_VARIANTS, (v) => ['step', f, v]); this.hooves[f] = bag(HOOF_VARIANTS, (v) => ['hoof', f, v]); }
    this.toBuild = [
      () => {
        const noise = s.wide(['noise', 6, 21], ['noise', 6, 22]);
        this.wind = s.layer(noise, 'lowpass', 300, 0.3, s.bed);
        this.air = s.layer(noise, 'bandpass', 900, 0.5, s.bed, 0.4);
        this.rumble = s.layer(noise, 'lowpass', 150, 0.5, s.deeds, 0.7);
      },
      () => { this.leaves = s.layer(this.takes.leaves.get(0), 'highpass', 900, 0.3, s.bed); },
      () => { this.fire = s.layer(this.takes.crackle.get(0), 'lowpass', 9000, 0.3, s.bed); },
      ...CHIRP.map((c, i) => (): void => { const l = s.layer(this.takes.cricket.get(i), 'bandpass', 4600, 0.6, s.bed, this.r()); l.pan.value = c.pan; this.crickets[i] = l; }),
      () => { this.growl = s.layer(this.takes.growl.get(0), 'lowpass', 5000, 0.3, s.deeds); },
      () => s.openCanyon(),
    ];
  }

  /** Slightly different every time. */
  private vary(by: number): number { return 1 + (this.r() - 0.5) * 2 * by; }
  private get now(): number { return this.stage.ctx.currentTime; }

  // ------------------------------------------------------------------ every frame

  update(f: Frame, tension: number, herd: Herd, watch: Watch, fire: CampFire): void {
    const { stage: s, now } = this, dt = now - this.last;
    this.herd = herd; this.watch = watch; this.mount = f.player.mount;
    s.listen(f.eye.x, f.eye.z, f.forward.x, f.forward.z);
    s.present(f.dt > 0);
    if (dt < TICK) return;
    this.last = now;
    if (dt > 1) return;
    this.toBuild.shift()?.();
    s.rack.doze(dt);
    if (f.dt <= 0) return;
    this.beats *= Math.exp(-9 * dt); this.rush *= Math.exp(-3.4 * dt);
    this.bed(f, tension, fire);
    this.creatures(f, watch);
    this.self(f, tension, herd, dt);
    this.faraway(f, tension);
  }

  private bed(f: Frame, tension: number, fire: CampFire): void {
    const { stage: s, now } = this, v = clamp(f.wind.speed / 5), { gust } = f.wind;
    if (this.wind) { s.ease(this.wind.level, 0.05 + 0.15 * v + 0.1 * gust * v, 0.6); s.ease(this.wind.tone, 220 + 260 * v + 260 * gust, 0.7); }
    if (this.air) { s.ease(this.air.level, 0.012 + 0.05 * v * (0.4 + gust), 0.5); s.ease(this.air.tone, 620 + 500 * v + 620 * gust, 0.6); }
    // Leaves answer a gust a little after the wind itself, from the side it blows to.
    if (this.leaves) { s.ease(this.leaves.level, 0.6 * smooth(0.1, 0.9, v * 0.7 + gust * 0.5), 0.9); s.ease(this.leaves.pan, clamp((f.wind.z * f.forward.x - f.wind.x * f.forward.z) * 0.5, -0.5, 0.5), 1.5); }
    if (this.fire) {
      const h = s.hear(fire.x, fire.z, 7);
      s.ease(this.fire.level, 0.95 * h.gain * clamp(fire.level) * smooth(75, 45, h.d), 0.2); s.ease(this.fire.pan, h.pan, 0.12); s.ease(this.fire.tone, h.dark, 0.2);
    }
    for (let i = 0; i < CHIRP.length; i++) {
      const c = CHIRP[i], l = this.crickets[i];
      if (!l) continue;
      // The nervous ones stop first and are the last to begin again.
      if (tension > c.nerve || (f.playing && f.player.noise > 10 && i < 3)) this.silent[i] = now + c.wait * (0.8 + this.r() * 0.5);
      const on = now >= this.silent[i];
      s.ease(l.level, on ? c.level * (1 - 0.35 * v) * (0.86 + 0.14 * Math.sin(now * (0.11 + i * 0.03) + i * 2)) : 0, on ? 1.4 : 0.035);
    }
  }

  private creatures(f: Frame, watch: Watch): void {
    const { stage: s } = this, { dog } = watch;
    if (this.growl) {
      const h = s.hear(dog.pos.x, dog.pos.z, 11), on = dog.mood === 'growling';
      s.ease(this.growl.level, on ? (0.35 + 0.75 * clamp(dog.awareness)) * h.gain : 0, on ? 0.35 : 0.12); s.ease(this.growl.pan, h.pan, 0.1); s.ease(this.growl.tone, Math.min(5200, h.dark), 0.2);
    }
    if (this.rumble) s.ease(this.rumble.level, 0.75 * smooth(0.3, 2.4, this.rush), 0.12);
    // Boots on the round. Whoever listens knows where he is with his back turned.
    for (let i = 0; i < watch.sentries.length && i < 4; i++) {
      const g = watch.sentries[i], d = Math.hypot(g.pos.x - this.gx[i], g.pos.z - this.gz[i]);
      this.gx[i] = g.pos.x; this.gz[i] = g.pos.z;
      if (d > 2 || !g.active || g.mood === 'down' || g.id === 'rider1' || g.id === 'rider2') { this.gone[i] = 0; continue; }
      this.gone[i] += d;
      if (this.gone[i] < PACES) continue;
      this.gone[i] -= PACES;
      const hurry = g.mood === 'alarmed' ? 1.5 : 1;
      s.there(this.feet.dirt, g.pos.x, g.pos.z, 6.5, 1.5 * hurry * this.vary(0.12), 0.84 * this.vary(0.06));
      if (this.r() < 0.12) s.there(this.takes.creak, g.pos.x, g.pos.z, 4, 0.5, 1.2);
    }
  }

  /** One's own body: breath, heart, the string under strain, the horse between the knees. */
  private self(f: Frame, tension: number, herd: Herd, dt: number): void {
    const { stage: s, now, takes } = this, p = f.player;
    if (!f.playing) { this.bent = false; return; }
    if (p.bow === 'drawing') {
      if (!this.bent) { this.bent = true; this.strain = 0; s.own(takes.bend, 0.62, this.vary(0.05), 9000, 0.05); }
      this.strain += p.draw >= 1 ? dt : 0;
      if (this.strain > 1.5) { this.strain = 0.7; s.own(takes.creak, 0.22, 1.5 * this.vary(0.1), 8000, 0.1); }
    } else this.bent = false;

    const effort = Math.max(smooth(0.72, 0.1, p.breath), p.wounds ? 0.3 : 0);
    if (p.mount === null && effort > 0.04 && now > this.breath) {
      this.inhale = !this.inhale; this.breath = now + lerp(0.95, 0.36, effort) * this.vary(0.08);
      s.own(takes.puff, (this.inhale ? 0.16 : 0.24) * effort, (this.inhale ? 1.75 : 1.35) * this.vary(0.05), this.inhale ? 7000 : 4200);
    }
    if (p.mount !== null) {
      const h = herd.get(p.mount), blown = 1 - clamp(h.stamina);
      // At a gallop a horse can only breathe in time with its stride.
      if (now > this.horseBreath && (h.speed > 5.5 || blown > 0.5)) {
        this.horseBreath = now + (h.speed > 5.5 ? 0.44 : 0.8) * this.vary(0.05);
        s.own(takes.puff, 0.3 + 0.55 * blown, (0.78 + 0.1 * blown) * this.vary(0.06), 6000, 0.05);
      }
      if (now > this.saddle && h.speed > 0.6) { this.saddle = now + 1.6 + this.r() * 3; s.own(takes.creak, 0.3, 0.8 * this.vary(0.12), 7000, (this.r() - 0.5) * 0.3); }
    }
    const fear = smooth(0.7, 1, tension);
    if (fear > 0.02 && now > this.heart) { this.heart = now + 60 / lerp(66, 98, fear); s.own(takes.pulse, 0.34 * fear, 1, 400); }
  }

  /** Now and then a voice from the other side of the hills. Never close to a call, and never while something is wrong. */
  private faraway(f: Frame, tension: number): void {
    const { stage: s, now, takes } = this;
    if (now < this.farAt || tension > 0.3 || now - this.signal < 14) return;
    this.farAt = now + 38 + this.r() * 45;
    const family = now > this.family && this.r() < (f.playing ? 0.35 : 0.5), pan = (this.r() < 0.5 ? -1 : 1) * (0.45 + this.r() * 0.45);
    if (family) this.family = now + 150;
    s.far.gain.cancelScheduledValues(now); s.far.gain.setTargetAtTime(1, now, 0.02);
    if (family) s.play(takes.chorus.next(), 0.17, pan, 0.92 * this.vary(0.04), 1500, 0.1, 0, s.far);
    // A real owl far off, and a real poorwill, which is why a poorwill makes a good signal.
    else if (this.r() < 0.35) s.play(takes.owl.next(), 0.13, pan, this.vary(0.03), 1200, 0.2, 0, s.far);
    else s.play(takes.poorwill.next(), 0.15, pan, this.vary(0.03), 2300, 0.1, 0, s.far);
  }

  /** A call is given: everything that could be mistaken for one makes room. */
  private clearAir(): void { this.signal = this.now; const g = this.stage.far.gain; g.cancelScheduledValues(this.now); g.setTargetAtTime(0, this.now, 0.06); }

  // ------------------------------------------------------------------ moments

  step(e: GameEvents['step']): void {
    const bag = this.feet[e.surface], w = clamp(e.weight);
    if (e.who !== 'player') { this.stage.there(bag, e.x, e.z, 3.2, 0.25 + 0.7 * w, this.vary(0.08)); return; }
    this.side = -this.side;
    this.stage.own(bag, 0.16 + 0.95 * w, (1.05 - 0.1 * w) * this.vary(0.06), 5200 + 9000 * w, this.side * 0.07);
  }

  hoof(e: GameEvents['hoof']): void {
    const { stage: s } = this, mine = e.horse === this.mount, h = s.hear(e.x, e.z, 11), loud = (mine ? Math.max(0.75, h.gain) : h.gain) * clamp(e.weight);
    this.rush = Math.min(4, this.rush + loud * 0.24);
    // Two dozen legs melt into one rush: the more there are, the fewer are struck singly, and none quite on time.
    if (loud < 0.012 || (!mine && this.r() > 3.2 / (1 + this.beats))) return;
    this.beats++;
    s.play(this.hooves[e.surface].next(), loud * 1.25 * this.vary(0.15), h.pan * (mine ? 0.35 : 1), (0.98 + (e.horse % 5) * 0.03) * this.vary(0.07), h.dark, h.wait + this.r() * 0.014);
  }

  whistle(e: GameEvents['whistle']): void { const c = CALLS[e.order]; this.clearAir(); this.stage.own(this.takes[c.take], c.level, 1, 15000, 0, 0.12, c.echo); }
  /** The others answer in the same tongue, softer, each from where they are. */
  answer(e: GameEvents['whistle:answer']): void { const c = CALLS[e.order]; this.clearAir(); this.stage.there(this.takes[c.take], e.x, e.z, 26, c.level * 0.62, 0.95 + this.r() * 0.12, c.echo * 0.8); }

  work(e: GameEvents['work']): void {
    const { stage: s, takes } = this;
    if (e.what === 'hobble') { s.there(takes.blade, e.x, e.z, 5, 0.95 * this.vary(0.15), this.vary(0.08)); if (this.r() < 0.22) s.there(takes.creak, e.x, e.z, 5, 0.5, 1.3); }
    else if (e.what === 'drill') s.there(takes.slide, e.x, e.z, 5, 0.32 + 0.3 * e.k, 1.7 + 0.5 * e.k + this.vary(0.08) - 1);
    else if (e.what === 'rope') s.there(takes.creak, e.x, e.z, 5, 0.6, 1.1 * this.vary(0.1));
    else {
      // Each of the three poles is drawn, then laid down.
      const pole = Math.min(2, Math.floor(e.k * 3));
      if (pole !== this.pole) { if (pole > this.pole && this.pole >= 0) s.there(takes.knock, e.x, e.z, 9, 0.8, this.vary(0.06)); this.pole = pole; s.there(takes.slide, e.x, e.z, 7, 1, this.vary(0.08), 0, 0.12); }
      else if (this.r() < 0.4) s.there(takes.creak, e.x, e.z, 5, 0.6, 0.7 * this.vary(0.1));
    }
  }
  gateOpen(): void { const { x, z } = this.layout.corral.gate; this.pole = -1; this.stage.there(this.takes.knock, x, z, 10, 0.95, 0.95); this.stage.there(this.takes.knock, x, z, 10, 0.45, 1.06, 0, 0.17); }

  /** Something done to a horse, heard where the horse is. */
  private at(id: HorseId, take: TakeName, carry: number, level: number, rate: number, wait = 0): void { const h = this.herd?.get(id); if (h) this.stage.there(this.takes[take], h.pos.x, h.pos.z, carry, level, rate, 0, wait); }
  cut(id: HorseId): void { this.at(id, 'snap', 6, 1.1, this.vary(0.05)); this.at(id, 'puff', 6, 0.6, 0.75, 0.5); }
  mounted(id: HorseId, by: RiderId, swap: boolean): void {
    const me = by === 'player';
    this.at(id, 'thump', 7, me ? (swap ? 1.2 : 0.8) : 0.6, this.vary(0.06)); this.at(id, 'creak', 6, 0.6, 0.9, 0.08);
    if (me && swap) this.at(id, 'snort', 8, 0.7, 1.05, 0.12);
  }
  dismounted(id: HorseId): void { this.at(id, 'creak', 6, 0.5, 1); }

  snort(e: GameEvents['horse:snort']): void {
    const { takes } = this;
    if (e.alarmed) this.stage.there(takes.snort, e.x, e.z, 13, 1.25, 1.04 * this.vary(0.05), 0.05);
    else this.stage.there(this.r() < 0.35 ? takes.nicker : this.r() < 0.5 ? takes.puff : takes.snort, e.x, e.z, 8, 0.6, 0.92 * this.vary(0.06));
  }
  /** One horse screams for all of them: a second within a moment would only be noise. */
  whinny(x: number, z: number): void { if (this.now < this.cry) return; this.cry = this.now + 1.3; this.stage.there(this.takes.whinny, x, z, 30, 1.15, this.vary(0.07), 0.3); }

  loosed(power: number): void { this.stage.own(this.takes.string, 0.55 + 0.5 * power, 0.94 + 0.1 * power, 15000, 0.06); }
  landed(e: GameEvents['arrow:land']): void {
    const { stage: s, takes } = this;
    if (e.surface === 'rock' || e.surface === 'scree') { s.there(takes.clatter, e.x, e.z, 17, 1.2, this.vary(0.08), 0.12); return; }
    if (e.surface === 'water') { s.there(this.feet.water, e.x, e.z, 11, 1, 1.3); return; }
    s.there(takes.stick, e.x, e.z, 11, e.surface === 'sand' ? 0.7 : 1, this.vary(0.06));
    if (e.surface === 'brush') s.there(this.feet.brush, e.x, e.z, 10, 0.8, 1.25);
  }
  picked(): void { this.stage.own(this.takes.creak, 0.2, 1.7, 9000); }

  bark(e: GameEvents['bark']): void { this.stage.there(this.takes.bark, e.x, e.z, 27, 1.25 * this.vary(0.1), this.vary(0.05), 0.22); }
  dog(e: GameEvents['dog']): void { if (e.mood === 'cowed') this.stage.there(this.takes.yelp, e.x, e.z, 22, 1.1, 1, 0.12); }
  shout(e: GameEvents['shout']): void {
    if (e.kind === 'who') this.stage.there(this.takes.hey, e.x, e.z, 19, 1.15, this.vary(0.05), 0.06);
    else this.stage.there(this.takes.shout, e.x, e.z, 36, 1.35, this.vary(0.06), 0.42);
  }
  shot(e: GameEvents['shot']): void { this.scare(16); this.stage.there(this.takes.musket, e.x, e.z, 130, 2, this.vary(0.04), 1); }
  /** Every living thing holds its breath. */
  private scare(seconds: number): void { for (let i = 0; i < 4; i++) this.silent[i] = Math.max(this.silent[i], this.now + seconds + CHIRP[i].wait); }

  blood(e: GameEvents['blood']): void {
    const { stage: s, takes } = this;
    this.scare(20);
    for (const g of this.watch?.sentries ?? []) if (g.id === e.who) {
      const { x, z } = g.pos;
      if (e.how === 'club') s.there(takes.blow, x, z, 9, 1.1); else s.there(takes.stick, x, z, 9, 0.7, 0.8);
      s.there(takes.gasp, x, z, 9, 0.9, 0.9, 0, 0.05); s.there(takes.body, x, z, 10, 1.1, this.vary(0.05), 0, 0.42);
    }
  }
  /** Far down the road, before anything is to be seen. */
  pursuit(): void { const a = this.layout.road[0]; this.stage.there(this.takes.shout, a.x, a.z, 95, 0.8, 0.9, 0.5, 0.5); this.stage.there(this.takes.whinny, a.x, a.z, 95, 0.7, 0.95, 0.5, 1.7); }
  noise(e: GameEvents['noise']): void {
    if (e.kind === 'whinny') this.whinny(e.x, e.z);
    // The club that only hits the ground.
    else if (e.kind === 'body' && e.from === 'raiders') this.stage.there(this.takes.thump, e.x, e.z, 8, 1);
  }
  wound(): void { this.stage.own(this.takes.blow, 0.7, 0.9, 6000); this.stage.own(this.takes.gasp, 1, this.vary(0.05), 9000, 0, 0.05); }
  down(): void { this.stage.own(this.takes.body, 1.1, 0.95, 7000, 0, 0.2); }

  /** A new night: nothing of the last one goes on ringing, and the crickets are back at their posts. */
  reset(): void {
    this.silent.fill(0); this.gone.fill(0); this.beats = this.rush = this.heart = this.strain = 0; this.pole = -1; this.bent = false;
    this.farAt = this.now + 22; this.signal = this.now; this.cry = 0;
    this.stage.hush();
    for (const l of [this.growl, this.rumble]) if (l) this.stage.ease(l.level, 0, 0.05);
  }
}

class Night implements NightAudio {
  muted = false;
  private room: Room | null = null; private refused = false;

  constructor(bus: EventBus, private pool: GenPool, private layout: MissionLayout) {
    const on = <K extends keyof GameEvents>(type: K, fn: (room: Room, e: GameEvents[K]) => void): void => { bus.on(type, (e) => { if (this.room) fn(this.room, e); }); };
    on('step', (m, e) => m.step(e)); on('hoof', (m, e) => m.hoof(e));
    on('whistle', (m, e) => m.whistle(e)); on('whistle:answer', (m, e) => m.answer(e));
    on('work', (m, e) => m.work(e)); on('gate:open', (m) => m.gateOpen()); on('hobble:cut', (m, e) => m.cut(e.horse));
    on('mount', (m, e) => m.mounted(e.horse, e.by, e.swap)); on('dismount', (m, e) => m.dismounted(e.horse));
    on('horse:snort', (m, e) => m.snort(e)); on('horse:spook', (m, e) => m.whinny(e.x, e.z));
    on('arrow:loose', (m, e) => m.loosed(e.power)); on('arrow:land', (m, e) => m.landed(e)); on('arrow:pick', (m) => m.picked());
    on('bark', (m, e) => m.bark(e)); on('dog', (m, e) => m.dog(e)); on('shout', (m, e) => m.shout(e)); on('shot', (m, e) => m.shot(e));
    on('blood', (m, e) => m.blood(e)); on('pursuit', (m) => m.pursuit()); on('noise', (m, e) => m.noise(e));
    on('wound', (m) => m.wound()); on('player:down', (m) => m.down());
    document.addEventListener('visibilitychange', () => this.room?.stage.sleep(document.hidden));
  }

  prepare(): Promise<void> { return prepareSounds(this.pool); }

  unlock(): void {
    if (this.room) { this.room.stage.wake(); return; }
    if (this.refused) return;
    // A machine without sound still gets the night, only silent.
    try { this.room = new Room(this.layout, this.muted); } catch (e) { this.refused = true; console.warn('The night stays silent.', e); }
  }

  update(f: Frame, tension: number, herd: Herd, watch: Watch, fire: CampFire): void { this.room?.update(f, tension, herd, watch, fire); }
  setMuted(m: boolean): void { this.muted = m; this.room?.stage.mute(m); }
  reset(): void { this.room?.reset(); }
}

export const createAudio: CreateAudio = (bus, pool, layout) => new Night(bus, pool, layout);
