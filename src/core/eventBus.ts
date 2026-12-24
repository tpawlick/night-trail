import type { Debrief, DogMood, HorseId, Order, QualityName, RaidStatus, RiderId, Sentry, Surface } from './contracts';

/** Typed pub/sub so systems stay decoupled. Positions are world metres. */
export interface GameEvents {
  /** A foot lands: the player's, or a companion's nearby. `weight` 0..1. */
  'step': { who: RiderId; surface: Surface; weight: number; x: number; z: number };
  /** One hoof beat. */
  'hoof': { horse: number; surface: Surface; weight: number; x: number; z: number };
  /** Something audible happened once: `range` is how far a waking man hears it, metres. Guards and dog listen. */
  'noise': { x: number; z: number; range: number; kind: 'whistle' | 'arrow' | 'rail' | 'hoof' | 'shot' | 'shout' | 'bark' | 'whinny' | 'body'; from: 'raiders' | 'camp' };
  'whistle': { order: Order; x: number; z: number };
  /** A companion answers softly. */
  'whistle:answer': { order: Order; x: number; z: number };
  'hobble:cut': { horse: HorseId; by: RiderId };
  'gate:open': { by: RiderId };
  /** A cord or rail being worked, for small sounds. `k` 0..1. */
  'work': { what: 'hobble' | 'gate' | 'rope' | 'drill'; k: number; x: number; z: number };
  'mount': { horse: HorseId; by: RiderId; swap: boolean };
  'dismount': { horse: HorseId; by: RiderId };
  'horse:snort': { horse: HorseId; x: number; z: number; alarmed: boolean };
  'horse:spook': { horse: HorseId; x: number; z: number };
  'horse:out': { horse: HorseId };
  'horse:lost': { horse: HorseId };
  'dog': { mood: DogMood; x: number; z: number };
  /** One bark. */
  'bark': { x: number; z: number };
  'sentry': { id: Sentry['id']; mood: Sentry['mood']; x: number; z: number };
  /** A guard calls out. */
  'shout': { x: number; z: number; kind: 'who' | 'alarm' };
  'shot': { x: number; y: number; z: number };
  'alarm': { cause: string };
  /** A man of the camp has been struck down. */
  'blood': { who: Sentry['id']; how: 'club' | 'arrow' };
  'pursuit': { riders: number };
  'arrow:loose': { x: number; y: number; z: number; power: number };
  'arrow:land': { x: number; y: number; z: number; surface: Surface };
  'arrow:pick': { left: number };
  'wound': { cause: string; left: number };
  'player:down': { cause: string };
  'cloud': { over: boolean };
  /** A quiet line of advice. */
  'hint': { text: string; key: string };
  /** A companion's murmured line, in plain English. */
  'say': { who: RiderId; text: string };
  'status': { status: RaidStatus };
  'raid:begin': { seed: number };
  'raid:over': Debrief;
  'pov': { mode: 'first' | 'third' };
  'quality': { name: QualityName };
}

type Handler<K extends keyof GameEvents> = (payload: GameEvents[K]) => void;

export class EventBus {
  private map = new Map<keyof GameEvents, Set<Handler<never>>>();
  /** While true nothing is announced: the loading tour moves everyone about, and nobody should hear it. */
  muted = false;

  /** Returns an unsubscribe function. */
  on<K extends keyof GameEvents>(type: K, fn: Handler<K>): () => void {
    let set = this.map.get(type);
    if (!set) this.map.set(type, (set = new Set()));
    set.add(fn as Handler<never>);
    return () => { set.delete(fn as Handler<never>); };
  }

  emit<K extends keyof GameEvents>(type: K, payload: GameEvents[K]): void {
    if (this.muted) return;
    this.map.get(type)?.forEach((fn) => (fn as Handler<K>)(payload));
  }
}
