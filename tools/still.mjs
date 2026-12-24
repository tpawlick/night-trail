/** Pictures from a ride: lets an automatic rider play until something is true, then looks through the player's own camera.
 *  node tools/still.mjs out.png careful "H.seconds > 60" fair "H.leg === 'search' && hunt.near < 50" ... (H home, hunt, camp, P player) */
import fs from 'node:fs';
const [out, ...a] = process.argv.slice(2), bot = fs.readFileSync(new URL('./plays/home.js', import.meta.url), 'utf8');
let code = 'const said = [];\n';
for (let i = 0; i < a.length; i += 3) code += `
{ D.freeze = true; g.free = null; g.loot = { horses: [0, 1, 2], mount: 0, raid: 'clean', seconds: 200, seed: 1, wounds: 0 }; await g.rideHome();
  globalThis.__until = null; ${bot}
  globalThis.__until = () => { const P = g.player.state; return ${a[i + 1]}; }; try { plays.${a[i]}(); } finally { D.keys(); }
  globalThis.__until = null; ${a[i + 2] || ''}; D.skip(0.15); await wait(450); await snap(); said.push(${JSON.stringify(a[i + 1])} + ': ' + H.seconds.toFixed(0) + ' s, ' + H.leg + ', riders ' + hunt.doing + ' ' + hunt.near.toFixed(0) + ' m, ' + g.engine.stats.calls + ' calls, ' + (g.engine.stats.triangles / 1e6).toFixed(2) + ' M'); }`;
code += "\nD.freeze = false; g.free = null; return said.join('\\n');";
const r = await (await fetch(`http://127.0.0.1:${process.env.STAGE ?? 5181}/`, { method: 'POST', body: JSON.stringify({ code, shot: out }) })).json();
console.log(r.result ?? r.threw); for (const l of r.log ?? []) console.log(l);
