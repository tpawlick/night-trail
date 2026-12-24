/** One night's camp: boughs for a shelter, a pit for the fire, dry wood or damp, a hand drill, and earth to put it all out. */
// PENDING KEEPER REVIEW: the fire drill and quick shelters of boughs are recorded (Bourke 1886, Hough 1926); a pit to hide the fire, and this shape of shelter, are our guess.
import { Group, InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBufferAttribute, Matrix4, Mesh, Quaternion, Sphere, Vector3, type BufferGeometry } from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { BuildContext, Chores, Frame, Hands, Spot, Task } from '../core/contracts';
import { clamp, damp, lerp, rng } from '../engine/noise';
import { Geo, type Vec } from '../kit/geoKit';
import { SAPLING, leafMaterial, snag, tree } from '../world/floraTrees';
import { SmallFire } from '../world/fire';
import { FireDrill, DRILL } from './firedrill';
import type { Hollow } from './route';

export type Wood = 'none' | 'dry' | 'damp';
interface Thing { m: Mesh; base: Matrix4 }

export class ColdCamp {
  readonly drill = new FireDrill(); readonly fire: SmallFire;
  hollow: Hollow | null = null;
  /** 0..2 armfuls laid, the pit dug, what burns, and how the fire stands. */
  boughs = 0; pit = false; wood: Wood = 'none'; lit = false; covered = false;
  /** Seconds the fire has burned. */
  burned = 0;
  /** An armful in the arms, waiting to be laid. */
  carrying = false;
  poles = 0;
  private root = new Group(); private things = new Map<string, Thing>(); private tasks = new Map<string, Task>(); private kneeling = false; private yaw = 0; private spin = 0;
  private hands: { -readonly [K in keyof Hands]: Hands[K] } = { x: 0, z: 0, yaw: 0, pose: 'drill', k: 1, swing: 0.5, label: '', bar: 0 };
  private m4 = new Matrix4(); private q = new Quaternion(); private v = new Vector3(); private s = new Vector3(1, 1, 1); private yq = new Quaternion(); private up = new Vector3(0, 1, 0);

  constructor(private ctx: BuildContext, private chores: Chores, root: Group, private tell: (what: string) => void) {
    this.root.name = 'cold-camp'; this.root.visible = false; root.add(this.root);
    this.fire = new SmallFire(ctx, root);
    this.build();
    chores.work = (dt, left, right, up, hold) => this.work(dt, left, right, up, hold);
    chores.leave = () => { this.kneeling = false; chores.hands = null; };
  }

  // ------------------------------------------------------------------ what stands there

