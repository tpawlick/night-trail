/** Owns the session: builds everything once, runs the clock, and moves between title, raid, pause and debrief. */
import { Group, Vector3, type Object3D } from 'three/webgpu';
import { createCrew } from '../ai/crew';
import { createHerd } from '../ai/horses';
import { createWatch } from '../ai/watch';
import { createAudio } from '../audio/night';
import { CameraRig } from '../engine/cameraRig';
import type { Engine } from '../engine/engine';
import { GenPool } from '../engine/genPool';
import type { Input } from '../engine/input';
import { damp, lerp, smooth } from '../engine/noise';
import { M01 } from '../missions';
import { QuietCorral } from '../missions/m01_corral_raid/mission';
import { createPlayer } from '../player/player';
import { DebriefCard } from '../ui/debrief';
import { Hud } from '../ui/hud';
import { PauseMenu } from '../ui/pause';
import { Title } from '../ui/title';
import { createLighting } from '../world/lighting';
import { NightSky } from '../world/nightSky';
import { createTextureLibrary } from '../world/textures';
import { createHigh, type HighWorld } from '../world/high';
import { createWorld } from '../world/world';
import { RIDE } from '../ride/route';
import { ColdCamp } from '../ride/campcraft';
import { HomeRide, type Loot } from '../ride/home';
import { Hunt } from '../ride/hunt';
import { Prints } from '../ride/trail';
import { LAMPS } from '../world/fire';
import type { NightWatch } from '../ai/watch';
import type { BuildContext, Chores, Crew, Debrief, Frame, Herd, NightAudio, PlayerSystem, QualityName, System, TextureLibrary, Watch, World } from './contracts';
import { installDebug } from './debug';
import { EventBus } from './eventBus';
import { RaidRules } from './raidRules';
import { Save } from './save';
import { exposure, lightAt } from './senses';
import { Eyes, Here } from './places';
import { Ground, type Country } from './terrainQuery';
import { Wind } from './windSystem';

export type Phase = 'loading' | 'title' | 'raid' | 'paused' | 'between' | 'debrief';
/** Mission 01 has two halves: the ranch, and the way home. */
export type Part = 'raid' | 'home';

export class Game {
  readonly bus = new EventBus();
  readonly pool = new GenPool();
  readonly ground = new Ground();
  readonly wind = new Wind();
  readonly rules = new RaidRules(this.bus);
  readonly save = new Save();
  readonly frame: Frame;
  textures!: TextureLibrary;
  sky!: NightSky;
  world!: World;
  herd!: Herd;
  watch!: Watch;
  crew!: Crew;
  player!: PlayerSystem;
  camera!: CameraRig;
  mission!: QuietCorral;
  /** The second half of the mission, once the high country has been cut. */
  home: HomeRide | null = null;
  part: Part = 'raid';
  /** What the last raid brought away; the ride home can be begun again from here. */
  loot: Loot | null = null;
  /** How the last part ended. */
  last: Debrief | null = null;
  readonly chores: Chores = { tasks: [], hands: null, rest: false, work() {}, leave() {} };
  phase: Phase = 'loading';
  /** Which night this is; the same number always gives the same night. */
  seed = 1;
  /** For looking at things from a script: a fixed camera instead of the game's own. */
  free: { x: number; y: number; z: number; yaw: number; pitch: number; fov?: number } | null = null;
  readonly title: Title;
  readonly hud: Hud;
  private menu: PauseMenu;
  private card: DebriefCard;
  private audio: NightAudio;
  private lighting!: ReturnType<typeof createLighting>;
  /** In the order they think: whoever is listened to moves first. */
  private systems: System[] = [];
  /** What everyone alive was built with; `layout` in it is the sheet of the country they are in. */
  private life!: BuildContext;
  /** The ranch's valley and the country on the way home. One of them is there at a time. */
  private valley!: { root: Group; world: World; watch: NightWatch; land: Country | null; wear(): void };
  hills: { world: HighWorld; land: Country | null; hunt: Hunt; camp: ColdCamp; prints: Prints } | null = null;
  private cutting: Promise<void> | null = null;
  /** Which of the two the raiders are in. */
  place: 'valley' | 'hills' = 'valley';
  private pan = 0;
  private hush = 0;

