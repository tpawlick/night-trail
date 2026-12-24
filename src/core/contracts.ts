/**
 * LOCKED CONTRACTS. Every module codes against these types; only the Coordinator edits this file.
 *
 * Units are metres and seconds, Y is up. NORTH is +z (toward the escape saddle), SOUTH is -z (the wagon road).
 * Yaw 0 looks along +z; forward = (-sin yaw, 0, cos yaw) and right = (-cos yaw, 0, -sin yaw). So WEST is +x and
 * EAST is -x. Objects are modelled facing +z with their origin at ground centre: facing `yaw` means
 * `rotation.y = -yaw`. The yaw that looks from a to b is `Math.atan2(-(b.x - a.x), b.z - a.z)`.
 */
import type { Group, Material, PerspectiveCamera, Scene, Texture, Vector3, WebGPURenderer } from 'three/webgpu';
import type { GenPool } from '../engine/genPool';
import type { Input } from '../engine/input';
import type { EventBus } from './eventBus';
import type { Ground } from './terrainQuery';
import type { Wind } from './windSystem';

// ---------------------------------------------------------------- vocabulary

export type Surface = 'sand' | 'dirt' | 'grass' | 'brush' | 'scree' | 'rock' | 'water';
/** 0-3 stand in the corral, 0 is the lead mare. 4 and 5 are the companions' own ponies, tied out of sight to the north. */
export type HorseId = 0 | 1 | 2 | 3 | 4 | 5;
export type CrewId = 'veteran' | 'youth';
/** Whoever can sit on a horse. */
export type RiderId = 'player' | CrewId;
export type Order = 'hold' | 'advance' | 'regroup';
/** Something to be done with the hands at a place, held on `E`. What is done stays done when he lets go. */
export interface Task extends Spot { readonly id: string; label: string; readonly seconds: number; readonly reach: number; readonly pose: 'cut' | 'rails' | 'kneel' | 'lead'; k: number; done(): void }
/** Work that keeps both hands and all keys: kneeling over the fire drill, breathing on the ember. `k` and `swing` 0..1 go to the pose. */
export interface Hands extends Spot { readonly pose: 'drill' | 'blow'; readonly yaw: number; readonly k: number; readonly swing: number; readonly label: string; readonly bar: number }
/** What there is to do in a camp. Empty for most of the night. */
export interface Chores {
  /** Climbing down comes before leaping to the next horse: this is a place to stop. */
  rest: boolean; tasks: Task[]; hands: Hands | null; /** Keys while `hands` is set. */ work(dt: number, left: boolean, right: boolean, up: boolean, hold: boolean): void; leave(): void }
export type Stance = 'stand' | 'crouch' | 'mounted';
export type RaidStatus = 'UNSEEN' | 'ALERT' | 'ALARM' | 'BLOOD SPILLED';

export interface Spot { readonly x: number; readonly z: number }
export interface Facing extends Spot { readonly yaw: number }
/** A place on a beat: how long to stand there and, if it matters, which way to look. */
export interface Stop extends Spot { readonly wait: number; readonly yaw?: number }

// ---------------------------------------------------------------- mission data (pure)

/** Where everything that matters to play stands. Pure data; each mission has its own. */
export interface MissionLayout {
  /** Ground that is modelled. Cliffs stop everyone well inside it. */
  readonly bounds: { readonly minX: number; readonly maxX: number; readonly minZ: number; readonly maxZ: number };
  readonly start: Facing;
  readonly crewStart: Readonly<Record<CrewId, Facing>>;
  /** Oval pen: adobe wall round the south and east, brush-and-pole fence round the north and west. */
  readonly corral: { readonly x: number; readonly z: number; readonly rx: number; readonly rz: number; readonly gate: Facing & { readonly width: number }; readonly trough: Facing };
  readonly horses: readonly Facing[];
  /** Where the companions left the two ponies they came on: the veteran's, then the youth's. */
  readonly ponies: readonly Facing[];
  readonly fire: Spot;
  readonly house: Facing;
  readonly ramada: Facing;
  readonly cart: Facing;
  readonly sentries: { readonly fireside: Facing; readonly rounds: readonly Stop[] };
  readonly dog: readonly Stop[];
  /** Where mounted pursuers ride in. */
  readonly road: readonly Spot[];
  /** Dry wash, upstream end first. Deep soft sand, a thread of water in its lower reach. */
  readonly wash: readonly Spot[];
  /** Centre line of the canyon that climbs out north, basin end first. */
  readonly draw: readonly Spot[];
  /** Reaching this circle with horses ends the raid. */
  readonly saddle: Spot & { readonly r: number };
  /** Loud loose rock. */
  readonly scree: readonly (Spot & { readonly r: number })[];
  /** Hiding places that play depends on. The world adds more small ones for looks. */
  readonly brush: readonly (Spot & { readonly r: number; readonly kind: 'juniper' | 'mesquite' | 'sage' })[];
  readonly boulders: readonly (Spot & { readonly r: number; readonly h: number })[];
}

