import type { Crew, Frame, Herd, Horse, MissionLayout, Watch } from '../core/contracts';
import type { EventBus } from '../core/eventBus';
import type { RaidRules } from '../core/raidRules';
import { clamp } from '../engine/noise';
import type { ColdCamp } from '../ride/campcraft';
import type { HomeRide } from '../ride/home';
import type { Hunt } from '../ride/hunt';
import { el, text } from './kit';

interface View { rules: RaidRules; herd: Herd; crew: Crew; watch: Watch; layout: MissionLayout; look: { yaw: number; pitch: number }; /** Set on the ride home. */ home: HomeRide | null; hunt: Hunt | null; camp: ColdCamp | null }

const NAMES = { player: 'You', veteran: 'The older man', youth: 'The young one' } as const;
/** Print of an unshod hoof. */
const HOOF = '<svg viewBox="0 0 20 20"><path class="wall" d="M5.6 17.2C2.6 13 2.5 3 10 2.6 17.5 3 17.4 13 14.4 17.2"/><path class="frog" d="M10 9.2 7.6 16h4.8z"/></svg>';
const FEATHER = '<svg viewBox="0 0 24 60"><path d="M12 2C5 12 4.5 28 8.5 41L12 58l3.5-17C19.5 28 19 12 12 2z"/><path class="rib" d="M12 6v51M12 20l-5-5M12 28l-5.500-5M12 36l-4-4M12 24l5-5M12 32l5-5"/></svg>';
const RING = 2 * Math.PI * 25, ARC = 150;
/** Below these the camp cannot, or hardly, hear you. */
const SILENT = 6.5, SOFT = 21;

/** What the player is shown during a raid: as little as fairness allows, at the edges, in parchment on charcoal. */
export class Hud {
  private root = el('section', 'hud');
  private moon: HTMLElement; private wind: HTMLElement; private gust: HTMLElement; private status: HTMLElement;
  private herdBox: HTMLElement; private count: HTMLElement; private pips: HTMLElement[]; private herdLine: HTMLElement; private needle: HTMLElement; private far: HTMLElement;
  private ring: SVGCircleElement; private stance: HTMLElement; private loud: HTMLElement; private stamina: HTMLElement; private arc: SVGPathElement;
  private act: HTMLElement; private actBar: HTMLElement; private actText: HTMLElement;
  private tip: HTMLElement; private line: HTMLElement; private note: HTMLElement; private crew: HTMLElement; private aim: HTMLElement; private quiver: HTMLElement;
  private edge: HTMLElement; private hurt: HTMLElement; private marks: HTMLElement[]; private calls: HTMLElement[];
  private hints = true; private on = false; private n = 0;
  private trail: HTMLElement; private plain: HTMLElement; private bar: HTMLElement; private riders: HTMLElement; private craft: HTMLElement; private band: HTMLElement; private value: HTMLElement; private palms: SVGCircleElement; private night: HTMLElement;
  private actKey: HTMLElement;
  private lineFor = 0; private noteFor = 0; private callFor = 0;

