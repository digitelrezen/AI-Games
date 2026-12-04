import { Vector3 } from '@babylonjs/core';
import type { Scene } from '@babylonjs/core';
import type { Combatant } from '../Combatant';
import type { GoreSystem } from '../../effects/gore/GoreSystem';
import type { EventBus } from '../../events/EventBus';
import { loadEnemyData, EnemyDataStore } from '../../data/EnemyData';
import type { EnemyDefinition, EnemySet } from '../../data/EnemyTypes';
import { EnemyInstance } from './EnemyInstance';
import type { IPathfinder } from '../../pathfinding/PathGrid';

/**
 * The enemy builder (task 10 — Decision 17: it writes DATA, never code).
 *
 * Runtime half of the feature:
 *   - holds the EnemyDataStore (defaults + fetched data file + in-session
 *     builder saves)
 *   - `spawn(defId)` builds a live EnemyInstance from a definition
 *   - `spawnSet(mapId)` builds a whole per-map set around an anchor
 *
 * Authoring half (the EnemyBuilderScreen dev panel): fills a form, tests
 * spawns live, and SAVE registers the definition in the store + downloads
 * a .json file for `public/assets/enemies/` (the browser can't write into
 * the repo — the download IS the disk write; the next load merges it).
 */
export class EnemyBuilder {
  readonly store: EnemyDataStore;
  private instances: EnemyInstance[] = [];
  private scene: Scene;
  private gore: GoreSystem;
  private pathfinder: IPathfinder;
  private eventBus: EventBus;
  private getTargets: () => Combatant[];
  /** Primary target (the player) — enemies hunt the player first, even
   *  when a closer squad bot is in range. */
  private getPrimary: () => Combatant | null;
  /** Called with each new instance (the Game pushes it into its own
   *  `enemies` list so the per-frame update loop, the radar and the PvE
   *  bot targeting all see it). */
  private onInstance: (inst: EnemyInstance) => void;

  constructor(
    scene: Scene,
    gore: GoreSystem,
    pathfinder: IPathfinder,
    eventBus: EventBus,
    getTargets: () => Combatant[],
    getPrimary: () => Combatant | null,
    onInstance: (inst: EnemyInstance) => void
  ) {
    this.scene = scene;
    this.gore = gore;
    this.pathfinder = pathfinder;
    this.eventBus = eventBus;
    this.getTargets = getTargets;
    this.getPrimary = getPrimary;
    this.onInstance = onInstance;
    this.store = new EnemyDataStore(null);
  }

  /** Re-point the pathfinding grid (map hot-swap, 2026-12-04): instances
   *  created AFTER this pick the new grid up (the spawn site reads
   *  `this.pathfinder` live). */
  setPathfinder(pf: IPathfinder): void {
    this.pathfinder = pf;
  }

  /** Fetch the builder data file and merge it (defaults stay as fallback).
   *  Returns the number of definitions after the merge. */
  async loadFromDataFile(): Promise<number> {
    const file = await loadEnemyData();
    if (file) this.store.mergeFile(file);
    return this.store.definitions.size;
  }

  /** Spawn one enemy from a stored definition (by id). */
  spawn(defId: string, pos?: Vector3): EnemyInstance | null {
    const def = this.store.getDefinition(defId);
    if (!def) return null;
    return this.spawnDefinition(def, pos);
  }

  /** Spawn one enemy from an in-memory definition (the builder screen's
   *  test path — the definition may not be in the store yet). */
  spawnDefinition(def: EnemyDefinition, pos?: Vector3): EnemyInstance | null {
    const p = pos ? pos.clone() : new Vector3(0, 0, -20);
    p.y = 0;
    const inst = new EnemyInstance(this.scene, def, p, {
      gore: this.gore,
      pathfinder: this.pathfinder,
      getTargets: this.getTargets,
      getPrimary: this.getPrimary,
      eventBus: this.eventBus
    });
    this.instances.push(inst);
    this.onInstance(inst);
    return inst;
  }

  /** Spawn a per-map set around an anchor: each entry gets `count` units
   *  spread within `spread` m of the anchor. (Task 11's spawner will drive
   *  this; today it is the manual/dev path.) */
  spawnSet(mapId: string, anchor?: Vector3): number {
    const set = this.store.getSet(mapId);
    if (!set) return 0;
    const a = anchor ?? (set.anchor ? new Vector3(...set.anchor) : new Vector3(0, 0, -20));
    a.y = 0;
    let n = 0;
    for (const entry of set.entries) {
      for (let i = 0; i < entry.count; i++) {
        const ang = Math.random() * Math.PI * 2;
        const r = Math.sqrt(Math.random()) * entry.spread;
        const pos = new Vector3(a.x + Math.cos(ang) * r, 0, a.z + Math.sin(ang) * r);
        if (this.spawn(entry.defId, pos)) n++;
      }
    }
    return n;
  }

  /** Alive builder instances. */
  get alive(): EnemyInstance[] {
    return this.instances.filter((i) => !i.isDead);
  }

  /** Kill + dispose every LIVE instance (the `eclear` command). */
  clear(): number {
    let n = 0;
    for (const i of this.instances) {
      if (i.isDead) continue;
      // force-kill without gore spam: drop the health so takeDamage's
      // pipeline runs once (death ragdoll included)
      i.takeDamage(i.health);
      n++;
    }
    return n;
  }

  /** Dispose already-dead instances (their roots linger after the
   *  EntityDied cleanup). Called by eclear after clear(). */
  purgeDead(): number {
    let n = 0;
    for (const i of this.instances) {
      if (i.isDead) {
        i.dispose();
        n++;
      }
    }
    this.instances = this.instances.filter((i) => !i.isDead);
    return n;
  }

  dispose(): void {
    for (const i of this.instances) i.dispose();
    this.instances = [];
  }
}
