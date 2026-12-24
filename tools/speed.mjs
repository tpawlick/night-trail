/** Honest frame rates: node tools/speed.mjs window|hidden [ride]. Counts every picture drawn for six seconds in three places. Needs the dev server on 5180 and nothing else drawing. */
import { chromium } from 'playwright-core';
const hidden = process.argv[2] !== 'window';
const browser = await chromium.launch({ channel: 'chrome', headless: hidden, args: ['--enable-unsafe-webgpu', '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-features=CalculateNativeWinOcclusion', ...(hidden ? ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist'] : ['--window-position=-2600,40', '--window-size=1460,1000'])] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto(`http://localhost:${process.env.GAME ?? 5180}/?debug`); await page.waitForFunction(() => window.__APACHE_DEBUG__, null, { timeout: 60000 }); await page.mouse.click(700, 100);
const out = await page.evaluate(async (ride) => {
  const D = window.__APACHE_DEBUG__, g = D.game, e = g.engine, wait = (ms) => new Promise((r) => setTimeout(r, ms)), rows = [];
  let marks = []; const draw = e.pipeline.render.bind(e.pipeline); e.pipeline.render = () => { marks.push(performance.now()); draw(); };
  const read = async (name) => { await wait(2500); marks = []; await wait(6000); const d = marks.slice(1).map((t, i) => t - marks[i]).sort((a, b) => a - b), at = (q) => d[Math.floor(d.length * q)].toFixed(0); rows.push(`${name.padEnd(9)} ${(marks.length / 6).toFixed(0)} a second; usual gap ${at(0.5)} ms, one in twenty above ${at(0.95)}, longest ${at(0.9999)}; beat ${e.beat} x ${e.period.toFixed(1)} ms, sharpness ${e.stats.scale.toFixed(2)}`); };
  if (ride) {
    g.loot = { horses: [0, 1, 2], mount: 0, raid: 'clean', seconds: 200, seed: 1, wounds: 0 }; await g.rideHome(); g.hills.hunt.due = 1e6;
    const to = async (name, x, z, yaw) => { for (const h of g.herd.horses) if (h.mode !== 'lost') g.herd.place(h, x + (h.id - 1) * 2.2, z - 3 - h.id, 'following'); g.player.place(x, z, yaw); g.player.board(g.herd.get(0)); g.camera.look.yaw = yaw; g.camera.snap(); D.keys('KeyW'); await read(name); D.keys(); };
    await to('wash', 0, 0, 0); await to('narrows', -8, 292, -0.2); await to('headwall', 36, 508, 0.6); await to('pines', 8, 700, 0.15);
    return `${e.stats.backend}\n${rows.join('\n')}`;
  }
  D.begin(1); await read('ridge'); D.teleportPlayer(52, 6, 2.6); g.camera.look.yaw = 2.6; await read('wash');
  g.world.gate.open = 1; for (const i of [0, 1, 2, 3]) { const h = g.herd.get(i); g.herd.cut(h); g.herd.place(h, 6 + (i - 1.5) * 2.4, 50 - i * 2, 'following'); }
  g.herd.place(g.herd.get(0), 7, 54, 'following'); D.teleportPlayer(8.4, 54, 0); await wait(300); D.face(7, 54); D.keys('KeyE'); await wait(1500); D.keys(); g.camera.look.yaw = 0.05; D.keys('KeyW', 'ShiftLeft'); await read('gallop'); D.keys();
  return `${e.stats.backend}, mounted ${g.player.state.mount !== null}\n${rows.join('\n')}`;
}, process.argv[3] === 'ride');
console.log(`${hidden ? 'hidden browser' : 'real window'}: ${out}`); await browser.close();
