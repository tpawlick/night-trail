import type { Part } from '../core/game';
import type { Debrief } from '../core/contracts';
import { button, clock, el } from './kit';

/** How the night will be told. Its tone follows the verdict: a quiet moon for a master raid, a dark red one for blood. */
export class DebriefCard {
  private root = el('section', 'sheet debrief');
  private card = el('div', 'card'); private again: HTMLButtonElement; private go: HTMLButtonElement; private another: HTMLButtonElement; private whole: HTMLButtonElement; private body = el('div'); private going = false; private ready = 1;

  constructor(host: HTMLElement, on: { again(): void; whole(): void; another(): void; leave(): void; on(): void }) {
    const nav = el('nav', 'menu');
    this.again = button('go', '<b>Same night again</b><small>R</small>', on.again);
    this.go = button('go ride', '<b>The ride home</b><small></small><i></i>', () => { this.going = true; on.on(); });
    this.whole = button('line', 'The whole mission again', on.whole); this.another = button('line', 'Another night', on.another);
    nav.append(this.go, this.again, this.whole, this.another, button('line', 'Back to the title', on.leave));
    this.card.setAttribute('role', 'dialog'); this.card.setAttribute('aria-label', 'How it went');
    this.card.append(this.body, nav); this.root.append(this.card); host.append(this.root);
  }
  /** How far the next country is, 0..1. */
  wait(k: number): void {
    this.ready = k;
    this.go.style.setProperty('--k', String(k));
    this.go.querySelector('small')!.textContent = k < 1 ? (this.going ? 'Three nights north …' : 'Three nights north') : 'Enter';
  }
  /** Heard, and it will be done as soon as the machine has its hands free. */
  moment(): void { this.again.textContent = 'One moment …'; }
  /** `on`: this was only the first half. */
  show(d: Debrief, seed: number, part: Part, on: boolean): void {
    this.going = false; this.go.hidden = !on; this.whole.hidden = part === 'raid'; this.another.hidden = on;
    this.again.className = on ? 'line' : 'go';
    this.again.innerHTML = part === 'home' ? '<b>Ride home again</b><small>R</small>' : on ? 'Raid again <small>R</small>' : '<b>Same night again</b><small>R</small>';
    this.wait(this.ready);
    this.root.dataset.v = d.verdict;
    this.body.innerHTML = `<small>M01 · ${part === 'raid' ? 'Quiet Corral' : 'The Ride Home'} · Night ${seed}</small><h2>${d.title}</h2><p class="intro">${on ? AND_NOW : d.line}</p>
      <ul>${d.notes.map((n) => `<li>${n}</li>`).join('')}</ul>
      <p class="sum"><span>${part === 'raid' ? 'Horses brought out' : 'Horses home'} <b>${d.horses}/4</b></span><span>Time <b>${clock(d.seconds)}</b></span></p>`;
    this.root.classList.add('on');
    (on ? this.go : this.again).focus({ preventScroll: true });
  }
  hide(): void { this.root.classList.remove('on'); }
}

const AND_NOW = 'You are over the saddle, but not home. Three nights you ride north through the desert, and two riders have not given up. Ahead are the canyons, and above them the pines.';
