import { Scene, StandardMaterial, Vector3 } from '@babylonjs/core';
import type { TeamId } from '../game/GameConfig';

/** Axis-aligned bounding box used for arcade-style player collision. */
export interface ColliderBox {
  center: Vector3;
  half: Vector3;
}

/**
 * Base class for all maps/levels.
 * A map builds its visuals (ground, walls, props, lighting) and registers
 * collider boxes that the player (and later enemies) collide against.
 */
export abstract class MapBase {
  protected scene: Scene;
  readonly name: string;
  protected colliders: ColliderBox[] = [];

  constructor(scene: Scene, name: string) {
    this.scene = scene;
    this.name = name;
  }

  /** Build all visuals + colliders. Called once at map load. */
  abstract build(): void | Promise<void>;

  /** Where a fresh run places the player (y = 0; the Game adds eye
   *  height) — TestArena's corner, the RangeMap's firing line. */
  abstract get playerSpawn(): Vector3;

  /** Team spawn pads (task 8 PvP) — the mode manager teleports actors
   *  onto these when a match starts. */
  abstract getTeamSpawns(): Record<TeamId, Vector3>;

  /** Containment-net test (2026-12-04): true when a position is outside
   *  this map's playable area (jumped the wall / a bug). The Game teleports
   *  the player back to their respawn point on a true answer. */
  abstract outOfBounds(p: Vector3): boolean;

  getColliders(): ColliderBox[] {
    return this.colliders;
  }

  protected addBoxCollider(center: Vector3, half: Vector3): void {
    this.colliders.push({ center: center.clone(), half: half.clone() });
  }

  /** Tear everything this map created out of the scene (map hot-swap,
   *  2026-12-04 shooting range: TestArena ↔ RangeMap). Colliders are
   *  cleared IN PLACE — the player/bots hold a live reference to this
   *  exact array, so it must keep existing (Game re-points them at the
   *  new map's array when the maps swap). */
  dispose(): void {
    const isMapNode = (n: { name: string }) =>
      n.name.startsWith('ra_') || n.name.startsWith('wall') || n.name === 'ground' ||
      n.name.startsWith('teamSpawn') || n.name.startsWith('barrier') || n.name.startsWith('pillar') ||
      n.name.startsWith('landmark') || n.name.startsWith('gridTex');
    // Iterate COPIES: dispose() removes the node from the live array while
    // we walk it — a live for..of skips every second mesh (the 2026-12-04
    // hot-swap leaked half the range's geometry that way). Shared
    // materials/textures are disposed once (many meshes share one).
    const deadMats = new Set<StandardMaterial>();
    const deadTexs = new Set<{ dispose?: () => void }>();
    for (const m of [...this.scene.meshes]) {
      if (!isMapNode(m)) continue;
      const mat = m.material as StandardMaterial | null;
      if (mat && !deadMats.has(mat)) {
        deadMats.add(mat);
        const tex = mat.diffuseTexture as { dispose?: () => void } | null;
        if (tex && typeof tex.dispose === 'function' && !deadTexs.has(tex)) {
          deadTexs.add(tex);
          tex.dispose();
        }
        mat.dispose();
      }
      m.dispose(false, true);
    }
    // TransformNode parents (the range's procedural trucks) are not in
    // scene.meshes — sweep them too, or they leak on every hot-swap.
    for (const n of [...this.scene.transformNodes]) {
      if (isMapNode(n)) n.dispose();
    }
    for (const l of [...this.scene.lights]) {
      if (l.name.startsWith('arena') || l.name.startsWith('ra_')) l.dispose();
    }
    this.colliders.length = 0;
  }
}
