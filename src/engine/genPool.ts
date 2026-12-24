import type { GenJob } from './gen.worker';

/** A few workers that synthesise terrain, bodies and textures while the loading screen shows. */
export class GenPool {
  private idle: Worker[] = [];
  /** What the loading screen is waiting for, and what can be made in the gaps. */
  private queue: { id: number; job: GenJob }[] = [];
  private later: { id: number; job: GenJob }[] = [];
  private waiting = new Map<number, { ok: (v: unknown) => void; fail: (e: Error) => void }>();
  private next = 0;

  constructor(size = Math.max(2, Math.min(6, (navigator.hardwareConcurrency || 4) - 2))) {
    for (let i = 0; i < size; i++) {
      const w = new Worker(new URL('./gen.worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e: MessageEvent<{ id: number; result?: unknown; error?: string }>) => {
        const p = this.waiting.get(e.data.id);
        this.waiting.delete(e.data.id);
        if (e.data.error) p?.fail(new Error(e.data.error)); else p?.ok(e.data.result);
        this.idle.push(w);
        this.pump();
      };
      w.onerror = (e) => {
        const err = new Error(`World generation worker failed: ${e.message}`);
        this.waiting.forEach((p) => p.fail(err));
        this.waiting.clear();
      };
      this.idle.push(w);
    }
  }

  /** `background` jobs only start when nothing urgent is queued. */
  run<R>(job: GenJob, background = false): Promise<R> {
    return new Promise<R>((ok, fail) => {
      const id = this.next++;
      this.waiting.set(id, { ok: ok as (v: unknown) => void, fail });
      (background ? this.later : this.queue).push({ id, job });
      this.pump();
    });
  }

  private pump(): void {
    while (this.idle.length && (this.queue.length || this.later.length)) this.idle.pop()!.postMessage((this.queue.shift() ?? this.later.shift())!);
  }
}
