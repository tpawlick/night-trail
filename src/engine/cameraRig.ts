/** One camera that glides between the raider's eyes and a view over the shoulder, on foot and on horseback. Lives for the whole session. */
import { Vector3, type PerspectiveCamera } from 'three/webgpu';
import type { Frame, PlayerSystem } from '../core/contracts';
import type { Ground } from '../core/terrainQuery';
import type { Input } from './input';
import { angleDelta, clamp, damp, lerp, smooth } from './noise';

const NEAR = 1.7, FAR = 11, MARCH = 14;
const RISES = [0, 0.12, 0.26, 0.44, 0.68] as const;

export class CameraRig {
  /** Heading and tilt of the view. The player module walks and aims by this very object. */
  readonly look = { yaw: 0, pitch: -0.12 };
  third = true;
  /** Wanted distance behind the raider on foot, metres; a horse adds to it. */
  zoom = 3.1;
  invertY = false;
  private fresh = true;
  private view = 1; private dist = 3; private far = 3; private rise = 0; private wantRise = 0; private frame = 0;
  private fov = 60; private roll = 0; private shoulder = 0; private tall = 1.5; private seat = 0; private aim = 0; private tip = 0; private jolt = 0;
  private head = new Vector3(); private v = new Vector3(); private to = new Vector3(); private pivot = new Vector3();

  constructor(private cam: PerspectiveCamera, private ground: Ground, private player: PlayerSystem) { cam.rotation.order = 'YXZ'; }

  toggle(): void { this.third = !this.third; }
  /** Jump to the wanted view without easing (after a restart). */
  snap(): void { this.fresh = true; }
  /** A blow, a shot close by. */
  shake(k: number): void { this.jolt = Math.max(this.jolt, k); }

  turn(input: Input): void {
    const { look } = this, k = 0.0021 * input.sensitivity * lerp(0.85, 1, this.view) * (1 - 0.45 * this.aim);
    look.yaw = angleDelta(0, look.yaw + input.dx * k);
    look.pitch = clamp(look.pitch - input.dy * k * (this.invertY ? -1 : 1), -1.35, 1.1);
    if (input.wheel) this.zoom = clamp(this.zoom * Math.exp(input.wheel * 0.12), NEAR, FAR);
  }

