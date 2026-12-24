/**
 * Takes turns on the graphics chip. Several 3D browsers at once overload a laptop and spoil timings.
 *
 *   import { turn } from '../tools/turn.mjs';
 *   await turn();                  // pictures: at most two scripts at a time
 *   await turn({ alone: true });   // timing: nothing else runs
 *
 * Call it once, before launching the browser. The place is given back when the process ends.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.shots', '.turn');
const STALE = 240_000;
const mine = new Set();
const file = (slot) => path.join(DIR, `slot${slot}`);

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
function take(slot) {
  fs.mkdirSync(DIR, { recursive: true });
  try { fs.writeFileSync(file(slot), String(process.pid), { flag: 'wx' }); mine.add(slot); return true; } catch { /* taken */ }
  try {
    const pid = Number(fs.readFileSync(file(slot), 'utf8')), age = Date.now() - fs.statSync(file(slot)).mtimeMs;
    if ((pid && !alive(pid)) || age > STALE) fs.unlinkSync(file(slot)); // left behind by a script that died
  } catch { /* just released */ }
  return false;
}
const release = () => { for (const s of mine) try { fs.unlinkSync(file(s)); } catch { /* gone */ } mine.clear(); };
process.on('exit', release);
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(1));

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export async function turn({ alone = false } = {}) {
  const t0 = Date.now();
  if (alone) for (const s of [0, 1]) while (!take(s)) await wait(300 + Math.random() * 200);
  else while (!take(1) && !take(0)) await wait(400 + Math.random() * 400);
  const waited = (Date.now() - t0) / 1000;
  if (waited > 2) console.log(`(waited ${waited.toFixed(0)} s for a turn)`);
}
