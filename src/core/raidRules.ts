/**
 * What the night is worth. A raid goes out "to search out enemy property"; war goes out "to take death from an
 * enemy" (Basso's glosses in Goodwin 1971). So blood is the one thing that turns success into trouble, and the best
 * raid is the one the camp only discovers at sunrise. Pure bookkeeping: listens to the bus, decides nothing on screen.
 */
import type { Debrief, Herd, HorseId, RaidStatus, Verdict } from './contracts';
import type { EventBus } from './eventBus';

export const NEED = 2;

export class RaidRules {
  status: RaidStatus = 'UNSEEN';
  /** A man of the camp was struck down. Nothing undoes it. */
  raidEscalated = false;
  alarmRaised = false;
  /** Set while the raiders are well away with their horses: what the camp finds out now, it finds out too late. */
  away = false;
  /** Worst moment short of alarm, 0..1. */
  closest = 0;
  seconds = 0;
  over = false;
  readonly cut = new Set<HorseId>();
  readonly out = new Set<HorseId>();
  readonly lost = new Set<HorseId>();
  alarmCause = '';
  /** Everyone struck down tonight. Each is counted, and told at the end. */
  private readonly dead = new Set<string>();
  private wounds = 0;
  private late = false;

  constructor(private bus: EventBus) {
    bus.on('hobble:cut', (e) => this.cut.add(e.horse));
    bus.on('horse:out', (e) => this.out.add(e.horse));
    bus.on('horse:lost', (e) => this.lost.add(e.horse));
    bus.on('alarm', (e) => { if (this.over) return; if (!this.alarmRaised) { this.alarmCause = e.cause; this.late = this.away && !this.raidEscalated; } this.alarmRaised = true; this.settle(); });
    bus.on('blood', (e) => { if (this.over) return; this.raidEscalated = true; this.late = false; this.dead.add(e.who); this.settle(); });
    bus.on('wound', () => { this.wounds++; });
  }

  reset(): void {
    this.status = 'UNSEEN'; this.raidEscalated = this.alarmRaised = this.away = this.late = this.over = false; this.closest = this.seconds = this.wounds = 0;
    this.cut.clear(); this.out.clear(); this.lost.clear(); this.alarmCause = ''; this.dead.clear();
    this.bus.emit('status', { status: this.status });
  }

  /** `worst` is the highest awareness of any guard or the dog right now. */
  update(dt: number, worst: number): void {
    if (this.over) return;
    this.seconds += dt;
    if (!this.away) this.closest = Math.max(this.closest, Math.min(worst, 1));
    this.worst = worst;
    this.settle();
  }
  private worst = 0;

  private settle(): void {
    // ALERT lets go again only once everyone has properly calmed down.
    const alert = !this.away && (this.worst > 0.34 || (this.status === 'ALERT' && this.worst > 0.14));
    const s: RaidStatus = this.raidEscalated ? 'BLOOD SPILLED' : this.alarmRaised ? 'ALARM' : alert ? 'ALERT' : 'UNSEEN';
    if (s !== this.status) { this.status = s; this.bus.emit('status', { status: s }); }
  }

  /** Horses that can still be brought home. */
  left(herd: Herd): number { return herd.horses.filter((h) => h.mode !== 'lost' && h.mode !== 'out').length; }

  finish(down: string | null): Debrief {
    this.over = true;
    const n = this.out.size, enough = n >= NEED, woke = this.alarmRaised && !this.late;
    const verdict: Verdict = down ? 'caught' : this.raidEscalated ? 'blood' : n === 0 ? 'empty' : !enough ? 'lean' : woke ? 'loud' : this.closest < 0.66 ? 'master' : 'clean';
    const [title, words] = WORDS[verdict], line = verdict === 'master' && this.late ? FOUND : words;
    const notes: string[] = [];
    if (verdict !== 'caught') notes.push(n === 4 ? 'All four horses are over the saddle.' : n === 0 ? 'No horse came over the saddle.' : `${['', 'One horse is', 'Two horses are', 'Three horses are'][n]} over the saddle.`);
    if (this.raidEscalated) notes.push(`${MEN[Math.min(4, Math.max(1, this.dead.size))]} of the ranch ${this.dead.size > 1 ? 'were' : 'was'} struck down.`);
    else notes.push('Nobody in the camp was harmed.');
    if (this.late) notes.push('The camp found the empty pen, but by then you were long gone.');
    if (!woke) notes.push(this.closest < 0.34 ? 'No one so much as raised his head.' : this.closest < 0.66 ? 'Someone wondered about a sound, and let it go.' : 'It was close: a guard was all but sure of you.');
    else notes.push(`The camp woke: ${this.alarmCause}.`);
    if (this.wounds && !down) notes.push('You carry a wound home.');
    if (down) notes.push(down);
    return { verdict, title, line, horses: n, seconds: this.seconds, notes };
  }
}

// PENDING KEEPER REVIEW: how a raid is judged here, and every line below. The words are ours, not anyone's testimony.
const WORDS: Record<Verdict, [string, string]> = {
  master: ['MASTER RAID', 'They will find the rails down at sunrise and cut hobbles in the dust, and nobody dead to avenge. A raid is for horses, not for lives.'],
  clean: ['CLEAN RAID', 'Horses, no blood, and nobody woke in time. A little less luck and it would have been a chase.'],
  lean: ['ONE HORSE', 'You are all going home, but it is a long walk for one horse.'],
  loud: ['HARD-WON', 'You have horses, but the whole camp saw which way they went. Tonight nobody sleeps, and tomorrow the back trail must be watched.'],
  blood: ['BLOOD SPILLED', 'Blood spilled on a raid. You came for horses, and now there is a death to answer for. They will stay on this trail far longer than they would have for the horses.'],
  caught: ['TAKEN', 'The others wait at the saddle until the stars turn, then go home without you.'],
  empty: ['NOTHING TO SHOW', 'You are out alive and so are your companions. The horses are still theirs.'],
};
const FOUND = 'They found the rails down and cut hobbles in the dust, and by then you were in the hills with nobody dead behind you. A raid is for horses, not for lives.';
const MEN = ['', 'One man', 'Two men', 'Three men', 'Four men'];
