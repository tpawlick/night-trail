/** Everyone the raid has to get past: two guards, the dog, and the riders who come when it goes wrong. Each thinks for itself; this holds them together. */
import type { CreateWatch, Frame, NightPlan, QualityPreset, Sentry, Watch } from '../core/contracts';
import { angleDelta, clamp } from '../engine/noise';
import { Hound, HOUND } from './dog';
import { campNav } from './foot';
import { horseShapes } from './horses';
import { Figure, shove } from './people';
import { CHASE, Pursuer, RIDER_HORSES, Track } from './pursuers';
import { Guard } from './sentries';
import { Camp, Guns } from './vigil';

export class NightWatch implements Watch {
  readonly sentries: readonly Sentry[];
  private live = false; private radius: number;
  /** Seconds until riders show on the road; below 0 nobody has sent for them. */
  private due = -1; private withBlood = false; private riding = false;

  constructor(readonly camp: Camp, private guards: readonly Guard[], readonly dog: Hound, readonly riders: readonly Pursuer[], private track: Track) {
    const { bus, quality } = camp.ctx;
    this.sentries = [...guards, ...riders]; this.radius = quality.lifeRadius;
    camp.wake = (cause) => this.raiseAlarm(cause);
    bus.on('noise', (e) => {
      if (!this.live || e.from !== 'raiders') return;
      if (!camp.alarmed) for (const g of guards) g.hear(e);
      dog.hear(e);
    });
    bus.on('arrow:land', (e) => { if (this.live && Math.hypot(e.x - dog.pos.x, e.z - dog.pos.z) < HOUND.near) dog.cow(e.x, e.z); });
  }

  raiseAlarm(cause: string): void {
    const { camp } = this;
    if (camp.alarmed) return;
    camp.alarmed = true;
    camp.ctx.bus.emit('alarm', { cause });
    for (const g of this.guards) g.rouse();
  }

  callPursuit(blood: boolean): void {
    if (blood && !this.withBlood) { this.withBlood = true; if (this.riding) for (const r of this.riders) if (r.mood !== 'down') r.call(true); }
    if (this.riding) return;
    const wait = blood ? CHASE.dueBlood : CHASE.due;
    this.due = this.due < 0 ? wait : Math.min(this.due, wait);
  }

  within(x: number, z: number, yaw: number, reach: number): Sentry | null {
    let best: Sentry | null = null, low = Infinity;
    for (const s of this.sentries) {
      if (!s.active || s.mood === 'down') continue;
      const dx = s.pos.x - x, dz = s.pos.z - z, d = Math.hypot(dx, dz);
      if (d > reach || (d > 0.4 && Math.abs(angleDelta(yaw, Math.atan2(-dx, dz))) > 1.15)) continue;
      // Of two the one who looks away.
      const score = d - (Math.abs(angleDelta(s.yaw, Math.atan2(dx, -dz))) > 1.6 ? 1 : 0);
      if (score < low) { low = score; best = s; }
    }
    return best;
  }

  strike(s: Sentry, how: 'club' | 'arrow' = 'club'): void {
    if (!s.active || s.mood === 'down') return;
    for (const g of this.guards) if (g === s) g.fall();
    for (const r of this.riders) if (r === s) r.fall();
    this.camp.ctx.bus.emit('blood', { who: s.id, how });
    this.camp.spotted(s.pos.x, s.pos.z);
    this.raiseAlarm('a guard was struck down');
  }

  hit(ax: number, ay: number, az: number, bx: number, by: number, bz: number): Sentry | 'dog' | null {
    for (const g of this.guards) if (g.mood !== 'down' && meets(ax, ay, az, bx, by, bz, g.pos.x, g.pos.y, g.pos.z, 0.3, g.tall)) return g;
    for (const r of this.riders) if (r.active && r.mood !== 'down' && meets(ax, ay, az, bx, by, bz, r.pos.x, r.pos.y + r.lift - 0.1, r.pos.z, 0.34, 0.95)) return r;
    const { pos } = this.dog;
    return meets(ax, ay, az, bx, by, bz, pos.x, pos.y, pos.z, 0.36, 0.72) ? 'dog' : null;
  }

