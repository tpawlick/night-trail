/** Skill Building Mode: short drills apart from the missions. Day 1 only registers them; each will bring its own scene and `start`. */
export type DrillId = 'bow_range' | 'tracking_drill' | 'smokeless_fire' | 'deadfall_traps';
export interface Drill {
  readonly id: DrillId; readonly name: string; readonly brief: string;
  /** Which stage of the work brings it. A drill can be entered once it has a `start`. */
  readonly phase: number;
  readonly start?: () => Promise<void>;
}
// PENDING KEEPER REVIEW: no source yet for the deadfall and the pit fire.
export const DRILLS: readonly Drill[] = [
  { id: 'bow_range', name: 'Bow Shooting Range', phase: 2, brief: 'A short sinew-backed bow, a bank of earth, and marks at ten, twenty and forty paces. Learn the drop and find your arrows again.' },
  { id: 'tracking_drill', name: 'Track Reading Drill', phase: 2, brief: 'Hoof, paw and foot in sand, mud and dust. Say who passed, which way, how fast and how long ago.' },
  { id: 'smokeless_fire', name: 'Smokeless Pit Fire', phase: 2, brief: 'Fire drill, dry juniper bark, a pit below the wind. Cook and get warm without showing smoke or light.' },
  { id: 'deadfall_traps', name: 'Rock Deadfalls & Snares', phase: 2, brief: 'A flat stone, three notched sticks, a run used by packrats. Set it so that it falls when it should.' },
];
export const ready = (d: Drill): boolean => d.start !== undefined;
