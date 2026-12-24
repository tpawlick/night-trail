/** Mission 01, the way home: up out of the desert with riders behind, one night in a cold camp, and over the last ridge before the sun. */
import type { BuildContext, Chores, Crew, Debrief, Frame, Herd, HorseId, PlayerSystem, Spot, Task, Verdict } from '../core/contracts';
import { clamp } from '../engine/noise';
import type { NightSky } from '../world/nightSky';
import { ColdCamp } from './campcraft';
import type { Hunt } from './hunt';
import { FORKS, HOLLOWS, RIDE, RIDGE, THEIR_FIRE, lane, way, type Hollow } from './route';

export type Leg = 'ride' | 'camp' | 'search' | 'rest' | 'dawn' | 'flight';
/** What the raiders brought away from the ranch. Enough to begin the ride again without the raid. */
export interface Loot { horses: HorseId[]; mount: HorseId; raid: Verdict; seconds: number; seed: number; wounds: number }

interface Parts { ctx: BuildContext; herd: Herd; crew: Crew; player: PlayerSystem; hunt: Hunt; camp: ColdCamp; chores: Chores; sky: NightSky; look: { yaw: number; pitch: number }; dim(k: number, text: string): void; /** Whether the keys do anything. */ awake(on: boolean): void }

const TIPS = {
  start: 'They are still behind you. Sand and soft earth keep every print; bare rock and running water keep none. Gallop only where you must.',
  sand: 'Quick going, but a child could follow this. Get off the sand when you can.',
  shelf: 'Rock. Walk or trot: a galloping hoof scars even stone.',
  narrows: 'The stream runs beside you. Ride in it and the trail ends at the water.',
  turns: 'Steep. Let her breathe at the bends, and change horses before she is blown.',
  fork2: 'Grass on one side, a rib of bare rock on the other. The rock is slower and tells nobody anything.',
  pines: 'Find a place to lie up for the night. There are three: a dip on the left, a hollow under the rocks on the right, a windy knoll on the left further on.',
  close: 'Not here, not yet: they are too close behind. Lose them first.',
  make: 'Slide off here with E. The young one will see to the poles.',
  camp: 'Boughs for a roof, a pit for the fire, wood to burn. Dead twigs still on the tree are dry; what lies on the ground will smoke.',
  drill: 'A and D by turns, steady, not fast. Your hands creep down the stick: W brings them back to the top.',
  ember: 'An ember. Hold E to breathe on it, and let go before it flares. Keep the glow in the pale part of the bar.',
  warm: 'Warm your hands while you can. When they come, cover the fire with earth, get low and do not move.',
  riders: 'Riders. Cover the fire, get low, keep still.',
  still: 'Still. Let them look.',
  dawn: 'Up before the light. Mount, and go back to the trail. Their camp is in the pass, and there is no other way.',
  pass: 'Press C to hold the horse to a walk. A trot would wake them. Keep to the right, as far from their fire as the pass allows.',
  steal: 'Their horses stand tied. On foot and quiet you could turn them loose: nobody follows without a horse.',
  flight: 'They have found you. Get up and ride for the ridge!',
  ridge: 'Home is behind that ridge.',
} as const;

export class HomeRide {
  leg: Leg = 'ride';
  readonly home = new Set<HorseId>();
  seconds = 0;
  loot: Loot = { horses: [0, 1], mount: 0, raid: 'clean', seconds: 0, seed: 1, wounds: 0 };
  found = false; campless = false; blood = false; ashes = false; private down = 0;
  private tip = ''; private quiet = [false, false]; private branch: Hollow | null = null; private told = new Set<string>(); private wait = 0; private gone = 0; private late = 0; private still = 0; private stood = 0; private wounds = 0;
  private counting = false;

  constructor(private m: Parts) {
    const { bus } = m.ctx;
    bus.on('horse:out', (e) => { if (this.counting) this.home.add(e.horse); });
    bus.on('blood', () => { if (this.counting) this.blood = true; });
    bus.on('wound', () => { if (this.counting) this.wounds++; });
  }

