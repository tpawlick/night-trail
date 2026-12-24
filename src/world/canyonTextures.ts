/**
 * The land as textures, one texel per half metre. The texture nodes exist from the start and are pointed at
 * the real maps when the workers have made them, so light and ground can be built in any order and no
 * pipeline is ever rebuilt. The moon's own shadow asks the same maps as the ground does.
 */
import {
  ClampToEdgeWrapping, DataTexture, FloatType, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, NearestFilter, NoColorSpace, RGBAFormat, RGFormat, RedFormat,
  UnsignedByteType, Vector2, Vector3, type PixelFormat, type Texture,
} from 'three/webgpu';
import { T, shared, type N } from '../engine/tsl';
import { BASIN } from './canyonShape';
import type { Grid } from './grid';

const { Fn, float, vec2, max, min, mix, smoothstep, positionWorld } = T;

function smoothMap(t: DataTexture): DataTexture {
  t.magFilter = LinearFilter; t.minFilter = LinearMipmapLinearFilter; t.generateMipmaps = true;
  t.wrapS = t.wrapT = ClampToEdgeWrapping; t.colorSpace = NoColorSpace; t.needsUpdate = true;
  return t;
}
export const bytesMap = (d: Uint8Array, w: number, h: number): DataTexture => smoothMap(new DataTexture(d as Uint8Array<ArrayBuffer>, w, h, RGBAFormat, UnsignedByteType));
export const halfMap = (d: Uint16Array, w: number, h: number, format: PixelFormat = RGBAFormat): DataTexture => smoothMap(new DataTexture(d as Uint16Array<ArrayBuffer>, w, h, format, HalfFloatType));
export function heightMap(d: Float32Array, w: number, h: number): DataTexture {
  const t = new DataTexture(d as Float32Array<ArrayBuffer>, w, h, RedFormat, FloatType);
  t.magFilter = t.minFilter = NearestFilter; t.generateMipmaps = false; t.colorSpace = NoColorSpace; t.needsUpdate = true;
  return t;
}

/** A texture node that keeps its own binding, so two maps never get merged while both are still blank. */
const slot = (t: Texture): N => { const n = T.texture(t); n.mergeable = false; return n; };

export const land = {
  /** r32f heights, fetched while the ground is being shaped. */
  height: slot(heightMap(new Float32Array(4), 2, 2)),
  /** rg16f: x and z of the surface normal. */
  relief: slot(halfMap(new Uint16Array(8), 2, 2, RGFormat)),
  /** rgba16f: top of the moon's shade cast by the land; the same with trees and walls; the land's own height; openness to the sky. */
  veil: slot(halfMap(new Uint16Array(16), 2, 2)),
  /** Sand, earth, gravel, scree. */
  layA: slot(bytesMap(new Uint8Array(16), 2, 2)),
  /** Damp, churned by hooves, bare rock, distance from the middle of the road. */
  layB: slot(bytesMap(new Uint8Array(16), 2, 2)),
  /** Where real shadows are drawn: centre x and z, and radius. */
  bubble: shared(new Vector3(0, 0, 50)),
  /** Which map this is: x and z of its corner, metres per cell; and its size in points. */
  corner: shared(new Vector3(BASIN.x0, BASIN.z0, BASIN.cell)), size: shared(new Vector2(BASIN.nx, BASIN.nz)),
  /** 1 in the high country, where the last channel of `layB` tells how thick the pine needles lie instead of how far the wagon road is. */
  high: shared(0),
};

/** The five maps of one country. The materials are shared, so only one country is worn at a time. */
export interface LandMaps { grid: Grid; high: boolean; height: DataTexture; relief: DataTexture; veil: DataTexture; layA: DataTexture; layB: DataTexture }
export function drawMaps(grid: Grid, h: Float32Array, relief: Uint16Array, veil: Uint16Array, layA: Uint8Array, layB: Uint8Array, high = false): LandMaps {
  const { nx, nz } = grid;
  return { grid, high, height: heightMap(h, nx, nz), relief: halfMap(relief, nx, nz, RGFormat), veil: halfMap(veil, nx, nz), layA: bytesMap(layA, nx, nz), layB: bytesMap(layB, nx, nz) };
}
export function wearMaps(m: LandMaps): void {
  land.height.value = m.height; land.relief.value = m.relief; land.veil.value = m.veil; land.layA.value = m.layA; land.layB.value = m.layB;
  land.high.value = m.high ? 1 : 0;
  (land.corner.value as Vector3).set(m.grid.x0, m.grid.z0, m.grid.cell); (land.size.value as Vector2).set(m.grid.nx, m.grid.nz);
}

/** Texture coordinates of a place on the map. */
export const landUV = (xz: N): N => xz.sub(land.corner.xy).div(land.corner.z).add(0.5).div(land.size);
/** 1 on the modelled land, 0 beyond its edge. */
export const onLand = (xz: N): N => {
  const q = xz.sub(land.corner.xy).div(land.size.sub(1).mul(land.corner.z)), e = min(q, vec2(1).sub(q));
  return smoothstep(0, 0.008, min(e.x, e.y));
};

/** How much of the moon reaches something at height `y`, from one sample of `land.veil`. */
export const clearOf = (veil: N, y: N, xz: N): N => {
  // Inside the bubble trees and walls draw their own crisp shadows; the baked ones take over at its rim.
  const away = smoothstep(land.bubble.z.mul(0.76), land.bubble.z.mul(0.96), xz.sub(land.bubble.xy).length());
  return smoothstep(-0.3, 0.42, y.sub(mix(veil.x, veil.y, away)));
};

/** Whether the land lets the moon through to a point, on the ground or above it. Part of the moon's shadow, so every material obeys it. */
export const moonReach: () => N = Fn(() => {
  const P = positionWorld, v = land.veil.sample(landUV(P.xz)).toVar();
  // Coarse far triangles may cut below the true ground: never judge a point as if it were buried.
  return mix(float(1), clearOf(v, max(P.y, v.z), P.xz), onLand(P.xz));
});
