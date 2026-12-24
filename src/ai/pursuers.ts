/**
 * Two ranch hands on saddled horses who come up the south road once the camp is awake. They read the trail, take the
 * straight way when they see their man, and try to come alongside. A clean line and a fresh horse leave them behind.
 */
import { Vector3 } from 'three/webgpu';
import type { BuildContext, Frame, NightPlan, PlayerState, Seat, Sentry, SentryMood } from '../core/contracts';
import type { GameEvents } from '../core/eventBus';
import { angleDelta, clamp, lerp, rng, smooth, type Rng } from '../engine/noise';
import type { Shapes } from './beastBody';
import { Foot, type Nav } from './foot';
import type { Figure } from './people';
import { Steed, type Nature } from './steed';
import type { Camp } from './vigil';

/** Balancing. Metres, seconds, m/s. */
export const CHASE = {
  /** Their pace on the flat without and with blood spilled; far behind they ride a little harder. */
  pace: 9.2, blood: 10.6, haste: 1.25,
  /** From the call until they show on the road. */
  due: 1.5, dueBlood: 8,
  /** Alongside within this distance for this long, they reach for the rider; from first grip to caught; pause after he tore loose. */
  beside: 2.6, reach: 1.2, seize: 1.6, pause: 3,
  /** Without blood they turn back in the draw, north of this line, when they have not seen anyone for so long. */
  narrow: 165, forget: 12,
  /** The gun is up this long before it goes off; seconds until he dares to load at a gallop and try again; furthest try. */
  tell: 1.2, again: 38, range: 34,
};
export const RIDER_HORSES: readonly Nature[] = [
  { coat: { coat: 0x3a2417, points: 0x100c0a, hair: 0x0e0b0a, blaze: [0.02, 0.3] }, build: 0, scale: 1.05, top: 13.6, wind: 200, nerve: 0.3, trust: 1 },
  { coat: { coat: 0x7a5536, points: 0x3c2819, hair: 0x2a1c13, socks: [0.16, 0, 0.2, 0.2] }, build: 1, scale: 1.04, top: 13.6, wind: 200, nerve: 0.3, trust: 1 },
];

/** The player's own trail, a crumb every three metres. */
export class Track {
  private x = new Float64Array(360); private z = new Float64Array(360);
  n = 0;
  drop(x: number, z: number): void {
    if (this.n) { const i = (this.n - 1) % 360; if (Math.hypot(x - this.x[i], z - this.z[i]) < 3) return; }
    this.x[this.n % 360] = x; this.z[this.n % 360] = z; this.n++;
  }
  get first(): number { return Math.max(0, this.n - 360); }
  atX(i: number): number { return this.x[i % 360]; }
  atZ(i: number): number { return this.z[i % 360]; }
}

const HOOF: GameEvents['hoof'] = { horse: 6, surface: 'dirt', weight: 0, x: 0, z: 0 };

export class Pursuer implements Sentry {
  mood: SentryMood = 'calm'; awareness = 0; active = false;
  /** On the ground, once he has fallen. */
  private foot: Foot;
  /** On the ride home somebody else reads the trail: where to go next and how fast, as long as he does not see his man. */
  lead: { x: number; z: number; v: number } | null = null;
  /** A burning brand in the left hand. */
  torch = false;
  /** Sees him right now. */
  get sighted(): boolean { return this.seen; }
  get riding(): Seat { return this.seat; }
  private seat: Seat = { pos: new Vector3(), yaw: 0, pitch: 0, roll: 0, phase: 0, speed: 0 };
  private act: 'ride' | 'home' | 'down' | 'bed' = 'ride';
  /** Where he holds his light and his eyes while he searches. */
  stare: { x: number; z: number } | null = null;
  private bolt = false; private up = false;
  private gx = 0; private gz = 0; private direct = false; private think = 0; private lost = 0; private seen = false;
  private near = 0; private grip = 0; private pause = 0; private aiming = 0; private cool = 6; private stuck = 0; private sx = 0; private sz = 0; private round = 0; private side = 1; private away = 0; private shown = 0;
  /** The horse the player sat on when the hand closed; a leap to another leaves it empty. */
  private had: PlayerState['mount'] = null;
  private blood = false; private r: Rng = rng(9);

