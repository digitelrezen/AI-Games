import { Vector3 } from '@babylonjs/core';
import type { Combatant } from '../Combatant';
import type { EnemyDefinition } from '../../data/EnemyTypes';
import type { IPathfinder } from '../../pathfinding/PathGrid';

/**
 * Enemy brain (task 10) — the behavior core of every built enemy.
 *
 * A small state machine, fully data-driven off the EnemyDefinition:
 *
 *   idle    — wander the home area (random point within wanderRadius,
 *             A* path there, pause on arrival)
 *   chase   — a live target within aggroRange: re-plan the path toward it
 *             (every ~0.5 s) and run it
 *   windup  — in attack range: telegraph (lunge), then deliver the attack
 *   cooldown— vulnerable recovery, still tracking the target
 *
 * Deaggro when the target escapes past deaggroRange (bosses set it to 999 —
 * they never give up). Movement goes through the context below, so the
 * brain knows nothing about meshes; pathing goes through IPathfinder
 * (PathGrid today, a real navmesh later — the swap seam).
 */

export type BrainState = 'idle' | 'chase' | 'windup' | 'cooldown' | 'dead';

/** What the brain needs from its body each frame. */
export interface BrainContext {
  /** World position of the enemy's feet. */
  readonly selfPos: Vector3;
  /** Live targets (squad actors) — the brain picks the nearest in range. */
  targets(): Combatant[];
  /** Desired velocity for this frame (m/s, world). The instance integrates. */
  move(velocity: Vector3): void;
  /** 0..1 gait intensity for the walk animation (velocity / max speed). */
  setMoving(v: number): void;
  /** Attack telegraph posture (the body lunges). */
  setLunge(on: boolean): void;
  /** Face a world-space direction (yaw). */
  setFacing(direction: Vector3): void;
  /** The enemy itself (attacker credit + self position for attacks). */
  readonly self: Combatant;
}

const tmpVel = new Vector3();
const tmpDir = new Vector3();

export class EnemyBrain {
  private state: BrainState = 'idle';
  private target: Combatant | null = null;
  /** Current A* path + the waypoint index being walked. */
  private path: Vector3[] = [];
  private pathIdx = 0;
  private repathTimer = 0;
  private wanderPoint: Vector3 | null = null;
  private wanderTimer = 0;
  /** Stuck detection: if the body can't follow the path, re-plan. */
  private lastPos = new Vector3();
  private stuckTimer = 0;
  private attackIndex = 0;
  private windupTimer = 0;
  private cooldownTimer = 0;
  /** Per-attack cooldown clocks (index into def.attacks). */
  private attackCooldowns: number[];

  constructor(
    private def: EnemyDefinition,
    private pathfinder: IPathfinder,
    /** The enemy's spawn/home point (wander center). */
    private home: Vector3,
    /** The player (primary target — always beats a closer bot; the squad
     *  tanks, but the player is who the enemy is hunting). */
    private getPrimary: (() => Combatant | null) | null = null
  ) {
    this.attackCooldowns = def.attacks.map(() => 0);
    this.wanderTimer = 1 + Math.random() * 2;
  }

  get currentState(): BrainState {
    return this.state;
  }
  get currentTarget(): Combatant | null {
    return this.target;
  }

  update(ctx: BrainContext, dt: number): void {
    if (this.state === 'dead') return;

    for (let i = 0; i < this.attackCooldowns.length; i++) {
      this.attackCooldowns[i] = Math.max(0, this.attackCooldowns[i] - dt);
    }

    switch (this.state) {
      case 'idle':
        this.updateIdle(ctx, dt);
        break;
      case 'chase':
        this.updateChase(ctx, dt);
        break;
      case 'windup':
        this.updateWindup(ctx, dt);
        break;
      case 'cooldown':
        this.updateCooldown(ctx, dt);
        break;
    }
  }

  // ------------------------------------------------------------ idle / wander

  private updateIdle(ctx: BrainContext, dt: number): void {
    // aggro check
    const t = this.pickTarget(ctx);
    if (t) {
      this.target = t;
      this.state = 'chase';
      this.wanderPoint = null;
      this.repath(ctx);
      return;
    }

    // wander: pick a point, path there, pause, repeat
    if (!this.wanderPoint) {
      this.wanderTimer -= dt;
      if (this.wanderTimer <= 0) {
        const r = this.def.stats.wanderRadius;
        const a = Math.random() * Math.PI * 2;
        const d = Math.sqrt(Math.random()) * r;
        this.wanderPoint = new Vector3(
          this.home.x + Math.cos(a) * d,
          0,
          this.home.z + Math.sin(a) * d
        );
        this.repath(ctx, this.wanderPoint);
        this.wanderTimer = 2 + Math.random() * 4;
      }
    }
    this.followPath(ctx, dt, 0.6 * this.def.stats.speed, this.wanderPoint);
  }

