import { DynamicTexture, Mesh, MeshBuilder, Scene, StandardMaterial, TransformNode, Vector3 } from '@babylonjs/core';
import { EventBus, GameEvents } from '../../events/EventBus';
import { ColliderBox } from '../../maps/MapBase';
import { resolveCollision } from '../../maps/collision';
import { ClassId, GameConfig, TeamId } from '../../game/GameConfig';
import { PlayerStats } from '../../systems/PlayerStats';
import type { Combatant } from '../Combatant';
import { CatAvatar } from '../player/CatAvatar';
import { PlayerController } from '../player/PlayerController';
import { SegmentedBody } from '../../effects/gore/SegmentedBody';
import { applySkinPackTo, clearSkinSink, makeSkinSink } from '../player/skinApply';
import { DestructibleBody } from '../../effects/gore/DestructibleBody';
import type { GoreSystem } from '../../effects/gore/GoreSystem';
import { BotBrain } from './BotBrain';
import { BotHitscan } from './BotHitscan';
import type { AssetRegistry } from '../../assets/AssetRegistry';

export interface ActorOptions {
  name: string;
  classId: ClassId;
  isPlayer: boolean;
  /** Formation offset relative to the player (bots only). */
  formationOffset?: { x: number; z: number };
  /** Capability flags — e.g. ['revive'] for the "certain bots"
   *  (user 2026-12-02: only certain ones can revive). Data, not code. */
  capabilities?: string[];
  /** Team tag (task 8 PvP). Default 'red' (the player's squad). */
  team?: TeamId;
  /** Gore system (task 7) — this actor's segment damage / gore effects. */
  gore: GoreSystem;
}

/**
 * Actor (task 4 — decision 3: player ≡ bot, ONE type).
 *
 * An actor is: identity (name/class/capabilities) + live stats + vitals +
 * the shared grounded controller (fed by Keybinds or BotBrain) + a visible
 * segmented cat body + (bots) a hitscan weapon + score.
 *
 * DEATH MODEL (user 2026-12-02 — "nine lives is just a joke"):
 *  - HUMAN actor: lethal damage → DOWNS (input off, avatar falls). Two ways
 *    back: (a) a squadmate with the 'revive' capability re-joins — spawning
 *    back a ways behind — runs to them and channels a revive → up on the
 *    spot; (b) the down timer runs out → respawn at the SAFE SPOT
 *    (Actor.respawnPoint — run spawn for now; checkpoints/zones set it,
 *    task 13). Any return gets a short invulnerability grace.
 *  - BOT actor: no down state — they just die and rejoin near the player
 *    after botRespawnDelay.
 */
export class Actor {
  readonly scene: Scene;
  readonly eventBus: EventBus;
  name: string;
  classId: ClassId;
  isPlayer: boolean;
  /** e.g. ['revive'] */
  capabilities: string[];
  /** Placeholder "certain ones" rule — data-driven (GameConfig.coop). */
  /** Combatant root (task 8) — the avatar's render node, i.e. this
   *  actor's world position for targeting / brain distance checks. */
  get root(): TransformNode {
    return this.avatar.root;
  }

  get canRevive(): boolean {
    return this.capabilities.includes('revive');
  }

  hp: number;
  maxHp: number;
  /** Human down state (revive/timer). */
  isDowned = false;
  /** Bot dead state (auto-rejoin). */
  isDead = false;
  get isOutOfAction(): boolean {
    return this.isDowned || this.isDead;
  }

  kills = 0;
  deaths = 0;
  lastAttacker: Actor | null = null;
  /** Team tag (task 8 PvP) — 'red' = the player's squad default. */
  team: TeamId;
  /** True while a PvP mode is running (death = respawn, never "down"). */
  pvp = false;
  /** Where this actor respawns while pvp (their team's spawn pad). */
  teamSpawn: Vector3 | null = null;

