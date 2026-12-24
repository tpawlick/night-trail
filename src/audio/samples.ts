/**
 * Every sound is a strip of numbers that takes a while to work out, which would land in the first moments of the raid.
 * The workers draw them behind the loading page and they wait here.
 */
import type { GenPool } from '../engine/genPool';
import { SOUND_LIST, drawSound, type SoundJob } from './foley';

/** One rate for everything, so strips can be drawn before a gesture allows an AudioContext to exist. */
export const RATE = 48000;

const larder = new Map<string, Float32Array<ArrayBuffer>>();
const nameOf = (job: SoundJob): string => job.join(':');

export async function prepareSounds(pool: GenPool): Promise<void> {
  await Promise.all(SOUND_LIST.map(async (job) => { larder.set(nameOf(job), await pool.run<Float32Array<ArrayBuffer>>({ type: 'sound', job, rate: RATE }, true)); }));
}

/** The strip, from the larder if it is there and drawn on the spot if not. It is handed over once: the caller keeps it as an AudioBuffer. */
export function sound(job: SoundJob, rate: number): Float32Array<ArrayBuffer> {
  const id = nameOf(job), d = rate === RATE ? larder.get(id) : undefined;
  if (!d) return drawSound(job, rate);
  larder.delete(id);
  return d;
}