  update(f: Frame): void {
    const p = this.player.state, { cam, look, ground } = this, { dt } = f, snap = this.fresh;
    this.fresh = false; this.frame++;
    const ease = (a: number, b: number, k: number): number => (snap ? b : damp(a, b, k, dt));
    const riding = p.stance === 'mounted';
    this.seat = ease(this.seat, riding ? 1 : 0, 4);
    this.aim = ease(this.aim, p.bow === 'drawing' ? 1 : p.bow === 'ready' ? 0.35 : 0, 6);
    this.view = snap ? (this.third ? 1 : 0) : clamp(this.view + ((this.third ? 1 : -1) * dt) / 0.6);
    const k = this.view * this.view * (3 - 2 * this.view);
    p.view = this.view;

    // Eyes: the head with its shake taken out, kept relative to the feet so that speed adds no lag.
    this.player.eye(this.v);
    this.head.x = ease(this.head.x, this.v.x - p.pos.x, riding ? 22 : 10); this.head.z = ease(this.head.z, this.v.z - p.pos.z, riding ? 22 : 10);
    this.head.y = ease(this.head.y, this.v.y - p.pos.y, riding ? 13 : 11);
    const nod = Math.pow(clamp(-look.pitch / 1.3), 1.4), fwd = 0.06 + nod * 0.14;
    const ex = p.pos.x + this.head.x - Math.sin(look.yaw) * fwd, ey = p.pos.y + this.head.y - nod * 0.03, ez = p.pos.z + this.head.z + Math.cos(look.yaw) * fwd;

    // Over the shoulder: close when crouched or aiming, wide on a running horse.
    const rush = smooth(4, 10, p.speed) * this.seat;
    const want = lerp(this.zoom * lerp(1, 0.55, this.aim), this.zoom * 1.35 + 1.9 + rush * 1.1, this.seat);
    this.far = ease(this.far, want, 4);
    this.tall = ease(this.tall, riding ? 2.25 : p.stance === 'crouch' ? 1.02 : 1.5, 6);
    this.shoulder = ease(this.shoulder, lerp(0.5 + this.aim * 0.12, 0.25, this.seat) * smooth(9, 3, this.far), 5);
    this.pivot.set(p.pos.x, p.pos.y + this.tall, p.pos.z);
    const cy = Math.cos(look.yaw), sy = Math.sin(look.yaw), sx = -cy * this.shoulder, sz = -sy * this.shoulder;
    const pitch = clamp(look.pitch, -1.3, 0.8);
    if (snap || this.frame % 3 === 0) {
      // Rise over what stands behind before pulling in.
      let best = 0, clearest = -1;
      for (const r of RISES) { const c = this.clear(Math.max(-1.3, pitch - r), this.far, sx, sz); if (c > clearest + this.far * 0.08) { best = r; clearest = c; } if (c >= this.far * 0.96) break; }
      this.wantRise = best;
    }
    this.rise = ease(this.rise, this.wantRise, this.wantRise > this.rise ? 6 : 1.2);
    const lifted = Math.max(-1.34, pitch - this.rise), room = Math.max(0.7, this.clear(lifted, this.far, sx, sz));
    this.dist = snap ? room : damp(this.dist, room, room < this.dist ? 16 : 2.2, dt);
    const cp = Math.cos(lifted), sp = Math.sin(lifted), d = this.dist, slide = clamp(d / 1.8);
    this.to.set(this.pivot.x + sx * slide + sy * cp * d, this.pivot.y - sp * d, this.pivot.z + sz * slide - cy * cp * d);
    const floor = ground.height(this.to.x, this.to.z) + 0.34, lift = Math.max(0, floor - this.to.y);
    this.to.y += lift;
    this.tip = ease(this.tip, Math.atan2(lift, Math.max(1.2, d * cp)) * 0.85, 8);

    cam.position.set(ex, ey, ez).lerp(this.to, k);
    const tilt = lerp(look.pitch, lifted + Math.min(0.3, this.rise * 0.8) - this.tip, k);

    const fov = lerp(66, 60, k) + rush * 9 - this.aim * 11;
    this.fov = ease(this.fov, fov, 4);
    if (Math.abs(cam.fov - this.fov) > 0.02) { cam.fov = this.fov; cam.updateProjectionMatrix(); }
    this.jolt = damp(this.jolt, 0, 5, dt);
    const j = this.jolt * 0.03, w = f.t * 41;
    this.roll = ease(this.roll, 0, 8);
    cam.rotation.set(clamp(tilt + Math.sin(w) * j, -1.5, 1.45), Math.PI - look.yaw + Math.sin(w * 1.3) * j, this.roll + Math.sin(w * 0.8) * j, 'YXZ');
    cam.updateMatrixWorld();
  }

  /** How far back the camera can stand at this pitch before land or something solid is in the way. */
  private clear(pitch: number, want: number, ox: number, oz: number): number {
    const c = Math.cos(pitch), s = Math.sin(pitch), dx = Math.sin(this.look.yaw) * c, dz = -Math.cos(this.look.yaw) * c;
    let last = 0.4;
    for (let i = 1; i <= MARCH; i++) {
      const u = i / MARCH, d = 0.4 + (want + 0.25 - 0.4) * u, e = clamp(d / 1.8);
      const x = this.pivot.x + ox * e + dx * d, y = this.pivot.y - s * d, z = this.pivot.z + oz * e + dz * d;
      if (y < this.ground.height(x, z) + 0.2 || this.ground.blocked(x, y - 0.1, z, 0.2)) return Math.min(want, Math.max(0.4, last - 0.12));
      last = d;
    }
    return want;
  }
}
