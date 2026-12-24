/**
 * What moves in the air: thin dust going with the wind, dry leaves that lie still until a gust rolls them on,
 * cold haze pooled in the wash, and the dust that hooves throw up. Each is one instanced draw with fixed
 * buffers; the motion lives in the vertex shader. All of it goes the way the scent goes.
 */
import {
  BufferAttribute, DoubleSide, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial, Vector2, type Material,
} from 'three/webgpu';
import type { BuildContext, Frame, QualityPreset, Surface } from '../core/contracts';
import { ambientFor, env } from '../engine/env';
import { clamp, damp, rng, smooth } from '../engine/noise';
import { MAX_PARTICLES } from '../engine/quality';
import { T, shared, type N } from '../engine/tsl';
import { Line } from './canyonShape';
import { land, landUV } from './canyonTextures';

const { attribute, varying, vec2, vec3, float, fract, mix, max, abs, sin, cos, normalize, cross, smoothstep, select, texture, cameraPosition, positionGeometry: corner, uv } = T;

/** Numbers worth turning. */
export const AIR = {
  /** Strength of the drifting dust, of the haze in the wash, and of the dust behind hooves. */
  dust: 0.085, haze: 0.2, hoof: 0.4,
  /** How much of the wind's pace a rolling leaf keeps up with. */
  roll: 0.75,
};
/** Most puffs alive at once in the richest preset. */
const PUFFS = 320, MOTES = 220, LEAVES = 150;
/** How readily each kind of ground gives up dust. */
const DUSTY: Record<Surface, number> = { sand: 1, dirt: 1, grass: 0.45, brush: 0.6, scree: 0.55, rock: 0.15, water: 0 };

/** Moonlight caught in thin air, for things that have no face of their own. */
const airLight: N = env.ambientSky.mul(1.7).add(env.sunColor.mul(0.17));
const groundAt = (xz: N): N => land.veil.sample(landUV(xz)).level(0).z;
const far = (p: N): N => p.sub(cameraPosition).length();

/** A quad per instance: x and y from -0.5 to 0.5. */
function quads(count: number): InstancedBufferGeometry {
  const g = new InstancedBufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.instanceCount = count;
  return g;
}
const seeded = (count: number, seed: number): InstancedBufferGeometry => { const g = quads(count), r = rng(seed); g.setAttribute('aSeed', new InstancedBufferAttribute(Float32Array.from({ length: count * 4 }, () => r()), 4)); return g; };
/** Turn a quad to the camera, `wide` and `tall` metres, rolled by `spin`. */
function billboard(at: N, wide: N, tall: N, spin: N | null = null): N {
  const f = normalize(cameraPosition.sub(at).add(vec3(1e-4, 0, 0))), side = normalize(cross(vec3(0, 1, 0), f)), up = cross(f, side);
  const x = spin ? corner.x.mul(cos(spin)).sub(corner.y.mul(sin(spin))) : corner.x, y = spin ? corner.x.mul(sin(spin)).add(corner.y.mul(cos(spin))) : corner.y;
  return at.add(side.mul(x.mul(wide))).add(up.mul(y.mul(tall)));
}
/** A quad too faint to see folds to a point and costs no pixels. */
const seen = (alpha: N, at: N, p: N): N => select(alpha.greaterThan(0.006), p, at);

export interface Air { update(f: Frame): void; reset(): void; setQuality(q: QualityPreset): void }