  // ------------------------------------------------------------------ the beginning

  /** Everything is already reset in the high country; this puts everyone in the saddle. */
  begin(loot: Loot): void {
    const { herd, crew, player, hunt, camp, sky } = this.m, { start } = RIDE;
    this.loot = loot; this.leg = 'ride'; this.home.clear(); this.told.clear(); this.tip = '';
    this.found = this.campless = this.blood = this.ashes = false; this.quiet = [false, false]; this.branch = null;
    this.seconds = this.wait = this.gone = this.late = this.still = this.stood = this.down = this.wounds = 0; this.counting = true;
    camp.reset(); hunt.ownFire = false; this.m.chores.rest = false;
    herd.travel(new Set(loot.horses));
    loot.horses.forEach((id, i) => { const at = RIDE.horses[i]; herd.place(herd.get(id), at.x, at.z, 'following'); });
    const mount = herd.get(loot.mount);
    herd.place(mount, start.x, start.z, 'following');
    player.place(start.x + 1, start.z, 0); player.board(mount); player.state.wounds = Math.min(1, loot.wounds);
    crew.travel(lane(this.quiet, -40), RIDE.boulders, true);
    crew.wait(FORKS[0].at);
    hunt.begin();
    sky.twilight(1, 'west'); sky.twilight(0, 'west', 150);
    this.advise('start');
    // PENDING KEEPER REVIEW: every line the companions speak on the way home is ours.
    crew.say('veteran', 'Three nights, and still they come. Up, into the pines.');
  }

  private once(key: string): boolean { if (this.told.has(key)) return false; this.told.add(key); return true; }
  private advise(key: keyof typeof TIPS): void { if (key === this.tip) return; this.tip = key; this.m.ctx.bus.emit('hint', { key, text: TIPS[key] }); }

  /** The line everyone rides has changed. */
  private reroute(): void {
    const { crew } = this.m, line = lane(this.quiet, -40);
    if (this.branch) {
      // Off the main line where the side trail leaves it.
      const side = way(this.branch.id).pts, k = line.findIndex((p) => p.x === side[0][0] && p.z === side[0][1]);
      line.length = k + 1;
      for (const [x, z] of side.slice(1)) line.push({ x, z });
    }
    crew.travel(line, RIDE.boulders, false);
  }

  /** Where to next, for the pointer: never further than one can be told in a word. */
  get goal(): { x: number; z: number; name: string } {
    const { z } = this.m.player.state.pos, h = this.branch ?? this.m.camp.hollow;
    if (this.leg === 'ride') {
      if (h && z < 800) { GOAL.x = h.x; GOAL.z = h.z; GOAL.name = 'A place to hide'; return GOAL; }
      if (z < 384) { GOAL.x = 0; GOAL.z = 395; GOAL.name = 'The headwall'; return GOAL; }
      if (z < 676) { GOAL.x = 18; GOAL.z = 690; GOAL.name = 'The pines'; return GOAL; }
    }
    GOAL.x = RIDGE.x; GOAL.z = RIDGE.z; GOAL.name = 'Last ridge';
    return GOAL;
  }

  // ------------------------------------------------------------------ every frame

  /** True once it is over. */
  update(f: Frame): boolean {
    const { dt, player: p } = f, { hunt, camp } = this.m;
    this.seconds += dt;
    camp.update(f);
    hunt.ownFire = camp.fire.fire.level > 0.02;
    if (p.down) return (this.down += dt) > 2.5;
    switch (this.leg) {
      case 'ride': this.ride(f); break;
      case 'camp': this.evening(f); break;
      case 'search': this.hide(f); break;
      case 'rest': this.sleep(dt); break;
      default: return this.last(f);
    }
    return this.over(f);
  }

