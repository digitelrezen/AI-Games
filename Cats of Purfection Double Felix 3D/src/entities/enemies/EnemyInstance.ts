import { TransformNode, Vector3 } from '@babylonjs/core';
import type { Scene, Mesh } from '@babylonjs/core';
import type { Combatant } from '../Combatant';
import { EnemyBase } from './EnemyBase';
import { CatAvatar } from '../player/CatAvatar';
import { SegmentedBody } from '../../effects/gore/SegmentedBody';
import { DestructibleBody } from '../../effects/gore/DestructibleBody';
import type { GoreSystem } from '../../effects/gore/GoreSystem';
import type { EventBus } from '../../events/EventBus';
import { TIERS, type EnemyDefinition } from '../../data/EnemyTypes';
import { GameConfig } from '../../game/GameConfig';
import { EnemyBrain, type BrainContext } from './EnemyBrain';
import type { IPathfinder } from '../../pathfinding/PathGrid';

let instanceCounter = 0;

/**
 * One built enemy (task 10): a tier-scaled procedural cyborg-cat body with
 * per-segment gore, driven by an EnemyBrain (idle/wander -> chase -> attack)
 * over the game's pathfinder.
 *
 * Body construction reuses the player's pipeline exactly — CatAvatar,
 * SegmentedBody (its segment nodes double as joint pivots), DestructibleBody
 * — so a boss with 1600 hp severs limbs and ragdolls with the same gore the
 * player and bots get. EnemyBase provides the damage pipeline (per-segment
 * gore, kill credit, EntityDied bus event); this class adds the brain, the
 * gait and the die() ragdoll.
 *
 * ANIMATION NOTE (honest scope): the avatars here are procedural box
 * bodies with NO skeleton, so v9's animation retargeting does not apply
 * yet. Instead the limbs swing on the segment nodes (hip/knee/shoulder/
 * elbow pivots) with a sine gait. When a skinned glTF model lands in a
 * skin pack, this class swaps the procedural body for the imported
 * skeleton and drives it with animation retargeting — same joint
 * hierarchy, same brain, data swap only.
 */
export class EnemyInstance extends EnemyBase {
  readonly name: string;
  readonly def: EnemyDefinition;
  readonly avatar: CatAvatar;
  readonly body: SegmentedBody;
  readonly gore: GoreSystem;
  readonly destructible: DestructibleBody;
  readonly brain: EnemyBrain;

  private hipPivots: TransformNode[] = [];
  private kneePivots: TransformNode[] = [];
  private shoulderPivots: TransformNode[] = [];
  private elbowPivots: TransformNode[] = [];
  private gaitTime = Math.random() * 10;
  private moving = 0;
  private lunging = false;
  private facing = new Vector3(0, 0, 1);
  private moveVel = new Vector3();
  private baseY: number;

  /** Collapsed corpse (post-mortem target) lifecycle — mirrors the
   *  dummies (2026-12-03, user: "when they die they should fall.. and when
   *  on the ground i should still be able to blow them apart"). */
  override get corpseRemains(): boolean {
    return this.isDead && !this.corpseGone && this.destructible.postMortem;
  }
  private corpseGone = false;
  private corpseTimer = 0;
  /** Fired by the Game when the corpse is purged (list/registry cleanup). */
  onPurged: (() => void) | null = null;
  /** double-dispose guard: death cleanup (EntityDied) and the builder's
   *  dispose() can both reach this instance. */
  private disposedOnce = false;

  private readonly ctx: BrainContext;