  /** Safe spot for timer respawn — run spawn for now; zones/checkpoints
   *  (task 13) set it per progress. */
  respawnPoint: Vector3;
  /** Bots rejoin near here (the player's position, updated by the Squad). */
  respawnAnchor: Vector3;
  private downTimer = 0;
  private botRespawnTimer = 0;
  private graceTimer = 0;
  private formation: { x: number; z: number };

  readonly controller: PlayerController;
  readonly avatar: CatAvatar;
  /** Segmented body — head/torso/legs/tail (task 7: per-segment HP). */
  readonly body: SegmentedBody;
  /** Gore system (task 7). */
  readonly gore: GoreSystem;
  /** Per-segment damage/death orchestrator (task 7). */
  readonly destructible: DestructibleBody;
  /** Last hit point (world) — gore direction on down/death. */
  private lastHitPoint: Vector3 | null = null;
  /** Live stat layer (base = class preset; modifiers from items/leveling). */
  readonly stats: PlayerStats;
  /** Bot decision-maker feeding the controller (bots only). */
  readonly brain?: BotBrain;
  /** Bot hitscan weapon (bots only; no viewmodel). */
  readonly weapon?: BotHitscan;
  private nameTagMesh?: Mesh;
  private nameTagTex?: DynamicTexture;
  /** The skin pack currently worn (task 6) — id from the asset index. */
  skinPackId?: string;
  /** Loaded skin replacement nodes + applied pack id (shared helper). */
  private skinSink = makeSkinSink();
  /** Whole body culled for first-person view (see applyViewMode). */
  private bodyHidden = false;

  constructor(
    scene: Scene,
    eventBus: EventBus,
    canvas: HTMLCanvasElement,
    colliders: ColliderBox[],
    spawn: Vector3,
    opts: ActorOptions
  ) {
    this.scene = scene;
    this.eventBus = eventBus;
    this.name = opts.name;
    this.classId = opts.classId;
    this.isPlayer = opts.isPlayer;
    this.capabilities = opts.capabilities ?? [];
    this.formation = opts.formationOffset ?? { x: 0, z: 0 };
    this.team = opts.team ?? 'red';

    const preset = GameConfig.classes[opts.classId];
    this.stats = new PlayerStats(
      {
        maxHp: preset.stats.maxHp,
        walkSpeed: preset.stats.walkSpeed,
        sprintSpeed: preset.stats.sprintSpeed,
        jumpVelocity: preset.stats.jumpVelocity,
        damage: preset.stats.damage
      },
      GameConfig.player.statCaps
    );

    // Bots get a brain; the player gets Keybinds (the controller default).
    const brain = opts.isPlayer
      ? undefined
      : new BotBrain(
          { player: () => null, enemies: () => [], allies: () => [], rejoinPoint: (p) => p.clone() },
          this.formation
        );
    if (brain) brain.bind(this);
    this.brain = brain;

    this.controller = new PlayerController(
      canvas,
      scene,
      spawn,
      (p) => resolveCollision(p, colliders, GameConfig.player.collisionRadius),
      { input: brain, bot: !opts.isPlayer }
    );
    this.controller.setStatsProvider(() => this.stats.snapshot());

    this.respawnPoint = spawn.clone();
    this.respawnAnchor = spawn.clone();

    // Visible body anchored at the feet (root y = ground, not eye height —
    // anchoring at eye made the test model float 1.7 m off the floor).
    const feet = spawn.clone();
    feet.y -= GameConfig.player.eyeHeight;
    this.avatar = new CatAvatar(scene, this.avatarName(), feet, 1.0);
    this.avatar.setTint(preset.color, preset.darkColor, preset.emissive);

    this.body = new SegmentedBody(scene, this.avatar.root.name);
    this.body.attachTo(this.avatar.root, this.avatar.spine);

    this.maxHp = this.stats.stat('maxHp');
    this.hp = this.maxHp;

    // task 7: per-segment HP + gore (limbs fly off; death rags dolls)
    this.gore = opts.gore;
    this.destructible = new DestructibleBody(this.body, this.gore, this.maxHp);

    if (!opts.isPlayer) {
      this.weapon = new BotHitscan(scene, eventBus, this);
      this.buildNameTag(preset.color);
    }
    eventBus.emit(GameEvents.ActorSpawned, { actor: this });
    this.applyViewMode();
  }

