/** Every mission of the game. Each is self-contained: its own folder, its own layout, its own rules of play. */
import type { MissionLayout, NightPlan } from '../core/contracts';
import { LAYOUT, nightPlan } from './m01_corral_raid/layout';

export interface MissionCard {
  readonly code: string; readonly name: string; readonly kind: string;
  /** One or two sentences for the mission page. */
  readonly brief: string;
  readonly open: boolean;
}
export interface Mission extends MissionCard { readonly layout: MissionLayout; nightPlan(seed: number): NightPlan }

export const M01: Mission = {
  code: 'M01', name: 'Quiet Corral', kind: 'Night raid', open: true,
  brief: 'Sonora, a cold night. Four hobbled horses in a ranch corral, two guards, one dog. Bring at least two over the north saddle, and let nobody know until sunrise. Then the long way home: up the canyons with riders behind you, one night in a cold camp, and the last ridge before the sun.',
  layout: LAYOUT, nightPlan,
};
// PENDING KEEPER REVIEW: names and briefs. The rival camp is never Apache: raids between Western Apache groups are doubtful (Goodwin 1942, ch. I).
export const MISSIONS: readonly MissionCard[] = [
  M01,
  { code: 'M02', name: 'Rival Camp Scout', kind: 'Watching', open: false, brief: 'Lie above a soldiers\' camp from dusk to dawn. Count the horses, the men and the fires, and be gone before the dew dries.' },
  { code: 'M03', name: 'Rim Wash Pursuit', kind: 'Canyon chase', open: false, brief: 'Tired horses, daylight coming, and riders on the back trail. Lose them in the washes before the border hills.' },
];
