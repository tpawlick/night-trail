/** Where the processor's time goes during five seconds of play: node tools/profile.mjs [gallop|ridge|ride|pines]. Needs the dev server on port 5180. */
import { chromium } from 'playwright-core';
const what = process.argv[2] ?? 'gallop';
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu', '--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist', '--mute-audio', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto(`http://localhost:${process.env.GAME ?? 5180}/?debug`); await page.waitForFunction(() => window.__APACHE_DEBUG__, null, { timeout: 60000 });
await page.mouse.click(700, 100);
await page.evaluate(async (what) => {
  const D = window.__APACHE_DEBUG__, g = D.game, wait = (ms) => new Promise((r) => setTimeout(r, ms)); D.begin(1); await wait(1500);
  if (what === 'ride' || what === 'pines') {
    g.loot = { horses: [0, 1, 2], mount: 0, raid: 'clean', seconds: 200, seed: 1, wounds: 0 }; await g.rideHome(); if (what === 'ride') g.hills.hunt.due = 1;
    const x = what === 'ride' ? 0 : 8, z = what === 'ride' ? 20 : 700; for (const h of g.herd.horses) if (h.mode !== 'lost') g.herd.place(h, x + (h.id - 1) * 2.2, z - 3 - h.id, 'following'); g.player.place(x, z, 0); g.player.board(g.herd.get(0)); g.camera.look.yaw = 0; g.camera.snap(); D.keys('KeyW'); await wait(2500); return;
  }
  if (what !== 'gallop') return;
  g.world.gate.open = 1; for (const i of [0, 1, 2, 3]) { const h = g.herd.get(i); g.herd.cut(h); g.herd.place(h, 6 + (i - 1.5) * 2.4, 50 - i * 2, 'following'); }
  g.herd.place(g.herd.get(0), 7, 54, 'following'); D.teleportPlayer(8.4, 54, 0); await wait(300); D.face(7, 54); D.keys('KeyE'); await wait(1500); D.keys(); g.camera.look.yaw = 0.05; D.keys('KeyW', 'ShiftLeft'); await wait(800);
}, what);
const cdp = await page.context().newCDPSession(page); await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 250 });
const events = []; cdp.on('Tracing.dataCollected', (e) => events.push(...e.value));
await cdp.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'v8', 'blink', 'cc', 'toplevel'] } }).catch(() => {});
await cdp.send('Profiler.start'); await page.waitForTimeout(5000); const { profile } = await cdp.send('Profiler.stop');
const done = new Promise((r) => cdp.once('Tracing.tracingComplete', r)); await cdp.send('Tracing.end').then(() => done, () => {});
const fps = await page.evaluate(() => { const s = window.__APACHE_DEBUG__.game.engine.stats; return `${s.fps.toFixed(0)} frames a second, sharpness ${s.scale.toFixed(2)}`; });
await browser.close();
const self = {}, dt = profile.timeDeltas, by = new Map(profile.nodes.map((n) => [n.id, n])); let total = 0;
profile.samples.forEach((id, i) => { const c = by.get(id).callFrame, k = `${c.functionName || '(anonymous)'} ${c.url.split('/').pop().split('?')[0]}:${c.lineNumber + 1}`; self[k] = (self[k] ?? 0) + dt[i] / 1000; total += dt[i] / 1000; });
console.log(fps); console.log('script, by function (ms of ' + total.toFixed(0) + '):'); for (const [k, v] of Object.entries(self).sort((a, b) => b[1] - a[1]).slice(0, 22)) console.log(`${v.toFixed(0).padStart(6)}  ${k}`);
// The longest single frames, and what the script was doing in them.
const frames = events.filter((e) => e.name === 'FireAnimationFrame' && e.dur > 22000).sort((a, b) => b.dur - a.dur), stamps = []; let at = profile.startTime; profile.timeDeltas.forEach((d) => stamps.push(at += d));
const all = events.filter((e) => e.name === 'FireAnimationFrame'); console.log(`${all.length} frames, ${frames.length} longer than 22 ms: ${frames.map((f) => (f.dur / 1000).toFixed(0)).join(' ')}`);
const parent = new Map(); for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
for (const f of frames.slice(0, 5)) { const w = {}; profile.samples.forEach((id, i) => { if (stamps[i] < f.ts || stamps[i] > f.ts + f.dur) return; const seen = new Set(); for (let n = id; n; n = parent.get(n)) { const c = by.get(n).callFrame, k = `${c.functionName || '(anon)'} ${c.url.split('/').pop().split('?')[0]}:${c.lineNumber + 1}`; if (!seen.has(k)) { seen.add(k); w[k] = (w[k] ?? 0) + profile.timeDeltas[i] / 1000; } } });
  console.log(`  at ${((f.ts - profile.startTime) / 1e6).toFixed(2)} s, ${(f.dur / 1000).toFixed(0)} ms: ` + Object.entries(w).filter(([k]) => !/^\(root|^\(anon/.test(k)).sort((a, b) => b[1] - a[1]).slice(0, 14).map(([k, v]) => `${k.split(' ')[0]} ${v.toFixed(0)}`).join(', ')); }
const t = {}; for (const e of events) if (e.ph === 'X' && e.dur) { const k = `${e.name}`; t[k] ??= [0, 0, 0]; t[k][0] += e.dur / 1000; t[k][1]++; t[k][2] = Math.max(t[k][2], e.dur / 1000); }
console.log('browser work (total ms, times, longest):'); for (const [k, v] of Object.entries(t).sort((a, b) => b[1][0] - a[1][0]).slice(0, 26)) console.log(`${v[0].toFixed(0).padStart(6)} ${String(v[1]).padStart(6)} ${v[2].toFixed(0).padStart(5)}  ${k}`);
