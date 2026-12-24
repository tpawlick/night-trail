# Phase 0: what came over from Quipu Runner

Copied from `Chumash game\Inca Runner` (which stays untouched). three 0.188.0, Vite 8.4.5, TypeScript 7.1.2; nothing was upgraded.
The untouched copy passed `tsc --noEmit` and `vite build` before anything was changed.

| System | Verdict | What happened to it |
|---|---|---|
| Renderer, bloom, FXAA, adaptive sharpness (`engine/engine.ts`) | **Keep** | WebGPU with WebGL 2 fallback, `PCFShadowMap`, own frame clock (no `Clock`). Bloom and vignette retuned for night |
| Worker pool, noise, TSL helpers, shared light uniforms | **Keep** | moved to `src/engine` |
| Input, pointer lock | **Keep** | unchanged |
| Camera, first/third person | **Adapt** | rewritten for crouching, aiming and riding; wall and slope avoidance kept |
| Sky dome, moon, stars, image light | **Adapt** | one half-moon night instead of five times of day; clouds now cross the moon |
| Sun light and shadow bubble | **Adapt** | is now the moon; baked cliff shadow stays |
| Terrain mesh along a trail | **Remove** | new square basin and canyon heightfield; ground painting techniques reused |
| Ground and wall textures | **Adapt** | Inca masonry, gold and patterned cloth removed; desert soil, sand, gravel, adobe, pitch basketry, striped serape added |
| Plants, instanced fields | **Adapt** | new species, same streaming |
| Fire, embers, smoke | **Adapt** | one camp fire; sparks and smoke show the wind |
| Sculpted people with IK poses | **Adapt** | new clothes, tools and poses |
| Sculpted llamas, condors | **Adapt** | technique reused for horses and dog |
| Sound: synthesised footsteps, echo, node bookkeeping | **Adapt** | new surfaces and an all-new night soundscape; still no audio files |
| Routes, relay towers, bridges, tambos, dangers, weather, story, map, progress | **Remove** | |
| Interface | **Remove** | new title, heads-up display, pause, debrief |
| Collision | **New** | `core/terrainQuery.ts`: discs and boxes in a grid, plus lines of sight |
