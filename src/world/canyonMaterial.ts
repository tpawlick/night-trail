/**
 * How the ground looks by moonlight. One shading graph in two cuts: `near` reads every texture and the real
 * shadows, `far` only colours, big shapes and the baked shade. A third, simpler graph paints the land beyond.
 * All three are made once and live as long as the page.
 */
import { Color, MeshLambertNodeMaterial, SRGBColorSpace, type DataArrayTexture, type Texture } from 'three/webgpu';
import { GROUND_LAYER as G, type TextureLibrary } from '../core/contracts';
import { ambientFor, env } from '../engine/env';
import { T, type N } from '../engine/tsl';
import { clearOf, land, landUV } from './canyonTextures';
import { GROUND_MEAN } from './texels';

const {
  Fn, If, attribute, textureLoad, ivec2, vec2, vec3, vec4, float, int, mix, max, abs, dot, cross, sign, normalize, smoothstep, clamp, select, sqrt, round,
  positionWorld, cameraPosition, dFdx, dFdy, transformNormalToView, positionGeometry,
} = T;

/** By layer in the order of GROUND_LAYER: metres per repeat, and a tint that turns the painted ground into this canyon's. */
const LOOK: [number, number, number, number][] = [
  [2.3, 0.95, 1, 0.95], [2.9, 1.04, 1.02, 0.96], [2.7, 1, 0.98, 0.96], [6.5, 1.12, 0.92, 0.82], [2.2, 0.96, 0.84, 0.74], [3.4, 1.02, 0.97, 0.9], [6.2, 0.98, 0.76, 0.6], [1.9, 0.98, 0.9, 0.82],
];
const linear = new Color();
/** Mean colour of each layer after tinting, in linear light: what is left of it far away. */
const MEAN = GROUND_MEAN.map((m, l) => { linear.setRGB(m[0] / 255, m[1] / 255, m[2] / 255, SRGBColorSpace); return [linear.r * LOOK[l][1], linear.g * LOOK[l][2], linear.b * LOOK[l][3]] as const; });
const mean = (l: number): N => vec3(...MEAN[l]);
const gain = (l: number): N => vec4(LOOK[l][1], LOOK[l][2], LOOK[l][3], 1 / LOOK[l][0]);
/** Tint and repeats per metre of a cover that is only known while shading. */
const gainOf = (id: N): N => select(id.lessThan(0.5), gain(G.turf), select(id.lessThan(1.5), gain(G.grama), select(id.lessThan(2.5), gain(G.earth), select(id.lessThan(4.5), gain(G.scree), select(id.lessThan(5.5), gain(G.sand), gain(G.gravel))))));
/** Far off, rock is read at this many times its size, so cliffs keep joints one can see. */
const COARSE = 3.7;

/**
 * Skylight in the shade, a little stronger from one side. With the same light on every upright face a shaded
 * wall loses all its buttresses and looks cut out of paper.
 */
const shadeFor = (n: N): N => {
  const s = env.sunDir, side = normalize(vec2(s.x.mul(0.6).sub(s.z.mul(0.8)), s.z.mul(0.6).add(s.x.mul(0.8))).add(1e-4));
  return ambientFor(n).mul(dot(n.xz, side).mul(0.42).add(1));
};

/** Tilt a world normal by a height value, using how that height changes from pixel to pixel. */
const perturb = Fn(([n, h, k]: N[]) => {
  const px = dFdx(positionWorld), py = dFdy(positionWorld), r1 = cross(py, n), r2 = cross(n, px), det = dot(px, r1);
  const grad = sign(det).mul(dFdx(h).mul(r1).add(dFdy(h).mul(r2)));
  return normalize(abs(det).mul(n).sub(grad.mul(k)).add(n.mul(1e-9)));
});

