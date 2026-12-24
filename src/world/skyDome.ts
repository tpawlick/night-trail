/** Sky shading: clear air from the tables, afterglow, cirrus, sun, stars, Milky Way and moon. */
import {
  BackSide, ClampToEdgeWrapping, Color, DataTexture, DataUtils, HalfFloatType, LinearFilter, MeshBasicNodeMaterial, RGBAFormat, Vector3, type Texture,
} from 'three/webgpu';
import { env, hazeColor } from '../engine/env';
import { T, shared, type N } from '../engine/tsl';
import { LH, LW, sky } from './skyModel';

const { Fn, texture, vec2, vec3, vec4, float, max, min, dot, normalize, sqrt, acos, smoothstep, pow, mix, exp, abs, positionWorld, cameraPosition, hash, floor, fract, length, clamp } = T;

/** Sky-only state that other modules need to agree on. */
export const heaven = {
  /** Flat direction of the true sun, also after it has set and the moon lights the land. */
  sunFlat: shared(new Vector3(0, 0, 1)),
  /** 0..1 strength of the warm band left behind by the sun. */
  afterglow: shared(0),
  glowLow: shared(new Color(1.0, 0.42, 0.13)), glowHigh: shared(new Color(0.62, 0.24, 0.42)),
  clouds: shared(0.3),
  /** Grey ceiling drawn over the sky by rain, snowfall and deep mist: strength and colour. */
  veil: shared(0), veilColor: shared(new Color(0.6, 0.62, 0.65)),
  sunDisc: shared(new Vector3(0, 1, 0)),
  moon: shared(new Vector3(0, 1, 0)),
};

function lut(): DataTexture {
  const t = new DataTexture(new Uint16Array(LW * LH * 4), LW, LH, RGBAFormat, HalfFloatType);
  t.magFilter = t.minFilter = LinearFilter; t.wrapS = t.wrapT = ClampToEdgeWrapping; t.needsUpdate = true;
  return t;
}
const rayleigh = lut(), mie = lut();

/** Fills the tables a few rows at a time and shows them only when a whole sky is ready. */
export class SkyTables {
  private row = LH;
  private sunY = 9;
  private wanted = 9;
  private odd = false;
  private r = new Uint16Array(LW * LH * 4);
  private m = new Uint16Array(LW * LH * 4);

  aim(sunY: number): void { this.wanted = sunY; }
  /** A twentieth of a degree is the least change worth a new table. */
  get busy(): boolean { return this.row < LH || Math.abs(this.wanted - this.sunY) > 8e-4; }

  /** One frame's share: a row every second frame while the sun creeps along the route, more while it glides. */
  creep(fast: boolean): void {
    this.odd = !this.odd;
    if (fast || this.odd) this.step(0, fast ? 4 : 1);
  }

  /** Work until `ms` milliseconds have passed or `rows` rows are done, whichever comes later. */
  step(ms: number, rows = 1): void {
    if (!this.busy) return;
    const t0 = performance.now();
    let done = 0;
    if (this.row >= LH) { this.sunY = this.wanted; this.row = 0; }
    const half = DataUtils.toHalfFloat;
    while (this.row < LH) {
      const j = this.row++, y = (j / (LH - 1)) ** 2;
      for (let i = 0; i < LW; i++) {
        const c = sky(y, Math.cos((i / (LW - 1)) * Math.PI), this.sunY), k = (j * LW + i) * 4;
        for (let q = 0; q < 3; q++) { this.r[k + q] = half(c[q]); this.m[k + q] = half(c[q + 3]); }
        this.r[k + 3] = this.m[k + 3] = 15360;
      }
      if (++done >= rows && performance.now() - t0 > ms && this.row < LH) return;
    }
    (rayleigh.image.data as unknown as Uint16Array).set(this.r); (mie.image.data as unknown as Uint16Array).set(this.m);
    rayleigh.needsUpdate = mie.needsUpdate = true;
  }
}

const flatten = (d: N): N => normalize(vec3(d.x, 0.0001, d.z));

/** Radiance of the cloudless sky. */
export const clearSky = Fn(([dir]: N[]) => {
  const y = max(dir.y, 0);
  const u = acos(clamp(dot(flatten(dir), flatten(heaven.sunFlat)), -1, 1)).div(Math.PI);
  const q = vec2(u.mul((LW - 1) / LW).add(0.5 / LW), sqrt(y).mul((LH - 1) / LH).add(0.5 / LH));
  const c = dot(dir, heaven.sunDisc), g = 0.77;
  const ph = float((1 - g * g) / (4 * Math.PI)).div(pow(max(float(1 + g * g).sub(c.mul(2 * g)), 0.001), 1.5));
  const air = texture(rayleigh, q).level(0).rgb.add(texture(mie, q).level(0).rgb.mul(ph));
  const dark = mix(vec3(0.036, 0.05, 0.122), vec3(0.008, 0.013, 0.044), pow(y, 0.55));
  // Afterglow: ember at the horizon, rose above it, gone overhead.
  const toward = pow(dot(flatten(dir), heaven.sunFlat).mul(0.5).add(0.5), 2.6);
  const band = heaven.glowLow.mul(exp(y.mul(-15))).add(heaven.glowHigh.mul(exp(y.mul(-5.2)).mul(0.55)));
  const col = air.add(dark.mul(env.night)).add(band.mul(toward.mul(0.92).add(0.08)).mul(heaven.afterglow));
  return mix(col, hazeColor(dir), exp(y.mul(-17)).mul(0.92));
});

