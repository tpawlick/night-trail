import type { QualityName } from '../core/contracts';
import type { Save } from '../core/save';
import { MISSIONS } from '../missions';
import { DRILLS, ready } from '../skill_mode';
import { button, clock, controls, el } from './kit';
import { qualityPicker } from './settings';

const BEST: Record<string, string> = { master: 'Master raid', clean: 'Clean raid', lean: 'One horse', loud: 'Hard-won', blood: 'Blood spilled', caught: 'Taken', empty: 'Nothing to show' };

/** The first page, over the living canyon: play, missions, skill drills. */
export class Title {
  up = true;
  private root = el('section', 'title loading');
  private bar = el('i'); private say = el('p', 'saying', 'Waiting for dark');
  private best = el('p', 'best');
  private sheet = el('div', 'sheet'); private open = false;
  private play: HTMLButtonElement; private home: HTMLButtonElement;

  constructor(host: HTMLElement, private on: { play(): void; home(): void; setQuality(n: QualityName): void }, private save: Save) {
    // PENDING KEEPER REVIEW: "Scout" may be read as the US Army's scouts of 1871 and later. The community may prefer another word.
    const head = el('header', '', '<h1>Night Trail</h1><p class="under">1850s White Mountain Apache Scout</p>');
    this.play = button('go', '<b>Play: M01 — Quiet Corral</b><small>The raid, and the ride home</small>', () => this.on.play());
    const menu = el('nav', 'menu');
    this.home = button('line', 'M01, second half: the ride home', () => this.on.home());
    menu.append(this.play, this.home, button('line', 'Missions', () => this.missions()), button('line', 'Skill Building Mode', () => this.drills()), button('line', 'Controls and picture', () => this.setup()), button('line', 'About this game', () => this.about()));
    const load = el('div', 'load');
    load.append(this.say, el('div', 'track')); load.lastElementChild!.append(this.bar);
    this.root.append(head, load, menu, this.best, this.sheet);
    this.sheet.addEventListener('click', (e) => { if (e.target === this.sheet) this.back(); });
    host.append(this.root);
  }

  loading(p: number, text: string): void { this.bar.style.transform = `scaleX(${p})`; if (this.say.textContent !== text) this.say.textContent = text; }
  ready(): void { this.root.classList.remove('loading'); this.show(); }
  show(): void {
    this.up = true; this.root.classList.remove('gone');
    const b = this.save.data.best;
    this.home.hidden = !this.save.data.loot;
    this.best.textContent = b ? `Best night so far: ${BEST[b.verdict]}, ${b.horses} ${b.horses === 1 ? 'horse' : 'horses'}, ${clock(b.seconds)}` : '';
    this.play.focus({ preventScroll: true });
  }
  hide(): void { this.up = false; this.back(); this.root.classList.add('gone'); }
  /** Esc: close whatever lies on top. */
  back(): void { if (!this.open) return; this.open = false; this.sheet.classList.remove('on'); if (this.up) this.play.focus({ preventScroll: true }); }

  private lay(name: string, intro: string, ...body: (HTMLElement | string)[]): void {
    const card = el('div', 'card', `<h2>${name}</h2>${intro ? `<p class="intro">${intro}</p>` : ''}`);
    card.setAttribute('role', 'dialog'); card.setAttribute('aria-label', name);
    for (const b of body) if (typeof b === 'string') card.insertAdjacentHTML('beforeend', b); else card.append(b);
    const close = button('line close', 'Back', () => this.back());
    card.append(close);
    this.sheet.replaceChildren(card); this.sheet.classList.add('on'); this.open = true;
    close.focus({ preventScroll: true });
  }

  private missions(): void {
    const list = el('ul', 'cards');
    for (const m of MISSIONS) {
      const li = el('li', m.open ? 'open' : 'shut', `<small>${m.code} · ${m.kind}</small><h3>${m.name}</h3><p>${m.brief}</p>`);
      li.append(m.open ? button('go small', '<b>Play</b>', () => this.on.play()) : el('em', '', 'Locked: still to be made'));
      list.append(li);
    }
    this.lay('Missions', '', list);
  }
  private drills(): void {
    const list = el('ul', 'cards four');
    for (const d of DRILLS) {
      const li = el('li', ready(d) ? 'open' : 'shut', `<small>Phase ${d.phase}</small><h3>${d.name}</h3><p>${d.brief}</p>`), b = button('pick', ready(d) ? 'Begin' : `Coming in Phase ${d.phase}`, () => void d.start?.());
      b.disabled = !ready(d);
      li.append(b); list.append(li);
    }
    this.lay('Skill Building Mode', 'Four skills to practise apart from the missions, still to come.', list);
  }
  private setup(): void { this.lay('Controls and picture', '', controls(), qualityPicker(this.save, (n) => this.on.setQuality(n))); }
  // PENDING KEEPER REVIEW: every claim on this page.
  private about(): void {
    this.lay('About this game', '',
      `<div class="about"><p>The night is invented; the idea behind it is not. Western Apache people told Grenville Goodwin in the 1930s how raids and war differed: a raid went out for horses and hoped to meet nobody, war went out to answer a death. That is why the best ending here is the one in which no one is hurt and no one wakes.</p>
      <p>The guards are hands of a Sonoran ranch. Such places lay open to raids for generations, and Apache camps to attacks from Sonora. Neither side is the villain.</p>
      <p>On the way home, the fire made by rolling a stick between the palms, the quick shelters of boughs, small fires in hidden places and men who could read a track almost to the hour are all in John Bourke’s account of the Apache scouts he rode with in 1883. The pit that hides the fire, and riding on rock and in water to hide a trail, are our guess.</p>
      <p>Bird and coyote calls as signals, the exact cut of clothes and gear, and everything the companions say are guesses. No Apache words are used, and we have tried to leave out anything sacred. “Scout” here means someone who goes ahead to look, not the Apache Scouts whom the US Army enlisted from 1871 on. The game has not yet been reviewed by people of the White Mountain Apache Tribe, and it should be before it is shared widely.</p></div>`);
  }
}