  /** Over the ridge, with whoever is close behind. Can be reached from any part of the way. */
  private over(f: Frame): boolean {
    const { herd } = this.m, { pos } = f.player;
    if (pos.z < RIDGE.z - 2) { this.gone = 0; return false; }
    if (this.leg === 'ride') this.campless = true;
    this.gone += f.dt;
    let coming = false;
    for (const h of herd.horses) if (!this.home.has(h.id) && (h.mode === 'following' || h.mode === 'spent' || h.mode === 'ridden' || h.mode === 'spooked') && Math.hypot(h.pos.x - RIDGE.x, h.pos.z - RIDGE.z) < 90) coming = true;
    return this.gone > 4 && (!coming || this.gone > 16);
  }

  // ---------------------------------------------------------------- up the canyon

  private ride(f: Frame): void {
    const { player: p } = f, { crew, hunt } = this.m, { x, z } = p.pos;
    // Which way round? The veteran waits at the fork until the player has made up his mind.
    FORKS.forEach((k, i) => {
      if (this.told.has(`fork${i}`) || z < k.at.z - 4) { if (!this.told.has(`fork${i}`) && z > k.at.z - 34 && this.once(`ask${i}`)) crew.say('veteran', i ? 'Grass is quick. The rib is quiet. You choose.' : 'Sand is quick. Stone is quiet. You choose.'); return; }
      const a = off(x, z, k.quick), b = off(x, z, k.quiet);
      if (Math.abs(a - b) < 5) return;
      this.once(`fork${i}`); this.quiet[i] = b < a; this.reroute(); crew.wait(FORKS[i + 1]?.at ?? null);
      if (i === 0 && this.quiet[0]) crew.say('youth', 'No tracks here. Good.');
    });
    // He names each hiding place as they come up to it, and on which hand it lies.
    if (!this.branch) for (const h of HOLLOWS) { const [tx, tz] = way(h.id).pts[0]; if (z > tz - 17 && z < tz + 4 && Math.abs(x - tx) < 24 && this.once(`point-${h.id}`)) crew.say('veteran', POINT[h.id]); }
    if (z > 590) {
      let best: Hollow | null = null;
      for (const h of HOLLOWS) if (off(x, z, h.id) < 9 && Math.hypot(x - way(h.id).pts[0][0], z - way(h.id).pts[0][1]) > 10) best = h;
      if (best !== this.branch && (best || z > 780)) { this.branch = best; this.reroute(); if (best && this.once(`see-${best.id}`)) crew.say('veteran', best.id === 'near' ? 'Quick to reach. Quick to find, too.' : best.id === 'deep' ? 'Hidden on three sides. Good.' : 'The wind will take the smoke up here.'); }
    }
    if (hunt.seen && this.once('seen')) crew.say('youth', 'They see us!');
    if (hunt.doing === 'casting' && this.once('lost')) crew.say('youth', 'They have lost it. They are riding in circles.');

    this.m.chores.rest = false;
    for (const h of HOLLOWS) {
      if (Math.hypot(x - h.x, z - h.z) > h.r) continue;
      const near = hunt.seen || hunt.near < 95;
      this.m.chores.rest = !near;
      this.advise(near ? 'close' : 'make');
      if (!near && p.mount === null) { this.settle(h); return; }
      return;
    }
    if (hunt.seen) { this.advise('flight'); return; }
    this.advise(z < 60 ? 'start' : z < 200 ? (x < -4 ? 'shelf' : 'sand') : z < 395 ? 'narrows' : z < 560 ? 'turns' : z < 684 ? 'fork2' : 'pines');
  }

  // ---------------------------------------------------------------- the evening

