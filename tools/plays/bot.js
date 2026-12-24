/**
 * Automatic players, run through tools/stage.mjs without drawing:
 *   node tools/play.mjs careful 1     node tools/play.mjs rush 1 2 3     node tools/play.mjs all
 * Each returns how the night ended and a short diary. They press the same keys a person would.
 */
const S = () => D.state(), P = () => g.player.state, dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const diary = [];
const note = (s) => { const q = P(); diary.push(`${g.rules.seconds.toFixed(0).padStart(4)}s (${q.pos.x.toFixed(0)},${q.pos.z.toFixed(0)}) ${s}`); };
for (const [k, f] of Object.entries({ alarm: (e) => `ALARM: ${e.cause}`, 'horse:spook': (e) => `horse ${e.horse} spooked`, 'horse:out': (e) => `horse ${e.horse} out`, 'horse:lost': (e) => `horse ${e.horse} lost`, 'hobble:cut': (e) => `hobble ${e.horse} cut by ${e.by}`, 'gate:open': (e) => `gate open by ${e.by}`, mount: (e) => `${e.by} on horse ${e.horse}${e.swap ? ' (changed over)' : ''}`, wound: (e) => `wound: ${e.cause}`, pursuit: (e) => `${e.riders} riders`, blood: (e) => `BLOOD ${e.who} ${e.how}`, sentry: (e) => (e.mood === 'calm' ? '' : `${e.id} ${e.mood}`), 'player:down': (e) => `down: ${e.cause}` })) {
  globalThis.__subs ??= {};
  globalThis.__subs[k]?.();
  globalThis.__subs[k] = g.bus.on(k, (e) => { const s = f(e); if (s) note(s); });
}
const over = () => g.phase !== 'raid' || !!globalThis.__halt?.();
const LIMIT = 900;
/** Step the night; `each` steers. */
let sniff = 0;
/** While the dog is uneasy: what reaches it, twice a second. */
const nosy = () => {
  const d = g.watch.dog, p = P().pos; if (g.rules.alarmRaised || d.awareness < 0.12 || g.rules.seconds < sniff) return; sniff = g.rules.seconds + 1;
  const horses = g.herd.horses.filter((h) => h.mode === 'following' && dist(h.pos, d.pos) < 12).length;
  note(`dog ${d.mood} ${d.awareness.toFixed(2)} at ${d.pos.x.toFixed(0)},${d.pos.z.toFixed(0)}, ${dist(p, d.pos).toFixed(0)} m off; scent ${senses.scent(p, d.pos, g.frame.wind).toFixed(2)} noise ${P().noise.toFixed(0)} horses near it ${horses}`);
};
const run = (sec, each) => D.skip(sec, (t) => { if (globalThis.__nosy) nosy(); globalThis.__seen?.(); if (P().mount !== null && P().pos.z > 60) globalThis.__strike?.(); return over() || g.rules.seconds > LIMIT || each?.(t); });
const low = (on) => { if ((P().stance === 'crouch') !== on && P().stance !== 'mounted') { D.tap('KeyC'); run(0.1); } };
/** Walk to a place; `how`: extra keys; `wait`: hold still while true. */
function go(x, z, { how = [], near = 1.2, max = 120, wait } = {}) {
  let stuck = 0, last = { x: P().pos.x, z: P().pos.z }, side = 0;
  return run(max, (t) => {
    if (dist(P().pos, { x, z }) < near) return true;
    if (wait?.()) { D.keys(); return false; }
    D.face(x, z);
    if (t - stuck > 1.2) { side = dist(P().pos, last) < 0.35 ? (side > 0 ? -1 : 1) : 0; last = { x: P().pos.x, z: P().pos.z }; stuck = t; }
    D.keys('KeyW', ...how, ...(side ? [side > 0 ? 'KeyD' : 'KeyA'] : []));
    return false;
  });
}
/** What a watchful person fears about standing at a spot: his smell reaching the dog, eyes finding him, company too near. */
function risk(q, moving) {
  const w = g.watch, wind = g.frame.wind, d = dist(w.dog.pos, q), sleeping = w.dog.mood === 'asleep';
  let r = 0;
  if (w.dog.mood !== 'cowed') r += senses.scent(q, w.dog.pos, wind) * (sleeping ? 1.2 : 2.4) + Math.max(0, (sleeping ? 7 : 15) - d) / 15;
  const lit = senses.lightAt(q.x, q.z, P().moon ?? 1, g.world.fire), seen = senses.exposure({ stance: 'crouch', speed: moving ? 1.4 : 0, still: moving ? 0 : 2 }, lit, g.ground.cover?.(q.x, q.z) ?? 0);
  for (const s of w.sentries) {
    if (!s.active || s.mood === 'down') continue;
    const e = dist(s.pos, q), off = Math.atan2(Math.sin(Math.atan2(-(q.x - s.pos.x), q.z - s.pos.z) - s.yaw), Math.cos(Math.atan2(-(q.x - s.pos.x), q.z - s.pos.z) - s.yaw)), walker = s.id === 'walker';
    r += 2.2 * senses.sightRate(e, walker ? 30 : 15, off, walker ? 0.95 : 1.31, seen, 1) + Math.max(0, 7 - e) / 5;
  }
  return r;
}
/** To a place by the way that worries him least: every third of a second he picks a direction, or waits. */
function sneak(x, z, { near = 1.5, max = 240, eager = 0.5 } = {}) {
  let next = 0, goal = null, idle = 0;
  return run(max, (t) => {
    const p = P().pos, d = dist(p, { x, z });
    if (d < near || g.rules.alarmRaised) return true;
    if (t >= next) {
      next = t + 0.33; goal = null;
      let best = -risk(p, false) - 0.02 + Math.min(0.25, idle * 0.004), base = Math.atan2(-(x - p.x), z - p.z);
      for (let i = -5; i <= 5; i++) {
        const a = base + i * 0.42, q = { x: p.x - Math.sin(a) * 2.6, z: p.z + Math.cos(a) * 2.6 };
        if (Math.abs(g.ground.height(q.x, q.z) - g.ground.height(p.x, p.z)) > 1.6 || g.ground.inside?.(q.x, q.z)) continue;
        const v = (d - dist(q, { x, z })) / 2.6 * eager - risk(q, true);
        if (v > best) { best = v; goal = q; }
      }
      idle = goal ? 0 : idle + 0.33;
    }
    if (goal) { D.face(goal.x, goal.z); D.keys('KeyW'); } else D.keys();
    return false;
  });
}
const stop = (s = 0) => { D.keys(); run(s); };
/** Walk toward a spot until the screen offers this deed, as a person would, then hold E till it is done. */
function deed(label, spot, done, { how = [], max = 60, wait } = {}) {
  const offered = () => P().action?.label === label;
  let mark = 0, last = { ...P().pos }, side = 0, flip = 1;
  run(max, (t) => {
    if (done() || offered()) return true;
    if (wait?.()) { D.keys(); mark = t; last = { x: P().pos.x, z: P().pos.z }; return false; }
    const q = spot(); D.face(q.x, q.z);
    // Blocked by a flank or a post: step round it.
    if (t - mark > 1) { if (dist(P().pos, last) < 0.3) { flip = -flip; side = 2.2 * (side ? 1.5 : 1); } mark = t; last = { x: P().pos.x, z: P().pos.z }; }
    side = Math.max(0, side - 1 / 60);
    if (side > 0) D.keys(flip > 0 ? 'KeyD' : 'KeyA', 'KeyW', ...how); else if (dist(P().pos, q) > 0.5) D.keys('KeyW', ...how); else D.keys();
    return false;
  });
  D.keys();
  if (!offered()) { const h = g.herd.nearest(P().pos.x, P().pos.z, 9, () => true); note(`never offered: ${label} (${P().action?.label ?? 'nothing'}); nearest horse ${h ? `${h.id} ${h.mode} fear ${h.fear.toFixed(2)} at ${dist(P().pos, h.pos).toFixed(1)} m` : 'none'}, ${P().stance}, y ${P().pos.y.toFixed(1)}`); return false; }
  hold(done, 16);
  return done();
}
const feet = (h) => ({ x: h.pos.x - Math.sin(h.yaw) * 0.41, z: h.pos.z + Math.cos(h.yaw) * 0.41 });
const openGate = (o) => deed('Draw the rails', () => g.world.gate, () => g.world.gate.open > 0.99, o);
const cutHobble = (id, o) => deed('Cut the hobble', () => feet(g.herd.get(id)), () => g.rules.cut.has(id), o);
/** Hold E until something changes. */
function hold(done, max = 14) { D.keys('KeyE'); run(max, () => done()); D.keys(); run(0.1); }
/** A cautious person's rule: freeze while anyone nearby is uneasy or a guard looks this way close by. */
const uneasy = () => {
  const w = g.watch, p = P().pos;
  if (w.dog.awareness > 0.22) return true;
  for (const s of w.sentries) if (s.active && s.mood !== 'down') { if (s.awareness > 0.16) return true; if (s.id === 'walker' && dist(s.pos, p) < 17) return true; }
  return false;
};
const end = () => { D.keys(); const s = S(); const d = document.querySelector('.debrief.on h2')?.textContent; return { end: d ?? s.phase, seconds: s.seconds, out: s.out.length, lost: s.lost.length, status: s.status, closest: s.closest, wounds: s.player.wounds, at: [s.player.x, s.player.z], notes: [...document.querySelectorAll('.debrief.on li')].map((e) => e.textContent), diary }; };