  constructor(readonly engine: Engine, readonly input: Input, host: HTMLElement) {
    this.frame = {
      dt: 0, t: 0, frame: 0, camera: engine.camera, eye: engine.camera.position, forward: new Vector3(0, 0, 1),
      player: null as never, wind: this.wind, moon: 1, quality: engine.quality, playing: false,
    };
    this.audio = createAudio(this.bus, this.pool, M01.layout);
    this.title = new Title(host, { play: () => this.begin(1), home: () => this.fromTitle(), setQuality: (n) => this.setQuality(n) }, this.save);
    this.hud = new Hud(host, this.bus);
    this.menu = new PauseMenu(host, {
      resume: () => this.pause(false), restart: () => this.again(), leave: () => this.toTitle(), mute: () => this.mute(), setQuality: (n) => this.setQuality(n),
      sensitivity: (v) => { input.sensitivity = this.save.data.sensitivity = v; this.save.write(); }, invert: (v) => { this.camera.invertY = this.save.data.invertY = v; this.save.write(); },
    }, this.save);
    this.card = new DebriefCard(host, { again: () => this.again(), whole: () => this.begin(this.seed), another: () => this.begin(this.seed + 1), leave: () => this.toTitle(), on: () => this.rideHome() });
    input.sensitivity = this.save.data.sensitivity;
    this.audio.setMuted(this.save.data.muted);
    this.keys();
  }

  // ------------------------------------------------------------------ start-up

  private breathe = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

  async boot(): Promise<void> {
    const { scene, renderer, camera } = this.engine, { layout } = M01;
    const say = async (p: number, text: string): Promise<void> => { this.title.loading(p, text); await this.breathe(); };
    this.bus.muted = true;
    await say(0.03, 'Waiting for dark');
    this.textures = await createTextureLibrary(this.pool);
    const sounds = this.audio.prepare().catch((e: unknown) => { console.warn('The night will be silent.', e); });
    this.sky = new NightSky(scene, renderer, this.textures);
    this.sky.onCloud = (over) => this.bus.emit('cloud', { over });
    this.lighting = createLighting(scene);
    const root = new Group(), night = new Group();
    root.name = 'living'; night.name = 'night';
    scene.add(night, root);
    const ctx: BuildContext = this.life = { scene, root, renderer, camera, layout, ground: this.ground, wind: this.wind, textures: this.textures, pool: this.pool, bus: this.bus, quality: this.engine.quality, breathe: this.breathe };
    await say(0.1, 'Cutting the canyon');
    const valley = await createWorld({ ...ctx, root: night });
    this.world = new Here(valley);
    await say(0.45, 'Bringing in the horses');
    this.herd = await createHerd(ctx, { world: this.world });
    await say(0.6, 'Setting the guards');
    const victim = { seize: (k: number) => this.player.seize(k), hurt: (cause: string) => this.player.hurt(cause) };
    const guards = (await createWatch(ctx, { world: valley, herd: this.herd, victim })) as NightWatch;
    this.watch = new Eyes(guards);
    this.valley = { root: night, world: valley, watch: guards, land: null, wear: valley.wear };
    await say(0.7, 'Waiting for the others');
    this.crew = await createCrew(ctx, { world: this.world, herd: this.herd, watch: this.watch });
    // The player walks and aims by the camera's heading, and the camera follows the player: the heading exists first.
    const look = { yaw: layout.start.yaw, pitch: -0.12 };
    this.player = await createPlayer(ctx, { input: this.input, herd: this.herd, watch: this.watch, crew: this.crew, world: this.world, chores: this.chores, look });
    this.frame.player = this.player.state;
    this.camera = new CameraRig(camera, this.ground, this.player);
    (this.camera as { look: typeof look }).look = look;
    this.camera.invertY = this.save.data.invertY;
    this.mission = new QuietCorral({ bus: this.bus, rules: this.rules, herd: this.herd, watch: this.watch, crew: this.crew, player: this.player, world: this.world, layout });
    this.systems = [this.player, this.herd, this.crew, this.watch, this.world];
    await say(0.82, 'Letting the fire burn down');
    await Promise.all([this.textures.ready, sounds]);
    this.setQuality(this.engine.qualityName, false);
    this.reset(1);
    await this.prewarm();
    this.engine.start((dt, t) => this.tick(dt, t));
    this.bus.muted = false;
    this.phase = 'title';
    this.title.ready();
    if (import.meta.env.DEV) installDebug(this);
  }

