import { Bone, BufferAttribute, BufferGeometry, Group, Matrix4, SkinnedMesh, Skeleton, Sphere, Vector3, type MeshStandardNodeMaterial } from 'three/webgpu';
import { Geo, xf, type Vec } from '../geoKit';
import type { GenPool } from '../../engine/genPool';
import { ARM, B, BONES, Rig, blendPose, newPose, type Pose } from './rig';
import { POSES, type Moment, type PoseName } from './poses';
import { bodyWidths, type HumanMesh, type HumanSpec, type Lod } from './sculpt';
import { TOOLS, hat, kitParts, stringTips, type PropName, type ToolName } from './tools';

export { humanMaterial } from './material';
export { person, type PersonKind } from './people';
export { B, P, type Pose } from './rig';
export { strideFor, type Moment, type PoseName } from './poses';
export type { PropName } from './tools';

function geometryFrom(h: HumanMesh, extra: Geo, bones: number[]): BufferGeometry {
  const n0 = h.position.length / 3, n1 = extra.count, n = n0 + n1;
  const cat = (a: Float32Array, b: ArrayLike<number>): Float32Array => { const o = new Float32Array(a.length + b.length); o.set(a); o.set(b, a.length); return o; };
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(cat(h.position, extra.pos), 3));
  g.setAttribute('normal', new BufferAttribute(cat(h.normal, extra.nor), 3));
  g.setAttribute('color', new BufferAttribute(cat(h.color, extra.col), 3));
  // Tools keep bind coordinates away from the face so no eyes appear on a knife.
  const bind = new Float32Array(n * 4);
  bind.set(h.bind);
  for (let i = 0; i < n1; i++) bind.set([extra.pos[i * 3], 0.75 + extra.pos[i * 3 + 1] * 0.12, extra.pos[i * 3 + 2], 1], (n0 + i) * 4);
  g.setAttribute('bind', new BufferAttribute(bind, 4));
  const region = new Uint8Array(n * 4);
  region.set(h.region);
  for (let i = 0; i < n1; i++) {
    const kind = extra.ext[i * 4];
    if (kind > 0.5) region[(n0 + i) * 4 + 2] = region[(n0 + i) * 4 + 3] = 255;
  }
  g.setAttribute('region', new BufferAttribute(region, 4, true));
  const person = new Float32Array(n * 4);
  person.set(h.person);
  if (n0) for (let i = n0; i < n; i++) person.set(h.person.subarray(0, 4), i * 4);
  g.setAttribute('person', new BufferAttribute(person, 4));
  const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
  si.set(h.skinIndex); sw.set(h.skinWeight);
  for (let i = 0; i < n1; i++) { si[(n0 + i) * 4] = bones[i]; sw[(n0 + i) * 4] = 1; }
  g.setAttribute('skinIndex', new BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new BufferAttribute(sw, 4));
  const idx = new Uint32Array(h.index.length + extra.idx.length);
  idx.set(h.index);
  extra.idx.forEach((v, i) => (idx[h.index.length + i] = v + n0));
  g.setIndex(new BufferAttribute(idx, 1));
  return g;
}

/** Hat and back kit, part of the body's own mesh. */
function trimmings(lod: Lod, o: HumanOptions): { geo: Geo; bones: number[] } {
  const geo = new Geo(), bones: number[] = [], { spec } = o;
  const mark = (b: number): void => { while (bones.length < geo.count) bones.push(b); };
  if (spec.hat !== undefined && lod !== 'self') { geo.add(hat(spec.hat, spec.hat === 0xb79a66)); mark(B.head); }
  if (o.kit) for (const part of kitParts()) {
    const n = geo.count;
    geo.add(part.geo);
    for (let i = n; i < geo.count; i++) { const y = geo.pos[i * 3 + 1]; bones.push(part.on === 'chest' || (part.on === 'body' && y > 1.2) ? B.chest : part.on === 'body' && y > 1.09 ? B.spine : B.hips); }
  }
  return { geo, bones };
}
const EMPTY: HumanMesh = {
  position: new Float32Array(0), normal: new Float32Array(0), color: new Float32Array(0), bind: new Float32Array(0), region: new Uint8Array(0),
  person: new Float32Array(0), skinIndex: new Uint16Array(0), skinWeight: new Float32Array(0), index: new Uint32Array(0),
};

