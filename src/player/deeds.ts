/** What hands can do right here, held on `E`: finds the nearest sensible thing, counts how far it has come, lets go of it when it slips away. */
import type { Chores, Herd, Horse, PlayerState, Task, World } from '../core/contracts';
import { clamp } from '../engine/noise';
import type { Arrow, Quiver } from './arrows';

export type Deed = 'cut' | 'gate' | 'mount' | 'rope' | 'pick' | 'leap' | 'off' | 'task';
/** Seconds each one is held. The gate counts by itself: three poles, and what is drawn stays drawn. */
export const HOLD: Record<Deed, number> = { cut: 2.4, gate: 3, mount: 0.7, rope: 0.5, pick: 0.3, leap: 0.14, off: 0.4, task: 1 };
/** Metres. `slack` is how much further something may drift once hands are on it. */
const REACH = { hobble: 1.5, gate: 1.5, horse: 1.45, arrow: 1.4, leap: 2.8, slack: 0.5 };
/** A horse more frightened than this will not be touched, climbed or leapt to. */
const AFRAID = { cut: 0.72, mount: 0.65, leap: 0.96 };
/** The hobbled forefeet, metres ahead of a horse's middle. */
export const FOREFEET = 0.41;

export class Deeds {
  /** What `E` would do, or is doing while `on`. */
  kind: Deed | null = null;
  horse: Horse | null = null;
  arrow: Arrow | null = null;
  /** Something to do in the camp. */
  task: Task | null = null;
  /** Hands are on it. */
  on = false;
  /** 0..1 of the way. */
  k = 0;
  /** Set when a frightened horse is why nothing came of it; whoever reads it clears it. */
  shied = false;
  /** Handed to the interface as it is. */
  readonly shown = { label: '', k: 0 };
  /** `E` has to come up before the next thing begins, so one long press never runs on into another deed. */
  private spent = false;
  private rest = 0; private best = 0; private look = 0;
  private px = 0; private py = 0; private pz = 0;
  private mountIt: string[] = []; private leapTo: string[] = []; private takeRope: string[] = [];

  constructor(private herd: Herd, private world: World, private quiver: Quiver, private gateWidth: number, private chores: Chores) {
    for (const h of herd.horses) { this.mountIt[h.id] = `Mount ${h.name}`; this.leapTo[h.id] = `Leap to ${h.name}`; this.takeRope[h.id] = `Take ${h.name}'s rope`; }
  }

  /** Let go of everything. `again` false: the key has to come up first. */
  drop(again = true): void { this.kind = this.horse = this.arrow = this.task = null; this.on = false; this.k = 0; if (!again) this.spent = true; }
  reset(): void { this.drop(); this.spent = this.shied = false; this.rest = 0; }

  private finish(): Deed { this.on = false; this.spent = true; this.k = 1; return this.kind!; }

  // ------------------------------------------------------------------ on foot

  /** `look` is the yaw of the player's eyes, `moving` that a step is wanted. Returns the deed in the frame it is done. */
  onFoot(p: PlayerState, look: number, held: boolean, moving: boolean, dt: number): Deed | null {
    this.px = p.pos.x; this.py = p.pos.y; this.pz = p.pos.z; this.look = look; this.rest -= dt;
    if (!held) this.spent = false;
    if (this.on) {
      // Swinging up goes on with the legs already asking to ride; everything else ends when he walks away.
      if (!held || (moving && this.kind !== 'mount') || !this.holds()) { this.drop(); this.rest = 0.25; return null; }
      if (this.kind === 'gate') { const { gate } = this.world; gate.open = Math.min(1, gate.open + dt / HOLD.gate); this.k = gate.open; }
      else if (this.task) this.k = this.task.k = Math.min(1, this.task.k + dt / this.task.seconds);
      else this.k += dt / HOLD[this.kind!];
      return this.k >= 1 ? this.finish() : null;
    }
    this.choose();
    if (this.kind && held && !this.spent && this.rest <= 0 && (!moving || this.kind === 'mount')) { this.on = true; this.k = this.kind === 'gate' ? this.world.gate.open : this.task ? this.task.k : 0; }
    return null;
  }

  /** Still there, still in reach, still calm enough? */
  private holds(): boolean {
    const h = this.horse, { slack } = REACH;
    switch (this.kind) {
      case 'cut':
        if (!h || h.mode !== 'hobbled') return false;
        if (h.fear > AFRAID.cut + 0.06) { this.shied = true; return false; }
        return this.feet(h) < REACH.hobble + slack;
      case 'mount': return !!h && h.rider === null && h.mode !== 'hobbled' && h.mode !== 'lost' && h.fear < AFRAID.mount + 0.15 && this.side(h) < REACH.horse + slack * 1.6;
      case 'rope': return !!h && h.rider === null && h.fear < AFRAID.mount + 0.15 && this.side(h) < REACH.horse + slack;
      case 'gate': return this.world.gate.open < 1 && this.rail() < REACH.gate + slack;
      case 'task': return !!this.task && this.chores.tasks.includes(this.task) && Math.hypot(this.task.x - this.px, this.task.z - this.pz) < this.task.reach + slack;
      case 'pick': return !!this.arrow && this.arrow.fate === 'lying';
      default: return false;
    }
  }

