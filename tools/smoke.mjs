/**
 * Plays with a real keyboard in a fresh hidden Chrome and complains about anything that does not answer.
 *   node tools/smoke.mjs                 newest graphics path
 *   node tools/smoke.mjs backend=webgl   the fallback
 * Needs the dev server on port 5180. Writes .shots/smoke-<path>.png. Ends with exit code 1 if anything failed.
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
  // Menus by mouse: Skill Building Mode is a preview and must leave everything as it was.
  await page.getByText('Skill Building Mode', { exact: false }).first().click(); await page.waitForTimeout(700);
  check('Skill Building Mode shows the Phase 2 preview', /phase 2/i.test(await page.locator('body').innerText()));
  await page.keyboard.press('Escape');
  check('back on the title', (await until((s) => s.phase === 'title')).phase === 'title');
  await page.locator('button.go').first().click(); await page.waitForFunction(() => window.__APACHE_DEBUG__.state().phase === 'raid', null, { timeout: 15_000 });
  await page.waitForTimeout(2600);
  let a = await S(), b;
  const moved = () => Math.hypot(b.player.x - a.player.x, b.player.z - a.player.z);
  for (const k of ['w', 's', 'a', 'd']) { a = await S(); await press(k, 700); b = await S(); check(`${k.toUpperCase()} walks`, moved() > 0.25, `${moved().toFixed(2)} m`); }
  a = await S(); await page.keyboard.press('c'); b = await until((s) => s.player.stance !== a.player.stance); check('C changes stance', a.player.stance !== b.player.stance, `${a.player.stance} to ${b.player.stance}`);
  await page.keyboard.press('c'); await page.waitForTimeout(400); if ((await S()).player.stance === 'crouch') { await page.keyboard.press('c'); await page.waitForTimeout(400); }
  await page.keyboard.down('Shift'); await page.keyboard.down('w'); await page.waitForTimeout(700); b = await S(); await page.keyboard.up('w'); await page.keyboard.up('Shift'); check('Shift runs', b.player.speed > 3, `${b.player.speed} m/s`);
  await go(() => window.__APACHE_DEBUG__.teleportPlayer(20, 30, 2)); await page.waitForTimeout(300);
  a = await S(); await page.keyboard.press('v'); b = await until((s) => Math.abs(s.player.view - a.player.view) > 0.8); check('V changes the view', Math.abs(b.player.view - a.player.view) > 0.8, `${a.player.view} to ${b.player.view}`);
  a = b; await page.keyboard.press('v'); b = await until((s) => Math.abs(s.player.view - a.player.view) > 0.8); check('V changes it back', Math.abs(b.player.view - a.player.view) > 0.8, `${b.player.view}`);
  for (const [k, name] of [['1', 'poorwill'], ['2', 'quail'], ['3', 'coyote']]) { await go(() => { const G = window.__APACHE_DEBUG__.game; globalThis.__calls = []; globalThis.__off?.(); globalThis.__off = G.bus.on('whistle', (e) => globalThis.__calls.push(e.order)); }); await page.keyboard.press(k); await page.waitForFunction(() => globalThis.__calls.length > 0, null, { timeout: 2500 }).catch(() => {}); const got = await go(() => globalThis.__calls); check(`${k} calls the ${name}`, got.length > 0, got.join()); await page.waitForTimeout(1500); }
  // Two calls right after each other: the second must follow, not be lost.
  await page.waitForTimeout(800); await go(() => { globalThis.__calls = []; }); await page.keyboard.press('1'); await page.waitForTimeout(150); await page.keyboard.press('2');
  await page.waitForFunction(() => globalThis.__calls.length > 1, null, { timeout: 6000 }).catch(() => {}); { const got = await go(() => globalThis.__calls); check('1 then 2 at once gives both calls', got.join() === 'hold,advance', got.join()); }
  await page.keyboard.press('q'); b = await until((s) => s.player.bow !== 'slung'); check('Q takes up the bow', b.player.bow !== 'slung', b.player.bow);
  await page.keyboard.press('q'); await page.waitForTimeout(900);
  // At the gate, holding E by hand.
  await go(() => { const D = window.__APACHE_DEBUG__, G = D.game.world.gate; D.teleportPlayer(G.x, G.z + 1.1, Math.PI); D.face(G.x, G.z); }); 
  b = await until((s) => !!s.player.action); check('E is offered at the gate', !!b.player.action, b.player.action?.label ?? 'nothing');
  await page.keyboard.down('e'); await page.waitForFunction(() => window.__APACHE_DEBUG__.game.world.gate.open > 0.98, null, { timeout: 6000 }).catch(() => {}); await page.keyboard.up('e'); b = await go(() => window.__APACHE_DEBUG__.game.world.gate.open); check('holding E draws the rails', b > 0.98, String(b));
  await page.screenshot({ path: `.shots/smoke-${tag}.png` });
  await page.keyboard.press('Escape'); b = (await until((s) => s.phase !== 'raid')).phase; check('Esc pauses', b !== 'raid', b);
  await page.keyboard.press('Escape'); await until((s) => s.phase === 'raid');
  await go(() => window.__APACHE_DEBUG__.completeExtraction(2)); b = (await until((s) => s.phase !== 'raid', 6000)).phase; check('the raid can be finished', b !== 'raid', b);
  await page.waitForTimeout(900); await page.keyboard.press('r'); b = await until((s) => s.phase === 'raid', 20000); check('R starts it over', b.phase === 'raid' && b.out.length === 0 && b.seconds < 5, `${b.phase}, ${b.seconds?.toFixed?.(1)} s`);
} catch (e) { bad.push(`stopped: ${e.message.split('\n')[0]}`); }
await browser.close();
console.log(done.join('\n')); console.log(`took ${((Date.now() - began) / 1000).toFixed(0)} s`); console.log(bad.length ? `\n${bad.length} problems:\n${bad.join('\n')}` : '\nno problems, nothing on the console');
process.exit(bad.length ? 1 : 0);