  constructor(readonly id: 'rider1' | 'rider2', private camp: Camp, private fig: Figure, readonly steed: Steed, nav: Nav, private slot: number, private track: Track, private course: readonly { x: number; z: number }[]) {
    this.foot = new Foot(camp.ctx.ground, nav);
    steed.body.put('saddle', true);
    steed.rig.onBeat = (_leg, weight, x, z) => {
      const e = camp.ctx.camera.position;
      if (this.shown > 60 || Math.hypot(x - e.x, z - e.z) > 45) return;
      HOOF.horse = 6 + slot; HOOF.surface = steed.surface; HOOF.weight = weight; HOOF.x = x; HOOF.z = z;
      camp.ctx.bus.emit('hoof', HOOF);
    };
  }
  static horse(ctx: BuildContext, i: number, shapes: Shapes): Steed { return new Steed(ctx, RIDER_HORSES[i], shapes, ['saddle'], 9.1 + i * 2.3); }

  private get afoot(): boolean { return this.act === 'down' || this.act === 'bed'; }
  get pos(): Vector3 { return this.afoot ? this.foot.pos : this.steed.pos; }
  get yaw(): number { return this.afoot ? this.foot.yaw : this.steed.yaw; }
  set yaw(v: number) { this.steed.yaw = v; }
  /** Height of his seat, for arrows. */
  get lift(): number { return this.afoot ? 0 : this.seat.pos.y - this.steed.pos.y; }

  private say(mood: SentryMood): void { if (mood !== this.mood) { this.mood = mood; this.camp.ctx.bus.emit('sentry', { id: this.id, mood, x: this.pos.x, z: this.pos.z }); } }

  /** Up the road and after them. Asked again with blood, they only ride harder. */
  call(blood: boolean): void {
    this.blood ||= blood;
    if (this.active && this.act !== 'home') return;
    const a = this.course[0], b = this.course[1];
    if (!this.active) { this.steed.freshen(); this.steed.place(a.x + this.slot * 2.8, a.z - this.slot * 1.5, Math.atan2(-(b.x - a.x), b.z - a.z)); this.steed.speed = 5; }
    this.active = true; this.act = 'ride'; this.awareness = 1; this.lost = 0; this.cool = 5 + this.slot * 3; this.sx = this.pos.x; this.sz = this.pos.z;
    this.say('alarmed'); this.fig.play('rideArmed', 0);
  }

  private dist(x: number, z: number): number { return Math.hypot(x - this.steed.pos.x, z - this.steed.pos.z); }
  private yawTo(x: number, z: number): number { return Math.atan2(-(x - this.steed.pos.x), z - this.steed.pos.z); }

  update(f: Frame, radius: number): void {
    if (!this.active) { this.steed.body.show(null); this.fig.hide(); return; }
    const { dt, eye } = f, { steed, fig } = this, { pos } = steed;
    this.shown = Math.hypot(eye.x - pos.x, eye.y - pos.y - 1, eye.z - pos.z);
    this.keepOff();
    fig.look = fig.raise = 0;
    if (this.act === 'bed') this.camped(f);
    else if (this.act === 'down') { steed.step(dt, steed.steer(dt, steed.yaw + 0.2), steed.speed > 3 ? 3 : 0, 0); fig.play('fallen', 0.45); }
    else if (!f.playing || f.player.down !== null) steed.step(dt, steed.yaw, 0, 1);
    else if (this.act === 'home') this.homeward(f);
    else this.chase(f);
    // A saddled horse that has been in work all its life: it does not tire tonight.
    steed.stamina = Math.max(steed.stamina, 0.5);

    steed.rig.want.ears = steed.speed > 6 ? -0.2 : 0.5; steed.rig.want.neck = steed.speed > 4 ? 0 : 0.1; steed.rig.want.tail = steed.speed > 6 ? 0.3 : 0;
    steed.solve(dt, f.frame, this.shown < radius);
    steed.dress(dt, this.shown < 9 ? 'near' : this.shown < 42 ? 'mid' : 'far');
    if (this.afoot) { fig.walk(f, this.foot, radius); return; }
    const { seat } = this, { rig } = steed;
    rig.seat(seat.pos); seat.pos.y += 0.05; seat.yaw = rig.yaw; seat.pitch = rig.pitch; seat.roll = rig.roll; seat.phase = rig.phase; seat.speed = steed.speed;
    fig.at(smooth(5, 10, steed.speed) * 0.6); fig.torch = this.torch ? 1 : 0;
    fig.ride(f, seat, radius);
  }

