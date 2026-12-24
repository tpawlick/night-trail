import type { Loot } from '../ride/home';
import type { Debrief, QualityName, Verdict } from './contracts';

export interface SaveData {
  sensitivity: number; invertY: boolean; muted: boolean; quality: QualityName; hints: boolean;
  /** Raids ridden, how often each way, and the quickest night that woke nobody. */
  raids: number; ends: Partial<Record<Verdict, number>>; best: { verdict: Verdict; horses: number; seconds: number } | null;
  /** The horses of the last raid that got away with some, for riding home again without raiding first. */
  loot: Loot | null;
}
const KEY = 'night-trail', RANK: readonly Verdict[] = ['blood', 'caught', 'empty', 'lean', 'loud', 'clean', 'master'];

/** Settings and the record of past nights, kept in this browser only. */
export class Save {
  data: SaveData = { sensitivity: 1, invertY: false, muted: false, quality: 'high', hints: true, raids: 0, ends: {}, best: null, loot: null };

  constructor() {
    try { Object.assign(this.data, JSON.parse(localStorage.getItem(KEY) ?? '{}')); } catch { /* a private window remembers nothing */ }
  }

  write(): void { try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch { /* as above */ } }

  record(d: Debrief): void {
    const s = this.data, b = s.best;
    s.raids++; s.ends[d.verdict] = (s.ends[d.verdict] ?? 0) + 1;
    const by = b ? RANK.indexOf(d.verdict) - RANK.indexOf(b.verdict) || d.horses - b.horses || b.seconds - d.seconds : 1;
    // A bloody night is never a best one.
    if (by > 0 && d.verdict !== 'blood') s.best = { verdict: d.verdict, horses: d.horses, seconds: d.seconds };
    this.write();
  }
}