  private avatarName(): string {
    const clean = this.name.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
    return `cat_${clean || 'actor'}`;
  }

  get position(): Vector3 {
    return this.controller.position;
  }

  /** Seconds until the automatic return (down timer or bot respawn). */
  get respawnIn(): number {
    return this.isDowned ? this.downTimer : this.isDead ? this.botRespawnTimer : 0;
  }

  /** Re-base the class (player profile at run start). */
  applyClass(classId: ClassId): void {
    const preset = GameConfig.classes[classId];
    this.classId = classId;
    this.stats.setBase('walkSpeed', preset.stats.walkSpeed);
    this.stats.setBase('sprintSpeed', preset.stats.sprintSpeed);
    this.stats.setBase('jumpVelocity', preset.stats.jumpVelocity);
    this.stats.setBase('maxHp', preset.stats.maxHp);
    this.stats.setBase('damage', preset.stats.damage);
    this.stats.clearModifiers();
    this.maxHp = this.stats.stat('maxHp');
    this.hp = this.maxHp;
    this.avatar.setTint(preset.color, preset.darkColor, preset.emissive);
  }

  /**
   * First-person full-body cull (2026-12-03, user: "i am seeing the inside
   * of my body when i slide" — the old head-only cull left the torso and
   * arms around the dropped crouch/slide eye, rendering as giant slabs on
   * both sides of the view, annotated WRONG in his screenshot). In FPS the
   * camera IS the body: EVERY segment node (coarse + fine — original parts
   * AND any skin replacement, both live under them) is hidden. The visible
   * "hands" are the camera-parented viewmodels (gun + melee hand), exactly
   * like D2 shows the weapon + gauntlets and nothing else. The preview
   * (creation / inventory / admin camera) shows the full body; bots always
   * render fully.
   */
  private applyViewMode(): void {
    if (!this.isPlayer) return;
    const hidden = !this.controller.preview;
    if (hidden === this.bodyHidden) return;
    this.bodyHidden = hidden;
    for (const n of this.body.segments.values()) n.setEnabled(!hidden);
    for (const n of this.body.subSegments.values()) n.setEnabled(!hidden);
  }

  update(dt: number): void {
    this.applyViewMode();
    // Midsection bend (2026-12-03, user: "make our mid section flexible so
    // we can bend"): the player's crouch/slide states lean the upper body
    // forward about the hip pivot (legs stay planted) — the old look was a
    // static body with only the camera dropping, so the torso/arms ended up
    // floating around the eye. Bots never crouch → their bend stays 0.
    if (this.isPlayer) {
      const c = this.controller;
      this.avatar.setBendTarget(c.isSliding ? 1.15 : c.isCrouched ? 0.55 : 0);
    }
    if (this.graceTimer > 0) this.graceTimer -= dt;

    if (this.isDowned) {
      this.downTimer -= dt;
      if (this.downTimer <= 0) this.respawnAtSafe();
      this.avatar.update(dt);
      return;
    }
    if (this.isDead) {
      this.botRespawnTimer -= dt;
      if (this.botRespawnTimer <= 0) {
        if (this.pvp) this.respawnAtTeamSpawn();
        else this.respawnNearAnchor();
      }
      return;
    }

    this.brain?.update(dt, this.eventBus);
    this.controller.update(dt);
    this.weapon?.update(dt);

    // Body follows the eye position (feet anchor) and faces the look dir.
    // Babylon mesh rotation.y maps local +Z to (sin, 0, cos) — the MIRROR of
    // the camera forward convention; do not copy angles across (2026-12-02).
    const p = this.controller.position;
    const off = this.controller.previewOffset();
    this.avatar.root.position.set(
      p.x + (off ? off.x : 0),
      p.y - this.controller.eyeHeight(),
      p.z + (off ? off.z : 0)
    );
    const f = this.controller.forward;
    if (f.x * f.x + f.z * f.z > 1e-6) this.avatar.root.rotation.y = Math.atan2(f.x, f.z);

    this.avatar.update(dt);
  }

