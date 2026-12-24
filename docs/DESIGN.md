# Night Trail: 1850s White Mountain Apache Scout — how it is built

A third/first-person browser game (Vite, TypeScript, three.js 0.188 WebGPU). Day 1 is one tense, fun ten-minute night:
**Mission 01, "Quiet Corral"**. Three raiders on foot come down off a bench of rock, take four hobbled horses out of a
Sonoran ranch corral under the noses of two guards and a dog, walk them out quietly, then gallop bareback up a winding
canyon to a saddle in the north.

The heart of it: **a raid is for horses, not for lives.** The best raid is the one the camp discovers at sunrise.
The dog and the wind are the real enemy. Nothing in the game rewards hurting anybody.

`src/core/contracts.ts` is the law. If this page and the contracts disagree, the contracts win.
`src/core/senses.ts` holds all balancing of sight, sound and scent; call it, do not copy it.

## The place (metres; north +z, west +x, east -x)

All positions are in `src/missions/m01_corral_raid/layout.ts`. Roughly:

- **West bench** (start, x≈86, z≈-26): a shelf of rock about 10 m above the camp, with a scrambling path down to the wash. The whole camp is seen from here.
- **The wash** (x≈50 in the south, curling north-east to (−5,118)): a dry sandy bed 5-7 m wide sunk 1.4-1.8 m. Soft sand, so it is the quiet road in. A thread of standing water at its southern end.
- **The camp** (floor y≈0): oval corral round (0,−36), gate in its north side; fire at (−15,−20); adobe house, ramada, ox-cart, trough.
- **Open basin** north of the camp, rising gently to y≈4 at z=112, with junipers, mesquite, sage, boulders and loud patches of scree.
- **The draw** (z 112 to 314): a canyon 16-24 m wide on its floor winding up to y≈26, boulders to steer round, two steep uphill stretches (about 15-18 %). It ends at the **north saddle** (−1,308).
- **South road** (−6,−128): where the pursuers ride in. A gap in the cliffs that players cannot leave by (`bounds`).
- Cliffs 30-55 m high ring everything. Nobody can climb or leave.

## The second half: the ride home

Mission 01 goes on after the saddle. `Game.part` is `'raid'` or `'home'`; the hills are cut the first time they are needed, behind the
card at the end of the raid, and `src/ride/places.ts` switches ground, eyes and scenery from one land to the other.

- `src/ride/route.ts` holds the land: the wash (z 0), narrows, headwall (z 395), pines (z 690), the pass with the riders' fire (z 826), the last ridge (z 868). Two forks: sand or shelf, swale or rib. Three hollows: near, deep, high.
- `trail.ts`: what each kind of ground keeps of a hoofprint. `hunt.ts`: the two riders; `HUNT` has every number. They are as fast as your trail is plain.
- `campcraft.ts` and `firedrill.ts`: boughs, pit, wood, drill, cover. Smoke (`reek`) and light (`gleam`) are what gives a camp away.
- `home.ts` is the story: legs `ride, camp, search, rest, dawn, flight`, and the verdicts at the end.
- On the way home **C holds the horse to a walk**. Past the sleeping riders a walk never wakes them, a gallop always does.
- The rule stands: **holding Shift + W must fail, patient riding must succeed.**

## The night

Half moon toward `MOON = (−0.52, 0.6, 0.61)`: riders going north are rimmed with light. Clouds cross it now and then
(`f.moon` falls from 1 to 0.3): guards see less, that is the moment to move. Cold air drains south down the canyon
(`f.wind`), veering slowly; in lulls (< 0.6 m/s) scent does not carry.

It must be **readable on an ordinary screen**: every contour, boulder and horse can be made out, blue and cool, but it is
never mistaken for day. The fire is the only warm thing.

## Speeds, noise, senses

| | speed m/s | heard at |
|---|---|---|
| crouch | 1.5 | 1.6-7 m |
| walk | 2.6 | 5-21 m |
| jog (Shift) | 5.2 | 13-60 m |
| horse walk / trot / canter / gallop | 1.7 / 3.8 / 7 / 10-12 | 7 / 14 / 28 / 45 m |

Sand hushes, scree and brush shout (`LOUD`). A dog hears 1.7 times as far as a man. Scent carries up to 40 m downwind.
A steady crouch through good ground must succeed; **holding Shift + W straight at the corral must always fail**.

Awareness of every watcher runs 0..1: from 0.3 *curious* (stops, turns), from 0.65 *searching* (comes to look), at 1 *alarm*.
It falls again by about 0.12 a second, so a mistake can be sat out by freezing. Every rise must be readable: a turned head, a
word, a growl. Never punish without warning.

## Alarm and blood

- **Alarm without blood**: guards shout, run at the raiders, shoot (single-shot muskets, long reload, poor aim in the dark). The mission calls `watch.callPursuit(false)` after about 35 s.
- **Blood** (a guard struck down or hit by an arrow): `raidEscalated`, alarm at once, `callPursuit(true)`: two riders in about 8 s, faster and they do not give up.
- Wounds: 1 = hurt and slower, 2 = down. Seized by a guard: struggle for a moment, `F` frees you at the price of blood.
- The dog can never be killed. An arrow or blow near it only drives it off yelping, which is noise.

## Rules for code