  private build(): void {
    const { textures } = this.ctx, r = rng(77), bark = textures.material('bark'), wood = textures.material('wood'), leaf = leafMaterial(textures);
    const put = (name: string, m: Mesh): void => { m.name = name; m.visible = false; m.castShadow = m.receiveShadow = true; m.matrixAutoUpdate = false; this.root.add(m); this.things.set(name, { m, base: new Matrix4() }); };
    const solid = (name: string, g: Geo, mat = bark): void => put(name, new Mesh(g.build(), mat));
    /** Everything green is one plant to the leaf material, baked in the shape it lies in. */
    const green = (name: string, list: BufferGeometry[]): void => {
      const g = mergeGeometries(list), geo = new InstancedBufferGeometry(), buf = new InstancedInterleavedBuffer(new Float32Array([0, 0, 0, 1, 1, 0, 0.4, 0.5]), 8, 1);
      for (const [k, a] of Object.entries(g.attributes)) geo.setAttribute(k, a);
      geo.setIndex(g.getIndex()); geo.setAttribute('iA', new InterleavedBufferAttribute(buf, 4, 0)); geo.setAttribute('iB', new InterleavedBufferAttribute(buf, 4, 4));
      geo.instanceCount = 1; geo.boundingSphere = new Sphere(new Vector3(), 1e5);
      const m = new Mesh(geo, leaf); m.frustumCulled = false; m.userData.buf = buf; put(name, m);
    };
    const lean = (x: number, z: number, y: number, yaw: number, tilt: number, s: number, seed: number, lod: 0 | 1 = 1, flat = 1): BufferGeometry => tree(seed, SAPLING, lod, 0).applyMatrix4(new Matrix4().makeScale(1, 1, flat)).applyMatrix4(new Matrix4().makeRotationX(tilt)).applyMatrix4(new Matrix4().makeRotationY(yaw)).applyMatrix4(new Matrix4().makeScale(s, s, s)).applyMatrix4(new Matrix4().makeTranslation(x, y, z));
    // Local axes: +z out of the hollow toward the pit, the shelter's back to the slope.
    const f = new Geo().tint([1.15, 1.2, 1.15]), rod = (a: Vec, b: Vec, w: number): void => { const m: Vec = [(a[0] + b[0]) / 2 + (r() - 0.5) * 0.06, (a[1] + b[1]) / 2 + 0.03, (a[2] + b[2]) / 2 + (r() - 0.5) * 0.06]; f.tube([a, m, b], w, 7, 0.6); };
    rod([-1.35, -0.1, 0.5], [-1.22, 1.32, 0.42], 0.045); rod([1.35, -0.1, 0.5], [1.24, 1.3, 0.44], 0.045); rod([-1.6, 1.26, 0.43], [1.62, 1.24, 0.45], 0.04);
    for (let i = 0; i < 6; i++) { const x = -1.3 + i * 0.52; rod([x + (r() - 0.5) * 0.1, 1.36, 0.52], [x + (r() - 0.5) * 0.25, -0.05, -1.25 - r() * 0.2], 0.028); }
    solid('frame', f);
    // Butts up over the beam, tips down behind, so that rain and light run off: the slope is 1.3 m up over 1.75 m.
    const SLOPE = Math.atan2(1.75, 1.3), roof = (x: number, up: number, s: number, seed: number): BufferGeometry => lean(x, 0.62 - 1.95 * up, 1.44 * (1 - up) + 0.06, (r() - 0.5) * 0.24, Math.PI + SLOPE + (r() - 0.5) * 0.06, s, seed, 1, 0.3);
    green('boughs1', [...Array.from({ length: 6 }, (_, i) => roof(-1.4 + i * 0.56, 0.22 + r() * 0.05, 0.44 + r() * 0.05, 500 + i % 3)), ...Array.from({ length: 5 }, (_, i) => roof(-1.12 + i * 0.56, 0, 0.42 + r() * 0.05, 503 + i % 3))]);
    green('boughs2', [...Array.from({ length: 6 }, (_, i) => roof(-1.4 + i * 0.56, -0.05 + r() * 0.05, 0.5 + r() * 0.06, 506 + i % 3)), ...Array.from({ length: 5 }, (_, i) => roof(-1.12 + i * 0.56, 0.42, 0.36 + r() * 0.05, 501 + i % 4)),
      // Two against each end, to keep the wind out.
      ...[-1, 1].flatMap((q) => [lean(q * 1.62, -0.15, 0, q * -1.45, -0.16, 0.36, 501, 1, 0.35), lean(q * 1.6, -0.75, 0, q * -1.6, -0.18, 0.28, 502, 1, 0.35)]),
      ...Array.from({ length: 6 }, (_, i) => lean(-1.0 + (i % 3) * 0.95, -0.7 + Math.floor(i / 3) * 0.5, 0.05, 1.5 + r() * 0.3, 1.52, 0.36, 505 + i % 2))]);
    green('young1', [lean(0, 0, 0, 0, 0.03, 0.9, 511, 0)]); green('young2', [lean(0, 0, 0, 1.4, -0.04, 0.78, 512, 0)]);
    // A young tree that died standing: its twigs never touched the ground.
    green('snag', [snag(520, 0, 0).applyMatrix4(new Matrix4().makeRotationZ(1.2)).applyMatrix4(new Matrix4().makeScale(1.25, 1.25, 1.25)).applyMatrix4(new Matrix4().makeTranslation(0, -0.15, 0))]);
    const sticks = new Geo().tint([0.8, 0.84, 0.8]);
    for (let i = 0; i < 11; i++) { const a = r() * 6.28, l = 0.35 + r() * 0.5, x = (r() - 0.5) * 0.7, z = (r() - 0.5) * 0.7; sticks.tube([[x - Math.cos(a) * l, 0.03, z - Math.sin(a) * l], [x, 0.06 + r() * 0.05, z], [x + Math.cos(a) * l, 0.03, z + Math.sin(a) * l]], 0.022 + r() * 0.02, 6, 0.6); }
    solid('damp', sticks);
    const rim = new Geo().tint([0.92, 0.8, 0.66]).lathe([[0.62, -0.05], [0.5, 0.035], [0.4, 0.07], [0.31, 0.06], [0.25, 0.012]], 26, 3, 1, (a, y) => 1 + 0.07 * Math.sin(a * 5 + y * 20) + 0.05 * Math.sin(a * 9));
    rim.tint([0.03, 0.024, 0.02]).lathe([[0.26, 0.014], [0.001, 0.01]], 16, 1, 1);
    solid('pit', rim, textures.material('adobe'));
    const dug = new Geo().tint([0.86, 0.74, 0.6]).lathe([[0.6, -0.05], [0.44, 0.05], [0.22, 0.1], [0.001, 0.115]], 20, 3, 1, (a) => 1 + 0.09 * Math.sin(a * 4 + 1));
    solid('mound', dug, textures.material('adobe'));
    const kindling = new Geo().tint([0.75, 0.62, 0.48]);
    for (let i = 0; i < 9; i++) { const a = (i / 9) * 6.28 + r() * 0.4; kindling.tube([[Math.cos(a) * 0.24, 0.02, Math.sin(a) * 0.24], [Math.cos(a) * 0.1, 0.09, Math.sin(a) * 0.1], [Math.cos(a + 2.8) * 0.05, 0.16, Math.sin(a + 2.8) * 0.05]], 0.011 + r() * 0.006, 5, 0.4); }
    solid('kindling', kindling);
    // Hearth of yucca stalk, held flat; the drill stands in its notch.
    solid('hearth', new Geo().tint([1.1, 0.95, 0.68]).tube([[-0.24, 0.022, 0], [0, 0.026, 0], [0.24, 0.022, 0]], 0.022, 7, 0.4), wood);
    solid('stick', new Geo().tint([1.25, 1.02, 0.7]).tube([[0, 0.03, 0], [0.002, 0.3, 0.001], [0, 0.62, 0]], (t) => lerp(0.0085, 0.006, t), 8, 0.2), wood);
  }

