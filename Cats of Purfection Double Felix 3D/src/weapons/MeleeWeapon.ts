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
  /** Damage per struck enemy (one hit each, however many rays graze it). */
  damage: number;
  /** Swing reach in metres (from the eye point). */
  range: number;
  /** Full fan arc in degrees (±arc/2 around the view direction). */
  arcDeg: number;
  /** How many short rays the fan casts across the arc. */
  rays: number;
  /**
   * Downward bias of the whole cone, in degrees below the view direction.
   * The punch aims at the enemy's BODY, not the crosshair line — a flat
   * eye-height fan passes over shorter humanoids (verified: a 1.5 m head
   * under a 1.7 m eye at 1.5 m is ~8° below; the fan must dip to land it).
   */
  pitchDeg: number;
  /** Telegraph: seconds from press to the strike frame. */
  windup: number;
  /** Seconds between swings (starts at press). */
  cooldown: number;
  /** Camera recoil per hit struck (feel; scaled by Game). */
  recoil: number;
}

/**
 * Melee attack (2026-12-03 — the first slice of the weapons module,
 * task 15; 2026-12-04 rework per playtest: "the mele hand is always
 * sticking out.. and when you use it it is limp wristed — the hand and
 * arm are supposed to come out and swing").
 *
 * Deliberately NOT a weapon slot: it doesn't take a loadout role and never
 * fires on LMB — it fires from the keybind edge (Game reads
 * `keybinds.pressed('melee')`).
 *
 * VIEWMODEL: the fist+forearm rig hangs BELOW the bottom screen edge at
 * rest (invisible — it no longer "sticks out" next to the gun). A swing is
 * a three-phase anim: the ARM RISES out of the bottom of the view to a
 * cocked ready, the fist SNAPS through (wrist rotation + the whole arm
 * pivots forward = the swing), then everything settles back below the
 * screen. All transforms are object-assigned (the v9 TRS rule).
 *
 * The strike = a short windup (punch telegraph), then a ray CONE: rays
 * spread across the arc in yaw, pitched `pitchDeg` below the view
 * direction so the punch lands on the enemy's body. Every UNIQUE mesh the
 * fan touches takes one hit through the normal `WeaponHit` event the guns
 * emit, so the DamagePipeline path is identical: segment HP, sever, gore,
 * kill credit, stats. The pipeline ignores non-EnemyBase entities, so the
 * fan clipping the player's own avatar is a silent no-op — no
 * self-damage protection needed.
 */
export class MeleeWeapon {
  readonly root: TransformNode;
  private scene: Scene;
  private eventBus: EventBus;
  private stats: MeleeStats;

  /** Arm (shoulder) pivot — the whole forearm+fist swings about it. */
  private arm: TransformNode;
  /** Wrist pivot at the end of the forearm — the fist snaps about it. */
  private fist: TransformNode;

  private cooldown = 0;
  /** Animation phase (2026-12-04 rework). */
  private phase: 'idle' | 'windup' | 'strike' | 'recover' = 'idle';
  /** 0..1 progress within the current phase. */
  private phaseT = 0;
  /** The strike ray has fired this swing (once). */
  private struck = false;
  /** Duration of the strike (extension) phase, seconds. */
  private strikeTime = 0.09;
  /** Duration of the recover phase, seconds. */
  private recoverTime = 0.18;
  private owner: Actor | null = null;
  private origin = new Vector3();
  private dir = new Vector3();

  private impactMat: StandardMaterial;
  private impacts: { mesh: Mesh; life: number }[] = [];
  /** Called on the strike frame with the number of enemies struck (Game
   *  scales camera recoil by it). */
  onStrike: ((hits: number) => void) | null = null;
  /**
   * Optional occluder filter: meshes for which this returns true are
   * SKIPPED by the strike rays (the ray passes through them to whatever
   * is behind). Game wires it to "is this the owner's own body?" — without
   * it the player's visible arms sit inside the cone and stop every ray
   * before it reaches the enemy (self-hits are pipeline no-ops, but the
   * occlusion still kills the punch — the "9 does nothing" fix).
   */
  excludeMesh: ((mesh: AbstractMesh) => boolean) | null = null;

