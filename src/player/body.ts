/** The scout as he is seen: one person from the kit, his feet on real ground, his head following the player's eyes, whatever his hands hold. */
import { MeshBasicNodeMaterial, SkinnedMesh, Vector3, type PerspectiveCamera } from 'three/webgpu';
import type { BuildContext } from '../core/contracts';
import type { Ground } from '../core/terrainQuery';
import { clamp, damp, lerp, smooth } from '../engine/noise';
import { B, Human, P, humanMaterial, person, strideFor, type Pose, type PoseName, type PropName } from '../kit/human/Human';

const SEED = 4, TAU = Math.PI * 2;

/** What to show this frame. The player module fills it in; one object for the whole session. */
export interface Bearing {
  pose: PoseName; fade: number;
  /** Course of the pose, and whether it is done from a crouch (0 or 1). */
  k: number; low: number;
  speed: number; back: boolean; grade: number;
  /** Feet on the ground: they feel for stones and hollows. */
  planted: boolean;
  /** On a horse: its stride moves the rider instead of his own. */
  riding: boolean; stride: number;
  /** 0..1 how much the head follows the eyes, and where they look relative to the body: to the right, and up. */
  attend: number; turn: number; tilt: number;
  /** Bow: angle of the shot above level, and 0..1 how badly the arm shakes. */
  aim: number; tremble: number;
  /** 0 whole, 1 limping. */
  hurt: number;
}

export class ScoutBody {
  readonly now: Bearing = { pose: 'crouch', fade: 0.3, k: 0, low: 0, speed: 0, back: false, grade: 0, planted: true, riding: false, stride: 0, attend: 0, turn: 0, tilt: 0, aim: 0, tremble: 0, hurt: 0 };
  /** Gait cycles walked: the left foot lands at every whole one, the right at every half. */
  phase = 0;
  private attend = 0; private turn = 0; private tilt = 0; private limp = 0; private t = 0;
  private feet = [0, 0]; private fresh = true;
  private own: boolean | null = null;
  private held: PropName | null = null; private nocked = false;
  private v = new Vector3();

  private constructor(private human: Human, private ghost: SkinnedMesh, private ground: Ground, private camera: PerspectiveCamera) {}

  static async create(ctx: BuildContext): Promise<ScoutBody> {
    const who = person(SEED, 'scout');
    const human = await Human.create(ctx.pool, humanMaterial(ctx.textures.noise, ctx.textures.pbr('wool').map), { spec: who.spec, scale: who.scale, lods: ['near', 'self'], props: ['knife', 'club', 'bow', 'arrow', 'rope'] });
    const near = human.meshes.get('near')!, self = human.meshes.get('self')!;
    // Seen through his own eyes the body has no head, but its shadow in the moonlight must: an unseen whole one casts it.
    const ghost = new SkinnedMesh(near.geometry, new MeshBasicNodeMaterial({ colorWrite: false, depthWrite: false }));
    human.attach('ghost', ghost);
    ghost.receiveShadow = false; self.castShadow = false;
    human.root.name = 'scout'; human.root.rotation.order = 'YXZ';
    ctx.root.add(human.root);
    const body = new ScoutBody(human, ghost, ctx.ground, ctx.camera);
    body.setView(1);
    return body;
  }

  /** Forget the last night: feet, head and hands start anew. */
  reset(): void {
    this.fresh = true; this.phase = 0; this.attend = this.turn = this.tilt = this.limp = 0;
    this.hold(null, false);
    const n = this.now;
    n.pose = 'crouch'; n.k = n.low = n.speed = n.aim = n.tremble = n.hurt = 0; n.riding = n.back = false; n.planted = true;
    this.human.play('crouch', 0);
  }
  /** After a jump to another place the feet take the ground there at once. */
  settle(): void { this.fresh = true; }

  /** Root of the body: the ground between his feet, or the horse's back under him. */
  at(x: number, y: number, z: number, yaw: number, pitch: number, roll: number): void {
    const { root } = this.human;
    root.position.set(x, y, z); root.rotation.set(pitch, -yaw, roll, 'YXZ');
    root.updateMatrixWorld();
  }

  /** Put something in the hands, or nothing. `arrow` lies on the string. */
  hold(what: PropName | null, arrow: boolean): void {
    if (what !== this.held) {
      if (this.held) this.human.wield(this.held, false);
      if (what) this.human.wield(what, true);
      this.held = what;
    }
    if (arrow !== this.nocked) { this.human.wield('arrow', arrow); this.nocked = arrow; }
  }

