import {
  Color3,
  MeshBuilder,
  Mesh,
  StandardMaterial,
  Scene,
  TransformNode,
  Vector3
} from '@babylonjs/core';
import { EventBus, GameEvents } from '../events/EventBus';
import type { ColliderBox } from './MapBase';

/**
 * Training-area door: a 1m × 2.2m × 0.1m slab hinged on ONE edge, swinging
 * open 90° about the Y axis when the player interacts (E) within range.
 *
 * Hinge model: a `TransformNode` placed at the hinge corner is the pivot.
 * The door slab is its child at local (0.5, 1.1, 0), so it extends along the
 * node's local +X from the hinge. The node's rotation.y is
 *   `baseYaw + openAngle * t`
 * where `t` is the animation progress (0 = closed, 1 = open). `baseYaw`
 * aligns local +X with the door's closed direction; `openAngle` (±PI/2) is
 * the swing.
 *
 * The AABB collider is registered in the map's live collider list ONLY while
 * the door is logically closed. Opening removes the collider immediately, so
 * the player can walk through while the slab is still swinging.
 */
export class DoorEntity {
  readonly scene: Scene;
  /** Pivot node at the hinge corner. */
  readonly hinge: TransformNode;
  readonly mesh: Mesh;
  /** Logical state: false = closed (blocking), true = open (passable). */
  isOpen = false;
  /** Animation progress 0..1 (0 = closed, 1 = open). */
  private animT = 0;
  /** Live map collider array (the door adds/removes its own box). */
  private colliders: ColliderBox[] | null = null;
  /** The door's collider box (present while closed). */
  private box: ColliderBox;
  /** World position of the door's centre when closed (interact anchor). */
  readonly centerPos: Vector3;
  private eventBus: EventBus;
  /** Y rotation when closed (aligns local +X with the closed direction). */
  private baseYaw: number;
  /** Y rotation added when fully open (±PI/2). */
  private openAngle: number;
  private material: StandardMaterial;

  constructor(
    scene: Scene,
    eventBus: EventBus,
    hingePos: Vector3,
    closedDir: Vector3,
    openAngle: number,
    name: string
  ) {
    this.scene = scene;
    this.eventBus = eventBus;
    this.openAngle = openAngle;

    // baseYaw: the Y rotation that carries local +X onto closedDir
    // (+x → +x at 0, +x → +z at -PI/2, +x → -x at PI, +x → -z at +PI/2).
    const isX = Math.abs(closedDir.x) > 0.5;
    this.baseYaw = isX
      ? closedDir.x > 0 ? 0 : Math.PI
      : closedDir.z > 0 ? -Math.PI / 2 : Math.PI / 2;

    // Hinge pivot node (the mesh is parented to it).
    this.hinge = new TransformNode(`${name}_hinge`, scene);
    this.hinge.position.copyFrom(hingePos);
    this.hinge.rotation.y = this.baseYaw;

    // Door slab (child of the hinge, extending along local +X).
    this.mesh = MeshBuilder.CreateBox(name, { width: 1, height: 2.2, depth: 0.1 }, scene);
    this.mesh.position.set(0.5, 1.1, 0);
    this.mesh.parent = this.hinge;
    this.mesh.isPickable = false;
    this.material = new StandardMaterial(`${name}Mat`, scene);
    this.material.diffuseColor = new Color3(0.2, 0.21, 0.26);
    this.material.specularColor = new Color3(0.05, 0.05, 0.06);
    this.mesh.material = this.material;

    // Collider box (valid while closed).
    const isXDoor = Math.abs(closedDir.x) > 0.5;
    this.box = {
      center: new Vector3(
        hingePos.x + 0.5 * closedDir.x,
        hingePos.y + 1.1,
        hingePos.z + 0.5 * closedDir.z
      ),
      half: isXDoor ? new Vector3(0.5, 1.1, 0.05) : new Vector3(0.05, 1.1, 0.5)
    };
    this.centerPos = this.box.center.clone();
  }

  /**
   * Bind to the map's live collider array and register the (closed) collider.
   * The map calls this once during build; the same array instance is then
   * shared with the player controller, so removals are seen live.
   */
  setColliders(colliders: ColliderBox[]): void {
    this.colliders = colliders;
    this.addCollider();
  }

  private addCollider(): void {
    if (!this.colliders) return;
    if (this.colliders.indexOf(this.box) < 0) this.colliders.push(this.box);
  }

  private removeCollider(): void {
    if (!this.colliders) return;
    const idx = this.colliders.indexOf(this.box);
    if (idx >= 0) this.colliders.splice(idx, 1);
  }

  /** Toggle open/closed. The collider is swapped with the LOGICAL state so
   *  the passage is clear the instant the door opens (even while the slab
   *  is still swinging) and blocked again the instant it closes. */
  toggle(): void {
    if (this.isOpen) {
      this.isOpen = false;
      this.addCollider();
    } else {
      this.isOpen = true;
      this.removeCollider();
    }
    this.eventBus.emit(GameEvents.DoorToggled, { door: this, open: this.isOpen });
  }

  /** Smooth rotation animation: ease animT toward the target over ~0.3 s. */
  update(dt: number): void {
    const target = this.isOpen ? 1 : 0;
    // Exponential approach with a 0.3 s time constant (snappy, no overshoot).
    this.animT += (target - this.animT) * Math.min(1, dt / 0.3 * 3);
    if (Math.abs(this.animT - target) < 0.001) this.animT = target;
    this.hinge.rotation.y = this.baseYaw + this.openAngle * this.animT;
  }

  /** True when the player is within interact range (horizontal distance). */
  isInInteractRange(pos: Vector3): boolean {
    return Math.hypot(pos.x - this.centerPos.x, pos.z - this.centerPos.z) < 2;
  }

  /** Tear out the hinge node, slab and material from the scene. */
  dispose(): void {
    this.removeCollider();
    this.mesh.dispose(false, true);
    this.hinge.dispose();
    this.material.dispose();
  }
}