  /** Damage an actor. During grace or while out of action it is ignored.
   *  `point`/`mesh` (task 7) feed per-segment damage + gore. */
  takeDamage(amount: number, point?: Vector3, attacker?: Combatant, mesh?: Mesh | null): void {
    if (this.isOutOfAction || this.graceTimer > 0) return;
    // lastAttacker stays Actor-typed — only actors credit kills (revive,
    // PvP scoring); instanceof narrows and rejects non-actors.
    if (attacker instanceof Actor) this.lastAttacker = attacker;
    if (point) this.lastHitPoint = point.clone();
    this.hp -= amount;
    this.eventBus.emit(GameEvents.HpChanged, { actor: this, hp: this.hp, maxHp: this.maxHp });
    if (point) {
      const dir = point.subtract(this.position);
      if (dir.lengthSquared() < 0.0001) dir.set(0, 1, 0);
      dir.normalize();
      this.destructible.hit(point, dir, amount, this.body.segmentOfNode(mesh ?? null));
    }
    if (this.hp <= 0) {
      this.hp = 0;
      this.die();
    }
  }

  private die(): void {
    const base = this.position.clone();
    const dir = new Vector3(0, 1, 0);
    if (this.lastHitPoint) {
      const delta = this.lastHitPoint.subtract(base);
      if (delta.lengthSquared() > 0.0001) dir.copyFrom(delta.normalize());
    }
    if (this.pvp) {
      // PvP (task 8): death is death — ragdoll, then respawn at the team
      // spawn. The down/revive model is PvE-only.
      this.isDead = true;
      this.deaths++;
      this.botRespawnTimer = GameConfig.pvp.respawnDelay;
      if (this.isPlayer) {
        this.controller.inputEnabled = false;
        this.controller.downed = true; // no re-capture while dead
        if (document.pointerLockElement) document.exitPointerLock();
      }
      this.destructible.onDeath(this.lastHitPoint, base, dir);
      this.avatar.root.setEnabled(false);
      if (this.nameTagMesh) this.nameTagMesh.setEnabled(false);
      this.eventBus.emit(GameEvents.ActorDied, { actor: this, downed: false, respawnIn: this.botRespawnTimer });
      return;
    }
    if (this.isPlayer) {
      // Down — wait for a revive or the timer to the safe spot.
      this.isDowned = true;
      this.downTimer = GameConfig.coop.downDuration;
      this.controller.inputEnabled = false;
      this.controller.downed = true; // no re-capture while down
      if (document.pointerLockElement) document.exitPointerLock();
      this.layoutDown();
      this.destructible.onDown(this.lastHitPoint ?? base, dir);
      this.eventBus.emit(GameEvents.ActorDied, { actor: this, downed: true, respawnIn: this.downTimer });
    } else {
      // Bots just die and come back (user 2026-12-02) — ragdoll on the way out.
      this.isDead = true;
      this.deaths++;
      this.botRespawnTimer = GameConfig.coop.botRespawnDelay;
      this.destructible.onDeath(this.lastHitPoint, base, dir);
      this.avatar.root.setEnabled(false);
      if (this.nameTagMesh) this.nameTagMesh.setEnabled(false);
      this.eventBus.emit(GameEvents.ActorDied, { actor: this, downed: false, respawnIn: this.botRespawnTimer });
    }
  }

  /** Tip the avatar over (falls back relative to where it faced). */
  private layoutDown(): void {
    this.avatar.root.rotation.x = Math.PI / 2;
  }

  private standUp(): void {
    this.avatar.root.rotation.x = 0;
  }

