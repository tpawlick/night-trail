/** Where strips become sound: one audio context, a listener with a place and a heading, layers that never end, and one limiter over it all. */
import { clamp, lerp, smooth, type Rng } from '../engine/noise';
import { Canyon } from './canyon';
import type { SoundJob } from './foley';
import { Rack, chain } from './rack';
import { RATE, sound } from './samples';

/** One-shot sounds at the same time: faint ones stop being added first. */
const CROWD = { faint: 40, loud: 56 };
/** Metres a second. A shot across the basin is seen before it is heard. */
const SOUND = 340;

const strip = (ctx: BaseAudioContext, job: SoundJob): AudioBuffer => { const d = sound(job, RATE), b = ctx.createBuffer(1, d.length, RATE); b.copyToChannel(d, 0); return b; };

/** Variants of one sound, never the same twice in a row. Each becomes a buffer when it is first wanted. */
export class Bag {
  private made: (AudioBuffer | null)[]; private last = -1;
  constructor(private ctx: BaseAudioContext, private jobs: readonly SoundJob[], private r: Rng) { this.made = jobs.map(() => null); }
  get(i: number): AudioBuffer { return (this.made[i] ??= strip(this.ctx, this.jobs[i])); }
  next(): AudioBuffer {
    const n = this.jobs.length;
    this.last = n > 1 ? (this.last + 1 + Math.floor(this.r() * (n - 1))) % n : 0;
    return this.get(this.last);
  }
}

/** Something that is always there; its parameters are only ever eased. */
export interface Layer { level: AudioParam; tone: AudioParam; pan: AudioParam }
/** How a place sounds from here. */
export interface Heard { gain: number; pan: number; dark: number; wait: number; d: number }

export class Stage {
  readonly ctx: AudioContext;
  readonly rack: Rack;
  /** Wind, leaves, crickets, fire. */
  readonly bed: GainNode;
  /** Everything somebody or something does. */
  readonly deeds: GainNode;
  /** Voices from far away that must never be taken for a signal: turned down the moment one is given. */
  readonly far: GainNode;
  private canyon: Canyon | null = null;
  private duck: GainNode; private master: GainNode; private echo: GainNode;
  private ex = 0; private ez = 0; private fx = 0; private fz = 1;
  private readonly S: Heard = { gain: 0, pan: 0, dark: 18000, wait: 0, d: 0 };

  constructor(muted: boolean) {
    let ctx: AudioContext;
    // One rate for strips and context saves resampling; a device that will not have it gets its own.
    try { ctx = new AudioContext({ sampleRate: RATE, latencyHint: 'interactive' }); } catch { ctx = new AudioContext(); }
    this.ctx = ctx;
    const rack = (this.rack = new Rack(ctx)), limit = ctx.createDynamicsCompressor();
    limit.threshold.value = -9; limit.knee.value = 5; limit.ratio.value = 14; limit.attack.value = 0.002; limit.release.value = 0.2;
    this.bed = rack.gain(1); this.deeds = rack.gain(1); this.far = rack.gain(1); this.echo = rack.gain(0.8);
    this.duck = rack.gain(0); this.master = rack.gain(muted ? 0 : 1);
    this.bed.connect(limit); this.deeds.connect(limit); this.echo.connect(limit); this.far.connect(this.bed);
    chain(limit, this.duck, this.master, ctx.destination);
    this.wake();
  }

  wake(): void { if (this.ctx.state === 'suspended' && !document.hidden) this.ctx.resume().catch(() => { /* the next key tries again */ }); }
  sleep(on: boolean): void { if (on) this.ctx.suspend().catch(() => { /* already gone */ }); else this.wake(); }
  mute(m: boolean): void { this.master.gain.setTargetAtTime(m ? 0 : 1, this.ctx.currentTime, 0.05); }
  /** `on` false: the menu is open, and the night draws back behind it. */
  present(on: boolean): void { this.rack.ease(this.duck.gain, on ? 1 : 0.05, on ? 0.25 : 0.18); }
  /** The echo is the one costly thing to set up, so it is built apart from the rest. */
  openCanyon(): void { this.canyon ??= new Canyon(this.rack, this.echo); }
  /** Cut short whatever is still ringing from the night before. */
  hush(): void {
    const t = this.ctx.currentTime;
    for (const g of [this.deeds.gain, this.echo.gain]) { const v = g === this.deeds.gain ? 1 : 0.8; g.cancelScheduledValues(t); g.setTargetAtTime(0, t, 0.03); g.setTargetAtTime(v, t + 0.7, 0.12); }
  }

