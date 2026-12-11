import { MeshBuilder, StandardMaterial, Color3, Vector3, Scene, Mesh } from '@babylonjs/core';
import { GameEvents } from '../events/EventBus';
import type { EventBus } from '../events/EventBus';

/**
 * A wall-mounted toggle panel (0.5 x 0.5 x 0.05 box). Off = dark grey,
 * On = emissive blue. Emits `PanelToggled` when the player interacts within
 * range. The mesh is wall-facing via `rotationY`.
 */
export class InteractablePanel {
  /** True when the panel is on (emissive blue). */
  on = false;
  /** Interact radius (2.0 m). */
  readonly interactRange = 2.0;

  private mesh: Mesh;
  private material: StandardMaterial;
  private eventBus: EventBus;

  constructor(scene: Scene, eventBus: EventBus, position: Vector3, rotationY: number) {
    this.eventBus = eventBus;

    const mat = new StandardMaterial('tr_panelMat', scene);
    mat.diffuseColor = new Color3(0.15, 0.16, 0.18); // dark grey (off)
    mat.emissiveColor = new Color3(0, 0, 0);
    this.material = mat;

    const mesh = MeshBuilder.CreateBox('tr_panel', { width: 0.5, height: 0.5, depth: 0.05 }, scene);
    mesh.position.copyFrom(position);
    mesh.rotation.y = rotationY;
    mesh.material = mat;
    mesh.isPickable = false;
    this.mesh = mesh;
  }

  /** True when the player is within interact range (horizontal distance). */
  isInInteractRange(pos: Vector3): boolean {
    return Math.hypot(pos.x - this.mesh.position.x, pos.z - this.mesh.position.z) <= this.interactRange;
  }

  /** Toggle on/off, update the material, and emit PanelToggled. */
  toggle(): void {
    this.on = !this.on;
    if (this.on) {
      this.material.diffuseColor = new Color3(0.05, 0.3, 0.55); // blue
      this.material.emissiveColor = new Color3(0.05, 0.4, 0.75); // emissive blue
    } else {
      this.material.diffuseColor = new Color3(0.15, 0.16, 0.18); // dark grey
      this.material.emissiveColor = new Color3(0, 0, 0);
    }
    this.eventBus.emit(GameEvents.PanelToggled, { panel: this, on: this.on });
  }

  dispose(): void {
    this.mesh.dispose(false, true);
    this.material.dispose();
  }
}
