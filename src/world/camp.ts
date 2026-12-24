/**
 * The outpost: one family's worth of adobe, brush, poles and rawhide on the northern edge of Sonora in the
 * 1850s. Nothing sawn, nothing forged that could be tied instead. Places and sizes come from campPlan.ts.
 */
import { Mesh, type Object3D } from 'three/webgpu';
import type { BuildContext, Frame, GateHandle, Solid } from '../core/contracts';
import { Noise, clamp, lerp, rng, smooth } from '../engine/noise';
import { xf, type Geo, type Vec } from '../kit/geoKit';
import { Soup } from '../kit/soup';
import { Batch, Model, RAWHIDE, boulder, cord, lashing, pole, skin } from './build';
import { FENCES, FENCE_H, HOUSE, PROPS, RAMADA, WALL, rim } from './campPlan';
import { waterMaterial } from './canyonLand';
import { TILE } from './texels';

const PEELED: Vec = [1, 0.93, 0.82], GREY: Vec = [0.82, 0.8, 0.76], SOOT: Vec = [0.13, 0.115, 0.105], CLAY: Vec = [1.02, 0.96, 0.9];

/** A flat face with the winding that suits its normal. */
function face4(g: Geo, p: readonly Vec[], n: Vec, tile: number, tint: Vec, inner: Vec = tint): void {
  const [a, b, c, d] = p, u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
  const right = (u[1] * v[2] - u[2] * v[1]) * n[0] + (u[2] * v[0] - u[0] * v[2]) * n[1] + (u[0] * v[1] - u[1] * v[0]) * n[2] > 0;
  const w = Math.hypot(u[0], u[1], u[2]) / tile, h = Math.hypot(v[0], v[1], v[2]) / tile;
  g.tint(tint); const i = g.vert(a, n, 0, 0), j = g.vert(b, n, w, 0);
  g.tint(inner); const k = g.vert(c, n, w, h), l = g.vert(d, n, 0, h);
  if (right) g.quad(i, j, k, l); else g.quad(i, l, k, j);
}

export interface Camp { gate: GateHandle; update(f: Frame): void; reset(): void }

export async function createCamp(ctx: BuildContext): Promise<Camp> {
  const { layout: L, ground, root, textures } = ctx, y = (x: number, z: number): number => ground.height(x, z), batch = new Batch(textures), solids: Solid[] = [];
  const disc = (x: number, z: number, r: number, h: number, sight = true): void => { const b = y(x, z); solids.push({ x, z, r, base: b - 1, top: b + h, sight }); };
  const box = (x: number, z: number, yaw: number, hx: number, hz: number, h: number, sight = true): Solid => { const b = y(x, z), s: Solid = { x, z, yaw, hx, hz, base: b - 1, top: b + h, sight }; solids.push(s); return s; };
  /** Set a model down where it stands, facing its yaw. */
  const place = (m: Model, at: { x: number; z: number; yaw: number }): void => batch.add(m, at, xf([at.x, y(at.x, at.z), at.z], -at.yaw));

  const pen = new Model(), C = L.corral;
  corralWall(pen, ctx, box);
  corralFence(pen, ctx, box);
  litter(pen, ctx);
  batch.add(pen, C);
  await ctx.breathe();

  place(house(), L.house);
  box(L.house.x, L.house.z, L.house.yaw, HOUSE.hx + 0.1, HOUSE.hz + 0.1, HOUSE.h);
  place(ramada(), L.ramada);
  for (const u of [-1, 0, 1]) for (const v of [-1, 1]) { const c = Math.cos(L.ramada.yaw), s = Math.sin(L.ramada.yaw), a = u * RAMADA.hx, b = v * RAMADA.hz; disc(L.ramada.x + a * c - b * s, L.ramada.z + a * s + b * c, 0.11, 2.2, false); }
  await ctx.breathe();
  place(cart(), L.cart);
  box(L.cart.x, L.cart.z, L.cart.yaw, 0.95, 1.4, 1.15);
  place(oven(), PROPS.oven); disc(PROPS.oven.x, PROPS.oven.z, 0.95, PROPS.oven.h);
  place(woodpile(), PROPS.wood); box(PROPS.wood.x, PROPS.wood.z, PROPS.wood.yaw, PROPS.wood.hx, PROPS.wood.hz, PROPS.wood.h);
  place(hideFrame(), PROPS.hide); box(PROPS.hide.x, PROPS.hide.z, PROPS.hide.yaw, PROPS.hide.hx, 0.14, PROPS.hide.h);
  const seat = new Model(), q = rng(611);
  pole(seat.g('bark'), [-1.05, 0.19, 0], [1.05, 0.2, 0.02], 0.2, q, { sides: 11, segs: 5, taper: 0.88, bend: 0.012, tint: [0.92, 0.88, 0.84] });
  place(seat, PROPS.log); box(PROPS.log.x, PROPS.log.z, PROPS.log.yaw, PROPS.log.hx, PROPS.log.hz, 0.34); // low enough to step over
  const stump = new Model();
  stump.g('bark').lathe([[0.3, -0.05], [0.27, 0.1], [0.25, 0.4]], 14, 2, 0.5, (a) => 1 + 0.05 * Math.sin(a * 5));
  stump.g('wood').tint(PEELED).lathe([[0.25, 0.4], [0.01, 0.42]], 14, 1, 0.3);
  place(stump, { ...PROPS.block, yaw: 0 }); disc(PROPS.block.x, PROPS.block.z, PROPS.block.r, PROPS.block.h);
  PROPS.jars.forEach((j, i) => { place(jar(j.s, i), { x: j.x, z: j.z, yaw: i * 1.3 }); disc(j.x, j.z, 0.25 * j.s, 0.68 * j.s); });
  place(hearth(), { ...L.fire, yaw: 0.4 }); disc(L.fire.x, L.fire.z, 0.72, 0.42, false);
  place(trough(), C.trough); box(C.trough.x, C.trough.z, C.trough.yaw, 0.38, 1.42, 0.56);
  await ctx.breathe();
  batch.flush(root, 'camp');

  // What the horses drink from.
  const pool = new Soup();
  face4(pool, [[-0.24, 0.41, -1.2], [0.24, 0.41, -1.2], [0.24, 0.41, 1.2], [-0.24, 0.41, 1.2]], [0, 1, 0], 1, [1, 1, 1]);
  const sheet = new Mesh(pool.build(), waterMaterial(textures.noise));
  sheet.position.set(C.trough.x, y(C.trough.x, C.trough.z), C.trough.z); sheet.rotation.y = -C.trough.yaw; sheet.name = 'trough-water'; sheet.receiveShadow = true;
  root.add(sheet);

  const bars = gateRails(ctx, box, disc);
  ground.add(...solids);
  return { gate: bars.gate, reset: () => { bars.gate.open = 0; bars.pose(); }, update(f) { batch.update(f); bars.update(); } };
}