  /** Pose keyframes (camera-local). `arm`/`fist` are rotation.x in
   *  radians; the rest keeps the whole rig below the bottom screen edge. */
  private static readonly REST = { px: -0.30, py: -0.66, pz: 0.50, arm: -0.10, fist: 0.0 };
  private static readonly COCKED = { px: -0.24, py: -0.36, pz: 0.48, arm: 0.42, fist: -0.60 };
  private static readonly EXTEND = { px: -0.13, py: -0.27, pz: 0.33, arm: 1.02, fist: 0.15 };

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

  /** Parent the viewmodel to the camera (same idiom as the gun slots).
   *  The rest pose sits below the bottom screen edge so the fist is
   *  INVISIBLE at rest (2026-12-04: "the mele hand is always sticking
   *  out") — it only exists on screen while a swing is in progress. */
  attachToCamera(camera: Camera): void {
    this.root.parent = camera;
    this.applyPose(MeleeWeapon.REST);
  }

  private mat(hex: string): StandardMaterial {
    const m = new StandardMaterial(`melee_m_${hex.slice(1)}`, this.scene);
    m.diffuseColor = Color3.FromHexString(hex);
    m.specularColor = new Color3(0.2, 0.2, 0.22);
    return m;
  }

  /** Procedural arm rig: a forearm angled up-forward out of the bottom of
   *  the view, the fist (knuckles/fingers/thumb/core) at its tip on the
   *  wrist pivot. Every part isPickable=false so the strike fan can never
   *  hit the player's own viewmodel. */
  private buildFist(): void {
    const s = this.scene;
    const box = (name: string, w: number, h: number, d: number, hex: string,
                 parent: TransformNode, pos: [number, number, number], rotX = 0): Mesh => {
      const m = MeshBuilder.CreateBox(name, { width: w, height: h, depth: d }, s);
      m.position.set(...pos);
      if (rotX) m.rotationQuaternion = Quaternion.RotationAxis(new Vector3(1, 0, 0), rotX);
      m.material = this.mat(hex);
      m.parent = parent;
      m.isPickable = false;
      return m;
    };
    // forearm — long enough to read as an ARM coming out, angled so the
    // hand ends up ahead and above the shoulder pivot
    box('melee_forearm', 0.07, 0.09, 0.34, '#3a4048', this.arm, [0, 0.02, 0.16], -0.35);
    // elbow plate
    box('melee_elbow', 0.08, 0.08, 0.08, '#2c3138', this.arm, [0, -0.02, 0.0], 0);
    // fist on the wrist pivot
    box('melee_knuckle', 0.11, 0.07, 0.09, '#8a93a3', this.fist, [0, 0.0, 0.04], -0.2);
    box('melee_fingers', 0.1, 0.05, 0.06, '#6b7482', this.fist, [0, 0.01, 0.10], -0.45);
    box('melee_thumb', 0.04, 0.05, 0.07, '#6b7482', this.fist, [-0.08, -0.01, 0.03], -0.2);
    // wrist pivot sits at the forearm tip
    this.fist.position.set(0, 0.05, 0.30);
    // glow accent (the cyborg bit)
    const core = MeshBuilder.CreateSphere('melee_core', { diameter: 0.045 }, s);
    core.position.set(0, 0.045, 0.06);
    const cm = new StandardMaterial('melee_core_mat', s);
    cm.emissiveColor = new Color3(0.2, 0.9, 0.9);
    cm.disableLighting = true;
    core.material = cm;
    core.parent = this.fist;
    core.isPickable = false;
  }

