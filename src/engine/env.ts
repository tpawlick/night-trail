import { Color, Vector2, Vector3, type Texture } from 'three/webgpu';
import { T, shared, type N } from './tsl';

const { vec3, mix, max, dot, normalize, abs, Fn, positionWorld, cameraPosition, pow } = T;

/**
 * Uniforms shared by every material in the world. `world/nightSky.ts` and `core/windSystem.ts` write them;
 * everyone else only reads.
 */
export const env = {
  time: shared(0),
  /** Direction TOWARD the sun (or moon at night). */
  sunDir: shared(new Vector3(0.6, 0.4, 0.6)),
  /** Direct irradiance of whichever body lights the scene. */
  sunColor: shared(new Color(5, 4.6, 4)),
  /** Same light before the horizon reddens it, for the disc and glow. */
  glow: shared(new Color(1, 1, 1)),
  hazeToward: shared(new Color(0.8, 0.7, 0.55)),
  hazeMid: shared(new Color(0.55, 0.62, 0.7)),
  hazeAway: shared(new Color(0.45, 0.55, 0.7)),
  /** Mean sky and bounced-ground radiance for cheap ambient light. */
  ambientSky: shared(new Color(0.3, 0.38, 0.5)),
  ambientGround: shared(new Color(0.2, 0.17, 0.12)),
  hazeDensity: shared(0.00022),
  night: shared(0),
  /** Unit wind direction and current strength (1 = fresh breeze). */
  wind: shared(new Vector2(0.82, -0.57)),
  gust: shared(1),
  player: shared(new Vector3()),
  /** Drifting mist: amount 0..1 and the height it hugs. */
  mist: shared(0),
  mistY: shared(0),
  /** Height of the cloud-sea tops; things sinking below it dissolve into cloud. */
  cloudY: shared(-1000),
  /** 0 dry .. 1 rain-soaked stone. */
  wet: shared(0),
  /** Fresh snow settling on upward faces 0..1. */
  frost: shared(0),
} as Record<string, N>;

/** Colour of thick air in a direction; sky, fog and cloud all agree on it. */
export const hazeColor = Fn(([dir]: N[]) => {
  const flat = normalize(vec3(dir.x, 0.0001, dir.z));
  const sunFlat = normalize(vec3(env.sunDir.x, 0.0001, env.sunDir.z));
  const a = dot(flat, sunFlat);
  const toward = mix(env.hazeMid, env.hazeToward, pow(max(a, 0), 2.2));
  return mix(toward, env.hazeAway, max(a.negate(), 0));
});

/** Ambient light for cheap Lambert materials (ground, leaves, grass). */
export const ambientFor = (normalW: N): N => mix(env.ambientGround, env.ambientSky, normalW.y.mul(0.5).add(0.5)).mul(1.75);

/** Light bleeding through leaves and cloth when looking toward the sun. */
export const backlight = (amount: number): N => {
  const v = normalize(positionWorld.sub(cameraPosition));
  return env.sunColor.mul(vec3(1, 0.92, 0.72)).mul(pow(max(dot(v, env.sunDir), 0), 4)).mul(amount);
};

/** World-space wind offset at a point. `flex` is 0 at the root. */
export const windAt = (noise: Texture, worldXZ: N, flex: N, amp: number): N => {
  const uvw = worldXZ.mul(0.012).add(env.wind.mul(env.time.mul(0.045)).negate());
  const g = T.texture(noise, uvw).level(0).r;
  const flutter = T.sin(env.time.mul(3.1).add(worldXZ.x.mul(0.9)).add(worldXZ.y.mul(1.3))).mul(0.14);
  const push = g.sub(0.32).mul(1.5).add(flutter).mul(env.gust).mul(amp).mul(flex);
  return vec3(env.wind.x.mul(push), abs(push).mul(-0.18), env.wind.y.mul(push));
};
