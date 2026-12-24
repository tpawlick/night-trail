/**
 * The one camp fire: tongues of flame, sparks, and smoke that leans with the wind, so that anyone who looks
 * at it knows which way his scent is going. Its two point lights are the only ones in the game besides the
 * moon. Everything here is instanced billboards driven by two small uniforms.
 */
import {
  AdditiveBlending, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial, PlaneGeometry, PointLight, Sphere, Vector2, Vector3, type Material,
} from 'three/webgpu';
import type { BuildContext, CampFire, Frame, TextureLibrary } from '../core/contracts';
import { env, hazeColor } from '../engine/env';
import { clamp, damp, lerp, rng } from '../engine/noise';
import { T, shared, type N } from '../engine/tsl';

/** Numbers worth turning. */
export const FIRE = {
  /** Height of the tallest flame, metres. */
  size: 1.05,
  /** Radius of the pool of bright light: guards see by this number, so keep it equal to what the eye sees. */
  glow: 8,
  /** Strength of the low light in the flames and of the higher, wider one; reach in metres; how fast it falls off. */
  low: 13, high: 24, reach: 24, decay: 1.45,
  /** Seconds between two armfuls of wood. */
  feed: 84,
};

/** How strongly it burns, 0.8 to 1; and the air above it as metres a second, eased so the plume never jumps. */
const burn = shared(1), blow = shared(new Vector2()), reek = shared(1);
/** The only two lights besides the moon. They belong to the scene, not to a place: on the ride home they are torches, or the raiders' own fire. */
export const LAMPS = { low: new PointLight(0xffa35c, 0, FIRE.reach, FIRE.decay), high: new PointLight(0xff9a54, 0, FIRE.reach, FIRE.decay) };

const attrs = (): { p: N; q: N } => ({ p: T.attribute('iP', 'vec4'), q: T.attribute('iQ', 'vec4') });
/** Corner of a quad facing the camera; upright ones only turn about the vertical. */
function face(centre: N, size: N, upright: boolean, spin: N | null = null): N {
  const { cameraPosition, normalize, cross, vec3, vec2, positionGeometry: g, sin, cos } = T;
  const to = cameraPosition.sub(centre), f = normalize(upright ? vec3(to.x, 0.0001, to.z) : to.add(vec3(0.0001, 0, 0))), right = normalize(cross(vec3(0, 1, 0), f)), up = upright ? vec3(0, 1, 0) : cross(f, right);
  const o = spin ? vec2(g.x.mul(cos(spin)).sub(g.y.mul(sin(spin))), g.x.mul(sin(spin)).add(g.y.mul(cos(spin)))) : g;
  return centre.add(right.mul(o.x.mul(size.x))).add(up.mul(o.y.mul(size.y)));
}
const additive = (name: string): MeshBasicNodeMaterial => { const m = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending, fog: false }); m.name = name; return m; };

function flames(tex: TextureLibrary): Material {
  const { uv, varying, texture, vec2, vec3, vec4, float, mix, smoothstep, abs, max, pow } = T;
  const m = additive('flames'), { p, q } = attrs();
  const h = p.w.mul(burn.mul(1.6).sub(0.6)).mul(float(1).sub(q.z.mul(0.13)));
  const quad = face(vec3(p.x, p.y.add(h.mul(0.46)), p.z), vec2(h.mul(0.84), h), true);
  m.positionNode = quad.add(vec3(blow.x, 0, blow.y).mul(h).mul(0.11).mul(uv().y.mul(uv().y)));
  const u = uv(), seed = varying(q.x), t = env.time;
  const a = texture(tex.noise, vec2(u.x.mul(0.42).add(seed), u.y.mul(0.32).sub(t.mul(0.62)))).r;
  const b = texture(tex.noise, vec2(u.x.mul(0.95).add(seed.mul(1.7)), u.y.mul(0.62).sub(t.mul(1.05)))).g;
  const w = u.x.sub(0.5).add(a.sub(0.5).mul(u.y).mul(0.8));
  const body = float(1).sub(abs(w).mul(2).div(max(float(0.95).sub(pow(u.y.max(0.001), 1.3)), 0.02)));
  const f = smoothstep(0.1, 0.72, body.mul(0.95).add(b.sub(0.5).mul(1.05)).mul(smoothstep(0, 0.1, u.y)));
  const heat = f.mul(float(1.12).sub(u.y));
  m.colorNode = vec4(mix(vec3(0.95, 0.1, 0.008), vec3(1.45, 0.72, 0.2), smoothstep(0.12, 0.85, heat)).mul(f).mul(2.5), f);
  return m;
}

