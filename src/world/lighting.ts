/**
 * One moon for the whole world. Near the player a tight, texel-snapped shadow bubble gives crisp edges; everywhere
 * else `moonReach` (baked with the terrain) decides whether a cliff stands before the moon. Both live in the light's
 * own shadow node, so every material obeys them alike.
 */
import { DirectionalLight, Vector3, type Scene } from 'three/webgpu';
import { SHADOW_LAYER } from './floraField';
import type { Frame, QualityPreset } from '../core/contracts';
import { env } from '../engine/env';
import { QUALITY } from '../engine/quality';
import { T, type N } from '../engine/tsl';
import { moonReach } from './canyonTextures';

/** How far back along the light the shadow camera stands, and how deep it sees. */
const BACK = 190, DEPTH = 420;

export function createLighting(scene: Scene): { update(f: Frame): void; setQuality(q: QualityPreset): void } {
  const sun = new DirectionalLight(0xffffff, 1), s = sun.shadow;
  sun.name = 'sun';
  sun.castShadow = true;
  s.autoUpdate = false;
  // Buildings and plants cast through simple stand-ins on this layer; the main camera never sees it.
  s.camera.layers.enable(SHADOW_LAYER);
  // Same soft filter as Three's own (five turned taps), but places outside the bubble do not pay for it.
  (s as unknown as { filterNode: unknown }).filterNode = T.Fn(({ depthTexture, shadowCoord, shadow }: { depthTexture: N; shadowCoord: N; shadow: unknown }) => {
    const lit = T.float(1).toVar(), q = shadowCoord.xyz.toVar();
    T.If(q.x.greaterThan(0).and(q.x.lessThan(1)).and(q.y.greaterThan(0)).and(q.y.lessThan(1)).and(q.z.lessThanEqual(1)), () => {
      const size = T.reference('mapSize', 'vec2', shadow).setGroup(T.renderGroup), reach = T.reference('radius', 'float', shadow).setGroup(T.renderGroup).div(size).toVar();
      const phi = T.interleavedGradientNoise(T.screenCoordinate.xy).mul(6.28318530718).toVar();
      const tap = (i: number): N => T.texture(depthTexture, q.xy.add(T.vogelDiskSample(i, 5, phi).mul(reach))).compare(q.z);
      lit.assign(tap(0).add(tap(1)).add(tap(2)).add(tap(3)).add(tap(4)).mul(0.2));
    });
    return lit;
  });
  // Keep the shadow node at the top level: inside a branch Three leaves everything in shade, silently.
  (s as unknown as { shadowNode: unknown }).shadowNode = T.shadow(sun).mul(moonReach());
  scene.add(sun, sun.target);

  let radius = 0, every = 1, last = -99;
  const c = new Vector3(), right = new Vector3(), up = new Vector3(), Y = new Vector3(0, 1, 0), aim = new Vector3();
  const setQuality = (q: QualityPreset): void => {
    radius = q.shadowRadius; every = q.shadowEvery; last = -99;
    s.mapSize.set(q.shadowSize, q.shadowSize);
    const cam = s.camera;
    cam.left = cam.bottom = -radius; cam.right = cam.top = radius; cam.near = 1; cam.far = DEPTH;
    cam.updateProjectionMatrix();
    // Bias grows with the size of a texel on the ground.
    const texel = (2 * radius) / q.shadowSize;
    s.bias = -0.00012 - texel * 0.0022;
    s.normalBias = 0.018 + texel * 0.75;
    s.needsUpdate = true;
  };
  setQuality(QUALITY.high);

  return {
    setQuality,
    update(f: Frame): void {
      sun.color.copy(env.sunColor.value);
      const dir = env.sunDir.value as Vector3;
      // Between refreshes the bubble stands still, unless the light itself is moving.
      if (f.frame - last < every && dir.distanceToSquared(aim) < 1e-7) return;
      last = f.frame; aim.copy(dir);
      const p = f.player.pos, ride = f.eye.distanceToSquared(p) > 55 * 55 || !f.playing ? f.eye : p;
      c.set(ride.x + f.forward.x * radius * 0.52, ride.y, ride.z + f.forward.z * radius * 0.52);
      right.crossVectors(Y, dir).normalize(); up.crossVectors(dir, right);
      const texel = (radius * 2) / s.mapSize.x;
      const a = Math.round(c.dot(right) / texel) * texel, b = Math.round(c.dot(up) / texel) * texel, d = Math.round(c.dot(dir) / 4) * 4;
      c.set(0, 0, 0).addScaledVector(right, a).addScaledVector(up, b).addScaledVector(dir, d);
      sun.target.position.copy(c);
      sun.position.copy(c).addScaledVector(dir, BACK);
      sun.target.updateMatrixWorld(); sun.updateMatrixWorld();
      s.needsUpdate = true;
    },
  };
}
