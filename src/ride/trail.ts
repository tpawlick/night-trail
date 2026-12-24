/** What a line of horses leaves behind for others to read: how plain each stretch is, and the prints one can see. */
import { InstancedMesh, Matrix4, MeshBasicNodeMaterial, PlaneGeometry, Quaternion, Vector3, type Group } from 'three/webgpu';
import type { Surface } from '../core/contracts';
import type { EventBus } from '../core/eventBus';
import type { Ground } from '../core/terrainQuery';
import { clamp, lerp, smooth } from '../engine/noise';
import { env } from '../engine/env';
import { T } from '../engine/tsl';

/** How plainly each kind of ground keeps a track: at a walk, at a trot, at a gallop. 1 can be followed at a gallop by torchlight. */
export const KEEPS: Record<Surface, readonly [number, number, number]> = {
  sand: [0.86, 0.94, 1], dirt: [0.5, 0.66, 0.96], grass: [0.3, 0.44, 0.8], brush: [0.45, 0.55, 0.85], scree: [0.24, 0.42, 0.74], rock: [0.03, 0.09, 0.46], water: [0, 0.02, 0.2],
};
export function keeps(s: Surface, speed: number): number {
  const k = KEEPS[s];
  return speed < 3 ? lerp(k[0], k[1], smooth(1.8, 3, speed)) : lerp(k[1], k[2], smooth(4.4, 7.5, speed));
}
const MANY = 700, EVERY = 3;

/** The line the raiders took, a mark every three metres. */
export class Trail {
  readonly x = new Float64Array(MANY); readonly z = new Float64Array(MANY); readonly plain = new Float32Array(MANY);
  n = 0;
  /** The last stretch, eased, for the display. */
  now = 0;
  private sum = 0; private count = 0;

  reset(): void { this.n = this.now = this.sum = this.count = 0; }
  drop(x: number, z: number, surface: Surface, speed: number, dt: number): void {
    const k = keeps(surface, speed), { n } = this;
    if (speed > 0.4) this.now += (k - this.now) * (1 - Math.exp(-1.6 * dt));
    this.sum += k * dt; this.count += dt;
    if (n && Math.hypot(x - this.x[n - 1], z - this.z[n - 1]) < EVERY) return;
    if (n >= MANY) return;
    this.x[n] = x; this.z[n] = z; this.plain[n] = this.count > 0 ? this.sum / this.count : k; this.n++; this.sum = this.count = 0;
  }
  /** How plain it is round a place on it, as men on horses see it: a few steps back and ahead. */
  read(at: number): number {
    const i = Math.floor(at);
    let s = 0, w = 0;
    for (let k = -1; k <= 3; k++) { const j = i + k; if (j < 0 || j >= this.n) continue; s += this.plain[j]; w++; }
    return w ? s / w : 0;
  }
  /** Mean over the last `metres`. */
  tail(metres: number): number {
    const c = Math.min(this.n, Math.ceil(metres / EVERY));
    let s = 0;
    for (let i = this.n - c; i < this.n; i++) s += this.plain[i];
    return c ? s / c : 0;
  }
  at(i: number, out: { x: number; z: number }): void {
    const u = clamp(i, 0, Math.max(0, this.n - 1)), a = Math.floor(u), b = Math.min(this.n - 1, a + 1), t = u - a;
    out.x = this.x[a] + (this.x[b] - this.x[a]) * t; out.z = this.z[a] + (this.z[b] - this.z[a]) * t;
  }
}

/** Prints in the ground behind the horses: darker where the sand is broken, gone where nothing keeps them. */
export class Prints {
  private mesh: InstancedMesh; private next = 0; private live = false;
  private m = new Matrix4(); private q = new Quaternion(); private p = new Vector3(); private s = new Vector3(); private up = new Vector3(); private turn = new Quaternion();

  constructor(root: Group, private ground: Ground, bus: EventBus, private yawOf: (horse: number) => number, private many = 1400) {
    const { uv, vec3, float, smoothstep, length, vec2, abs, max, instanceIndex, hash } = T, mat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    mat.name = 'hoofprints';
    // The wall of an unshod hoof cuts in, the frog lifts: a horseshoe of shadow, open behind, with a pale rim thrown up in front.
    const u = uv().sub(0.5).mul(2), r = length(u.mul(vec2(1.12, 1))), wall = smoothstep(0.86, 0.72, r).mul(smoothstep(0.34, 0.56, r)), heel = smoothstep(-0.66, -0.3, u.y), sole = smoothstep(0.8, 0.5, r).mul(0.5);
    const frog = smoothstep(0.2, 0.08, abs(u.x)).mul(smoothstep(0.3, 0.05, u.y)).mul(smoothstep(-0.75, -0.5, u.y)).mul(0.35), a = max(wall.mul(heel), max(sole, frog));
    mat.colorNode = vec3(0.012, 0.011, 0.013).add(env.ambientGround.mul(0.02)); mat.opacityNode = a.mul(float(0.62).add(hash(instanceIndex).mul(0.16)));
    this.mesh = new InstancedMesh(new PlaneGeometry(1, 1).rotateX(-Math.PI / 2).rotateY(Math.PI), mat, many);
    this.mesh.name = 'hoofprints'; this.mesh.frustumCulled = false; this.mesh.castShadow = false; this.mesh.renderOrder = 1; this.mesh.count = 0;
    root.add(this.mesh);
    bus.on('hoof', (e) => { if (this.live && e.horse < 6) this.press(e.x, e.z, this.yawOf(e.horse), e.surface, e.weight); });
  }
  private press(x: number, z: number, yaw: number, s: Surface, weight: number): void {
    const deep = s === 'sand' ? 1 : s === 'dirt' ? 0.72 : s === 'grass' ? 0.5 : 0;
    if (!deep) return;
    const { mesh, ground, q, up } = this, i = this.next, size = 0.17 * (0.9 + 0.35 * deep) * (0.9 + 0.3 * clamp(weight));
    this.next = (i + 1) % this.many;
    ground.normal(x, z, up);
    q.setFromUnitVectors(this.p.set(0, 1, 0), up); this.turn.setFromAxisAngle(this.p.set(0, 1, 0), -yaw); q.multiply(this.turn);
    this.m.compose(this.p.set(x, ground.height(x, z) + 0.012, z), q, this.s.set(size, 1, size * (0.8 + 0.4 * deep)));
    mesh.setMatrixAt(i, this.m);
    if (mesh.count < this.many) mesh.count = Math.max(mesh.count, i + 1);
    mesh.instanceMatrix.needsUpdate = true;
  }
  /** Only on the ride home; the raid is left as it was. */
  set(on: boolean): void { this.live = on; if (on) { this.next = 0; this.mesh.count = 0; } }
}
