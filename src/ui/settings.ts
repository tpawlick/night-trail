import type { QualityName } from '../core/contracts';
import type { Save } from '../core/save';
import { QUALITY } from '../engine/quality';
import { button, el } from './kit';

/** Picture quality as three plain choices. */
export function qualityPicker(save: Save, set: (n: QualityName) => void): HTMLElement {
  const row = el('div', 'choice', '<span>Picture</span>'), all: HTMLButtonElement[] = [];
  const mark = (): void => { for (const b of all) b.setAttribute('aria-pressed', String(b.dataset.q === save.data.quality)); };
  for (const [name, q] of Object.entries(QUALITY)) {
    const b = button('pick', q.label, () => { save.data.quality = name as QualityName; set(name as QualityName); mark(); });
    b.dataset.q = name; all.push(b); row.append(b);
  }
  mark();
  return row;
}
export function slider(label: string, min: number, max: number, value: number, on: (v: number) => void): HTMLElement {
  const row = el('label', 'choice', `<span>${label}</span>`), i = el('input');
  Object.assign(i, { type: 'range', min: String(min), max: String(max), step: '0.05', value: String(value) });
  i.addEventListener('input', () => on(Number(i.value)));
  row.append(i);
  return row;
}
export function toggle(label: string, value: boolean, on: (v: boolean) => void): { row: HTMLElement; set(v: boolean): void } {
  let now = value;
  const row = el('div', 'choice', `<span>${label}</span>`), b = button('pick', '', () => { now = !now; show(); on(now); });
  const show = (): void => { b.textContent = now ? 'On' : 'Off'; b.setAttribute('aria-pressed', String(now)); };
  show(); row.append(b);
  return { row, set: (v) => { now = v; show(); } };
}