  /** Asleep where he sat down; then up and staring; or running after a horse that is no longer there. */
  private camped(f: Frame): void {
    const { dt } = f, { steed, fig, foot } = this;
    if (this.bolt) steed.step(dt, steed.steer(dt, -1.35 - this.slot * 0.2), 7, 0); else steed.step(dt, steed.yaw, 0, 0);
    foot.stand(dt);
    if (this.up) { fig.play('gait', 0.6); foot.face(dt, foot.yawTo(f.player.pos.x, f.player.pos.z), 3); return; }
    // A sound that goes on makes him sit up and listen.
    fig.torch = 0; fig.play(this.awareness > 0.55 ? 'sit' : 'asleep', 0.4); fig.bow = 0; fig.look = this.awareness > 0.35 ? clamp(angleDelta(foot.yaw, foot.yawTo(f.player.pos.x, f.player.pos.z)), -1.2, 1.2) * 0.6 : 0.15;
  }

  // ------------------------------------------------------------------ after them

  private sees(p: PlayerState, d: number): boolean {
    const { pos } = this.steed;
    if (this.stare) return false; // whether he finds anybody is for the search to say
    return d < (this.lead ? 62 : 75) * clamp(p.exposure, 0.35, 1.2) && this.camp.ctx.ground.sees(pos.x, pos.y + 2.3, pos.z, p.pos.x, p.pos.y + (p.mount === null ? 1 : 2), p.pos.z) > 0.1;
  }

  /** Straight at him if the way is open, else along his trail, else by the road and up the draw. */
  private plan(p: PlayerState, d: number): void {
    const { steed, track, course } = this, { pos } = steed;
    this.direct = d < 45 && (this.lead === null || this.seen) && steed.open(p.pos.x, p.pos.z);
    if (this.direct) return;
    if (this.lead) { this.gx = this.lead.x; this.gz = this.lead.z; return; }
    for (let i = track.n - 1, tries = 0; i >= track.first && tries < 5; i--) {
      const x = track.atX(i), z = track.atZ(i), q = this.dist(x, z);
      if (q > 30 || q < 4) continue;
      tries++;
      if (steed.open(x, z)) { this.gx = x; this.gz = z; return; }
      i -= 2;
    }
    const north = p.pos.z > pos.z;
    let k = north ? course.length - 1 : 0;
    if (north) { for (let i = 0; i < course.length; i++) if (course[i].z > pos.z + 6) { k = i; break; } } else for (let i = course.length - 1; i >= 0; i--) if (course[i].z < pos.z - 6) { k = i; break; }
    this.gx = course[k].x + this.slot * 2 - 1; this.gz = course[k].z;
  }

