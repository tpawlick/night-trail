/**
 * Two riders who have not given up. They read the trail the player leaves, mark by mark: where it is plain they come
 * at a gallop, where rock or water has taken it they cast about and lose time. Who sees his man forgets the trail.
 */
import { AdditiveBlending, CylinderGeometry, Group, Mesh, MeshBasicNodeMaterial, PlaneGeometry, type Object3D } from 'three/webgpu';
import type { BuildContext, Frame, Herd, NightPlan, QualityPreset, Sentry, Spot, Watch } from '../core/contracts';
import { heard, sightRate } from '../core/senses';
import { NOBODY } from '../core/places';
import { angleDelta, clamp, damp, lerp, rng, smooth } from '../engine/noise';
import { T } from '../engine/tsl';
import type { Pursuer } from '../ai/pursuers';
import { meets, type NightWatch } from '../ai/watch';
import { Geo } from '../kit/geoKit';
import { LAMPS, SmallFire } from '../world/fire';
import { Trail } from './trail';

/** Balancing. Metres, seconds, m/s. */
export const HUNT = {
  /** Until they show at the mouth of the canyon. */
  due: 30,
  /** On a plain trail, and where there is nothing to read. */
  fast: 8.4, slow: 1.7,
  /** They press on when far behind and ride with more care when close: factor at 70 m and at 320 m of trail. */
  near: 0.8, far: 1.22,
  /** Below this much of a trail they get off the gallop and cast about. */
  cold: 0.22,
  /** How far they make out a rider in the moonlight. */
  eyes: 62,
  /** How well they hear in their sleep; a waking man is 1. Hooves drum in the ground they lie on. */
  ears: 2,
  /** Seconds from their first start out of sleep until they are in the saddle. */
  saddle: 7,
};
export const pace = (plain: number): number => lerp(HUNT.slow, HUNT.fast, smooth(0.08, 0.8, plain));

export type Doing = 'off' | 'behind' | 'trail' | 'casting' | 'chase' | 'search' | 'leaving' | 'asleep' | 'waking' | 'gone';

export class Hunt implements Watch {
  readonly sentries: readonly Sentry[]; readonly dog = NOBODY.dog;
  readonly trail = new Trail();
  doing: Doing = 'off';
  /** The mark they have come to, metres to the nearest of them, and how often they have had the player in sight. */
  at = 0; near = 999; sightings = 0; seen = false;
  /** They cast about where they are and come no nearer: a camp takes time to make. */
  linger = false;
  /** Set once somebody was found in the camp or beside their own fire. */
  roused = false;
  /** Their horses are gone: nobody comes after anybody. */
  afoot = false;
  private due = 0; private t = 0; private lost = 0; private radius: number; private wait = 0; private leg = 0; private route: Spot[] = [];
  private lead = [{ x: 0, z: 0, v: 0 }, { x: 0, z: 0, v: 0 }]; private p = { x: 0, z: 0 };
  private torches: { group: Group; stick: Mesh; flame: Mesh; glow: Mesh }[] = [];
  /** 0..1 how sure they are that somebody lies there. */
  sure = 0;

