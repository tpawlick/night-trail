/**
 * One clear half-moon night. Sets every shared light uniform, the haze, exposure and image light, and lets clouds
 * cross the moon now and then: the dark minutes a raider waits for.
 */
import { Color, Mesh, PMREMGenerator, Scene, SphereGeometry, Vector3, type RenderTarget, type WebGPURenderer } from 'three/webgpu';
import type { NightPlan, TextureLibrary } from '../core/contracts';
import { NIGHT_EYES } from '../engine/engine';
import { env } from '../engine/env';
import { damp, lerp, smooth } from '../engine/noise';
import { SkyTables, heaven, skyMaterial } from './skyDome';
import { fogNode } from './skyFog';

/** Toward the moon: high in the north-east, so raiders riding north are rimmed with light and throw their shadows back. */
export const MOON = new Vector3(-0.52, 0.6, 0.61).normalize();

/** Tuning in one place. Colours are linear, before exposure. */
export const LIGHT = {
  /** Direct moonlight, blue-slate rather than white. */
  moon: [0.62, 0.78, 1.12] as const, moonPower: 1.0,
  /** Sky fill keeps the shaded side of a boulder readable on an ordinary screen. */
  sky: [0.052, 0.078, 0.15] as const, ground: [0.03, 0.034, 0.047] as const,
  haze: 0.00125, hazeToward: [0.062, 0.088, 0.16] as const, hazeMid: [0.036, 0.055, 0.112] as const, hazeAway: [0.026, 0.042, 0.092] as const,
  exposure: 1.95,
  /** Share of moonlight left when a cloud is over it. */
  shade: 0.3,
  /** What the last or the first light adds when it is strongest: from above, from the ground, into the haze toward the glow and elsewhere. */
  glowSky: [0.105, 0.092, 0.13] as const, glowGround: [0.05, 0.036, 0.03] as const, glowHaze: [0.2, 0.105, 0.085] as const,
};
/** Where the sun went down, and where it will come up: behind the hills of home. */
const WEST = new Vector3(0.88, 0, 0.47).normalize(), EAST = new Vector3(-0.72, 0, 0.69).normalize();

export class NightSky {
  /** 1 bare moon .. 0.35 behind cloud. Guards see by this. */
  moon = 1;
  exposure = LIGHT.exposure;
  /** Called when a cloud reaches or leaves the moon. */
  onCloud: (over: boolean) => void = () => {};
  private tables = new SkyTables();
  private dome: Mesh;
  private night: Pick<NightPlan, 'cloudEvery' | 'cloudFor' | 'cloudPhase'> = { cloudEvery: 70, cloudFor: 20, cloudPhase: 40 };
  private clock = 0;
  /** 0 deep night .. 1 the sun just gone, or just about to come. */
  private glow = 0; private wanted = 0; private slow = 60;
  private over = false;

  constructor(private scene: Scene, renderer: WebGPURenderer, tex: TextureLibrary) {
    env.night.value = 1; env.wet.value = 0; env.frost.value = 0; env.mist.value = 0; env.cloudY.value = -1000;
    heaven.afterglow.value = 0; heaven.clouds.value = 0.42; heaven.veil.value = 0;
    (heaven.moon.value as Vector3).copy(MOON); (heaven.sunDisc.value as Vector3).set(0.4, -0.7, -0.6).normalize(); (heaven.sunFlat.value as Vector3).set(0.55, 0, -0.83);
    (env.glow.value as Color).setRGB(0, 0, 0);
    (env.sunDir.value as Vector3).copy(MOON);
    this.tables.aim(-0.3); this.tables.step(1e9);
    this.dome = new Mesh(new SphereGeometry(11500, 48, 24), skyMaterial(tex.noise, false));
    this.dome.name = 'sky'; this.dome.frustumCulled = false; this.dome.renderOrder = 1; // after all solid ground: hidden sky costs nothing
    scene.add(this.dome);
    (scene as unknown as { fogNode: unknown }).fogNode = fogNode();
    this.shine();
    const box = new Scene();
    box.add(new Mesh(new SphereGeometry(50, 32, 16), skyMaterial(tex.noise, true)));
    const target = new PMREMGenerator(renderer).fromScene(box, 0, 0.1, 100) as unknown as RenderTarget;
    this.scene.environment = target.texture;
  }