  /** From the hollow's own axes to the world: `a` metres out of it, `b` to the right of whoever looks out. */
  spot(a: number, b: number): Spot { const h = this.hollow!, s = Math.sin(h.open), c = Math.cos(h.open); return { x: h.x - s * a - c * b, z: h.z + c * a - s * b }; }
  private set(name: string, at: Spot, yaw = this.yaw, lift = 0): void {
    const t = this.things.get(name)!, y = this.ctx.ground.height(at.x, at.z) + lift, buf = t.m.userData.buf as InstancedInterleavedBuffer | undefined;
    if (buf) { const a = buf.array as Float32Array; a[0] = at.x; a[1] = y; a[2] = at.z; a[4] = Math.cos(-yaw); a[5] = Math.sin(-yaw); buf.needsUpdate = true; return; }
    t.base.compose(this.v.set(at.x, y, at.z), this.yq.setFromAxisAngle(this.up, -yaw), this.s.set(1, 1, 1)); t.m.matrix.copy(t.base); t.m.matrixWorldNeedsUpdate = true;
  }
  private show(name: string, on: boolean): void { this.things.get(name)!.m.visible = on; }

  // ------------------------------------------------------------------ the evening

  /** Here. Lays out what is to be found in this hollow. */
  pitch(h: Hollow): void {
    this.reset(); this.hollow = h; this.yaw = h.open; this.root.visible = true;
    const back = this.spot(-2.2, 0), hearth = this.spot(0.7, 0), one = this.spot(-0.8, 5), two = this.spot(-1.6, -4.8), dry = this.spot(3, 3.6), damp = this.spot(3.2, -3), { ground } = this.ctx;
    this.set('frame', back); this.set('boughs1', back); this.set('boughs2', back); this.set('young1', one); this.set('young2', two); this.set('snag', dry); this.set('damp', damp);
    this.set('pit', hearth); this.set('mound', hearth); this.set('kindling', hearth); this.set('hearth', this.spot(0.7, 0.62)); this.set('stick', this.spot(0.7, 0.62));
    for (const n of ['young1', 'young2', 'snag', 'damp']) this.show(n, true);
    this.fire.place(hearth.x, ground.height(hearth.x, hearth.z) + 0.03, hearth.z);
    const add = (id: string, label: string, at: Spot, seconds: number, reach: number, pose: Task['pose'], done: () => void): void => { this.tasks.set(id, { id, label, x: at.x, z: at.z, seconds, reach, pose, k: 0, done }); };
    add('cut1', 'Cut pine boughs', one, 2, 1.9, 'cut', () => { this.carrying = true; this.show('young1', false); this.gone('cut1'); this.tell('cut'); });
    add('cut2', 'Cut pine boughs', two, 2, 1.9, 'cut', () => { this.carrying = true; this.show('young2', false); this.gone('cut2'); this.tell('cut'); });
    add('lay', 'Lay the boughs on the frame', this.spot(-0.9, 0), 1.7, 2.1, 'rails', () => { this.carrying = false; this.boughs++; this.show(`boughs${this.boughs}`, true); this.tasks.get('lay')!.k = 0; this.offer(); this.tell(this.boughs > 1 ? 'roofed' : 'laid'); });
    add('pit', 'Dig a pit for the fire', hearth, 2.6, 1.6, 'cut', () => { this.pit = true; this.show('pit', true); this.gone('pit'); this.tell('pit'); });
    add('dry', 'Break dead twigs off the snag', dry, 1.5, 1.8, 'rails', () => { this.wood = 'dry'; this.stack(); });
    add('damp', 'Gather sticks off the ground', damp, 1, 1.8, 'cut', () => { this.wood = 'damp'; this.stack(); });
    add('drill', 'Kneel to the fire drill', this.spot(0.7, 0.62), 0.4, 1.7, 'kneel', () => { this.tasks.get('drill')!.k = 0; this.kneel(); });
    add('cover', 'Cover the fire with earth', hearth, 1.1, 1.7, 'cut', () => this.smother());
    this.offer();
  }
  private gone(id: string): void { this.tasks.delete(id); this.offer(); }
  private stack(): void { this.show('kindling', true); this.show('hearth', true); this.show('stick', true); this.gone('dry'); this.gone('damp'); this.tell(this.wood); }
  /** What can be done just now, in no fixed order: only what makes sense waits for what it needs. */
  private offer(): void {
    const { tasks } = this, list = this.chores.tasks;
    list.length = 0;
    const want = (id: string, on: boolean): void => { const t = tasks.get(id); if (on && t) list.push(t); };
    want('cut1', !this.carrying && this.boughs < 2); want('cut2', !this.carrying && this.boughs < 2); want('lay', this.carrying);
    want('dry', this.wood === 'none'); want('damp', this.wood === 'none'); want('pit', !this.pit && !this.lit && !this.covered);
    want('drill', this.wood !== 'none' && !this.lit && !this.covered && !this.kneeling); want('cover', this.lit);
    for (const e of this.extra) list.push(e);
  }
  /** Things to do that belong to the story rather than to the camp. */
  extra: Task[] = [];
  refresh(): void { this.offer(); }