  update(dt: number, t: number): void {
    const { human: h, now: n } = this, m = h.moment, own = n.speed / h.scale;
    this.t = t;
    if (!n.riding) {
      this.phase += ((n.back ? -1 : 1) * own * dt) / strideFor(own, n.back ? -n.grade : n.grade);
      if (Math.abs(this.phase) > 4096) this.phase %= 2;
    }
    // Feet feel what the average slope does not explain: stones, ruts, the lip of a bank.
    const { root } = h, yaw = -root.rotation.y, sn = Math.sin(yaw), cs = Math.cos(yaw);
    for (let i = 0; i < 2; i++) {
      let off = 0;
      if (n.planted) {
        const f = h.rig.pos[i ? B.footR : B.footL], x = f.x * h.scale, z = f.z * h.scale;
        off = clamp((this.ground.height(root.position.x + x * cs - z * sn, root.position.z + x * sn + z * cs) - root.position.y) / h.scale - n.grade * f.z, -0.3, 0.32);
      }
      this.feet[i] = this.fresh ? off : damp(this.feet[i], off, 16, dt);
    }
    this.fresh = false;
    m.t = t; m.phase = n.riding ? n.stride : this.phase; m.speed = n.riding ? n.speed : own; m.grade = n.planted ? n.grade : 0;
    m.groundL = this.feet[0]; m.groundR = this.feet[1]; m.k = clamp(n.k); m.low = n.low;
    this.attend = damp(this.attend, n.attend, 5, dt);
    // Nobody's head goes round like an owl's: past the shoulder it comes back to the front.
    const reach = Math.abs(n.turn) > 2.1 ? 0 : clamp(n.turn, -1.15, 1.15);
    this.turn = damp(this.turn, reach, 6, dt); this.tilt = damp(this.tilt, clamp(n.tilt, -0.9, 0.8), 8, dt); this.limp = damp(this.limp, n.hurt, 3, dt);
    h.play(n.pose, n.fade);
    h.solve(dt, this.tune);
  }

  /** Small corrections on top of the pose. Kept as one function for the whole session. */
  private tune = (p: Pose): void => {
    const n = this.now, { current } = this.human;
    if (this.attend > 0.01) {
      const a = this.attend;
      p[P.headYaw] -= this.turn * 0.78 * a; p[P.twist] -= this.turn * 0.2 * a;
      p[P.headPitch] = clamp(p[P.headPitch] - this.tilt * 0.6 * a, -1.15, 0.7);
    }
    if (current === 'bowDraw') {
      // Up or down the hill: both hands and the arrow turn about the shoulder.
      const c = Math.cos(n.aim), s = Math.sin(n.aim), y0 = n.low > 0.5 ? 1.02 : 1.42, q = n.tremble;
      for (let i = 0; i < 2; i++) {
        const h = i ? P.handR : P.handL, y = p[h + 1] - y0, z = p[h + 2];
        p[h + 1] = y0 + y * c + z * s + Math.sin(this.t * (37 + i * 6) + i) * 0.007 * q; p[h + 2] = z * c - y * s;
        p[h] += Math.sin(this.t * (31 + i * 9)) * 0.005 * q;
      }
      const y = p[P.tool + 1], z = p[P.tool + 2];
      p[P.tool + 1] = y * c + z * s; p[P.tool + 2] = z * c - y * s;
    }
    if (this.limp > 0.02 && n.planted) {
      // The bad leg gives under him at every other step, and one hand stays pressed to the side.
      const go = smooth(0.2, 1.2, n.speed) * this.limp, s = Math.max(0, Math.sin(this.phase * TAU + 0.4)) * go;
      p[P.hipY] -= 0.04 * s; p[P.lean] += 0.12 * s; p[P.hipRoll] += 0.05 * s; p[P.bend] += 0.07 * this.limp;
      if (current === 'gait' || current === 'crouch') {
        const a = 0.85 * this.limp;
        p[P.handL] = lerp(p[P.handL], 0.03, a); p[P.handL + 1] = lerp(p[P.handL + 1], 1.12, a); p[P.handL + 2] = lerp(p[P.handL + 2], 0.17, a);
        p[P.chestL] = lerp(p[P.chestL], 1, a); p[P.elbowL] = lerp(p[P.elbowL], 0.9, a);
      }
    }
  };

  /** Where his eyes are, following the living head. */
  eye(out: Vector3): Vector3 {
    const { rig, root } = this.human;
    return out.set(0, 0.078, 0.09).applyQuaternion(rig.rot[B.neck]).add(rig.pos[B.head]).applyMatrix4(root.matrixWorld);
  }

  /** `k` 0 his own eyes .. 1 over the shoulder. The head is only taken away once the camera is all but inside it. */
  setView(k: number): void {
    const own = k < 0.5 && this.camera.position.distanceToSquared(this.eye(this.v)) < 0.3;
    if (own === this.own) return;
    this.own = own;
    this.human.show(own ? 'self' : 'near');
    this.ghost.visible = own;
  }
}
