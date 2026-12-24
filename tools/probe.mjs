/** Runs a small TypeScript file that imports from src, in Node: `node tools/probe.mjs path/to/file.ts`. For checks that need no browser. */
import { rolldown } from 'rolldown';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const dir = await mkdtemp(join(tmpdir(), 'probe-'));
const b = await rolldown({ input: resolve(process.argv[2]), platform: 'node', logLevel: 'silent' });
await b.write({ file: join(dir, 'out.mjs'), format: 'esm', codeSplitting: false });
try { await import(pathToFileURL(join(dir, 'out.mjs')).href); } finally { await rm(dir, { recursive: true, force: true }); }