type Box = (x: number, z: number, yaw: number, hx: number, hz: number, h: number, sight?: boolean) => Solid;

// ---------------------------------------------------------------- the pen

/** Metres along the oval between two angles. */
function arcs(ctx: BuildContext, a0: number, a1: number, n: number): number[] {
  // Equal steps along the ground, not in angle: an oval is not a circle.
  const S = 400, run = [0];
  let p = rim(ctx.layout, a0);
  for (let i = 1; i <= S; i++) { const q = rim(ctx.layout, lerp(a0, a1, i / S)); run.push(run[i - 1] + Math.hypot(q.x - p.x, q.z - p.z)); p = q; }
  const out: number[] = [];
  for (let k = 0, i = 0; k <= n; k++) { const want = (run[S] * k) / n; while (i < S - 1 && run[i + 1] < want) i++; out.push(lerp(a0, a1, (i + clamp((want - run[i]) / (run[i + 1] - run[i]))) / S)); }
  return out;
}

/** Mud brick under mud plaster, patched every spring and gnawed by every rain since. */
function corralWall(m: Model, ctx: BuildContext, box: Box): void {
  const { layout: L, ground } = ctx, n = 170, at = arcs(ctx, WALL.from, WALL.to, n), N = new Noise(77), r = rng(78);
  const shape: [number, number][] = [[-0.4, -0.25], [-0.36, 0.06], [-0.3, 0.34], [-0.275, 0.7], [-0.25, 1.1], [-0.215, 1.36], [-0.11, 1.49], [0.05, 1.5], [0.18, 1.41], [0.235, 1.12], [0.27, 0.7], [0.3, 0.34], [0.37, 0.06], [0.4, -0.25]];
  // Where the top has washed out and been left.
  const bites = Array.from({ length: 5 }, () => ({ t: 0.08 + r() * 0.84, w: 0.006 + r() * 0.012, d: 0.12 + r() * 0.2 }));
  const high = (t: number): number => { let h = 1 + 0.05 * N.at(t * 31, 3) + 0.03 * N.at(t * 90, 8); for (const b of bites) h -= b.d * Math.exp(-(((t - b.t) / b.w) ** 2)); return h; };
  skin(m.g('adobe'), n, shape.length - 1, (i, j) => {
    const p = rim(L, at[i]), t = i / n, [o, h] = shape[j], end = i === 0 || i === n ? 0.06 : i === 1 || i === n - 1 ? 0.86 : 1;
    const off = (o + 0.035 * N.at(t * 60 + j * 0.7, h * 2.2) * smooth(-0.1, 0.3, h)) * end, tall = h > 0 ? h * lerp(1, high(t), smooth(0.5, 1.4, h)) : h;
    return [p.x + p.nx * off * -1, ground.height(p.x, p.z) + tall, p.z + p.nz * off * -1];
  }, {
    tile: TILE.adobe, flip: true,
    tint: (i, j) => {
      const t = i / n, h = shape[j][1], patch = smooth(0.12, 0.3, N.at(t * 17 + 5, h * 1.1 + (j > 6 ? 9 : 0))), k = lerp(0.62, 1, smooth(-0.05, 0.5, h)) * (1 + 0.1 * N.at(t * 44, h * 3));
      return [k * lerp(1, 1.16, patch), k * lerp(0.98, 1.12, patch), k * lerp(0.95, 1.06, patch)];
    },
  });
  // Bricks and stones that have come away at the foot.
  for (let i = 0; i < 26; i++) {
    const p = rim(L, lerp(WALL.from, WALL.to, r()), (r() < 0.5 ? -1 : 1) * (0.45 + r() * 0.25));
    boulder(m.near('adobe'), [0.07 + r() * 0.08, 0.05 + r() * 0.05, 0.06 + r() * 0.07], xf([p.x, ground.height(p.x, p.z) + 0.02, p.z], r() * 6), 900 + i, { seg: 8, rings: 6, tint: [0.9, 0.86, 0.8], tile: 2 });
  }
  const parts = 24, cut = arcs(ctx, WALL.from, WALL.to, parts);
  for (let i = 0; i < parts; i++) {
    const a = rim(L, cut[i]), b = rim(L, cut[i + 1]), dx = b.x - a.x, dz = b.z - a.z;
    box((a.x + b.x) / 2, (a.z + b.z) / 2, Math.atan2(-dx, dz), WALL.half + 0.03, Math.hypot(dx, dz) / 2 + 0.1, 1.38);
  }
}

