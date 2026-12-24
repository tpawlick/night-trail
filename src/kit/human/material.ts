import { MeshStandardNodeMaterial, type Texture } from 'three/webgpu';
import { ambientFor, env } from '../../engine/env';
import { T, type N } from '../../engine/tsl';

const { attribute, texture, float, vec2, vec3, mix, smoothstep, abs, max, min, step, fract, floor, length, clamp, mod, fwidth, atan, varying, pow, dot, normalize } = T;

/** 1 where `d` is positive, with an edge exactly one pixel wide at any distance. */
export const edge = (d: N): N => clamp(d.div(max(fwidth(d), 1e-5)).add(0.5), 0, 1);
export const band = (v: N, lo: number | N, hi: number | N): N => edge(v.sub(lo)).mul(edge(float(hi).sub(v)));
const DARK = vec3(0.022, 0.015, 0.014), BONE = vec3(0.6, 0.5, 0.36);

let shared: MeshStandardNodeMaterial | null = null;
/** One material for every body in the game: skin, hair, cotton, buckskin and wool, with faces and creases drawn in bind space. */
export const humanMaterial = (noise: Texture, wool?: Texture): MeshStandardNodeMaterial => (shared ??= build(noise, wool));

/** `wool` is the near-white cloth of the texture library (0.5 m a repeat, warp along v); it gives every garment real thread. */
function build(noise: Texture, wool?: Texture): MeshStandardNodeMaterial {
  const m = new MeshStandardNodeMaterial();
  // Eight vertex buffers is the WebGPU limit, so baked occlusion travels in the fourth bind component.
  const bind = attribute('bind', 'vec4');
  const b = bind.xyz, ao = bind.w;
  const reg = attribute('region', 'vec4');
  const P = attribute('person', 'vec4');
  const nz = (uv: N): N => texture(noise, uv);
  const bead = smoothstep(0.3, 0.6, reg.z.mul(reg.w));
  const skin = smoothstep(0.4, 0.6, reg.x).toVar();
  const hair = smoothstep(0.35, 0.65, reg.y);
  const inner = edge(reg.z.sub(0.5)).mul(bead.oneMinus()).toVar();
  const outer = edge(reg.w.sub(0.5)).mul(bead.oneMinus()).toVar();
  const plain = max(max(skin, hair), max(max(inner, outer), bead)).oneMinus();
  const base = attribute('color', 'vec3');
  const ax = abs(b.x);
  const seed = P.y;

  // Per-body constants, unpacked once per vertex.
  const pack = P.x.add(0.5);
  const srgb = vec3(floor(pack.div(4096)), floor(mod(pack, 4096).div(64)), floor(mod(pack, 64))).div(63);
  const trim = varying(pow(srgb, vec3(2.2)));
  const code = P.w.add(0.5), flag = (d: number): N => floor(mod(floor(code.div(d)), 2));
  const thongs = varying(flag(1)), hatted = varying(P.z);

  // ---------------------------------------------------------------- skin and face
  const mott = nz(b.xy.mul(2.6).add(b.z)).g;
  let s: N = base.mul(mott.mul(0.3).add(0.86));
  const cheek = smoothstep(0.03, 0.005, length(vec2(ax.sub(0.042), b.y.sub(1.608)))).mul(step(0.03, b.z));
  s = mix(s, s.mul(vec3(1.18, 0.88, 0.82)), cheek.mul(0.6));
  const wob = nz(b.xy.mul(9)).b.sub(0.5).mul(0.005);
  const face = step(0.045, b.z).mul(step(1.53, b.y)).mul(skin);
  const lip = smoothstep(1.1, 0.8, length(vec2(b.x.div(0.0235), b.y.sub(1.5757).div(0.0108)))).mul(step(0.07, b.z));
  s = mix(s, s.mul(vec3(0.86, 0.52, 0.48)), lip.mul(face).mul(0.75));
  const lipline = smoothstep(0.0016, 0.0004, abs(b.y.sub(1.5757).sub(b.x.mul(b.x).mul(2.2)))).mul(smoothstep(0.024, 0.018, ax)).mul(step(0.07, b.z));
  s = mix(s, s.mul(0.28), lipline.mul(face).mul(0.85));
  const browY = float(1.6545).add(smoothstep(0.012, 0.034, ax).mul(0.0045)).sub(smoothstep(0.034, 0.052, ax).mul(0.006));
  const brow = smoothstep(0.0044, 0.0014, abs(b.y.sub(browY).add(wob.mul(0.4)))).mul(smoothstep(0.009, 0.015, ax)).mul(smoothstep(0.052, 0.043, ax));
  s = mix(s, DARK, brow.mul(face).mul(0.78));
  const blink = step(0.975, fract(env.time.mul(0.21).add(seed.mul(7.3)))).oneMinus();
  const ex = ax.sub(0.0312);
  const open = float(1).sub(ex.mul(ex).div(0.0137 * 0.0137));
  const lidTop = open.mul(0.0052).mul(blink.mul(0.92).add(0.08));
  const ey = b.y.sub(1.6373);
  const inEye = smoothstep(-0.0004, 0.0004, min(lidTop.sub(ey), ey.add(open.mul(0.004)))).mul(step(0, open));
  const iris = length(vec2(ex, ey.sub(0.0007)));
  let eye: N = mix(vec3(0.4, 0.36, 0.32), vec3(0.045, 0.02, 0.009), smoothstep(0.0062, 0.0054, iris));
  eye = mix(eye, vec3(0.004), smoothstep(0.0029, 0.0024, iris));
  eye = eye.mul(smoothstep(0.0075, 0.001, ey).mul(0.5).add(0.5));
  eye = eye.add(smoothstep(0.0013, 0.0006, length(vec2(ex.sub(0.0016), ey.sub(0.0028)))).mul(0.45));
  const lash = smoothstep(0.0021, 0.0005, abs(ey.sub(lidTop))).mul(step(-0.1, open));
  s = mix(s, s.mul(0.16), lash.mul(face));
  s = mix(s, eye, inEye.mul(face));

  // The shadow of a beard on a man who shaved some days ago.
  s = mix(s, s.mul(0.72), hatted.mul(face).mul(smoothstep(1.6, 1.585, b.y)).mul(0.7));
  // Huarache thongs: between the toes, round the heel, a tie at the ankle.
  const fx = ax.sub(0.09), low = step(b.y, 0.17);
  const vee = band(abs(abs(fx.add(0.006)).sub(float(0.108).sub(b.z).mul(0.44))), -1, 0.0046).mul(band(b.z, 0.018, 0.108)).mul(step(0.024, b.y));
  const tie = band(abs(b.y.sub(0.096).sub(b.z.mul(0.32))), -1, 0.0062);
  const loop = band(abs(b.z.sub(0.012).sub(b.y.sub(0.03).mul(-0.3))), -1, 0.005).mul(band(b.y, 0.014, 0.098)).mul(step(0.02, abs(fx)));
  const heel = band(abs(b.y.sub(0.05).add(b.z.mul(0.25))), -1, 0.005).mul(step(b.z, 0.012)).mul(step(0.02, b.y));
  const lace = max(max(vee, tie), max(loop, heel)).mul(low).mul(skin).mul(thongs).toVar();
  const twist = fract(b.x.add(b.z).add(b.y).mul(150)).sub(0.5).abs().mul(1.1).add(0.55);
  s = mix(s, vec3(0.1, 0.055, 0.028).mul(twist), lace);

  // ---------------------------------------------------------------- cotton and wool
  const u = atan(b.x, b.z).div(Math.PI * 2).add(0.5);
  const yarn = wool ? texture(wool, vec2(u.mul(3), b.y.mul(3))).g.mul(1.45) : nz(vec2(u.mul(23), b.y.mul(9))).g.mul(0.5).add(0.72);
  const rumple = nz(vec2(b.x.add(b.z).mul(2.2), b.y.mul(1.5).add(seed))).r, wear = nz(vec2(u.mul(3), b.y.mul(24))).r;
  // Cotton worn for weeks: washed out on the folds, grey with dust and smoke in the hollows and at the ends.
  const cotton = base.mul(yarn.mul(0.34).add(0.7)).mul(rumple.mul(0.5).add(0.76)).mul(wear.mul(0.16).add(0.92)).toVar();
  const grime = smoothstep(0.62, 0.2, b.y).mul(0.42).add(smoothstep(0.45, 0.2, rumple).mul(0.3));
  const inside = mix(cotton, cotton.mul(vec3(0.66, 0.54, 0.42)), grime);
  // Serape: bands across the cloth, a broad one and thin ones, by plain threads.
  const sv = fract(b.y.mul(3.1).add(0.12));
  const stripes = max(band(sv, 0.04, 0.2), max(band(sv, 0.27, 0.3), band(sv, 0.93, 0.965)));
  const outside = mix(mix(base, trim, stripes), BONE, max(band(sv, 0.215, 0.235), band(sv, 0.985, 1.0))).mul(yarn).mul(wear.mul(0.34).add(0.8));
  const o: N = mix(inside, outside, outer);

  // ---------------------------------------------------------------- hide
  const nap = nz(b.xy.mul(3).add(b.z.mul(2))).g, blot = nz(vec2(b.x.sub(b.z), b.y).mul(0.9).add(seed)).r, grain = nz(vec2(b.x.add(b.z.mul(0.7)), b.y).mul(11)).a;
  // Smoke-tanned buckskin darkens where hands and dirt have been, and shines a little there.
  const hide = base.mul(nap.mul(0.34).add(0.66)).mul(blot.mul(0.6).add(0.68)).mul(grain.mul(0.2).add(0.9));
  const dusty = smoothstep(0.16, 0.0, b.y).mul(0.55);

  // ---------------------------------------------------------------- hair and the rest
  const strands = nz(vec2(b.x.mul(9).add(b.z.mul(6)), b.y.mul(0.8))).r.mul(0.6).add(nz(vec2(b.x.mul(27).add(b.z.mul(21)), b.y.mul(1.7))).g.mul(0.6));
  let col: N = s.mul(skin);
  col = col.add(base.mul(strands.mul(1.7).add(0.15)).mul(hair));
  col = col.add(o.mul(max(inner, outer)));
  col = col.add(mix(hide, vec3(0.22, 0.145, 0.09), dusty).mul(plain));
  col = col.add(base.mul(bead));
  m.colorNode = max(col.mul(ao), vec3(0.002));
  const woven = max(inner, outer);
  m.roughnessNode = mix(skin.mul(mix(float(0.58), float(0.95), lace)).add(hair.mul(0.46)).add(woven.mul(0.93)).add(plain.mul(blot.mul(0.25).add(0.66))).add(bead.mul(0.3)), float(0.12), inEye.mul(face));
  m.metalnessNode = bead.mul(0.85);
  // Light scattering through skin softens the terminator; wool glows a little at grazing angles.
  const lit = clamp(dot(T.normalWorld, env.sunDir).add(0.45).div(1.45), 0, 1);
  const view = normalize(T.cameraPosition.sub(T.positionWorld));
  const fuzz = pow(clamp(dot(T.normalWorld, view), 0, 1).oneMinus(), 3);
  m.emissiveNode = s.mul(skin).mul(vec3(1, 0.42, 0.26)).mul(env.sunColor).mul(lit.mul(lit)).mul(0.03).add(o.mul(woven).mul(env.ambientSky).mul(fuzz).mul(0.5))
    // The same starlit floor that ground and walls have, so nobody turns into a black hole.
    .add(col.mul(ao).mul(ambientFor(T.normalWorld)).mul(1.15))
    // Moonlight catching the edge of a shoulder: what tells a man from a bush at night.
    .add(env.sunColor.mul(fuzz).mul(T.smoothstep(-0.45, 0.5, dot(T.normalWorld, env.sunDir))).mul(ao).mul(0.13));
  return m;
}