  private kneel(): void {
    const q = this.spot(0.7, 1.06);
    this.kneeling = true; this.hands.x = q.x; this.hands.z = q.z; const s = this.spot(0.7, 0.62); this.hands.yaw = Math.atan2(-(s.x - q.x), s.z - q.z);
    this.chores.hands = this.hands; this.offer(); this.tell('kneel');
  }
  private work(dt: number, left: boolean, right: boolean, up: boolean, hold: boolean): void {
    const { drill: d, hands: h } = this, before = d.phase, turned = d.turning;
    d.update(dt, left, right, up, hold);
    if (d.turning > turned) this.ctx.bus.emit('work', { what: 'drill', k: d.heat, x: h.x, z: h.z });
    this.spin = d.swing; h.pose = d.phase === 'drill' ? 'drill' : 'blow'; h.k = d.phase === 'drill' ? d.hands : hold ? 1 : 0; h.swing = d.swing;
    h.label = d.phase === 'drill' ? (d.hands < 0.06 ? 'Hands back up the stick' : 'By turns: roll the drill between your palms') : 'Breathe on the ember, let go before it flares';
    h.bar = d.phase === 'drill' ? d.heat : d.caught;
    if (before === 'drill' && d.phase === 'ember') this.tell('ember');
    if (before === 'ember' && d.phase === 'drill') this.tell(d.fault);
    if (d.phase === 'lit') { this.chores.leave(); this.lit = true; this.fire.want = this.wood === 'dry' ? 0.72 : 0.6; this.show('stick', false); this.offer(); this.tell('lit'); }
    else if (!this.chores.hands) this.offer();
  }
  smother(): void { this.lit = false; this.covered = true; this.fire.want = 0; this.fire.smoke = 0.06; this.show('mound', true); this.show('kindling', false); this.offer(); this.tell('covered'); }

