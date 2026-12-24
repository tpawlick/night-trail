/** What the camera can see, a little widened: the world is laid out before the camera has moved for this frame. */
import { Frustum, Matrix4, PerspectiveCamera } from 'three/webgpu';
import type { Frame } from '../core/contracts';

const wide = new PerspectiveCamera(), frustum = new Frustum(), pv = new Matrix4();
let aimed = -1;

export function viewOf(f: Frame): Frustum {
  if (aimed === f.frame) return frustum;
  aimed = f.frame;
  wide.fov = Math.min(120, f.camera.fov + 16); wide.aspect = f.camera.aspect * 1.06; wide.near = 0.1; wide.far = 4000;
  wide.updateProjectionMatrix();
  return frustum.setFromProjectionMatrix(pv.multiplyMatrices(wide.projectionMatrix, f.camera.matrixWorldInverse));
}