const PATH_DOWN = [[83, -21], [80, -17.5], [76.5, -14.5], [71, -13.5], [66, -14.5], [61, -15], [52, -14]];
const UP = [[4, -2], [6, 24], [9, 52], [8, 84], [-3, 112], [4, 146], [24, 172], [16, 206], [-12, 232], [-20, 256], [-8, 290], [-1, 306]];

/** Lies still until something holds, or patience runs out. */
const watchFor = (ok, max) => { D.keys(); run(max, () => g.rules.alarmRaised || ok()); };
/** The worst spot on the straight way from here to there, as things stand now. */
function worst(x, z) { const p = P().pos, n = 8; let w = 0; for (let i = 1; i <= n; i++) w = Math.max(w, risk({ x: p.x + (x - p.x) * i / n, z: p.z + (z - p.z) * i / n }, true)); return w; }

/** Everything done as the tips advise. */
function careful() {
  low(false);
  for (const [x, z] of PATH_DOWN) go(x, z, { wait: uneasy });
  low(true);
  // From cover to cover, across the wind: the boulder, then the juniper that looks along the front of the pen.
  for (const [x, z] of [[49, -20], [42.6, -26], [32.8, -21.5]]) { watchFor(() => worst(x, z) < 0.3, 60); sneak(x, z, { near: 1.2 }); }
  const { dog } = g.watch, gate = g.world.gate;
  // The dog goes round and round. Its nose is harmless only while it is over by the house.
  const dogWest = () => dog.mood === 'cowed' || dog.mood === 'asleep' || (dog.pos.x < -13.5 && dog.pos.z < -31);
  watchFor(() => dogWest() && worst(gate.x + 1.5, gate.z + 1.4) < 0.3, 330);
  note(`goes in; dog at ${dog.pos.x.toFixed(0)},${dog.pos.z.toFixed(0)}`);
  sneak(gate.x + 1.5, gate.z + 1.4, { near: 1.6, eager: 1.2 });
  openGate({});
  go(gate.x, gate.z - 3, { near: 1 });
  const left = new Set([0, 1, 2, 3]);
  while (left.size && !over() && !g.rules.alarmRaised) {
    // Two are enough when the dog comes back round the fire.
    if (g.rules.cut.size >= 2 && dog.mood !== 'cowed' && dog.mood !== 'asleep' && dog.pos.z > -31 && dog.pos.x > -22) break;
    const id = left.has(0) ? 0 : [...left].sort((a, b) => dist(P().pos, g.herd.get(a).pos) - dist(P().pos, g.herd.get(b).pos))[0];
    left.delete(id);
    if (g.herd.get(id).mode === 'hobbled') cutHobble(id, { max: 25 });
  }
  D.tap('Digit3');
  return ride();
}
/** As careful, but he lets the others do the gate: whistle 2 from the juniper, in when the rails are down, whistle 3 once clear. */
function helped() {
  low(false);
  for (const [x, z] of PATH_DOWN) go(x, z, { wait: uneasy });
  low(true);
  D.tap('Digit2');
  for (const [x, z] of [[49, -20], [42.6, -26], [32.8, -21.5]]) { watchFor(() => worst(x, z) < 0.3, 60); sneak(x, z, { near: 1.2 }); }
  const { dog } = g.watch, gate = g.world.gate, dogWest = () => dog.mood === 'cowed' || dog.mood === 'asleep' || (dog.pos.x < -13.5 && dog.pos.z < -31);
  watchFor(() => gate.open > 0.99, 300);
  watchFor(() => dogWest() && worst(gate.x + 1.5, gate.z + 1.4) < 0.3, 300);
  note(`goes in; dog at ${dog.pos.x.toFixed(0)},${dog.pos.z.toFixed(0)}`);
  sneak(gate.x + 1, gate.z + 1.4, { near: 1.6, eager: 1.2 });
  go(gate.x, gate.z - 3, { near: 1 });
  for (const id of [0, 1, 2, 3]) {
    if (over() || g.rules.alarmRaised || (g.rules.cut.size >= 2 && dog.mood !== 'cowed' && dog.mood !== 'asleep' && dog.pos.z > -31 && dog.pos.x > -22)) break;
    if (g.herd.get(id).mode === 'hobbled') cutHobble(id, { max: 25 });
  }
  return ride();
}
/** Out of the gate, north, up on a horse, home. */
function ride() {
  low(false);
  if (P().mount === null) {
    low(!g.rules.alarmRaised); for (const [x, z] of [[4, -28], [4, -20], [5, 2], [6, 24], [9, 46]]) { if (!g.rules.alarmRaised) sneak(x, z, { near: 2.5, max: 90, eager: 0.9 }); if (g.rules.alarmRaised) { low(false); go(x, z, { near: 2.5, max: 60 }); } }
    stop(1);
    const h = g.herd.nearest(P().pos.x, P().pos.z, 60, (q) => q.mode === 'following' || q.mode === 'loose' || q.mode === 'spent');
    if (h) { run(30, () => { if (dist(P().pos, h.pos) < 1.8) return true; D.face(h.pos.x, h.pos.z); D.keys('KeyW'); return false; }); D.face(h.pos.x, h.pos.z); hold(() => P().mount !== null, 8); }
    note(P().mount === null ? 'on foot' : `riding ${P().mount}`);
  }
  for (const [x, z] of UP.filter((q) => q[1] > P().pos.z + 4)) go(x, z, { near: 6, max: 90, how: P().mount !== null && g.herd.get(P().mount).stamina > 0.35 ? ['ShiftLeft'] : [] });
  run(25);
  return end();
}
/** Shift and W, straight at the corral and the nearest horse. Must never succeed. */
function rush() {
  low(false);
  const J = { how: ['ShiftLeft'], near: 2, max: 60 };
  for (const [x, z] of PATH_DOWN) go(x, z, J);
  go(18, -10, J); go(4, -21, J);
  openGate({ how: ['ShiftLeft'], max: 30 });
  go(g.world.gate.x, g.world.gate.z - 3, { ...J, near: 1 });
  for (const id of [0, 1]) cutHobble(id, { how: ['ShiftLeft'], max: 25 });
  if (!over()) hold(() => P().mount !== null, 6);
  if (P().mount !== null) go(4, -20, { ...J, near: 4 });
  return ride();
}
/** A quiet raid spoiled at the last moment: a guard is struck down as the horses leave. Follows the riders and the companions. */
function spilled() {
  let next = 0;
  const watch = g.simulate, seen = () => { const t = g.rules.seconds; if (t < next) return; next = t + 6;
    note([...g.watch.sentries.filter((s) => s.id.startsWith('rider') && s.active).map((s) => `${s.id} ${s.mood} ${s.pos.x.toFixed(0)},${s.pos.z.toFixed(0)} (${dist(s.pos, P().pos).toFixed(0)} m)`), ...g.crew.raiders.map((r) => `${r.id} ${r.pos.x.toFixed(0)},${r.pos.z.toFixed(0)} ${r.doing}`)].join(' | ')); };
  globalThis.__seen = () => { if (g.rules.raidEscalated) seen(); };
  globalThis.__strike = () => { globalThis.__strike = null; D.strikeGuard(); };
  const r = careful(); globalThis.__seen = globalThis.__strike = null; return r;
}
/** Clubs the first guard within reach, then runs for it. */
function blood() {
  low(false);
  for (const [x, z] of PATH_DOWN) go(x, z, { wait: uneasy });
  low(true);
  const w = g.watch.sentries.find((s) => s.id === 'fireside');
  go(-26, -8, { wait: uneasy, max: 240 });
  run(60, () => { if (dist(P().pos, w.pos) < 1.6) return true; D.face(w.pos.x, w.pos.z); D.keys('KeyW'); return false; });
  D.face(w.pos.x, w.pos.z); run(0.2); D.tap('KeyF'); run(2);
  note(`after the blow: ${w.mood}`);
  return ride();
}
