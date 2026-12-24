import { chain, type Rack } from './rack';
import { sound } from './samples';

/** One shared echo: clear repeats off far walls, a damped loop between them, and a long soft wash. */
export class Canyon {
  /** Full echo, for whatever is loud enough to reach the walls: a shot, a shout, a coyote. */
  readonly call: GainNode;
  /** Wash and one soft repeat, for quieter things that still belong to a wide place. */
  readonly wash: GainNode;

  constructor(rack: Rack, out: AudioNode) {
    const { ctx } = rack, rate = ctx.sampleRate;
    this.call = rack.gain(1);
    this.wash = rack.gain(1);
    // The echo's strip has to be at the context's own rate, or the convolver refuses it.
    const left = sound(['canyon', 3.4, 11], rate), right = sound(['canyon', 3.4, 12], rate), ir = ctx.createBuffer(2, Math.min(left.length, right.length), rate);
    ir.copyToChannel(left, 0); ir.copyToChannel(right, 1);
    chain(this.wash, rack.convolver(ir), rack.gain(0.9), out);
    chain(this.wash, rack.delay(0.56), rack.filter('lowpass', 1900, 0.3), rack.gain(0.2), rack.pan(0.35), out);

    const damp = rack.filter('lowpass', 2400, 0.4);
    this.call.connect(damp);
    this.call.connect(this.wash);
    for (const [t, g, p] of [[0.41, 0.42, -0.55], [0.73, 0.3, 0.6], [1.19, 0.2, -0.3], [1.86, 0.13, 0.4]]) chain(damp, rack.delay(t), rack.gain(g), rack.pan(p), out);
    // Each pass round the loop loses its edge, as sound does between two rock faces.
    const loop = rack.delay(0.97), dull = rack.filter('lowpass', 1250, 0.3), thin = rack.filter('highpass', 170, 0.3), keep = rack.gain(0.44);
    chain(damp, loop, dull, thin, keep, loop);
    chain(keep, rack.gain(0.36), out);
  }
}