  /** Draw everything once behind the loading page, then from a few more places, so nothing is built during play. */
  private async prewarm(): Promise<void> {
    const { scene, camera, renderer } = this.engine, saved = new Map<Object3D, [boolean, boolean]>();
    const idle = (): Promise<void> => {
      const q = (renderer.backend as unknown as { device?: { queue?: { onSubmittedWorkDone(): Promise<void> } } }).device?.queue;
      return q ? q.onSubmittedWorkDone() : new Promise((r) => requestAnimationFrame(() => r()));
    };
    const { start, corral, fire, saddle } = M01.layout;
    const spots = [start, { x: corral.x, z: corral.z, yaw: 0 }, { x: fire.x + 12, z: fire.z + 12, yaw: 2.4 }, { x: 5, z: 110, yaw: 0 }, { x: saddle.x, z: saddle.z - 20, yaw: Math.PI }];
    for (let i = 0; i <= spots.length; i++) {
      const s = spots[Math.max(0, i - 1)];
      this.player.place(s.x, s.z, s.yaw); this.camera.look.yaw = s.yaw; this.camera.snap();
      this.simulate(1 / 60, this.frame.t + 1 / 60);
      if (i === 0) {
        scene.traverse((o) => { saved.set(o, [o.visible, o.frustumCulled]); o.visible = true; o.frustumCulled = false; });
        await renderer.compileAsync(scene, camera);
      }
      this.engine.render();
      if (i === 0) for (const [o, [v, c]] of saved) { o.visible = v; o.frustumCulled = c; }
      await idle();
      this.title.loading(0.86 + (i / spots.length) * 0.13, 'Letting the fire burn down');
      await this.breathe();
    }
    this.reset(1);
    this.simulate(1 / 60, this.frame.t + 1 / 60);
    this.engine.render();
    await idle();
  }

  // ------------------------------------------------------------------ two countries

  /** Cuts the high country the first time it is needed. The valley stays as it is, out of sight. */
  private async cutHills(step: (k: number) => void): Promise<void> {
    if (this.hills) return;
    // The raid is over and nothing moves while the hills are cut, so the ground may already be theirs.
    const old = this.ground.leave(), world = await createHigh(this.life, step), { root } = world;
    const hunt = new Hunt(this.life, this.valley.watch, this.herd, root), camp = new ColdCamp(this.life, this.chores, root, (what) => this.home?.heard(what)), prints = new Prints(root, this.ground, this.bus, (h) => this.herd.get(h as 0).yaw);
    this.hills = { world, land: this.ground.enter(old), hunt, camp, prints };
    this.home = new HomeRide({ ctx: this.life, herd: this.herd, crew: this.crew, player: this.player, hunt, camp, chores: this.chores, sky: this.sky, look: this.camera.look, dim: (k, text) => this.hud.dim(k, text), awake: (on) => { this.input.enabled = on; } });
    this.valley.wear();
    this.setQuality(this.engine.qualityName, false);
    step(0.95);
    await this.showHills();
    // What lies ahead, in the last light, behind the card.
    this.sky.twilight(1, 'west'); this.free = { x: 15, y: this.ground.height(15, 26) + 3.2, z: 26, yaw: 0.22, pitch: 0.06, fov: 58 };
    step(1);
  }
  /** Draws the new country once behind the card, from a few places, so that nothing is built during the ride. */
  private async showHills(): Promise<void> {
    const { scene, camera, renderer } = this.engine, saved = new Map<Object3D, [boolean, boolean]>(), quiet = this.bus.muted;
    this.bus.muted = true;
    this.go('hills');
    for (const [x, z, yaw] of [[0, 0, 0], [-10, 240, 0], [0, 480, 1.6], [0, 720, 0], [0, 850, 0]]) {
      this.player.place(x, z, yaw); this.camera.look.yaw = yaw; this.camera.snap();
      this.simulate(1 / 60, this.frame.t + 1 / 60);
      if (z === 0) {
        scene.traverse((o) => { saved.set(o, [o.visible, o.frustumCulled]); o.visible = true; o.frustumCulled = false; });
        await renderer.compileAsync(scene, camera);
        this.engine.render();
        for (const [o, [v, c]] of saved) { o.visible = v; o.frustumCulled = c; }
      } else this.engine.render();
      await this.breathe();
    }
    this.bus.muted = quiet;
  }
  /** Everyone and everything over to the other country at once. */
  private go(to: 'valley' | 'hills'): void {
    if (to === this.place) return;
    const { valley, hills } = this, h = hills!, out = to === 'hills';
    if (out) valley.land = this.ground.enter(h.land!); else h.land = this.ground.enter(valley.land!);
    (out ? h.world : valley).wear();
    valley.root.visible = !out; h.world.root.visible = out;
    this.life.layout = out ? RIDE : M01.layout;
    (this.world as Here).now = out ? h.world : valley.world; (this.watch as Eyes).now = out ? h.hunt : valley.watch;
    if (out) { valley.watch.leave(); LAMPS.low.intensity = LAMPS.high.intensity = 0; } else { h.hunt.reset(M01.nightPlan(this.seed)); h.camp.reset(); this.sky.twilight(0); }
    h.prints.set(out);
    this.place = to;
  }

