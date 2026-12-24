/**
 * Talks to tools/stage.mjs. The code runs in the page with D = __APACHE_DEBUG__, g = the game, wait(ms) and snap(), which adds a picture to the sheet
 * that --shot writes.
 *   node tools/do.mjs [--reload] [-e "code" | -f file.js] [--shot picture.png] [--size 1440x900] [--stop]
 */
import fs from 'node:fs';
const a = process.argv.slice(2), v = (k) => { const i = a.indexOf(k); return i < 0 ? undefined : a[i + 1]; }, size = v('--size')?.split('x').map(Number);
const body = { reload: a.includes('--reload'), stop: a.includes('--stop'), code: v('-f') ? fs.readFileSync(v('-f'), 'utf8') : v('-e'), shot: v('--shot'), size: size && { width: size[0], height: size[1] } };
const r = await (await fetch(`http://127.0.0.1:${process.env.STAGE ?? 5181}/`, { method: 'POST', body: JSON.stringify(body) })).json();
if (r.load) console.log(r.load);
if (r.result !== undefined) console.log(typeof r.result === 'string' ? r.result : JSON.stringify(r.result, null, 1).replace(/\n\s+(?=[^{}[\]]*[,}\]])/g, ' '));
for (const l of r.log ?? []) console.log(l);
if (r.threw) console.log('threw', r.threw);