/** `scale` is height / 1.75. `props` can be put into the hands later with `wield`. Raiders get their back kit by themselves. */
export interface HumanOptions { spec: HumanSpec; scale: number; props?: PropName[]; kit?: boolean; lods?: Lod[] }

const M = new Matrix4();
const ONE = new Vector3(1, 1, 1);

/** A body with levels of detail, a rig and cross-fading poses. */
export class Human {
  readonly root = new Group();
  readonly rig: Rig;
  readonly pose: Pose = newPose();
  readonly moment: Moment = { t: 0, phase: 0, speed: 0, seat: 0, groundL: 0, groundR: 0, age: 0, grade: 0, k: 0, low: 0 };
  readonly meshes = new Map<Lod, SkinnedMesh>();
  readonly scale: number;
  private bones: Bone[];
  private from: Pose = newPose();
  private to: Pose = newPose();
  private fade = 1;
  private fadeTime = 0.45;
  current: PoseName = 'stand';

  private skeleton: Skeleton;
  private pending = new Set<Lod>();
  private props = new Map<ToolName, SkinnedMesh>();
  private held = new Set<PropName>();
  private seen = false;

  private constructor(readonly opts: HumanOptions, private pool: GenPool, private material: MeshStandardNodeMaterial) {
    const [sw, hw] = bodyWidths(opts.spec);
    this.rig = new Rig(sw, hw);
    this.scale = opts.scale;
    this.moment.age = opts.spec.age;
    this.root.scale.setScalar(opts.scale);
    this.bones = BONES.map((n) => { const b = new Bone(); b.name = n; b.matrixAutoUpdate = false; b.matrixWorldAutoUpdate = false; return b; });
    this.skeleton = new Skeleton(this.bones, this.rig.bind.map((p) => new Matrix4().makeTranslation(-p.x, -p.y, -p.z)));
  }

  static async create(pool: GenPool, material: MeshStandardNodeMaterial, opts: HumanOptions): Promise<Human> {
    if (opts.kit === undefined) opts.kit = opts.spec.lower.kind === 'breech';
    const h = new Human(opts, pool, material);
    for (const p of opts.props ?? []) h.make(p);
    await Promise.all((opts.lods ?? ['mid', 'far']).map((lod) => h.addLod(lod)));
    h.play('stand', 0);
    h.solve(0);
    return h;
  }

  /** Sculpt another level of detail. Close-up meshes are only made for people the player nears. */
  async addLod(lod: Lod): Promise<void> {
    if (this.meshes.has(lod) || this.pending.has(lod)) return;
    this.pending.add(lod);
    const data = await this.pool.run<HumanMesh>({ type: 'human', spec: this.opts.spec, lod });
    const { geo, bones } = trimmings(lod, this.opts);
    this.attach(lod, new SkinnedMesh(geometryFrom(data, geo, bones), this.material));
    this.pending.delete(lod);
  }