/** What differs from one attempt to the next. Same seed, same night. */
export interface NightPlan {
  readonly seed: number;
  /** Direction the air moves TOWARD, as a yaw, and its mean speed in m/s. */
  readonly windYaw: number; readonly windSpeed: number;
  /** Index into `sentries.rounds` and `dog` where each begins. */
  readonly roundsFrom: number; readonly dogFrom: number;
  /** Seconds between clouds crossing the moon, and how long each hides it. */
  readonly cloudEvery: number; readonly cloudFor: number; readonly cloudPhase: number;
}

// ---------------------------------------------------------------- ground

/** What the terrain knows. `core/terrainQuery.ts` wraps it together with solids into `Ground`. */
export interface TerrainQuery {
  height(x: number, z: number): number;
  /** Unit normal written into `out`. */
  normal(x: number, z: number, out: Vector3): Vector3;
  surface(x: number, z: number): Surface;
  /** 0 bare ground .. 1 deep inside brush: hides whoever crouches in it. */
  cover(x: number, z: number): number;
}
/** Something nobody walks through. Discs have `r`; boxes have half sizes `hx`, `hz` and a yaw. `base`, `top` are world heights. */
export interface Solid {
  readonly x: number; readonly z: number;
  readonly r?: number;
  readonly hx?: number; readonly hz?: number; readonly yaw?: number;
  readonly base: number; readonly top: number;
  /** False for things one can see over or through, such as a pole fence. Default true. */
  readonly sight?: boolean;
  /** Set to true to take it away without rebuilding anything (the gate, once open). */
  off?: boolean;
}

// ---------------------------------------------------------------- frame

export type QualityName = 'balanced' | 'high' | 'ultra';
export interface QualityPreset {
  label: string;
  dprCap: number;
  shadowSize: number;
  /** Half-size of the shadow bubble in metres. */
  shadowRadius: number;
  /** Refresh the shadow map every Nth frame. */
  shadowEvery: number;
  bloom: boolean;
  /** Multiplies instance counts and draw distances of plants. */
  foliage: number;
  grassCount: number; grassRadius: number;
  particles: number;
  /** People and animals are fully animated within this many metres. */
  lifeRadius: number;
}

export interface WindState {
  /** Direction the air moves TOWARD: yaw and unit vector. */
  yaw: number; x: number; z: number;
  /** m/s right now, and 0..1 how gusty this moment is. Below 0.6 m/s scent hangs close and does not carry. */
  speed: number; gust: number;
}

/** Passed to every system each frame. Owned by the game loop; do not keep references to its fields. */
export interface Frame {
  /** Seconds since the last frame, clamped to 0.05. 0 while paused. */
  dt: number;
  t: number;
  frame: number;
  camera: PerspectiveCamera;
  /** Camera position and flat forward. */
  eye: Vector3; forward: Vector3;
  player: PlayerState;
  wind: WindState;
  /** 1 bare moon .. 0.35 behind cloud. */
  moon: number;
  quality: QualityPreset;
  /** False on the title page: the camp lives its night, nobody is raiding it. */
  playing: boolean;
}

/** What a system receives when it is built. Everything is built once and lives for the whole session. */
export interface BuildContext {
  scene: Scene;
  /** Add objects here. */
  root: Group;
  renderer: WebGPURenderer;
  camera: PerspectiveCamera;
  layout: MissionLayout;
  /** Heights, surfaces, solids and lines of sight. */
  ground: Ground;
  wind: Wind;
  textures: TextureLibrary;
  pool: GenPool;
  bus: EventBus;
  quality: QualityPreset;
  /** Yield to the browser between heavy steps so the loading page can paint. */
  breathe(): Promise<void>;
}