  constructor(host: HTMLElement, bus: EventBus) {
    this.root.innerHTML = `
      <div class="hurt"></div><div class="edge">${FEATHER}</div><div class="marks">${'<i><b></b></i>'.repeat(6)}</div><div class="aim"></div>
      <div class="plate sky">
        <svg class="moon" viewBox="0 0 32 32"><circle cx="16" cy="16" r="13"/><path d="M16 3a13 13 0 0 1 0 26z"/></svg>
        <span class="wind"><i>${FEATHER}</i><small>Wind</small></span>
        <b class="status">UNSEEN</b>
      </div>
      <div class="plate herd"><p><b>HERD: 0/4</b>${`<i>${HOOF}</i>`.repeat(4)}</p><small></small>
        <div class="way"><svg viewBox="0 0 20 20"><path d="M10 1.500 16.500 17 10 13.200 3.500 17z"/></svg><span></span></div></div>
      <div class="plate trail"><p><small>Your trail</small><b></b></p><span class="plain"><i></i></span><small class="riders"></small></div>
      <div class="craft"><span class="glow"><em></em><i></i></span><svg viewBox="0 0 20 80"><path d="M10 4V76"/><circle cx="10" cy="4" r="5"/></svg></div>
      <p class="tip"></p>
      <div class="foot">
        <p class="spoken"></p>
        <div class="act"><kbd>Hold E</kbd><span></span><i></i></div>
        <svg class="stamina" viewBox="0 0 200 34"><path d="M20 30Q100-6 180 30"/><path class="fill" d="M20 30Q100-6 180 30"/></svg>
        <div class="row">
          <div class="body"><svg viewBox="0 0 60 60"><circle cx="30" cy="30" r="25"/><circle class="fill" cx="30" cy="30" r="25"/></svg><b></b><small>SILENT</small></div>
          <div class="calls"><span><kbd>1</kbd> Poorwill</span><span><kbd>2</kbd> Quail</span><span><kbd>3</kbd> Coyote</span></div>
          <span class="quiver"></span>
        </div>
        <small class="crew"></small>
      </div>
      <p class="note"></p><div class="dim"><p></p></div>`;
    const q = <E extends Element = HTMLElement>(s: string): E => this.root.querySelector<E>(s)!, all = (s: string): HTMLElement[] => [...this.root.querySelectorAll<HTMLElement>(s)];
    this.moon = q('.moon'); this.wind = q('.wind i'); this.gust = q('.wind'); this.status = q('.status');
    this.herdBox = q('.herd'); this.count = q('.herd b'); this.pips = all('.herd p i'); this.herdLine = q('.herd small'); this.needle = q('.way svg'); this.far = q('.way span');
    this.ring = q('.body .fill'); this.stance = q('.body b'); this.loud = q('.body small'); this.stamina = q('.stamina'); this.arc = q('.stamina .fill');
    this.act = q('.act'); this.actText = q('.act span'); this.actBar = q('.act i');
    this.tip = q('.tip'); this.line = q('.spoken'); this.note = q('.note'); this.crew = q('.crew'); this.aim = q('.aim'); this.quiver = q('.quiver');
    this.trail = q('.trail'); this.plain = q('.trail b'); this.bar = q('.trail i'); this.riders = q('.riders'); this.craft = q('.craft'); this.band = q('.craft em'); this.value = q('.craft i'); this.palms = q('.craft circle'); this.night = q('.dim');
    this.actKey = q('.act kbd');
    this.edge = q('.edge'); this.hurt = q('.hurt'); this.marks = all('.marks i'); this.calls = all('.calls span');
    this.ring.style.strokeDasharray = String(RING); this.arc.style.strokeDasharray = String(ARC * 1.2);
    host.append(this.root);
    bus.on('hint', (e) => { this.tip.classList.remove('in'); void this.tip.offsetWidth; this.tip.textContent = e.text; this.tip.classList.add('in'); });
    bus.on('say', (e) => this.speak(`${NAMES[e.who]}: “${e.text}”`));
    bus.on('shout', (e) => this.speak(e.kind === 'who' ? 'A guard calls into the dark.' : 'Shouting from the camp!'));
    bus.on('status', (e) => { text(this.status, e.status); this.status.dataset.s = e.status[0]; });
    bus.on('whistle', (e) => { const i = e.order === 'hold' ? 0 : e.order === 'advance' ? 1 : 2; this.calls.forEach((c, k) => c.classList.toggle('lit', k === i)); this.callFor = 1.6; });
  }

  reset(): void {
    this.lineFor = this.noteFor = this.callFor = 0; this.n = 0;
    this.line.classList.remove('in'); this.note.classList.remove('in');
    for (const c of this.calls) c.classList.remove('lit');
  }
  show(on: boolean): void { this.on = on; this.root.classList.toggle('on', on); }
  /** Hours go by: black, with a line on it. */
  dim(k: number, s: string): void { this.night.style.opacity = k.toFixed(2); this.night.style.visibility = k > 0 ? 'visible' : 'hidden'; if (s) text(this.night.firstElementChild as HTMLElement, s); }
  toast(s: string): void { this.note.textContent = s; this.note.classList.add('in'); this.noteFor = 1.8; }
  toggleHints(): void { this.hints = !this.hints; this.root.classList.toggle('mute-tips', !this.hints); this.toast(this.hints ? 'Tips on' : 'Tips off'); }
  private speak(s: string): void { this.line.textContent = s; this.line.classList.add('in'); this.lineFor = 2 + s.length * 0.055; }

