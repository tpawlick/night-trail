/** Automatic rides home, tallied: node tools/home.mjs careful rush --nights 3 [--horses 2] [--diary]. Needs tools/stage.mjs running. */
import fs from 'node:fs';
const a = process.argv.slice(2), k = a.indexOf('--nights'), nights = k < 0 ? 1 : +a[k + 1], who = a.filter((x, i) => /^[a-z]+$/.test(x) && (k < 0 || i !== k + 1));
const hi = a.indexOf('--horses'), herd = JSON.stringify([0, 1, 2, 3].slice(0, hi < 0 ? 3 : +a[hi + 1]));
const bot = fs.readFileSync(new URL('./plays/home.js', import.meta.url), 'utf8');
for (const w of who) {
  const tally = {}, bits = [];
  for (let seed = 1; seed <= nights; seed++) {
    const code = `D.freeze = true; g.loot = { horses: ${herd}, mount: 0, raid: 'clean', seconds: 200, seed: ${seed}, wounds: 0 }; g.last = null; await g.rideHome(); g.engine.hold(true);\n${bot}\nlet r; try { r = plays.${w}(); } finally { D.keys(); g.engine.hold(false); D.freeze = false; } return r;`;
    const t0 = Date.now(), r = await (await fetch(`http://127.0.0.1:${process.env.STAGE ?? 5181}/`, { method: 'POST', body: JSON.stringify({ code }) })).json(), q = r.result ?? {};
    if (r.threw || !q.end) { bits.push(`${seed}: threw ${r.threw ?? JSON.stringify(r).slice(0, 300)}`); continue; }
    tally[q.end] = (tally[q.end] ?? 0) + 1;
    bits.push(`${String(seed).padStart(3)} ${q.end.padEnd(16)} ${q.horses} home ${q.seconds.toFixed(0).padStart(4)} s, seen ${q.sightings}, last leg ${q.leg} (${((Date.now() - t0) / 1000).toFixed(0)} s to run)`);
    if (a.includes('--diary')) bits.push(...q.diary, ...(q.notes ?? []).map((n) => `   > ${n}`));
    for (const l of r.log ?? []) bits.push(`   ! ${l}`);
  }
  console.log(`${w}: ${Object.entries(tally).map(([n, c]) => `${n} ${c}`).join(', ')}`); console.log(bits.join('\n'));
}