  /**
   * A capable actor finishes a revive channel on a downed ally:
   * the ally stands back up ON THE SPOT (no teleport) with grace.
   */
  revive(ally: Actor): void {
    if (!ally.isDowned) return;
    ally.isDowned = false;
    ally.downTimer = 0;
    ally.hp = ally.maxHp;
    ally.graceTimer = GameConfig.coop.respawnGrace;
    ally.controller.inputEnabled = true;
    ally.controller.downed = false;
    ally.destructible.reattach();
    ally.standUp();
    ally.eventBus.emit(GameEvents.HpChanged, { actor: ally, hp: ally.hp, maxHp: ally.maxHp });
    ally.eventBus.emit(GameEvents.ActorRespawned, { actor: ally, revived: true, by: this.name });
  }

  /** Timer path: respawn at the safe spot (run spawn for now). */
  respawnAtSafe(): void {
    if (!this.isDowned) return;
    this.isDowned = false;
    this.downTimer = 0;
    this.hp = this.maxHp;
    this.graceTimer = GameConfig.coop.respawnGrace;
    this.controller.inputEnabled = true;
    this.controller.downed = false;
    this.controller.teleport(this.respawnPoint.clone());
    this.destructible.reattach();
    this.standUp();
    this.eventBus.emit(GameEvents.HpChanged, { actor: this, hp: this.hp, maxHp: this.maxHp });
    this.eventBus.emit(GameEvents.ActorRespawned, { actor: this, revived: false, by: null });
  }

  /** Bot path: rejoin near the player (squad anchor) with slight spread. */
  private respawnNearAnchor(): void {
    this.isDead = false;
    this.deaths = this.deaths; // deaths already counted at die()
    this.hp = this.maxHp;
    this.graceTimer = GameConfig.coop.respawnGrace;
    const p = this.respawnAnchor.clone();
    p.x += this.formation.x + (Math.random() * 2 - 1) * 1.5;
    p.z += this.formation.z + (Math.random() * 2 - 1) * 1.5;
    this.controller.teleport(p);
    this.destructible.reattach();
    this.avatar.root.setEnabled(true);
    if (this.nameTagMesh) this.nameTagMesh.setEnabled(true);
    this.eventBus.emit(GameEvents.ActorRespawned, { actor: this, revived: false, by: null });
  }

  /** PvP return (task 8): respawn at the team's spawn pad with a jitter. */
  respawnAtTeamSpawn(): void {
    if (!this.isDead) return;
    this.isDead = false;
    this.botRespawnTimer = 0;
    this.hp = this.maxHp;
    this.graceTimer = GameConfig.coop.respawnGrace;
    const p = (this.teamSpawn ?? this.respawnPoint).clone();
    p.x += (Math.random() * 2 - 1) * 1.5;
    p.z += (Math.random() * 2 - 1) * 1.5;
    this.controller.teleport(p);
    this.destructible.reattach();
    this.standUp();
    this.setVisible(true);
    this.controller.inputEnabled = true;
    this.controller.downed = false;
    this.eventBus.emit(GameEvents.HpChanged, { actor: this, hp: this.hp, maxHp: this.maxHp });
    this.eventBus.emit(GameEvents.ActorRespawned, { actor: this, revived: false, by: null });
  }

  /** Show/hide the rendered body + name tag (the enemy team parks in PvE). */
  setVisible(v: boolean): void {
    this.avatar.root.setEnabled(v);
    if (this.nameTagMesh) this.nameTagMesh.setEnabled(v);
  }

  /**
   * Mode switch (task 8): enter/leave PvP. Entering resets the actor to
   * full health with a whole body and teleports them to their team's
   * spawn pad; leaving just clears the flag (PvE down/revive returns).
   */
  setPvp(on: boolean, team: TeamId = this.team, spawn?: Vector3): void {
    this.team = team;
    if (!on) {
      this.pvp = false;
      return;
    }
    if (spawn) this.teamSpawn = spawn.clone();
    this.pvp = true;
    this.isDead = false;
    this.isDowned = false;
    this.downTimer = 0;
    this.botRespawnTimer = 0;
    this.hp = this.maxHp;
    this.destructible.reattach();
    this.standUp();
    this.setVisible(true);
    this.controller.inputEnabled = true;
    const p = (this.teamSpawn ?? this.respawnPoint).clone();
    p.x += (Math.random() * 2 - 1) * 2;
    p.z += (Math.random() * 2 - 1) * 2;
    this.controller.teleport(p);
    this.eventBus.emit(GameEvents.HpChanged, { actor: this, hp: this.hp, maxHp: this.maxHp });
  }

