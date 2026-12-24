/**
 * Automatic riders for the way home, run through tools/home.mjs without drawing. They press the same keys a person would.
 */
const P = () => g.player.state, H = g.home, hunt = g.hills.hunt, camp = g.hills.camp, dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const { lane, way, HOLLOWS, FORKS, RIDGE, THEIR_FIRE } = await import('/src/ride/route.ts');
const diary = [];
const note = (s) => { const q = P(); diary.push(`${H.seconds.toFixed(0).padStart(4)}s (${q.pos.x.toFixed(0)},${q.pos.z.toFixed(0)}) ${s}`); };
for (const [k, f] of Object.entries({ 'horse:spook': (e) => `horse ${e.horse} spooked`, 'horse:out': (e) => `horse ${e.horse} over the ridge`, wound: () => 'WOUNDED', 'player:down': (e) => `DOWN ${e.how ?? ''}`, shot: (e) => `shot from ${e.x.toFixed(0)},${e.z.toFixed(0)}`, say: (e) => `${e.who}: ${e.text}`, blood: (e) => `BLOOD ${e.who}` })) {
  globalThis.__home ??= {}; globalThis.__home[k]?.();
  globalThis.__home[k] = g.bus.on(k, (e) => note(f(e)));
}
const BEGAN = performance.now(), over = () => g.phase !== 'raid' || !!globalThis.__until?.() || performance.now() - BEGAN > (globalThis.__budget ?? 30e3);
let watch = 0, leg = '', doing = '';
/** The riders, every ten seconds and whenever their mind changes. */
const slow = [0, 0];
const look = () => {
  hunt.sentries.forEach((r, i) => { if (r.active && (hunt.doing === 'trail' || hunt.doing === 'casting')) { if (r.steed.speed < 0.5) { if (++slow[i] === 120) note(`! rider ${i} stands at ${r.pos.x.toFixed(1)},${r.pos.z.toFixed(1)}; wants ${hunt.lead[i].x.toFixed(1)},${hunt.lead[i].z.toFixed(1)} at ${hunt.lead[i].v.toFixed(1)}`); } else slow[i] = 0; } });
  if (H.leg !== leg) note(`== ${leg = H.leg}`);
  if (hunt.doing !== doing) note(`riders ${doing} -> ${doing = hunt.doing}, ${hunt.near.toFixed(0)} m off, ${((hunt.trail.n - hunt.at) * 3).toFixed(0)} m of trail`);
  if (H.seconds < watch) return; watch = H.seconds + 12;
  const m = P().mount, h = m === null ? null : g.herd.get(m);
  note(`. riders ${hunt.doing} ${hunt.near.toFixed(0)} m, trail ${((hunt.trail.n - hunt.at) * 3).toFixed(0)} m, plain ${hunt.trail.now.toFixed(2)}, ${P().surface} ${P().speed.toFixed(1)} m/s${h ? `, horse ${h.stamina.toFixed(2)}` : ''}, with me ${g.herd.horses.filter((q) => q.mode === 'following').length}, crew ${g.crew.raiders.map((r) => `${r.pos.x.toFixed(0)},${r.pos.z.toFixed(0)}`).join(' ')}`);
};
const run = (sec, each) => D.skip(sec, (t) => { look(); return over() || each?.(t); });
/** Along a line of points until `until`; `pace(p)` says 'walk', 'trot' or 'gallop'. */
function follow(line, pace, until, max = 420) {
  let i = 0, last = { x: P().pos.x, z: P().pos.z }, stuck = 0, side = 0, held = 0;
  return run(max, (t) => {
    const p = P().pos;
    if (until?.()) return true;
    const bend = p.z > 398 && p.z < 585;
    while (i < line.length - 1 && dist(p, line[i]) < (bend ? 3.5 : 7)) i++;
    // Past it already? On to the next.
    while (!bend && i < line.length - 1 && (line[i + 1].x - line[i].x) * (p.x - line[i].x) + (line[i + 1].z - line[i].z) * (p.z - line[i].z) > 0) i++;
    if (i === line.length - 1 && dist(p, line[i]) < 4) return true;
    D.face(line[i].x, line[i].z);
    if (t - stuck > 1.5) { side = dist(p, last) < 0.6 ? (side > 0 ? -1 : 1) : 0; last = { x: p.x, z: p.z }; stuck = t; }
    const k = pace(p); held = (held + 1) % 24;
    D.keys(...(k === 'walk' ? ['KeyW'] : k === 'gallop' ? ['KeyW', 'ShiftLeft'] : ['KeyW']), ...(side ? [side > 0 ? 'KeyD' : 'KeyA'] : []));
    return false;
  });
}
function go(x, z, near = 1.2, max = 40, how = []) { return run(max, () => { if (dist(P().pos, { x, z }) < near) return true; D.face(x, z); D.keys('KeyW', ...how); return false; }); }
const hold = (until, max = 8) => run(max, () => { if (until()) { D.keys(); return true; } D.keys('KeyE'); return false; });
const low = (on) => { if (P().mount === null && (P().stance === 'crouch') !== on) { D.tap('KeyC'); run(0.1); } };
const task = (id) => g.chores.tasks.find((t) => t.id === id);
function chore(id) {
  const had = camp.boughs, t = task(id); if (!t) { note(`no task ${id}`); return false; }
  go(t.x, t.z, Math.max(0.7, t.reach - 0.7), 30); D.keys(); run(0.25); D.face(t.x, t.z); run(0.1);
  hold(() => task(id) !== t || g.chores.hands !== null || camp.boughs > had, t.seconds + 3); D.keys(); run(0.35);
  const ok = task(id) !== t || g.chores.hands !== null || camp.boughs > had; note(`${ok ? 'did' : 'FAILED'} ${id}`); return ok;
}
/** The drill: a stroke every `beat` seconds, hands up when low, breath held between two marks. */
function drill(beat = 0.24, sloppy = 0) {
  let next = 0, side = 0, up = false, blow = false;
  const t = run(45, (t) => {
    if (!g.chores.hands) return true;
    const d = camp.drill;
    if (d.phase === 'drill') {
      if (d.hands < 0.12) up = true; if (d.hands > 0.95) up = false;
      if (up) { D.keys('KeyW'); return false; }
      if (t >= next) { next = t + beat * (1 + sloppy * (Math.random() - 0.5)); side = 1 - side; D.keys(side ? 'KeyA' : 'KeyD'); }
    } else { if (d.glow > 0.76 + sloppy * 0.1) blow = false; if (d.glow < 0.58 - sloppy * 0.1) blow = true; D.keys(...(blow ? ['KeyE'] : [])); }
    return false;
  });
  D.keys(); note(`drill ${t.toFixed(1)} s, lit ${camp.lit}`); return camp.lit;
}
const slideOff = () => { D.keys('KeyS'); run(4, () => P().speed < 0.5); hold(() => P().mount === null, 4); run(0.8); };
function mountUp() {
  const h = [...g.herd.horses].filter((q) => q.mode === 'following' || q.mode === 'spent').sort((a, b) => dist(a.pos, P().pos) - dist(b.pos, P().pos))[0];
  if (!h) return false;
  run(25, (t) => { if (P().mount !== null) return true; const d = dist(h.pos, P().pos); if (Math.abs((t % 6) - 5) < 0.017) note(`  to horse ${h.id} ${h.mode} at ${h.pos.x.toFixed(1)},${h.pos.z.toFixed(1)}, ${d.toFixed(1)} m, fear ${h.fear.toFixed(2)}, offered ${P().action?.label ?? '-'}`); D.face(h.pos.x, h.pos.z); D.keys(...(d > 1.5 ? ['KeyW'] : ['KeyE'])); return false; });
  D.keys(); return P().mount !== null;
}
/** Changes horses when this one is blown and another runs alongside. */
let swap = 0;
const fresh = (at = 0.3) => { const m = P().mount; if (m === null || H.seconds < swap || g.herd.get(m).stamina > at) return; swap = H.seconds + 6; if (P().action?.label?.startsWith('Leap')) { const was = m; hold(() => P().mount !== was, 1.2); note(`now on ${P().mount}`); } };
const report = () => { const r = g.last ?? {}; return { end: g.phase !== 'raid' ? r.title : 'still out', cost: (performance.now() - BEGAN) / 1000 / Math.max(1, H.seconds), verdict: r.verdict, horses: H.count, seconds: H.seconds, sightings: hunt.sightings, leg: H.leg, notes: r.notes, diary }; };

