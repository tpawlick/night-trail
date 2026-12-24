/** The built game as a visitor gets it, from a folder inside a site: node tools/built.mjs <address> [backend=webgl]. Real keys and clicks only; writes .shots/built-*.png. */
import { chromium } from 'playwright-core';
const at = process.argv[2] ?? 'http://127.0.0.1:5190/games/night-trail/', query = process.argv[3] ?? '', tag = query.replace(/\W+/g, '-') || 'webgpu';
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu', '--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist', '--mute-audio', '--autoplay-policy=no-user-gesture-required'] });
const context = await browser.newContext({ viewport: { width: 960, height: 600 } }), page = await context.newPage(), bad = [], asked = [];
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) bad.push(`${m.type()}: ${m.text().slice(0, 300)}`); });
page.setDefaultTimeout(15000); let crashed = false; page.on('crash', () => { crashed = true; bad.push('the page crashed'); });
page.on('pageerror', (e) => bad.push(`threw: ${e.message}`));
page.on('response', (r) => { asked.push(r.url()); if (r.status() >= 400) bad.push(`${r.status()} ${r.url()}`); });
const seen = (re, ms) => page.waitForFunction((s) => new RegExp(s, 'i').test(document.body.innerText), re.source, { timeout: ms }).then(() => true, () => false);
const say = (what, ok) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) bad.push(`failed: ${what}`); };
const t0 = Date.now(); await page.goto(`${at}?${query}`);
say('title', await seen(/Quiet Corral/, 60000)); await page.locator('button.go').first().waitFor({ state: 'visible', timeout: 60000 });
console.log(`     up after ${((Date.now() - t0) / 1000).toFixed(1)} s`); await page.waitForTimeout(1500); await page.screenshot({ path: `.shots/built-title-${tag}.png` });
await page.locator('button.go').first().click(); say('the raid begins', await seen(/all hobbled/, 20000));
await page.keyboard.down('w'); await page.waitForTimeout(1500); await page.keyboard.up('w'); await page.screenshot({ path: `.shots/built-raid-${tag}.png` });
// A finished raid in the saved game opens the second half from the title.
await page.evaluate((loot) => localStorage.setItem('night-trail', JSON.stringify({ ...JSON.parse(localStorage.getItem('night-trail') ?? '{}'), loot })), { horses: [0, 1, 2], mount: 0, raid: 'clean', seconds: 200, seed: 1, wounds: 0 });
await page.reload(); await page.waitForTimeout(600); await page.reload(); const half = page.locator('.title button', { hasText: 'second half' });
say('the second half is offered', await half.waitFor({ state: 'visible', timeout: 25000 }).then(() => true, () => false));
await half.click().catch(() => {}); say('the ride begins', await seen(/Your trail/, 25000));
await page.waitForTimeout(800); await page.keyboard.down('w'); await page.waitForTimeout(2500); await page.keyboard.up('w'); await page.screenshot({ path: `.shots/built-ride-${tag}.png` });
const host = new URL(at).host, away = asked.filter((u) => /^http/.test(u) && new URL(u).host !== host); say('never crashed, even reloaded in the middle of loading', !crashed); say(`nothing fetched from elsewhere (${asked.length} files)`, away.length === 0);
await browser.close(); console.log(bad.length ? `${bad.length} problems:\n${bad.join('\n')}` : 'no problems'); process.exit(bad.length ? 1 : 0);