/** The two strongest of six covers: layer ids, and weights above the third so that a swap never shows. */
const strongest = Fn(([w, v]: N[]) => {
  const a = float(0).toVar(), b = float(0).toVar(), c = float(0).toVar(), ia = float(G.earth).toVar(), ib = float(G.grama).toVar();
  const offer = (q: N, id: number): void => {
    If(q.greaterThan(a), () => { c.assign(b); b.assign(a); ib.assign(ia); a.assign(q); ia.assign(id); })
      .ElseIf(q.greaterThan(b), () => { c.assign(b); b.assign(q); ib.assign(id); })
      .ElseIf(q.greaterThan(c), () => { c.assign(q); });
  };
  offer(w.x, G.turf); offer(w.y, G.grama); offer(w.z, G.earth); offer(w.w, G.scree); offer(v.x, G.sand); offer(v.y, G.gravel);
  return vec4(ia, ib, a.sub(c), b.sub(c));
});

/** Handed from the colour graph to the normal and glow slots of the same pixel. */
const outNormal: N = T.property('vec3', 'landNormal'), outGlow: N = T.property('vec3', 'landGlow');

/** Level beds of the canyon: broad ones as x, thin ones as y, both 0..1. */
const bedUV = (v: N): N => vec2(v.x.mul(0.8).add(v.z.mul(0.6)).mul(1 / 190), v.y.mul(1 / 21));
const thinUV = (v: N): N => vec2(v.x.mul(0.6).sub(v.z.mul(0.8)).mul(1 / 70), v.y.mul(1 / 5.2));

