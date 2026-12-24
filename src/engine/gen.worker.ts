/** Coordinator-owned. Each job lives in its owner's pure (Three-free) module. */
import { canyonJob, type CanyonJob } from '../world/canyonGen';
import { highJob, type HighJob } from '../world/highGen';
import { textureJob, type TextureJob } from '../world/texels';
import { drawSound, type SoundJob } from '../audio/foley';
import { sculptHuman, type HumanSpec, type Lod } from '../kit/human/sculpt';
import { sculptBeast, type BeastSpec } from '../ai/beasts';

export type GenJob =
  | { type: 'terrain'; job: CanyonJob }
  | { type: 'high'; job: HighJob }
  | { type: 'texture'; job: TextureJob }
  | { type: 'human'; spec: HumanSpec; lod: Lod }
  | { type: 'beast'; spec: BeastSpec }
  | { type: 'sound'; job: SoundJob; rate: number };

function run(job: GenJob): unknown {
  switch (job.type) {
    case 'terrain': return canyonJob(job.job);
    case 'high': return highJob(job.job);
    case 'texture': return textureJob(job.job);
    case 'human': return sculptHuman(job.spec, job.lod);
    case 'beast': return sculptBeast(job.spec);
    case 'sound': return drawSound(job.job, job.rate);
  }
}

/** Every distinct ArrayBuffer inside a result, so it is moved rather than copied. */
function buffers(v: unknown, out = new Set<ArrayBuffer>()): Set<ArrayBuffer> {
  if (ArrayBuffer.isView(v)) out.add(v.buffer as ArrayBuffer);
  else if (v && typeof v === 'object') for (const q of Object.values(v)) buffers(q, out);
  return out;
}

const post = postMessage as unknown as (m: unknown, t?: Transferable[]) => void;
onmessage = (e: MessageEvent<{ id: number; job: GenJob }>) => {
  try {
    const result = run(e.data.job);
    post({ id: e.data.id, result }, [...buffers(result)]);
  } catch (err) {
    post({ id: e.data.id, error: err instanceof Error ? `${err.message}\n${err.stack}` : String(err) });
  }
};