  /** Asked for while the land was being cut: done as soon as it is. */
  private after: (() => void) | null = null;
  private step: (k: number) => void = () => {};
  /** Once, however often it is asked for. */
  private cut(step: (k: number) => void): Promise<void> {
    this.step = step;
    // Nothing moves and nothing is drawn meanwhile: two countries cannot be underfoot at once.
    return (this.cutting ??= (async () => { this.engine.hold(true); try { await this.cutHills((k) => this.step(k)); } catch (e) { this.cutting = null; throw e; } finally { this.engine.hold(false); const next = this.after; this.after = null; if (next && this.phase === 'debrief') next(); } })());
  }

  /** For looking at it from a script. */
  async toHills(): Promise<string> { const t0 = performance.now(); await this.cut(() => {}); this.go('hills'); return `${Math.round(performance.now() - t0)} ms`; }

  // ------------------------------------------------------------------ one night after another

  /** Everything back to where the night began, at once. */
  private reset(seed: number): void {
    this.seed = seed;
    const night = M01.nightPlan(seed);
    this.wind.reset(night); this.sky.reset(night);
    this.rules.reset();
    for (const s of this.systems) s.reset(night);
    this.mission.reset(); this.audio.reset(); this.hud.reset();
    this.camera.look.yaw = M01.layout.start.yaw; this.camera.look.pitch = -0.1; this.camera.snap();
    this.hush = 0;
  }

  /** The same part once more. */
  private again(): void { if (this.part === 'home' && this.loot) void this.rideHome(); else this.begin(this.seed); }
  private fromTitle(): void { const { loot } = this.save.data; if (loot) { this.loot = loot; void this.rideHome(); } }

  /** The second half: over to the high country, and off. The first time the land has to be cut while the player reads. */
  async rideHome(): Promise<void> {
    if (!this.loot || this.phase === 'loading') return;
    this.audio.unlock();
    this.input.enabled = false; this.title.hide(); this.menu.show(false); this.hud.show(false);
    if (!this.hills) { this.phase = 'between'; this.card.wait(0); await this.cut((k) => this.card.wait(k)); }
    this.card.hide();
    this.seed = this.loot.seed;
    this.go('hills');
    const night = M01.nightPlan(this.seed);
    this.wind.reset(night); this.sky.reset(night);
    for (const s of this.systems) s.reset(night);
    this.rules.reset(); this.audio.reset(); this.hud.reset(); this.hills!.prints.set(true);
    this.part = 'home'; this.phase = 'raid'; this.free = null; this.hush = 0;
    this.camera.look.yaw = 0; this.camera.look.pitch = -0.1;
    this.home!.begin(this.loot);
    this.camera.snap();
    this.hud.show(true); this.input.enabled = true; void this.input.lock();
    this.bus.emit('raid:begin', { seed: this.seed });
  }