  /** Where the listener stands and looks: `fx, fz` is a flat unit vector. */
  listen(x: number, z: number, fx: number, fz: number): void { this.ex = x; this.ez = z; this.fx = fx; this.fz = fz; }

  /** `carry` is the distance at which half is left. Far things lose their edge to the air, things behind a little to one's own head. */
  hear(x: number, z: number, carry: number): Heard {
    const { S } = this, dx = x - this.ex, dz = z - this.ez, d = Math.hypot(dx, dz), i = 1 / Math.max(0.01, d), side = (dz * this.fx - dx * this.fz) * i, front = (dx * this.fx + dz * this.fz) * i;
    S.d = d; S.gain = 1 / (1 + (d / carry) ** 1.6);
    S.pan = clamp(side * 0.86 * smooth(0.4, 3, d), -1, 1);
    S.dark = clamp((17500 / (1 + d / 32)) * lerp(0.62, 1, smooth(-0.9, 0.3, front)), 260, 17500);
    S.wait = d > 10 ? d / SOUND : 0;
    return S;
  }

  /** `echo` 0..1 goes out to the canyon walls and comes back. */
  play(b: AudioBuffer, level: number, pan: number, rate: number, dark: number, wait = 0, echo = 0, out: AudioNode = this.deeds): void {
    const { ctx, rack } = this;
    // Written so that a place that is not a number is not played either.
    if (!(level > 0.0015) || ctx.state !== 'running' || rack.ringing > (level > 0.25 ? CROWD.loud : CROWD.faint)) return;
    const src = rack.sample(b, false, clamp(rate, 0.25, 4)), tone = rack.filter('lowpass', clamp(dark, 200, 17500), 0.4), g = rack.gain(Math.min(level, 2.4)), p = rack.pan(pan), nodes: AudioNode[] = [src, tone, g, p];
    chain(src, tone, g, p, out);
    if (echo > 0.01 && this.canyon) { const send = rack.gain(Math.min(1, echo)); chain(g, send, this.canyon.call); nodes.push(send); }
    rack.retire(src, nodes);
    src.start(ctx.currentTime + Math.max(0, wait));
  }
  /** Out there, at `x, z`. */
  there(b: Bag, x: number, z: number, carry: number, level: number, rate = 1, echo = 0, wait = 0): void {
    const s = this.hear(x, z, carry);
    this.play(b.next(), level * s.gain, s.pan, rate, s.dark, s.wait + wait, echo);
  }
  /** One's own hands, feet and breath: close, dry, in the middle. */
  own(b: Bag, level: number, rate = 1, dark = 14000, pan = 0, wait = 0, echo = 0): void { this.play(b.next(), level, pan, rate, dark, wait, echo); }

  /** Starts silent and somewhere inside its strip. Unplugged while nobody hears it. */
  layer(b: AudioBuffer, type: BiquadFilterType, hz: number, q: number, out: AudioNode, from = 0): Layer {
    const { rack } = this, src = rack.sample(b, true), tone = rack.filter(type, hz, q), g = rack.gain(0), pan = rack.pan(0);
    chain(src, tone, g, pan, out);
    src.start(0, clamp(from) * b.duration);
    rack.nap(g.gain, src, tone);
    return { level: g.gain, tone: tone.frequency, pan: pan.pan };
  }
  /** Two strips side by side, for beds that should have width. */
  wide(a: SoundJob, b: SoundJob): AudioBuffer {
    const l = sound(a, RATE), r = sound(b, RATE), buffer = this.ctx.createBuffer(2, Math.min(l.length, r.length), RATE);
    buffer.copyToChannel(l.subarray(0, buffer.length), 0); buffer.copyToChannel(r.subarray(0, buffer.length), 1);
    return buffer;
  }
  ease(p: AudioParam, v: number, seconds: number): void { if (Number.isFinite(v)) this.rack.ease(p, v, seconds); }
}
