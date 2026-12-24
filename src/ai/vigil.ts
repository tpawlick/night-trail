/** What the camp knows and shares: whether it is awake, where somebody was last noticed, and the flash and smoke of its muskets. */
import { AdditiveBlending, Mesh, MeshBasicNodeMaterial, PlaneGeometry, type Object3D } from 'three/webgpu';
import type { BuildContext, Frame, Herd, Horse, World } from '../core/contracts';
import { smooth } from '../engine/noise';
import { T } from '../engine/tsl';
import type { Nav } from './foot';

export interface Victim { seize(k: number): void; hurt(cause: string): void }

/** Horses that go with the raiders, or run because of them. Those standing in their hobbles are nobody's news. */
export const theirs = (h: Horse): boolean => h.mode === 'following' || h.mode === 'ridden' || h.mode === 'spooked' || h.mode === 'spent';

export class Camp {
  alarmed = false;
  /** Where a raider was last noticed by anyone, and how many seconds ago. */
  x = 0; z = 0; ago = 1e9;
  /** Horses that are no longer in the pen. */
  missing = 0;
  /** Set by the watch: everyone up. */
  wake: (cause: string) => void = () => {};

  constructor(readonly ctx: BuildContext, readonly world: World, readonly herd: Herd, readonly nav: Nav, readonly victim: Victim, readonly guns: Guns) {}

  spotted(x: number, z: number): void { this.x = x; this.z = z; this.ago = 0; }
  /** Below 1 inside the pen. */
  pen(x: number, z: number): number { const { corral: c } = this.ctx.layout; return ((x - c.x) / c.rx) ** 2 + ((z - c.z) / c.rz) ** 2; }

  update(dt: number): void {
    this.ago += dt; this.missing = 0;
    for (const h of this.herd.horses) if (h.mode === 'lost' || h.mode === 'out' || this.pen(h.pos.x, h.pos.z) > 1.05) this.missing++;
  }
  reset(): void { this.alarmed = false; this.x = this.z = this.missing = 0; this.ago = 1e9; }
}

/** One flash and one cloud of powder smoke for each gun in camp. */
export class Guns {
  private fire: Mesh[] = []; private smoke: Mesh[] = []; private age: Float64Array; private next = 0;

  constructor(private ctx: BuildContext, private n = 4) {
    const { texture, uv, vec3, uniform, smoothstep, length } = T, plane = new PlaneGeometry(1, 1), { puff } = ctx.textures;
    const fade = uniform(1).onObjectUpdate(({ object }: { object: Object3D }) => (object.userData.fade as number | undefined) ?? 1);
    const f = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending, fog: false }), s = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    f.name = 'muzzle-flash'; s.name = 'powder-smoke';
    const r = length(uv().sub(0.5)).mul(2);
    f.colorNode = vec3(7, 3.6, 1.3).mul(smoothstep(1, 0, r)).mul(fade); f.opacityNode = smoothstep(1, 0.1, r);
    s.colorNode = vec3(0.16, 0.18, 0.22); s.opacityNode = texture(puff, uv()).a.mul(fade).mul(0.5);
    for (let i = 0; i < n; i++) for (const [list, mat] of [[this.fire, f], [this.smoke, s]] as const) {
      const m = new Mesh(plane, mat);
      m.name = mat.name; m.visible = false; m.castShadow = false; m.userData.fade = 1;
      ctx.root.add(m); list.push(m);
    }
    this.age = new Float64Array(n).fill(9);
  }

  /** A musket goes off at this point, pointing along `yaw`. */
  shoot(x: number, y: number, z: number, yaw: number): void {
    const i = this.next, { bus } = this.ctx, dx = -Math.sin(yaw), dz = Math.cos(yaw);
    this.next = (i + 1) % this.n; this.age[i] = 0;
    this.fire[i].position.set(x + dx * 0.25, y, z + dz * 0.25); this.smoke[i].position.set(x + dx * 0.7, y + 0.05, z + dz * 0.7);
    bus.emit('shot', { x, y, z });
    bus.emit('noise', { x, z, range: 120, kind: 'shot', from: 'camp' });
  }

  update(f: Frame): void {
    for (let i = 0; i < this.n; i++) {
      const a = (this.age[i] += f.dt), fire = this.fire[i], smoke = this.smoke[i];
      fire.visible = a < 0.09; smoke.visible = a < 3.2;
      if (fire.visible) { fire.scale.setScalar(0.5 + a * 12); fire.userData.fade = 1 - a / 0.1; fire.quaternion.copy(f.camera.quaternion); }
      if (smoke.visible) {
        smoke.position.x += f.wind.x * f.wind.speed * 0.5 * f.dt; smoke.position.z += f.wind.z * f.wind.speed * 0.5 * f.dt; smoke.position.y += 0.18 * f.dt;
        smoke.scale.setScalar(0.5 + 2.4 * smooth(0, 3.2, a) + 0.9 * smooth(0, 0.25, a)); smoke.userData.fade = 1 - smooth(0.2, 3.1, a); smoke.quaternion.copy(f.camera.quaternion);
      }
    }
  }
  reset(): void { this.age.fill(9); for (let i = 0; i < this.n; i++) this.fire[i].visible = this.smoke[i].visible = false; }
}