function shade(mat: MeshLambertNodeMaterial, far: boolean, layers: DataArrayTexture, noise: Texture): void {
  mat.colorNode = Fn(() => {
    const P = positionWorld, xz = P.xz, uv = landUV(xz).toVar();
    const nn = land.relief.sample(uv).xy.toVar(), v = land.veil.sample(uv).toVar(), a = land.layA.sample(uv).toVar(), b = land.layB.sample(uv).toVar();
    const nMap = normalize(vec3(nn.x, sqrt(max(float(1).sub(dot(nn, nn)), 0.02)), nn.y)).toVar();
    const dist = P.sub(cameraPosition).length().toVar();
    const macro = T.texture(noise, xz.mul(1 / 83)).toVar();
    // The true face of the triangle decides which way rock is laid: the smooth normal still points up where a wall begins.
    const gx = dFdx(P).toVar(), gy = dFdy(P).toVar(), raw = normalize(cross(gx, gy).add(vec3(0, 1e-12, 0))).toVar(), face = raw.mul(sign(dot(raw, nMap).add(1e-6))).toVar();
    const upright = face.y.lessThan(0.7).toVar(), acrossX = abs(face.x).greaterThan(abs(face.z)).toVar();
    const lay = (q: N): N => select(upright, select(acrossX, q.zy, q.xy), q.xz);
    const mid = T.texture(noise, lay(P).mul(1 / 13.7).add(0.31)).grad(lay(gx).mul(1 / 13.7), lay(gy).mul(1 / 13.7)).toVar();

    // ---- what lies here ----
    const rock = clamp(max(b.z, smoothstep(0.86, 0.66, mix(face.y, nMap.y, 0.6).add(mid.g.sub(0.5).mul(0.22)))), 0, 1).toVar();
    const wSand = a.x, wEarth = a.y, wGravel = a.z, wScree = a.w, wTurf = b.x.mul(0.8);
    const wGrama = max(float(1).sub(wSand).sub(wEarth).sub(wGravel.mul(0.8)).sub(wScree).sub(wTurf), 0).toVar();
    const cover = max(wSand.add(wEarth).add(wGravel).add(wScree).add(wTurf).add(wGrama), 0.001);
    const flat = mean(G.sand).mul(wSand).add(mean(G.earth).mul(wEarth)).add(mean(G.gravel).mul(wGravel)).add(mean(G.scree).mul(wScree)).add(mean(G.turf).mul(wTurf)).add(mean(G.grama).mul(wGrama)).div(cover).toVar();

    // ---- beds of sandstone, level round the whole canyon ----
    const bed = float(0.5).toVar(), thin = float(0.5).toVar(), stony = rock.greaterThan(0.02).toVar();
    If(stony, () => {
      bed.assign(smoothstep(0.32, 0.68, T.texture(noise, bedUV(P)).grad(bedUV(gx), bedUV(gy)).g));
      thin.assign(smoothstep(0.3, 0.72, T.texture(noise, thinUV(P)).grad(thinUV(gx), thinUV(gy)).a));
    });
    // Dark varnish runs down pale walls; dark beds are shalier.
    const slaty = smoothstep(0.62, 0.3, bed.add(macro.g.sub(0.5).mul(0.5))).mul(land.high.mul(smoothstep(0.8, 0.93, nMap.y)).oneMinus()).toVar(), flatRock = mix(mean(G.stone), mean(G.slate).mul(1.5), slaty.mul(0.75)).toVar();

    const cCol = flat.toVar(), cH = float(0.5).toVar(), rCol = flatRock.toVar(), rH = float(0.5).toVar();
    If(stony.and(dist.lessThan(620)), () => {
      const slate = slaty.greaterThan(0.55).toVar(), id = int(select(slate, float(G.slate), float(G.stone))).toVar(), g = select(slate, gain(G.slate).mul(vec4(1.5, 1.5, 1.5, 1)), gain(G.stone)).toVar();
      const big = g.w.div(COARSE).toVar(), k = far ? float(1) : smoothstep(14, 46, dist).toVar(), t = vec4(flatRock, 0.5).toVar();
      if (!far) If(k.lessThan(0.985), () => { t.assign(T.texture(layers, lay(P).mul(g.w)).depth(id).grad(lay(gx).mul(g.w), lay(gy).mul(g.w))); t.rgb.mulAssign(g.rgb); });
      If(k.greaterThan(0.015), () => {
        const c = T.texture(layers, lay(P).mul(big)).depth(id).grad(lay(gx).mul(big), lay(gy).mul(big)).toVar();
        t.assign(mix(t, vec4(c.rgb.mul(g.rgb), c.a), k));
      });
      const fade = smoothstep(620, 260, dist);
      rCol.assign(mix(flatRock, t.rgb, fade.mul(0.85))); rH.assign(mix(float(0.5), t.a, fade));
    });

    const churn = b.y, road = mix(b.w.mul(255 / 64), float(4), land.high).toVar(), duff = b.w.mul(land.high).toVar();
    if (!far) {
      const plain = smoothstep(26, 110, dist).toVar();
      If(rock.lessThan(0.985).and(plain.lessThan(0.985)), () => {
        const top = strongest(vec4(wTurf, wGrama, wEarth, wScree), vec2(wSand, wGravel)).toVar();
        // Turn the plan, so that layers never line up with the world or with each other.
        const turn = (q: N): N => vec2(q.x.mul(0.8).sub(q.z.mul(0.6)), q.x.mul(0.6).add(q.z.mul(0.8)));
        const pick = (id: N, g: N): N => T.texture(layers, turn(P).mul(g.w)).depth(int(id)).grad(turn(gx).mul(g.w), turn(gy).mul(g.w));
        const g1 = gainOf(top.x).toVar(), ta = pick(top.x, g1).toVar();
        cCol.assign(ta.rgb.mul(g1.rgb)); cH.assign(ta.a);
        If(top.w.greaterThan(0.01), () => {
          const g2 = gainOf(top.y).toVar(), tb = pick(top.y, g2).toVar();
          const ka = top.z.add(ta.a.mul(0.62)), kb = top.w.add(tb.a.mul(0.62).mul(smoothstep(0, 0.14, top.w))), m = smoothstep(-0.16, 0.16, kb.sub(ka)).toVar();
          cCol.assign(mix(cCol, tb.rgb.mul(g2.rgb), m)); cH.assign(mix(ta.a, tb.a, m));
        });
        // Hoof prints, and the two ruts of the ox-cart.
        const pits = T.texture(noise, xz.mul(1 / 1.9)).grad(gx.xz.mul(1 / 1.9), gy.xz.mul(1 / 1.9)).toVar();
        const dent = smoothstep(0.56, 0.36, pits.g).mul(churn), rut = smoothstep(0.2, 0.07, abs(road.sub(0.74)).add(pits.r.sub(0.5).mul(0.1))).mul(smoothstep(0.35, 0.7, wEarth));
        const low = max(dent, rut).toVar();
        cH.assign(mix(cH, cH.mul(0.35), low)); cCol.mulAssign(low.mul(-0.42).add(1));
        cCol.assign(mix(cCol, flat, plain)); cH.assign(mix(cH, float(0.5), plain));
      });
    }

    // Needles of many years: rust and straw, combed by the rain into little drifts.
    const drift = mid.r.mul(0.9).add(macro.g.mul(0.5)).add(cH.mul(0.5)), litter = mix(vec3(0.085, 0.05, 0.03), vec3(0.34, 0.215, 0.125), smoothstep(0.45, 1.3, drift));
    cCol.assign(mix(cCol, litter, duff.mul(0.82)));

    const bare = (far ? smoothstep(0.34, 0.66, rock.add(mid.a.sub(0.5).mul(0.5))) : smoothstep(0.38, 0.62, rock.add(rH.sub(cH).mul(0.42)).add(mid.a.sub(0.5).mul(0.35)))).mul(smoothstep(0.01, 0.06, rock)).toVar();
    const height = mix(cH, rH.mul(1.25), bare).toVar(), col = mix(cCol, rCol, bare).toVar();
    // Bands: pale and dark courses, thin partings, iron stains.
    col.mulAssign(mix(vec3(1), mix(vec3(0.62, 0.6, 0.62), vec3(1.26, 1.14, 1.02), bed).mul(thin.mul(0.34).add(0.8)), bare));
    col.assign(mix(col, col.mul(vec3(1.16, 0.84, 0.62)), smoothstep(0.5, 0.75, macro.g).mul(bare).mul(0.6)));
    col.mulAssign(mix(float(1), mid.r.mul(1.1).add(0.42), bare.mul(0.8)).mul(macro.r.mul(0.5).add(0.76)));
    // Grass keeps its tussocks as light and dark long after the blades are too small to draw.
    const grassy = wGrama.add(wTurf).mul(bare.oneMinus()).mul(smoothstep(18, 80, dist)).toVar();
    col.mulAssign(mix(float(1), mid.a.mul(1.1).add(0.44), grassy));
    // Pale silver on the open flats, darker in hollows; wet sand is dark.
    col.mulAssign(mix(vec3(1), mix(vec3(0.82, 0.86, 0.86), vec3(1.3, 1.24, 1.14), smoothstep(0.36, 0.68, macro.g.mul(0.6).add(mid.g.mul(0.4)))), wGrama.mul(bare.oneMinus())));
    col.mulAssign(b.x.mul(bare.oneMinus()).mul(-0.4).add(1));
    col.mulAssign(clamp(v.w, 0.5, 1.2));

    // ---- which way it faces ----
    // Snapping the normal of bare rock makes planes that take the light whole.
    const jit = vec3(macro.g, mid.g, mid.r).sub(0.5).mul(0.85), planed = normalize(round(nMap.mul(3.6).add(jit)).div(3.6).add(nMap.mul(0.55)));
    const n0 = normalize(mix(mix(nMap, planed, bare.mul(0.45)), face, bare.mul(far ? 0.3 : 0.38))).toVar();
    const relief = far ? mid.r.add(thin.mul(0.5)).add(height.mul(1.1)).mul(bare).add(mid.a.mul(grassy).mul(0.4)) : height;
    const n = perturb(n0, relief, far ? float(1.2) : smoothstep(70, 5, dist).mul(mix(0.04, 0.085, bare))).toVar();
    outNormal.assign(n);

    const cavity = far ? height.mul(0.35).add(0.76) : smoothstep(0.08, 0.6, height).mul(0.42).add(0.64);
    outGlow.assign(col.mul(shadeFor(n)).mul(cavity).mul(clamp(v.w, 0.45, 1.05)));
    // Moonlit floor and ledges throw a little light back onto steep rock, so a shaded cliff keeps its form.
    outGlow.addAssign(col.mul(env.sunColor).mul(bare).mul(nMap.y.oneMinus()).mul(height.mul(0.6).add(0.7)).mul(0.045));
    // Ground past the bubble reads no shadow map: what shades it is baked.
    return vec4(far ? col.mul(clearOf(v, v.z, xz)) : col, 1);
  })();
  mat.normalNode = transformNormalToView(outNormal);
  mat.emissiveNode = outGlow;
}

