import type { QualityName } from '../core/contracts';
import type { Save } from '../core/save';
import { button, controls, el } from './kit';
import { qualityPicker, slider, toggle } from './settings';

interface Actions { resume(): void; restart(): void; leave(): void; mute(): void; setQuality(n: QualityName): void; sensitivity(v: number): void; invert(v: boolean): void }

export class PauseMenu {
  private root = el('section', 'sheet pause');
  private first: HTMLButtonElement; private sound: { set(v: boolean): void };

  constructor(host: HTMLElement, on: Actions, private save: Save) {
    const card = el('div', 'card', '<h2>The night waits</h2>'), menu = el('nav', 'menu');
    card.setAttribute('role', 'dialog'); card.setAttribute('aria-label', 'Pause');
    this.first = button('go', '<b>Go on</b>', () => on.resume());
    menu.append(this.first, button('line', 'This part from the start <kbd>R</kbd>', () => on.restart()), button('line', 'Leave for the title', () => on.leave()));
    const set = el('div', 'settings'), sound = toggle('Sound', !save.data.muted, () => on.mute());
    this.sound = sound;
    set.append(qualityPicker(save, on.setQuality), slider('Mouse speed', 0.3, 2.5, save.data.sensitivity, on.sensitivity), toggle('Turn up and down round', save.data.invertY, on.invert).row, sound.row);
    const cols = el('div', 'cols'), left = el('div');
    left.append(menu, set);
    cols.append(left); cols.insertAdjacentHTML('beforeend', controls());
    card.append(cols); this.root.append(card); host.append(this.root);
  }
  show(on: boolean): void {
    this.root.classList.toggle('on', on);
    if (on) { this.sound.set(!this.save.data.muted); this.first.focus({ preventScroll: true }); }
  }
}