  constructor(private ctx: BuildContext, private raid: NightWatch, private herd: Herd, root: Group) {
    this.sentries = raid.riders; this.radius = ctx.quality.lifeRadius;
    const { uv, vec3, vec4, float, texture, uniform, smoothstep, length, abs, max, pow, vec2, time } = T;
    const beat = uniform(1).onObjectUpdate(({ object }: { object: Object3D }) => (object.userData.beat as number | undefined) ?? 1);
    const fire = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending, fog: false }), glow = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending, fog: false });
    fire.name = 'torch-flame'; glow.name = 'torch-glow';
    const u = uv(), n = texture(ctx.textures.noise, vec2(u.x.mul(0.5).add(beat.mul(3.7)), u.y.mul(0.4).sub(time.mul(0.9)))).r, w = u.x.sub(0.5).add(n.sub(0.5).mul(u.y).mul(0.7));
    const body = float(1).sub(abs(w).mul(2.2).div(max(float(0.95).sub(pow(u.y.max(0.001), 1.4)), 0.02))), f = smoothstep(0.05, 0.6, body).mul(smoothstep(0, 0.12, u.y));
    fire.colorNode = vec4(vec3(3.4, 1.35, 0.3).mul(f), f);
    const r = length(u.sub(0.5)).mul(2), a = pow(max(float(1).sub(r), 0.0001), 2.6).mul(0.55).mul(beat);
    glow.colorNode = vec4(vec3(1.5, 0.55, 0.13).mul(a), a);
    const plane = new PlaneGeometry(1, 1), rod = new CylinderGeometry(0.018, 0.014, 0.62, 6);
    for (let i = 0; i < 2; i++) {
      const group = new Group(), stick = new Mesh(rod, ctx.textures.material('wood')), flame = new Mesh(plane, fire), halo = new Mesh(plane, glow);
      group.name = 'torch'; group.visible = false; flame.renderOrder = 8; halo.renderOrder = 10; stick.castShadow = flame.castShadow = halo.castShadow = false;
      group.add(stick, flame, halo); root.add(group); this.torches.push({ group, stick, flame, glow: halo });
    }
    this.pitch(root);
  }
  private get riders(): readonly Pursuer[] { return this.raid.riders; }

  /** What two tired men leave round a fire: stones, black ends of wood, a blanket each. */
  private embers!: SmallFire; private ring!: Mesh; private blankets: Mesh[] = [];
  private pitch(root: Group): void {
    const { textures } = this.ctx, r = rng(611), stones = new Geo().tint([0.62, 0.58, 0.55]);
    for (let i = 0; i < 9; i++) { const a = (i / 9) * 6.28 + r() * 0.3, q = 0.46 + r() * 0.08; stones.ellipsoid(0.1 + r() * 0.05, 0.075 + r() * 0.035, 0.1 + r() * 0.05, [Math.cos(a) * q, 0.03, Math.sin(a) * q], 7, 5); }
    this.ring = new Mesh(stones.build(), textures.material('fieldstone')); this.ring.name = 'their-fire';
    const ends = new Geo().tint([0.16, 0.14, 0.13]);
    for (let i = 0; i < 6; i++) { const a = i * 1.05 + r() * 0.5; ends.tube([[Math.cos(a) * 0.5, 0.05, Math.sin(a) * 0.5], [Math.cos(a) * 0.24, 0.08, Math.sin(a) * 0.24], [Math.cos(a) * 0.05, 0.07, Math.sin(a) * 0.05]], 0.03 + r() * 0.012, 6, 0.6); }
    const black = new Mesh(ends.build(), textures.material('bark')); this.ring.add(black);
    for (const key of ['wovenIndigo', 'wool'] as const) {
      const b = new Geo().tint(key === 'wool' ? [0.62, 0.55, 0.46] : [0.8, 0.8, 0.8]).ellipsoid(0.44, 0.27, 0.72, [0.1, 0.05, -0.32], 22, 12);
      // It hangs from hip and shoulder and lies in folds on the ground.
      b.displace((p) => { const fold = 0.026 * Math.sin(p.z * 17 + p.x * 6) + 0.02 * Math.sin(p.x * 23 - p.z * 5); p.y = Math.max(0.012, p.y + fold + 0.05 * Math.exp(-(((p.z + 0.08) / 0.16) ** 2))); if (p.y < 0.05) { p.x *= 1.08; p.z = -0.32 + (p.z + 0.32) * 1.05; } });
      this.blankets.push(new Mesh(b.build(), textures.material(key)));
    }
    for (const m of [this.ring, black, ...this.blankets]) { m.castShadow = m.receiveShadow = true; }
    for (const m of [this.ring, ...this.blankets]) { m.visible = false; root.add(m); }
    this.embers = new SmallFire(this.ctx, root, 0.4);
  }
  private camping(f: Frame): void {
    const there = this.doing === 'asleep' || this.doing === 'waking' || (this.roused && this.embers.want > 0);
    this.ring.visible = there; for (const b of this.blankets) b.visible = there;
    this.embers.want = there ? 0.3 : 0; this.embers.smoke = 0.4;
    if (there || this.embers.fire.level > 0) this.embers.update(f, !this.ownFire);
  }

  // ------------------------------------------------------------------ what the story asks of them

  /** Behind the raiders from the start of the ride. */
  begin(due = HUNT.due): void { this.doing = 'behind'; this.due = due; }
  /** They have come up as far as they need for the next part: never in sight of the player. */
  hurry(gap: number): void {
    if (this.doing === 'behind') { this.due = Math.min(this.due, 1); return; }
    if (this.doing !== 'trail' && this.doing !== 'casting') return;
    const to = this.trail.n - Math.ceil(gap / 3);
    if (to <= this.at || this.near < gap * 0.8) return;
    this.at = Math.max(0, to); this.own.fill(Math.floor(this.at)); this.trail.at(this.at, this.p);
    this.riders.forEach((r, i) => { if (r.mood !== 'down') r.post(this.p.x + i * 2.5, this.p.z - i * 4, 0); });
  }
  /** Off the trail: ride to the first point, stop and look toward it, then go on along the rest. */
  search(stop: Spot, look: Spot, then: readonly Spot[]): void {
    this.doing = 'search'; this.route = [stop, ...then]; this.leg = 0; this.wait = 0; this.sure = 0; this.eyes = look;
  }
  private eyes: Spot = { x: 0, z: 0 };
  /** Their own camp for the night. */
  sleep(fire: Spot): void {
    this.doing = 'asleep'; this.sure = 0; this.fire = fire;
    const { ground } = this.ctx, y = ground.height(fire.x, fire.z);
    this.ring.position.set(fire.x, y, fire.z); this.embers.place(fire.x, y + 0.05, fire.z);
    this.riders.forEach((r, i) => { if (r.mood !== 'down') { r.post(fire.x + 5 + i * 2.6, fire.z - 2 + i * 1.5, 1.2 + i * 0.5); const x = fire.x + (i ? -1.5 : 1.35), z = fire.z + (i ? 0.7 : 0.9), yaw = i ? 0.5 : -0.35; r.bed(x, z, yaw); this.blankets[i].position.set(x, ground.height(x, z), z); this.blankets[i].rotation.y = -yaw; } });
  }
  private fire: Spot = { x: 0, z: 0 };
  /** Everybody up and after them. */
  rouse(): void {
    if (this.doing === 'gone') return;
    this.roused = true; this.lost = 0; this.at = Math.max(0, this.trail.n - 2); this.own.fill(Math.floor(this.at));
    if (this.doing === 'asleep') { this.doing = 'waking'; this.wait = 0; for (const r of this.riders) r.stir(); } else { this.doing = 'chase'; this.seen = true; this.sightings++; }
  }
  /** Their horses run off into the dark. */
  scatter(): void { this.afoot = true; for (const r of this.riders) r.unhorse(); }
  get theirHorses(): readonly Spot[] { return this.riders.map((r) => r.steed.pos); }

  // ------------------------------------------------------------------ every frame

  update(f: Frame): void {
    const { dt, player: p } = f, { riders, trail } = this;
    if (dt <= 0) return;
    this.t += dt;
    if (f.playing && p.down === null) {
      if (this.doing === 'behind' || this.doing === 'trail' || this.doing === 'casting' || this.doing === 'chase') trail.drop(p.pos.x, p.pos.z, p.surface, p.speed, dt);
      this.think(f);
    }
    const [a, b] = riders;
    if (a.active && b.active) { a.part(b.pos.x, b.pos.z, b.yaw); b.part(a.pos.x, a.pos.z, a.yaw); }
    const bright = this.doing !== 'asleep' && this.doing !== 'waking' && this.doing !== 'off' && this.doing !== 'gone';
    this.near = 999;
    riders.forEach((r, i) => {
      r.lead = this.lead[i]; r.torch = bright && r.mood !== 'down';
      r.update(f, this.radius);
      if (r.active && r.mood !== 'down') this.near = Math.min(this.near, Math.hypot(r.pos.x - p.pos.x, r.pos.z - p.pos.z));
    });
    this.raid.camp.guns.update(f); this.raid.camp.update(dt);
    this.shine(f, bright); this.camping(f);
  }

  private think(f: Frame): void {
    const { dt, player: p } = f, { riders, lead, trail } = this;
    if (this.doing === 'off' || this.doing === 'gone') { for (const r of riders) r.active = false; return; }
    if (this.doing === 'behind') {
      if ((this.due -= dt) > 0) return;
      this.doing = 'trail'; this.at = 0; this.own.fill(0);
      riders.forEach((r, i) => { if (r.mood !== 'down') r.post((trail.n ? trail.x[0] : 0) + i * 2.6 - 1, -28 - i * 3, 0); });
      this.ctx.bus.emit('pursuit', { riders: 2 });
      return;
    }
    if (this.doing === 'asleep') { this.listen(f); return; }
    if (this.doing === 'waking') {
      if ((this.wait += dt) < HUNT.saddle) return;
      if (this.afoot) { this.doing = 'gone'; return; }
      this.doing = 'chase'; for (const r of riders) if (r.mood !== 'down') r.post(r.steed.pos.x, r.steed.pos.z, r.steed.yaw);
    }
    if (this.doing === 'search' || this.doing === 'leaving') { this.searching(f); return; }

    // Whoever sees his man rides at him; the trail is only for the dark.
    let sight = false;
    for (const r of riders) if (r.active && r.mood !== 'down' && r.sighted && Math.hypot(r.pos.x - p.pos.x, r.pos.z - p.pos.z) < HUNT.eyes) sight = true;
    if (sight) { this.lost = 0; if (!this.seen) { this.seen = true; this.sightings++; } } else if ((this.lost += dt) > 5) this.seen = false;
    const first = riders[0].mood !== 'down' ? 0 : 1, scout = riders[first], c = trail.read(this.at), cold = (c < HUNT.cold || this.linger) && !this.seen;
    if (this.seen) { this.doing = 'chase'; this.catchUp(scout.pos.x, scout.pos.z); } else if (this.doing !== 'chase' || !this.roused || this.lost > 9) this.doing = cold ? 'casting' : 'trail';
    if (this.doing === 'chase' && !this.seen) this.catchUp(scout.pos.x, scout.pos.z);
    const v = this.doing === 'chase' ? 9.4 : this.linger ? 0 : pace(c) * lerp(HUNT.near, HUNT.far, smooth(70, 320, (trail.n - this.at) * 3));
    trail.at(this.at + 2, this.p);
    const d = Math.hypot(scout.pos.x - this.p.x, scout.pos.z - this.p.z);
    if (d < (cold ? 16 : 9 + v)) this.at = Math.min(Math.max(0, trail.n - 1), this.at + (v * dt) / 3);
    for (let i = 0; i < 2; i++) {
      const l = lead[i], own = this.along(i), r = riders[i];
      // Hung up on a ledge: back to the trail where he left it, and if that does not free him he is simply there. It is dark and far off.
      if (Math.abs(own - this.from[i]) > 1 || l.v < 2.5) { this.from[i] = own; this.idle[i] = 0; } else this.idle[i] += dt;
      if (this.idle[i] > 7 && Math.hypot(r.pos.x - p.pos.x, r.pos.z - p.pos.z) > 45) { trail.at(own + 2, this.p); r.post(this.p.x, this.p.z, r.yaw); this.idle[i] = 0; }
      if (this.idle[i] > 2.5 && !this.seen) { trail.at(own + 0.5, this.p); l.x = this.p.x; l.z = this.p.z; l.v = 4; continue; }
      if (this.at - own > 5) {
        // Fallen behind: round the bends as the others went, not straight up the hill after them.
        trail.at(own + 3, this.p); l.x = this.p.x; l.z = this.p.z; l.v = HUNT.fast * 1.15;
      } else if (cold) {
        // To and fro over the stones, each on his own side, down to where the ground might have kept something.
        const a = this.t * (i ? 0.31 : -0.37) + i * 2.4, q = 5.5 + 2.5 * Math.sin(this.t * 0.23 + i);
        l.x = this.p.x + Math.cos(a) * q; l.z = this.p.z + Math.sin(a) * q; l.v = 2.4;
      } else {
        trail.at(this.at + (i === first ? 2.4 : 0.2) + (v * 0.5) / 3, this.p);
        l.x = this.p.x + (i === first ? 0 : 1.6); l.z = this.p.z; l.v = d > 24 ? HUNT.fast * 1.1 : i === first ? v * lerp(1.18, 0.75, smooth(-9, 7, this.ahead(scout))) + 0.3 : Math.max(2, v);
      }
    }
  }
  /** How far along the trail each of them has come himself. */
  private own = [0, 0]; private idle = [0, 0]; private from = [0, 0];
  private along(i: number): number {
    const { trail, own } = this, { pos } = this.riders[i].steed, d = (k: number): number => Math.hypot(trail.x[k] - pos.x, trail.z[k] - pos.z), last = Math.min(trail.n - 1, Math.ceil(this.at) + 3);
    let k = Math.min(own[i], Math.max(0, last)), best = d(k);
    // A window forward only: the next turn of the road above is near as well, but not yet reached.
    for (let j = k + 1; j <= Math.min(last, k + 9); j++) { const q = d(j); if (q <= best) { best = q; k = j; } }
    return (own[i] = k);
  }
  /** Metres the leading rider is beyond the mark he reads; less than nothing when he hangs back. */
  private ahead(r: Pursuer): number {
    this.trail.at(this.at + 3, this.p);
    const { x, z } = this.p;
    this.trail.at(this.at + 1, this.p);
    const dx = x - this.p.x, dz = z - this.p.z, l = Math.hypot(dx, dz);
    return l < 0.01 ? 0 : ((r.pos.x - (x + this.p.x) / 2) * dx + (r.pos.z - (z + this.p.z) / 2) * dz) / l;
  }
  /** Riding by sight they pass over whole stretches of the trail. */
  private catchUp(x: number, z: number): void {
    const { trail } = this;
    for (let i = Math.min(trail.n - 1, Math.floor(this.at) + 24); i > this.at; i--) if (Math.hypot(trail.x[i] - x, trail.z[i] - z) < 9) { this.at = i; return; }
  }


  /** Riding by the camp: to a point, a long look, and on. */
  private searching(f: Frame): void {
    const { dt, player: p } = f, { riders, lead, route } = this, to = route[Math.min(this.leg, route.length - 1)], scout = riders[0].mood !== 'down' ? riders[0] : riders[1], d = Math.hypot(scout.pos.x - to.x, scout.pos.z - to.z);
    if (this.leg === 0 && d < 3.5) { this.wait += dt; if (this.wait > 11) { this.leg = 1; this.doing = 'leaving'; } }
    else if (this.leg > 0 && d < 4 && this.leg < route.length - 1) this.leg++;
    else if (this.leg === route.length - 1 && d < 5) { this.sleep(to); return; }
    const looking = this.leg === 0 && this.wait > 0;
    riders.forEach((r, i) => {
      const l = lead[i], a = this.t * 0.35 + i * 3.1;
      l.x = to.x + (looking ? Math.cos(a) * 3 : i * 2.4); l.z = to.z + (looking ? Math.sin(a) * 3 : -i * 2.4); l.v = looking ? 0.8 : this.leg ? 3.4 : 3;
      // Both hold the light toward where the hollow is and stare past it.
      r.stare = Math.hypot(r.pos.x - this.eyes.x, r.pos.z - this.eyes.z) < 60 ? this.eyes : null;
    });
    let most = 0;
    for (const r of riders) {
      if (!r.active || r.mood === 'down') continue;
      const q = Math.hypot(r.pos.x - p.pos.x, r.pos.z - p.pos.z), off = angleDelta(Math.atan2(-(this.eyes.x - r.pos.x), this.eyes.z - r.pos.z), Math.atan2(-(p.pos.x - r.pos.x), p.pos.z - r.pos.z));
      const open = this.ctx.ground.sees(r.pos.x, r.pos.y + 2.3, r.pos.z, p.pos.x, p.pos.y + (p.stance === 'crouch' ? 0.7 : 1.3), p.pos.z);
      most = Math.max(most, sightRate(q, 90, off, 1.5, p.exposure, open) + 0.7 * heard(p.noise, q, 0.8) + this.tell);
    }
    this.sure = clamp(this.sure + (most > 0.02 ? most * 0.42 : -0.05) * dt);
    for (const r of riders) r.awareness = this.sure;
    if (this.sure >= 1) { this.rouse(); for (const r of riders) r.stare = null; }
  }
  /** What the camp itself gives away while they look: smoke, light, horses. Per second. */
  tell = 0;

  private listen(f: Frame): void {
    const { dt, player: p } = f, { fire } = this;
    let loud = heard(p.noise, Math.hypot(p.pos.x - fire.x, p.pos.z - fire.z), p.mount === null ? 0.62 : HUNT.ears);
    for (const h of this.herd.horses) if (h.mode === 'following' || h.mode === 'ridden' || h.mode === 'spent') loud = Math.max(loud, heard(h.noise, Math.hypot(h.pos.x - fire.x, h.pos.z - fire.z), HUNT.ears));
    const d = Math.hypot(p.pos.x - fire.x, p.pos.z - fire.z), step = d < 3 && p.stance !== 'crouch' ? 0.3 : 0;
    this.sure = clamp(this.sure + (loud > 0.05 || step ? 0.12 + loud * 0.75 + step : -0.06) * dt);
    this.riders.forEach((r, i) => { r.awareness = this.sure * (i ? 0.8 : 1); });
    if (this.sure >= 1) this.rouse();
  }

  // ------------------------------------------------------------------ light

  private shine(f: Frame, bright: boolean): void {
    const { eye } = f;
    let best = 1e9, other = 1e9, a = -1, b = -1;
    this.riders.forEach((r, i) => {
      const t = this.torches[i], on = bright && r.active && r.mood !== 'down';
      t.group.visible = on;
      if (!on) return;
      const s = r.riding, c = Math.cos(s.yaw), n = Math.sin(s.yaw), x = s.pos.x + c * 0.5 - n * 0.34, z = s.pos.z + n * 0.5 + c * 0.34, y = s.pos.y + 1.12, flick = 1 + 0.12 * Math.sin(f.t * 13 + i * 2) + 0.08 * Math.sin(f.t * 29 + i);
      t.stick.position.set(x, y, z); t.stick.rotation.set(0.12, 0, -0.1);
      t.flame.position.set(x, y + 0.52, z); t.flame.scale.set(0.36, 0.62 * flick, 1); t.flame.rotation.y = Math.atan2(eye.x - x, eye.z - z); t.flame.userData.beat = 1 + i;
      const d = Math.hypot(eye.x - x, eye.y - y, eye.z - z);
      t.glow.position.set(x, y + 0.45, z); t.glow.quaternion.copy(f.camera.quaternion); t.glow.scale.setScalar(Math.max(2.6, d * 0.055) * flick); t.glow.userData.beat = lerp(0.55, 1, smooth(20, 120, d)) * flick;
      if (d < best) { other = best; b = a; best = d; a = i; } else if (d < other) { other = d; b = i; }
    });
    // The two lamps go with the torches; the raiders' own fire takes the lower one while it burns.
    this.lamp(LAMPS.high, a, f, 1); if (!this.ownFire) this.lamp(LAMPS.low, b, f, 0.8);
  }
  /** The low lamp is wanted in the pit. */
  ownFire = false;
  private lamp(l: typeof LAMPS.low, i: number, f: Frame, k: number): void {
    const want = i < 0 ? 0 : 15 * k * (1 + 0.1 * Math.sin(f.t * 11 + i));
    l.intensity = damp(l.intensity, want, 8, f.dt);
    if (i >= 0) { const { x, y, z } = this.torches[i].flame.position; l.position.set(x, y + 0.2, z); }
  }

  // ------------------------------------------------------------------ the contract

  raiseAlarm(): void {}
  callPursuit(): void {}
  within(x: number, z: number, yaw: number, reach: number): Sentry | null { return this.raid.within(x, z, yaw, reach); }
  strike(s: Sentry, how: 'club' | 'arrow' = 'club'): void {
    if (!s.active || s.mood === 'down') return;
    for (const r of this.riders) if (r === s) r.fall();
    this.ctx.bus.emit('blood', { who: s.id, how }); this.rouse();
  }
  hit(ax: number, ay: number, az: number, bx: number, by: number, bz: number): Sentry | null {
    for (const r of this.riders) if (r.active && r.mood !== 'down' && meets(ax, ay, az, bx, by, bz, r.pos.x, r.pos.y + Math.max(0, r.lift - 0.1), r.pos.z, 0.34, 0.95)) return r;
    return null;
  }
  reset(night: NightPlan): void {
    for (const r of this.riders) r.reset(night);
    this.raid.camp.reset(); this.raid.camp.guns.reset();
    this.trail.reset(); this.doing = 'off'; this.at = this.sightings = this.t = this.lost = this.wait = this.leg = this.sure = this.tell = 0; this.near = 999;
    this.seen = this.roused = this.afoot = this.ownFire = this.linger = false;
    for (const t of this.torches) t.group.visible = false;
    this.embers.reset(); this.embers.want = 0; this.ring.visible = false; for (const b of this.blankets) b.visible = false;
  }
  setQuality(q: QualityPreset): void { this.radius = q.lifeRadius; }
}
