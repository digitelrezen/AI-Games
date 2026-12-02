import { Vector3 } from '@babylonjs/core';
import { EventBus, GameEvents } from '../../events/EventBus';
import { GameConfig } from '../../game/GameConfig';
import type { MovementSource } from '../../input/MovementSource';
import type { EnemyBase } from '../enemies/EnemyBase';
import type { Actor } from './Actor';

/**
 * Live context the brain queries each frame (wired by the Squad).
 * `rejoinPoint` is the mid-run rejoin rule (user 2026-12-02): a reviver
 * spawning to revive a downed ally comes back a ways BEHIND the ally along
 * the squad's travel direction and has to run to them — no teleport-to-ally.
 */
export interface BotContext {
  player: () => Actor | null;
  enemies: () => EnemyBase[];
  allies: () => Actor[];
  rejoinPoint: (downedPos: Vector3) => Vector3;
}

/**
 * BotBrain (task 4): the bot's decision-maker, fed to the SAME grounded
 * controller the player uses (decision 3 — player ≡ bot). It implements
 * `MovementSource`: virtual sprint/jump keys + a directed move vector.
 *
 * Priority order:
 *  1. REVIVE (only bots with the 'revive' capability — "certain ones",
 *     placeholder rule: the titan class, user to tune): rejoin behind the
 *     downed ally, run to them, channel reviveTime seconds.
 *  2. ENGAGE nearest living enemy within aggroRange: close to attackRange,
 *     then fire (hitscan with spread) on fireCooldown.
 *  3. FOLLOW the player to its formation slot (sprint when far).
 *
 * Bots do NOT crouch or slide — they walk/sprint/hop (stuck → jump).
 */
export class BotBrain implements MovementSource {
  private actor: Actor | null = null;
  private ctx: BotContext;
  private formation: { x: number; z: number };
  private held = new Set<string>();
  private jumpQueued = false;
  private desired = new Vector3();
  private stuckTimer = 0;

  // revive state
  private reviveTarget: Actor | null = null;
  private reviveTimer = 0;
  private rejoined = false;

  constructor(ctx: BotContext, formation: { x: number; z: number }) {
    this.ctx = ctx;
    this.formation = formation;
  }

  /** Wire the live context (the Squad does this after the actor exists). */
  setContext(ctx: BotContext): void {
    this.ctx = ctx;
  }

  bind(actor: Actor): void {
    this.actor = actor;
  }

  /** Decide this frame (called by Actor.update BEFORE the controller). */
  update(dt: number, eventBus: EventBus): void {
    const me = this.actor;
    if (!me || me.isOutOfAction) {
      this.held.clear();
      this.desired.setAll(0);
      return;
    }
    this.desired.setAll(0);
    const cfg = GameConfig.coop;
    const myPos = me.controller.position;

    // --- 1. REVIVE (capable bots only) -------------------------------
    if (me.canRevive) {
      const downed = this.findDownedAlly();
      if (downed) {
        if (this.reviveTarget !== downed) {
          this.reviveTarget = downed;
          this.reviveTimer = cfg.reviveTime;
          this.rejoined = false;
          eventBus.emit(GameEvents.ReviveStarted, { by: me, target: downed, time: cfg.reviveTime });
        }
        if (!this.rejoined) {
          // "they just spawn back a ways and have to run to you"
          me.controller.teleport(this.ctx.rejoinPoint(downed.position));
          this.rejoined = true;
        }
        const to = downed.position.clone().subtract(myPos);
        const dist = Math.sqrt(to.x * to.x + to.z * to.z);
        me.controller.setLookDir(to);
        if (dist > cfg.reviveRange * 0.8) {
          to.y = 0;
          this.desired.copyFrom(to).normalize();
          this.held.add('sprint');
        } else {
          this.held.delete('sprint');
          this.reviveTimer -= dt;
          eventBus.emit(GameEvents.ReviveProgress, {
            by: me,
            target: downed,
            t: Math.max(0, this.reviveTimer)
          });
          if (this.reviveTimer <= 0) {
            me.revive(downed);
            this.reviveTarget = null;
          }
        }
        this.updateStuck(dt);
        return;
      }
      this.reviveTarget = null;
      this.rejoined = false;
    }

    // --- 2. ENGAGE nearest living enemy ------------------------------
    let target: EnemyBase | null = null;
    let best: number = cfg.aggroRange;
    for (const e of this.ctx.enemies()) {
      if (e.isDead) continue;
      const d = Vector3.Distance(myPos, e.root.position);
      if (d < best) {
        best = d;
        target = e;
      }
    }
    if (target) {
      const to = target.root.position.clone().add(new Vector3(0, 0.5, 0)).subtract(myPos);
      const d = to.length();
      me.controller.setLookDir(to);
      if (d > cfg.attackRange) {
        to.y = 0;
        this.desired.copyFrom(to).normalize();
        this.held.add('sprint');
      } else {
        this.held.delete('sprint');
        me.weapon?.fire(myPos.clone(), to.normalize(), target);
      }
      this.updateStuck(dt);
      return;
    }

    // --- 3. FOLLOW the player to the formation slot ------------------
    const player = this.ctx.player();
    if (player) {
      const goal = player.controller.position.clone();
      goal.x += this.formation.x;
      goal.z += this.formation.z;
      const to = goal.subtract(myPos);
      const d = Math.sqrt(to.x * to.x + to.z * to.z);
      if (d > cfg.followStopDistance) {
        to.y = 0;
        this.desired.copyFrom(to).normalize();
        me.controller.setLookDir(to);
        if (d > cfg.followSprintDistance) this.held.add('sprint');
        else this.held.delete('sprint');
      } else {
        this.held.delete('sprint');
        const toPlayer = player.controller.position.clone().subtract(myPos);
        if (toPlayer.lengthSquared() > 1e-4) me.controller.setLookDir(toPlayer);
      }
    }
    this.updateStuck(dt);
  }

  /** Nearest downed ally (the player today; bots never go down). */
  private findDownedAlly(): Actor | null {
    let nearest: Actor | null = null;
    let best = Infinity;
    for (const a of this.ctx.allies()) {
      if (a === this.actor || !a.isDowned) continue;
      const d = Vector3.Distance(this.actor!.controller.position, a.controller.position);
      if (d < best) {
        best = d;
        nearest = a;
      }
    }
    return nearest;
  }

  /** Stuck while moving → hop the obstacle (exercises the jump path). */
  private updateStuck(dt: number): void {
    if (this.desired.lengthSquared() > 1e-6 && this.actor!.controller.hSpeed < 0.5) {
      this.stuckTimer += dt;
      if (this.stuckTimer > 0.5) {
        this.jumpQueued = true;
        this.stuckTimer = 0;
      }
    } else {
      this.stuckTimer = 0;
    }
  }

  // ------------------------------------------------------------------ MovementSource

  isDown(action: string): boolean {
    return this.held.has(action);
  }

  pressed(action: string): boolean {
    return action === 'jump' && this.jumpQueued;
  }

  getBinding(_action: string) {
    return undefined;
  }

  clearHeld(): void {
    this.held.clear();
    this.jumpQueued = false;
  }

  endFrame(): void {
    this.jumpQueued = false;
  }

  dispose(): void {}

  directedMove(): Vector3 | null {
    return this.desired.lengthSquared() > 1e-6 ? this.desired : null;
  }
}