/** `reset` puts everything back for a new attempt at once: no rebuilding, no allocation worth noticing. */
export interface System {
  update(f: Frame): void;
  reset(night: NightPlan): void;
  setQuality?(q: QualityPreset): void;
}

// ---------------------------------------------------------------- world (src/world)

export interface GateHandle extends Facing {
  /** 0 barred .. 1 rails on the ground. Anyone may raise it; the world draws it and drops the solid at 1. */
  open: number;
}
export interface CampFire { readonly x: number; readonly y: number; readonly z: number; /** 0..1, flickering */ level: number; /** Radius of bright light on the ground, metres. */ readonly glow: number }

export interface World extends System {
  readonly gate: GateHandle;
  readonly fire: CampFire;
}

// ---------------------------------------------------------------- horses (src/ai/horses.ts)

/**
 * hobbled: forefeet tied, only shuffles · loose: free, stands or grazes · following: goes where its leader goes ·
 * ridden · spooked: runs from what frightened it, may be gathered again · spent: too tired to keep up, trails behind ·
 * out: over the saddle, safe · lost: gone for tonight
 */
export type HorseMode = 'hobbled' | 'loose' | 'following' | 'ridden' | 'spooked' | 'spent' | 'out' | 'lost';
export interface Horse {
  readonly id: HorseId;
  /** Plain description used in the interface: "the bay mare". */
  readonly name: string;
  /** The mare the others trust. */
  readonly lead: boolean;
  readonly pos: Vector3;
  yaw: number;
  /** m/s along yaw. */
  speed: number;
  mode: HorseMode;
  /** 0 calm .. 1 bolts. */
  fear: number;
  /** 0..1 how well it bears the player's hands. */
  trust: number;
  /** 1 fresh .. 0 blown. */
  stamina: number;
  rider: RiderId | null;
  /** How far its hooves carry right now, metres. */
  noise: number;
}
/** What a rider asks for. The horse answers with its own weight, wind and nerves. */
export interface RideCommand {
  /** 0 halt, 1 walk, 2 trot, 3 gallop. */
  pace: 0 | 1 | 2 | 3;
  /** Where the rider wants to go, as a yaw. */
  yaw: number;
}
export interface Seat { readonly pos: Vector3; yaw: number; pitch: number; roll: number; /** Stride phase in cycles, for the rider's body. */ phase: number; speed: number }
export interface Herd extends System {
  /** The four in the corral. Only these count. */
  readonly horses: readonly Horse[];
  /** The companions' two. They never spook and are never lost. */
  readonly ponies: readonly Horse[];
  get(id: HorseId): Horse;
  /** Closest corral horse within `reach` metres that `want` accepts. */
  nearest(x: number, z: number, reach: number, want?: (h: Horse) => boolean): Horse | null;
  /** The hobble falls away. The horse stands loose, or follows if it trusts the player. */
  cut(h: Horse): void;
  /** Whoever swings up. The horse the rider leaves behind follows on. */
  mount(h: Horse, rider: RiderId): void;
  dismount(rider: RiderId): void;
  /** Call every frame while riding. */
  ride(h: Horse, cmd: RideCommand): void;
  /** Where the rider sits, on the moving back. */
  seat(h: Horse, out: Seat): Seat;
  /** The ride home: these came along and follow; the rest are gone for good. */
  travel(along: ReadonlySet<HorseId>): void;
  /** While set, horses nobody rides graze here instead of following. */
  yard: (Spot & { readonly r: number }) | null;
  /** Fright spreading from a place; `power` 1 empties a corral. */
  startle(x: number, z: number, power: number): void;
  /** Coyote yip: loose, spooked and spent horses within about 60 m that are not hobbled turn toward the caller and follow. */
  gather(x: number, z: number): void;
  /** Tests only: put a horse somewhere. */
  place(h: Horse, x: number, z: number, mode?: HorseMode): void;
}

// ---------------------------------------------------------------- the camp's guards (src/ai/sentries.ts, dog.ts, pursuers.ts)