  /** Evening or morning light from now on: `k` of it, reached within about `seconds` (0: at once). */
  twilight(k: number, side: 'west' | 'east' = 'west', seconds = 0): void {
    this.wanted = k; this.slow = seconds;
    (heaven.sunFlat.value as Vector3).copy(side === 'west' ? WEST : EAST); (heaven.sunDisc.value as Vector3).copy(side === 'west' ? WEST : EAST).setY(-0.35).normalize();
    if (seconds <= 0) { this.glow = k; this.tables.aim(lerp(-0.3, -0.045, k)); this.tables.step(1e9); }
  }

  reset(n: NightPlan): void { if (this.glow || this.wanted) { this.twilight(0); (heaven.sunFlat.value as Vector3).set(0.55, 0, -0.83); (heaven.sunDisc.value as Vector3).set(0.4, -0.7, -0.6).normalize(); } this.night = n; this.clock = 0; this.moon = 1; this.over = false; this.shine(); }

  private shine(): void {
    const L = LIGHT, m = this.moon, g = this.glow, k = L.moonPower * m * (1 - 0.25 * g), f = 0.72 + 0.28 * m;
    const set = (to: { value: unknown }, a: readonly number[], w: number, b: readonly number[], q: number): void => { (to.value as Color).setRGB(a[0] * w + b[0] * q, a[1] * w + b[1] * q, a[2] * w + b[2] * q); };
    (env.sunColor.value as Color).setRGB(L.moon[0] * k, L.moon[1] * k, L.moon[2] * k);
    set(env.ambientSky, L.sky, f, L.glowSky, g); set(env.ambientGround, L.ground, f, L.glowGround, g);
    set(env.hazeToward, L.hazeToward, f, L.glowHaze, g * 0.8); set(env.hazeMid, L.hazeMid, f, L.glowHaze, g * 0.62); set(env.hazeAway, L.hazeAway, f, L.glowHaze, g * 0.34);
    env.hazeDensity.value = L.haze;
    env.night.value = 1 - 0.55 * g; heaven.afterglow.value = 0.95 * g;
    // Colour comes back to the eye with the light.
    NIGHT_EYES.drain.value = 0.7 - 0.52 * g; NIGHT_EYES.level.value = 0.92 + 0.08 * g;
    this.exposure = L.exposure * (1 + (1 - m) * 0.12) * (1 - 0.1 * g); // eyes open a little wider in the dark
  }

  update(dt: number, t: number, eye: Vector3): void {
    env.time.value = t;
    this.clock += dt;
    if (this.glow !== this.wanted && this.slow > 0) {
      const by = dt / this.slow;
      this.glow = this.glow < this.wanted ? Math.min(this.wanted, this.glow + by) : Math.max(this.wanted, this.glow - by);
      this.tables.aim(lerp(-0.3, -0.045, this.glow));
    }
    if (this.tables.busy) this.tables.creep(false);
    const { cloudEvery: every, cloudFor: dur, cloudPhase: ph } = this.night, u = (((this.clock - ph) % every) + every) % every;
    // In over four seconds, out over four.
    const cover = this.clock < ph ? 0 : smooth(0, 4, u) * smooth(dur, dur - 4, u);
    this.moon = damp(this.moon, 1 - (1 - LIGHT.shade) * cover, 3, dt);
    const over = cover > 0.5;
    if (over !== this.over) { this.over = over; this.onCloud(over); }
    this.shine();
    this.dome.position.copy(eye);
  }
}
