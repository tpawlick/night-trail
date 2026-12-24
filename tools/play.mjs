/** Automatic nights: node tools/play.mjs careful 1 2 | rush 1 | blood 1. Needs tools/stage.mjs running. `--diary` prints everything. */
import fs from 'node:fs';
const [who, ...rest] = process.argv.slice(2), seeds = rest.filter((s) => /^\d+$/.test(s)), full = rest.includes('--diary');
const bot = fs.readFileSync(new URL('./plays/bot.js', import.meta.url), 'utf8');
for (const seed of seeds.length ? seeds : ['1']) {
  const t0 = Date.now(), code = `const senses = await import('/src/core/senses.ts'); D.freeze = true; D.begin(${seed}); ${bot}\nconst r = ${who}(); D.freeze = false; return r;`;
  const r = await (await fetch(`http://127.0.0.1:${process.env.STAGE ?? 5181}/`, { method: 'POST', body: JSON.stringify({ code }) })).json(), q = r.result ?? {};
  if (r.threw || q.threw) { console.log(who, seed, 'threw', r.threw ?? q.threw); continue; }
  console.log(`${who} night ${seed}: ${q.end} | ${q.out} out, ${q.lost} lost, ${q.seconds.toFixed(0)} s, ${q.status}, closest ${q.closest}, wounds ${q.wounds} | ended at ${q.at} | took ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  if (full) for (const l of q.diary) console.log('   ', l);
  for (const l of r.log ?? []) console.log('   !', l);
}
