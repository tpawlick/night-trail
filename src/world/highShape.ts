/** The form of the country on the way home: a canyon cut into a rising plateau, a headwall with four turns, then pine hills up to the last ridge. Pure numbers. */
import { Noise, clamp, lerp, smooth } from '../engine/noise';
import { HIGH, STREAM, STREAM_HALF, WAYS, type Tread } from '../ride/route';
import { Line, Rail, slabs, strata } from './canyonShape';

const { x0: X0, z0: Z0, nx: NX, nz: NZ, cell: CELL } = HIGH, X1 = X0 + (NX - 1) * CELL, Z1 = Z0 + (NZ - 1) * CELL;
export const TREADS: readonly Tread[] = ['sand', 'earth', 'rock', 'grass', 'duff'];

/** One way with its height along it. */
class Course {
  readonly line: Line;
  private y: Float32Array;
  readonly box: [number, number, number, number];
  constructor(readonly w: (typeof WAYS)[number]) {
    this.line = new Line(w.pts.map(([x, z]) => ({ x, z })), 2);
    const { line } = this, marks = w.pts.map(([x, z], i) => (i === 0 ? 0 : i === w.pts.length - 1 ? line.length : line.near(x, z).s)), y = (this.y = new Float32Array(line.n));
    for (let i = 0; i < line.n; i++) { const s = line.p[i * 3 + 2]; let k = 0; while (k < marks.length - 2 && s > marks[k + 1]) k++; y[i] = lerp(w.pts[k][2], w.pts[k + 1][2], clamp((s - marks[k]) / Math.max(0.01, marks[k + 1] - marks[k]))); }
    // Rounded off, so that no grade begins with a kink; the ends stay where the next way takes over.
    for (let pass = 0; pass < 12; pass++) for (let i = 1; i < y.length - 1; i++) y[i] = (y[i - 1] + 2 * y[i] + y[i + 1]) / 4;
    const xs = w.pts.map((p) => p[0]), zs = w.pts.map((p) => p[1]);
    this.box = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  }
  height(s: number): number { const { p, n } = this.line; let a = 0, b = n - 1; while (b - a > 1) { const m = (a + b) >> 1; if (p[m * 3 + 2] > s) b = m; else a = m; } return lerp(this.y[a], this.y[b], clamp((s - p[a * 3 + 2]) / Math.max(0.001, p[b * 3 + 2] - p[a * 3 + 2]))); }
  /** Metres a place lies beyond either end, measured the way the line runs there. */
  past(x: number, z: number, s: number): number {
    const { p, n, length } = this.line, a = s < 0.01 ? 0 : s > length - 0.01 ? n - 1 : -1;
    if (a < 0) return 0;
    const b = a ? a - 1 : 1, dx = p[a * 3] - p[b * 3], dz = p[a * 3 + 1] - p[b * 3 + 1];
    return Math.max(0, ((x - p[a * 3]) * dx + (z - p[a * 3 + 1]) * dz) / Math.hypot(dx, dz));
  }
  /** Metres from a place to the box round this way. */
  off(x: number, z: number): number { const [a, b, c, d] = this.box; return Math.hypot(Math.max(0, a - x, x - b), Math.max(0, c - z, z - d)); }
}

/** Top of the plateau the canyon is cut into. */
const TOP = new Rail([[-400, 12], [-60, 24], [40, 40], [150, 52], [280, 66], [400, 86], [520, 104], [600, 112], [900, 128]], 10);

export class HighShape {
  readonly ways = WAYS.map((w) => new Course(w));
  readonly stream = new Line(STREAM, 2);
  /** After `at` or `read`: metres outside gentle ground (below 0 inside), metres outside the nearest tread, and how much of each tread is here. */
  edge = 0; out = 0; readonly mix = new Float32Array(5);
  private a = new Noise(8101); private b = new Noise(8102); private c = new Noise(8103);
  /** Height the ways give this place, all of them together, the near ones by far the most. */
  read(x: number, z: number): number {
    let sw = 0, sy = 0, edge = 1e9, out = 1e9, any = false;
    const { mix } = this, wob = this.b.at(x / 11, z / 11);
    mix.fill(0);
    for (let pass = 0; pass < 2 && !any; pass++) for (const c of this.ways) {
      if (!pass && c.off(x, z) > 130) continue;
      any = true;
      const n = c.line.near(x, z), { half, apron, tread } = c.w, e = n.d - half * (1 + 0.22 * wob), q = 1 / (Math.max(0, e) + 0.7 * c.past(x, z, n.s) + 1.1), w = q * q * q * q;
      sw += w; sy += w * c.height(n.s);
      if (e < out) out = e;
      if (e - apron < edge) edge = e - apron;
      mix[TREADS.indexOf(tread)] += w;
    }
    for (let i = 0; i < 5; i++) mix[i] /= sw;
    this.edge = edge; this.out = out;
    return sy / sw;
  }

