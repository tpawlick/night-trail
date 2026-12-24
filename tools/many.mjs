/** Many automatic nights at once, tallied: node tools/many.mjs careful helped rush blood --nights 12. Needs tools/stage.mjs running. */
import fs from 'node:fs';
const a = process.argv.slice(2), k = a.indexOf('--nights'), nights = k < 0 ? 12 : +a[k + 1], who = a.filter((x, i) => /^[a-z]+$/.test(x) && (k < 0 || i !== k + 1));
const bot = fs.readFileSync(new URL('./plays/bot.js', import.meta.url), 'utf8');
for (const w of who) {
  const tally = {}, bits = [];
  for (let seed = 1; seed <= nights; seed++) {
    const code = `const senses = await import('/src/core/senses.ts'); D.freeze = true; D.begin(${seed}); g.engine.hold(true); ${bot}\nlet r; try { r = ${w}(); } finally { g.engine.hold(false); D.freeze = false; } return r;`;
    const r = await (await fetch(`http://127.0.0.1:${process.env.STAGE ?? 5181}/`, { method: 'POST', body: JSON.stringify({ code }) })).json(), q = r.result ?? {};
    if (r.threw || q.threw) { bits.push(`${seed}: threw ${r.threw ?? q.threw}`); continue; }
    tally[q.end] = (tally[q.end] ?? 0) + 1;
    const cause = (q.diary.find((l) => l.includes('ALARM')) ?? '').replace(/.*ALARM: /, ''), at = (q.diary.find((l) => l.includes('ALARM')) ?? '').trim().split(' ')[0], fell = (q.diary.find((l) => l.includes('down:')) ?? '').replace(/.*down: /, '');
    bits.push(`${String(seed).padStart(3)} ${q.end.padEnd(16)} ${q.out} out ${q.seconds.toFixed(0).padStart(4)} s${cause ? `  woke at ${at}: ${cause}` : ''}${fell ? `  / ${fell}` : ''}`);
    for (const l of r.log ?? []) bits.push(`   ! ${l}`);
  }
  console.log(`${w}: ${Object.entries(tally).map(([n, c]) => `${n} ${c}`).join(', ')}`); if (!a.includes('--short')) console.log(bits.join('\n'));
}
