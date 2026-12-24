/**
 * One horse as a moving body: weight, wind, footing and the good sense not to run into things. It is told which way and
 * how fast; who tells it (herd, rider, pursuer) is not its business.
 */
import { Vector3 } from 'three/webgpu';
import type { BuildContext, Surface } from '../core/contracts';
import { LOUD } from '../core/senses';
import type { Ground } from '../core/terrainQuery';
import { angleDelta, clamp, damp, lerp, smooth } from '../engine/noise';
import { BeastBody, makeHide, type Coat, type Shapes, type TackName } from './beastBody';
import { BeastRig } from './beastRig';
import type { BeastLod } from './beasts';

export interface Nature {
  coat: Coat;
  /** 0 stocky .. 1 light; and size against 1.42 m at the withers. */
  build: 0 | 1; scale: number;
  /** Best speed on the flat, m/s, and seconds a fresh one holds it under a rider. */
  top: number; wind: number;
  /** How easily it takes fright: 0.5 steady .. 1.5 all nerves. Trust it begins the night with. */
  nerve: number; trust: number;
}
/** All the weight of a horse in a few numbers. */
export const RUN = {
  walk: 1.75, trot: 4, spent: 3.4,
  /** m/s²: from a walk into a gallop in about 1.6 s; pulled up from one in about ten metres. */
  accel: 5.3, brake: 5.6,
  /** Radians a second it can turn, standing and at full gallop. */
  turnSlow: 2.7, turnFast: 1.08,
  /** Seconds until a blown horse is fresh again: standing or walking, trotting. */
  restSlow: 36, restTrot: 75,
};
const HALF = 0.5, GIRTH = 0.4;
/** Offsets from the wanted course a horse considers when something is in the way. */
const TRY = [0.28, 0.55, 0.85, 1.2, 1.65, 2.2];
const P = { x: 0, z: 0 };

export class Steed {
  readonly pos = new Vector3();
  yaw = 0; speed = 0; stamina = 1;
  /** Metres its hooves carry right now. */
  noise = 0;
  /** Rise per metre ahead, and what is underfoot. */
  grade = 0; surface: Surface = 'dirt';
  /** Metres of open ground straight ahead, as far as it looked. */
  gap = 9;
  /** Pushes from neighbours, spent at the next step. */
  nx = 0; nz = 0;
  /** Blown: only a labouring trot until it has some wind back. */
  blown = false;
  readonly rig: BeastRig; readonly body: BeastBody;
  private ground: Ground;
  private turn = 0; private plan = 0; private bend = 0; private side = 1; private feel = 0; private trip = 3; private idle = 0;

  constructor(private ctx: BuildContext, readonly nature: Nature, shapes: Shapes, tack: readonly TackName[], private beat: number) {
    this.ground = ctx.ground;
    this.rig = new BeastRig('horse', nature.scale, ctx.ground, beat);
    this.body = new BeastBody(this.rig, shapes, makeHide(nature.coat), ctx.textures.noise, tack);
    ctx.root.add(this.rig.root);
  }

  place(x: number, z: number, yaw: number): void {
    this.pos.set(x, this.ground.height(x, z), z); this.yaw = angleDelta(0, yaw); this.speed = this.noise = this.turn = this.bend = this.nx = this.nz = 0;
    this.gap = 9; this.idle = 0; this.surface = this.ground.surface(x, z); this.grade = this.ground.grade(x, z, yaw);
    this.rig.place(x, this.pos.y, z, this.yaw);
  }

  // ------------------------------------------------------------------ looking ahead

  /** Metres it could go along `yaw` before wall, rock or a slope no horse takes, up to `reach`. */
  clear(yaw: number, reach: number, wide = GIRTH): number {
    const { ground, pos } = this, dx = -Math.sin(yaw), dz = Math.cos(yaw), step = 0.85;
    let h = pos.y;
    for (let d = 1; d <= reach; d += step) {
      const x = pos.x + dx * d, z = pos.z + dz * d, y = ground.height(x, z), rise = (y - h) / (d === 1 ? 1 : step);
      if (rise > 0.95 || rise < -1.25 || ground.blocked(x, y + 0.48, z, wide)) return d - step;
      h = y;
    }
    return reach;
  }
  /** Is the way to a place open? */
  open(x: number, z: number): boolean {
    const dx = x - this.pos.x, dz = z - this.pos.z, d = Math.hypot(dx, dz);
    return d < 1.2 || this.clear(Math.atan2(-dx, dz), d) >= d - 0.9;
  }