  constructor(
    scene: Scene,
    def: EnemyDefinition,
    spawn: Vector3,
    opts: {
      gore: GoreSystem;
      pathfinder: IPathfinder;
      getTargets: () => Combatant[];
      getPrimary?: () => Combatant | null;
      eventBus: EventBus;
    }
  ) {
    const name = `enemy_${def.id}_${instanceCounter++}`;
    super(scene, name, def.stats.maxHp);
    this.name = name;
    this.def = def;
    this.gore = opts.gore;
    this.attachBus(opts.eventBus);

    // feet on the ground (spawn.y is the ground height)
    const feet = spawn.clone();
    this.root.position.copyFrom(feet);
    this.baseY = feet.y;

    // procedural cyborg-cat body, tier-scaled + tinted
    this.avatar = new CatAvatar(scene, name, feet, def.scale);
    const tint = def.color ?? TIERS[def.tier].color;
    this.avatar.setTint(tint.body, tint.dark, tint.emissive);

    // Register every part mesh on the entity's hit surface (same pattern
    // as TestDummy). WITHOUT this getMeshes() falls back to root children
    // (the seg nodes), and — since EnemyInstance was never passed a
    // registry — the EntityRegistry map never contained this enemy at all:
    // DamagePipeline.resolve() walked up mesh→spine→seg→root, found no
    // registered node, returned null, and EVERY shot silently no-opped
    // (found 2026-12-03: the user's "following cats don't take damage" —
    // unkillable wave enemies piling on the player every wave).
    for (const m of this.avatar.partMeshList()) this.registerMesh(m);

    // per-segment gore (segment nodes double as joint pivots below).
    // SPINE routing (same as the player + dummies): the upper-body part
    // meshes live under the avatar's SPINE (CatAvatar.rig) — without the
    // spine they were never snapshotted into their segment nodes, so hits
    // on head/arms/torso resolved to NO segment and only the legs (root
    // children) ever severed (2026-12-03, user: "just the bottom blows
    // off.. heads should come off"). The spine-parented seg nodes are also
    // what the gait's shoulder/elbow pivots hang from (buildJoints) —
    // without this the arms stand completely stiff.
    this.body = new SegmentedBody(scene, this.avatar.root.name);
    this.body.attachTo(this.avatar.root, this.avatar.spine);
    this.segmentBody = this.body;
    this.destructible = new DestructibleBody(this.body, this.gore, def.stats.maxHp);
    // death = collapse to the ground and STAY a target (post-mortem hits
    // keep severing units while it lies there) until torn apart or the
    // decay timer fires — the dummy lifecycle
    this.destructible.collapseOnDeath = true;
    this.destructible.onFullyDestroyed = () => this.purgeCorpse();
    // per-part death rule (user 2026-12-04: "two of any parts = death and
    // head shot = death") — every tier, incl. bosses; the numbers are
    // GameConfig.gore.partDeath for tuning
    this.wirePartDeath();
    this.buildJoints();

    this.brain = new EnemyBrain(def, opts.pathfinder, this.position.clone(), opts.getPrimary ?? null);

    this.ctx = {
      selfPos: this.position,
      targets: opts.getTargets,
      self: this,
      move: (v: Vector3) => this.moveVel.copyFrom(v),
      setMoving: (v: number) => { this.moving = v; },
      setLunge: (on: boolean) => { this.lunging = on; },
      setFacing: (dir: Vector3) => this.facing.copyFrom(dir)
    };
  }

  /**
   * Place the SegmentedBody segment nodes at real joint positions and
   * reparent the shin/foot and foreArm/hand/finger chains under knee and
   * elbow pivots. SegmentedBody created these nodes at the root origin
   * (zero offset = the player's look is preserved); moving them to the
   * joints and subtracting the joint from every child keeps the body
   * visually identical at rest, and lets rotations swing the limbs around
   * the correct pivot (gait + lunge below).
   */
  private buildJoints(): void {
    const p = this.avatar.root.name;
    // the upper seg nodes live under the SPINE (attachTo with spine); the
    // leg pair stays under the root — search BOTH, or the arms/head never
    // get their pivots and the arms stand stiff (2026-12-03, user)
    const segOf = (n: string): TransformNode | null => {
      for (const r of [this.avatar.root, this.avatar.spine]) {
        for (const c of r.getChildren()) {
          if (c.name === `${p}_${n}`) return c as TransformNode;
        }
      }
      return null;
    };

    for (const side of [-1, 1]) {
      const s = side > 0 ? 'R' : 'L';

      // ------------------------------------------------------- leg chain
      const leg = segOf(`seg_leg${s}`);
      if (leg) {
        const hip = new Vector3(0.17 * side, 1.03, 0.02);
        leg.position.copyFrom(hip);
        for (const child of [...leg.getChildren()] as TransformNode[]) {
          child.position = child.position.subtract(hip);
        }
        const kneePos = new Vector3(0.11 * side, 0.62, 0.005);
        const kneeLocal = kneePos.subtract(hip);
        const kneePivot = new TransformNode(`${p}_kneePivot${s}`, this.scene);
        kneePivot.position.copyFrom(kneeLocal);
        kneePivot.parent = leg;
        for (const child of [...leg.getChildren()] as TransformNode[]) {
          const cn = child.name;
          if (cn === `${p}_shin${s}` || cn === `${p}_foot${s}`) {
            child.parent = kneePivot;
            child.position = child.position.subtract(kneeLocal);
          }
        }
        this.hipPivots.push(leg);
        this.kneePivots.push(kneePivot);
      }

      // ------------------------------------------------------- arm chain
      const arm = segOf(`seg_arm${s}`);
      if (arm) {
        const shoulder = new Vector3(0.31 * side, 1.47, 0);
        arm.position.copyFrom(shoulder);
        for (const child of [...arm.getChildren()] as TransformNode[]) {
          child.position = child.position.subtract(shoulder);
        }
        const elbowPos = new Vector3(0.36 * side, 1.19, 0.005);
        const elbowLocal = elbowPos.subtract(shoulder);
        const elbowPivot = new TransformNode(`${p}_elbowPivot${s}`, this.scene);
        elbowPivot.position.copyFrom(elbowLocal);
        elbowPivot.parent = arm;
        for (const child of [...arm.getChildren()] as TransformNode[]) {
          const cn = child.name;
          if (
            cn === `${p}_foreArm${s}` || cn === `${p}_hand${s}`
            || cn.startsWith(`${p}_finger${s}`) || cn === `${p}_thumb${s}`
          ) {
            child.parent = elbowPivot;
            child.position = child.position.subtract(elbowLocal);
          }
        }
        this.shoulderPivots.push(arm);
        this.elbowPivots.push(elbowPivot);
      }
    }
  }

