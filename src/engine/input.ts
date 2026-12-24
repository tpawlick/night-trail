/** Keyboard, pointer-lock mouse and wheel. Consumers read state; key taps go through `onKey`. */
export class Input {
  readonly down = new Set<string>();
  dx = 0;
  dy = 0;
  wheel = 0;
  sensitivity = 1;
  locked = false;
  /** False while a menu owns the keyboard. */
  enabled = false;
  private keyHandlers = new Map<string, () => void>();
  onLockChange: (locked: boolean) => void = () => {};
  onAnyKey: (code: string) => void = () => {};
  /** Where the free cursor is, -1..1 across the window. Only of use while the browser keeps the mouse to itself. */
  private mx = 0; private my = 0;

  constructor(private el: HTMLElement) {
    addEventListener('keydown', (e) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      this.down.add(e.code);
      if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
      // A road can take longer to load than a browser remembers the click that chose it, and then it refuses the mouse.
      // Any key is a new chance to ask.
      if (this.enabled && !this.locked && e.code !== 'Escape') void this.lock();
      this.onAnyKey(e.code);
      this.keyHandlers.get(e.code)?.();
    });
    addEventListener('keyup', (e) => this.down.delete(e.code));
    addEventListener('blur', () => this.down.clear());
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === el;
      this.onLockChange(this.locked);
    });
    addEventListener('mousemove', (e) => {
      this.mx = (e.clientX / innerWidth) * 2 - 1; this.my = (e.clientY / innerHeight) * 2 - 1;
      if (!this.enabled) return;
      // Browsers occasionally emit one huge delta right after locking.
      if (Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;
      this.dx += e.movementX;
      this.dy += e.movementY;
    });
    document.addEventListener('mouseleave', () => { this.mx *= 0.5; this.my *= 0.5; });
    el.addEventListener('click', () => { if (this.enabled && !this.locked) void this.lock(); });
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (this.enabled) this.wheel += Math.sign(e.deltaY) * Math.min(3, Math.abs(e.deltaY) / 60);
    }, { passive: false });
  }

  onKey(code: string, fn: () => void): void {
    this.keyHandlers.set(code, fn);
  }

  async lock(): Promise<void> {
    try {
      await this.el.requestPointerLock();
    } catch { /* the free cursor still steers */ }
  }

  unlock(): void {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  axis(neg: string[], pos: string[]): number {
    if (!this.enabled) return 0;
    const has = (c: string[]) => c.some((k) => this.down.has(k));
    return (has(pos) ? 1 : 0) - (has(neg) ? 1 : 0);
  }

  held(...codes: string[]): boolean {
    return this.enabled && codes.some((k) => this.down.has(k));
  }

  /** A free cursor stops at the rim of the window; resting there keeps turning. */
  rim(dt: number): void {
    if (this.locked || !this.enabled) return;
    const push = (v: number): number => Math.sign(v) * Math.max(0, Math.abs(v) - 0.93) / 0.07;
    this.dx += push(this.mx) * 900 * dt; this.dy += push(this.my) * 380 * dt;
  }

  /** Mouse deltas are consumed once per frame. */
  endFrame(): void {
    this.dx = this.dy = this.wheel = 0;
  }
}
