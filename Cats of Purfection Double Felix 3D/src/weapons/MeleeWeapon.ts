import {
  AbstractMesh,
  Color3,
  Mesh,
  MeshBuilder,
  Node,
  Quaternion,
  Ray,
  Scene,
  StandardMaterial,
  TransformNode,
  Vector3,
  type Camera
} from '@babylonjs/core';
import { EventBus, GameEvents } from '../events/EventBus';
import type { Actor } from '../entities/actors/Actor';

/** Melee tuning (GameConfig.player.melee). */
export interface MeleeStats {
  damage: number;
  range: number;
  arcDeg: number;
  rays: number;
  pitchDeg: number;
  windup: number;
  cooldown: number;
  recoil: number;
}

/**
 * Melee attack — a real PUNCH, not a swing.
 *
 * 2026-12-05 rework (user: "the melee swing needs to be like a real punch
 * not flip out"): the old anim rotated the arm 60° up and over (baseball
 * swing). A punch is a LINEAR forward thrust: the fist starts at the
 * chin/chest, pulls back slightly (cock), then SNAPS forward in a straight
 * line to target distance. The arm stays mostly straight — the elbow
 * straightens, it doesn't rotate over the head.
 *
 * VIEWMODEL: the left fist + forearm. At rest it sits low-right (hip
 * level, slightly visible at the bottom edge). During a punch it extends
 * forward toward the centre of the view. The weapon (gun) is lowered out
 * of view by Game while the punch is active.
 */
export class MeleeWeapon {
  readonly root: TransformNode;
  private scene: Scene;
  private eventBus: EventBus;
  private stats: MeleeStats;

  /** Arm (shoulder) pivot. */
  private arm: TransformNode;
  /** Wrist pivot at the end of the forearm. */
  private fist: TransformNode;

  private cooldown = 0;
  private phase: 'idle' | 'windup' | 'strike' | 'recover' = 'idle';
  private phaseT = 0;
  private struck = false;
  /** Strike (extension) duration — very fast, a punch SNAP. */
  private strikeTime = 0.05;
  /** Recover duration. */
  private recoverTime = 0.10;
  private owner: Actor | null = null;
  private origin = new Vector3();
  private dir = new Vector3();

  private impactMat: StandardMaterial;
  private impacts: { mesh: Mesh; life: number }[] = [];
  onStrike: ((hits: number) => void) | null = null;
  excludeMesh: ((mesh: AbstractMesh) => boolean) | null = null;

  /**
   * Pose keyframes (camera-local position + arm/fist X rotation in rad).
   *
   * THE RULE: at REST the fist is BELOW the bottom of the screen (invisible).
   * A punch = the arm RISES from below into view, then JABS forward. The
   * positional delta is large (Y: -0.65 → -0.18, Z: 0.55 → 0.15) so the
   * motion reads clearly. The arm rotation is secondary — the elbow
   * straightens (0.6 → 0.0) but doesn't swing over the head.
   */
  // Rest: well below the bottom edge, LEFT side — completely invisible
  private static readonly REST = { px: -0.22, py: -0.65, pz: 0.55, arm: 0.60, fist: 0.10 };
  // Cock: rising up from the left, fist pulling back toward the body
  private static readonly COCK = { px: -0.18, py: -0.48, pz: 0.42, arm: 0.30, fist: -0.20 };
  // Extend: the JAB — comes out from the left, ends slightly left of centre
  private static readonly EXTEND = { px: -0.05, py: -0.18, pz: 0.15, arm: 0.00, fist: 0.00 };

  constructor(scene: Scene, eventBus: EventBus, stats: MeleeStats) {
    this.scene = scene;
    this.eventBus = eventBus;
    this.stats = stats;
    this.root = new TransformNode('melee_vm', scene);

    this.arm = new TransformNode('melee_arm', scene);
    this.arm.parent = this.root;
    this.fist = new TransformNode('melee_fist', scene);
    this.fist.parent = this.arm;

    this.impactMat = new StandardMaterial('melee_imp_mat', scene);
    this.impactMat.emissiveColor = new Color3(0.95, 0.55, 0.2);
    this.impactMat.disableLighting = true;

    this.buildFist();
    this.applyPose(MeleeWeapon.REST);
  }

  /** Parent the viewmodel to the camera. */
  attachToCamera(camera: Camera): void {
    this.root.parent = camera;
    this.applyPose(MeleeWeapon.REST);
  }

  /** True while a punch animation is in progress (Game uses this to
   *  lower/raise the weapon viewmodel). */
  isActive(): boolean {
    return this.phase !== 'idle';
  }

  private mat(hex: string): StandardMaterial {
    const m = new StandardMaterial(`melee_m_${hex.slice(1)}`, this.scene);
    m.diffuseColor = Color3.FromHexString(hex);
    m.specularColor = new Color3(0.2, 0.2, 0.22);
    return m;
  }