function sparks(): Material {
  const { uv, varying, vec2, vec3, vec4, smoothstep, sin, cos, fract } = T;
  const m = additive('sparks'), { p, q } = attrs();
  const life = fract(env.time.mul(q.w.mul(0.16).add(0.16)).add(q.x)), swirl = life.mul(5).add(q.z.mul(20)), old = life.mul(life);
  const c = p.xyz.add(vec3(
    sin(swirl).mul(life).mul(0.45).add(blow.x.mul(old).mul(3.4)).add(q.z.sub(0.5).mul(0.5)),
    life.mul(q.y.mul(3.4).add(2)),
    cos(swirl.mul(1.3)).mul(life).mul(0.45).add(blow.y.mul(old).mul(3.4)).add(q.w.sub(0.5).mul(0.5)),
  ));
  m.positionNode = face(c, vec2(q.y.mul(0.016).add(0.014)), false);
  const a = smoothstep(0.5, 0.1, uv().sub(0.5).length()).mul(smoothstep(1, 0.45, varying(life)));
  m.colorNode = vec4(vec3(3, 1.05, 0.22).mul(a), a);
  return m;
}

function smoke(tex: TextureLibrary): Material {
  const { uv, varying, texture, vec2, vec3, vec4, float, mix, smoothstep, sin, cos, fract, pow, positionWorld, cameraPosition, normalize, dot, max, cross, sqrt, exp } = T;
  const m = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  m.name = 'smoke';
  const { p, q } = attrs(), age = 10;
  const life = fract(env.time.div(age).add(q.x)), y = pow(life.max(0.0001), 0.8).mul(q.z.mul(1.5).add(8.5)), sway = life.mul(0.55);
  // Warm smoke climbs first and is carried off after.
  const gone = pow(life.max(0.0001), 1.5).mul(age * 0.62);
  const c = vec3(
    p.x.add(blow.x.mul(gone)).add(sin(life.mul(9).add(q.z.mul(3)).sub(env.time.mul(0.23))).mul(sway)),
    p.y.add(0.5).add(y),
    p.z.add(blow.y.mul(gone)).add(cos(life.mul(7.4).add(q.w.mul(3)).sub(env.time.mul(0.19))).mul(sway)),
  );
  const size = mix(float(0.34), float(3), life).mul(q.w.mul(0.4).add(0.8)), spin = q.w.mul(6.28).add(life.mul(1.4)).add(q.z.mul(3));
  m.positionNode = face(c, vec2(size), false, spin);
  const L = varying(life), o = uv().sub(0.5).mul(2), a0 = varying(spin);
  // Each puff is lit like a ball: pale on the moon's side, blue in the shade, orange from below.
  const f = normalize(cameraPosition.sub(positionWorld)), right = normalize(cross(vec3(0, 1, 0), f).add(vec3(1e-5, 0, 0))), up = cross(f, right);
  const ox = o.x.mul(cos(a0)).sub(o.y.mul(sin(a0))), oy = o.x.mul(sin(a0)).add(o.y.mul(cos(a0)));
  const n = right.mul(ox).add(up.mul(oy)).add(f.mul(sqrt(max(float(1).sub(o.dot(o)), 0.05))));
  const lit = smoothstep(-0.55, 0.9, dot(n, env.sunDir)), through = pow(max(dot(f.negate(), env.sunDir), 0), 4).mul(0.12);
  const under = vec3(1.5, 0.5, 0.11).mul(burn).mul(exp(varying(y).div(-1.5))).mul(smoothstep(0.9, -0.7, oy));
  const col = env.ambientSky.mul(1.3).add(env.sunColor.mul(lit.mul(0.13).add(0.02).add(through))).add(hazeColor(f.negate()).mul(0.2)).add(under);
  const near = smoothstep(0.4, 3, positionWorld.sub(cameraPosition).length());
  m.colorNode = vec4(col, texture(tex.puff, uv()).a.mul(smoothstep(0, 0.1, L)).mul(smoothstep(1, 0.4, L)).mul(0.24).mul(reek).mul(near));
  return m;
}

