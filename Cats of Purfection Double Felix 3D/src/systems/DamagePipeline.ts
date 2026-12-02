import { Mesh, Vector3 } from '@babylonjs/core';
import { EventBus, GameEvents } from '../events/EventBus';
import { EntityRegistry } from './EntityRegistry';
import { StatsSystem } from './StatsSystem';
import { EnemyBase } from '../entities/enemies/EnemyBase';
import type { GoreSystem } from '../effects/gore/GoreSystem';

/** Payload emitted by weapons on WeaponHit (see src/weapons/TestPistol.ts). */
interface WeaponHitPayload {
  point: Vector3;
  mesh: Mesh | null;
  damage: number;
}

/**
 * Damage pipeline (0.2.0): the single place where "a shot hit something"
 * becomes gameplay.
 *
 *   weapon:hit → registry.resolve(mesh) → enemy.takeDamage(...)
 *   entity:damaged (emitted by the enemy) → run stats (hits / damage dealt)
 *   entity:died  (emitted by the enemy)  → kills + gore burst + loot drop
 *
 * Walls, floor and other non-enemy geometry are ignored here (weapons still
 * show tracers/impacts for them).
 */
export interface DamageHooks {
  /** Enemy death: loot roll + drop (Game wires this). */
  onEntityDied: (entity: EnemyBase, point: Vector3) => void;
}

export class DamagePipeline {
  private disposers: (() => void)[] = [];

  constructor(
    private bus: EventBus,
    private registry: EntityRegistry,
    private stats: StatsSystem,
    private hooks: DamageHooks,
    private gore: GoreSystem
  ) {
    this.disposers.push(
      this.bus.on(GameEvents.WeaponFired, () => {
        this.stats.shotsFired++;
      })
    );
    this.disposers.push(
      this.bus.on(GameEvents.WeaponHit, (e) => {
        const p = e as WeaponHitPayload;
        if (!p.mesh) return;
        const entity = this.registry.resolve(p.mesh);
        if (!entity) return;
        const enemy = entity instanceof EnemyBase ? entity : null;
        if (enemy && enemy.enabled) enemy.takeDamage(p.damage, p.point);
      })
    );
    this.disposers.push(
      this.bus.on(GameEvents.EntityDamaged, (e) => {
        const p = e as { damage: number };
        this.stats.damageDealt += p.damage;
        this.stats.hits++;
      })
    );
    this.disposers.push(
      this.bus.on(GameEvents.EntityDied, (e) => {
        const p = e as { entity: EnemyBase; point: Vector3 };
        this.stats.kills++;
        this.gore.burst(p.point);
        this.hooks.onEntityDied(p.entity, p.point);
      })
    );
  }

  dispose(): void {
    for (const d of this.disposers) d();
    this.disposers = [];
  }
}