export function skyMaterial(noise: Texture, reflections: boolean): MeshBasicNodeMaterial {
  const m = new MeshBasicNodeMaterial({ side: BackSide, depthWrite: false, fog: false });
  m.name = reflections ? 'sky-reflected' : 'sky';
  m.colorNode = Fn(() => {
    const dir = normalize(positionWorld.sub(cameraPosition));
    const col = clearSky(dir).toVar();
    const up = smoothstep(0.015, 0.2, dir.y);

    // Ice cloud combed by the high wind: long fibres, torn into fields.
    const p = dir.xz.div(max(dir.y, 0).add(0.14)), drift = env.time.mul(0.0009);
    const warp = texture(noise, p.mul(0.08).add(drift)).level(0).rg.sub(0.5).mul(0.42);
    const comb = texture(noise, vec2(p.x.mul(0.05).add(p.y.mul(0.1)), p.y.mul(0.34).sub(p.x.mul(0.19))).add(warp).add(drift)).level(0).toVar();
    const mass = texture(noise, p.mul(0.043).add(warp.mul(0.35)).add(drift.mul(1.7)).add(0.37)).level(0).toVar();
    const cover = heaven.clouds.mul(0.62);
    const field = mass.g.mul(0.62).add(mass.b.mul(0.18)).add(comb.r.mul(0.5));
    const cirrus = smoothstep(float(0.93).sub(cover.mul(0.46)), float(1.16).sub(cover.mul(0.3)), field).mul(comb.a.mul(0.75).add(0.4)).toVar();
    const c = dot(dir, heaven.sunDisc);
    const lit = env.glow.mul(pow(max(c, 0), 7).mul(0.42).add(0.135)).add(env.ambientSky.mul(0.95))
      .add(heaven.glowHigh.mul(heaven.afterglow).mul(0.85).mul(dot(flatten(dir), heaven.sunFlat).mul(0.5).add(0.6)));
    col.assign(mix(col, lit, min(cirrus.mul(up).mul(0.8), 0.86)));

    // Overcast closes the horizon first and always leaves the zenith a little thinner.
    const ceiling = heaven.veil.mul(mix(float(1), float(0.72), smoothstep(0, 0.9, dir.y))).mul(mass.g.sub(0.5).mul(0.5).add(1)).clamp(0, 1).toVar();
    col.assign(mix(col, heaven.veilColor.mul(mass.r.sub(0.5).mul(0.35).add(1)), ceiling));
    const open = ceiling.oneMinus().mul(ceiling.oneMinus()).toVar();

    if (!reflections) {
      const above = smoothstep(-0.01, 0.012, dir.y);
      col.addAssign(env.glow.mul(smoothstep(0.99986, 0.99995, c).mul(34)).mul(above).mul(open));
      col.addAssign(env.glow.mul(pow(max(c, 0), 1100).mul(0.62).add(pow(max(c, 0), 90).mul(0.055))).mul(open));

      // Stars are only looked for once it is dark enough to see one.
      {
        const s = dir.mul(165), cell = floor(s);
        const h = hash(cell.x.add(cell.y.mul(157)).add(cell.z.mul(311)).add(50000));
        const tw = T.sin(env.time.mul(h.mul(3).add(1)).add(h.mul(60))).mul(0.22).add(0.78);
        const star = smoothstep(0.984, 1, h).mul(smoothstep(0.3, 0.05, length(fract(s).sub(0.5)))).mul(tw).mul(smoothstep(0.03, 0.34, dir.y));
        // The Milky Way.
        const across = abs(dot(dir, normalize(vec3(0.62, 0.34, -0.71))));
        const river = pow(max(across.oneMinus(), 0), 8).mul(comb.g.mul(0.9).add(mass.r.mul(0.7)).sub(0.32).max(0)).mul(smoothstep(0.55, 0.42, mass.a).mul(0.6).add(0.4));
        const clear = open.mul(cirrus.mul(0.8).oneMinus()).mul(smoothstep(0.35, 0.95, env.night));
        col.addAssign(vec3(0.82, 0.9, 1.05).mul(star.mul(1.5)).add(vec3(0.62, 0.66, 0.95).mul(river.mul(0.15))).mul(clear));
      }
      // A half moon, tilted, a little larger than life. Cloud over it leaves only the glow.
      const mc = dot(dir, heaven.moon), R = 0.021, mr = normalize(T.cross(vec3(0, 1, 0), heaven.moon)), mu = T.cross(heaven.moon, mr);
      const q = vec2(dot(dir, mr), dot(dir, mu)).div(R).toVar(), disc = smoothstep(1, 0.94, q.length()).mul(T.step(0, mc));
      const side = q.x.mul(0.86).add(q.y.mul(0.5)), across2 = q.y.mul(0.86).sub(q.x.mul(0.5));
      const lit2 = smoothstep(-0.05, 0.1, side.add(sqrt(max(float(1).sub(across2.mul(across2)), 0)).mul(0.12)));
      const maria = texture(noise, q.mul(0.16).add(0.3)).level(0).r.mul(0.5).add(0.62), bare = env.sunColor.z.sub(0.33).div(0.79).clamp(0, 1);
      col.addAssign(vec3(0.95, 0.96, 1.0).mul(disc.mul(lit2.mul(maria).mul(1.7).add(0.018)).mul(bare.mul(0.85).add(0.15)).add(pow(max(mc, 0), 700).mul(0.1)).add(pow(max(mc, 0), 60).mul(0.028)).add(pow(max(mc, 0), 9).mul(0.012))).mul(open));
      return vec4(col, 1);
    }
    // Reflections and image light see bright ground and cloud below the horizon.
    return vec4(mix(col, env.ambientGround.mul(1.15), smoothstep(0.02, -0.1, dir.y)), 1);
  })();
  return m;
}