  /**
   * Procedural fist: a more human-looking hand than the old box rig.
   * The forearm is a tapered cylinder, the fist is a rounded box with
   * finger segments. All pickable=false.
   */
  private buildFist(): void {
    const s = this.scene;

    // Forearm: tapered cylinder (thinner at wrist, thicker at elbow)
    const forearm = MeshBuilder.CreateCylinder('melee_forearm', {
      height: 0.30, diameterTop: 0.055, diameterBottom: 0.07, tessellation: 8
    }, s);
    forearm.position.set(0, 0, 0.14);
    forearm.rotationQuaternion = Quaternion.RotationAxis(new Vector3(1, 0, 0), -Math.PI / 2 + 0.3);
    forearm.material = this.mat('#8a6d5c'); // skin tone
    forearm.parent = this.arm;
    forearm.isPickable = false;

    // Wrist
    const wrist = MeshBuilder.CreateBox('melee_wrist', { width: 0.055, height: 0.04, depth: 0.04 }, s);
    wrist.position.set(0, 0.01, 0.28);
    wrist.material = this.mat('#8a6d5c');
    wrist.parent = this.arm;
    wrist.isPickable = false;

    // Fist: main knuckle block
    const knuckle = MeshBuilder.CreateBox('melee_knuckle', { width: 0.08, height: 0.07, depth: 0.09 }, s);
    knuckle.position.set(0, 0, 0.03);
    knuckle.material = this.mat('#9a7b6a');
    knuckle.parent = this.fist;
    knuckle.isPickable = false;

    // Fingers: 4 small rounded segments
    for (let i = 0; i < 4; i++) {
      const finger = MeshBuilder.CreateBox(`melee_finger${i}`, { width: 0.018, height: 0.025, depth: 0.06 }, s);
      finger.position.set(-0.03 + i * 0.02, -0.015, 0.06);
      finger.rotationQuaternion = Quaternion.RotationAxis(new Vector3(1, 0, 0), -0.4);
      finger.material = this.mat('#8a6d5c');
      finger.parent = this.fist;
      finger.isPickable = false;
    }

    // Thumb
    const thumb = MeshBuilder.CreateBox('melee_thumb', { width: 0.02, height: 0.03, depth: 0.04 }, s);
    thumb.position.set(-0.045, 0.01, 0.02);
    thumb.rotationQuaternion = Quaternion.RotationAxis(new Vector3(0, 0, 1), 0.5);
    thumb.material = this.mat('#8a6d5c');
    thumb.parent = this.fist;
    thumb.isPickable = false;

    // Wrist pivot sits at the forearm tip
    this.fist.position.set(0, 0.02, 0.30);

    // Subtle glow ring (the cybernetic accent)
    const ring = MeshBuilder.CreateTorus('melee_ring', { diameter: 0.06, thickness: 0.008, tessellation: 16 }, s);
    ring.position.set(0, 0.0, 0.0);
    ring.rotationQuaternion = Quaternion.RotationAxis(new Vector3(1, 0, 0), Math.PI / 2);
    const rm = new StandardMaterial('melee_ring_mat', s);
    rm.emissiveColor = new Color3(0.2, 0.8, 0.9);
    rm.disableLighting = true;
    ring.material = rm;
    ring.parent = this.fist;
    ring.isPickable = false;
  }

  /** Object-assign a pose. */
  private applyPose(p: { px: number; py: number; pz: number; arm: number; fist: number }): void {
    this.root.position = new Vector3(p.px, p.py, p.pz);
    this.arm.rotationQuaternion = Quaternion.RotationAxis(new Vector3(1, 0, 0), p.arm);
    this.fist.rotationQuaternion = Quaternion.RotationAxis(new Vector3(1, 0, 0), p.fist);
  }

  private static lerpPose(
    a: { px: number; py: number; pz: number; arm: number; fist: number },
    b: { px: number; py: number; pz: number; arm: number; fist: number },
    t: number
  ): { px: number; py: number; pz: number; arm: number; fist: number } {
    return {
      px: a.px + (b.px - a.px) * t,
      py: a.py + (b.py - a.py) * t,
      pz: a.pz + (b.pz - a.pz) * t,
      arm: a.arm + (b.arm - a.arm) * t,
      fist: a.fist + (b.fist - a.fist) * t
    };
  }

  /**
   * Start a punch. Returns true when the punch begins; false while on
   * cooldown or mid-punch. The strike lands during the extension phase.
   */
  tryAttack(owner: Actor, origin: Vector3, forward: Vector3): boolean {
    if (this.cooldown > 0 || this.phase !== 'idle') return false;
    this.owner = owner;
    this.origin.copyFrom(origin);
    this.dir.copyFrom(forward);
    if (this.dir.length() < 1e-6) this.dir.set(0, 0, 1);
    this.dir.normalize();
    this.cooldown = this.stats.cooldown;
    this.phase = 'windup';
    this.phaseT = 0;
    this.struck = false;
    this.eventBus.emit(GameEvents.WeaponSwung, { weapon: 'Melee' });
    return true;
  }