  /** Instant return (dev console): collapse whichever timer is running. */
  forceRespawn(): void {
    if (this.isDowned) {
      this.downTimer = 0;
      this.respawnAtSafe();
    } else if (this.isDead) {
      this.botRespawnTimer = 0;
      this.respawnNearAnchor();
    } else if (this.isPlayer) {
      this.controller.teleport(this.respawnPoint.clone());
    }
  }

  setRespawnPoint(v: Vector3): void {
    this.respawnPoint.copyFrom(v);
  }

  setRespawnAnchor(v: Vector3): void {
    this.respawnAnchor.copyFrom(v);
  }

  /** Teleport (rejoin, dev tools). */
  teleportTo(v: Vector3): void {
    this.controller.teleport(v);
  }

  /** Billboard name tag above the head (bots; the player knows themselves). */
  private buildNameTag(color: string): void {
    const tex = new DynamicTexture(
      `tag_${this.avatar.root.name}`,
      { width: 256, height: 64 },
      this.scene,
      false
    );
    tex.hasAlpha = true;
    const ctx = tex.getContext();
    ctx.clearRect(0, 0, 256, 64);
    ctx.font = 'bold 28px sans-serif';
    // v8 ICanvasRenderingContext has no textAlign — center manually
    const w = ctx.measureText(this.name).width;
    ctx.fillStyle = color;
    ctx.fillText(this.name, (256 - w) / 2, 42);
    tex.update();

    const mat = new StandardMaterial(`tagmat_${this.avatar.root.name}`, this.scene);
    mat.opacityTexture = tex;
    mat.emissiveTexture = tex;
    mat.disableLighting = true;
    mat.backFaceCulling = false;

    const plane = MeshBuilder.CreatePlane(`tagplane_${this.avatar.root.name}`, { size: 0.7 }, this.scene);
    plane.material = mat;
    plane.billboardMode = TransformNode.BILLBOARDMODE_ALL;
    plane.isPickable = false;
    plane.position.y = 1.7;
    plane.parent = this.avatar.root;
    this.nameTagMesh = plane;
    this.nameTagTex = tex;
  }

  // ------------------------------------------------------------------
  // Task 6 — skin packs (assets are data; see AssetRegistry)
  // ------------------------------------------------------------------

  /**
   * Wear a skin pack: each listed part hides the slot's procedural cat
   * part and gets the replacement parented to that slot's SEGMENT node,
   * fitted to the original part's bounding box. Slots the pack doesn't
   * cover keep the base cat; task 7's detach() still tears the segments
   * (the replacement lives inside the segment). Async glTF parts restore
   * the original part on load failure. Shared with the target dummies
   * (src/entities/player/skinApply.ts).
   */
  applySkinPack(skinId: string | undefined, registry: AssetRegistry): void {
    applySkinPackTo(this.avatar, this.body, skinId, registry, this.skinSink);
    this.skinPackId = this.skinSink.packId;
  }

  /** Remove the current skin: dispose replacement nodes, restore originals. */
  clearSkinPack(): void {
    clearSkinSink(this.avatar, this.skinSink);
    this.skinPackId = undefined;
  }

  dispose(): void {
    this.clearSkinPack();
    this.nameTagTex?.dispose();
    this.nameTagMesh?.dispose();
    this.destructible.dispose();
    this.body.dispose();
    this.weapon?.dispose();
    this.avatar.dispose();
    this.controller.dispose();
  }
}