  // ------------------------------------------------------------------ chase

  private updateChase(ctx: BrainContext, dt: number): void {
    const t = this.target;
    if (!t || t.isDead) {
      this.target = null;
      this.state = 'idle';
      this.repath(ctx);
      return;
    }
    const dist = ctx.selfPos.subtract(t.root.position).length();
    const s = this.def.stats;

    // deaggro (bosses set deaggroRange 999 → they hold)
    if (dist > s.deaggroRange) {
      this.target = null;
      this.state = 'idle';
      this.repath(ctx);
      return;
    }
    // re-target if the current one died and another is closer
    if (t.isDead) {
      this.target = this.pickTarget(ctx);
      if (!this.target) {
        this.state = 'idle';
        this.repath(ctx);
        return;
      }
    }

    // attack check: any ready attack whose range covers the distance
    const atk = this.pickAttack(dist);
    if (atk) {
      this.state = 'windup';
      this.windupTimer = atk.windup;
      return;
    }

    // otherwise keep the path fresh and run
    this.repathTimer -= dt;
    if (this.repathTimer <= 0) {
      this.repath(ctx);
      this.repathTimer = 0.5;
    }
    this.followPath(ctx, dt, this.def.stats.speed, t.root.position);
  }

  // ----------------------------------------------------------------- windup

  private updateWindup(ctx: BrainContext, dt: number): void {
    const t = this.target;
    if (!t || t.isDead) {
      this.state = 'chase';
      this.repath(ctx);
      return;
    }
    ctx.setLunge(true);
    // face the target while telegraphing
    tmpDir.copyFrom(t.root.position).subtractInPlace(ctx.selfPos);
    if (tmpDir.y > 0) tmpDir.y = 0;
    ctx.setFacing(tmpDir);
    // close the last gap at half speed (melee needs to land in range)
    this.followPath(ctx, dt, 0.5 * this.def.stats.speed, t.root.position);

    this.windupTimer -= dt;
    if (this.windupTimer <= 0) {
      ctx.setLunge(false);
      this.deliverAttack(ctx, t);
      this.state = 'cooldown';
      this.cooldownTimer = this.lastAttack ? this.lastAttack.cooldown : 0.5;
    }
  }

  private lastAttack: { kind: string; range: number; windup: number; cooldown: number; damage: number } | null = null;

  private pickAttack(dist: number): EnemyDefinition['attacks'][number] | null {
    for (let i = 0; i < this.def.attacks.length; i++) {
      const a = this.def.attacks[i];
      // melee must be in range; ranged/charge/explosive get a small slack
      const slack = a.kind === 'melee' ? 0.3 : 1.2;
      if (dist <= a.range + slack && this.attackCooldowns[i] <= 0) {
        this.attackIndex = i;
        this.lastAttack = a as { kind: string; range: number; windup: number; cooldown: number; damage: number };
        return a;
      }
    }
    return null;
  }

  /** Deliver the telegraphed attack: all kinds land instant (projectile
   *  visuals are the next slice), gated on the delivery range. */
  private deliverAttack(ctx: BrainContext, t: Combatant): void {
    if (!this.lastAttack) return;
    const a = this.lastAttack;
    this.attackCooldowns[this.attackIndex] = a.cooldown;

    const from = ctx.selfPos;
    const to = t.root.position;
    const dist = from.subtract(to).length();
    const slack = a.kind === 'melee' ? 0.6 : 1.5;
    if (dist > a.range + slack) {
      // they slipped out of range mid-windup — no hit, still cool down a bit
      this.attackCooldowns[this.attackIndex] = Math.max(this.attackCooldowns[this.attackIndex], 0.3);
      return;
    }
    // hit point near the chest (root is at the feet)
    const point = new Vector3(to.x, to.y + 1.1, to.z);
    t.takeDamage(a.damage, point, ctx.self as Combatant);
  }

  // ---------------------------------------------------------------- cooldown

