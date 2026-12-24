import { Matrix4, Quaternion, Vector3 } from 'three/webgpu';

import { ARM, B, BONES, LEG, joints } from './bones';

export { ARM, B, BONES, HIP_Y, LEG, joints, type V3 } from './bones';

/**
 * A pose is a flat vector so any two can be blended component by component.
 * Hands are given both in the body frame and as a weight toward the chest frame,
 * which lets gestures follow a leaning torso while tools stay on their work.
 */
export const P = {
  hipX: 0, hipY: 1, hipZ: 2, hipPitch: 3, hipYaw: 4, hipRoll: 5,
  bend: 6, twist: 7, lean: 8,
  headPitch: 9, headYaw: 10, headRoll: 11,
  handL: 12, elbowL: 15, chestL: 18, palmL: 19, wristL: 20,
  handR: 21, elbowR: 24, chestR: 27, palmR: 28, wristR: 29,
  footL: 30, kneeL: 33, toeL: 36, turnL: 37,
  footR: 38, kneeR: 41, toeR: 44, turnR: 45,
  shrug: 46, tool: 47, toolFree: 50,
  /** Extra swing of the tunic hem, as a slope: x sideways, z fore and aft. */
  hemX: 51, hemZ: 52, size: 53,
} as const;
export type Pose = Float32Array;
export const newPose = (): Pose => new Float32Array(P.size);

export function blendPose(out: Pose, a: Pose, b: Pose, t: number): Pose {
  for (let i = 0; i < P.size; i++) out[i] = a[i] + (b[i] - a[i]) * t;
  return out;
}

const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1);
const qa = new Quaternion(), qb = new Quaternion();
const m0 = new Matrix4(), m1 = new Matrix4();
const v = Array.from({ length: 16 }, () => new Vector3());
const DOWN = new Vector3(0, -1, 0);
/** Smooth maximum, so a hem never snaps as one thigh passes the other. */
const smax = (a: number, b: number, k: number): number => 0.5 * (a + b + Math.sqrt((a - b) * (a - b) + k * k));

/** Rotation that carries the frame (d0, n0) onto (d1, n1). */
function frameRot(out: Quaternion, d0: Vector3, n0: Vector3, d1: Vector3, n1: Vector3): Quaternion {
  const c0 = v[10].crossVectors(d0, n0).normalize();
  const c1 = v[11].crossVectors(d1, n1).normalize();
  m0.makeBasis(d0, n0, c0);
  m1.makeBasis(d1, n1, c1);
  return out.setFromRotationMatrix(m1.multiply(m0.transpose()));
}

/** Solved skeleton: one position and rotation per bone, in the character's own space. */
export class Rig {
  readonly bind: Vector3[];
  readonly pos = BONES.map(() => new Vector3());
  readonly rot = BONES.map(() => new Quaternion());
  private d0: Vector3[] = [];
  private n0: Vector3[] = [];

  constructor(sw: number, hw: number) {
    this.bind = joints(sw, hw).map((p) => new Vector3(...p));
    for (const [a, b, pole] of [[5, 6, -1], [8, 9, -1], [11, 12, 1], [14, 15, 1]] as const) {
      const d = new Vector3().subVectors(this.bind[b], this.bind[a]).normalize();
      this.d0[a] = d;
      this.n0[a] = new Vector3(0, 0, pole).cross(d).normalize();
    }
  }

  private child(bone: number, parent: number): Vector3 {
    return this.pos[bone].subVectors(this.bind[bone], this.bind[parent]).applyQuaternion(this.rot[parent]).add(this.pos[parent]);
  }

  /** Two-bone IK. `a` is the root bone; a+1 the middle, a+2 the end. */
  private limb(a: number, target: Vector3, pole: Vector3, L1: number, L2: number): void {
    const root = this.pos[a];
    const to = v[0].subVectors(target, root);
    let D = to.length();
    const max = (L1 + L2) * 0.999;
    if (D < 0.06) D = 0.06;
    to.normalize();
    if (D > max) D = max;
    const n = v[1].crossVectors(pole, to);
    if (n.lengthSq() < 1e-6) n.set(1, 0, 0);
    n.normalize();
    const side = v[2].crossVectors(to, n).normalize();
    const cos = Math.max(-1, Math.min(1, (L1 * L1 + D * D - L2 * L2) / (2 * L1 * D)));
    const sin = Math.sqrt(1 - cos * cos);
    const mid = this.pos[a + 1].copy(root).addScaledVector(to, cos * L1).addScaledVector(side, sin * L1);
    const end = this.pos[a + 2].copy(root).addScaledVector(to, D);
    frameRot(this.rot[a], this.d0[a], this.n0[a], v[3].subVectors(mid, root).normalize(), n);
    frameRot(this.rot[a + 1], this.d0[a], this.n0[a], v[4].subVectors(end, mid).normalize(), n);
  }