  update(dt: number): void {
    this.avatar.update(dt); // tail wag + breathing (a corpse keeps it too)
    if (this.isDead) {
      // collapsed corpse: static, but it decays (the dummy lifecycle)
      if (this.corpseRemains) {
        this.corpseTimer += dt;
        if (this.corpseTimer >= GameConfig.enemy.corpseDecay) this.purgeCorpse();
      } else {
        this.corpseTimer = 0;
      }
      return;
    }

    this.brain.update(this.ctx, dt);
    this.root.position.x += this.moveVel.x * dt;
    this.root.position.z += this.moveVel.z * dt;
    this.root.position.y = this.baseY;

    // visual: mirror the position, bob with the gait, pitch on the lunge
    this.avatar.root.position.copyFrom(this.root.position);
    this.avatar.root.position.y += this.moving > 0.05
      ? Math.abs(Math.sin(this.gaitTime * 2)) * 0.035 * this.moving
      : 0;
    const targetPitch = this.lunging ? 0.28 : 0;
    this.avatar.root.rotation.x += (targetPitch - this.avatar.root.rotation.x) * Math.min(1, dt * 8);
    this.avatar.root.rotation.y = Math.atan2(this.facing.x, this.facing.z);

    this.animateGait(dt);
  }

  /** Sine gait: hips and shoulders swing out of phase (cross rhythm),
   *  knees/elbows flex as the limb swings forward. Amplitude tracks the
   *  brain's moving factor (0 standing, 1 at full speed). */
  private animateGait(dt: number): void {
    const m = this.moving;
    if (m < 0.05) {
      for (const pivots of [this.hipPivots, this.kneePivots, this.shoulderPivots, this.elbowPivots]) {
        for (const pv of pivots) if (pv) pv.rotation.x *= 0.85;
      }
      return;
    }
    this.gaitTime += dt * (2.5 + 6.5 * m);
    const hipAmp = 0.5 * m;
    const kneeAmp = 0.7 * m;
    const armAmp = 0.35 * m;
    for (let i = 0; i < 2; i++) {
      // guard: a body that lost a limb segment (or a non-bipedal body)
      // has fewer pivots — never touch an undefined pivot
      if (!this.hipPivots[i] || !this.kneePivots[i] ||
          !this.shoulderPivots[i] || !this.elbowPivots[i]) continue;
      const phase = i === 0 ? 0 : Math.PI;
      const swing = Math.sin(this.gaitTime + phase);
      this.hipPivots[i].rotation.x = -hipAmp * swing;
      this.kneePivots[i].rotation.x = kneeAmp * Math.max(0, Math.sin(this.gaitTime + phase + 0.7));
      this.shoulderPivots[i].rotation.x = armAmp * swing;
      this.elbowPivots[i].rotation.x = 0.25 * m + 0.3 * m * Math.max(0, Math.sin(this.gaitTime + phase + 1.1));
    }
  }

  /** Damage: EnemyBase does hp + per-segment gore (segmentBody +
   *  destructible are set here) + kill credit + the bus events, and calls
   *  die() at zero. */
  override takeDamage(amount: number, point?: Vector3, attacker?: Combatant, mesh?: Mesh | null): void {
    super.takeDamage(amount, point, attacker, mesh);
  }

  /** Killed: collapse to the ground (collapseOnDeath) — the corpse STAYS
   *  visible and shootable (post-mortem hits keep severing units) until
   *  torn apart or it decays; the bus event credits the kill. */
  protected override die(): void {
    const base = this.position.clone();
    const dir = new Vector3(0, 1, 0);
    if (this.lastHitPoint) {
      const delta = this.lastHitPoint.subtract(base);
      if (delta.lengthSquared() > 0.0001) dir.copyFrom(delta.normalize());
    }
    this.destructible.onDeath(this.lastHitPoint, base, dir);
    this.notifyDeath();
    // NOTE: no root.setEnabled(false) — the corpse stays a target
  }

  /** Purge the corpse (fully torn apart, decay timer, eclear): a last
   *  burst, then everything is disposed. */
  purgeCorpse(): void {
    if (this.corpseGone) return;
    this.corpseGone = true;
    const p = this.root.position.clone();
    this.gore.spawnBloodPool(p, 0.8);
    this.gore.spawnGuts(p);
    this.destructible.dispose();
    this.body.dispose();
    this.avatar.dispose();
    this.root.dispose(true);
    this.onPurged?.();
  }

  override dispose(): void {
    if (this.disposedOnce) return;
    this.disposedOnce = true;
    // purgeCorpse disposes the body/avatar/root itself (mirrors the
    // dummies — no super.dispose() on top of that)
    this.purgeCorpse();
  }
}