  private settle(h: Hollow): void {
    const { camp, crew, herd } = this.m;
    this.leg = 'camp'; this.late = 0; this.tip = '';
    camp.pitch(h);
    const face = (s: Spot, to: Spot): { x: number; z: number; yaw: number } => ({ x: s.x, z: s.z, yaw: Math.atan2(-(to.x - s.x), to.z - s.z) }), out = camp.spot(14, 0), hearth = camp.spot(0.7, 0);
    crew.camp(face(camp.spot(0.4, -2), hearth), face(camp.spot(4.6, -5.4), out));
    herd.yard = { ...camp.spot(1.6, 9.4), r: 2.9 };
    crew.say('veteran', 'Here. One night. Nobody sees a fire.');
    this.advise('camp');
  }
  /** Called by the camp as things get done. */
  heard(what: string): void {
    const { crew, camp } = this.m;
    if (what === 'kneel' && camp.drill.phase === 'drill') this.advise('drill');
    else if (what === 'ember') this.advise('ember');
    else if (what === 'scattered') crew.say('veteran', 'Too much breath. Again.');
    else if (what === 'died') crew.say('veteran', 'It wants more breath than that. Again.');
    else if (what === 'lit') { this.advise('warm'); if (camp.wood === 'damp') crew.say('youth', 'It smokes. They will smell it.'); else if (!camp.pit) crew.say('youth', 'I can see that light from here.'); else crew.say('veteran', 'Good. Small, and low.'); }
    else if (what === 'damp') crew.say('veteran', 'Wood off the ground. That will smoke.');
    else if (what === 'roofed') crew.say('youth', 'Dry, and out of the wind.');
  }

  private evening(f: Frame): void {
    const { hunt, camp, crew } = this.m, { dt } = f, h = camp.hollow!;
    this.late += dt;
    // It takes a while to make a camp, and that while they are given; once everything is ready there is no need to wait long.
    const ready = (camp.burned > 6 && camp.boughs > 1) || camp.burned > 16 || this.late > 115;
    hunt.linger = !ready && this.late < 115 && hunt.near < 190 && !hunt.seen;
    if (ready) hunt.hurry(150);
    if (hunt.doing === 'chase' && hunt.near < 40 && hunt.seen) { this.discovered(); return; }
    const plain = hunt.trail.tail(60), near = hunt.near, turn = way(h.id).pts[0];
    if (!hunt.linger && (near < 92 || (hunt.trail.n - hunt.at) * 3 < 62)) {
      this.leg = 'search'; this.stood = 0; hunt.linger = false; crew.say('youth', 'Riders.'); this.advise('riders');
      // What they have to go by decides how close they come: prints, smoke, light, and how open the place is.
      const drawn = clamp(plain * 0.4 + camp.reek * 0.55 + camp.gleam * 0.5 + (1 - h.hidden) * 0.42), out = Math.hypot(turn[0] - h.x, turn[1] - h.z), stand = Math.max(11, Math.min(out, 46 - 34 * drawn));
      const k = stand / out, stop = { x: h.x + (turn[0] - h.x) * k, z: h.z + (turn[1] - h.z) * k };
      hunt.search(stop, h, [{ x: turn[0], z: turn[1] }, { x: 0, z: 800 }, THEIR_FIRE]);
    }
  }

  // ---------------------------------------------------------------- they ride by

  private hide(f: Frame): void {
    const { hunt, camp, crew, herd } = this.m, { player: p } = f;
    this.stood += f.dt;
    let restless = 0;
    for (const h of herd.horses) if (h.mode === 'following' && h.fear > 0.4) restless = 0.05;
    hunt.tell = (camp.gleam > 0.03 ? camp.gleam * 1.1 : 0) + camp.reek * 0.22 + restless;
    if (camp.lit) this.advise('riders'); else this.advise('still');
    if (p.stance === 'crouch' && p.still > 1) this.still += f.dt;
    if (hunt.roused || hunt.doing === 'chase') { this.discovered(); return; }
    if (hunt.sure > 0.45 && this.once('hush')) crew.say('veteran', 'Not a breath.');
    if (hunt.doing === 'asleep' || (hunt.doing === 'leaving' && hunt.near > 75)) { this.leg = 'rest'; this.wait = 0; this.m.awake(false); if (hunt.doing !== 'asleep') hunt.sleep(THEIR_FIRE); crew.say('veteran', 'They have gone to sleep in the pass. So: before the light.'); }
  }
  private discovered(): void {
    const { hunt, camp, crew, herd } = this.m;
    this.found = true; this.leg = 'flight'; hunt.linger = false; hunt.tell = 0; hunt.rouse();
    camp.leave(); herd.yard = null; this.toRidge(); crew.camp(null);
    crew.say('veteran', 'They have found us. Ride!'); this.advise('flight');
  }
  /** From the camp back to the main line and over the ridge. */
  private toRidge(): void {
    const { crew, camp, player } = this.m, { x, z } = player.state.pos, h = camp.hollow, back = h ? [...way(h.id).pts].reverse().map((q) => ({ x: q[0], z: q[1] })) : [];
    const line = lane(this.quiet).filter((q) => q.z > (back.length ? back[back.length - 1].z + 2 : z));
    crew.travel([...(back.length ? back : [{ x, z }]), ...line], RIDE.boulders, false);
  }

