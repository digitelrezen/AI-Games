import { Color3, MeshBuilder, Scene, StandardMaterial, Vector3 } from '@babylonjs/core';
import { GameConfig } from '../../game/GameConfig';
import { EnemyBase } from './EnemyBase';
import { SegmentedBody } from '../../effects/gore/SegmentedBody';
import { DestructibleBody } from '../../effects/gore/DestructibleBody';
import type { GoreSystem } from '../../effects/gore/GoreSystem';

let dummyCount = 0;

/**
 * Test dummy (task 4 → task 7): a SEGMENTED training target — head, torso,
 * four stub legs and a tail. The bipedal cat segment set has two legs, so
 * the dummy's four stubs group two-per-side into legL/legR (SegmentedBody's
 * legacy leg0..leg3 rules) — blow the left side off and both left stubs
 * fly. On death the whole thing rags dolls and leaves a blood pool.
 * Built from plain boxes (no assets) so gore can be tested the moment a
 * run starts. Part names follow the SegmentedBody.attachTo() convention
 * (same naming as the cat avatar) so the boxes group themselves.
 */
export class TestDummy extends EnemyBase {
  readonly name = 'TestDummy';
  readonly body: SegmentedBody;
  readonly destructible: DestructibleBody;

  constructor(scene: Scene, pos: Vector3, gore: GoreSystem) {
    const cfg = GameConfig.enemy.dummy;
    super(scene, `dummy_${(dummyCount += 1)}`, cfg.hp);

    this.root.position.copyFrom(pos);

    const mat = new StandardMaterial(`dummymat_${this.root.name}`, scene);
    mat.diffuseColor = new Color3(0.8, 0.25, 0.2);
    mat.emissiveColor = new Color3(0.25, 0.05, 0.03);

    interface Part {
      suffix: string;
      w: number;
      h: number;
      d: number;
      x: number;
      y: number;
      z: number;
    }
    const parts: Part[] = [
      { suffix: '_head', w: 0.35, h: 0.35, d: 0.35, x: 0, y: 1.55, z: 0 },
      { suffix: '_body', w: 0.55, h: 0.7, d: 0.35, x: 0, y: 0.95, z: 0 },
      { suffix: '_leg0', w: 0.16, h: 0.55, d: 0.16, x: -0.17, y: 0.28, z: 0.12 },
      { suffix: '_leg1', w: 0.16, h: 0.55, d: 0.16, x: 0.17, y: 0.28, z: 0.12 },
      { suffix: '_leg2', w: 0.16, h: 0.55, d: 0.16, x: -0.17, y: 0.28, z: -0.12 },
      { suffix: '_leg3', w: 0.16, h: 0.55, d: 0.16, x: 0.17, y: 0.28, z: -0.12 },
      { suffix: '_tailRoot', w: 0.14, h: 0.14, d: 0.4, x: 0, y: 0.62, z: -0.3 }
    ];
    for (const p of parts) {
      // box MUST be parented to the root (unparented renders at world origin)
      const box = MeshBuilder.CreateBox(`${this.root.name}${p.suffix}`, {
        width: p.w, height: p.h, depth: p.d
      }, scene);
      box.material = mat;
      box.parent = this.root;
      box.position.set(p.x, p.y, p.z);
      this.registerMesh(box);
    }

    this.body = new SegmentedBody(scene, this.root.name);
    this.body.attachTo(this.root);
    this.segmentBody = this.body;
    this.destructible = new DestructibleBody(this.body, gore, this.maxHealth);
  }

  /** Static — no behavior. */
  update(_dt: number): void {}

  protected die(): void {
    const base = this.root.position.clone();
    const dir = new Vector3(0, 1, 0);
    if (this.lastHitPoint) {
      const delta = this.lastHitPoint.subtract(base);
      if (delta.lengthSquared() > 0.0001) dir.copyFrom(delta.normalize());
    }
    this.destructible.onDeath(this.lastHitPoint, base, dir);
    this.notifyDeath();
    this.root.setEnabled(false);
  }
}
