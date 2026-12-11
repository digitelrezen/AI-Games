import { MeshBuilder, StandardMaterial, Color3, Vector3, Scene, Mesh, TransformNode } from '@babylonjs/core';
import { GameEvents } from '../events/EventBus';
import type { EventBus } from '../events/EventBus';

/**
 * A grenade pickup: small olive-green cylinder body with a pin/lever on top.
 * Bobs gently in place and disappears when the player presses interact (E).
 * Emits `ItemCollected` on pickup.
 */
export class PickupEntity {
  /** True once the grenade has been collected (its mesh is hidden). */
  collected = false;
  /** Collect radius (1.5 m, measured horizontally). */
  readonly interactRange = 1.5;

  private root: TransformNode;
  private material: StandardMaterial;
  private baseY: number;
  private phase = 0;
  private eventBus: EventBus;

  constructor(scene: Scene, eventBus: EventBus, position: Vector3) {
    this.eventBus = eventBus;
    this.baseY = position.y;
    this.phase = Math.random() * Math.PI * 2;

    // Root transform for bobbing
    this.root = new TransformNode('tr_pickup_root', scene);
    this.root.position.set(position.x, position.y, position.z);

    // Olive green material (grenade body)
    const mat = new StandardMaterial('tr_pickupMat', scene);
    mat.diffuseColor = new Color3(0.35, 0.42, 0.2); // olive green
    mat.emissiveColor = new Color3(0.08, 0.1, 0.04); // subtle glow
    mat.specularColor = new Color3(0.3, 0.3, 0.3);
    this.material = mat;

    // Grenade body: small cylinder (0.12m radius, 0.18m tall)
    const body = MeshBuilder.CreateCylinder('tr_grenade_body', { diameter: 0.12, height: 0.18, tessellation: 12 }, scene);
    body.material = mat;
    body.parent = this.root;
    body.position.y = 0.09; // sit on the ground
    body.isPickable = false;

    // Top cap: small cylinder (the "head" with the pin)
    const head = MeshBuilder.CreateCylinder('tr_grenade_head', { diameter: 0.07, height: 0.05, tessellation: 8 }, scene);
    head.material = mat;
    head.parent = this.root;
    head.position.y = 0.205;
    head.isPickable = false;

    // Pin/lever: thin box sticking out the top
    const lever = MeshBuilder.CreateBox('tr_grenade_lever', { width: 0.02, height: 0.02, depth: 0.07 }, scene);
    lever.material = mat;
    lever.parent = this.root;
    lever.position.set(0.04, 0.23, 0);
    lever.rotation.z = -0.3;
    lever.isPickable = false;

    // Pin ring: tiny torus
    const ring = MeshBuilder.CreateTorus('tr_grenade_ring', { diameter: 0.03, thickness: 0.008, tessellation: 8 }, scene);
    ring.material = mat;
    ring.parent = this.root;
    ring.position.y = 0.235;
    ring.isPickable = false;
  }

  /** True when the player is within collect range (horizontal distance). */
  isInInteractRange(pos: Vector3): boolean {
    return Math.hypot(pos.x - this.root.position.x, pos.z - this.root.position.z) <= this.interactRange;
  }

  /** Hide the grenade and emit ItemCollected. Idempotent. */
  collect(): void {
    if (this.collected) return;
    this.collected = true;
    this.root.setEnabled(false);
    this.eventBus.emit(GameEvents.ItemCollected, { x: this.root.position.x, y: this.root.position.y, z: this.root.position.z, kind: 'grenade' });
  }

  /** Gentle bob (sine, 0.05 m amplitude, 2 s period). */
  update(dt: number): void {
    if (this.collected) return;
    this.phase += dt;
    this.root.position.y = this.baseY + 0.05 + Math.sin(this.phase * (Math.PI / 1.0)) * 0.05;
  }

  /** Dispose the grenade mesh from the scene. */
  dispose(): void {
    this.root.dispose();
  }
}
