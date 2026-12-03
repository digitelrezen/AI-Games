import { Scene, Vector3 } from '@babylonjs/core';
import { EntityBase } from '../EntityBase';
import { EventBus, GameEvents } from '../../events/EventBus';
import type { Actor } from '../actors/Actor';

/**
 * Modular enemy base class.
 * Concrete enemies (step 2+) extend this and implement die().
 * Health, position and a simple damage pipeline are provided here.
 */
export abstract class EnemyBase extends EntityBase {
  abstract readonly name: string;
  health: number;
  maxHealth: number;
  protected onDeath?: (enemy: EnemyBase) => void;
  /** Last actor to deal damage — kill credit (task 4). */
  lastAttacker: Actor | null = null;
  /**
   * Optional bus (task 5 wiring): when attached, damage/death emit the
   * pipeline events so StatsSystem/DamagePipeline/GoreSystem see them.
   * The Game attaches it at spawn; bots/dummies without a bus still work
   * via the setOnDeath callback path.
   */
  protected bus: EventBus | null = null;

  attachBus(bus: EventBus): void {
    this.bus = bus;
  }

  constructor(scene: Scene, name: string, health: number) {
    super(scene, name);
    this.health = health;
    this.maxHealth = health;
  }

  get position(): Vector3 {
    return this.root.position;
  }

  get isDead(): boolean {
    return this.health <= 0;
  }

  /** Last hit point (world) — set by takeDamage, used by death events (task 7). */
  protected lastHitPoint: Vector3 | null = null;

  takeDamage(amount: number, point?: Vector3, attacker?: Actor): void {
    if (this.isDead) return;
    if (point) this.lastHitPoint = point.clone();
    if (attacker) this.lastAttacker = attacker;
    this.health -= amount;
    // every landed hit tallies — including the killing blow (task 5 fix)
    this.bus?.emit(GameEvents.EntityDamaged, {
      entity: this,
      damage: amount,
      point: this.lastHitPoint
    });
    if (this.health <= 0) {
      this.health = 0;
      this.die();
    }
  }

  /** Called once when health reaches 0. Subclasses drop loot / spawn gore here. */
  protected abstract die(): void;

  setOnDeath(handler: (enemy: EnemyBase) => void): void {
    this.onDeath = handler;
  }

  protected notifyDeath(): void {
    this.onDeath?.(this);
    // pipeline feed: stats.kills + gore burst + loot hook (task 5 wiring)
    this.bus?.emit(GameEvents.EntityDied, {
      entity: this,
      point: this.lastHitPoint,
      killer: this.lastAttacker
    });
  }
}
