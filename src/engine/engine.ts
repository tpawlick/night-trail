import {
  ACESFilmicToneMapping, Color, HalfFloatType, PCFShadowMap, PerspectiveCamera, RenderPipeline, SRGBColorSpace, Scene, UnsignedByteType, WebGPURenderer,
} from 'three/webgpu';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';
import type { EngineStats, QualityName, QualityPreset } from '../core/contracts';
import { clamp } from './noise';
import { QUALITY } from './quality';
import { T, type N } from './tsl';

const { Fn, dot, mix, vec3, pass, renderOutput, rtt, screenUV, smoothstep, textureSize, vec2, vec4, uniform, uv, float, floor, min, max, clamp: tclamp } = T;

/** Where the pace that suited this computer last time is remembered. */
const PACE_KEY = 'night-trail.pace';
/** Sharpness never falls below these shares of the full picture, at the quick beat and at the calm one. */
const FLOOR = [0.76, 0.62];

/**
 * Enlarges a slightly smaller picture with a curve that keeps edges crisp (five reads of a Catmull-Rom filter), then
 * firms up fine detail. Results stay between their neighbours, so nothing gets a bright outline.
 */
const enlarge = Fn(([tex, firm]: N[]) => {
  const size = vec2(textureSize(tex)).toVar(), p = uv().mul(size).toVar(), c = floor(p.sub(0.5)).add(0.5).toVar(), f = p.sub(c).toVar();
  const w0 = f.mul(f.mul(float(1).sub(f.mul(0.5))).sub(0.5)).toVar(), w1 = f.mul(f).mul(f.mul(1.5).sub(2.5)).add(1).toVar(), w2 = f.mul(f.mul(float(2).sub(f.mul(1.5))).add(0.5)).toVar(), w3 = f.mul(f).mul(f.mul(0.5).sub(0.5)).toVar();
  const w12 = w1.add(w2).toVar(), a = c.sub(1).div(size).toVar(), m = c.add(w2.div(w12)).div(size).toVar(), b = c.add(2).div(size).toVar();
  const at = (x: N, y: N): N => tex.sample(vec2(x, y)).rgb.toVar();
  const up = at(m.x, a.y), left = at(a.x, m.y), mid = at(m.x, m.y), right = at(b.x, m.y), down = at(m.x, b.y);
  const k = [w12.x.mul(w0.y), w0.x.mul(w12.y), w12.x.mul(w12.y), w3.x.mul(w12.y), w12.x.mul(w3.y)].map((q) => q.toVar());
  const sum = k[0].add(k[1]).add(k[2]).add(k[3]).add(k[4]);
  const col = up.mul(k[0]).add(left.mul(k[1])).add(mid.mul(k[2])).add(right.mul(k[3])).add(down.mul(k[4])).div(sum).toVar();
  const lo = min(mid, min(min(up, down), min(left, right))), hi = max(mid, max(max(up, down), max(left, right)));
  return vec4(tclamp(col.add(col.sub(up.add(down).add(left).add(right).mul(0.25)).mul(firm)), lo, hi), 1);
});

/** How eyes see by moonlight: `drain` is how much colour is lost, `level` how bright what remains, `tint` its cast. */
export const NIGHT_EYES = { drain: uniform(0.7), level: uniform(0.92), tint: uniform(new Color(0.7, 0.96, 1.5)) };
/**
 * In the dark only the rods of the eye work: they know no colour and answer to blue-green more than to red, so dry grass,
 * red earth and green leaves all turn slate. Where a fire gives enough light, colour comes back.
 */
const nightEyes = Fn(([c]: N[]) => {
  const rods = dot(c, vec3(0.1, 0.52, 0.38)), awake = smoothstep(0.075, 0.24, c.r.sub(c.b.mul(0.8)));
  return mix(c, rods.mul(NIGHT_EYES.tint), NIGHT_EYES.drain.mul(float(1).sub(awake))).mul(mix(NIGHT_EYES.level, float(1), awake));
});

