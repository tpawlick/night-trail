/**
 * Everyone but the player, seen from outside: a body that follows whoever walks or rides it, turns its head, warms its
 * hands, raises a gun from the saddle, and costs less the further off it is.
 */
import type { BuildContext, Frame, Herd, PlayerState, Seat } from '../core/contracts';
import { clamp, damp, lerp, smooth } from '../engine/noise';
import { Human, P, humanMaterial, person, strideFor, type PersonKind, type Pose, type PoseName, type PropName } from '../kit/human/Human';
import type { Lod } from '../kit/human/sculpt';
import type { Foot } from './foot';

const pull = (p: Pose, i: number, x: number, y: number, z: number, k: number): void => { p[i] = lerp(p[i], x, k); p[i + 1] = lerp(p[i + 1], y, k); p[i + 2] = lerp(p[i + 2], z, k); };

export class Figure {
  /** Radians the head turns to the right and bows, beyond what the pose does by itself. */
  look = 0; bow = 0;
  /** 0..1 a hand held out to the fire. */
  warm = 0;
  /** 0..1 a gun raised in the saddle, and where it points: radians to the right of the horse's head. */
  raise = 0; aim = 0;
  /** 0..1 the left hand holds a burning brand up and out. */
  torch = 0;
  lod: Lod | null = null;
  private turn = 0; private nod = 0; private heat = 0; private lift = 0; private idle = 0; private brand = 0;

  private constructor(readonly h: Human, ctx: BuildContext, private beat: number) { h.root.rotation.order = 'YXZ'; ctx.root.add(h.root); }

  /** `beat` keeps two people from breathing together. */
  static async create(ctx: BuildContext, kind: PersonKind, seed: number, props: PropName[], beat: number, lods: Lod[] = ['near', 'mid', 'far']): Promise<Figure> {
    const who = person(seed, kind);
    return new Figure(await Human.create(ctx.pool, humanMaterial(ctx.textures.noise, ctx.textures.pbr('wool').map), { spec: who.spec, scale: who.scale, props, lods }), ctx, beat);
  }

  private readonly tweak = (p: Pose): void => {
    const { turn, heat, lift } = this;
    p[P.headYaw] -= turn * 0.78; p[P.twist] -= turn * 0.22; p[P.headPitch] += this.nod;
    if (heat > 0.01) { pull(p, P.handL, 0.12, 1.06, 0.46, heat); pull(p, P.elbowL, 0.8, -0.5, -0.3, heat); p[P.palmL] = lerp(p[P.palmL], 1.1, heat); }
    if (this.brand > 0.01) { const k = this.brand; pull(p, P.handL, 0.46, 0.98, 0.3, k); pull(p, P.elbowL, 0.7, -0.6, -0.4, k); p[P.chestL] = lerp(p[P.chestL], 0, k); }
    if (lift > 0.01) {
      // Stock at the shoulder, the body turned as far as a saddle allows.
      const c = Math.cos(this.aim), s = Math.sin(this.aim);
      pull(p, P.handR, -0.1 * c - 0.24 * s, 0.64, -0.1 * s + 0.24 * c, lift); pull(p, P.handL, -0.01 * c - 0.54 * s, 0.63, -0.01 * s + 0.54 * c, lift);
      pull(p, P.elbowR, -0.95, 0.05, -0.3, lift); pull(p, P.elbowL, 0.6, -0.8, 0.1, lift);
      p[P.chestL] *= 1 - lift; p[P.chestR] *= 1 - lift;
      pull(p, P.tool, -s, -0.03, c, lift); p[P.toolFree] = 1;
      p[P.twist] -= this.aim * 0.45 * lift; p[P.headYaw] -= this.aim * 0.5 * lift;
    }
  };

  get scale(): number { return this.h.scale; }
  /** Gait cycles walked, for whoever listens to the steps. */
  get phase(): number { return this.h.moment.phase; }
  play(name: PoseName, fade = 0.4): void { this.h.play(name, fade); }
  /** How far a pose with a course has come, and whether it is done from a crouch. */
  at(k: number, low = 0): void { const { moment: m } = this.h; m.k = k; m.low = low; }
  /** Height of what he sits on, metres. */
  sit(top: number): void { this.h.moment.seat = top / this.h.scale; }
  wield(prop: PropName, on: boolean): void { this.h.wield(prop, on); }
  hide(): void { if (this.lod !== null) { this.lod = null; this.h.show(null); } }

