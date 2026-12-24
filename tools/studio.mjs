/** Pictures from the studio, three views at a time: node tools/studio.mjs out.png "set=raiders" "set=guards&eye=0,1.5,5" ... (numbered when several) */
import { chromium } from 'playwright-core';
import { turn } from './turn.mjs';
const [out, ...sets] = process.argv.slice(2), t0 = Date.now();
await turn();
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu', '--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist', '--mute-audio'] });
const todo = sets.map((s, i) => [i, s]);
async function worker() {
  for (let job; (job = todo.shift());) {
    const [i, s] = job, p = await b.newPage({ viewport: { width: 1400, height: 760 } }), said = new Set();
    p.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') said.add(m.text().slice(0, 500)); }); p.on('pageerror', (e) => said.add(e.message + '\n' + e.stack?.slice(0, 500)));
    await p.goto(`http://localhost:5180/tools/studio/?${s}`);
    await p.waitForFunction(() => window.__ready, null, { timeout: 40000 }).catch(() => said.add('never ready'));
    await p.waitForTimeout(200);
    await p.screenshot({ path: sets.length > 1 ? out.replace('.png', `-${i}.png`) : out });
    for (const t of said) if (!/404/.test(t)) console.log(`[${s}] ${t}`);
    await p.close();
  }
}
await Promise.all([0, 1, 2].map(worker));
await b.close();
console.log(`${sets.length} pictures in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
process.exit(0);
