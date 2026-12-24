import './ui/styles.css';
import type { QualityName } from './core/contracts';
import { Game } from './core/game';
import { Save } from './core/save';
import { Engine } from './engine/engine';
import { Input } from './engine/input';
import { QUALITY } from './engine/quality';

async function boot(): Promise<void> {
  const asked = new URLSearchParams(location.search).get('quality');
  const engine = new Engine(document.getElementById('app')!, (asked && asked in QUALITY ? asked : new Save().data.quality) as QualityName);
  await engine.init();
  await new Game(engine, new Input(engine.renderer.domElement), document.getElementById('ui')!).boot();
}

boot().catch((e: unknown) => {
  console.error(e);
  const p = document.createElement('p');
  p.className = 'boot-error';
  p.textContent = 'This browser could not start the 3D world. Try a current Chrome or Edge, or add ?backend=webgl to the address.';
  document.getElementById('ui')!.append(p);
});
