import { Vector3 } from '@babylonjs/core';
import { GameConfig } from '../../game/GameConfig';
import {
  SEGMENT_NAMES,
  LIMB_PARTS,
  PART_NAMES,
  COARSE_CASCADE,
  FINE_CHAIN,
  type LimbPart,
  type SegmentedBody,
  type PartName,
  type SegmentName
} from './SegmentedBody';
import type { GoreSystem } from './GoreSystem';

/**
 * Destructible body (task 7 — user: "blowing arms legs and heads off").
 *
 * The per-entity glue between a SegmentedBody (segment groups + per-unit
 * HP) and a GoreSystem (particles / decals / debris):
 *
 *   hit()       — every landed hit sprays blood; per-unit HP severs the
 *                 unit (it flies with an impulse along the impact direction)
 *   onDeath()   — ragdoll: every remaining unit flies off, blood pool +
 *                 guts at the kill point — OR collapse (dummies)
 *   onDown()    — player downed (NOT dead): dramatic burst, body stays whole
 *   reattach()  — respawn/revive: body whole again, unit HP reset
 *   chop()      — dev console: force a unit off
 *
 * DAMAGE UNITS (2026-12-03, user: "heads, hands, elbows, shoulders, feet,
 * knees and hips all need to separate if shot, spraying gore"):
 *   - 12 FINE sub-parts (shoulder/elbow/hand ×2, hip/knee/foot ×2) — each
 *     has its own HP pool; a hit resolved to a sub-part drains ONLY that
 *     pool, and at 0 the sub-part flies off with a blood spray.
 *   - 7 COARSE segments (head/torso/arms/legs/tail) — the pools drain only
 *     from hits that resolve to the whole segment (a single-piece skinned
 *     arm), and at 0 the WHOLE limb amputates.
 *
 * DEATH MODES:
 *   - RAGDOLL (default, players/enemies): every remaining unit flies off;
 *     the owner disables the root.
 *   - COLLAPSE (target dummies, `collapseOnDeath = true`): the body
 *     topples onto the ground and STAYS a target — post-mortem hits keep
 *     severing units while it lies there (even with the body on the
 *     ground) until the torso breaks or every unit is gone, at which
 *     point `onFullyDestroyed` fires and the owner purges the corpse.
 *     (The owner also runs a decay timer as a safety net.)
 */
export class DestructibleBody {
  private destroyed = false;
  private maxHp: number;

  /** True once a collapse-death has happened (dummy corpse mode) — the
   *  body keeps taking hits while it lies there. */
  postMortem = false;
  /** Dummies set this: death = collapse to the ground (stay a target)
   *  instead of the ragdoll. */
  collapseOnDeath = false;
  /** Fired once when a post-mortem corpse is fully torn apart (torso
   *  gone or every unit gone) — the owner purges the corpse. */
  onFullyDestroyed: (() => void) | null = null;
  private corpseDone = false;
  /** Whether the torso was ALREADY severed at the moment of collapse (the
   *  killing blow tore it off pre-death). Such a corpse must NOT purge on
   *  the first post-mortem hit — "torso torn" only counts as done when the
   *  torso is ripped off while the corpse already lies there (found
   *  2026-12-03: torso kills made the corpse vanish before the player
   *  could blow the rest off the ground). */
  private torsoGoneAtDeath = false;

  /** Per-part death rule (2026-12-04, user: "two of any parts = death
   *  and head shot = death"). Owners opt in (all enemy tiers + dummies):
   *  the body then tracks the LOST COARSE segments — the head alone kills,
   *  otherwise `GameConfig.gore.partDeath.partsToKill` lost parts kill.
   *  The kill runs through the owner's NORMAL death path (via
   *  onPartDeathRule), so collapse/ragdoll + EntityDied fire exactly as
   *  for an HP kill. Fine sub-parts never count — they ride with their
   *  limb (severing a hand off an intact arm is gore, not a part lost). */
  partDeathRule = false;
  /** Fired ONCE when the rule is satisfied — the owner kills itself. */
  onPartDeathRule: (() => void) | null = null;
  private lostParts = new Set<SegmentName>();
  private partDeathFired = false;

