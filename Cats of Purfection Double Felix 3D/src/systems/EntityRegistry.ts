import { Mesh, TransformNode } from '@babylonjs/core';
import { EntityBase } from '../entities/EntityBase';

/**
 * Mesh → entity resolver (0.2.0). The weapon raycast returns a MESH;
 * everything gameplay-shaped (damage, gore, loot) is ENTITY-shaped. This
 * registry is the bridge: entities register their hit meshes, the damage
 * pipeline resolves a picked mesh (walking up parents) to its owner.
 */
export class EntityRegistry {
  private meshToEntity = new Map<Mesh | TransformNode, EntityBase>();

  register(entity: EntityBase): void {
    for (const m of entity.getMeshes()) this.meshToEntity.set(m, entity);
  }

  unregister(entity: EntityBase): void {
    for (const m of entity.getMeshes()) this.meshToEntity.delete(m);
  }

  /** Resolve a picked mesh (or any ancestor chain) to its owning entity. */
  resolve(mesh: (Mesh | TransformNode) | null | undefined): EntityBase | null {
    let node: (Mesh | TransformNode) | null = mesh ?? null;
    let hops = 0;
    while (node && hops++ < 8) {
      const entity = this.meshToEntity.get(node);
      if (entity) return entity;
      node = node.parent as (Mesh | TransformNode) | null;
    }
    return null;
  }
}