/** Crooked posts, four poles between them, and thorn brush pushed in upright: no horse will lean on it. */
function corralFence(m: Model, ctx: BuildContext, box: Box): void {
  const { layout: L, ground } = ctx, r = rng(83), wood = m.g('wood'), H = [0.3, 0.66, 1.0, 1.32];
  for (const [a0, a1] of FENCES) {
    const n = Math.max(3, Math.round(((a1 - a0) * (L.corral.rx + L.corral.rz)) / 2 / 1.9)), at = arcs(ctx, a0, a1, n);
    const post = at.map((q) => { const p = rim(L, q); return { ...p, y: ground.height(p.x, p.z), h: FENCE_H + 0.08 + r() * 0.24, lx: (r() - 0.5) * 0.14, lz: (r() - 0.5) * 0.14 }; });
    for (const p of post) pole(m.g('bark'), [p.x, p.y - 0.3, p.z], [p.x + p.lx, p.y + p.h, p.z + p.lz], 0.075, r, { taper: 0.8, sides: 7, bend: 0.03, tint: GREY });
    for (let k = 0; k < n; k++) {
      const p = post[k], q = post[k + 1], dx = q.x - p.x, dz = q.z - p.z, l = Math.hypot(dx, dz), tx = dx / l, tz = dz / l;
      H.forEach((h, i) => {
        // Poles lie by turns outside and inside the posts, thick end to thin end.
        const s = (i + k) % 2 ? 0.1 : -0.1, h0 = h + (r() - 0.5) * 0.07, h1 = h + (r() - 0.5) * 0.07, e = 0.16 + r() * 0.12;
        const A: Vec = [p.x + p.nx * s - tx * e, p.y + h0, p.z + p.nz * s - tz * e], B: Vec = [q.x + q.nx * s + tx * e, q.y + h1, q.z + q.nz * s + tz * e];
        pole(wood, ...(r() < 0.5 ? [A, B] as const : [B, A] as const), 0.043 + r() * 0.012, r, { bend: 0.03, taper: 0.68, tint: r() < 0.4 ? GREY : PEELED });
        const u = h / p.h;
        lashing(m.near('rope'), [p.x + p.lx * u + p.nx * s * 0.45, p.y + h0, p.z + p.lz * u + p.nz * s * 0.45], [tx * 0.3 + p.nx * 0.2, 1, tz * 0.3 + p.nz * 0.2], 0.105, 2);
      });
      for (let i = 0, c = Math.round(l * 6.5); i < c; i++) {
        const u = (i + r()) / c, s = (r() - 0.5) * 0.12, h = 0.75 + r() * 0.8, x = lerp(p.x, q.x, u) + p.nx * s, z = lerp(p.z, q.z, u) + p.nz * s, g = lerp(p.y, q.y, u), lean = (r() - 0.5) * 0.5;
        pole(m.mid('bark'), [x, g - 0.05, z], [x + tx * lean + p.nx * (r() - 0.5) * 0.3, g + h, z + tz * lean + p.nz * (r() - 0.5) * 0.3], 0.011 + r() * 0.009, r, { bend: 0.09, taper: 0.35, sides: 3, segs: 3, tint: [0.8, 0.72, 0.64] });
      }
      box((p.x + q.x) / 2, (p.z + q.z) / 2, Math.atan2(-dx, dz), 0.13, l / 2 + 0.05, FENCE_H, false);
    }
  }
}

/** Dung, trodden straw and an armful of cut grass. */
function litter(m: Model, ctx: BuildContext): void {
  const { layout: L, ground } = ctx, r = rng(97), c = L.corral;
  for (let i = 0; i < 46; i++) {
    const a = r() * 6.283, e = Math.sqrt(r()) * 0.86, x = c.x + Math.cos(a) * c.rx * e, z = c.z + Math.sin(a) * c.rz * e, y = ground.height(x, z), k = 0.75 + r() * 0.5;
    const g = m.near('adobe').tint([0.42 * k, 0.36 * k, 0.24 * k]);
    for (let j = 0, n = 3 + Math.floor(r() * 5); j < n; j++) g.ellipsoid(0.045 + r() * 0.02, 0.032 + r() * 0.012, 0.045 + r() * 0.02, [x + (r() - 0.5) * 0.26, y + 0.02 + r() * 0.03, z + (r() - 0.5) * 0.26], 6, 4);
  }
  const hx = c.trough.x - 2.2, hz = c.trough.z + 3.6, hy = ground.height(hx, hz);
  m.mid('thatch:double').tint([1, 0.95, 0.72]).add(new Soup().tint([1, 0.95, 0.74]).lathe([[0.85, -0.04], [0.7, 0.1], [0.42, 0.2], [0.02, 0.25]], 13, 3, 1, (a) => 1 + 0.16 * Math.sin(a * 3 + 1) + 0.09 * Math.sin(a * 7)), xf([hx, hy, hz]));
  const g = m.near('thatch:double');
  for (let i = 0; i < 240; i++) {
    const a = r() * 6.283, e = 0.15 + r() * 0.95, x = hx + Math.cos(a) * e, z = hz + Math.sin(a) * e, y = hy + 0.02 + 0.22 * Math.max(0, 1 - e / 0.85), b = r() * 6.283, l = 0.1 + r() * 0.16, w = 0.004, dx = Math.cos(b), dz = Math.sin(b), k = 0.8 + r() * 0.5;
    g.tint([1.1 * k, k, 0.74 * k]);
    const p = g.vert([x - dz * w, y, z + dx * w], [0, 1, 0], 0.2, 0.2), q = g.vert([x + dz * w, y, z - dx * w], [0, 1, 0], 0.22, 0.2), t = g.vert([x + dx * l, y + 0.02 + r() * 0.05, z + dz * l], [0, 1, 0], 0.21, 0.4);
    g.tri(p, t, q);
  }
}

// ---------------------------------------------------------------- the gate

/** Three poles between doubled posts. They are drawn back one after another, from the top, and let down on the ground. */
function gateRails(ctx: BuildContext, box: Box, disc: (x: number, z: number, r: number, h: number, sight?: boolean) => void): { gate: GateHandle; update(): void; pose(): void } {
  const { layout: L, ground, root, textures } = ctx, G = L.corral.gate, half = G.width / 2 + 0.16, c = Math.cos(G.yaw), s = Math.sin(G.yaw), r = rng(131);
  const world = (u: number, v: number): [number, number] => [G.x + u * c - v * s, G.z + u * s + v * c], b = new Batch(textures), m = new Model(), heights = [0.42, 0.84, 1.24];
  for (const e of [-1, 1]) {
    for (const v of [-0.13, 0.13]) {
      const [x, z] = world(e * half, v), y = ground.height(x, z);
      pole(m.g('bark'), [x, y - 0.35, z], [x + (r() - 0.5) * 0.05, y + 1.72 + r() * 0.12, z + (r() - 0.5) * 0.05], 0.085, r, { taper: 0.86, sides: 8, tint: GREY });
    }
    const [x, z] = world(e * half, 0), y = ground.height(x, z);
    // Rawhide slings that the poles rest in.
    for (const h of heights) lashing(m.mid('rope'), [x, y + h - 0.07, z], [0, 1, 0], 0.17, 2, 0.013);
    disc(x, z, 0.2, 1.7, false);
  }
  b.add(m, G); b.flush(root, 'gate');
  const solid = box(G.x, G.z, G.yaw, half, 0.13, 1.35, false), y0 = ground.height(G.x, G.z), rails: Object3D[] = [], len = half * 2 + 0.6;
  heights.forEach((h, i) => {
    const g = new Soup();
    pole(g, [-len / 2, 0, 0], [len / 2, 0, 0], 0.056, r, { taper: 0.74, sides: 8, segs: 7, bend: 0.014, tint: PEELED });
    const rail = new Mesh(g.build(), textures.material('wood'));
    rail.name = `gate-rail-${i}`; rail.castShadow = true; rail.receiveShadow = true; rail.position.y = y0 + h;
    root.add(rail); rails.push(rail);
  });
  const gate: GateHandle = { x: G.x, z: G.z, yaw: G.yaw, open: 0 };
  let shown = -1;
  const pose = (): void => {
    const o = clamp(gate.open);
    if (o === shown) return;
    shown = o;
    solid.off = o >= 0.999;
    for (let i = 0; i < 3; i++) {
      // The top pole goes first. Each is pulled along through its slings, then one end drops and the other follows.
      const u = clamp(o * 3 - (2 - i)), pull = smooth(0, 0.6, u), fall = smooth(0.55, 0.86, u), rest = smooth(0.74, 1, u), out = 0.45 + i * 0.24;
      const along = 2.5 * pull + 0.85 * rest, v = out * fall, [x, z] = world(along, v), rail = rails[i];
      const lie = ground.height(x, z) + 0.07, hang = y0 + heights[i] + 0.03 * Math.sin(pull * Math.PI * 3);
      rail.position.set(x, lerp(hang, lie, Math.max(rest, fall * 0.55)), z);
      rail.rotation.set(0, -G.yaw - (0.05 + 0.07 * i) * fall, 0.2 * fall * (1 - rest));
    }
  };
  pose();
  return { gate, pose, update: pose };
}

