/** Small helpers for building the interface by hand. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', html = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  return e;
}
export function button(cls: string, html: string, fn: () => void): HTMLButtonElement {
  const b = el('button', cls, html);
  b.type = 'button';
  b.addEventListener('click', fn);
  return b;
}
export const clock = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
/** Writes to the page only when something changed: every needless write costs a repaint. */
export function text(e: HTMLElement, v: string): void { if (e.textContent !== v) e.textContent = v; }

export const CONTROLS: readonly [string, string][] = [
  ['W A S D', 'Move'], ['Mouse', 'Look'], ['Shift', 'Jog, or push the horse faster'], ['C', 'Crouch or stand. On the way home: hold the horse to a walk'], ['Hold E', 'Cut hobbles, open the gate, mount, change horses, make camp'],
  // PENDING KEEPER REVIEW: animal calls as signals are a game convention. No owl: many Apache people fear owls (Goodwin 1942, ch. IX).
  ['1', 'Poorwill call: the others hold still'], ['2', 'Quail call: the others move up and open the rails'], ['3', 'Coyote yip: gather and go north'],
  ['Q', 'Bow ready or away; hold the left button to draw'], ['F', 'Club. Last resort: blood changes everything'],
  ['V', 'Through your own eyes, or from behind'], ['H', 'Tips on or off'], ['R', 'This part from the start'], ['M', 'Sound'], ['Esc', 'Pause'],
];
export const controls = (): string => `<dl class="keys">${CONTROLS.map(([k, v]) => `<div><dt>${k.split(' ').map((q) => (q === 'Hold' ? 'Hold ' : `<kbd>${q}</kbd>`)).join('')}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
