import { lerp, rng } from '../../engine/noise';
import type { HumanSpec } from './sculpt';

/** scout, veteran, youth: the raiders. sentry, walker, rider: hands of a Sonoran ranch on a cold night. */
export type PersonKind = 'scout' | 'veteran' | 'youth' | 'sentry' | 'walker' | 'rider';

const HAIR = [0x15100d, 0x1a1310, 0x120d0b] as const;
const BROWN = [0x9a6240, 0x935a39, 0x8b5534, 0x84502f] as const, TAN = [0xa8714c, 0xa06a47, 0xb07a55, 0x945c3a] as const;
const COTTON = [0xc6b99f, 0xb9ab90, 0xad9e84] as const;

export interface Person { spec: HumanSpec; height: number; /** Pass straight to `Human.create`. */ scale: number }

/** Everyone is particular: build, skin and hair come from the seed, clothing from who they are. `over` replaces top-level fields. */
export function person(seed: number, kind: PersonKind, over: Partial<HumanSpec> = {}): Person {
  const r = rng(seed * 7919 + 17), pick = <V>(a: readonly V[]): V => a[Math.floor(r() * a.length)];
  const raider = kind === 'scout' || kind === 'veteran' || kind === 'youth', young = kind === 'youth', old = kind === 'veteran';
  const base = {
    seed, sex: 'm' as const, headScale: 1.02,
    muscle: young ? 0.28 : raider ? 0.5 + r() * 0.12 : 0.3 + r() * 0.3,
    weight: raider ? (old ? 0.16 : 0.05) : 0.16 + r() * 0.4,
    age: old ? 0.42 : young ? 0 : r() * 0.2,
    gripL: 0.55, gripR: 0.6,
  };
  const spec: HumanSpec = raider ? {
    ...base, skin: pick(BROWN),
    hair: { style: 'loose', length: old ? 0.1 : young ? 0.03 : 0.07, color: old ? 0x2a2522 : pick(HAIR), bangs: false },
    // PENDING KEEPER REVIEW: hair, headbands and clothes of the three raiders.
    // Dark dyed cloth or smoked hide: nothing that shines in the moon.
    headband: old ? 0x4a2a24 : young ? 0x2f3644 : 0x5e2a22,
    lower: { kind: 'breech', color: old ? 0x7f6142 : young ? 0x6b604c : 0x7c6d53, hem: old ? 0.5 : 0.53, hide: old },
    top: old ? { kind: 'shirt', color: 0x7d5e3d, hide: true, sleeve: 0.9 } : { kind: 'none', color: 0 },
    feet: { kind: 'moccasin', color: old ? 0x86663f : young ? 0x94744c : 0x987850 }, belt: 0x4a3323,
  } : {
    ...base, skin: pick(TAN),
    hair: { style: 'short', length: 0, color: pick(HAIR), bangs: false }, moustache: kind !== 'sentry', hat: kind === 'sentry' ? 0xb79a66 : kind === 'walker' ? 0x5a4632 : 0x8a7048,
    lower: { kind: 'trousers', color: pick(COTTON), hem: 0.14 }, top: { kind: 'shirt', color: pick(COTTON), sleeve: 0.94 },
    mantle: kind === 'sentry' ? { color: 0x7a2a22, trim: 0x2a2a3e, hem: 0.74 } : kind === 'walker' ? { color: 0x4a4038, trim: 0xb09a78, hem: 0.7 } : undefined,
    feet: { kind: 'huarache', color: 0x5b4029 }, belt: 0x3c2819,
  };
  const height = young ? 1.64 : old ? 1.7 : raider ? 1.73 : lerp(1.62, 1.72, r());
  return { spec: { ...spec, ...over }, height, scale: height / 1.75 };
}