// ---------------------------------------------------------------- house and yard

function house(): Model {
  const m = new Model(), g = m.g('adobe'), r = rng(203), N = new Noise(204), { hx, hz } = HOUSE;
  const front = 36, side = 21, cols = 2 * (front + side), dx = (2 * hx) / front, dz = (2 * hz) / side, back = front + side;
  /** Round the house: along the front to +x, back along the end, and home again; x, z and the way out. */
  const loop = (i: number): [number, number, number, number] => {
    const k = i % cols;
    if (k < front) return [-hx + k * dx, hz, 0, 1];
    if (k < back) return [hx, hz - (k - front) * dz, 1, 0];
    if (k < back + front) return [hx - (k - back) * dx, -hz, 0, -1];
    return [-hx, -hz + (k - back - front) * dz, -1, 0];
  };
  const corner = (i: number): number => { const k = i % cols; let d = 99; for (const c of [0, front, back, back + front, cols]) d = Math.min(d, Math.abs(k - c)); return d; };
  const row = 0.25, rows = 11;
  // On the yard side: the door toward the fire, and one small deep window.
  const door = { a: back + 7, b: back + 11, lo: 0, hi: 8 }, win = { a: back + 22, b: back + 24, lo: 5, hi: 7 };
  const inside = (h: typeof door, i: number, j: number): boolean => i >= h.a && i < h.b && j >= h.lo && j < h.hi;
  /** Round an opening the wall is true, so that its edge meets the reveal without a gap. */
  const lip = 0.05, edge = (h: typeof door, i: number, j: number): boolean => i >= h.a && i <= h.b && j >= h.lo && j <= h.hi;
  skin(g, cols, rows + 2, (i, j) => {
    const [x, z, nx, nz] = loop(i), k = corner(i), cx = -Math.sign(x) * (k === 0 ? 0.09 : k === 1 ? 0.012 : 0), cz = -Math.sign(z) * (k === 0 ? 0.09 : k === 1 ? 0.012 : 0), t = (i % cols) / cols;
    if (j > rows) { const deep = 0.36; return [clamp(x, -hx + deep, hx - deep) + cx, (j === rows + 1 ? 2.68 : 2.36) + 0.03 * N.at(t * 40, 5), clamp(z, -hz + deep, hz - deep) + cz]; }
    const h = j * row, out = edge(door, i, j) || edge(win, i, j) ? lip : 0.12 * smooth(1.6, 0, h) + 0.04 * N.at(t * 34, h * 0.9) + 0.015 * N.at(t * 110, h * 3);
    return [x + cx + nx * out, h - (j === 0 ? 0.3 : 0) + (j === rows ? 0.07 * N.at(t * 26, 9) + 0.03 * N.at(t * 80, 2) : 0), z + cz + nz * out];
  }, {
    tile: TILE.adobe,
    skip: (i, j) => inside(door, i, j) || inside(win, i, j),
    tint: (i, j) => {
      const t = (i % cols) / cols, h = Math.min(rows, j) * row, bare = smooth(0.1, 0.28, N.at(t * 21 + 3, h * 0.8)), k = lerp(0.6, 1, smooth(0, 0.6, h)) * (1 + 0.09 * N.at(t * 60, h * 2)) * (j > rows ? 0.86 : 1);
      return [k * lerp(CLAY[0], 0.84, bare), k * lerp(CLAY[1], 0.78, bare), k * lerp(CLAY[2], 0.72, bare)];
    },
  });
  // Packed earth on the roof, a hand below the parapet.
  face4(g, [[-hx + 0.3, 2.42, -hz + 0.3], [hx - 0.3, 2.42, -hz + 0.3], [hx - 0.3, 2.42, hz - 0.3], [-hx + 0.3, 2.42, hz - 0.3]], [0, 1, 0], TILE.adobe, [0.8, 0.74, 0.66]);
  /** The thickness of the wall round an opening. */
  const opening = (h: typeof door, deep: number): { x0: number; x1: number; y0: number; y1: number; z: number } => {
    const x1 = hx - (h.a - back) * dx, x0 = hx - (h.b - back) * dx, y0 = h.lo * row, y1 = h.hi * row, o = -hz - lip, z = -hz + deep, a: Vec = [0.86, 0.82, 0.76], d: Vec = [0.36, 0.33, 0.3];
    face4(g, [[x0, y0, o], [x0, y1, o], [x0, y1, z], [x0, y0, z]], [1, 0, 0], TILE.adobe, a, d);
    face4(g, [[x1, y0, o], [x1, y1, o], [x1, y1, z], [x1, y0, z]], [-1, 0, 0], TILE.adobe, a, d);
    face4(g, [[x0, y1, o], [x1, y1, o], [x1, y1, z], [x0, y1, z]], [0, -1, 0], TILE.adobe, a, d);
    face4(g, [[x0, y0 + 0.01, o], [x1, y0 + 0.01, o], [x1, y0 + 0.01, z], [x0, y0 + 0.01, z]], [0, 1, 0], TILE.adobe, a, d);
    return { x0, x1, y0, y1, z };
  };
  const D = opening(door, 0.3), W = opening(win, 0.42), wood = m.g('wood');
  // A door of split planks on rawhide hinges.
  for (let i = 0, n = 5, w = (D.x1 - D.x0) / n; i < n; i++) { const k = 0.6 + r() * 0.2; wood.tint([k, k * 0.92, k * 0.82]); wood.box(w - 0.012, D.y1 - 0.05 - r() * 0.04, 0.05 + r() * 0.015, [D.x0 + (i + 0.5) * w, D.y1 / 2, D.z - 0.04], 1 / TILE.wood); }
  for (const h of [0.45, 1.5]) wood.tint([0.5, 0.46, 0.4]).box(D.x1 - D.x0 - 0.06, 0.1, 0.05, [(D.x0 + D.x1) / 2, h, D.z - 0.09], 1 / TILE.wood);
  face4(g, [[D.x0, 0, D.z], [D.x1, 0, D.z], [D.x1, D.y1, D.z], [D.x0, D.y1, D.z]], [0, 0, -1], TILE.adobe, [0.05, 0.045, 0.04]);
  // Embers in the hearth behind the window, hardly more than a colour.
  face4(m.g('adobe:glow'), [[W.x0, W.y0, W.z], [W.x1, W.y0, W.z], [W.x1, W.y1, W.z], [W.x0, W.y1, W.z]], [0, 0, -1], TILE.adobe, [0.26, 0.26, 0.26], [0.1, 0.1, 0.1]);
  for (let i = -1; i <= 1; i++) pole(wood, [(W.x0 + W.x1) / 2 + i * 0.13, W.y0, -hz + 0.06], [(W.x0 + W.x1) / 2 + i * 0.13, W.y1, -hz + 0.06], 0.017, r, { sides: 5, segs: 2, tint: GREY });
  for (const o of [D, W]) pole(m.g('bark'), [o.x0 - 0.3, o.y1 + 0.08, -hz - 0.05], [o.x1 + 0.3, o.y1 + 0.08, -hz - 0.05], 0.09, r, { sides: 8, bend: 0.01, tint: GREY });
  // Roof beams run through both walls and stay as long as they grew.
  for (let i = 0; i < 9; i++) { const x = lerp(-hx + 0.5, hx - 0.5, i / 8) + (r() - 0.5) * 0.1; pole(m.g('bark'), [x, 2.24, -hz - 0.42 - r() * 0.28], [x + (r() - 0.5) * 0.06, 2.26, hz + 0.4 + r() * 0.26], 0.085 + r() * 0.015, r, { sides: 8, segs: 3, bend: 0.004, taper: 0.88, tint: GREY }); }
  // A hollowed log leads the rain off the roof.
  skin(m.g('wood:double'), 6, 3, (i, j) => { const a = Math.PI + (i / 6) * Math.PI; return [-3.1 + Math.cos(a) * 0.1, 2.5 + Math.sin(a) * 0.09 - j * 0.03, -hz + 0.3 - j * 0.4]; }, { tile: TILE.wood, tint: () => [0.7, 0.66, 0.6] });
  // The way up: two poles and rungs tied across.
  const lad = (u: number, v: number): Vec => [hx + 0.85 - 0.72 * v, 2.95 * v, -1 + u];
  for (const u of [-0.22, 0.22]) pole(wood, lad(u, 0), lad(u, 1), 0.036, r, { tint: PEELED, segs: 5 });
  for (let i = 1; i < 8; i++) { const v = i / 8.2; pole(wood, lad(-0.32, v), lad(0.32, v), 0.024, r, { tint: PEELED, sides: 5, segs: 2 }); for (const u of [-0.22, 0.22]) lashing(m.near('rope'), lad(u, v), [0.3, 1, 0.5], 0.05, 2, 0.009); }
  // A string of chillies and a gourd by the door.
  for (let i = 0; i < 26; i++) { const a = i * 2.4; m.near('wool').tint([0.62, 0.09, 0.05]).ellipsoid(0.016, 0.05, 0.016, [D.x1 + 0.5 + Math.cos(a) * 0.035, 1.72 - i * 0.026, -hz - 0.2 + Math.sin(a) * 0.035], 5, 4); }
  m.mid('wool').tint([0.62, 0.48, 0.28]).ellipsoid(0.11, 0.14, 0.11, [D.x0 - 0.42, 1.34, -hz - 0.21], 9, 7).ellipsoid(0.06, 0.08, 0.06, [D.x0 - 0.42, 1.52, -hz - 0.2], 8, 5);
  return m;
}