  /** Object-assign a pose (v9 TRS rule: field writes never compose). */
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
   * Start a swing (call on the `melee` keybind edge). Returns true when the
   * swing begins; false while still on cooldown / mid-swing. The strike
   * lands during the extension phase (see onStrike for the hit count).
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
    // the WHOOSH at swing start (hits>0 lands WeaponFired later)
    this.eventBus.emit(GameEvents.WeaponSwung, { weapon: 'Melee' });
    return true;
  }

  /** Per-frame: idle rest / windup / strike / recover + cooldown. */
  update(dt: number): void {
    this.cooldown = Math.max(0, this.cooldown - dt);

    switch (this.phase) {
      case 'idle': {
        this.applyPose(MeleeWeapon.REST);
        break;
      }
      case 'windup': {
        this.phaseT = Math.min(1, this.phaseT + dt / this.stats.windup);
        const e = 1 - (1 - this.phaseT) * (1 - this.phaseT); // ease-out rise
        this.applyPose(MeleeWeapon.lerpPose(MeleeWeapon.REST, MeleeWeapon.COCKED, e));
        if (this.phaseT >= 1) {
          this.phase = 'strike';
          this.phaseT = 0;
        }
        break;
      }
      case 'strike': {
        this.phaseT = Math.min(1, this.phaseT + dt / this.strikeTime);
        const e = 1 - (1 - this.phaseT) * (1 - this.phaseT) * (1 - this.phaseT); // fast ease-out snap
        this.applyPose(MeleeWeapon.lerpPose(MeleeWeapon.COCKED, MeleeWeapon.EXTEND, e));
        // the punch lands 35% into the extension — that is the strike frame
        if (!this.struck && this.phaseT >= 0.35) {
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
        this.phaseT = Math.min(1, this.phaseT + dt / this.recoverTime);
        const e = this.phaseT * this.phaseT * (3 - 2 * this.phaseT); // smoothstep back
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

  /** The strike frame: cast a short ray CONE across the arc — each ray is
   *  pitched `pitchDeg` below the view direction (the punch aims at the
   *  enemy's body, not the crosshair line) and spread in yaw across the
   *  arc. Every unique mesh struck emits the same `WeaponHit` the guns
   *  emit; the DamagePipeline routes the rest.
   *
   *  WHY a cone and not a flat fan (2026-12-03, the "top-row 9 does
   *  nothing" bug): the old fan kept the camera's exact pitch on every
   *  ray. A punch at eye height (1.7 m) passes OVER a 1.5 m head at any
   *  close range and degenerates entirely when looking down — so the
   *  swing visually fired and never landed. The pitch bias puts the cone
   *  centre on the enemy's upper torso. */
  private strike(): void {
    const { range, arcDeg, rays, damage, pitchDeg } = this.stats;
    const f = this.dir.clone();
    if (f.length() < 1e-6) f.set(0, 0, 1);
    f.normalize();
    // local basis around the view direction (degenerate-safe when the
    // camera points at the poles)
    const ref = Math.abs(f.y) > 0.99 ? new Vector3(1, 0, 0) : Vector3.Up();
    const right = Vector3.Cross(ref, f);
    if (right.length() < 1e-6) right.set(1, 0, 0);
    right.normalize();
    const upv = Vector3.Cross(f, right).normalize();
    const half = (arcDeg * Math.PI) / 360;
    const pitch = (pitchDeg * Math.PI) / 180;

    // Dedupe PER ENEMY, not per mesh: a swing that clips two of the same
    // enemy's segments (e.g. both leg stubs) is still ONE punch — one hit,
    // however many of its meshes the fan touches. Distinct enemies each
    // take their own hit. The top of a part's parent chain IS the entity's
    // root (parts nest under it, the root itself parents nothing).
    const hitEntities = new Set<Node>();
    let hits = 0;
    for (let i = 0; i < rays; i++) {
      const t = rays === 1 ? 0 : (i / (rays - 1)) * 2 - 1; // -1..1
      const d = f.clone();
      // pitch down first (toward the body), then yaw across the arc
      // (v9: applyRotationQuaternionInPlace — v8's applyQuaternion is gone)
      // Sign: +angle around right=Cross(Up,f) DIPS the ray (verified live:
      // y -0.056 -> -0.362 at 18°; the old -pitch sprayed the cone UP over
      // the target — the "swing fires but nothing lands" bug).
      d.applyRotationQuaternionInPlace(Quaternion.RotationAxis(right, pitch));
      d.applyRotationQuaternionInPlace(Quaternion.RotationAxis(upv, half * t));
      d.normalize();
      // v9 pickWithRay(ray, predicate): predicate TRUE = eligible. The
      // excludeMesh filter rejects the owner's own body so the ray passes
      // through the arms and reaches the enemy behind them.
      const pred = this.excludeMesh
        ? (m: AbstractMesh) => !this.excludeMesh!(m)
        : undefined;
      const hit = this.scene.pickWithRay(new Ray(this.origin, d, range), pred);
      if (!hit || !hit.pickedPoint) continue;
      // v9 types pickedMesh as AbstractMesh | null — at runtime it is the
      // concrete Mesh instance the EntityRegistry keys on.
      const picked = hit.pickedMesh as Mesh | null;
      if (!picked) continue;
      let top: Node = picked;
      while (top.parent) top = top.parent;
      if (hitEntities.has(top)) continue; // same enemy already struck this swing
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