- TypeScript strict, `noUnusedLocals`, `verbatimModuleSyntax`-style `import type`. Imports from `'three/webgpu'` only, never `'three'`. TSL comes loosely typed from `src/engine/tsl.ts`: `T.*` functions, `N` for nodes, `shared(value)` for uniforms the whole world uses.
- **three 0.188**: no `Clock` (use `f.t`, `f.dt`), no `PCFSoftShadowMap`, node materials only (`MeshStandardNodeMaterial`, `MeshBasicNodeMaterial`).
- **Every frame counts** (target: an Intel Iris Xe laptop at 1440 × 900):
  - no allocation in `update`: no `new`, no array/object literals, no closures, no spread, no `map`/`filter`. Scratch vectors at module level.
  - never set `DynamicDrawUsage`. Never add or remove lights after building. Materials are module-level singletons, shared.
  - at most 8 vertex buffers per mesh (interleave or pack), at most two lights besides the moon in the whole scene (both belong to the fire).
  - instance anything that appears more than a few times. Heavy generation runs in the worker pool (`ctx.pool`, `src/engine/gen.worker.ts`).
  - `Ground.sees` marches a ray: at most about 6 calls a second per watcher, staggered.
- `reset(night)` puts everything back instantly, without rebuilding. Everything is built once in `create...`.
- Hidden spare objects start `visible = false`; the game warms every pipeline once behind the loading page by making everything visible for one frame, so all meshes must exist when `create...` resolves.
- Randomness through `rng(seed)` from `src/engine/noise.ts`, never `Math.random` for anything that matters to play.
- `f.playing === false` is the title page: the camp lives its night (guards walk, dog wanders, horses shift), nobody notices or decides anything about raiders, no events that make noise.
- Systems run in this order each frame: wind, sky, player, herd, crew, watch, world, camera, lighting, audio, interface.
- Comments are short plain English sentences saying why. No placeholders, no TODO, no "simplified". Text the player reads is crisp English.
- **Detail is what makes the game great.** Never save effort by making things plainer; save it by being clever.

## Who writes where

| | owns |
|---|---|
| Coordinator | `src/core`, `src/engine`, `src/kit`, `src/missions`, `src/skill_mode`, `src/ui`, `src/main.ts`, `docs`, `tools` |
| `world-atmosphere` | `src/world/**` |
| `stealth-ai-horses` | `src/ai/**` |
| `player-mechanics` | `src/player/**`, `src/audio/**` |
| `apache-historian-qa` | reads only |

Nobody edits outside their folder. Need something changed elsewhere? Say so in your final report.
The game this one grew out of, Inca Runner, may be read (never written) for technique; it is not part of this project.

## People: `src/kit/human` (Coordinator)

```ts
import { Human, humanMaterial, person } from '../kit/human/Human';
const who = person(seed, 'scout' | 'veteran' | 'youth' | 'sentry' | 'walker' | 'rider');
const body = await Human.create(ctx.pool, humanMaterial(ctx.textures.noise, ctx.textures.pbr('wool').map), { spec: who.spec, scale: who.scale, lods: ['near', 'mid', 'far'], props: ['knife', 'club'] });
ctx.root.add(body.root);
body.root.position / rotation.y = -yaw;           // models face +z
body.play('crouch', 0.3);                          // cross-fades; calling it again with the same name is free
Object.assign(body.moment, …)                      // t, phase (gait cycles), speed, grade, groundL/R, k
body.solve(dt, (pose) => { … });                   // every frame it is near; every 2nd-4th frame far away
body.show('near' | 'mid' | 'far' | 'self' | null); // 'self' is the headless body for first person
body.wield('knife', true);                         // props appear and vanish; 'bow' and 'gun' ride in the left / both hands
body.bonePoint(B.head, out)                        // world position (after root.updateMatrixWorld)
```

`moment.k` (0..1) drives poses with a course: how far the bow is drawn, the club has swung, the leg is over the horse.
`moment.phase` advances by `dt * speed / strideFor(speed, grade)` (from `poses.ts`).

Poses for this game: `stand gait crouch lead stumble kneel sit talk` (from before) and
`cut` (kneeling, sawing at a hobble at ankle height, 0.55 m ahead) · `rails` (drawing a pole rail aside) · `whistle` (hands cupped at the mouth; crouched when `moment.k` > 0.5, may walk) ·
`bowReady` `bowDraw` (k = string) · `club` (k = swing) · `seized` (held and struggling) · `fallen` (on the ground) ·
`astride` (bareback; `speed` and `phase` of the horse, k = lean into the gallop) · `mountUp` (k: 0 hands on withers → 1 seated) ·
`guard` (standing, gun in the crook of the arm) · `patrol` (walking so) · `listen` (still, head cocked) · `search` (walking, gun levelled, peering) · `aimGun` · `reload` · `shout` · `grab` · `sitFire` (on a low log, hands to the warmth, nodding) · `rideArmed` (astride with a lance or gun).

Props: `knife club bow arrow gun lance rope`. The raiders' back kit (bow case, quiver, pitch-coated tus water jug) belongs to the person and is always there.
In poses `astride`, `mountUp` (k=1) and `rideArmed` the body's root sits **at the seat** (the horse's back under the rider), not on the ground.

## Animals: `src/ai/beasts.ts`

`sculptBeast(spec: BeastSpec)` runs in a worker (`{ type: 'beast', spec }` through `ctx.pool.run`) and must stay free of three.js imports.