  /** The course nearest to `want` that is not blocked. Thinks a few times a second and holds to one side round an obstacle. */
  steer(dt: number, want: number, most = 2.2): number {
    if ((this.plan -= dt) <= 0) {
      this.plan = 0.09 + 0.03 * (this.beat % 1);
      const reach = 2.2 + this.speed * 0.75, straight = this.clear(want, reach);
      if (straight >= reach) this.bend = 0;
      else {
        let best = straight / reach + (this.bend === 0 ? 0.06 : 0), bend = 0;
        for (const off of TRY) {
          if (off > most) break;
          for (let k = 0; k < 2; k++) {
            const b = off * (k ? -this.side : this.side), score = this.clear(want + b, reach) / reach - off * 0.2 - (k ? 0.07 : 0);
            if (score > best) { best = score; bend = b; }
          }
          if (best > 1 - off * 0.2 - 0.08) break;
        }
        this.bend = bend;
        if (bend) this.side = Math.sign(bend);
      }
      this.gap = this.clear(this.yaw, 1.6 + this.speed * 1.05, 0.3);
    }
    return want + this.bend;
  }
  /** Try the other way round next time. */
  otherSide(): void { this.side = -this.side; this.plan = 0; }

  // ------------------------------------------------------------------ moving

  /** One step toward a course and a pace. `load` 1 under a rider, less without. */
  step(dt: number, wantYaw: number, wantSpeed: number, load: number): void {
    if (dt <= 0) return;
    const { ground, pos, nature } = this, d = angleDelta(this.yaw, wantYaw);

    // ---------------------------------------------------------------- course
    const most = lerp(RUN.turnSlow, RUN.turnFast, smooth(0.8, 9, this.speed));
    this.turn = damp(this.turn, clamp(d * 3.6, -most, most), 8, dt);
    this.yaw = angleDelta(0, this.yaw + this.turn * dt);

    // ---------------------------------------------------------------- pace
    const g = (this.grade = damp(this.grade, clamp(ground.grade(pos.x, pos.z, this.yaw, 1), -1, 1.4), 10, dt));
    const fresh = this.blown ? RUN.spent : nature.top * lerp(0.84, 1, smooth(0.02, 0.4, this.stamina)) * (load < 1 ? 1.05 : 1);
    let v = Math.min(wantSpeed, fresh);
    v *= g > 0 ? 1 / (1 + 0.95 * g) : 1 - 0.35 * smooth(0.22, 0.8, -g);
    if (this.surface === 'scree') v *= 0.86; else if (this.surface === 'sand' && v > 5) v *= 0.95; else if (this.surface === 'water') v *= 0.88;
    // Hard turns are not made at a gallop, and no horse runs into a rock it can see.
    v *= 1 - 0.55 * smooth(0.6, 2.2, Math.abs(d)) * smooth(2, 6, this.speed);
    v = Math.min(v, Math.sqrt(2 * RUN.brake * Math.max(0, this.gap - 0.75)) + (this.gap > 0.9 ? 0.5 : 0));
    this.speed += clamp(v - this.speed, -RUN.brake * (this.gap < 3 ? 1.6 : 1) * dt, RUN.accel * (this.speed < 2 ? 0.6 : 1) * dt);
    if (this.speed < 0.02) this.speed = 0;

    // ---------------------------------------------------------------- ground covered
    const fx = -Math.sin(this.yaw), fz = Math.cos(this.yaw), x0 = pos.x, z0 = pos.z, y0 = pos.y;
    let x = x0 + fx * this.speed * dt + this.nx, z = z0 + fz * this.speed * dt + this.nz;
    this.nx = this.nz = 0;
    // Chest and rump each keep out of walls; a chest that is pushed aside turns the horse along the wall.
    P.x = x + fx * HALF; P.z = z + fz * HALF;
    const hitF = ground.resolve(P, y0, GIRTH, 0.5), ax = P.x - x - fx * HALF, az = P.z - z - fz * HALF;
    P.x = x - fx * HALF; P.z = z - fz * HALF;
    const hitR = ground.resolve(P, y0, GIRTH, 0.5), bx = P.x - x + fx * HALF, bz = P.z - z + fz * HALF;
    if (hitF || hitR) {
      x += hitF && hitR ? (ax + bx) / 2 : (ax + bx) * 0.7; z += hitF && hitR ? (az + bz) / 2 : (az + bz) * 0.7;
      const across = -(ax - bx) * fz - (az - bz) * fx;
      this.yaw = angleDelta(0, this.yaw + clamp(across * 0.6, -2.5 * dt, 2.5 * dt));
      const lost = -(ax * fx + az * fz) / dt;
      if (lost > 0) this.speed = Math.max(0, this.speed - Math.min(lost, this.speed * 8 * dt));
    }
    const { bounds: b } = this.ctx.layout;
    x = clamp(x, b.minX + 4, b.maxX - 4); z = clamp(z, b.minZ + 4, b.maxZ - 4);
    const y = ground.height(x, z), run = Math.hypot(x - x0, z - z0);
    if (run > 1e-4 && (y - y0) / run > 1.25 && ground.grade(x, z, this.yaw, 0.8) > 0.95) { this.speed *= Math.exp(-9 * dt); } else pos.set(x, y, z);

    // ---------------------------------------------------------------- wind
    if (this.speed > 6) this.stamina -= (dt / nature.wind) * (this.speed / nature.top) ** 2 * (1 + 2.7 * Math.max(0, g)) * load;
    else this.stamina += dt / (this.speed > 2.4 ? RUN.restTrot : RUN.restSlow);
    this.stamina = clamp(this.stamina);
    if (this.stamina <= 0.005) this.blown = true; else if (this.stamina > 0.2) this.blown = false;
    if (this.blown && this.speed > 2.2 && (this.trip -= dt) < 0) { this.trip = 3.5 + (this.beat * 7) % 3; this.rig.stumble(); this.speed *= 0.75; }

    if ((this.feel -= dt) <= 0) { this.feel = 0.16; this.surface = ground.surface(pos.x, pos.z); }
    const s = this.speed, loud = s < 0.15 ? 0 : s < 2.2 ? lerp(4, 7.5, s / 2.2) : s < 4.6 ? lerp(8, 15, (s - 2.2) / 2.4) : lerp(17, 45, clamp((s - 4.6) / 5));
    this.noise = loud * lerp(1, LOUD[this.surface], 0.65);
  }