export function createAir(ctx: BuildContext): Air {
  const { root, textures: tex, layout, ground, bus } = ctx;
  /** Metres the air and the leaves have travelled, wrapped where the pattern repeats; the leaves' whole way; how high they hop. */
  const BOX = 52, FIELD = 44, drift = shared(new Vector2()), rolled = shared(new Vector2()), travelled = shared(0), hop = shared(0), stir = shared(0.6), now = shared(0);
  const mesh = (name: string, g: InstancedBufferGeometry, m: Material, order: number): Mesh => {
    m.name = name;
    const o = new Mesh(g, m);
    o.name = name; o.frustumCulled = false; o.matrixAutoUpdate = false; o.renderOrder = order;
    root.add(o);
    return o;
  };
  /** Seeds fill a square that wraps round the camera, so nothing ever runs out and nothing pops. */
  const wrap = (seed: N, moved: N, size: number): N => fract(seed.xz.add(moved.sub(cameraPosition.xz).div(size))).sub(0.5).mul(size).add(cameraPosition.xz);

  // ---- thin dust, low over the ground ----
  const motes = seeded(MOTES, 71), md = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  {
    const seed = attribute('aSeed', 'vec4'), xz = wrap(seed, drift, BOX), p = vec3(xz.x, groundAt(xz).add(seed.y.mul(seed.y).mul(2.6)).add(0.35), xz.y), d = far(p);
    const alpha = stir.mul(AIR.dust).mul(smoothstep(BOX * 0.48, BOX * 0.28, d)).mul(smoothstep(1.6, 6, d)).mul(seed.w.mul(0.7).add(0.5));
    md.positionNode = seen(alpha, p, billboard(p, seed.w.mul(4).add(2.4), seed.w.mul(1.2).add(0.8)));
    md.colorNode = vec3(0.86, 0.8, 0.74).mul(airLight);
    md.opacityNode = texture(tex.puff, uv()).a.mul(varying(alpha));
  }
  mesh('dust', motes, md, 5);

  // ---- dry leaves ----
  const leaves = seeded(LEAVES, 72), ml = new MeshBasicNodeMaterial({ side: DoubleSide });
  {
    // They all travel alike, but each hops and turns at a pace of its own.
    const seed = attribute('aSeed', 'vec4'), xz = wrap(seed, rolled, FIELD), way = travelled.mul(seed.w.mul(1.6).add(1.8)).add(seed.w.mul(40));
    const jump = abs(sin(way.mul(0.9))).mul(hop).mul(seed.y.mul(0.5).add(0.12)), p = vec3(xz.x, groundAt(xz).add(0.018).add(jump), xz.y), d = far(p);
    const size = seed.y.mul(0.028).add(0.024).mul(smoothstep(FIELD * 0.5, FIELD * 0.4, d));
    // It lies nearly flat at rest and turns over and over as it rolls.
    const lift = sin(way.mul(1.7)).mul(hop).mul(1.4).add(seed.w.sub(0.5).mul(0.5)), turn = way.mul(0.6);
    // Drawn in at two corners, a quad is leaf enough at this size; its ribs curl up.
    const u = corner.x.add(corner.y), v = corner.x.sub(corner.y).mul(0.55), curl = v.mul(v).mul(0.9);
    const a = vec3(cos(turn), 0, sin(turn)), b = vec3(sin(turn).negate().mul(cos(lift)), sin(lift), cos(turn).mul(cos(lift))), n = normalize(cross(b, a));
    ml.positionNode = p.add(a.mul(u).add(b.mul(v)).add(n.mul(curl)).mul(size));
    const face = varying(n.mul(select(n.y.greaterThan(0), float(1), float(-1)))), lit = max(face.dot(env.sunDir), 0).mul(0.32);
    ml.colorNode = mix(vec3(0.3, 0.2, 0.1), vec3(0.42, 0.34, 0.2), varying(seed.w)).mul(ambientFor(face).add(env.sunColor.mul(lit)));
  }
  mesh('leaves', leaves, ml, 0);

  // ---- cold haze lying in the wash ----
  const line = new Line(layout.wash, 5), spots: number[] = [], r = rng(73);
  for (let i = 1; i < line.n; i++) {
    const s = line.p[i * 3 + 2], x = line.p[i * 3], z = line.p[i * 3 + 1];
    if (z > 112) continue;
    for (let k = 0; k < 2; k++) { const ox = (r() - 0.5) * 9, oz = (r() - 0.5) * 5; spots.push(x + ox, ground.height(x, z) + 0.5 + r() * 0.9, z + oz, (s * 0.37 + r()) % 1); }
  }
  const pool = quads(spots.length / 4), mh = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  pool.setAttribute('aSpot', new InstancedBufferAttribute(new Float32Array(spots), 4));
  {
    const s = attribute('aSpot', 'vec4'), t = env.time, w = s.w.mul(6.283);
    const p = vec3(s.x.add(sin(t.mul(0.05).add(w)).mul(3)), s.y.add(sin(t.mul(0.09).add(w.mul(3))).mul(0.25)), s.z.add(cos(t.mul(0.043).add(w.mul(2))).mul(4))), d = far(p);
    const alpha = smoothstep(5, 26, d).mul(AIR.haze).mul(sin(t.mul(0.11).add(w.mul(5))).mul(0.25).add(0.75));
    const q = seen(alpha, p, billboard(p, s.w.mul(9).add(17), s.w.mul(2).add(4.6)));
    mh.positionNode = q;
    const at = varying(q), n = texture(tex.noise, vec2(at.x.add(at.z).mul(1 / 31).add(t.mul(0.006)), at.y.mul(1 / 13).add(s.w))).r;
    mh.colorNode = airLight.mul(vec3(0.72, 0.86, 1.06));
    // It melts into the ground it lies on, so no quad ever shows its edge.
    mh.opacityNode = texture(tex.puff, uv()).a.mul(n.mul(1.5).sub(0.2).clamp(0, 1)).mul(smoothstep(0, 1.8, at.y.sub(land.veil.sample(landUV(at.xz)).z))).mul(varying(alpha));
  }
  mesh('wash-haze', pool, mh, 4);

  // ---- what hooves throw up ----
  const kicked = quads(PUFFS), P = new Float32Array(PUFFS * 4), Q = new Float32Array(PUFFS * 4), bp = new InstancedBufferAttribute(P, 4), bq = new InstancedBufferAttribute(Q, 4);
  kicked.setAttribute('iP', bp); kicked.setAttribute('iQ', bq);
  const mk = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  {
    // iP: where it rose and when. iQ: its drift in x and z, its full size, a random number.
    const o = attribute('iP', 'vec4'), v = attribute('iQ', 'vec4'), last = v.z.mul(1.5).add(1.1), age = now.sub(o.w), k = age.div(last).clamp(0, 1);
    const climb = k.mul(float(2).sub(k)), p = vec3(o.x.add(v.x.mul(age)), o.y.add(climb.mul(v.z).mul(0.55)).add(0.08), o.z.add(v.y.mul(age)));
    const alpha = select(age.greaterThanEqual(0).and(k.lessThan(1)), smoothstep(0, 0.07, k).mul(k.oneMinus()).mul(k.oneMinus()), float(0)).mul(AIR.hoof).mul(v.z.min(1).mul(0.6).add(0.4)).mul(smoothstep(0.5, 2.4, far(p)));
    const size = climb.mul(1.1).add(0.32).mul(v.z);
    mk.positionNode = seen(alpha, p, billboard(p, size.mul(1.25), size, v.w.mul(6.28).add(k.mul(v.w.sub(0.5)).mul(2))));
    mk.colorNode = vec3(0.92, 0.8, 0.66).mul(airLight).mul(1.15);
    // Dust hangs in rags, not balls: billows eat into each puff, more so as it thins.
    const w = varying(vec2(v.w.mul(7.3), k)), rag = texture(tex.noise, uv().mul(0.42).add(vec2(w.x, w.x.mul(1.7).sub(w.y.mul(0.12))))).b;
    mk.opacityNode = texture(tex.puff, uv()).a.mul(smoothstep(w.y.mul(0.34).add(0.2), w.y.mul(0.2).add(0.78), rag)).mul(varying(alpha));
  }
  mesh('hoof-dust', kicked, mk, 6);

  let head = 0, room = PUFFS, dirty = false, t = 0, wx = 0, wz = 0;
  const luck = rng(74);
  const calm = (): void => { for (let i = 0; i < PUFFS; i++) P[i * 4 + 3] = -1e6; dirty = true; };
  const puff = (x: number, y: number, z: number, size: number, throwOut: number): void => {
    const o = head * 4, a = luck() * 6.283;
    P[o] = x; P[o + 1] = y; P[o + 2] = z; P[o + 3] = t;
    Q[o] = wx * 0.7 + Math.cos(a) * throwOut; Q[o + 1] = wz * 0.7 + Math.sin(a) * throwOut; Q[o + 2] = size; Q[o + 3] = luck();
    head = (head + 1) % room; dirty = true;
  };
  calm();
  bus.on('hoof', ({ surface, weight, x, z }) => {
    // A walking horse raises nothing; a gallop leaves a wall of it.
    const k = smooth(0.38, 1, weight) * DUSTY[surface];
    if (k < 0.05) return;
    const y = ground.height(x, z);
    puff(x, y, z, 0.45 + 1.5 * k, 0.35);
    if (k > 0.45) puff(x + (luck() - 0.5) * 0.5, y, z + (luck() - 0.5) * 0.5, 0.3 + 0.7 * k, 0.9);
  });
  bus.on('arrow:land', ({ x, y, z, surface }) => {
    const k = DUSTY[surface];
    if (k > 0.1) for (let i = 0; i < 2; i++) puff(x, y, z, 0.22 + 0.2 * k, 0.4);
  });

  const setQuality = (q: QualityPreset): void => {
    const k = Math.sqrt(q.particles / MAX_PARTICLES);
    motes.instanceCount = Math.round(MOTES * k); leaves.instanceCount = Math.round(LEAVES * k);
    room = Math.max(48, Math.round(PUFFS * k)); kicked.instanceCount = room; head %= room;
  };
  setQuality(ctx.quality);

  return {
    setQuality,
    reset: calm,
    update(f: Frame): void {
      const w = f.wind, d = drift.value as Vector2, l = rolled.value as Vector2, { dt } = f;
      t = f.t; now.value = t;
      wx = w.x * w.speed; wz = w.z * w.speed;
      // Long before the numbers grow large the pattern has repeated: wrap by whole boxes.
      d.set((d.x + wx * 0.8 * dt) % (BOX * 64), (d.y + wz * 0.8 * dt) % (BOX * 64));
      const push = smooth(0.35, 0.9, w.gust) * clamp(w.speed / 1.4);
      hop.value = damp(hop.value as number, push, 2.5, dt);
      const go = AIR.roll * w.speed * (hop.value as number) * dt;
      l.set((l.x + w.x * go) % (FIELD * 64), (l.y + w.z * go) % (FIELD * 64)); travelled.value = (travelled.value as number) + go;
      stir.value = 0.45 + 0.55 * w.gust;
      if (dirty) { dirty = false; bp.needsUpdate = true; bq.needsUpdate = true; }
    },
  };
}