  private choose(): void {
    this.kind = this.horse = this.arrow = this.task = null; this.k = 0; this.best = 1e9;
    for (const h of this.herd.horses) {
      if (h.rider !== null || h.mode === 'lost' || h.mode === 'out' || Math.abs(h.pos.y - this.py) > 1.6) continue;
      if (h.mode === 'hobbled') {
        const d = this.feet(h);
        if (d > REACH.hobble) continue;
        if (h.fear > AFRAID.cut) { this.shied = true; continue; }
        this.offer('cut', d - 0.2, h.pos.x - Math.sin(h.yaw) * FOREFEET, h.pos.z + Math.cos(h.yaw) * FOREFEET, h);
      } else {
        const d = this.side(h);
        if (d > REACH.horse || h.fear > AFRAID.mount) continue;
        // One that does not know him yet, or has had a fright, is taken by the rope before it is climbed.
        this.offer(h.mode === 'spooked' || (h.trust < 0.45 && h.mode !== 'following') ? 'rope' : 'mount', d, h.pos.x, h.pos.z, h);
      }
    }
    const { gate } = this.world;
    if (gate.open < 1) { const d = this.rail(); if (d < REACH.gate) this.offer('gate', d, gate.x, gate.z, null); }
    const a = this.quiver.nearest(this.px, this.py, this.pz, REACH.arrow);
    if (a) { this.offer('pick', Math.hypot(a.x - this.px, a.z - this.pz) + 0.3, a.x, a.z, null); if (this.is('pick')) this.arrow = a; }
    for (const t of this.chores.tasks) {
      const d = Math.hypot(t.x - this.px, t.z - this.pz), was = this.best;
      if (d > t.reach) continue;
      this.offer('task', d - 0.4, t.x, t.z, null);
      if (this.best < was) this.task = t;
    }
    if (!this.is('task')) this.task = null;
    if (this.kind) this.shown.label = this.label();
  }
  /** Asked through a call, because the compiler does not see that `offer` changes it. */
  private is(d: Deed): boolean { return this.kind === d; }

  /** Nearest wins, and what he looks at counts as nearer. */
  private offer(kind: Deed, d: number, x: number, z: number, h: Horse | null): void {
    const dx = x - this.px, dz = z - this.pz, far = Math.max(0.05, Math.hypot(dx, dz)), facing = (-dx * Math.sin(this.look) + dz * Math.cos(this.look)) / far, score = d - 0.5 * facing;
    if (score < this.best) { this.best = score; this.kind = kind; this.horse = h; }
  }
  private label(): string {
    const id = this.horse?.id ?? 0;
    switch (this.kind) {
      case 'cut': return 'Cut the hobble';
      case 'gate': return 'Draw the rails';
      case 'mount': return this.mountIt[id];
      case 'rope': return this.takeRope[id];
      case 'leap': return this.leapTo[id];
      case 'pick': return 'Pick up the arrow';
      case 'task': return this.task!.label;
      default: return 'Slide off';
    }
  }

  /** Metres to a horse's hobbled feet, to its barrel, and to the bar of the gate. */
  private feet(h: Horse): number { return Math.hypot(h.pos.x - Math.sin(h.yaw) * FOREFEET - this.px, h.pos.z + Math.cos(h.yaw) * FOREFEET - this.pz); }
  private side(h: Horse): number {
    const dx = this.px - h.pos.x, dz = this.pz - h.pos.z, fx = -Math.sin(h.yaw), fz = Math.cos(h.yaw), a = clamp(dx * fx + dz * fz, -0.5, 0.6);
    return Math.hypot(dx - fx * a, dz - fz * a);
  }
  private rail(): number {
    const { gate } = this.world, w = this.gateWidth / 2, dx = this.px - gate.x, dz = this.pz - gate.z, rx = -Math.cos(gate.yaw), rz = -Math.sin(gate.yaw), a = clamp(dx * rx + dz * rz, -w, w);
    return Math.hypot(dx - rx * a, dz - rz * a);
  }

  // ------------------------------------------------------------------ on horseback

  /** `tapped`: `E` went down a moment ago. A leap forgives an early or a short press; it is the best moment of the night. */
  onHorse(mount: Horse, held: boolean, tapped: boolean, slow: boolean, dt: number): Deed | null {
    this.rest -= dt;
    if (!held) this.spent = false;
    let near: Horse | null = null, best = 1e9;
    for (const h of this.herd.horses) {
      if (h === mount || h.rider !== null || h.mode === 'hobbled' || h.mode === 'lost' || h.fear > AFRAID.leap || Math.abs(h.pos.y - mount.pos.y) > 1.5) continue;
      const d = Math.hypot(h.pos.x - mount.pos.x, h.pos.z - mount.pos.z);
      // Of two within reach the fresher one is the better leap.
      if (d <= REACH.leap && d - h.stamina * 0.8 < best) { best = d - h.stamina * 0.8; near = h; }
    }
    const kind: Deed | null = slow && this.chores.rest ? 'off' : near ? 'leap' : slow ? 'off' : null;
    if (kind === 'off') near = null;
    if (kind !== this.kind || near !== this.horse) { this.kind = kind; this.horse = near; this.arrow = null; if (!near) this.k = 0; this.on = this.on && near !== null; if (kind) this.shown.label = this.label(); }
    if (!kind) return null;
    if (kind === 'leap' ? tapped || this.on || (held && !this.spent) : held && !this.spent) {
      this.on = true; this.k += dt / HOLD[kind];
      if (this.k >= 1) return this.finish();
    } else { this.on = false; this.k = 0; }
    return null;
  }
}