function oven(): Model {
  const m = new Model(), g = m.g('adobe'), p: [number, number][] = [[1.0, -0.2], [0.98, 0.26], [0.88, 0.3], [0.87, 0.5], [0.79, 0.78], [0.62, 1.02], [0.36, 1.2], [0.1, 1.27], [0.01, 1.275]];
  g.tint([1.0, 0.92, 0.86]).lathe(p, 22, 3, 1, (a, y) => 1 + 0.025 * Math.sin(a * 3 + y * 4) + 0.015 * Math.sin(a * 8 + 1));
  // The mouth, black with years of bread; a slab leans beside it.
  const mouth = m.g('adobe:double'), mid = mouth.tint([0.03, 0.026, 0.024]).vert([0, 0.52, 0.93], [0, 0, 1], 0.5, 0.5), n = 12, ids: number[] = [];
  for (let i = 0; i <= n; i++) { const a = -0.25 + (i / n) * (Math.PI + 0.5); mouth.tint([0.16, 0.13, 0.11]); ids.push(mouth.vert([Math.cos(a) * 0.23, 0.46 + Math.sin(a) * 0.25, 0.9 - Math.max(0, Math.sin(a)) * 0.05], [0, 0, 1], 0.5 + Math.cos(a) * 0.1, 0.5 + Math.sin(a) * 0.1)); }
  for (let i = 0; i < n; i++) mouth.tri(mid, ids[i], ids[i + 1]);
  mouth.tri(mid, ids[n], ids[0]);
  boulder(m.mid('slate'), [0.26, 0.3, 0.05], xf([0.5, 0.24, 1.05], 0.3, -0.3), 41, { seg: 10, rings: 7, tint: [1, 0.9, 0.8] });
  return m;
}