export type SentryMood = 'calm' | 'curious' | 'searching' | 'alarmed' | 'down';
export interface Sentry {
  readonly id: 'fireside' | 'walker' | 'rider1' | 'rider2';
  readonly pos: Vector3;
  yaw: number;
  mood: SentryMood;
  /** 0 nothing .. 1 certain. */
  awareness: number;
  /** In play right now; pursuers sleep off stage until called. */
  active: boolean;
}
export type DogMood = 'asleep' | 'roaming' | 'sniffing' | 'growling' | 'barking' | 'cowed';
export interface Dog { readonly pos: Vector3; yaw: number; mood: DogMood; awareness: number }
export interface Watch extends System {
  readonly sentries: readonly Sentry[];
  readonly dog: Dog;
  /** Everyone is up. Safe to call again. */
  raiseAlarm(cause: string): void;
  /** Riders come up the south road: `blood` brings them sooner and they do not give up. */
  callPursuit(blood: boolean): void;
  /** The guard within `reach` metres in front of someone looking along `yaw`, for a club or a grab. */
  within(x: number, z: number, yaw: number, reach: number): Sentry | null;
  /** Struck down by hand or arrow. This is blood on a raid. `how` goes into the `blood` event; a club if left out. */
  strike(s: Sentry, how?: 'club' | 'arrow'): void;
  /** Segment test for arrows: what is hit between two points, if anything. */
  hit(ax: number, ay: number, az: number, bx: number, by: number, bz: number): Sentry | 'dog' | null;
}

// ---------------------------------------------------------------- the two companions (src/ai/crew.ts)

export interface Raider { readonly id: CrewId; readonly pos: Vector3; yaw: number; order: Order; /** Short plain words for the interface: "at the gate", "holding". */ doing: string; mount: HorseId | null }
/** What an order means where things stand: hold = freeze and crouch; advance = to the gate, open it, flank; regroup = come to the player, then north to the ponies. */
export interface Crew extends System {
  readonly raiders: readonly Raider[];
  order(o: Order): void;
  /** The ride home: both on their ponies, along this line. `from` the last bend they may ride to before the player has chosen. */
  travel(line: readonly Spot[], boulders: MissionLayout['boulders'], mounted: boolean): void;
  /** Metres along the line beyond which the veteran waits. */
  wait(at: Spot | null): void;
  /** Off their ponies and to these places for the night, or up again with `null`. */
  camp(veteran: Facing | null, youth?: Facing): void;
  say(who: CrewId, text: string): void;
}

// ---------------------------------------------------------------- the player (src/player)

/** Written by the player module, read by everyone else. */
export interface PlayerState {
  /** Feet on the ground, or the seat's ground point when mounted. */
  readonly pos: Vector3;
  readonly vel: Vector3;
  speed: number;
  yaw: number;
  stance: Stance;
  /** The horse is held in to a walk, whatever else is asked of it. */
  gentle: boolean;
  surface: Surface;
  /** How far the player can be heard right now, metres. When mounted this is the horse's. */
  noise: number;
  /** Seconds without moving. */
  still: number;
  /** 0 hidden .. 1 a man standing in moonlight .. above 2 lit by the fire. From `core/senses.ts`, refreshed every frame by the game. */
  exposure: number;
  /** The horse under the player. */
  mount: HorseId | null;
  /** 1 rested .. 0 winded, on foot. */
  breath: number;
  bow: 'slung' | 'ready' | 'drawing';
  /** 0..1 how far the string is back. */
  draw: number;
  arrows: number;
  /** 0 whole, 1 hurt and slower, 2 down. */
  wounds: number;
  /** Set once, with `player:down`: how the raid ended for the player, in plain words. */
  down: string | null;
  /** What `E` offers or is doing. `k` 0..1 while held. */
  action: { label: string; k: number } | null;
  /** 0 first person .. 1 third person; written by the camera. */
  view: number;
}
export interface PlayerSystem extends System {
  readonly state: PlayerState;
  /** Eye and chest in the world, for the camera. */
  eye(out: Vector3): Vector3;
  /** A guard has hold of the player, 0..1 until caught. Called each frame by the guard that does. */
  seize(k: number): void;
  hurt(cause: string): void;
  /** Tests only. */
  place(x: number, z: number, yaw?: number): void;
  /** Already on this horse when a part of the story begins. */
  board(h: Horse): void;
  /** Hide the body for the eyes' own view, keep arms and legs. */
  setView(k: number): void;
}
/** Everything the player module may touch. */
export interface PlayerDeps { input: Input; herd: Herd; watch: Watch; crew: Crew; world: World; chores: Chores; /** Camera heading and tilt this frame. */ look: { yaw: number; pitch: number } }