  // ---------------------------------------------------------------- the night passes

  private sleep(dt: number): void {
    const { dim, sky, camp, player, crew, hunt, herd } = this.m;
    const was = this.wait;
    this.wait += dt;
    dim(clamp((this.wait - 1.6) / 1.4) * clamp((7 - this.wait) / 1.4), camp.lit || camp.burned > 0 ? 'The stars turn. You sleep with your feet to warm ashes.' : 'The stars turn. Nobody sleeps much without a fire.');
    if (was < 3.4 && this.wait >= 3.4) {
      // Dark now: this is where hours go by.
      if (camp.lit) camp.smother();
      sky.twilight(0.3, 'east'); sky.twilight(1, 'east', 130);
      hunt.sleep(THEIR_FIRE); player.state.wounds = 0;
      const cold = camp.burned < 4, rest = camp.boughs > 1 ? 1 : 0.85;
      for (const h of herd.horses) h.stamina = cold ? 0.6 : rest;
    }
    if (this.wait < 7) return;
    dim(0, ''); this.m.awake(true);
    this.leg = 'dawn'; this.wait = 0; this.toRidge(); crew.wait({ x: 0, z: 800 }); crew.camp(null);
    this.chores();
    crew.say('veteran', 'Up. Before the birds.'); this.advise('dawn');
  }
  private chores(): void {
    const { camp, hunt } = this.m, hearth = camp.spot(0.7, 0);
    const scatter: Task = { id: 'ashes', label: 'Scatter the ashes', x: hearth.x, z: hearth.z, seconds: 1.2, reach: 1.7, pose: 'cut', k: 0, done: () => { this.ashes = true; camp.extra = camp.extra.filter((t) => t !== scatter); camp.refresh(); this.m.crew.say('veteran', 'Good. Nobody was here.'); } };
    const at = hunt.theirHorses[0], loose: Task = { id: 'loose', label: 'Turn their horses loose', x: at.x, z: at.z, seconds: 2.4, reach: 2.6, pose: 'cut', k: 0, done: () => { hunt.scatter(); camp.extra = camp.extra.filter((t) => t !== loose); camp.refresh(); this.m.crew.say('youth', 'Now let them walk home.'); } };
    camp.extra = camp.burned > 0 ? [scatter, loose] : [loose]; camp.refresh();
  }

  // ---------------------------------------------------------------- before the sun

  private last(f: Frame): boolean {
    const { hunt, crew, camp, herd } = this.m, { player: p } = f, { x, z } = p.pos;
    if (this.leg === 'dawn') {
      // Where he climbs down the horses stand and wait for him.
      if (p.mount !== null) herd.yard = null; else if (!herd.yard && !hunt.roused) herd.yard = { x, z, r: 3.2 };
      if (hunt.roused && !this.found && !hunt.afoot) { this.found = true; camp.leave(); crew.wait(null); crew.say('youth', 'They are up. Ride!'); this.advise('flight'); }
      else if (hunt.roused && hunt.afoot) this.advise('ridge');
      else if (z > 836) this.advise('ridge');
      else if (Math.hypot(x - THEIR_FIRE.x, z - THEIR_FIRE.z) < 34 && p.mount === null && !hunt.afoot) this.advise('steal');
      else if (z > 778) { this.advise('pass'); if (this.once('pass')) crew.say('veteran', 'Softly now.'); } else if (z < 770) this.advise('dawn');
      if (z > 792) crew.wait(null);
    }
    if (this.found && p.mount !== null) crew.wait(null);
    return this.over(f);
  }

