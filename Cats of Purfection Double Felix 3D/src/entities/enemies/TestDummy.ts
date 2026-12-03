import { Color3, Mesh, MeshBuilder, Scene, StandardMaterial, Vector3 } from '@babylonjs/core';
import { GameConfig } from '../../game/GameConfig';
import { EnemyBase } from './EnemyBase';

let dummyCount = 0;

/**
 * Test dummy (task 4): a static training target so players and bots have
 * something to shoot before real enemies exist (tiers land in task 11).
 * One pickable box mesh; no AI — it just stands there and dies.
 */
export class TestDummy extends EnemyBase {
  readonly name = 'TestDummy';
  private box: Mesh;

  constructor(scene: Scene, pos: Vector3) {
    const cfg = GameConfig.enemy.dummy;
    super(scene, `dummy_${(dummyCount += 1)}`, cfg.hp);

    this.root.position.copyFrom(pos);
    this.box = MeshBuilder.CreateBox(this.root.name, { size: cfg.size }, scene);
    // box MUST be parented to the root — an unparented box renders at the
    // world origin, so every dummy's body piled up at (0,0,0) (found task 5
    // headless verify 2026-12-02: player raycast missed the dummy body).
    this.box.parent = this.root;
    this.box.position.y = cfg.size / 2 + 0.05;
    const mat = new StandardMaterial(`dummymat_${this.root.name}`, scene);
    mat.diffuseColor = new Color3(0.8, 0.25, 0.2);
    mat.emissiveColor = new Color3(0.25, 0.05, 0.03);
    this.box.material = mat;
    this.registerMesh(this.box);
  }

  /** Static — no behavior. */
  update(_dt: number): void {}

  protected die(): void {
    this.notifyDeath();
    this.root.setEnabled(false);
  }
}