// ---------------------------------------------------------------- entry points: the exact names the game imports

/** `src/world/world.ts`: `export const createWorld: CreateWorld`. Must hand `ctx.ground` its land and solids before it resolves. */
export type CreateWorld = (ctx: BuildContext) => Promise<World>;
/** `src/ai/horses.ts`: `export const createHerd: CreateHerd` */
export type CreateHerd = (ctx: BuildContext, deps: { world: World }) => Promise<Herd>;
/** `src/ai/watch.ts`: `export const createWatch: CreateWatch` */
export type CreateWatch = (ctx: BuildContext, deps: { world: World; herd: Herd; /** Take hold of or wound the player. */ victim: { seize(k: number): void; hurt(cause: string): void } }) => Promise<Watch>;
/** `src/ai/crew.ts`: `export const createCrew: CreateCrew` */
export type CreateCrew = (ctx: BuildContext, deps: { world: World; herd: Herd; watch: Watch }) => Promise<Crew>;
/** `src/player/player.ts`: `export const createPlayer: CreatePlayer` */
export type CreatePlayer = (ctx: BuildContext, deps: PlayerDeps) => Promise<PlayerSystem>;
/** `src/audio/night.ts`: `export const createAudio: CreateAudio`. Makes no sound and no AudioContext until `unlock`. */
export type CreateAudio = (bus: EventBus, pool: GenPool, layout: MissionLayout) => NightAudio;

// ---------------------------------------------------------------- sound (src/audio)

export interface NightAudio {
  /** Draw all the sounds in the workers while the game loads. */
  prepare(): Promise<void>;
  /** First click or key. Safe to repeat. */
  unlock(): void;
  /** `tension` 0 calm .. 1 alarm: crickets fall silent as it climbs. Called every frame, also while paused (`f.dt` 0: fade out). */
  update(f: Frame, tension: number, herd: Herd, watch: Watch, fire: CampFire): void;
  setMuted(m: boolean): void;
  readonly muted: boolean;
  reset(): void;
}

// ---------------------------------------------------------------- textures

export interface PBRSet { map: Texture; normalMap: Texture; roughnessMap: Texture }
export type TextureKey = 'adobe' | 'fieldstone' | 'granite' | 'slate' | 'wood' | 'bark' | 'thatch' | 'rope' | 'wool' | 'basket' | 'wovenRed' | 'wovenIndigo';
/** Built once, shared by everything. */
export interface TextureLibrary {
  /** Tileable rgba noise: r fbm, g finer fbm, b billow, a fine white-ish detail. 256 px. */
  readonly noise: Texture;
  /** Soft round puff with alpha. */
  readonly puff: Texture;
  pbr(key: TextureKey): PBRSet;
  /** Shared vertex-coloured standard material for a texture. */
  material(key: TextureKey, opts?: { double?: boolean; emissive?: number }): Material;
  /** Ground layers for the terrain shader; see GROUND_LAYER. */
  readonly ground: Texture;
  /** Pixels arrive after the texture objects; resolves when all are here. */
  readonly ready?: Promise<void>;
}
/** Layers of `TextureLibrary.ground`; alpha holds height for height-blending. */
export const GROUND_LAYER = { turf: 0, grama: 1, earth: 2, slate: 3, scree: 4, sand: 5, stone: 6, gravel: 7 } as const;

// ---------------------------------------------------------------- interface

export interface EngineStats { fps: number; ms: number; worst: number; calls: number; triangles: number; dpr: number; dprCap: number; backend: 'WebGPU' | 'WebGL 2'; scale: number }

/** The end of a raid. */
export type Verdict = 'master' | 'clean' | 'lean' | 'loud' | 'blood' | 'caught' | 'empty';
export interface Debrief {
  verdict: Verdict; title: string; line: string;
  horses: number; seconds: number;
  /** Facts of the night, each a short sentence. */
  notes: string[];
}