  // ------------------------------------------------------------------ how it is told

  get count(): number { let n = 0; for (const id of this.loot.horses) if (this.home.has(id)) n++; return n; }

  finish(): Debrief {
    this.counting = false;
    const { player: { state: p }, hunt, camp } = this.m, { loot } = this, n = this.count, ghost = !this.found && hunt.sightings === 0;
    const verdict: Verdict = p.down ? 'caught' : loot.raid === 'blood' || this.blood ? 'blood' : n === 0 ? 'empty' : n === 1 ? 'lean' : this.found || this.campless ? 'loud' : ghost && loot.raid === 'master' ? 'master' : 'clean';
    const [title, line] = WORDS[verdict], notes: string[] = [], names = ['No horse', 'One horse', 'Two horses', 'Three horses', 'All four horses'];
    notes.push(p.down ? p.down : `${names[n]} came over the last ridge${n && n < loot.horses.length ? `, of ${loot.horses.length} that left the ranch` : ''}.`);
    if (!p.down) {
      notes.push(hunt.sightings === 0 ? 'The riders never once saw you.' : hunt.sightings === 1 ? 'They had you in sight once.' : `They had you in sight ${hunt.sightings} times.`);
      if (this.campless) notes.push('You rode through the night without a rest. The horses will be lame for weeks.');
      else if (camp.hollow) notes.push(`You slept in ${camp.hollow.name}, ${camp.boughs > 1 ? 'under a good roof of boughs' : camp.boughs ? 'under half a roof' : 'under the stars'}${camp.burned > 0 ? (camp.pit && camp.wood === 'dry' ? ', beside a fire nobody saw' : camp.wood === 'damp' ? ', beside a fire that smoked' : ', beside a fire that shone') : ', without a fire'}.`);
      if (this.ashes) notes.push('You left nothing in the hollow but bent grass.');
      if (hunt.afoot) notes.push('Their horses are somewhere in the hills. They will be walking home.');
      if (this.wounds) notes.push('You carry a wound home.');
    }
    return { verdict, title, line, horses: n, seconds: loot.seconds + this.seconds, notes };
  }
  stop(): void { this.counting = this.m.chores.rest = false; }
}

const GOAL = { x: 0, z: 0, name: '' };
const POINT = { near: 'A dip, there on the left. Close to the trail.', deep: 'On the right, down under the rocks. Deep.', high: 'Left, up the knoll. The last place before the pass.' } as const;

/** Metres from the middle of a way. */
function off(x: number, z: number, id: string): number {
  const { pts } = way(id);
  let best = 1e9;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1], dx = bx - ax, dz = bz - az, t = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz));
    best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t));
  }
  return best;
}

// PENDING KEEPER REVIEW: how a raid is judged here, and every line below. The words are ours, not anyone's testimony.
const WORDS: Record<Verdict, [string, string]> = {
  master: ['MASTER RAID', 'Horses taken in the dark, a trail that ends at the water, a camp nobody found. Behind you nobody is dead, and nobody knows which way you went.'],
  clean: ['HOME', 'The horses come down through the grass in the first light, and behind you the hills are empty.'],
  lean: ['ONE HORSE', 'Everyone is home, and there is one horse to show for it. There will be other nights.'],
  loud: ['HARD-WON', 'You are home, and so are the horses, but they know this trail now. Somebody will have to watch it.'],
  blood: ['BLOOD SPILLED', 'You are home with horses, and with a death. They will not come for the horses now. They will come for that.'],
  caught: ['TAKEN', 'The others wait behind the ridge until the sun is high, then go home without you.'],
  empty: ['NOTHING TO SHOW', 'You are all home. The horses are not.'],
};
