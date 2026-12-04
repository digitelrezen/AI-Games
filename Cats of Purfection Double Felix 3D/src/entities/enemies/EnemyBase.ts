import { Mesh, Scene, Vector3 } from '@babylonjs/core';
import { EntityBase } from '../EntityBase';
import { EventBus, GameEvents } from '../../events/EventBus';
import { Actor } from '../actors/Actor';
import type { SegmentedBody } from '../../effects/gore/SegmentedBody';
import type { DestructibleBody } from '../../effects/gore/DestructibleBody';
import type { Combatant } from '../Combatant';

/**
 * Modular enemy base class.
 * Concrete enemies (step 2+) extend this and implement die().
 * Health, position and a simple damage pipeline are provided here.
 */
export abstract class EnemyBase extends EntityBase implements Combatant {
  abstract readonly name: string;
  health: number;
  maxHealth: number;
  protected onDeath?: (enemy: EnemyBase) => void;
  /** Last actor to deal damage — kill credit (task 4). */
  lastAttacker: Actor | null = null;
  /** Segmented body (task 7) — set by segmented bodies (dummies, future
   *  enemies). Plain-mesh entities leave this null. */
  segmentBody?: SegmentedBody;
  /** Per-segment damage/death orchestrator (task 7). */
  destructible?: DestructibleBody;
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

  /** Whether this entity leaves a shootable CORPSE after death (collapsed
   *  post-mortem bodies: dummies + built enemies). False for entities
   *  that fully ragdoll and are cleaned up on death. The Game's EntityDied
   *  handler keeps corpse-remaining entities in the enemy list/registry. */
  get corpseRemains(): boolean {
    return false;
  }

  /**
   * Per-part death rule (2026-12-04, user: "two of any parts = death and
   *  head shot = death"). When on, the destructible body kills this
   *  entity the moment it loses parts (head alone, or partsToKill lost)
   *  instead of waiting for total HP — ALL enemy tiers and the dummies
   *  opt in; the player keeps the down/revive model (Actor, not here).
   */
  partDeathRule = true;
  /** Once-guard so the rule kill and an HP kill on the SAME hit run
   *  die() exactly once (either path can reach it first). */
  private deathFired = false;

  /** Idempotent death entry: the lethal-hit check and the part-rule
   *  callback both funnel through here. */
  protected finalizeDeath(): void {
    if (this.deathFired) return;
    this.deathFired = true;
    this.health = 0;
    this.die();
  }

  /** Part-rule kill (two parts lost / head severed) — the normal death
   *  path, exactly once. No-op if the entity already died (post-mortem
   *  corpses keep their existing purge logic). */
  partDeathKill(): void {
    this.finalizeDeath();
  }

  /** Clear the once-guard (RangeTarget respawn: the same entity dies and
   *  re-erects many times on one station). */
  resetDeath(): void {
    this.deathFired = false;
  }

  /** Connect the per-part death rule to this entity's body (if it has
   *  one). The body reports a satisfied rule once; the kill then flows
   *  through partDeathKill → finalizeDeath → die(). */
  wirePartDeath(): void {
    if (!this.destructible || !this.partDeathRule) return;
    this.destructible.partDeathRule = true;
    this.destructible.onPartDeathRule = () => {
      if (this.isDead) return; // already dead (HP kill first / post-mortem)
      this.partDeathKill();
    };
  }

  /** Last hit point (world) — set by takeDamage, used by death events (task 7). */
  protected lastHitPoint: Vector3 | null = null;

  takeDamage(amount: number, point?: Vector3, attacker?: Combatant, mesh?: Mesh | null): void {
    const postMortem = this.destructible?.postMortem === true;
    if (this.isDead && !postMortem) return;
    if (point) this.lastHitPoint = point.clone();
    // Kill credit is actor-only (same rule as Actor.lastAttacker).
    if (attacker instanceof Actor) this.lastAttacker = attacker;
    if (postMortem) {
      // 2026-12-03 (user): a collapsed dummy corpse STAYS a target — even
      // when the body lies on the ground a hit drains the unit pools and
      // sprays gore (units still sever) without re-running death.
      if (point && this.segmentBody && this.destructible) {
        const dir = point.subtract(this.root.position);
        if (dir.lengthSquared() < 0.0001) dir.set(0, 1, 0);
        dir.normalize();
        this.destructible.hit(point, dir, amount, this.segmentBody.segmentOfNode(mesh ?? null));
      }
      this.bus?.emit(GameEvents.EntityDamaged, {
        entity: this,
        damage: amount,
        point: this.lastHitPoint
      });
      return;
    }
    this.health -= amount;
    // task 7: per-segment HP + gore, resolved by the hit mesh. A hit can
    // both drain the body's total HP AND sever the part that satisfies
    // the part-death rule — either path funnels into finalizeDeath, which
    // runs die() exactly once.
    if (this.destructible && point && this.segmentBody) {
      const dir = point.subtract(this.root.position);
      if (dir.lengthSquared() < 0.0001) dir.set(0, 1, 0);
      dir.normalize();
      this.destructible.hit(point, dir, amount, this.segmentBody.segmentOfNode(mesh ?? null));
    }
    // every landed hit tallies — including the killing blow (task 5 fix)
    this.bus?.emit(GameEvents.EntityDamaged, {
      entity: this,
      damage: amount,
      point: this.lastHitPoint
    });
    if (this.health <= 0) {
      this.finalizeDeath();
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
