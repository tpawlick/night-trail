/** Handles for tests: `window.__APACHE_DEBUG__`. Development builds only; the shipped game never contains it. */
import { M01 } from '../missions';
import type { Game } from './game';

const r2 = (v: number): number => Math.round(v * 100) / 100;

export function installDebug(game: Game): void {
  const { herd, watch, crew, player, rules, mission, world, wind, input } = game, { saddle } = M01.layout;
  const api = {
    game,
    /** Everything a test may want to know, as plain numbers and words. */
    state: () => {
      const p = player.state;
      return {
        phase: game.phase, seed: game.seed, t: r2(game.frame.t), seconds: r2(rules.seconds), stage: mission.stage, status: rules.status,
        raidEscalated: rules.raidEscalated, alarm: rules.alarmRaised, cause: rules.alarmCause, closest: r2(rules.closest), cut: [...rules.cut], out: [...rules.out], lost: [...rules.lost],
        player: { x: r2(p.pos.x), y: r2(p.pos.y), z: r2(p.pos.z), yaw: r2(p.yaw), speed: r2(p.speed), stance: p.stance, surface: p.surface, noise: r2(p.noise), exposure: r2(p.exposure), mount: p.mount, breath: r2(p.breath), bow: p.bow, arrows: p.arrows, wounds: p.wounds, down: p.down, action: p.action && { ...p.action }, view: r2(p.view) },
        wind: { yaw: r2(wind.yaw), speed: r2(wind.speed), gust: r2(wind.gust) }, moon: r2(game.frame.moon), gate: r2(world.gate.open), fire: r2(world.fire.level),
        dog: { mood: watch.dog.mood, awareness: r2(watch.dog.awareness), x: r2(watch.dog.pos.x), z: r2(watch.dog.pos.z) },
        sentries: watch.sentries.map((s) => ({ id: s.id, mood: s.mood, awareness: r2(s.awareness), active: s.active, x: r2(s.pos.x), z: r2(s.pos.z), yaw: r2(s.yaw) })),
        horses: [...herd.horses, ...herd.ponies].map((h) => ({ id: h.id, name: h.name, mode: h.mode, x: r2(h.pos.x), z: r2(h.pos.z), speed: r2(h.speed), fear: r2(h.fear), trust: r2(h.trust), stamina: r2(h.stamina), rider: h.rider })),
        crew: crew.raiders.map((c) => ({ id: c.id, order: c.order, doing: c.doing, mount: c.mount, x: r2(c.pos.x), z: r2(c.pos.z) })),
      };
    },
    begin: (seed = 1) => game.begin(seed),
    teleportPlayer: (x: number, z: number, yaw?: number) => { player.place(x, z, yaw); if (yaw !== undefined) game.camera.look.yaw = yaw; game.camera.snap(); },
    triggerAlarm: (cause = 'a test') => watch.raiseAlarm(cause),
    strikeGuard: () => { const s = watch.sentries.find((q) => q.active && q.mood !== 'down'); if (s) watch.strike(s); },
    /** Put the player and `n` free horses just short of the saddle and let the raid finish by itself. */
    completeExtraction: (n = 4) => {
      for (let i = 0; i < n; i++) {
        const h = herd.horses[i];
        herd.cut(h); herd.place(h, saddle.x + (i - 1.5) * 2.2, saddle.z - saddle.r + 3 - (i % 2) * 2.5, 'following');
        if (!rules.cut.has(h.id)) game.bus.emit('hobble:cut', { horse: h.id, by: 'player' });
      }
      api.teleportPlayer(saddle.x, saddle.z - 4, 0);
    },
    /** Hold exactly these keys, as a real keyboard would. */
    keys: (...codes: string[]) => {
      for (const c of [...input.down]) if (!codes.includes(c)) dispatchEvent(new KeyboardEvent('keyup', { code: c }));
      for (const c of codes) if (!input.down.has(c)) dispatchEvent(new KeyboardEvent('keydown', { code: c }));
    },
    tap: (code: string) => { dispatchEvent(new KeyboardEvent('keydown', { code })); dispatchEvent(new KeyboardEvent('keyup', { code })); },
    /** Turn the head toward a place. */
    face: (x: number, z: number) => { const p = player.state.pos; game.camera.look.yaw = Math.atan2(-(x - p.x), z - p.z); },
    /** Run the night ahead without drawing it. `each` sees every step and may steer; returning true stops. */
    skip: (seconds: number, each?: (t: number) => boolean | void, step = 1 / 30) => {
      let t = 0;
      for (; t < seconds; t += step) { game.simulate(step, game.frame.t + step); input.endFrame(); if (each?.(t)) break; }
      return t;
    },
    /** Over to the high country, for pictures. */
    hills: () => game.toHills(),
    /** Hold the clock still for pictures; `skip` still works. */
    freeze: false,
  };
  Object.assign(window, { __APACHE_DEBUG__: api });
}
