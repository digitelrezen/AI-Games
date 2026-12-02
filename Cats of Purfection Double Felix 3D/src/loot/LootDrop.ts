import { Color3, Mesh, Scene, StandardMaterial, TransformNode, Vector3 } from '@babylonjs/core';
import { EventBus, GameEvents } from '../events/EventBus';
import { RARITY_COLORS, type ItemData } from './LootTable';

/**
 * Visible loot pickup (0.2.0): a glowing rarity-colored orb that bobs and
 * spins at the drop point. Walking within pickupRadius collects it, which
 * emits loot:picked (Game → Inventory + stats + sfx).
 */
export class LootDrop {
  readonly root: TransformNode;
  private orb: Mesh;
  private collected = false;
  private t = Math.random() * Math.PI * 2;
  readonly item: ItemData;
  private pickupRadius: number;
  private bus: EventBus;

  constructor(scene: Scene, point: Vector3, item: ItemData, pickupRadius: number, bus: EventBus) {
    this.item = item;
    this.pickupRadius = pickupRadius;
    this.bus = bus;
    this.root = new TransformNode('lootDrop', scene);
    this.root.position = point.clone().add(new Vector3(0, 0.5, 0));
    this.orb = Mesh.CreateSphere('lootOrb', 12, 0.4, scene);
    const mat = new StandardMaterial('lootMat', scene);
    mat.emissiveColor = Color3.FromHexString(RARITY_COLORS[item.rarity]);
    mat.diffuseColor = Color3.Black();
    this.orb.material = mat;
    this.root.addChild(this.orb);
  }

  get worldPosition(): Vector3 {
    return this.root.absolutePosition;
  }

  get isCollected(): boolean {
    return this.collected;
  }

  update(dt: number, playerPos: Vector3): void {
    if (this.collected) return;
    this.t += dt * 2;
    this.orb.position.y = Math.sin(this.t) * 0.15;
    this.orb.rotation.y += dt * 1.5;
    if (Vector3.Distance(playerPos, this.worldPosition) < this.pickupRadius) {
      this.collect();
    }
  }

  collect(): void {
    if (this.collected) return;
    this.collected = true;
    this.bus.emit(GameEvents.LootPicked, {
      item: this.item,
      name: this.item.name,
      point: this.worldPosition.clone()
    });
    this.dispose();
  }

  dispose(): void {
    this.orb.dispose();
    this.root.dispose();
  }
}
