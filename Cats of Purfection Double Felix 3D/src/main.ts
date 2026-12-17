import '@babylonjs/loaders'; // GLTF/OBJ/DDS loaders registered for future cat models & maps
import { Game } from './game/Game';

const canvas = document.getElementById('renderCanvas') as HTMLCanvasElement;
if (!canvas) {
  throw new Error('renderCanvas element not found');
}

const game = new Game(canvas);
game.start();

// Exposed for the dev console / headless validation (state readback via JS
// evaluation; browser screenshots are allowed for visual verification).
(window as unknown as { __game: Game }).__game = game;

// 12-17L BUILD STAMP: tiny corner badge showing the served bundle hash, so
// the user can verify at a glance which build their browser actually has
// (recurring "still broken" reports were stale-cache builds). pointer-events
// off = never intercepts clicks; hide it by setting #build-stamp display:none.
const buildScript = [...document.scripts].map((s) => s.src).find((s) => s.includes('/assets/index-'));
const stamp = document.createElement('div');
stamp.id = 'build-stamp';
stamp.textContent = 'BUILD ' + (buildScript ? buildScript.split('/').pop() : 'dev');
stamp.setAttribute('style', 'position:fixed;left:8px;bottom:8px;z-index:99999;' +
  'font:11px ui-monospace,monospace;color:#9fe8ff;background:rgba(0,0,0,.6);' +
  'padding:2px 7px;border-radius:4px;pointer-events:none;user-select:none');
document.body.appendChild(stamp);
