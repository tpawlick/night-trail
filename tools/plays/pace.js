// How long the graphics chip and the processor need for one full-size picture, in places that differ. About 15 s. Run it with nothing else drawing.
const e = g.engine, q = e.renderer.backend.device?.queue, was = [e.stats.scale, e.adaptive, D.freeze];
e.adaptive = false; e.stats.scale = 1; e.sharpen();
D.begin(1); e.hold(true);
const rows = [], SPOTS = [['bench', 86, -26, 1.68], ['wash', 50, -4, 2.9], ['corral', 6, -14, 3.0], ['camp fire', -8, -10, 2.4], ['basin', 14, 40, 2.8], ['draw', 6, 130, 0], ['saddle', -3, 285, 0]];
for (const [name, x, z, yaw] of SPOTS) {
  D.teleportPlayer(x, z, yaw);
  D.skip(0.5);
  for (let i = 0; i < 4; i++) { g.simulate(1 / 60, g.frame.t + 1 / 60); e.render(); }
  await q?.onSubmittedWorkDone();
  let cpu = 0; const n = 24, t0 = performance.now();
  for (let i = 0; i < n; i++) { const a = performance.now(); g.simulate(1 / 60, g.frame.t + 1 / 60); e.render(); cpu += performance.now() - a; if (i % 2) await q?.onSubmittedWorkDone(); }
  await q?.onSubmittedWorkDone();
  const info = e.renderer.info.render;
  rows.push(`${name.padEnd(10)} whole frame ${((performance.now() - t0) / n).toFixed(1).padStart(5)} ms, processor ${(cpu / n).toFixed(1)} ms, ${info.drawCalls} calls, ${(info.triangles / 1e6).toFixed(2)} M triangles`);
}
e.stats.scale = was[0]; e.adaptive = was[1]; e.sharpen(); e.hold(false);
return rows.join('\n');