  at(x: number, z: number): number {
    const { a, b, c } = this, base = this.read(x, z), { mix } = this, broad = a.at(x / 46, z / 46), mid = b.at(x / 17, z / 17), fine = c.at(x / 5.5, z / 5.5);
    // South of the mouth the walls stand back from each other.
    this.edge -= smooth(46, -60, z) * 62;
    const u = Math.max(0, this.edge + mid * 4.5 * smooth(0, 9, this.edge)), wood = smooth(556, 590, z);
    let h = base;
    // ---- walls of the canyon ----
    if (wood < 1 && u > 0) {
      const y = u < 5 ? 0.42 * u : 2.1 + (u - 5) * (1.75 + 0.5 * broad), face = base + y + mid * 1.4 * smooth(4, 12, u), top = TOP.at(z) + 9 * broad + 2.5 * mid;
      const step = lerp(face, strata(face), 0.9 * smooth(3, 8, u)), wall = Math.min(step - slabs(x / 4.4, z / 4.4, 81) * 1.3 * smooth(5, 9, u), Math.max(base + 0.14 * u, top - 3 * smooth(10, 0, face - top) + 0.4 * fine));
      // Between the turns of the headwall the slope runs from one to the next, broken by ledges.
      const inX = Math.max(0, Math.abs(x - 6) - 62), inZ = Math.max(0, Math.abs(z - 482) - 90), turns = 1 - smooth(0, 14, Math.hypot(inX, inZ));
      const slope = lerp(base, strata(base), 0.6 * smooth(1.5, 5, this.out)) - slabs(x / 3.2, z / 3.2, 82) * 0.9 * smooth(1.5, 5, this.out);
      h = lerp(lerp(wall, slope, turns), base, wood);
    }
    // ---- hills under the pines ----
    if (wood > 0) {
      const bank = 0.07 * Math.min(u, 12) + 0.46 * clamp(u - 12, 0, 16) + 0.05 * Math.max(0, u - 28) + (2.2 * broad + 1.1 * mid) * smooth(2, 26, u) * 1.6, raw = base + bank;
      const hill = raw + (strata(raw + 5) - raw - 5) * 0.75 * smooth(14, 20, u) * smooth(0.05, 0.4, broad + 0.25);
      h = lerp(h, hill - slabs(x / 3.8, z / 3.8, 83) * 1.1 * smooth(16, 22, u), wood);
      // Beyond the last ridge the ground falls away to the valley of home.
      h -= Math.max(0, z - 889 - 5 * mid) * 1.25;
    }
    // ---- water and sand cut a little lower than their banks ----
    if (z > 200 && z < 404) { const d = this.stream.near(x, z).d; h -= 0.62 * smooth(STREAM_HALF + 1.5, STREAM_HALF - 0.8, d + 0.35 * fine) * smooth(203, 222, z); }
    if (mix[0] > 0.3) h -= 0.5 * mix[0] * smooth(-0.4, -2.6, this.out + 0.6 * fine);
    if (mix[2] > 0.3) h -= 0.42 * Math.max(0, slabs(x / 2.7, z / 2.7, 84)) * mix[2] * smooth(3, 0, this.out);
    h += 0.05 * b.at(x / 1.9, z / 1.9) + 0.15 * b.at(x / 6.3 + 3, z / 6.3) + 0.35 * mid * smooth(0, -5, this.edge) * wood;
    // At the rim of the map it takes the shape of the land beyond.
    const rim = Math.min(x - X0, X1 - x, z - Z0, Z1 - z);
    return rim < 24 ? lerp(this.far(x, z), h, smooth(0, 24, rim)) : h;
  }

  /** Broad form of the land nobody reaches: desert to the south, plateau on both sides, a wooded valley to the north. */
  private far(x: number, z: number): number {
    const { a } = this, s = smooth(20, -260, z), n = smooth(885, 990, z), flat = TOP.at(z) + 11 * a.at(x / 90, z / 90) + 4 * a.at(x / 31, z / 31);
    const desert = -26 + 9 * a.at(x / 210, z / 210) + slabs(x / 120, z / 120, 85) * 8, home = 74 + 14 * a.at(x / 120, z / 120) + smooth(60, 340, Math.abs(x)) * 46 + smooth(1150, 1500, z) * 70;
    return lerp(lerp(flat, desert, s), home, n);
  }
  beyond(x: number, z: number): number {
    const e = Math.hypot(Math.max(0, X0 - x, x - X1), Math.max(0, Z0 - z, z - Z1)), y = this.far(x, z);
    // Far out to both sides the plateau breaks down as well.
    return e <= 0 ? this.at(x, z) : lerp(y, -30 + 14 * this.a.at(x / 260, z / 260), smooth(300, 900, Math.max(Math.abs(x) - 210, -z)) * smooth(1000, 700, z));
  }
}