/** Renderer, post chain, frame pacing, adaptive resolution and live statistics. */
export class Engine {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(60, 1, 0.12, 14000);
  readonly renderer: WebGPURenderer;
  readonly stats: EngineStats = { fps: 0, ms: 0, worst: 0, calls: 0, triangles: 0, dpr: 1, dprCap: 1, backend: 'WebGL 2', scale: 1 };
  quality: QualityPreset;
  qualityName: QualityName;
  /** Lets the engine lower internal resolution when the graphics chip falls behind. */
  adaptive = true;
  /** For tests: the shortest time between frames in ms, or 0 to let the engine choose its beat. */
  minFrame = 0;
  /** Time between two refreshes of the screen in ms, and how many of them each frame lasts: always the same number, or movement looks choppy. */
  private period = 16.67; private beat = 1; private beats: [number, number] = [1, 1]; private slowBeat = false;
  private pipeline!: RenderPipeline;
  private passNode: N = null;
  private bloomNode: N = null;
  private vignette = uniform(0.34);
  /** How strongly fine detail is firmed up. */
  private firm = uniform(0.3);
  private frames = 0;
  private acc = 0;
  private cpu = 0;
  private worst = 0;
  private late = 0;
  /** Time the graphics chip needs per frame, and how many frames that is the average of. */
  private chip = 0; private chips = 0;
  /** Half-second readings: to skip after a load, bad and good ones in a row, good ones needed before a climb, and passed since the last climb. */
  private settling = 6; private bad = 0; private good = 0; private patience = 12; private climbed = 99;
  private still: N = null; private smooth: N = null;
  private busy = false;
  /** Nothing moves and nothing is drawn just now; the last picture stays. */
  get held(): boolean { return this.busy; }

  constructor(private host: HTMLElement, quality: QualityName) {
    const q = new URLSearchParams(location.search);
    this.renderer = new WebGPURenderer({ antialias: false, alpha: false, forceWebGL: q.get('backend') === 'webgl' });
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.qualityName = quality;
    this.quality = QUALITY[quality];
    if (q.has('fixed')) this.adaptive = false; else this.recall();
  }

