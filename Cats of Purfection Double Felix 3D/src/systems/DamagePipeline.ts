import { Mesh, Vector3 } from '@babylonjs/core';
import { EventBus, GameEvents } from '../events/EventBus';
import { EntityRegistry } from './EntityRegistry';
import { StatsSystem } from './StatsSystem';
import { EnemyBase } from '../entities/enemies/EnemyBase';
import { RangeTarget } from '../entities/range/RangeTarget';
import { inputProbe } from '../input/InputProbe';
import type { Actor } from '../entities/actors/Actor';
import type { GoreSystem } from '../effects/gore/GoreSystem';

/** Payload emitted by weapons on WeaponHit (see src/weapons/HitscanWeapon.ts). */
interface WeaponHitPayload {
  point: Vector3;
  mesh: Mesh | null;
  damage: number;
  /** kill credit (task 5) — the actor owning the weapon */
  attacker?: Actor | null;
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
        if (!entity) {
          // No entity (wall / floor / backdrop) — for accuracy tuning the
          // IMPACT POINT is the data: where a shot that missed every target
          // lands tells the tuning session how the spread cone actually
          // opens (2026-12-04 shooting range).
          inputProbe.note({ e: 'impact', x: p.point.x, y: p.point.y, z: p.point.z });
          return;
        }
        const enemy = entity instanceof EnemyBase ? entity : null;
        if (enemy && enemy.enabled) {
          enemy.takeDamage(p.damage, p.point, p.attacker ?? undefined, p.mesh);
          // Range targets ride their station distance into the remote log
          // (the accuracy-tuning dataset: shot → distance + part).
          if (enemy instanceof RangeTarget) {
            const part = (p.mesh?.name ?? '').replace(/^rt_/, '');
            inputProbe.note({ e: 'hit', t: 'range', d: enemy.stationDistance, part, dmg: p.damage });
          }
        }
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
        const p = e as { entity: EnemyBase; point: unknown };
        this.stats.kills++;
        if (p.point) this.gore.burst(p.point as Vector3);
        this.hooks.onEntityDied(p.entity, p.point as Vector3);
      })
    );
  }

  dispose(): void {
    for (const d of this.disposers) d();
    this.disposers = [];
  }
}
