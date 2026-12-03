import { Vector3 } from '@babylonjs/core';
import { GameConfig } from '../../game/GameConfig';
import { SEGMENT_NAMES, type SegmentedBody, type SegmentName } from './SegmentedBody';
import type { GoreSystem } from './GoreSystem';

/**
 * Destructible body (task 7 — user: "blowing arms legs and heads off").
 *
 * The per-entity glue between a SegmentedBody (segment groups + per-segment
 * HP) and a GoreSystem (particles / decals / debris):
 *
 *   hit()       — every landed hit sprays blood; per-segment HP severs the
 *                 limb (it flies with an impulse along the impact direction)
 *   onDeath()   — ragdoll: every remaining segment flies off, blood pool +
 *                 guts at the kill point
 *   onDown()    — player downed (NOT dead): dramatic burst, body stays whole
 *   reattach()  — respawn/revive: body whole again, segment HP reset
 *   chop()      — dev console: force a segment off
 *
 * Bosses later (task 10 enemy builder) can phase-gate segment removal on
 * this same interface — the destruction is already per-segment.
 */
export class DestructibleBody {
  private destroyed = false;
  private maxHp: number;

  constructor(
    readonly body: SegmentedBody,
    private gore: GoreSystem,
    maxHp: number
  ) {
    this.maxHp = maxHp;
    this.initSegmentHp(maxHp);
  }

  private initSegmentHp(maxHp: number): void {
    const g = GameConfig.gore;
    this.body.setSegmentHp('torso', maxHp * g.torsoHpFraction);
    this.body.setSegmentHp('head', g.headHp);
    // Bipedal humanoid cat (2026-12-03): two legs + two arms.
    for (const leg of ['legL', 'legR'] as SegmentName[]) {
      this.body.setSegmentHp(leg, g.legHp);
    }
    for (const arm of ['armL', 'armR'] as SegmentName[]) {
      this.body.setSegmentHp(arm, g.armHp);
    }
    this.body.setSegmentHp('tail', g.tailHp);
  }

  get isDestroyed(): boolean {
    return this.destroyed;
  }

  /** A hit landed at `point` (world); `segment` if it resolved from the mesh. */
  hit(point: Vector3, direction: Vector3, damage: number, segment?: SegmentName | null): void {
    if (this.destroyed || !this.gore.isEnabled) return;
    const g = GameConfig.gore;
    this.gore.spawnBloodSpray(point, direction, 1 + 0.5 * Math.floor(damage / g.sprayDamageStep));
    if (!segment) return;
    const r = this.body.damageSegment(segment, damage);
    if (r.severed) this.severSegment(segment, point, direction);
  }

  private severSegment(name: SegmentName, point: Vector3, dir: Vector3): void {
    const node = this.body.sever(name);
    if (!node) return;
    this.gore.spawnBloodSpray(point, dir, 2.5);
    this.gore.spawnBloodPool(point, 0.35);
    this.gore.launchDebris(node, point, dir, 1.2, {
      owner: this.body.key,
      onLand: (p) => this.gore.spawnBloodPool(p, 0.3)
    });
  }

  /**
   * Lethal: ragdoll the rest of the body. `point` = last hit (world),
   * `base` = feet/origin position, `dir` = impact direction.
   */
  onDeath(point: Vector3 | null, base: Vector3, dir: Vector3): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (!this.gore.isEnabled) return;
    const g = GameConfig.gore;
    const origin = point ?? base.clone();
    if (g.ragdollOnDeath) {
      for (const name of SEGMENT_NAMES) {
        if (this.body.isSevered(name)) continue;
        const node = this.body.sever(name);
        if (!node) continue;
        const d = name === 'torso' ? dir.clone() : randRadial(dir);
        const amt = name === 'torso' ? 1.0 : 0.7 + Math.random() * 0.7;
        this.gore.spawnBloodSpray(origin, d, 2);
        this.gore.launchDebris(node, origin, d, (g.deathImpulse / g.severImpulse) * amt, {
          owner: this.body.key,
          onLand: (p) => this.gore.spawnBloodPool(p, 0.35)
        });
      }
    }
    this.gore.spawnBloodPool(base, 0.8);
    this.gore.spawnGuts(origin);
  }

  /** Player downed (not dead): a dramatic burst; the body stays intact. */
  onDown(point: Vector3, dir: Vector3): void {
    if (!this.gore.isEnabled) return;
    this.gore.spawnBloodSpray(point, dir, 2);
    this.gore.spawnBloodPool(point, 0.5);
  }

  /** Respawn/revive: whole body, full segment HP, not destroyed. */
  reattach(): void {
    this.body.resetSegments();
    this.initSegmentHp(this.maxHp);
    this.destroyed = false;
  }

  /** Dev console: force a segment off. */
  chop(name: SegmentName, point: Vector3, dir?: Vector3): void {
    if (this.destroyed || this.body.isSevered(name)) return;
    this.severSegment(name, point, dir ?? new Vector3(0, 1, 0));
  }

  /** Drop this body's lingering debris (entity dispose / dclear). */
  dispose(): void {
    this.gore.purgeOwner(this.body.key);
  }
}

/** Random outward direction with an upward bias (ragdoll scatter). */
function randRadial(dir: Vector3): Vector3 {
  const d = dir.clone();
  if (d.lengthSquared() < 0.001) d.set(0, 1, 0);
  d.normalize();
  const up = new Vector3(0, 1, 0);
  let side = Vector3.Cross(d, up);
  if (side.lengthSquared() < 0.001) side.set(1, 0, 0);
  side.normalize();
  const side2 = Vector3.Cross(d, side).normalize();
  const a = Math.random() * Math.PI * 2;
  const r = 0.6 + Math.random() * 0.9;
  return d
    .scale(0.5)
    .add(side.scale(Math.cos(a) * r))
    .add(side2.scale(Math.sin(a) * r))
    .add(up.scale(0.4));
}