function home({ quiet = [true, true], hollow = 'deep', pace, water = true, wood = 'dry', pit = true, boughs = true, fire = true, cover = true, still = true, ashes = true, steal = false, dawn = 'walk', alert = true }) {
  const side = hollow ? way(hollow).pts.map(([x, z]) => ({ x, z })) : [], first = side[0], up = lane(quiet).filter((q) => q.z > 20), h = HOLLOWS.find((q) => q.id === hollow);
  let line = up;
  if (water) { const a = up.findIndex((q) => q.z > 200), b = up.findIndex((q) => q.z >= 395); line = [...up.slice(0, a), { x: 0, z: 208 }, { x: -11.5, z: 233 }, { x: -21, z: 266 }, { x: -13.5, z: 300 }, { x: 2, z: 336 }, { x: 4.5, z: 372 }, ...up.slice(b)]; }
  if (first) { const k = line.findIndex((q) => q.x === first.x && q.z === first.z); line = [...line.slice(0, k + 1), ...side.slice(1)]; }
  // He looks at what the riders are doing: in sight he gallops, close behind he hurries wherever the ground is plain anyway.
  let haste = false;
  const step = (p) => {
    const gap = (hunt.trail.n - hunt.at) * 3, m = P().mount, s = m === null ? 0 : g.herd.get(m).stamina, hard = P().surface === 'rock' || P().surface === 'water';
    fresh(); if (!alert) return pace(p);
    if (hunt.doing !== 'behind' && gap < 120) haste = true; else if (gap > 190) haste = false;
    return hunt.seen || (haste && !hard && s > 0.35) ? 'gallop' : pace(p);
  };
  follow(line, step, () => (h ? dist(P().pos, h) < h.r - 3 : false), 600);
  if (over() || !h) { if (!over()) run(20); return report(); }
  note(`in the hollow; freshest ${Math.max(...g.herd.horses.map((q) => (q.mode === 'lost' ? 0 : q.stamina))).toFixed(2)}`);
  for (let k = 0; k < 20 && !over() && (hunt.seen || hunt.near < 95); k++) run(2);
  slideOff(); run(0.5);
  if (H.leg !== 'camp') { note(`no camp: leg ${H.leg}, mount ${P().mount}`); }
  if (H.leg === 'camp') {
    if (boughs) { chore('cut1'); chore('lay'); chore('cut2'); chore('lay'); }
    if (fire) { if (pit) chore('pit'); chore(wood); for (let k = 0; k < 3 && !camp.lit && !over(); k++) { if (chore('drill')) drill(); } }
    note(`camp ready: boughs ${camp.boughs} pit ${camp.pit} wood ${camp.wood} lit ${camp.lit}`);
    D.keys(); run(260, () => H.leg !== 'camp');
  }
  if (H.leg === 'search') {
    if (cover && camp.lit) chore('cover');
    D.keys(); run(0.6); if (still) low(true);
    let peak = 0; run(150, () => { peak = Math.max(peak, hunt.sure); return H.leg !== 'search'; }); note(`searched, surest ${peak.toFixed(2)}`);
  }
  if (H.leg === 'rest') run(12, () => H.leg !== 'rest');
  if (H.leg === 'dawn' && ashes && task('ashes')) chore('ashes');
  if (steal && H.leg === 'dawn') { note(`mounted ${mountUp()}`); follow([...side].reverse().concat([{ x: -8, z: 792 }]), () => 'trot', () => P().pos.z > 786, 90); slideOff(); low(true); go(-9, 806, 2, 60); go(-8, 826, 2, 60); const t = task('loose'); if (t) { go(t.x, t.z, 1.6, 40); note(`by their horses, sure ${hunt.sure.toFixed(2)}`); chore('loose'); } }
  low(false); if (!over()) note(`mounted ${mountUp()}`);
  const back = [...side].reverse(), rest = [...back, { x: -7, z: 806 }, { x: -10, z: 826 }, { x: -7, z: 846 }, { x: 0, z: 866 }, { x: 0, z: 880 }].filter((q, i) => i < back.length || q.z > first.z + 2);
  const rein = (on) => { if (P().mount !== null && P().gentle !== on) { D.tap('KeyC'); } };
  follow(rest, () => { const w = !hunt.roused && dawn === 'walk' && P().pos.z > 770 && P().pos.z < 856; rein(w); return (H.leg === 'flight' || hunt.roused ? 'gallop' : P().pos.z > 770 && P().pos.z < 856 ? dawn : 'trot'); }, null, 200);
  D.keys(); run(20); return report();
}
const plays = {
  /** Shift and W the whole way, on the quick ground. */
  rush: () => home({ quiet: [false, false], water: false, hollow: null, pace: () => 'gallop', alert: false }),
  /** The same, but he does stop at the first hollow and does nothing there. */
  lazy: () => home({ quiet: [false, false], water: false, hollow: 'near', pace: () => 'gallop', boughs: false, fire: false, still: false, cover: false, ashes: false, dawn: 'trot' }),
  /** Quick on sand, slow on stone, in the stream, deep hollow, everything done well. */
  careful: () => home({ pace: (p) => (p.z < 62 ? 'gallop' : p.z < 200 ? 'trot' : 'trot') }),
  /** As a sensible person might at the first try: the quick ways at a trot, the near hollow, a good camp. */
  fair: () => home({ quiet: [false, true], hollow: 'near', pace: () => 'trot' }),
  high: () => home({ quiet: [true, false], hollow: 'high', pace: () => 'trot' }),
  /** Damp wood and no pit: must be found. */
  smoky: () => home({ hollow: 'near', pace: () => 'trot', wood: 'damp', pit: false, cover: false }),
  trot: () => home({ pace: () => 'trot', dawn: 'trot' }),
  /** No fire at all, no roof. */
  bare: () => home({ hollow: 'near', pace: () => 'trot', fire: false, boughs: false }),
  /** Lies up in the nearest place, builds nothing, stands about in the open. */
  upright: () => home({ hollow: 'near', pace: () => 'trot', fire: false, boughs: false, still: false }),
  /** Turns their horses loose on the way out. */
  thief: () => home({ pace: () => 'trot', steal: true }),
  /** Everything right until the pass, then a gallop through it. */
  loud: () => home({ pace: () => 'trot', dawn: 'gallop' }),
};