  async init(): Promise<void> {
    await this.renderer.init();
    this.stats.backend = (this.renderer.backend as unknown as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'WebGPU' : 'WebGL 2';
    this.host.appendChild(this.renderer.domElement);
    addEventListener('resize', () => this.resize());
    await this.clock();
    this.buildPipeline();
    this.resize();
  }

  private buildPipeline(): void {
    this.passNode?.dispose?.();
    this.bloomNode?.dispose?.();
    this.still?.dispose?.(); this.smooth?.dispose?.();
    this.pipeline?.dispose();
    const scenePass = pass(this.scene, this.camera, { samples: 0, type: HalfFloatType });
    this.passNode = scenePass;
    let col: N = scenePass.getTextureNode('output');
    this.bloomNode = null;
    if (this.quality.bloom) {
      const b = bloom(col, 0.34, 0.5, 1.15); // only fire, muzzle flash and the moon are this bright
      b.setResolutionScale(0.25); // a glow is all softness: a quarter of the size looks the same and costs a quarter
      this.bloomNode = b;
      col = col.add(b);
    }
    const shade = float(1).sub(smoothstep(0.42, 0.88, screenUV.sub(0.5).length()).mul(this.vignette));
    this.pipeline = new RenderPipeline(this.renderer);
    this.pipeline.outputColorTransform = false;
    // The world may be drawn a little smaller than the window. Finished colours, smoothed edges, then enlarged to the full size.
    const small = { type: UnsignedByteType, depthBuffer: false };
    this.still = rtt(renderOutput(vec4(nightEyes(col.rgb).mul(shade), 1)), null, null, small);
    this.smooth = rtt(fxaa(this.still), null, null, small);
    this.pipeline.outputNode = enlarge(this.smooth, this.firm);
    this.sharpen();
  }

  setQuality(name: QualityName): void {
    this.qualityName = name;
    this.quality = QUALITY[name];
    this.stats.scale = 1; this.slowBeat = false; this.beat = this.beats[0];
    this.buildPipeline();
    this.resize();
  }

  resize(): void {
    const cap = Math.min(devicePixelRatio || 1, this.quality.dprCap);
    this.stats.dprCap = this.quality.dprCap;
    this.renderer.setPixelRatio(cap);
    this.renderer.setSize(innerWidth, innerHeight);
    this.camera.aspect = innerWidth / innerHeight;
    this.camera.updateProjectionMatrix();
    this.sharpen();
  }

  /** Apply the current share of the full picture. The window itself keeps its size, so nothing flickers. */
  private sharpen(): void {
    const k = this.stats.scale;
    for (const n of [this.passNode, this.still, this.smooth]) n?.setResolutionScale(k);
    this.firm.value = 0.22 + (1 - k) * 0.9;
    this.stats.dpr = Math.min(devicePixelRatio || 1, this.quality.dprCap) * k;
  }

  render(): void { this.pipeline.render(); }

  /** Pause the loop while a route is swapped; `render` can still be called by hand. */
  hold(on: boolean): void { this.busy = on; if (!on) { this.settling = 6; this.bad = this.good = 0; this.patience = 12; } }

  /** Learn how fast the screen refreshes, and which even beats fit it: one near 60 frames a second, and a calmer one near 40. */
  private async clock(): Promise<void> {
    const t: number[] = [];
    await new Promise<void>((done) => { const f = (now: number): void => { t.push(now); if (t.length < 24) requestAnimationFrame(f); else done(); }; requestAnimationFrame(f); setTimeout(done, 900); });
    const d = t.slice(1).map((x, i) => x - t[i]).filter((x) => x > 2).sort((a, b) => a - b), m = d[Math.floor(d.length * 0.4)];
    if (m) this.period = clamp(m, 3, 34);
    const fit = (ms: number): number => Math.max(1, Math.ceil(ms / this.period - 0.08));
    this.beats = [fit(13.4), fit(22)];
    // On a plain 60 Hz screen the calm beat would be 30, which is too slow to be worth it.
    if (this.beats[1] * this.period > 28) this.beats[1] = this.beats[0];
    this.beat = this.beats[this.slowBeat ? 1 : 0];
  }

  private recall(): void { try { const [k, calm] = JSON.parse(localStorage.getItem(PACE_KEY) ?? '[1,false]') as [number, boolean]; this.stats.scale = clamp(Number(k) || 1, 0.62, 1); this.slowBeat = !!calm; } catch { /* a fresh start */ } }
  private remember(): void { try { localStorage.setItem(PACE_KEY, JSON.stringify([this.stats.scale, this.slowBeat])); } catch { /* storage may be unavailable */ } }

  start(update: (dt: number, elapsed: number) => void): void {
    let last = performance.now();
    let elapsed = 0;
    // Never let the CPU run more than two frames ahead: a deep queue makes the browser stall in
    // bursts, which feels far worse than a slightly lower steady rate.
    const queue = (this.renderer.backend as unknown as { device?: { queue?: { onSubmittedWorkDone(): Promise<void> } } }).device?.queue;
    let inFlight = 0;
    void this.renderer.setAnimationLoop((time?: number) => {
      const begun = performance.now(), now = time ?? begun;
      if (this.busy) { last = now; return; }
      if (inFlight >= 2 || now - last < (this.minFrame || (this.beat - 0.4) * this.period)) return;
      const raw = Math.max(0, now - last) / 1000;
      last = now;
      const dt = Math.min(raw, 0.05);
      elapsed += dt;
      update(dt, elapsed);
      this.pipeline.render();
      const sent = performance.now();
      if (queue) { inFlight++; const back = (): void => { inFlight--; if (inFlight === 0) { this.chip += performance.now() - sent; this.chips++; } }; queue.onSubmittedWorkDone().then(back, back); }
      this.measure(raw, sent - begun);
    });
  }

  private measure(raw: number, cpu: number): void {
    this.frames++;
    this.acc += raw;
    this.cpu += cpu;
    this.worst = Math.max(this.worst, raw * 1000);
    if (raw * 1000 > (this.beat + 0.6) * this.period) this.late++;
    if (this.acc < 0.5) return;
    const info = this.renderer.info.render as unknown as { drawCalls: number; triangles: number };
    const s = this.stats;
    s.fps = this.frames / this.acc; s.ms = this.cpu / this.frames; s.worst = this.worst;
    s.calls = info.drawCalls; s.triangles = info.triangles;
    this.adapt();
    this.frames = this.acc = this.cpu = this.worst = this.late = this.chip = this.chips = 0;
  }

  /**
   * Keeps the beat even. Frames that come late first cost a little sharpness, down to a floor; if that is not enough
   * the calmer beat is taken and the sharpness given back. With time to spare it climbs again, more slowly each time
   * a climb proves too much.
   */
  private adapt(): void {
    if (!this.adaptive || document.hidden || this.minFrame) return;
    if (this.settling > 0) { this.settling--; return; } // the first seconds of a road say nothing about the rest
    const { stats } = this, missed = this.late / this.frames, load = this.chips ? this.chip / this.chips / (this.beat * this.period) : 1, two = this.beats[1] > this.beats[0];
    this.bad = missed > 0.22 ? this.bad + 1 : missed < 0.1 ? 0 : this.bad;
    this.good = missed < 0.06 && load < 0.74 ? this.good + 1 : Math.max(0, this.good - 2);
    this.climbed++;
    let k = stats.scale, calm = this.slowBeat;
    if (this.bad >= 3) {
      if (k > FLOOR[calm || !two ? 1 : 0] + 0.01) k -= 0.08; else if (two && !calm) { calm = true; k = Math.min(1, k + 0.16); } else { this.bad = 0; return; }
      if (this.climbed < 24) this.patience = Math.min(120, this.patience * 2);
    } else if (this.good >= this.patience) {
      if (k < 0.995) k += 0.06; else if (calm && load < 0.5) { calm = false; k = 0.86; } else return;
      this.climbed = 0;
    } else return;
    stats.scale = clamp(k, FLOOR[calm || !two ? 1 : 0], 1);
    if (calm !== this.slowBeat) { this.slowBeat = calm; this.beat = this.beats[calm ? 1 : 0]; }
    this.bad = this.good = 0; this.settling = 1;
    this.sharpen(); this.remember();
  }
}