function ramada(): Model {
  const m = new Model(), r = rng(301), N = new Noise(302), { hx, hz } = RAMADA, post = m.g('bark'), wood = m.g('wood'), rope = m.near('rope');
  for (const u of [-1, 0, 1]) for (const v of [-1, 1]) {
    const x = u * hx, z = v * hz, h = 2.14 + r() * 0.05;
    pole(post, [x, -0.3, z], [x + (r() - 0.5) * 0.08, h, z + (r() - 0.5) * 0.08], 0.082, r, { sides: 8, segs: 5, taper: 0.85, bend: 0.03, tint: GREY });
    // Every post is a tree with a fork left on to hold the beam.
    for (const e of [-1, 1]) pole(post, [x, h - 0.12, z], [x + 0.02, h + 0.16, z + e * 0.13], 0.04, r, { sides: 6, segs: 2, tint: GREY });
    lashing(rope, [x, h + 0.02, z], [1, 0, 0], 0.13, 3);
  }
  for (const v of [-1, 1]) pole(wood, [-hx - 0.4, 2.2, v * hz], [hx + 0.4, 2.23, v * hz], 0.07, r, { segs: 6, sides: 8, tint: GREY });
  for (let i = 0; i < 11; i++) { const x = lerp(-hx - 0.2, hx + 0.2, i / 10) + (r() - 0.5) * 0.08; pole(wood, [x, 2.31, -hz - 0.35 - r() * 0.2], [x + (r() - 0.5) * 0.12, 2.32, hz + 0.35 + r() * 0.2], 0.036, r, { segs: 3, sides: 5, tint: PEELED }); }
  // Brush thrown on top, year over year, until it keeps the sun out.
  const ragged = (i: number, j: number, top: number): Vec => {
    const u = i / 16, v = j / 12, edge = Math.min(u, 1 - u, v, 1 - v), k = 1 + 0.07 * N.at(i * 0.9, j * 0.9);
    return [lerp(-hx - 0.4, hx + 0.4, u) * k, 2.37 + top * smooth(0, 0.16, edge) * (0.2 + 0.1 * N.at(i * 0.7 + 9, j * 0.7)), lerp(hz + 0.45, -hz - 0.45, v) * k];
  };
  const straw = (d: number) => (i: number, j: number): Vec => { const k = d * (0.8 + 0.25 * N.at(i * 1.3, j * 1.3)); return [k, k * 0.92, k * 0.74]; };
  skin(m.g('thatch:double'), 16, 12, (i, j) => ragged(i, j, 1), { tile: TILE.thatch, tint: straw(0.95) });
  skin(m.g('thatch:double'), 16, 12, (i, j) => ragged(i, j, 0), { tile: TILE.thatch, tint: straw(0.4), flip: true });
  for (let i = 0; i < 110; i++) {
    const a = r() * 6.283, x = clamp(Math.cos(a) * 3.4, -hx - 0.3, hx + 0.3), z = clamp(Math.sin(a) * 2.9, -hz - 0.35, hz + 0.35), o = 0.25 + r() * 0.4;
    pole(m.mid('bark'), [x * 0.85, 2.42 + r() * 0.16, z * 0.85], [x + Math.cos(a) * o * 0.6, 2.3 + r() * 0.24, z + Math.sin(a) * o * 0.6], 0.008 + r() * 0.007, r, { sides: 3, segs: 2, taper: 0.4, bend: 0.06, tint: [0.72, 0.66, 0.54] });
  }
  // A blanket over the rail between two posts.
  pole(wood, [-hx, 1.42, -hz], [0, 1.44, -hz], 0.03, r, { sides: 6, tint: PEELED });
  skin(m.g('wovenRed:double'), 10, 12, (i, j) => { const u = i / 10, v = j / 12, side = v < 0.5 ? 1 : -1, drop = Math.abs(v - 0.5) * 2; return [-1.72 + u * 1.15, 1.475 - drop * (0.78 + 0.05 * Math.sin(u * 5)), -hz + side * (0.035 + 0.03 * drop * (1 + Math.sin(u * 9 + v * 3)))]; }, { tile: TILE.wovenRed, tint: () => [0.86, 0.82, 0.78] });
  // Strips of meat drying out of the dog's reach.
  cord(m.mid('rope'), [[0.1, 1.98, hz], [1, 1.93, hz], [hx, 1.98, hz]], 0.009);
  for (let i = 0; i < 13; i++) { const x = 0.25 + i * 0.13, l = 0.2 + r() * 0.16; m.mid('wool').tint([0.3, 0.1, 0.07]).box(0.05, l, 0.012, [x, 1.93 - l / 2, hz], 2); }
  return m;
}