  update(f: Frame): void {
    const { dt } = f, { camp, guards, radius } = this, { pos } = f.player;
    if (dt <= 0) return;
    this.live = f.playing;
    camp.update(dt);
    if (f.playing) {
      this.track.drop(pos.x, pos.z);
      if (this.due >= 0 && (this.due -= dt) < 0) { this.riding = true; for (const r of this.riders) r.call(this.withBlood); camp.ctx.bus.emit('pursuit', { riders: this.riders.length }); }
    }
    // The two of them never stand in one another.
    if (guards[0].mood !== 'down' && guards[1].mood !== 'down') { const a = guards[0].foot, b = guards[1].foot; shove(a, b.pos.x, b.pos.z, 0.75, dt); shove(b, a.pos.x, a.pos.z, 0.75, dt); }
    for (const g of guards) g.update(f, radius);
    this.dog.update(f, radius);
    const r1 = this.riders[0], r2 = this.riders[1];
    if (r1.active && r2.active) { r1.part(r2.pos.x, r2.pos.z, r2.yaw); r2.part(r1.pos.x, r1.pos.z, r1.yaw); }
    r1.update(f, radius); r2.update(f, radius);
    camp.guns.update(f);
  }

  /** The guards and the dog stay at the ranch when the raiders go. */
  leave(): void { for (const g of this.guards) g.hide(); this.dog.hide(); }

  reset(night: NightPlan): void {
    this.live = this.riding = this.withBlood = false; this.due = -1; this.track.n = 0;
    this.camp.reset(); this.camp.guns.reset();
    for (const g of this.guards) g.reset(night);
    for (const r of this.riders) r.reset(night);
    this.dog.reset(night);
  }
  setQuality(q: QualityPreset): void { this.radius = q.lifeRadius; }
}

/** Does the way from a to b pass within `r` of an upright body of height `h` standing at x, y, z? */
export function meets(ax: number, ay: number, az: number, bx: number, by: number, bz: number, x: number, y: number, z: number, r: number, h: number): boolean {
  const dx = bx - ax, dz = bz - az, l = dx * dx + dz * dz, t = l > 1e-9 ? clamp(((x - ax) * dx + (z - az) * dz) / l) : 0, px = ax + dx * t - x, pz = az + dz * t - z, py = ay + (by - ay) * t;
  return px * px + pz * pz < r * r && py > y && py < y + h;
}

export const createWatch: CreateWatch = async (ctx, { world, herd, victim }) => {
  const nav = campNav(ctx, world), camp = new Camp(ctx, world, herd, nav, victim, new Guns(ctx)), { layout } = ctx, track = new Track(), course = [...layout.road, ...layout.draw];
  await ctx.breathe();
  const [hearth, walker, first, second, coats, hound] = await Promise.all([
    Figure.create(ctx, 'sentry', 21, ['gun'], 1.3), Figure.create(ctx, 'walker', 22, ['gun'], 4.7),
    Figure.create(ctx, 'rider', 23, ['gun'], 7.9, ['mid', 'far']), Figure.create(ctx, 'rider', 24, ['lance'], 11.2, ['mid', 'far']),
    horseShapes(ctx), Hound.shapes(ctx),
  ]);
  await ctx.breathe();
  const guards = [new Guard('fireside', camp, hearth, 0), new Guard('walker', camp, walker, 1)];
  const dog = new Hound(ctx, camp, nav, hound, (x, z, loud) => { for (const g of guards) g.dogSays(x, z, loud); });
  const riders = [first, second].map((fig, i) => new Pursuer(i ? 'rider2' : 'rider1', camp, fig, Pursuer.horse(ctx, i, coats[RIDER_HORSES[i].build]), nav, i, track, course));
  return new NightWatch(camp, guards, dog, riders, track);
};