  /** Builds a thing to hold, hidden until `wield`. */
  private make(name: PropName): void {
    const add = (tool: ToolName, geo: Geo, bones: number[]): void => {
      const m = new SkinnedMesh(geometryFrom(EMPTY, geo, bones), this.material);
      m.bindMode = 'detached'; m.bind(this.skeleton, new Matrix4());
      m.boundingSphere = new Sphere(new Vector3(0, 0.9, 0), 2); m.castShadow = true; m.visible = false; m.name = `prop-${tool}`;
      this.root.add(m); this.props.set(tool, m);
    };
    const all = (g: Geo, b: number): number[] => Array<number>(g.count).fill(b);
    const w = this.rig.bind[B.handL], [sn, cs] = [Math.sin(ARM.tilt), Math.cos(ARM.tilt)];
    // Into the left fist: up the forearm is +y there.
    const left = xf([w.x + sn * 0.078 - cs * 0.03, w.y - cs * 0.078 - sn * 0.03, w.z], 0, 0, ARM.tilt), right = xf(this.rig.bind[B.tool].toArray() as Vec);
    if (name === 'bow') {
      const rest = new Geo().add(TOOLS.bow(), left), slung = TOOLS.bowSlung(), drawn = new Geo().add(TOOLS.bowDrawn(), left), bones = all(drawn, B.handL);
      // The drawn string: its ends stay on the limbs, its middle goes with the fingers of the other hand.
      const at = this.rig.bind[B.tool], v = new Vector3();
      for (const tip of stringTips()) {
        v.set(...tip).applyMatrix4(left);
        const n = drawn.count;
        drawn.tint(0xc9b58c);
        for (let i = 0; i < 4; i++) { const a = (i / 4) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a); drawn.vert([v.x + c * 0.0019, v.y + s * 0.0019, v.z], [c, s, 0]); bones.push(B.handL); drawn.vert([at.x + c * 0.0019, at.y + s * 0.0019, at.z], [c, s, 0]); bones.push(B.tool); }
        for (let i = 0; i < 4; i++) { const a = n + i * 2, b = n + ((i + 1) % 4) * 2; drawn.quad(a, a + 1, b + 1, b); drawn.quad(b, b + 1, a + 1, a); }
      }
      add('bow', rest, all(rest, B.handL)); add('bowDrawn', drawn, bones); add('bowSlung', slung, all(slung, B.chest));
      return;
    }
    const g = new Geo().add(TOOLS[name](), right);
    add(name, g, all(g, B.tool));
  }

  /** Put something into the hands, or away. A bow that is not in hand rides on the back. */
  wield(name: PropName, on: boolean): void { if (on) this.held.add(name); else this.held.delete(name); this.dressHands(); }
  private dressHands(): void {
    const drawn = this.current === 'bowDraw' && this.moment.k > 0.06, bow = this.held.has('bow');
    for (const [k, m] of this.props) m.visible = this.seen && (k === 'bow' ? bow && !drawn : k === 'bowDrawn' ? bow && drawn : k === 'bowSlung' ? !bow : this.held.has(k as PropName));
  }

  /** Adds a mesh that shares this body's skeleton. */
  attach(name: Lod | 'ghost', mesh: SkinnedMesh): void {
    mesh.bindMode = 'detached';
    mesh.bind(this.skeleton, new Matrix4());
    mesh.boundingSphere = new Sphere(new Vector3(0, 0.9, 0), 1.6);
    mesh.castShadow = name !== 'far';
    mesh.receiveShadow = true;
    mesh.visible = false;
    mesh.name = `human-${name}`;
    this.root.add(mesh);
    if (name !== 'ghost') this.meshes.set(name, mesh);
  }

  play(name: PoseName, fade = 0.45): void {
    if (name === this.current && this.fade > 0) return;
    this.from.set(this.pose);
    this.current = name;
    this.fadeTime = fade;
    this.fade = fade > 0 ? 0 : 1;
  }

  /** Advance the pose and skin matrices. `tweak` can adjust the blended pose first. */
  solve(dt: number, tweak?: (p: Pose) => void): void {
    POSES[this.current](this.to, this.moment);
    if (this.fade < 1) {
      this.fade = Math.min(1, this.fade + dt / this.fadeTime);
      const e = this.fade * this.fade * (3 - 2 * this.fade);
      blendPose(this.pose, this.from, this.to, e);
      if (this.fade < 1) blendPose(this.from, this.from, this.to, Math.min(1, dt * 1.5));
    } else this.pose.set(this.to);
    tweak?.(this.pose);
    this.rig.solve(this.pose);
    for (let i = 0; i < this.bones.length; i++) this.bones[i].matrixWorld.copy(M.compose(this.rig.pos[i], this.rig.rot[i], ONE));
    this.dressHands();
  }

  /** Wear another body's solved pose. */
  copyFrom(h: Human): void {
    for (let i = 0; i < this.bones.length; i++) this.bones[i].matrixWorld.copy(h.bones[i].matrixWorld);
  }

  show(lod: Lod | null): void {
    const want = lod === 'near' && !this.meshes.has('near') ? 'mid' : lod;
    for (const [k, m] of this.meshes) m.visible = k === want;
    this.seen = want !== null;
    this.dressHands();
  }

  /** World position of a bone. */
  bonePoint(b: number, out: Vector3): Vector3 {
    return out.copy(this.rig.pos[b]).applyMatrix4(this.root.matrixWorld);
  }
}