/** The ox-cart: two solid wheels of cottonwood, pegged and pinned, not a scrap of iron in it. */
function cart(): Model {
  const m = new Model(), r = rng(401), wood = m.g('wood'), rope = m.near('rope'), ax = -0.25, R = 0.69;
  for (const e of [-1, 1]) {
    const wheel = new Soup().tint([0.86, 0.8, 0.72]).lathe([[0.01, -0.075], [0.3, -0.075], [0.6, -0.06], [R, -0.045], [R + 0.01, 0], [R, 0.045], [0.6, 0.06], [0.3, 0.075], [0.01, 0.075]], 26, 4, 1.6, (a) => 1 + 0.012 * Math.sin(a * 5 + e));
    // Three slabs side by side: the joints show as dark lines, and battens hold them.
    for (const o of [-0.24, 0.24]) for (const s of [-1, 1]) wheel.tint([0.14, 0.12, 0.1]).box(1.24 * Math.sqrt(1 - (o / R) ** 2), 0.004, 0.016, [0, s * 0.077, o]);
    for (const o of [-0.36, 0.36]) wheel.tint([0.7, 0.64, 0.56]).box(0.09, 0.05, 1.02, [o, e * 0.09, 0], 1 / TILE.wood);
    wheel.tint([0.62, 0.56, 0.48]).lathe([[0.15, -0.17], [0.17, -0.06], [0.17, 0.06], [0.14, 0.19], [0.05, 0.2]], 12, 1, 0.4);
    wood.add(wheel, xf([e * 0.84, R, ax], 0, e * 0.7, -Math.PI / 2));
  }
  pole(wood, [-1.08, R, ax], [1.08, R, ax], 0.062, r, { sides: 8, bend: 0.004, taper: 0.96, tint: GREY });
  // The long pole the oxen draw by comes to rest on the ground.
  pole(wood, [0, 0.93, -1.3], [0, 0.8, 1.1], 0.066, r, { sides: 8, bend: 0.01, taper: 0.95, tint: GREY });
  pole(wood, [0, 0.8, 1.05], [0.05, 0.1, 3.5], 0.063, r, { sides: 8, bend: 0.01, tint: GREY });
  for (const x of [-0.58, 0.58]) pole(wood, [x, 0.94, -1.35], [x, 0.8, 1.25], 0.055, r, { sides: 7, bend: 0.01, tint: GREY });
  for (let i = 0; i < 10; i++) { const u = (i + 0.5) / 10, k = 0.7 + r() * 0.3; wood.tint([k, k * 0.94, k * 0.86]); wood.add(new Soup().tint([k, k * 0.94, k * 0.86]).box(1.36 + r() * 0.1, 0.035, 0.22, [0, 0, 0], 1 / TILE.wood), xf([(r() - 0.5) * 0.04, 1.005 - u * 0.13, lerp(-1.32, 1.2, u)], (r() - 0.5) * 0.05, 0.055, 0)); }
  for (const e of [-1, 1]) {
    for (let i = 0; i < 6; i++) { const z = lerp(-1.22, 1.08, i / 5); pole(wood, [e * 0.64, 0.86, z], [e * (0.7 + r() * 0.03), 1.62 + r() * 0.14, z], 0.024, r, { sides: 5, segs: 3, tint: PEELED }); }
    for (const h of [1.2, 1.5]) { pole(wood, [e * 0.7, h + 0.06, -1.36], [e * 0.7, h - 0.06, 1.2], 0.022, r, { sides: 5, tint: PEELED }); for (let i = 0; i < 6; i++) lashing(rope, [e * 0.69, h + 0.05 - i * 0.022, lerp(-1.22, 1.08, i / 5)], [0.2, 1, 0.6], 0.042, 2, 0.008); }
  }
  // Half a load: hides folded flat, a sack.
  for (let i = 0; i < 4; i++) m.g('wool').tint([0.5 - i * 0.05, 0.38 - i * 0.03, 0.26]).add(new Soup().tint([0.5 + r() * 0.12, 0.38 + r() * 0.08, 0.26]).ellipsoid(0.46 - i * 0.03, 0.045, 0.52, [0, 0, 0], 12, 6), xf([0.05 * i - 0.05, 1.07 + i * 0.065, -0.6 + 0.03 * i], r() * 0.4));
  m.g('wool').tint([0.68, 0.6, 0.46]).ellipsoid(0.24, 0.26, 0.21, [0.3, 1.15, 0.42], 11, 8).ellipsoid(0.07, 0.09, 0.07, [0.3, 1.42, 0.42], 7, 5);
  return m;
}

function jar(s: number, i: number): Model {
  const m = new Model(), k = 0.85 + (i % 3) * 0.12;
  const p: [number, number][] = [[0.02, 0], [0.13, 0.01], [0.23, 0.14], [0.265, 0.3], [0.235, 0.46], [0.14, 0.58], [0.12, 0.63], [0.155, 0.685], [0.135, 0.69], [0.105, 0.63], [0.12, 0.5], [0.02, 0.36]];
  m.g('adobe').add(new Soup().tint([1.05 * k, 0.72 * k, 0.55 * k]).lathe(p.map(([a, b]) => [a * s, b * s]), 18, 1.4, 1), xf([0, -0.03, 0]));
  return m;
}

function woodpile(): Model {
  const m = new Model(), r = rng(501), g = m.g('bark'), { hx, hz } = PROPS.wood;
  for (let k = 0, y = 0.1; k < 5; k++, y += 0.165) for (let i = 0, n = 12 - k; i < n; i++) {
    const x = lerp(-hx, hx, (i + 0.5 + k / 2) / 12) + (r() - 0.5) * 0.04, e = 0.08 + r() * 0.03, d = (r() - 0.5) * 0.14;
    pole(g, [x, y, -hz + d], [x + (r() - 0.5) * 0.08, y + (r() - 0.5) * 0.03, hz + d], e, r, { sides: 7, segs: 2, bend: 0.03, taper: 0.9, tint: r() < 0.3 ? GREY : [0.86, 0.76, 0.66] });
  }
  // Split pieces thrown down in front.
  for (let i = 0; i < 9; i++) { const x = (r() - 0.5) * 2.2, z = hz + 0.25 + r() * 0.5, a = r() * 6; pole(m.mid('bark'), [x - Math.cos(a) * 0.25, 0.05, z - Math.sin(a) * 0.12], [x + Math.cos(a) * 0.25, 0.06, z + Math.sin(a) * 0.12], 0.04, r, { sides: 5, segs: 2, tint: PEELED }); }
  return m;
}

/** A cowhide laced into a frame of poles to dry flat. */
function hideFrame(): Model {
  const m = new Model(), r = rng(521), w = m.g('wood'), W = PROPS.hide.hx - 0.08;
  for (const e of [-1, 1]) {
    pole(w, [e * W, -0.2, 0], [e * (W - 0.03), 1.95, -0.05], 0.042, r, { sides: 7, tint: GREY });
    pole(w, [e * W, 0.02, -0.55], [e * W, 1.5, -0.04], 0.032, r, { sides: 6, tint: GREY });
  }
  for (const h of [0.3, 1.78]) { pole(w, [-W - 0.14, h, 0.03], [W + 0.14, h + 0.02, 0.03], 0.036, r, { sides: 7, tint: PEELED }); for (const e of [-1, 1]) lashing(m.near('rope'), [e * W, h, 0], [0.6, 1, 0], 0.07, 3); }
  // Outline of the hide: neck up, four legs drawn out to the corners.
  const rim: [number, number][] = [[0, 1.62], [0.22, 1.5], [0.68, 1.62], [0.58, 1.3], [0.52, 1.0], [0.6, 0.72], [0.74, 0.44], [0.4, 0.55], [0.12, 0.42], [-0.12, 0.42], [-0.4, 0.55], [-0.74, 0.46], [-0.58, 0.74], [-0.53, 1.0], [-0.6, 1.3], [-0.7, 1.6], [-0.22, 1.5]];
  const g = m.g('wool:double'), belly = (x: number, y: number): number => -0.03 + 0.05 * Math.sin(x * 3) * Math.sin(y * 4);
  const c = g.tint([0.86, 0.72, 0.54]).vert([0, 1, belly(0, 1)], [0, 0, 1], 0, 0);
  const ring = (k: number, t: Vec): number[] => rim.map(([x, y]) => { g.tint(t); const px = x * k, py = 1 + (y - 1) * k; return g.vert([px, py, belly(px, py)], [Math.sin(x * 4) * 0.12, 0, 1], px * 2, py * 2); });
  const a = ring(0.6, [0.92, 0.8, 0.62]), b = ring(1, [0.7, 0.55, 0.38]), n = rim.length;
  // The outline runs clockwise as seen from the front, so triangles are laid the other way round.
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; g.tri(c, a[j], a[i]); g.quad(a[i], a[j], b[j], b[i]); }
  rim.forEach(([x, y], i) => { const out = Math.abs(x) > 0.5, to: Vec = out ? [Math.sign(x) * W, y + (y - 1) * 0.12, 0.02] : [x * 1.2, y > 1 ? 1.78 : 0.32, 0.03]; if (i % 2 === 0 || out) cord(m.mid('rope'), [[x * 0.97, 1 + (y - 1) * 0.97, 0.01], to], 0.007); });
  return m;
}