  begin(seed: number): void {
    if (this.phase === 'loading' || this.phase === 'between') return;
    if (this.engine.held) { this.after = () => this.begin(seed); this.card.moment(); return; }
    this.audio.unlock();
    this.home?.stop(); this.go('valley'); this.part = 'raid'; this.card.hide();
    this.reset(seed);
    this.title.hide(); this.menu.show(false); this.card.hide();
    this.phase = 'raid'; this.free = null;
    this.hud.show(true);
    this.input.enabled = true;
    void this.input.lock();
    this.bus.emit('raid:begin', { seed });
    this.mission.begin();
  }

  private toTitle(): void {
    if (this.engine.held) { this.after = () => this.toTitle(); this.card.moment(); return; }
    this.input.enabled = false; this.input.unlock();
    this.menu.show(false); this.card.hide(); this.hud.show(false);
    this.home?.stop(); this.go('valley'); this.part = 'raid';
    this.reset(1);
    this.phase = 'title';
    this.title.show();
  }

  pause(on: boolean): void {
    if (on ? this.phase !== 'raid' : this.phase !== 'paused') return;
    this.phase = on ? 'paused' : 'raid';
    this.input.enabled = !on;
    this.menu.show(on);
    if (on) this.input.unlock(); else void this.input.lock();
  }

  private finish(): void {
    this.phase = 'debrief';
    this.input.enabled = false; this.input.unlock();
    this.hud.show(false);
    this.hud.dim(0, '');
    const raid = this.part === 'raid', p = this.player.state, mount = p.mount;
    const d = raid ? this.rules.finish(p.down) : this.home!.finish();
    // Horses over the saddle, and he on his feet: the night is only half over.
    const on = raid && !p.down && this.rules.out.size > 0;
    if (on) {
      const horses = [...this.rules.out].filter((id) => id < 4).sort();
      this.loot = this.save.data.loot = { horses, mount: mount !== null && horses.includes(mount) ? mount : horses[0], raid: d.verdict, seconds: d.seconds, seed: this.seed, wounds: p.wounds };
      this.save.write();
      void this.cut((k) => this.card.wait(k));
    } else this.save.record(d);
    this.last = d;
    this.bus.emit('raid:over', d);
    this.card.show(d, this.seed, this.part, on);
  }

  mute(): void { this.audio.setMuted(!this.audio.muted); this.save.data.muted = this.audio.muted; this.save.write(); this.hud.toast(this.audio.muted ? 'Sound off' : 'Sound on'); }

  setQuality(name: QualityName, remember = true): void {
    if (this.engine.qualityName !== name) this.engine.setQuality(name);
    this.frame.quality = this.engine.quality;
    this.lighting?.setQuality(this.engine.quality);
    for (const s of this.systems) s.setQuality?.(this.engine.quality);
    if (remember) { this.save.data.quality = name; this.save.write(); this.bus.emit('quality', { name }); }
  }

  private keys(): void {
    const { input } = this, raid = (fn: () => void) => (): void => { if (this.phase === 'raid') fn(); };
    input.onKey('KeyV', raid(() => { this.camera.toggle(); this.bus.emit('pov', { mode: this.camera.third ? 'third' : 'first' }); }));
    input.onKey('KeyH', raid(() => this.hud.toggleHints()));
    input.onKey('KeyM', () => { if (this.phase !== 'loading') this.mute(); });
    input.onKey('KeyR', () => { if (this.phase === 'raid' || this.phase === 'debrief' || this.phase === 'paused') this.again(); });
    input.onKey('Escape', () => { if (this.phase === 'paused') this.pause(false); else if (this.phase === 'raid') this.pause(true); else this.title.back(); });
    input.onLockChange = (locked) => { if (!locked && this.phase === 'raid' && input.enabled && !this.headless) this.pause(true); };
    if (!this.headless) addEventListener('blur', () => this.pause(true));
  }
  /** Scripts cannot hold the mouse; they must not be paused for it. */
  readonly headless = new URLSearchParams(location.search).has('debug');

  // ------------------------------------------------------------------ the clock

