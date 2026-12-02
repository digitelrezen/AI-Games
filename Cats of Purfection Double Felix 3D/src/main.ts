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