/** A log split, burnt and scraped hollow, on two short bolsters. */
function trough(): Model {
  const m = new Model(), g = m.g('bark'), len = 1.4, n = 10, N = new Noise(541);
  const ring = (radius: number, back: boolean) => (i: number, j: number): Vec => {
    const a = (back ? -0.12 - (1 - i / n) * (Math.PI - 0.24) : -Math.PI - 0.12 + (i / n) * (Math.PI + 0.24)), z = lerp(-len, len, j / 8), k = radius * (1 + 0.04 * N.at(i * 0.6, z * 2));
    return [Math.cos(a) * k, 0.45 + Math.sin(a) * k, z];
  };
  skin(g, n, 8, ring(0.35, false), { tile: TILE.bark, tint: () => [0.86, 0.8, 0.74] });
  skin(m.g('wood'), n, 8, (i, j) => { const p = ring(0.27, true)(i, j); return [p[0], p[1] + 0.02, p[2] * 0.9]; }, { tile: TILE.wood, flip: true, tint: (_i, j) => (j === 0 || j === 8 ? [0.6, 0.55, 0.5] : [0.42, 0.38, 0.34]) });
  // Rims, and the solid wood left at either end.
  const cap = m.g('wood:double').tint([0.8, 0.74, 0.66]);
  for (const e of [-1, 1]) {
    cap.box(0.09, 0.03, len * 2, [e * 0.31, 0.485, 0], 1 / TILE.wood);
    cap.box(0.6, 0.03, 0.18, [0, 0.485, e * (len - 0.08)], 1 / TILE.wood);
    const c = cap.vert([0, 0.36, e * len], [0, 0, e], 0.5, 0.5), ids: number[] = [];
    for (let i = 0; i <= n; i++) { const a = -Math.PI - 0.12 + (i / n) * (Math.PI + 0.24); ids.push(cap.vert([Math.cos(a) * 0.35, 0.45 + Math.sin(a) * 0.35, e * len], [0, 0, e], 0.5 + Math.cos(a) * 0.4, 0.5 + Math.sin(a) * 0.4)); }
    for (let i = 0; i < n; i++) if (e > 0) cap.tri(c, ids[i], ids[i + 1]); else cap.tri(c, ids[i + 1], ids[i]);
    if (e > 0) cap.tri(c, ids[n], ids[0]); else cap.tri(c, ids[0], ids[n]);
    pole(g, [-0.36, 0.05, e * 0.9], [0.36, 0.05, e * 0.9], 0.09, rng(550 + e), { sides: 7, segs: 2, tint: GREY });
  }
  return m;
}

/** Ring of stones, a bed of embers, and logs pushed in from all sides as they burn away. */
function hearth(): Model {
  const m = new Model(), r = rng(571), glow = m.g('bark:glow'), log = m.g('bark');
  m.g('adobe').add(new Soup().tint([0.24, 0.22, 0.2]).lathe([[1.0, -0.03], [0.66, 0.03], [0.3, 0.07], [0.01, 0.08]], 18, 2, 1, (a) => 1 + 0.12 * Math.sin(a * 4 + 1)));
  for (let i = 0; i < 11; i++) { const a = (i / 11) * 6.283 + r() * 0.2, s = 0.13 + r() * 0.07; boulder(m.g('granite'), [s, s * 0.8, s * 0.9], xf([Math.cos(a) * 0.74, s * 0.35, Math.sin(a) * 0.74], r() * 6), 700 + i, { seg: 9, rings: 7, tint: [0.62, 0.55, 0.48] }); }
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * 6.283 + 0.3 + r() * 0.4, d: Vec = [Math.cos(a), 0, Math.sin(a)], R = 0.055 + r() * 0.02, far = 0.72 + r() * 0.25, h = 0.1 + r() * 0.05;
    pole(log, [d[0] * far, h, d[2] * far], [d[0] * 0.3, h + 0.09, d[2] * 0.3], R, r, { sides: 7, segs: 3, taper: 0.96, bend: 0.02, tint: [0.34, 0.29, 0.25] });
    // Burnt through: the inner end is all ember.
    pole(glow, [d[0] * 0.32, h + 0.085, d[2] * 0.32], [d[0] * 0.07, h + 0.13, d[2] * 0.07], R * 1.02, r, { sides: 7, segs: 3, taper: 0.6, bend: 0.02, tint: [0.7, 0.62, 0.5] });
  }
  for (let i = 0; i < 26; i++) { const a = r() * 6.283, e = Math.sqrt(r()) * 0.42, s = 0.025 + r() * 0.035, k = (1 - e * 1.6) * (0.5 + r() * 0.7); glow.tint([k, k * 0.9, k * 0.8]).ellipsoid(s, s * 0.7, s, [Math.cos(a) * e, 0.085 + r() * 0.03, Math.sin(a) * e], 6, 4); }
  // A blackened pot at the edge, where it keeps warm.
  m.mid('adobe').tint(SOOT).add(new Soup().tint(SOOT).lathe([[0.02, 0], [0.12, 0.02], [0.17, 0.12], [0.15, 0.23], [0.12, 0.27], [0.14, 0.3], [0.1, 0.27], [0.02, 0.16]], 14, 1, 0.6), xf([0.62, 0.06, -0.52]));
  cord(m.near('rope'), [[0.9, 0.03, 0.6], [1.0, 0.03, 0.75], [1.12, 0.03, 0.62], [0.98, 0.04, 0.5]], 0.01, RAWHIDE);
  return m;
}