  /** The ride home: how plain the trail is and what the riders make of it, or the fire drill in the hands. */
  private homeward({ home, hunt, camp }: View): void {
    const on = home !== null && hunt !== null, m = on && camp ? camp.meter : null;
    this.root.classList.toggle('home', on);
    this.craft.classList.toggle('on', m !== null);
    if (m) {
      this.craft.dataset.k = m.hi ? 'ember' : 'drill';
      this.band.style.left = `${m.lo * 100}%`; this.band.style.width = `${(m.hi - m.lo) * 100}%`; this.value.style.transform = `scaleX(${clamp(m.value).toFixed(3)})`;
      if (m.hands >= 0) this.palms.style.transform = `translateY(${((1 - m.hands) * 68).toFixed(1)}px)`;
    }
    const riding = on && (home.leg === 'ride' || home.leg === 'camp' || home.leg === 'flight');
    this.trail.classList.toggle('on', on);
    if (!on) return;
    const k = hunt.trail.now, metres = Math.max(0, (hunt.trail.n - hunt.at) * 3);
    text(this.plain, !riding ? '' : k > 0.6 ? 'PLAIN' : k > 0.22 ? 'FAINT' : 'NONE'); this.plain.dataset.s = k > 0.6 ? 'P' : k > 0.22 ? 'F' : 'N';
    this.bar.style.transform = `scaleX(${riding ? clamp(k).toFixed(2) : 0})`;
    const far = metres < 70 ? 'close behind' : metres < 170 ? 'not far behind' : metres < 330 ? 'a way behind' : 'far behind';
    text(this.riders, hunt.afoot ? 'The riders have no horses' : hunt.seen ? 'The riders see you' : hunt.doing === 'behind' ? 'Riders: somewhere behind' : hunt.doing === 'casting' ? `Riders: lost it, ${far}` : hunt.doing === 'trail' ? `Riders: on your trail, ${far}` : hunt.doing === 'chase' ? 'Riders: after you' : hunt.doing === 'search' ? 'Riders: looking this way' : hunt.doing === 'leaving' ? 'Riders: going on up the pass' : hunt.doing === 'asleep' ? 'Riders: asleep in the pass' : hunt.doing === 'waking' ? 'Riders: up, and saddling' : '');
    this.trail.dataset.s = hunt.seen || hunt.doing === 'chase' ? 'hot' : hunt.doing === 'search' || (metres < 90 && riding && hunt.doing !== 'behind') ? 'warm' : '';
  }

