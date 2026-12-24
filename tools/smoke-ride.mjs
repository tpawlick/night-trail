/**
 * The way home with a real keyboard in a fresh hidden Chrome, from the end of a raid to the last card.
 *   node tools/smoke-ride.mjs                 newest graphics path
 *   node tools/smoke-ride.mjs backend=webgl   the fallback
 * Needs the dev server on port 5180. Writes .shots/ride-<path>.png. Ends with exit code 1 if anything failed.
 */
import { chromium } from 'playwright-core';
const query = process.argv[2] ?? '', tag = query.replace(/\W+/g, '-') || 'webgpu';
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu', '--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist', '--mute-audio', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 960, height: 600 } }), bad = [], done = [], began = Date.now();
page.setDefaultTimeout(5000);
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) bad.push(`${m.type()}: ${m.text().slice(0, 400)}`); });
page.on('pageerror', (e) => bad.push(`threw: ${e.message}`));
const S = () => page.evaluate(() => { const s = window.__APACHE_DEBUG__.state(); return { ...s, look: window.__APACHE_DEBUG__.game.camera.look.yaw }; });
const check = (what, ok, extra = '') => { done.push(`${ok ? 'ok  ' : 'FAIL'} ${what}${extra ? `  (${extra})` : ''}`); if (!ok) bad.push(`failed: ${what} ${extra}`); };
const press = async (k, ms) => { await page.keyboard.down(k); await page.waitForTimeout(ms); await page.keyboard.up(k); await page.waitForTimeout(120); };
const go = (code) => page.evaluate(code);
/** Waits until the state satisfies `test`, at most `ms`; gives back the state either way. */
const until = async (test, ms = 2500) => { const t = Date.now(); let s = await S(); while (!test(s) && Date.now() - t < ms) { await page.waitForTimeout(40); s = await S(); } return s; };
try {
  const t0 = Date.now();
  await page.goto(`${process.env.AT ?? 'http://localhost:5180/'}?debug&${query}`);
  await page.waitForFunction(() => window.__APACHE_DEBUG__ || document.querySelector('.boot-error'), null, { timeout: 90_000 });
  check('starts', await go(() => !!window.__APACHE_DEBUG__), `${((Date.now() - t0) / 1000).toFixed(1)} s, ${await go(() => window.__APACHE_DEBUG__.game.engine.stats.backend)}`);
  check('no second half offered before the first', await go(() => [...document.querySelectorAll('.title button')].find((q) => /second half/.test(q.textContent)).hidden));
  await page.locator('button.go').first().click(); await page.waitForFunction(() => window.__APACHE_DEBUG__.state().phase === 'raid', null, { timeout: 15_000 });
  await page.waitForTimeout(500); await go(() => window.__APACHE_DEBUG__.completeExtraction(3));
  let b = await until((s) => s.phase === 'debrief', 9000); check('the raid ends in a card', b.phase === 'debrief', b.phase);
  // Enter at once, before the land is ready: it must begin by itself as soon as it can.
  const t1 = Date.now(); await page.waitForTimeout(300); await page.keyboard.press('Enter');
  await page.waitForFunction(() => { const G = window.__APACHE_DEBUG__.game; return G.phase === 'raid' && G.part === 'home'; }, null, { timeout: 60_000 });
  check('Enter rides on', true, `${((Date.now() - t1) / 1000).toFixed(1)} s to cut the land`);
  await page.waitForTimeout(700);
  const at = () => go(() => { const G = window.__APACHE_DEBUG__.game, p = G.player.state; return { x: p.pos.x, z: p.pos.z, v: p.speed, gentle: p.gentle, mount: p.mount, stance: p.stance, leg: G.home.leg, act: p.action?.label ?? '', tasks: G.chores.tasks.map((t) => t.id), hands: !!G.chores.hands, heat: G.hills.camp.drill.heat, lit: G.hills.camp.lit, boughs: G.hills.camp.boughs }; });
  const until2 = async (test, ms = 4000) => { const t = Date.now(); let s = await at(); while (!test(s) && Date.now() - t < ms) { await page.waitForTimeout(40); s = await at(); } return s; };
  let a = await at(); check('sits on a horse', a.mount !== null);
  await page.keyboard.down('w'); await page.waitForTimeout(2600); b = await at(); check('W rides', b.z - a.z > 4 && b.v > 3, `${(b.z - a.z).toFixed(1)} m, ${b.v.toFixed(1)} m/s`);
  await page.keyboard.press('c'); b = await until2((s) => s.gentle && s.v < 2.3); check('C holds her to a walk', b.gentle && b.v < 2.3, `${b.v.toFixed(1)} m/s`);
  await page.keyboard.down('Shift'); b = await until2((s) => s.v > 7); await page.keyboard.up('Shift'); await page.keyboard.up('w'); check('Shift gallops', b.v > 7 && !b.gentle, `${b.v.toFixed(1)} m/s`);
  await page.screenshot({ path: `.shots/ride-${tag}.png` });
  // Over to the hollow, with everybody.
  await go(() => { const D = window.__APACHE_DEBUG__, G = D.game, hu = G.hills.hunt; hu.doing = 'behind'; hu.due = 1e6; hu.at = -300; for (const h of G.herd.horses) if (h.mode !== 'lost') G.herd.place(h, -72 + h.id * 2, 744 + h.id, 'following'); G.player.place(-75, 744, 0); G.player.board(G.herd.get(0)); });
  await page.keyboard.down('s'); await page.waitForTimeout(500); await page.keyboard.up('s');
  b = await until2((s) => /Slide off/.test(s.act)); check('she offers to let him down', /Slide off/.test(b.act), b.act);
  await page.keyboard.down('e'); b = await until2((s) => s.mount === null); await page.keyboard.up('e'); check('E slides off', b.mount === null);
  b = await until2((s) => s.leg === 'camp'); check('a camp begins', b.leg === 'camp' && b.tasks.length > 3, b.tasks.join(' '));
  const chore = async (id, done) => { await go((q) => 0); await page.evaluate((q) => { const D = window.__APACHE_DEBUG__, t = D.game.chores.tasks.find((k) => k.id === q); if (!t) return; D.teleportPlayer(t.x + 0.5, t.z + 0.5); D.face(t.x, t.z); }, id); await page.waitForTimeout(250); const was = await at(); await page.keyboard.down('e'); const s = await until2(done, 5000); await page.keyboard.up('e'); check(`E does it: ${id}`, done(s), was.act); await page.waitForTimeout(200); };
  await chore('cut1', (s) => s.tasks.includes('lay')); await chore('lay', (s) => s.boughs === 1); await chore('pit', (s) => !s.tasks.includes('pit')); await chore('dry', (s) => s.tasks.includes('drill')); await chore('drill', (s) => s.hands);
  for (let i = 0; i < 8; i++) { await page.keyboard.press(i % 2 ? 'a' : 'd', { delay: 70 }); await page.waitForTimeout(110); }
  b = await at(); check('A and D make heat', b.heat > 0.1, b.heat.toFixed(2));
  await page.screenshot({ path: `.shots/drill-${tag}.png` });
  await page.keyboard.press('s', { delay: 80 }); b = await until2((s) => !s.hands); check('S lets go of the drill', !b.hands);
  await page.keyboard.press('Escape'); b = await until((s) => s.phase === 'paused'); check('Esc pauses', b.phase === 'paused'); await page.keyboard.press('Escape'); await until((s) => s.phase === 'raid');
  await page.keyboard.press('r'); b = await until2((s) => s.leg === 'ride' && s.mount !== null && Math.abs(s.z) < 6); check('R begins the ride again', b.leg === 'ride' && b.mount !== null, `z ${b.z.toFixed(0)}`);
  await go(() => { const D = window.__APACHE_DEBUG__, G = D.game; G.home.campless = true; for (const h of G.herd.horses) if (h.mode !== 'lost') G.herd.place(h, -2 + h.id * 2, 862, 'following'); G.player.place(0, 864, 0); G.player.board(G.herd.get(0)); });
  await page.keyboard.down('w'); b = await until((s) => s.phase === 'debrief', 16000); await page.keyboard.up('w'); check('over the ridge it ends', b.phase === 'debrief', await go(() => document.querySelector('.debrief h2, .sheet.on h2')?.textContent ?? '?'));
  await page.waitForTimeout(600); await page.screenshot({ path: `.shots/home-${tag}.png` });
  await go(() => [...document.querySelectorAll('button')].find((q) => /whole mission/.test(q.textContent) && q.offsetParent).click()); b = await until((s) => s.phase === 'raid', 6000);
  check('the whole mission again starts at the ranch', b.phase === 'raid' && b.player.z < 0 && b.horses.filter((h) => h.mode === 'hobbled').length === 4);
} catch (e) { bad.push(`stopped: ${e.message.split('\n')[0]}`); }
await browser.close();
console.log(done.join('\n')); console.log(`took ${((Date.now() - began) / 1000).toFixed(0)} s`); console.log(bad.length ? `\n${bad.length} problems:\n${bad.join('\n')}` : '\nno problems, nothing on the console');
process.exit(bad.length ? 1 : 0);
