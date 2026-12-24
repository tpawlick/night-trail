# Where the game stands

Read this first when work goes on. `DESIGN.md` says how it is built, `HISTORY.md` what is known and what is guessed.

## The ride home, finished 2026-12-24: the second half of Mission 01

Up from the desert into the pines with the horses you got away with, two riders behind; one night in a cold camp; past their
fire before dawn and over the last ridge. Asked for by the owner as part of Mission 01. The owner played it on 2026-12-24 and asked
for no changes. What was not clear to them from the game alone: that the companions have horses of their own, what the arc above the
circle means (the horse's wind), how to change horses, which way leaves the least trail, whether one can fight on horseback (no).

| Automatic rider (`node tools/home.mjs`) | What it does | Result |
|---|---|---|
| `rush` | Shift + W all the way | taken, 7 of 7 rides (1 to 4 horses) |
| `lazy` | the easy sandy ways, careless | taken, 3 of 3 |
| `careful`, `fair`, `high` | rock and water, a proper camp, walks past the riders | home with every horse, 16 of 16, never seen (one horse counts as ONE HORSE) |
| `smoky`, `upright` | damp wood, or standing about while they search | found, HARD-WON (1 ride each) |

Careful riders were never once caught, so it may be too kind to patient players: ask the owner. The raid was compared with the saved
Day 1, 54 automatic raids each: the same picture within chance. Speed is the same as Day 1 on the same afternoon (36 to 60 a second).

## Day 1, finished 2026-12-24: Mission 01, "Quiet Corral"

One night raid from the bench to the north saddle, playable from start to end: title over the living canyon, two guards with
eyes and ears, a dog with a nose, four horses with nerves, two companions who follow three calls, two riders who come when it
goes wrong, seven endings, everything heard and seen made by the game itself. Missions 02 and 03 and the four drills of the
Skill Building Mode are cards only.

### How the balance stands (automatic players, `node tools/many.mjs`)

| Player | What it does | Result |
|---|---|---|
| `rush` | Shift + W straight at the pen | 0 of 33 nights won (32 taken, once a single horse) |
| `careful` | cover to cover, minds the wind, waits for the dog to pass, works alone | 7 of 9 nights won, 5 of them quiet |
| `helped` | the same, but whistles the others to the gate | 7 of 9 nights won, 3 of them quiet |
| `spilled` | careful, then a guard is struck down | riders close from 250 m to under 100 m by the saddle |

**The owner played it on 2026-12-24 and loved it:** the night is readable, the dog felt fair, riding is great. "It's perfect."
So these are settled. Do not retune the night's light, the dog, the guards or the riding without being asked; new work must leave
`tools/many.mjs` with the same picture as the table above.

### Where the numbers are, should the owner ask

- The dog: `HOUND` in `src/ai/dog.ts` (`nose`, `patience`). Guards: `GUARD` in `src/ai/sentries.ts`. Riders: `CHASE` in `src/ai/pursuers.ts`.
- Horses' nerves: `NERVES` in `src/ai/horses.ts` (`jog` is what defeats the rush).
- Night colours: `NIGHT_EYES` in `src/engine/engine.ts`, `LIGHT` in `src/world/nightSky.ts`, `FIRE` in `src/world/fire.ts`.
- Walking, riding, bow, holding E: `src/player/{legs,player,deeds,arrows}.ts`.

## Known rough edges

- Guards and riders never go for the companions, even when they stand close.
- The horse of a struck rider just stands; nobody can take it.
- If the player gallops off early, the older man's horse may not catch up; he then rides behind instead of ahead.
- The edges between kinds of ground (grass, gravel, bare earth) are rather hard close up.
- Sounds were measured and drawn as pictures, never listened to.
- Speed, measured 2026-12-24 on the owner's laptop (Iris Xe, 1440 x 900, High): steady 60 pictures a second in the quiet moments, 40 to 55
  on average, with short bursts of stutter (gaps of about 90 ms). In the one run where the whole computer was watched, both bursts fell together with other programs
  working (the Claude app, Windows Explorer), and processor and graphics chip slowed down at the same time. Not proven beyond that run.
  `node tools/speed.mjs window` measures it again; close other programs first.
- A second killing costs nothing beyond being counted at the end.

## Waiting for people

- Review by the White Mountain Apache community: every `PENDING KEEPER REVIEW` in the code, and the list in `HISTORY.md`.
- The subtitle "1850s White Mountain Apache Scout": "Apache Scouts" usually means the US Army's, from 1871. The owner's decision.

## Next, as planned with the owner

- Day 2 (a world with height, camp craft) is done as the ride home.
- A public link: the built game runs from a folder inside a site (`node tools/built.mjs <address>`). `npm run publish-site` puts it online.
- Day 3: weapons, hunting, trapping. Day 4: tracking and cleverer companions. Day 5: consequences, sound, stories of places.

## Tools for the builder

Start `npx vite --port 5180 --strictPort` with `NO_HMR=1`, then `node tools/stage.mjs` (a hidden browser that keeps the game running; restart
it after an hour, it grows slow).

- `node tools/smoke.mjs [backend=webgl]` real keys in a fresh browser; `node tools/many.mjs careful rush --nights 12` many nights at once
- `node tools/play.mjs careful 1 --diary` one night told step by step; `node tools/do.mjs -f file.js --shot out.png` ask or photograph the running game
- `node tools/home.mjs careful rush --nights 3 --horses 2` rides home; `node tools/smoke-ride.mjs` the ride with real keys; `node tools/still.mjs` pictures of a moment
- Run browser tests one at a time when memory is short: three games at once filled it and pages crashed
- `node tools/speed.mjs window` honest frame rates; `node tools/profile.mjs gallop` where the time goes; `node tools/studio.mjs` pictures of the figures