  private chase(f: Frame): void {
    const { dt, player: p } = f, { steed, camp, fig } = this, d = this.dist(p.pos.x, p.pos.z), base = this.blood ? CHASE.blood : CHASE.pace;
    if ((this.think -= dt) <= 0) { this.think = 0.36 + this.slot * 0.07; this.seen = this.sees(p, d); this.plan(p, d); }
    if (this.seen) { this.lost = 0; camp.spotted(p.pos.x, p.pos.z); } else this.lost += dt;
    this.awareness = this.seen ? 1 : Math.max(0.5, this.awareness - 0.05 * dt);
    if (!this.lead && !this.blood && this.lost > CHASE.forget && steed.pos.z > CHASE.narrow) { this.act = 'home'; this.away = 0; this.say('calm'); return; }

    // ---------------------------------------------------------------- the ride
    let yaw: number, v = this.lead && !this.direct ? (this.seen ? base : this.lead.v) : base * lerp(1, CHASE.haste, smooth(80, 150, d));
    if (this.direct) {
      // At his flank, one on each side, looking ahead to where he will be.
      const s = this.slot ? 1 : -1, fx = -Math.sin(p.yaw), fz = Math.cos(p.yaw), wide = p.mount === null ? 1 : 1.75, on = Math.min(1.4, d / 9) * p.speed * 0.5 + 0.4;
      yaw = this.yawTo(p.pos.x - fz * s * wide + fx * on, p.pos.z + fx * s * wide + fz * on);
      if (d < 11) v = Math.min(v, Math.max(0, p.speed + (d - 1.9) * 0.9));
      if (d < 3 && p.speed < 1) yaw = steed.yaw;
    } else { if (this.lead) { this.gx = this.lead.x; this.gz = this.lead.z; if (this.dist(this.gx, this.gz) < 2) v = 0; } yaw = v > 0 ? this.yawTo(this.gx, this.gz) : steed.yaw; }
    if (this.pause > 0) { this.pause -= dt; v = Math.min(v, base * 0.72); }
    if (this.round > 0) { this.round -= dt; yaw += this.side * 1.4; }
    else if (v > 2 && (this.stuck += dt) > 1.5) {
      if (this.dist(this.sx, this.sz) < 1) { this.round = 1.5; this.side = -this.side; steed.otherSide(); }
      this.stuck = 0; this.sx = steed.pos.x; this.sz = steed.pos.z;
    }
    steed.step(dt, steed.steer(dt, yaw), v, 1);

    // ---------------------------------------------------------------- hands
    const rel = clamp(angleDelta(steed.yaw, this.yawTo(p.pos.x, p.pos.z)), -1.9, 1.9);
    fig.look = this.stare ? clamp(angleDelta(steed.yaw, this.yawTo(this.stare.x, this.stare.z)), -1.5, 1.5) + Math.sin(f.t * 0.9 + this.slot * 2) * 0.35 : this.seen ? rel : Math.sin(f.t * 0.8 + this.slot * 2) * 0.5;
    if (this.grip > 0) {
      // Gone out of reach, or twisted free: nothing is offered to twist against any more.
      if (d > 3.1 || p.mount !== this.had || this.grip >= 1 || (this.grip > 0.08 && this.grip < 0.58 && p.action === null)) { this.letGo(); return; }
      this.grip += dt / CHASE.seize; fig.raise = 1; fig.aim = rel; camp.victim.seize(clamp(this.grip));
      return;
    }
    this.near = d < CHASE.beside && this.pause <= 0 ? this.near + dt : Math.max(0, this.near - dt * 2);
    if (this.near > 0.35) { fig.raise = smooth(0.35, 0.9, this.near); fig.aim = rel; }
    if (this.near > CHASE.reach) { this.near = 0; this.grip = 0.01; this.had = p.mount; this.aiming = 0; fig.wield(this.tool, false); return; }

    // ---------------------------------------------------------------- a shot now and then
    if (this.slot) return;
    this.cool -= dt;
    if (this.cool < 0 && this.seen && d > 6 && d < CHASE.range && Math.abs(rel) < 1.1) {
      this.aiming += dt; fig.raise = 1; fig.aim = rel;
      if (this.aiming > CHASE.tell) {
        const { x, z } = steed.pos, a = steed.yaw + rel;
        this.aiming = 0; this.cool = CHASE.again + this.r() * 7;
        camp.guns.shoot(x - Math.sin(a) * 1.1, this.seat.pos.y + 0.66, z + Math.cos(a) * 1.1, a);
        if (this.r() < lerp(0.36, 0.05, smooth(5, CHASE.range, d)) * (p.speed > 6 ? 0.7 : 1) * clamp(p.exposure, 0.3, 1)) camp.victim.hurt('shot by a rider');
      }
    } else this.aiming = 0;
  }
  private get tool(): 'gun' | 'lance' { return this.slot ? 'lance' : 'gun'; }
  private letGo(): void { this.grip = this.near = 0; this.pause = CHASE.pause; this.fig.wield(this.tool, true); }

