/** A plain room for looking at people and animals: /tools/studio/?set=raiders&day=1. Development only. */
import { AmbientLight, Color, DirectionalLight, Mesh, MeshStandardNodeMaterial, PCFShadowMap, PerspectiveCamera, PlaneGeometry, Scene, Vector3, WebGPURenderer, ACESFilmicToneMapping } from 'three/webgpu';
import { env } from '../../src/engine/env';
import { GenPool } from '../../src/engine/genPool';
import { Human, humanMaterial, person, type PersonKind, type PoseName, type PropName } from '../../src/kit/human/Human';
import { createTextureLibrary } from '../../src/world/textures';

const q = new URLSearchParams(location.search), day = q.get('day') !== '0';
const r = new WebGPURenderer({ antialias: true });
await r.init();
r.setSize(innerWidth, innerHeight); r.toneMapping = ACESFilmicToneMapping; r.toneMappingExposure = day ? 1 : 1.95; r.shadowMap.enabled = true; r.shadowMap.type = PCFShadowMap;
document.body.append(r.domElement);
const scene = new Scene(); scene.background = new Color(day ? 0x8899a8 : 0x0a1020);
const sun = new DirectionalLight(day ? 0xfff2e0 : 0xaac4ff, day ? 3 : 1.1); sun.position.set(-3, 5, 5); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6 }); sun.shadow.normalBias = 0.02;
scene.add(sun, new AmbientLight(day ? 0xb8c8e0 : 0x30406a, day ? 1.2 : 0.8));
(env.sunDir.value as Vector3).copy(sun.position).normalize();
if (!day) { (env.ambientSky.value as Color).setRGB(0.052, 0.078, 0.15); (env.ambientGround.value as Color).setRGB(0.03, 0.034, 0.047); (env.sunColor.value as Color).setRGB(0.62, 0.78, 1.12); }
const floor = new Mesh(new PlaneGeometry(60, 60).rotateX(-Math.PI / 2), new MeshStandardNodeMaterial({ color: 0x9a7c5e, roughness: 1 })); floor.receiveShadow = true; scene.add(floor);
const pool = new GenPool(), tex = await createTextureLibrary(pool);
await tex.ready;
const mat = humanMaterial(tex.noise, tex.pbr('wool').map);

interface Slot { kind: PersonKind; pose: PoseName; props?: PropName[]; k?: number; low?: number; speed?: number; y?: number; yaw?: number; lod?: 'near' | 'mid' | 'far' | 'self'; sling?: boolean }
const SETS: Record<string, Slot[]> = {
  raiders: [{ kind: 'scout', pose: 'stand', props: ['bow'], sling: true }, { kind: 'veteran', pose: 'stand', props: ['bow'], sling: true }, { kind: 'youth', pose: 'stand' }, { kind: 'scout', pose: 'stand', yaw: 180, props: ['bow'], sling: true }, { kind: 'veteran', pose: 'stand', yaw: 130, props: ['bow'], sling: true }],
  guards: [{ kind: 'sentry', pose: 'stand' }, { kind: 'walker', pose: 'guard', props: ['gun'] }, { kind: 'rider', pose: 'patrol', speed: 1.2, props: ['gun'] }, { kind: 'walker', pose: 'listen', props: ['gun'], yaw: 180 }, { kind: 'sentry', pose: 'sitFire', y: 0 }],
  work: [{ kind: 'scout', pose: 'crouch', speed: 1.5 }, { kind: 'scout', pose: 'crouch' }, { kind: 'scout', pose: 'cut', props: ['knife'] }, { kind: 'veteran', pose: 'rails', k: 0.5 }, { kind: 'scout', pose: 'whistle', k: 0 }, { kind: 'youth', pose: 'whistle', k: 1 }],
  fight: [{ kind: 'scout', pose: 'bowReady', props: ['bow', 'arrow'] }, { kind: 'scout', pose: 'bowDraw', k: 1, props: ['bow', 'arrow'] }, { kind: 'scout', pose: 'bowDraw', k: 1, low: 1, props: ['bow', 'arrow'] }, { kind: 'scout', pose: 'club', k: 0.42, props: ['club'] }, { kind: 'scout', pose: 'club', k: 0.7, props: ['club'] }, { kind: 'scout', pose: 'seized' }],
  camp: [{ kind: 'walker', pose: 'aimGun', props: ['gun'] }, { kind: 'walker', pose: 'reload', props: ['gun'] }, { kind: 'walker', pose: 'search', speed: 0.9, props: ['gun'] }, { kind: 'sentry', pose: 'shout' }, { kind: 'sentry', pose: 'grab', speed: 2 }, { kind: 'walker', pose: 'fallen' }],
  ride: [{ kind: 'scout', pose: 'astride', speed: 1.7, y: 1.2 }, { kind: 'scout', pose: 'astride', speed: 10, k: 1, y: 1.2 }, { kind: 'rider', pose: 'rideArmed', speed: 8, y: 1.2, props: ['lance'] }, { kind: 'scout', pose: 'mountUp', k: 0.1 }, { kind: 'scout', pose: 'mountUp', k: 0.55, y: 0.7 }, { kind: 'scout', pose: 'mountUp', k: 0.98, y: 1.2 }],
  lods: [{ kind: 'scout', pose: 'gait', speed: 2.6, lod: 'near' }, { kind: 'scout', pose: 'gait', speed: 2.6, lod: 'mid' }, { kind: 'scout', pose: 'gait', speed: 2.6, lod: 'far' }, { kind: 'scout', pose: 'gait', speed: 5.2, lod: 'self' }, { kind: 'walker', pose: 'patrol', speed: 1, lod: 'mid' }, { kind: 'walker', pose: 'patrol', speed: 1, lod: 'far' }],
};
const set = SETS[q.get('set') ?? 'raiders'], t = Number(q.get('t') ?? 1.3);
await Promise.all(set.map(async (s, i) => {
  const who = person(i < 1 ? 5 : 5 + i, s.kind), lod = s.lod ?? 'near';
  const h = await Human.create(pool, mat, { spec: who.spec, scale: who.scale, lods: [lod], props: s.props });
  if (!s.sling) for (const p of s.props ?? []) h.wield(p, true);
  h.show(lod);
  h.root.position.set((set.length / 2 - 0.5 - i) * 1.15, s.y ?? 0, 0); h.root.rotation.y = ((s.yaw ?? Number(q.get('yaw') ?? 0)) * Math.PI) / 180;
  Object.assign(h.moment, { t: t + i * 0.7, phase: 0.2 + i * 0.13, speed: s.speed ?? 0, k: s.k ?? 0, low: s.low ?? 0 });
  h.play(s.pose, 0); h.solve(0.016);
  scene.add(h.root);
}));
const cam = new PerspectiveCamera(Number(q.get('fov') ?? 34), innerWidth / innerHeight, 0.05, 100), at = (q.get('eye') ?? '0,1.5,7').split(',').map(Number), to = (q.get('to') ?? '0,1,0').split(',').map(Number);
cam.position.set(at[0], at[1], at[2]); cam.lookAt(to[0], to[1], to[2]);
for (let i = 0; i < 4; i++) { r.render(scene, cam); await new Promise((d) => setTimeout(d, 60)); }
(window as unknown as { __ready: boolean }).__ready = true;
r.setAnimationLoop(() => r.render(scene, cam));