  /** On his own feet. */
  walk(f: Frame, foot: Foot, radius: number): void {
    const { h } = this, m = h.moment, { ground, pos, yaw } = foot, v = foot.speed / h.scale, still = 1 - smooth(0.15, 0.9, v), a = 0.11 * h.scale, cx = Math.cos(yaw) * a, cz = Math.sin(yaw) * a;
    m.speed = v; m.grade = foot.grade * (1 - still);
    m.phase += (f.dt * v) / strideFor(v, m.grade);
    if (m.phase > 4096) m.phase -= 4096;
    // Standing, each foot finds its own ground.
    m.groundL = still > 0 ? (clamp(ground.height(pos.x + cx, pos.z + cz) - pos.y, -0.2, 0.2) / h.scale) * still : 0;
    m.groundR = still > 0 ? (clamp(ground.height(pos.x - cx, pos.z - cz) - pos.y, -0.2, 0.2) / h.scale) * still : 0;
    h.root.position.copy(pos); h.root.rotation.set(0, -yaw, 0);
    this.draw(f, radius);
  }

  /** On a horse's back. `k` below 1: still swinging up from where he stood. */
  ride(f: Frame, seat: Seat, radius: number, k = 1, foot: Foot | null = null): void {
    const { root, moment: m } = this.h, e = smooth(0.35, 0.95, k), t = foot && e < 1 ? foot : null;
    m.speed = seat.speed; m.phase = seat.phase; m.grade = m.groundL = m.groundR = 0;
    if (t) { root.position.lerpVectors(t.pos, seat.pos, e); root.position.y += Math.sin(e * Math.PI) * 0.14; } else root.position.copy(seat.pos);
    root.rotation.set(seat.pitch * e, -seat.yaw, seat.roll * e);
    this.draw(f, radius);
  }

  private draw(f: Frame, radius: number): void {
    const { h, lod } = this, { x, y, z } = h.root.position, d = Math.hypot(f.eye.x - x, f.eye.y - y - 1, f.eye.z - z);
    const want: Lod = d < (lod === 'near' ? 8 : 7) ? 'near' : d < (lod === 'far' ? 34 : 36) ? 'mid' : 'far';
    if (want !== lod) { this.lod = want; h.show(want); }
    this.idle += f.dt;
    // Far off nobody sees that he moves only every fourth frame.
    if (d > radius && (f.frame + Math.floor(this.beat)) % 4) return;
    const dt = this.idle;
    this.idle = 0;
    this.turn = damp(this.turn, clamp(this.look, -1.5, 1.5), 6, dt); this.nod = damp(this.nod, this.bow, 5, dt); this.heat = damp(this.heat, this.warm, 3, dt); this.brand = damp(this.brand, this.torch, 4, dt); this.lift = damp(this.lift, this.raise, 7, dt);
    h.moment.t = f.t + this.beat * 3.7;
    h.solve(dt, this.tweak);
  }

  /** Where the head really points, radians to the right of the body, without the pose's own swing. */
  get facing(): number { return this.turn; }

  /** At rest, for a new night. */
  settle(pose: PoseName): void {
    const m = this.h.moment;
    this.torch = this.brand = this.look = this.bow = this.warm = this.raise = this.aim = this.turn = this.nod = this.heat = this.lift = this.idle = 0;
    m.k = m.low = m.speed = m.phase = 0;
    this.h.play(pose, 0); this.h.solve(0, this.tweak);
  }
}

/** Nobody walks through a horse or through the player: whoever comes too close is eased aside. */
export function elbow(foot: Foot, herd: Herd, p: PlayerState | null, dt: number): void {
  const { pos } = foot, most = 2.2 * dt;
  for (let k = 0; k < 2; k++) for (const h of k ? herd.ponies : herd.horses) {
    const dx = pos.x - h.pos.x, dz = pos.z - h.pos.z;
    if (dx * dx + dz * dz > 2.6 || Math.abs(h.pos.y - pos.y) > 1.6) continue;
    const fx = -Math.sin(h.yaw), fz = Math.cos(h.yaw), a = clamp(dx * fx + dz * fz, -0.6, 0.7), ex = dx - fx * a, ez = dz - fz * a, d = Math.hypot(ex, ez), deep = 0.62 - d;
    if (deep <= 0) continue;
    const push = Math.min(deep, most) / Math.max(d, 0.05);
    foot.nx += ex * push; foot.nz += ez * push;
  }
  if (p) shove(foot, p.pos.x, p.pos.z, p.mount === null ? 0.62 : 1.1, most);
}
/** Out of a circle round `x, z`. */
export function shove(foot: Foot, x: number, z: number, r: number, most: number): void {
  const dx = foot.pos.x - x, dz = foot.pos.z - z, d = Math.hypot(dx, dz);
  if (d >= r) return;
  const push = Math.min(r - d, most) / Math.max(d, 0.05);
  foot.nx += dx * push; foot.nz += dz * push;
}
