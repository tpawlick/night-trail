/** Fire with a hand drill, as a game of rhythm. Pure rules: palms roll the stick to and fro and creep down it; the hole grows hot; then the ember wants breath, but not too much. */
import { clamp } from '../engine/noise';

export const DRILL = {
  /** Warmth one good stroke brings, how fast it is lost, and how far the hands slip down with each. */
  stroke: 0.036, cool: 0.045, slip: 0.05,
  /** Seconds between strokes: quicker than the first only wears the hands down, slower than the second lets it cool. */
  quick: 0.13, slow: 0.62,
  /** Seconds to bring the hands back up. */
  raise: 0.4,
  /** The glow of the ember: how fast breath feeds it and rest dulls it, the band that kindles, seconds in it until the tinder takes. */
  feed: 0.72, dull: 0.4, low: 0.5, high: 0.86, kindle: 2.4,
};
export type Phase = 'drill' | 'ember' | 'lit';

export class FireDrill {
  phase: Phase = 'drill';
  /** 0..1 heat in the hole, height of the hands on the stick, which hand is ahead (0..1). */
  heat = 0; hands = 1; swing = 0.5;
  /** The ember: how bright it glows, and how far the tinder has caught. */
  glow = 0.45; caught = 0;
  /** Set for a moment when it went wrong: 'scattered' by too much breath, 'died' for lack of it. */
  fault: '' | 'scattered' | 'died' = '';
  turning = 0;
  private side = 0; private since = 9; private rising = 0; private was = [false, false];

  reset(): void { this.phase = 'drill'; this.heat = this.caught = this.side = this.rising = this.turning = 0; this.hands = 1; this.swing = 0.5; this.glow = 0.45; this.since = 9; this.fault = ''; }

  update(dt: number, left: boolean, right: boolean, up: boolean, breath: boolean): void {
    this.since += dt; this.turning = Math.max(0, this.turning - dt * 3);
    if (this.phase === 'drill') this.drill(dt, left, right, up); else if (this.phase === 'ember') this.ember(dt, breath);
    this.was[0] = left; this.was[1] = right;
  }
  private drill(dt: number, left: boolean, right: boolean, up: boolean): void {
    const D = DRILL;
    this.heat = Math.max(0, this.heat - D.cool * dt * (this.since > D.slow ? 1.8 : 1));
    if (this.rising > 0 || (up && this.hands < 0.97)) { this.rising = up || this.rising > 0 ? 1 : 0; this.hands = Math.min(1, this.hands + dt / D.raise); if (this.hands >= 1) this.rising = 0; return; }
    const s = left && !this.was[0] ? -1 : right && !this.was[1] ? 1 : 0;
    if (s && s !== this.side) {
      // Hands at the foot of the stick turn nothing.
      const good = this.since < D.quick ? 0.3 : this.since > D.slow ? 0.7 : 1, low = this.hands < 0.04;
      if (!low) { this.heat = clamp(this.heat + D.stroke * good); this.turning = 1; }
      this.hands = Math.max(0, this.hands - D.slip * (good < 0.5 ? 2 : 1)); this.side = s; this.since = 0;
    }
    this.swing += ((this.side < 0 ? 0 : this.side > 0 ? 1 : 0.5) - this.swing) * (1 - Math.exp(-22 * dt));
    if (this.heat >= 1) { this.phase = 'ember'; this.glow = 0.45; this.caught = 0; this.fault = ''; }
  }
  private ember(dt: number, breath: boolean): void {
    const D = DRILL;
    this.glow += (breath ? D.feed : -D.dull) * dt;
    if (this.glow > D.low && this.glow < D.high) this.caught = Math.min(1, this.caught + dt / D.kindle);
    if (this.glow >= 1) { this.fault = 'scattered'; this.back(0.62); } else if (this.glow <= 0.04) { this.fault = 'died'; this.back(0.55); } else if (this.caught >= 1) this.phase = 'lit';
  }
  private back(heat: number): void { this.phase = 'drill'; this.heat = heat; this.hands = 1; this.side = 0; }
}