/** A soft halo in the air, never smaller than a point one can find from the far side of the valley. */
function halo(): Material {
  const { uv, varying, vec2, vec3, vec4, float, mix, smoothstep, cameraPosition, pow, max } = T;
  const m = additive('fire-glow'), { p } = attrs();
  const at = p.xyz.add(vec3(0, 0.45, 0)), to = cameraPosition.sub(at), dist = to.length().max(0.01);
  m.positionNode = face(at.add(to.div(dist).mul(0.5)), vec2(max(float(3.4), dist.mul(0.05))), false);
  const r = uv().sub(0.5).length().mul(2), far = varying(smoothstep(40, 200, dist)), core = smoothstep(0.2, 0.02, r).mul(far).mul(1.6);
  const a = pow(max(float(1).sub(r), 0.0001), 3.2).mul(0.3).add(core).mul(burn.mul(2).sub(1));
  m.colorNode = vec4(mix(vec3(1.25, 0.4, 0.07), vec3(1.6, 0.85, 0.35), smoothstep(0.4, 1.4, core)).mul(a), a);
  return m;
}

function quads(count: number, fill: (i: number, a: Float32Array, b: Float32Array) => void): InstancedBufferGeometry {
  const q = new PlaneGeometry(1, 1), g = new InstancedBufferGeometry(), a = new Float32Array(count * 4), b = new Float32Array(count * 4);
  for (const k of ['position', 'normal', 'uv']) g.setAttribute(k, q.getAttribute(k));
  g.setIndex(q.getIndex());
  for (let i = 0; i < count; i++) fill(i, a, b);
  g.setAttribute('iP', new InstancedBufferAttribute(a, 4)); g.setAttribute('iQ', new InstancedBufferAttribute(b, 4));
  g.instanceCount = count;
  g.boundingSphere = new Sphere(new Vector3(), 1e5);
  return g;
}

export interface FireSystem { readonly fire: CampFire; update(f: Frame): void; reset(): void }

export function createFire(ctx: BuildContext): FireSystem {
  const { root, textures, layout } = ctx, { x, z } = layout.fire, y = ctx.ground.height(x, z), r = rng(91);
  const fire = { x, y, z, level: 1, glow: FIRE.glow };
  const add = (name: string, mat: Material, order: number, count: number, fn: (k: number) => [number, number, number, number, number, number, number, number]): void => {
    const m = new Mesh(quads(count, (i, a, b) => { const v = fn(i); a.set(v.slice(0, 4), i * 4); b.set(v.slice(4), i * 4); }), mat);
    m.name = name; m.frustumCulled = false; m.renderOrder = order; m.matrixAutoUpdate = false;
    root.add(m);
  };
  const S = FIRE.size;
  add('smoke', smoke(textures), 7, 20, (k) => [x, y, z, S, (k + r() * 0.5) / 20, 0, r(), r()]);
  add('flames', flames(textures), 8, 6, (k) => { const a = k * 2.4, q = k ? S * 0.22 : 0; return [x + Math.cos(a) * q, y + 0.02, z + Math.sin(a) * q, S * (k ? 0.62 + r() * 0.3 : 1), r() * 10, 0, k % 4, r()]; });
  add('sparks', sparks(), 9, 34, () => [x, y + 0.25, z, S, r(), r(), r(), r()]);
  add('fire-glow', halo(), 10, 1, () => [x, y, z, S, 0, 0, 0, 0]);

  const { low, high } = LAMPS;
  low.name = 'fire-low'; high.name = 'fire-high';
  low.position.set(x, y + 0.6, z); high.position.set(x, y + 1.7, z);
  ctx.scene.add(low, high);

  let since = 20;
  return {
    fire,
    reset(): void { since = 20; fire.level = 1; reek.value = 1; high.position.set(x, y + 1.7, z); },
    update(f: Frame): void {
      const { t } = f;
      since = (since + f.dt) % FIRE.feed;
      // Falls together slowly, then somebody lays on wood and it catches within a few seconds.
      const fuel = since < 6 ? lerp(0.86, 1, since / 6) : lerp(1, 0.86, clamp((since - 6) / (FIRE.feed - 6)));
      const lick = 0.5 * Math.sin(t * 11) + 0.32 * Math.sin(t * 17.3 + 1.3) + 0.2 * Math.sin(t * 29.1 + 0.4) + 0.4 * Math.sin(t * 2.7);
      fire.level = clamp(fuel - 0.02 + 0.035 * lick, 0.8, 1);
      burn.value = damp(burn.value as number, fire.level, 9, f.dt);
      const v = blow.value as Vector2, w = f.wind;
      v.set(damp(v.x, w.x * w.speed, 0.7, f.dt), damp(v.y, w.z * w.speed, 0.7, f.dt));
      const k = (fire.level - 0.3) / 0.7;
      low.intensity = FIRE.low * k * (1 + 0.1 * lick); high.intensity = FIRE.high * k * (1 - 0.05 * lick);
      // The brightest tongue wanders, so shadows on the walls are never quite still.
      low.position.set(x + 0.12 * Math.sin(t * 7.1), y + 0.6 + 0.08 * Math.sin(t * 9.7), z + 0.12 * Math.sin(t * 8.3 + 2));
    },
  };
}

