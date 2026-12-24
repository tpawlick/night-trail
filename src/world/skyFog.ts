/** Night air: thin blue haze that gathers in the canyon bottom and lets far cliffs sink back in layers. */
import { env, hazeColor } from '../engine/env';
import { T, type N } from '../engine/tsl';

const { Fn, vec4, exp, max, mix, clamp, output, positionWorld, cameraPosition } = T;

export const fogNode = (): N => Fn(() => {
  const rel = positionWorld.sub(cameraPosition), dist = rel.length(), dir = rel.div(max(dist, 0.001));
  const mid = cameraPosition.y.add(positionWorld.y).mul(0.5);
  const air = env.hazeDensity.mul(exp(clamp(mid, -20, 400).mul(-0.011)));
  const haze = clamp(exp(max(dist.sub(14), 0).mul(air).negate()).oneMinus(), 0, 0.96);
  return vec4(mix(output.rgb, hazeColor(dir), haze), output.a);
})();
