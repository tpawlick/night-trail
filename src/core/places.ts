/** Two countries, one at a time. Everybody holds on to these for good and is answered by whichever country the raiders are in. */
import { Vector3 } from 'three/webgpu';
import type { CampFire, Dog, Frame, GateHandle, NightPlan, QualityPreset, Sentry, Watch, World } from './contracts';

export class Here implements World {
  constructor(public now: World) {}
  get gate(): GateHandle { return this.now.gate; }
  get fire(): CampFire { return this.now.fire; }
  update(f: Frame): void { this.now.update(f); }
  reset(n: NightPlan): void { this.now.reset(n); }
  setQuality(q: QualityPreset): void { this.now.setQuality?.(q); }
}
/** Nobody there at all. */
export const NOBODY: Watch = {
  sentries: [], dog: { pos: new Vector3(0, -900, -9000), yaw: 0, mood: 'asleep', awareness: 0 },
  raiseAlarm() {}, callPursuit() {}, within: () => null, strike() {}, hit: () => null, update() {}, reset() {},
};
export class Eyes implements Watch {
  constructor(public now: Watch) {}
  get sentries(): readonly Sentry[] { return this.now.sentries; }
  get dog(): Dog { return this.now.dog; }
  raiseAlarm(cause: string): void { this.now.raiseAlarm(cause); }
  callPursuit(blood: boolean): void { this.now.callPursuit(blood); }
  within(x: number, z: number, yaw: number, reach: number): Sentry | null { return this.now.within(x, z, yaw, reach); }
  strike(s: Sentry, how?: 'club' | 'arrow'): void { this.now.strike(s, how); }
  hit(ax: number, ay: number, az: number, bx: number, by: number, bz: number): Sentry | 'dog' | null { return this.now.hit(ax, ay, az, bx, by, bz); }
  update(f: Frame): void { this.now.update(f); }
  reset(n: NightPlan): void { this.now.reset(n); }
  setQuality(q: QualityPreset): void { this.now.setQuality?.(q); }
}