  private updateCooldown(ctx: BrainContext, dt: number): void {
    const t = this.target;
    if (!t || t.isDead) {
      this.target = null;
      this.state = 'idle';
      this.repath(ctx);
      return;
    }
    // hold position-ish: drift toward the target slowly, stay in range
    this.followPath(ctx, dt, 0.3 * this.def.stats.speed, t.root.position);
    this.cooldownTimer -= dt;
    if (this.cooldownTimer <= 0) {
      this.state = 'chase';
      this.repath(ctx);
    }
  }

  // ------------------------------------------------------------ target pick

  /** Nearest live target within aggroRange (null when none). The player
   *  has absolute priority: if they are in aggro range, they're the target
   *  even when a bot is closer (squad bots can intercept, but enemies hunt
   *  the player first — that's the chase feel). */
  private pickTarget(ctx: BrainContext): Combatant | null {
    const primary = this.getPrimary ? this.getPrimary() : null;
    if (primary && !primary.isDead) {
      const d = ctx.selfPos.subtract(primary.root.position).length();
      if (d <= this.def.stats.aggroRange) return primary;
    }
    let best: Combatant | null = null;
    let bestD = this.def.stats.aggroRange;
    for (const t of ctx.targets()) {
      if (t.isDead) continue;
      if (t === primary) continue; // handled above
      const d = ctx.selfPos.subtract(t.root.position).length();
      if (d <= bestD) {
        bestD = d;
        best = t;
      }
    }
    return best;
  }

  // ------------------------------------------------------------------ pathing

  /** (Re)plan the path to `goal` (default: current target). */
  private repath(ctx: BrainContext, goal?: Vector3): void {
    const g = goal ?? (this.target ? this.target.root.position : this.wanderPoint);
    if (!g) {
      this.path.length = 0;
      return;
    }
    const p = this.pathfinder.findPath(ctx.selfPos, g);
    this.path = p ? p : [];
    this.pathIdx = 0;
    this.repathTimer = 0.5;
  }

  /**
   * Walk the current path toward `goal` at `speed`. Falls back to direct
   * steering when the path is exhausted or stale (chase re-plans on a
   * timer). Includes stuck detection: no real progress for ~0.8 s forces a
   * re-plan with a jittered goal (collider push-back can pin a waypoint).
   */
  private followPath(ctx: BrainContext, dt: number, speed: number, goal: Vector3 | null): void {
    const pos = ctx.selfPos;
    let dest: Vector3 | null = null;

    if (this.path.length > 0 && this.pathIdx < this.path.length) {
      const wp = this.path[this.pathIdx];
      const dWp = pos.subtract(wp).length();
      if (dWp < 0.6) {
        this.pathIdx++;
        if (this.pathIdx >= this.path.length) {
          // path complete
          if (this.state === 'idle') this.wanderPoint = null;
        } else {
          dest = this.path[this.pathIdx];
        }
      } else {
        dest = wp;
      }
    }

    let vel = tmpVel;
    if (dest) {
      tmpDir.copyFrom(dest).subtractInPlace(pos);
    } else if (goal) {
      tmpDir.copyFrom(goal).subtractInPlace(pos);
    } else {
      vel.set(0, 0, 0);
      ctx.move(vel);
      ctx.setMoving(0);
      return;
    }

    const d = tmpDir.length();
    if (d < 1e-4) {
      vel.set(0, 0, 0);
      ctx.move(vel);
      ctx.setMoving(0);
      return;
    }
    tmpDir.scaleInPlace(speed / d);
    vel.copyFrom(tmpDir);
    vel.y = 0;
    ctx.move(vel);
    ctx.setMoving(Math.min(1, speed / Math.max(0.001, this.def.stats.speed)));
    ctx.setFacing(tmpDir);

    // stuck detection
    const step = pos.subtract(this.lastPos).length();
    this.lastPos.copyFrom(pos);
    if (d > 1.0 && step < speed * dt * 0.5) {
      this.stuckTimer += dt;
      if (this.stuckTimer > 0.8) {
        this.stuckTimer = 0;
        const jitter = goal
          ? new Vector3(goal.x + (Math.random() - 0.5) * 2, 0, goal.z + (Math.random() - 0.5) * 2)
          : goal;
        this.repath(ctx, jitter ?? undefined);
      }
    } else {
      this.stuckTimer = Math.max(0, this.stuckTimer - dt);
    }
  }
}
