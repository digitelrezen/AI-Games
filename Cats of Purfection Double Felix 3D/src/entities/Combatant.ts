import type { Mesh, TransformNode, Vector3 } from '@babylonjs/core';

/**
 * Anything combat can damage (task 8). `EnemyBase` (PvE dummies/enemies)
 * and `Actor` (PvE allies + both PvP teams) both satisfy this, so
 * `BotBrain` and `BotHitscan` target either without special-casing — the
 * squad's target provider just returns whatever the current mode wants
 * shot (PvE = the dummy pool, PvP = the enemy team's actors).
 */
export interface Combatant {
  /** Entity root — the brain measures distance from here. */
  readonly root: TransformNode;
  /** True once dead — the brain skips these. */
  isDead: boolean;
  /** `point`/`mesh` feed per-segment gore (task 7); `attacker` is kill
   *  credit (actor kills only — see Actor.lastAttacker). */
  takeDamage(amount: number, point?: Vector3, attacker?: Combatant, mesh?: Mesh | null): void;
}