export interface LandMaterials { near: MeshLambertNodeMaterial; far: MeshLambertNodeMaterial; beyond: MeshLambertNodeMaterial }
let built: LandMaterials | null = null;

export function landMaterials(tex: TextureLibrary): LandMaterials {
  if (built) return built;
  const layers = tex.ground as DataArrayTexture;
  const patch = (far: boolean): MeshLambertNodeMaterial => {
    const m = new MeshLambertNodeMaterial();
    m.name = far ? 'land-far' : 'land-near';
    const off = attribute('aOffset', 'vec3'), odd = attribute('aOdd', 'vec2'), cell = off.xy.add(positionGeometry.xz);
    const at = (c: N): N => textureLoad(land.height, ivec2(c)).r;
    // Ease toward the next coarser grid before a patch changes to it: detail melts, never pops.
    const h = mix(at(cell), at(cell.add(odd)).add(at(cell.sub(odd))).mul(0.5), off.z);
    m.positionNode = vec3(cell.x.mul(land.corner.z).add(land.corner.x), h.add(positionGeometry.y.mul(7)), cell.y.mul(land.corner.z).add(land.corner.y));
    shade(m, far, layers, tex.noise);
    return m;
  };
  return (built = { near: patch(false), far: patch(true), beyond: beyond(layers, tex.noise) });
}