  solve(p: Pose): void {
    const { pos, rot } = this;
    pos[0].set(p[P.hipX], p[P.hipY], p[P.hipZ]);
    rot[0].setFromAxisAngle(Y, p[P.hipYaw]).multiply(qa.setFromAxisAngle(X, p[P.hipPitch])).multiply(qb.setFromAxisAngle(Z, p[P.hipRoll]));
    const third = (b: number, parent: number, k: number): void => {
      this.child(b, parent);
      rot[b].copy(rot[parent]).multiply(qa.setFromAxisAngle(Y, p[P.twist] * k)).multiply(qb.setFromAxisAngle(X, p[P.bend] * k)).multiply(qa.setFromAxisAngle(Z, p[P.lean] * k));
    };
    third(1, 0, 0.5);
    third(2, 1, 0.5);
    const head = (b: number, parent: number, k: number): void => {
      this.child(b, parent);
      rot[b].copy(rot[parent]).multiply(qa.setFromAxisAngle(Y, p[P.headYaw] * k)).multiply(qb.setFromAxisAngle(X, p[P.headPitch] * k)).multiply(qa.setFromAxisAngle(Z, p[P.headRoll] * k));
    };
    head(3, 2, 0.4);
    head(4, 3, 0.6);
    for (const [a, h, e, c, palm, wrist] of [[5, P.handL, P.elbowL, P.chestL, P.palmL, P.wristL], [8, P.handR, P.elbowR, P.chestR, P.palmR, P.wristR]] as const) {
      this.child(a, 2);
      pos[a].y += p[P.shrug] * 0.05;
      const body = v[5].set(p[h], p[h + 1], p[h + 2]);
      // The same target carried along by the chest.
      const chest = v[6].copy(body).sub(this.bind[2]).applyQuaternion(rot[2]).add(pos[2]);
      body.lerp(chest, p[c]);
      const pole = v[7].set(p[e], p[e + 1], p[e + 2]).applyQuaternion(qa.identity().slerp(rot[2], p[c])).normalize();
      this.limb(a, body, pole, ARM.up, ARM.low);
      rot[a + 2].copy(rot[a + 1]).multiply(qa.setFromAxisAngle(this.d0[a], p[palm])).multiply(qb.setFromAxisAngle(this.n0[a], p[wrist]));
    }
    for (const [a, f, k, toe, turn] of [[11, P.footL, P.kneeL, P.toeL, P.turnL], [14, P.footR, P.kneeR, P.toeR, P.turnR]] as const) {
      this.child(a, 0);
      this.limb(a, v[5].set(p[f], p[f + 1], p[f + 2]), v[7].set(p[k], p[k + 1], p[k + 2]).normalize(), LEG.up, LEG.low);
      rot[a + 2].setFromAxisAngle(Y, p[turn]).multiply(qa.setFromAxisAngle(X, p[toe]));
    }
    // A tool rides in the right fist, or points where the work needs it.
    this.child(17, 10);
    if (p[P.toolFree] > 0.5) rot[17].setFromUnitVectors(Z, v[8].set(p[P.tool], p[P.tool + 1], p[P.tool + 2]).normalize());
    else rot[17].copy(rot[10]);
    this.cloth(p);
  }

  /** Hanging panels: pushed by whichever thigh leads (front) or trails (back), otherwise plumb. */
  private cloth(p: Pose): void {
    const { rot } = this;
    const inv = qb.copy(rot[0]).invert();
    const L = v[8].copy(DOWN).applyQuaternion(rot[B.thighL]).applyQuaternion(inv);
    const R = v[9].copy(DOWN).applyQuaternion(rot[B.thighR]).applyQuaternion(inv);
    for (let i = 0; i < 4; i++) {
      const own = i % 2 ? R : L, other = i % 2 ? L : R;
      const front = i < 2 ? 1 : -1;
      // The cloth between the legs is stretched, so each side feels a good part of the other.
      const shared = own.z * 0.42 + other.z * 0.58;
      const z = front * smax(front * own.z, front * shared, 0.12);
      const t = Math.min(1, Math.abs(z - own.z) / (Math.abs(shared - own.z) + 1e-3));
      const d = v[12].set(own.x + (other.x * 0.58 - own.x * 0.58) * t * 0.5, own.y + (other.y - own.y) * 0.5 * t, z);
      d.x += p[P.hemX]; d.z += p[P.hemZ] * (front > 0 ? 0.45 : 1);
      this.child(B.clothFL + i, 0);
      rot[B.clothFL + i].copy(rot[0]).multiply(qa.setFromUnitVectors(DOWN, d.normalize()));
    }
  }
}
