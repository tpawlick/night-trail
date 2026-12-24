import { clamp } from '../engine/noise';

/** Counts every node it hands out and takes it apart when its last sound has ended, so nothing leaks. */
export class Rack {
  /** Nodes alive right now. A test can assert that this stays bounded. */
  nodes = 0;
  /** One-shot sounds still ringing. */
  ringing = 0;
  private last = new WeakMap<AudioParam, number>();

  constructor(readonly ctx: BaseAudioContext) {}

  private own<T extends AudioNode>(n: T): T { this.nodes++; return n; }

  gain(v = 0): GainNode { const g = this.own(this.ctx.createGain()); g.gain.value = v; return g; }

  filter(type: BiquadFilterType, hz: number, q = 0.7, db = 0): BiquadFilterNode {
    const f = this.own(this.ctx.createBiquadFilter());
    f.type = type; f.frequency.value = hz; f.Q.value = q; f.gain.value = db;
    // Worked out afresh every 128 samples instead of every one. Unheard, and it took the sound thread from half a processor core to a fraction.
    for (const p of [f.frequency, f.Q, f.gain, f.detune]) p.automationRate = 'k-rate';
    return f;
  }

  pan(v = 0): StereoPannerNode { const p = this.own(this.ctx.createStereoPanner()); p.pan.value = clamp(v, -1, 1); return p; }

  delay(seconds: number, max = 2): DelayNode { const d = this.own(this.ctx.createDelay(max)); d.delayTime.value = seconds; return d; }

  osc(wave: OscillatorType | PeriodicWave, hz: number): OscillatorNode {
    const o = this.own(this.ctx.createOscillator());
    if (wave instanceof PeriodicWave) o.setPeriodicWave(wave); else o.type = wave;
    o.frequency.value = hz;
    return o;
  }

  sample(buffer: AudioBuffer, loop = false, rate = 1): AudioBufferSourceNode {
    const s = this.own(this.ctx.createBufferSource());
    s.buffer = buffer; s.loop = loop; s.playbackRate.value = rate;
    return s;
  }

  convolver(ir: AudioBuffer): ConvolverNode { const c = this.own(this.ctx.createConvolver()); c.buffer = ir; return c; }

  /** Everything in `nodes` is taken apart once `last` has stopped. */
  retire(last: AudioScheduledSourceNode, nodes: readonly AudioNode[]): void {
    this.ringing++;
    last.onended = () => { this.ringing--; for (const n of nodes) { n.disconnect(); this.nodes--; } last.onended = null; };
  }

  private naps = new Map<AudioParam, { from: AudioNode; to: AudioNode; quiet: number; asleep: boolean }>();
  /** `from` is unplugged from `to` whenever `level` has been silent for a while, so a layer nobody hears costs nothing. */
  nap(level: AudioParam, from: AudioNode, to: AudioNode): void { this.naps.set(level, { from, to, quiet: 0, asleep: false }); }
  /** Call about twenty times a second with the time passed. */
  doze(dt: number): void {
    for (const [p, n] of this.naps) {
      const heard = (this.last.get(p) ?? 0) > 1e-4;
      if (heard) { n.quiet = 0; if (n.asleep) { n.from.connect(n.to); n.asleep = false; } }
      else if (!n.asleep && (n.quiet += dt) > 2.5) { n.from.disconnect(n.to); n.asleep = true; }
    }
  }
  /** Layers unplugged right now, for tests. */
  get napping(): number { let k = 0; for (const n of this.naps.values()) if (n.asleep) k++; return k; }

  /** Glide a parameter, but only when the goal really moved: automation events are not free. */
  ease(p: AudioParam, v: number, seconds = 0.12): void {
    const was = this.last.get(p);
    if (was !== undefined && Math.abs(v - was) <= Math.max(1e-4, Math.abs(was) * 0.006)) return;
    this.last.set(p, v);
    p.setTargetAtTime(v, this.ctx.currentTime, seconds);
  }
}

export const chain = (...n: AudioNode[]): AudioNode => { for (let i = 1; i < n.length; i++) n[i - 1].connect(n[i]); return n[n.length - 1]; };
export const cents = (c: number): number => 2 ** (c / 1200);