/** The land nobody reaches: rim country, the desert below it, and mesas standing in the haze. */
function beyond(layers: DataArrayTexture, noise: Texture): MeshLambertNodeMaterial {
  const m = new MeshLambertNodeMaterial();
  m.name = 'land-beyond';
  m.colorNode = Fn(() => {
    const P = positionWorld, dist = P.sub(cameraPosition).length().toVar(), nW = normalize(T.normalWorldGeometry).toVar();
    const gx = dFdx(P).toVar(), gy = dFdy(P).toVar(), acrossX = abs(nW.x).greaterThan(abs(nW.z)), upright = nW.y.lessThan(0.7).toVar();
    const lay = (q: N): N => select(upright, select(acrossX, q.zy, q.xy), q.xz);
    // Near the edge of the map a few metres matter, out by the mesas only hundreds do.
    const near = T.texture(noise, lay(P).mul(1 / 27)).grad(lay(gx).mul(1 / 27), lay(gy).mul(1 / 27)).toVar(), wide = T.texture(noise, lay(P).mul(1 / 310)).grad(lay(gx).mul(1 / 310), lay(gy).mul(1 / 310)).toVar();
    const beds = (s: number): N => { const f = (q: N): N => vec2(q.x.add(q.z).mul(0.0007), q.y.mul(1 / s)); return T.texture(noise, f(P)).grad(f(gx), f(gy)).g; };
    const steep = smoothstep(0.88, 0.62, nW.y.add(near.g.sub(0.5).mul(0.2))).toVar();
    const bed = smoothstep(0.32, 0.68, mix(beds(24), beds(190), smoothstep(500, 1100, dist))).toVar();
    const col = mix(mix(mean(G.grama), mean(G.scree).mul(0.8), smoothstep(0.35, 0.65, wide.g.add(near.g.sub(0.5).mul(0.5)))), mean(G.stone), steep).toVar();
    If(dist.lessThan(140), () => {
      const s = 1 / 2.4, t = T.texture(layers, lay(P).mul(s)).depth(int(select(upright, float(G.stone), float(G.gravel)))).grad(lay(gx).mul(s), lay(gy).mul(s));
      col.mulAssign(mix(vec3(1), t.rgb.mul(3.4), smoothstep(140, 50, dist).mul(0.8)));
    });
    col.mulAssign(mix(vec3(1), mix(vec3(0.6, 0.58, 0.6), vec3(1.24, 1.12, 1), bed), steep));
    col.mulAssign(near.r.mul(0.7).add(0.62).mul(wide.r.mul(0.6).add(0.7)));
    const k = smoothstep(1400, 200, dist), n = perturb(nW, near.r.mul(k).mul(2.2).add(wide.r.mul(16)), float(1)).toVar();
    outNormal.assign(n);
    outGlow.assign(col.mul(shadeFor(n)));
    return vec4(col, 1);
  })();
  m.normalNode = transformNormalToView(outNormal);
  m.emissiveNode = outGlow;
  return m;
}