  update(f: Frame, v: View): void {
    if (this.lineFor > 0 && (this.lineFor -= f.dt) <= 0) this.line.classList.remove('in');
    if (this.noteFor > 0 && (this.noteFor -= f.dt) <= 0) this.note.classList.remove('in');
    if (this.callFor > 0 && (this.callFor -= f.dt) <= 0) for (const c of this.calls) c.classList.remove('lit');
    // Twenty looks a second are plenty for the eye and cheap for the browser.
    if (!this.on || this.n++ % 3) return;
    const p = f.player, { rules, herd, watch, look, layout } = v, mounted = p.mount !== null;

    // PENDING KEEPER REVIEW: a plain grey feather as wind gauge; whether a feather should be an ornament of the display at all.
    // Sky and wind. The feather points where the air goes, seen from where the player looks.
    const blow = f.wind.yaw - look.yaw, calm = f.wind.speed < 0.6;
    this.moon.style.opacity = String(0.35 + 0.65 * Math.round(f.moon * 10) / 10);
    this.wind.style.transform = `rotate(${blow.toFixed(2)}rad)`;
    this.gust.classList.toggle('calm', calm);
    this.edge.style.transform = `translate(${(Math.sin(blow) * 44).toFixed(1)}vw, ${(-Math.cos(blow) * 41).toFixed(1)}vh) rotate(${blow.toFixed(2)}rad)`;
    this.edge.style.opacity = calm ? '0.05' : String(clamp(0.1 + f.wind.speed * 0.07, 0, 0.34).toFixed(2));

    // Herd.
    let mine = 0, trail = 0;
    herd.horses.forEach((h, i) => {
      const s = kind(h, rules);
      if (s !== 'tied' && s !== 'lost' && !(v.home && h.mode === 'lost')) mine++;
      if (h.mode === 'following' || h.mode === 'ridden') trail++;
      if (this.pips[i].dataset.s !== s) this.pips[i].dataset.s = s;
    });
    text(this.count, `HERD: ${mine}/4`);
    if (v.home) text(this.herdLine, `${v.home.home.size ? `${v.home.home.size} over the ridge` : `${trail} with you`}`); else text(this.herdLine, rules.out.size || trail ? `${trail} with you${rules.out.size ? ` · ${rules.out.size} over the saddle` : ''}` : rules.cut.size ? `${rules.cut.size} cut loose` : 'all hobbled');
    const show = rules.cut.size > 0 || v.home !== null;
    this.herdBox.classList.toggle('going', show && !(v.home && (v.home.leg === 'camp' || v.home.leg === 'search' || v.home.leg === 'rest')));
    if (show) {
      const to = v.home ? v.home.goal : layout.saddle, dx = to.x - p.pos.x, dz = to.z - p.pos.z;
      this.needle.style.transform = `rotate(${(Math.atan2(-dx, dz) - look.yaw).toFixed(2)}rad)`;
      text(this.far, `${v.home ? v.home.goal.name : 'North Saddle'} ${Math.max(0, Math.round(Math.hypot(dx, dz) / 5) * 5)} m`);
    }

    this.homeward(v);

    // Body: how low, how loud, how tired.
    text(this.stance, mounted ? (p.gentle ? 'WALK' : 'RIDING') : p.stance === 'crouch' ? 'LOW' : 'UP');
    const k = clamp(p.noise / 48), word = p.noise <= SILENT ? 'SILENT' : p.noise <= SOFT ? 'SOFT' : 'LOUD';
    this.ring.style.strokeDashoffset = (RING * (1 - Math.sqrt(k))).toFixed(1);
    if (this.loud.textContent !== word) { this.loud.textContent = word; this.loud.parentElement!.dataset.s = word; }
    this.stamina.classList.toggle('on', mounted || p.breath < 0.98);
    const wind = mounted ? herd.get(p.mount!).stamina : p.breath;
    this.arc.style.strokeDashoffset = (ARC * 1.2 * (1 - clamp(wind))).toFixed(1);
    this.stamina.classList.toggle('low', wind < 0.28);

    // What the hands may do.
    const a = p.action;
    this.act.classList.toggle('on', a !== null);
    if (a) { const busy = this.root.classList.contains('home') && v.camp?.drill.phase === 'drill' && v.camp.meter !== null; text(this.actKey, busy ? (v.camp!.drill.hands < 0.06 ? 'W' : 'A  D') : 'Hold E'); text(this.actText, a.label); this.actBar.style.transform = `scaleX(${a.k.toFixed(2)})`; }
    this.aim.classList.toggle('on', p.bow !== 'slung');
    this.aim.style.transform = `scale(${(1.7 - p.draw * 0.9).toFixed(2)})`;
    text(this.quiver, p.bow === 'slung' ? '' : `${p.arrows} ${p.arrows === 1 ? 'arrow' : 'arrows'}`);
    this.hurt.style.opacity = p.wounds >= 1 ? '0.8' : '0';
    text(this.crew, v.crew.raiders.map((r) => `${r.id === 'veteran' ? 'Older man' : 'Young one'}: ${r.doing}`).join('   ·   '));

    // Whoever is growing aware of you, and from which side.
    for (let i = 0; i < this.marks.length; i++) {
      const s = i === 0 ? watch.dog : watch.sentries[i - 1], m = this.marks[i];
      const shown = !!s && s.awareness > 0.12 && !('active' in s && (!s.active || s.mood === 'down'));
      m.classList.toggle('on', shown);
      if (!shown) continue;
      m.style.transform = `rotate(${(Math.atan2(-(s.pos.x - p.pos.x), s.pos.z - p.pos.z) - look.yaw).toFixed(2)}rad)`;
      m.dataset.s = s.awareness > 0.65 ? 'hot' : s.awareness > 0.3 ? 'warm' : '';
      m.classList.toggle('dog', i === 0);
      (m.firstElementChild as HTMLElement).style.transform = `scaleX(${clamp(0.25 + s.awareness * 0.75).toFixed(2)})`;
    }
  }
}
const kind = (h: Horse, r: RaidRules): string => (h.mode === 'out' ? 'out' : h.mode === 'lost' ? 'lost' : h.mode === 'following' || h.mode === 'ridden' ? 'with' : r.cut.has(h.id) ? 'cut' : 'tied');