/** A small fire that can be lit anywhere: the raiders' own in its pit, and the one their followers sleep beside. */
export class SmallFire {
  readonly fire = { x: 0, y: -500, z: -9000, level: 0, glow: 2.6 };
  /** What it should burn like, 0 out .. 1, and how much it smokes, 1 like the ranch's. */
  want = 0; smoke = 0.1;
  private parts: { m: Mesh; g: InstancedBufferGeometry; base: Float32Array }[] = [];

  constructor(ctx: BuildContext, private root: { add(m: Mesh): unknown }, readonly size = 0.42) {
    const r = rng(191), S = size;
    const add = (name: string, mat: Material, order: number, count: number, fn: (k: number) => number[]): void => {
      const g = quads(count, (i, a, b) => { const v = fn(i); a.set(v.slice(0, 4), i * 4); b.set(v.slice(4), i * 4); }), m = new Mesh(g, mat);
      m.name = name; m.frustumCulled = false; m.renderOrder = order; m.matrixAutoUpdate = false; m.visible = false;
      this.parts.push({ m, g, base: (g.getAttribute('iP').array as Float32Array).slice() }); this.root.add(m);
    };
    add('smoke', smoke(ctx.textures), 7, 14, (k) => [0, 0, 0, S, (k + r() * 0.5) / 14, 0, r(), r() * 0.4]);
    add('flames', flames(ctx.textures), 8, 5, (k) => { const a = k * 2.4, q = k ? S * 0.24 : 0; return [Math.cos(a) * q, 0, Math.sin(a) * q, S * (k ? 0.62 + r() * 0.3 : 1), r() * 10, 0, k % 4, 0]; });
    add('sparks', sparks(), 9, 7, () => [0, 0.1, 0, S, r(), r() * 0.4, r(), r()]);
  }
  /** Moves the whole of it. */
  place(x: number, y: number, z: number): void {
    const { fire } = this;
    fire.x = x; fire.y = y; fire.z = z;
    for (const { g, base } of this.parts) {
      const at = g.getAttribute('iP') as InstancedBufferAttribute, a = at.array as Float32Array;
      for (let i = 0; i < a.length; i += 4) { a[i] = base[i] + x; a[i + 1] = base[i + 1] + y; a[i + 2] = base[i + 2] + z; }
      at.needsUpdate = true;
    }
  }
  /** `lamp` false: its light is needed elsewhere. */
  update(f: Frame, lamp: boolean): void {
    const { fire, parts } = this, { t, dt } = f, w = f.wind, v = blow.value as Vector2;
    fire.level = damp(fire.level, this.want, this.want > fire.level ? 0.9 : 2.2, dt);
    if (this.want <= 0 && fire.level < 0.01) fire.level = 0;
    const lick = 0.5 * Math.sin(t * 11) + 0.32 * Math.sin(t * 17.3 + 1.3) + 0.2 * Math.sin(t * 29.1 + 0.4) + 0.4 * Math.sin(t * 2.7), on = fire.level > 0;
    v.set(damp(v.x, w.x * w.speed, 0.7, dt), damp(v.y, w.z * w.speed, 0.7, dt));
    parts[0].m.visible = (on || this.smoke > 0.9) && this.smoke > 0.02; parts[1].m.visible = parts[2].m.visible = on;
    reek.value = damp(reek.value as number, this.smoke, 1.5, dt);
    if (on) burn.value = clamp(0.35 + 0.6 * fire.level + 0.03 * lick, 0.3, 1);
    if (!lamp) return;
    const { low } = LAMPS;
    low.intensity = fire.level * 5.5 * (1 + 0.12 * lick);
    low.position.set(fire.x + 0.05 * Math.sin(t * 7.1), fire.y + 0.38 + 0.03 * Math.sin(t * 9.7), fire.z + 0.05 * Math.sin(t * 8.3 + 2));
  }
  reset(): void { this.want = 0; this.fire.level = 0; this.smoke = 0; for (const p of this.parts) p.m.visible = false; }
}
