import { Mesh, Scene, TransformNode } from '@babylonjs/core';

/**
 * Base class for all world entities (player avatar, enemies, bosses, loot).
 * Provides a scene-attached root node, a per-frame update hook, and a mesh
 * registry so the damage pipeline can resolve hit meshes to logical entities.
 */
export abstract class EntityBase {
  protected scene: Scene;
  readonly root: TransformNode;
  enabled = true;
  /** Meshes that count as "hitting this entity" (falls back to root children). */
  protected entityMeshes: (Mesh | TransformNode)[] = [];

  constructor(scene: Scene, name: string) {
    this.scene = scene;
    this.root = new TransformNode(name, scene);
  }

  abstract update(dt: number): void;

  /** Register a mesh (or node) as part of this entity's hit surface. */
  protected registerMesh(m: Mesh | TransformNode): void {
    this.entityMeshes.push(m);
  }

  /** All meshes that should resolve to this entity (hit test targets). */
  getMeshes(): (Mesh | TransformNode)[] {
    return this.entityMeshes.length
      ? this.entityMeshes
      : (this.root.getChildren() as (Mesh | TransformNode)[]);
  }

  dispose(): void {
    this.entityMeshes = [];
    this.root.dispose();
  }
}
