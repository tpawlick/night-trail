# Night Trail: 1850s White Mountain Apache Scout

A 3D browser game about a night horse raid and the long ride home. **Mission 01, Quiet Corral**, has two halves. Three
raiders on foot take four hobbled horses out of a Sonoran ranch corral, past two guards and a dog. Then they ride home from
the desert up into the pines: lose the riders behind, spend one night in a cold camp, and slip away before dawn.
A raid is for horses, not for lives: the best one is discovered at sunrise.

**The history behind it has not yet been reviewed by the White Mountain Apache Tribe.** What is known and what is guessed is
written down in [docs/HISTORY.md](docs/HISTORY.md).

## Play

In the browser, with nothing to install: https://tpawlick.github.io/night-trail/

A computer with a keyboard and a mouse, and a current Chrome or Edge.

### On your own computer

```
npm install      (once)
npm run dev
```

Run it inside this folder, then open http://localhost:5200 in a current Chrome or Edge. The address belongs to this game alone. Add `?backend=webgl` if the picture stays black, `?quality=balanced`
for an older computer.

| Key | |
|---|---|
| W A S D, mouse | move, look |
| Shift | jog, or push the horse faster |
| C | crouch or stand; on the way home, hold the horse to a walk |
| Hold E | cut hobbles, open the gate, mount, change to a fresh horse while riding |
| 1 / 2 / 3 | poorwill: the others hold · quail: they move up and open the rails · coyote: gather and go north |
| Q, left mouse button | bow ready or away, draw and loose |
| F | club, the last resort |
| V, H, R, M, Esc | own eyes or from behind, tips, same night again, sound, pause |

## Find your way around

| Folder | What is in it |
|---|---|
| `src/core` | game loop, shared types, senses, wind, what a raid is worth |
| `src/world` | canyon, camp, plants, sky, fire, light |
| `src/ai` | horses, guards, dog, companions, pursuers |
| `src/player`, `src/audio` | the player's body and hands; every sound, made by the game itself |
| `src/missions` | one folder for each mission, with its places and its stages |
| `src/skill_mode` | the drills to come: bow, tracking, fire, traps |
| `src/ride` | the ride home: the land, the trail, the riders, the camp |
| `src/ui` | title, display, pause, how the night went |
| `src/kit`, `src/engine` | people, modelling, picture, workers |
| `docs` | `DESIGN.md` how it is built, `HISTORY.md` what is known and what is guessed, `PROGRESS.md` what is done and next |

## Check it

```
npm run typecheck
npm run build
```

Automatic players and pictures (development only): start `npx vite --port 5180 --strictPort` with `NO_HMR=1`, then
`node tools/stage.mjs`, and in a second window `node tools/play.mjs careful 1` or `node tools/do.mjs -e "return D.state()"`.

## Put it online

`npm run publish-site` builds the game and sends it to the `gh-pages` branch, which GitHub shows as the web page.