  /** Coarse segments lost so far (for readouts / tuning). */
  get lostPartNames(): SegmentName[] {
    return [...this.lostParts];
  }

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
    // coarse pools (the skin-layer / whole-limb amputation tier)
    this.body.setSegmentHp('torso', maxHp * g.torsoHpFraction);
    this.body.setSegmentHp('head', g.headHp);
    this.body.setSegmentHp('armL', g.armHp);
    this.body.setSegmentHp('armR', g.armHp);
    this.body.setSegmentHp('legL', g.legHp);
    this.body.setSegmentHp('legR', g.legHp);
    this.body.setSegmentHp('tail', g.tailHp);
    // fine sub-part pools (the per-joint sever tier)
    this.body.setSegmentHp('shoulderL', g.shoulderHp);
    this.body.setSegmentHp('elbowL', g.elbowHp);
    this.body.setSegmentHp('handL', g.handHp);
    this.body.setSegmentHp('shoulderR', g.shoulderHp);
    this.body.setSegmentHp('elbowR', g.elbowHp);
    this.body.setSegmentHp('handR', g.handHp);
    this.body.setSegmentHp('hipL', g.hipHp);
    this.body.setSegmentHp('kneeL', g.kneeHp);
    this.body.setSegmentHp('footL', g.footHp);
    this.body.setSegmentHp('hipR', g.hipHp);
    this.body.setSegmentHp('kneeR', g.kneeHp);
    this.body.setSegmentHp('footR', g.footHp);
  }

  get isDestroyed(): boolean {
    return this.destroyed;
  }

  /** A hit landed at `point` (world); `part` if it resolved from the mesh.
   *  Works pre-death AND post-mortem (corpse mode). */
  hit(point: Vector3, direction: Vector3, damage: number, part?: PartName | null): void {
    if ((this.destroyed && !this.postMortem) || !this.gore.isEnabled) return;
    const g = GameConfig.gore;
    this.gore.spawnBloodSpray(point, direction, 1 + 0.5 * Math.floor(damage / g.sprayDamageStep));
    if (!part) return;
    if (!this.body.damageSegment(part, damage)) return;
    this.severUnit(part, point, direction, 1.2);
    if (this.postMortem) this.checkCorpseDone();
  }

  /** Detach a unit and hand it to the gore system as ballistic debris. */
  private severUnit(part: PartName, point: Vector3, dir: Vector3, impulseScale: number): void {
    const node = this.body.sever(part);
    if (!node) return;
    this.gore.spawnBloodSpray(point, dir, 2.5);
    this.gore.spawnBloodPool(point, 0.35);
    if (part === 'head') {
      // head = EXPLODE (2026-12-04: "head just fall off in a big block.. it
      // should explode if you shoot them in the head") — shatter into chunks
      // instead of launching the block.
      this.gore.shatter(node, point, dir, this.body.key, impulseScale);
    } else {
      this.gore.launchDebris(node, point, dir, impulseScale, {
        owner: this.body.key,
        onLand: (p) => this.gore.spawnBloodPool(p, 0.3)
      });
    }
    this.trackPartLoss(part);
    // Sever cascade (2026-12-04: "shouldnt be able to blow the body out
    // and still have arms connected" + "i shot the thigh out.. the calf
    // and foot were still moving towards me"): everything physically
    // attached to the severed unit comes off with it. Coarse parts take
    // their spine siblings (torso -> head/arms/tail); FINE parts take
    // the parts further down their limb (thigh -> calf -> foot,
    // shoulder -> forearm -> hand) — the flat-sibling structure means
    // none of this happens on its own.
    const cascade: PartName[] =
      (SEGMENT_NAMES as string[]).includes(part as string)
        ? COARSE_CASCADE[part as SegmentName]
        : FINE_CHAIN[part as LimbPart] ?? [];
    for (const child of cascade) {
      if (this.body.isSevered(child)) continue;
      const cn = this.body.sever(child);
      if (!cn) continue;
      if (child === 'head') {
        this.gore.shatter(cn, point, dir, this.body.key, impulseScale * 0.8);
      } else {
        this.gore.spawnBloodSpray(point, dir, 1.5);
        this.gore.spawnBloodPool(point, 0.25);
        // fine cascades (calf/foot, hand) are small pieces — lighter
        // impulse so they scatter with the parent instead of rocketing
        const isFine = !(SEGMENT_NAMES as string[]).includes(child as string);
        this.gore.launchDebris(cn, point, dir, impulseScale * (isFine ? 0.55 : 0.8), {
          owner: this.body.key,
          onLand: (p) => this.gore.spawnBloodPool(p, 0.3)
        });
      }
      this.trackPartLoss(child);
    }
  }

  /** Per-part death rule: count a LOST COARSE segment toward the kill.
   *  The head kills on its own; otherwise partsToKill lost parts do.
   *  Pre-death only — a collapsed corpse stays governed by the existing
   *  purge logic (torso-torn / all-gone / decay), never re-killed. */
  private trackPartLoss(part: PartName): void {
    if (!this.partDeathRule || this.partDeathFired || this.destroyed || this.postMortem) return;
    if (!(SEGMENT_NAMES as string[]).includes(part as string)) return; // fine parts don't count
    const p = part as SegmentName;
    if (this.lostParts.has(p)) return;
    this.lostParts.add(p);
    const rule = GameConfig.gore.partDeath;
    const headKills = rule.headKills && p === 'head';
    if (headKills || this.lostParts.size >= rule.partsToKill) {
      this.partDeathFired = true;
      this.onPartDeathRule?.();
    }
  }

  /**
   * Lethal: `point` = last hit (world), `base` = feet/origin position,
   * `dir` = impact direction.
   *  - collapseOnDeath (dummies): topple to the ground, stay a target.
   *  - otherwise: ragdoll every remaining unit.
   */
  onDeath(point: Vector3 | null, base: Vector3, dir: Vector3): void {
    if ((this.destroyed && !this.postMortem) || !this.gore.isEnabled) return;
    const g = GameConfig.gore;

    if (this.collapseOnDeath) {
      this.collapse(base, dir);
      return;
    }

    this.destroyed = true;
    const origin = point ?? base.clone();
    if (g.ragdollOnDeath) {
      // coarse first (their fine sub-parts ride along with the limb),
      // then any fine parts whose limb node still survived
      for (const name of SEGMENT_NAMES) {
        if (this.body.isSevered(name)) continue;
        const node = this.body.sever(name);
        if (!node) continue;
        const d = name === 'torso' ? dir.clone() : randRadial(dir);
        const amt = name === 'torso' ? 1.0 : 0.7 + Math.random() * 0.7;
        this.gore.spawnBloodSpray(origin, d, 2);
        if (name === 'head') {
          // death = the head EXPLODES too (not a block off the corpse)
          this.gore.shatter(node, origin, d, this.body.key, (g.deathImpulse / g.severImpulse) * amt);
        } else {
          this.gore.launchDebris(node, origin, d, (g.deathImpulse / g.severImpulse) * amt, {
            owner: this.body.key,
            onLand: (p) => this.gore.spawnBloodPool(p, 0.35)
          });
        }
      }
      for (const limb of LIMB_PARTS) {
        if (this.body.isSevered(limb)) continue;
        const node = this.body.sever(limb);
        if (!node) continue;
        const d = randRadial(dir);
        const amt = 0.6 + Math.random() * 0.4;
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

  /**
   * Collapse death (dummies): the body topples forward onto the ground —
   * feet stay at the pivot, head lands in front — and STAYS a target.
   * Post-mortem hits keep severing units while it lies there.
   */
  private collapse(base: Vector3, dir: Vector3): void {
    const root = this.body.root;
    if (root) {
      // topple toward the side the player was standing (impact dir)
      root.rotation.y = Math.atan2(dir.x, dir.z);
      root.rotation.x = -Math.PI / 2;
      root.position.y = Math.max(0, root.position.y);
    }
    this.postMortem = true;
    this.destroyed = true;
    // snapshot the pre-death tear state (see torsoGoneAtDeath)
    this.torsoGoneAtDeath = this.body.isSevered('torso');
    const origin = root?.getAbsolutePosition() ?? base.clone();
    this.gore.spawnBloodPool(origin.clone().add(new Vector3(0, 0.02, 0)), 0.6);
    this.gore.spawnBloodSpray(origin, new Vector3(0, 1, 0), 1.5);
  }

  /**
   * Post-mortem corpse check: the corpse is done when the torso is ripped
   * off WHILE IT LIES THERE, or every unit is gone (a torso torn off by
   * the killing blow doesn't count — the corpse stays a target).
   */
  private checkCorpseDone(): void {
    if (this.corpseDone) return;
    let allGone = true;
    for (const part of PART_NAMES) {
      if (!this.body.isSevered(part)) { allGone = false; break; }
    }
    const torsoTornAfterDeath = this.body.isSevered('torso') && !this.torsoGoneAtDeath;
    if (torsoTornAfterDeath || allGone) {
      this.corpseDone = true;
      this.onFullyDestroyed?.();
    }
  }

  /** Player downed (not dead): a dramatic burst; the body stays intact. */
  onDown(point: Vector3, dir: Vector3): void {
    if (!this.gore.isEnabled) return;
    this.gore.spawnBloodSpray(point, dir, 2);
    this.gore.spawnBloodPool(point, 0.5);
  }

  /** Respawn/revive: whole body, full unit HP, not destroyed. */
  reattach(): void {
    this.body.resetSegments();
    this.initSegmentHp(this.maxHp);
    this.destroyed = false;
    this.postMortem = false;
    this.corpseDone = false;
    this.torsoGoneAtDeath = false;
    this.lostParts.clear();
    this.partDeathFired = false;
  }

  /** Dev console: force a unit off. */
  chop(part: PartName, point: Vector3, dir?: Vector3): void {
    if ((this.destroyed && !this.postMortem) || this.body.isSevered(part)) return;
    this.severUnit(part, point, dir ?? new Vector3(0, 1, 0), 1.4);
    if (this.postMortem) this.checkCorpseDone();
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
