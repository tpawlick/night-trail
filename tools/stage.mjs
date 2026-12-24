/**
 * Keeps the game running in one hidden Chrome so that every check takes seconds instead of a whole start.
 *
 *   node tools/stage.mjs                    leave it running (needs the dev server: NO_HMR=1 npx vite --port 5180 --strictPort)
 *   node tools/do.mjs -e "return D.state()" ask it things; see do.mjs
 *
 * Stops by itself after 25 idle minutes, or with `node tools/do.mjs --stop`.
 */
import http from 'node:http';
import { chromium } from 'playwright-core';

const PORT = +(process.env.STAGE ?? 5181), URL_ = `http://localhost:${process.env.GAME ?? 5180}/?debug&${process.argv[2] ?? ''}`;
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu', '--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist', '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
let log = [];
page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) || m.text().startsWith('#')) log.push(`${m.type()}: ${m.text().slice(0, 700)}`); });
page.on('pageerror', (e) => log.push(`threw: ${e.message}\n${(e.stack ?? '').split('\n').slice(1, 5).join('\n')}`));

/** In-page `snap(label)`: a picture kept for the sheet that `--shot` writes at the end, two or three abreast. */
let strip = [];
await page.exposeFunction('__snap', async () => { strip.push((await page.screenshot({ type: 'jpeg', quality: 88 })).toString('base64')); });
const sheet = await browser.newPage();
async function join(path) {
  const n = strip.length, across = n < 2 ? 1 : n < 5 ? 2 : 3, w = Math.floor(1920 / across);
  await sheet.setViewportSize({ width: w * across, height: 400 });
  await sheet.setContent(`<body style="margin:0;background:#000;display:grid;grid-template-columns:repeat(${across},${w}px)">${strip.map((b) => `<img style="width:100%;display:block" src="data:image/jpeg;base64,${b}">`).join('')}`);
  await sheet.waitForFunction(() => [...document.images].every((i) => i.complete));
  await sheet.screenshot({ path, fullPage: true });
}

async function load() {
  log = [];
  const t0 = Date.now();
  await page.goto(URL_);
  const ok = await page.waitForFunction(() => window.__APACHE_DEBUG__ || document.querySelector('.boot-error'), null, { timeout: 90_000 }).then(() => true, () => false);
  const up = await page.evaluate(() => !!window.__APACHE_DEBUG__);
  return `${up ? 'up' : ok ? 'failed to start' : 'still loading'} after ${((Date.now() - t0) / 1000).toFixed(1)} s`;
}

let last = Date.now(), busy = Promise.resolve();
const quit = async () => { await browser.close(); process.exit(0); };
setInterval(() => { if (Date.now() - last > 25 * 60_000) void quit(); }, 30_000);

async function job({ code, shot, reload, stop, size }) {
  if (stop) { setTimeout(quit, 50); return { said: 'stopping' }; }
  const out = {};
  strip = [];
  if (size) await page.setViewportSize(size);
  if (reload) out.load = await load();
  if (code) {
    const run = page.evaluate(async (c) => { const D = window.__APACHE_DEBUG__, g = D?.game; return new (Object.getPrototypeOf(async function () {}).constructor)('D', 'g', 'wait', 'snap', c)(D, g, (ms) => new Promise((r) => setTimeout(r, ms)), () => window.__snap()); }, code);
    out.result = await Promise.race([run, new Promise((_, no) => setTimeout(() => no(new Error('took longer than 100 s')), 100_000))]).catch((e) => ({ threw: e.message.slice(0, 900) }));
  }
  if (shot && strip.length) await join(shot);
  else if (shot) { await page.waitForTimeout(120); await page.screenshot({ path: shot }); }
  if (log.length) { out.log = [...new Set(log)].slice(0, 14); log = []; }
  return out;
}
http.createServer((q, s) => {
  let b = '';
  q.on('data', (c) => { b += c; });
  q.on('end', () => {
    last = Date.now();
    busy = busy.then(() => job(JSON.parse(b || '{}'))).catch((e) => ({ threw: String(e) })).then((r) => { last = Date.now(); s.end(JSON.stringify(r)); });
  });
}).listen(PORT, '127.0.0.1');
console.log(await load(), log.slice(0, 12).join('\n'));