  /** Per-frame animation. */
  update(dt: number): void {
    this.cooldown = Math.max(0, this.cooldown - dt);

    switch (this.phase) {
      case 'idle': {
        this.applyPose(MeleeWeapon.REST);
        break;
      }
      case 'windup': {
        // Quick pull-back (cock) — 80ms, ease-in
        this.phaseT = Math.min(1, this.phaseT + dt / this.stats.windup);
        const e = this.phaseT * this.phaseT; // ease-in (accelerate into the snap)
        this.applyPose(MeleeWeapon.lerpPose(MeleeWeapon.REST, MeleeWeapon.COCK, e));
        if (this.phaseT >= 1) {
          this.phase = 'strike';
          this.phaseT = 0;
        }
        break;
      }
      case 'strike': {
        // The SNAP — 60ms, aggressive ease-out (fast start, hard stop)
        this.phaseT = Math.min(1, this.phaseT + dt / this.strikeTime);
        // Quadratic ease-out: covers 75% of the distance in the first 50% of time
        const e = 1 - (1 - this.phaseT) * (1 - this.phaseT);
        this.applyPose(MeleeWeapon.lerpPose(MeleeWeapon.COCK, MeleeWeapon.EXTEND, e));
        // Hit registers 30% into the extension (peak velocity point)
        if (!this.struck && this.phaseT >= 0.3) {
          this.struck = true;
          this.strike();
        }
        if (this.phaseT >= 1) {
          this.phase = 'recover';
          this.phaseT = 0;
        }
        break;
      }
      case 'recover': {
        // Ease back to rest — 140ms, smoothstep
        this.phaseT = Math.min(1, this.phaseT + dt / this.recoverTime);
        const e = this.phaseT * this.phaseT * (3 - 2 * this.phaseT);
        this.applyPose(MeleeWeapon.lerpPose(MeleeWeapon.EXTEND, MeleeWeapon.REST, e));
        if (this.phaseT >= 1) this.phase = 'idle';
        break;
      }
    }

    for (let i = this.impacts.length - 1; i >= 0; i--) {
      const fx = this.impacts[i];
      fx.life -= dt;
      if (fx.life <= 0) {
        fx.mesh.dispose();
        this.impacts.splice(i, 1);
        continue;
      }
      fx.mesh.scaling.setAll(Math.max(0.05, fx.life / 0.15));
    }
  }

  /**
   * The strike frame: ray cone across the arc, pitched down to hit the
   * enemy's body.
   */
  private strike(): void {
    const { range, arcDeg, rays, damage, pitchDeg } = this.stats;
    const f = this.dir.clone();
    if (f.length() < 1e-6) f.set(0, 0, 1);
    f.normalize();
    const ref = Math.abs(f.y) > 0.99 ? new Vector3(1, 0, 0) : Vector3.Up();
    const right = Vector3.Cross(ref, f);
    if (right.length() < 1e-6) right.set(1, 0, 0);
    right.normalize();
    const upv = Vector3.Cross(f, right).normalize();
    const half = (arcDeg * Math.PI) / 360;
    const pitch = (pitchDeg * Math.PI) / 180;

    const hitEntities = new Set<Node>();
    let hits = 0;
    for (let i = 0; i < rays; i++) {
      const t = rays === 1 ? 0 : (i / (rays - 1)) * 2 - 1;
      const d = f.clone();
      d.applyRotationQuaternionInPlace(Quaternion.RotationAxis(right, pitch));
      d.applyRotationQuaternionInPlace(Quaternion.RotationAxis(upv, half * t));
      d.normalize();
      const pred = this.excludeMesh
        ? (m: AbstractMesh) => !this.excludeMesh!(m)
        : undefined;
      const hit = this.scene.pickWithRay(new Ray(this.origin, d, range), pred);
      if (!hit || !hit.pickedPoint) continue;
      const picked = hit.pickedMesh as Mesh | null;
      if (!picked) continue;
      let top: Node = picked;
      while (top.parent) top = top.parent;
      if (hitEntities.has(top)) continue;
      hitEntities.add(top);
      hits++;
      this.spawnImpact(hit.pickedPoint);
      this.eventBus.emit(GameEvents.WeaponHit, {
        point: hit.pickedPoint,
        mesh: picked,
        damage,
        attacker: this.owner
      });
    }
    if (hits > 0) this.eventBus.emit(GameEvents.WeaponFired, { weapon: 'Melee' });
    this.onStrike?.(hits);
  }

  private spawnImpact(point: Vector3): void {
    const spark = MeshBuilder.CreateSphere('melee_imp', { diameter: 0.18 }, this.scene);
    spark.position = point;
    spark.material = this.impactMat;
    spark.isPickable = false;
    this.impacts.push({ mesh: spark, life: 0.15 });
  }

  dispose(): void {
    for (const fx of this.impacts) fx.mesh.dispose();
    this.impacts = [];
    this.impactMat.dispose();
    this.root.dispose(true);
  }
}