  private tick(dt: number, _t: number): void {
    const still = this.phase === 'paused' || (import.meta.env.DEV && (window as unknown as { __APACHE_DEBUG__?: { freeze: boolean } }).__APACHE_DEBUG__?.freeze);
    this.simulate(still ? 0 : dt, this.frame.t + (still ? 0 : dt));
    this.input.endFrame();
  }

  /** One step of the whole night. Also called by tests, many times over, without drawing. */
  simulate(dt: number, t: number): void {
    const f = this.frame, { player: p } = f;
    f.dt = dt; f.t = t; f.frame++; f.playing = this.phase === 'raid';
    this.wind.update(t);
    this.sky.update(dt, t, f.eye);
    f.moon = this.sky.moon;
    if (f.playing) { this.input.rim(dt); this.camera.turn(this.input); }
    if (dt > 0) {
      for (const s of this.systems) s.update(f);
      p.exposure = exposure(p, lightAt(p.pos.x, p.pos.z, f.moon, this.world.fire), this.ground.cover(p.pos.x, p.pos.z));
      if (f.playing) {
        if (this.part === 'home') { if (this.home!.update(f)) this.finish(); }
        else { this.rules.update(dt, this.worst()); if (this.mission.update(f)) this.finish(); }
      }
    }
    this.view(f);
    this.lighting.update(f);
    this.engine.renderer.toneMappingExposure = this.sky.exposure;
    const { hunt } = this.hills ?? {}, tension = this.part === 'home' && hunt ? (hunt.seen || hunt.roused ? 1 : hunt.doing === 'search' ? 0.8 : 0.55 * smooth(180, 50, hunt.near)) : this.rules.raidEscalated ? 1 : this.rules.alarmRaised ? 0.95 : smooth(0.2, 0.85, this.worst());
    this.hush = damp(this.hush, this.phase === 'title' ? 0 : tension, tension > this.hush ? 5 : 0.35, dt);
    this.audio.update(f, this.hush, this.herd, this.watch, this.world.fire);
    this.hud.update(f, { rules: this.rules, herd: this.herd, crew: this.crew, watch: this.watch, layout: this.life.layout, look: this.camera.look, home: this.part === 'home' ? this.home : null, hunt: hunt ?? null, camp: this.hills?.camp ?? null });
  }

  /** How sure the surest of them is, 0..1. */
  worst(): number {
    let w = this.watch.dog.awareness;
    for (const s of this.watch.sentries) if (s.active && s.mood !== 'down') w = Math.max(w, s.awareness);
    return w;
  }

  private view(f: Frame): void {
    const c = this.engine.camera;
    if (this.free) {
      const v = this.free;
      c.position.set(v.x, v.y, v.z); c.rotation.set(v.pitch, Math.PI - v.yaw, 0, 'YXZ');
      if (Math.abs(c.fov - (v.fov ?? 55)) > 0.01) { c.fov = v.fov ?? 55; c.updateProjectionMatrix(); }
      c.updateMatrixWorld();
    } else if (this.phase === 'title' || this.phase === 'loading' && !f.playing && this.title.up) {
      // Behind the three on the bench, breathing slowly from side to side over the valley.
      const { start, fire } = M01.layout, u = Math.sin((this.pan += f.dt * 0.045)), side = lerp(-2.4, 3.2, u * 0.5 + 0.5);
      const x = start.x + 4.6 + u * 0.6, z = start.z + side, y = this.ground.height(x, z) + 2.35;
      const yaw = Math.atan2(-(fire.x + 14 - x), fire.z + 6 - z) + u * 0.05;
      c.position.set(x, y, z);
      c.rotation.set(-0.115 + Math.sin(this.pan * 1.7) * 0.012, Math.PI - yaw, 0, 'YXZ');
      if (Math.abs(c.fov - 50) > 0.01) { c.fov = 50; c.updateProjectionMatrix(); }
      c.updateMatrixWorld();
    } else {
      this.camera.update(f);
      this.player.setView(f.player.view);
    }
    if (this.phase === 'title') this.player.setView(1);
    c.getWorldDirection(f.forward);
    f.forward.y = 0; f.forward.normalize();
  }

}