  // ------------------------------------------------------------------ what it gives away

  /** Smoke in the moonlight and light on the trees, 0..1 each. */
  get reek(): number { return this.lit ? (this.wood === 'damp' ? 0.85 : 0.12) * (this.hollow!.windy ? 0.75 : 1) : 0; }
  get gleam(): number { return this.fire.fire.level * (this.pit ? 0.14 : 0.9) * (this.boughs > 1 ? 0.75 : 1); }

  update(f: Frame): void {
    if (!this.hollow) return;
    const { drill: d, fire } = this, on = this.chores.hands !== null, ember = on && d.phase === 'ember';
    if (!this.kneeling && !this.chores.tasks.length && !this.lit && !this.covered) this.offer();
    if (this.lit) this.burned += f.dt;
    fire.want = this.lit ? fire.want : ember ? 0.05 + d.glow * 0.16 : 0;
    fire.smoke = damp(fire.smoke, this.lit ? (this.wood === 'damp' ? 2.6 : 0.16) : on ? 0.1 + 0.5 * clamp(d.heat * 1.6 - 0.7) : 0, 1.2, f.dt);
    fire.update(f, this.lit || ember);
    if (this.poles < 1 && f.playing && (this.poles += f.dt / 5) >= 1) this.show('frame', true);
    if (this.things.get('stick')!.m.visible) {
      // It leans a little with every stroke and turns between the palms.
      const t = this.things.get('stick')!, w = on ? (this.spin - 0.5) * 0.1 : 0.0;
      this.q.setFromAxisAngle(this.v.set(1, 0, 0), w); this.m4.makeRotationFromQuaternion(this.q); t.m.matrix.multiplyMatrices(t.base, this.m4.multiply(new Matrix4().makeRotationY(this.spin * 9))); t.m.matrixWorldNeedsUpdate = true;
    }
  }
  /** For the display while the hands are busy: which part of the bar is the right one. */
  get meter(): { value: number; lo: number; hi: number; hands: number } | null {
    if (!this.chores.hands) return null;
    const { drill: d } = this;
    return d.phase === 'drill' ? { value: d.heat, lo: 0, hi: 0, hands: d.hands } : { value: d.glow, lo: DRILL.low, hi: DRILL.high, hands: -1 };
  }
  /** Out of it: nothing more to do here. */
  leave(): void { this.chores.leave(); this.chores.tasks.length = 0; this.tasks.clear(); this.extra = []; this.lit = false; this.fire.want = 0; this.kneeling = false; }
  reset(): void {
    this.leave(); this.hollow = null; this.root.visible = false; for (const { m } of this.things.values()) m.visible = false;
    this.boughs = this.burned = this.poles = 0; this.pit = this.covered = this.carrying = false; this.wood = 'none'; this.drill.reset(); this.fire.reset();
  }
}
