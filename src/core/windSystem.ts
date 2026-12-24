/** One wind for grass, sparks, smoke and noses alike. Cold air drains down the canyon at night, veering slowly. */
import { clamp, smooth } from '../engine/noise';
import { env } from '../engine/env';
import type { NightPlan, WindState } from './contracts';

export class Wind implements WindState {
  yaw = Math.PI; x = 0; z = -1; speed = 2; gust = 0;
  private base = Math.PI; private mean = 2; private phase = 0;

  reset(n: NightPlan): void { this.base = n.windYaw; this.mean = n.windSpeed; this.phase = (n.seed % 97) * 1.7; this.update(0); }

  update(t: number): void {
    const q = t + this.phase;
    // Layered slow sines: the same second of the same night always feels the same.
    this.yaw = this.base + 0.24 * Math.sin(q * 0.021) + 0.12 * Math.sin(q * 0.067 + 1.3) + 0.05 * Math.sin(q * 0.31);
    const g = 0.5 + 0.5 * Math.sin(q * 0.23 + 1.7 * Math.sin(q * 0.071));
    this.gust = clamp(smooth(0.3, 1, g));
    // Now and then the air stands still for a breath: the moment to move.
    const lull = smooth(0.86, 0.97, 0.5 + 0.5 * Math.sin(q * 0.083 + 2.1));
    this.speed = this.mean * (0.72 + 0.62 * this.gust) * (1 - 0.82 * lull);
    this.x = -Math.sin(this.yaw); this.z = Math.cos(this.yaw);
    env.wind.value.set(this.x, this.z);
    env.gust.value = this.speed / 5;
  }
}