  /** Enough for one night: back the way they came, and out of it once nobody can see them. */
  private homeward(f: Frame): void {
    const { steed, course } = this, { dt } = f;
    this.awareness = Math.max(0, this.awareness - 0.1 * dt); this.away += dt;
    let k = 0;
    for (let i = course.length - 1; i >= 0; i--) if (course[i].z < steed.pos.z - 6) { k = i; break; }
    steed.step(dt, steed.steer(dt, this.yawTo(course[k].x + this.slot * 2, course[k].z)), this.away < 2.5 ? 1.2 : 3.6, 1);
    if (this.away > 12 && this.shown > 90) this.active = false;
  }

  /** Neither of them rides into a horse. */
  private keepOff(): void {
    const { pos } = this.steed;
    for (const h of this.camp.herd.horses) this.part(h.pos.x, h.pos.z, h.yaw, pos);
    for (const h of this.camp.herd.ponies) this.part(h.pos.x, h.pos.z, h.yaw, pos);
  }
  part(x: number, z: number, yaw: number, pos = this.steed.pos): void {
    const dx = pos.x - x, dz = pos.z - z;
    if (dx * dx + dz * dz > 5) return;
    const fx = -Math.sin(yaw), fz = Math.cos(yaw), a = clamp(dx * fx + dz * fz, -0.9, 0.9), ex = dx - fx * a, ez = dz - fz * a, d = Math.hypot(ex, ez), deep = 1.05 - d;
    if (deep <= 0) return;
    const push = Math.min(deep, 0.045) / Math.max(d, 0.05);
    this.steed.nx += ex * push; this.steed.nz += ez * push;
  }

  /** Out of the saddle. His horse runs on a little and stands. */
  fall(): void {
    const { steed, foot, fig } = this, side = this.slot ? 1 : -1;
    foot.place(steed.pos.x - Math.cos(steed.yaw) * side * 0.9, steed.pos.z - Math.sin(steed.yaw) * side * 0.9, steed.yaw);
    this.say('down'); this.act = 'down'; this.awareness = 0; this.grip = 0; fig.wield(this.tool, false);
  }

  /** Off his horse for the night, beside the fire at `x, z`. */
  bed(x: number, z: number, yaw: number): void { this.act = 'bed'; this.up = this.bolt = false; this.mood = 'calm'; this.awareness = 0; this.stare = null; this.foot.place(x, z, yaw); this.fig.wield(this.tool, false); this.fig.play('asleep', 0); }
  /** Awake and on his feet. */
  stir(): void { this.up = true; this.say('alarmed'); }
  /** His horse has been led off. */
  unhorse(): void { this.bolt = true; }

  /** Stands ready at a place, for the ride home. */
  post(x: number, z: number, yaw: number): void {
    if (this.act === 'bed') this.fig.wield(this.tool, true);
    this.active = true; this.act = 'ride'; this.stare = null; this.awareness = 0.5; this.lost = 0; this.seen = this.direct = false; this.cool = 6 + this.slot * 3; this.mood = 'searching';
    this.steed.freshen(); this.steed.place(x, z, yaw); this.sx = x; this.sz = z; this.fig.play('rideArmed', 0);
  }

  reset(night: NightPlan): void {
    this.lead = this.stare = null; this.torch = this.bolt = this.up = false;
    this.r = rng(night.seed * 211 + this.slot * 7);
    this.active = this.blood = this.direct = this.seen = false; this.mood = 'calm'; this.awareness = 0; this.act = 'ride';
    this.near = this.grip = this.pause = this.aiming = this.stuck = this.round = this.away = this.lost = this.think = 0; this.shown = 99;
    this.fig.settle('rideArmed'); this.fig.wield(this.tool, true); this.fig.hide();
    this.steed.freshen(); this.steed.place(this.course[0].x + this.slot * 3, this.course[0].z, 0); this.steed.body.show(null);
  }
}