  // ------------------------------------------------------------------ showing itself

  /** Trunk now; `legs` may come later in the frame. */
  trunk(dt: number): void { this.rig.trunk(dt, this.pos.x, this.pos.y, this.pos.z, this.yaw, this.speed); }

  /** Whole body, every frame when `close`, else every third; far away nobody sees the difference. */
  solve(dt: number, frame: number, close: boolean): void {
    this.idle += dt;
    if (!close && (frame + Math.floor(this.beat)) % 3) { this.rig.root.position.copy(this.pos); this.rig.root.rotation.y = -this.yaw; return; }
    this.trunk(this.idle); this.rig.legs(this.idle); this.idle = 0;
  }
  /** Called when the rider's step has already moved the trunk this frame. */
  finish(dt: number): void { this.rig.legs(dt); this.idle = 0; }

  /** Ribs, sweat and streaming hair for the material. */
  dress(dt: number, lod: BeastLod | null): void {
    const { live } = this.body.hide;
    live.x = this.rig.breath; live.y = damp(live.y, smooth(2.5, 10, this.speed), 3, dt); live.w = damp(live.w, clamp(1.1 - this.stamina * 1.2), 0.25, dt);
    this.rig.want.blow = clamp(1.05 - this.stamina);
    this.body.show(lod);
  }
  /** Fresh, dry and calm for a new night. */
  freshen(): void { this.stamina = 1; this.blown = false; this.trip = 3; this.body.hide.live.w = this.body.hide.live.y = 0; }
}
