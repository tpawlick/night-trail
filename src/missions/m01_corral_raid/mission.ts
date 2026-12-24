/** Mission 01 from first step to last: what stage the raid has reached, when riders come, and when it is over. */
import { scent } from '../../core/senses';
import type { EventBus } from '../../core/eventBus';
import type { Crew, Frame, Herd, Horse, MissionLayout, PlayerSystem, Watch, World } from '../../core/contracts';
import type { RaidRules } from '../../core/raidRules';

export type Stage = 'bench' | 'wash' | 'camp' | 'gate' | 'pen' | 'lead' | 'north' | 'ride';
interface Parts { bus: EventBus; rules: RaidRules; herd: Herd; watch: Watch; crew: Crew; player: PlayerSystem; world: World; layout: MissionLayout }

/** One sentence for each stage: the next thing worth knowing. */
const TIPS: Record<Stage | 'scent' | 'alert' | 'alarm' | 'blood', string> = {
  bench: 'Take the path down to the dry wash. Crouch with C: soft sand swallows your steps.',
  wash: 'Sparks and grass show where the wind carries your scent. Never let it run from you to the dog.',
  camp: 'The man at the fire is blind beyond its light. The one who walks is not: learn his round before you cross open ground.',
  gate: 'Hold E at the gate to lower the rails, or whistle 2 and let the others do it.',
  pen: 'Come up slowly at the shoulder, then hold E to cut the hobble. Take the bay mare first: the others trust her.',
  lead: 'Now walk. A running horse inside the rails wakes the whole camp.',
  north: 'Far enough. Hold E at a horse\'s side to swing up; Shift asks her for more.',
  ride: 'Let her breathe on the climbs. Hold E beside a fresh horse to change over at a run.',
  scent: 'The dog has your scent. Keeping still will not help: slip sideways, out of the wind that blows from you to him.',
  alert: 'Something has caught their ear. Drop low, keep still, and let it pass.',
  alarm: 'They are awake. Get to a horse, whistle 3 for the rest, and ride north.',
  blood: 'A man is down. Riders will come up the south road behind you: do not stop.',
};
/** How far north of the camp hooves may drum without waking it. */
const FAR = 75;
/** Seconds an alarmed camp needs to catch and saddle horses. */
const SADDLE_UP = 35;

export class QuietCorral {
  stage: Stage = 'bench';
  private tip = '';
  private alarmFor = 0; private called: 'no' | 'riders' | 'blood' = 'no';
  private atSaddle = 0; private alone = 0; private nothingLeft = 0; private downFor = 0;

  constructor(private m: Parts) {
    // Several things are over the moment they happen; the bus knows first.
    m.bus.on('gate:open', () => { if (this.stage === 'gate' || this.stage === 'camp') this.to('pen'); });
  }

  reset(): void {
    this.stage = 'bench'; this.tip = ''; this.called = 'no';
    this.alarmFor = this.atSaddle = this.alone = this.nothingLeft = this.downFor = 0;
  }

  begin(): void {
    this.advise('bench');
    // PENDING KEEPER REVIEW: an invented line, meant to say what Goodwin's informants say about raids.
    this.m.bus.emit('say', { who: 'veteran', text: 'Horses, not lives. Walk softly.' });
  }

  /** True once the raid is over, however it went. */
  update(f: Frame): boolean {
    const { rules, herd, watch, layout, player: { state: p } } = this.m;
    if (p.down) return (this.downFor += f.dt) > 2.5;
    this.follow(f);
    rules.away = rules.cut.size > 0 && Math.hypot(p.pos.x - layout.corral.x, p.pos.z - layout.corral.z) > FAR + 15;

    if (rules.alarmRaised) {
      this.alarmFor += f.dt;
      if (rules.raidEscalated && this.called !== 'blood') { this.called = 'blood'; watch.callPursuit(true); }
      else if (this.called === 'no' && this.alarmFor > SADDLE_UP) { this.called = 'riders'; watch.callPursuit(false); }
    }

    // Over the saddle: wait a little for horses that are nearly there.
    const away = Math.hypot(p.pos.x - layout.saddle.x, p.pos.z - layout.saddle.z);
    if (away < layout.saddle.r + 3 || p.pos.z > layout.saddle.z) { // a gallop carries him well past the crest
      this.atSaddle += f.dt;
      if (rules.out.size > 0) return this.atSaddle > 1.6 && (this.atSaddle > 12 || !this.coming(layout));
      this.alone = this.coming(layout) ? 0 : this.alone + f.dt;
      if (this.alone > 5) return true;
    } else this.atSaddle = this.alone = 0;

    // Nothing left to take: no use in running about any longer.
    this.nothingLeft = rules.out.size === 0 && rules.left(herd) === 0 ? this.nothingLeft + f.dt : 0;
    return this.nothingLeft > 3;
  }

  /** Is any horse still on its way up the last stretch? */
  private coming(l: MissionLayout): boolean {
    for (const h of this.m.herd.horses) if (moving(h) && !this.m.rules.out.has(h.id) && Math.hypot(h.pos.x - l.saddle.x, h.pos.z - l.saddle.z) < 80) return true;
    return false;
  }

  /** Stages only move forward; the tip may be overruled by trouble. */
  private follow(f: Frame): void {
    const { rules, herd, world, layout: { corral: c }, player: { state: p } } = this.m;
    const pen = Math.hypot((p.pos.x - c.x) / c.rx, (p.pos.z - c.z) / c.rz), near = Math.hypot(p.pos.x - c.x, p.pos.z - c.z);
    let led = false;
    for (const h of herd.horses) if (h.mode === 'following' || h.mode === 'ridden') led = true;
    if (p.mount !== null) this.to('ride');
    else if (led && p.pos.z > c.z + FAR) this.to('north');
    else if (rules.cut.size > 0) this.to('lead');
    else if (world.gate.open > 0.98 || pen < 1) this.to('pen');
    else if (Math.hypot(p.pos.x - c.gate.x, p.pos.z - c.gate.z) < 13) this.to('gate');
    else if (near < 44) this.to('camp');
    else if (p.pos.x < 62) this.to('wash');
    this.advise(rules.raidEscalated ? 'blood' : rules.alarmRaised ? 'alarm' : this.smelled(f) ? 'scent' : rules.status === 'ALERT' ? 'alert' : this.stage);
  }
  /** The nose is what gives him away, not eyes or ears. */
  private smelled(f: Frame): boolean {
    const { dog } = this.m.watch, was = this.tip === 'scent';
    return !this.m.rules.away && dog.mood !== 'cowed' && dog.awareness > (was ? 0.14 : 0.26) && scent(this.m.player.state.pos, dog.pos, f.wind) > (was ? 0.02 : 0.08);
  }
  private to(s: Stage): void { if (ORDER.indexOf(s) > ORDER.indexOf(this.stage)) this.stage = s; }

  private advise(key: keyof typeof TIPS): void {
    if (key === this.tip) return;
    this.tip = key;
    this.m.bus.emit('hint', { key, text: TIPS[key] });
  }
}
const ORDER: readonly Stage[] = ['bench', 'wash', 'camp', 'gate', 'pen', 'lead', 'north', 'ride'];
const moving = (h: Horse): boolean => h.mode === 'following' || h.mode === 'ridden' || h.mode === 'spent' || h.mode === 'spooked';
