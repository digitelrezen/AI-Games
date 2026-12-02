import { Scene, Vector3 } from '@babylonjs/core';
import { EventBus, GameEvents } from '../../events/EventBus';
import { ColliderBox } from '../../maps/MapBase';
import { resolveCollision } from '../../maps/collision';
import { GameConfig } from '../../game/GameConfig';
import { PlayerStats } from '../../systems/PlayerStats';
import { PlayerProfile } from '../../systems/PlayerProfile';
import { CatAvatar } from './CatAvatar';
import { NineLives } from './NineLives';
import { PlayerController } from './PlayerController';

/**
 * The player: first-person controller + 9-lives mechanic + visible test avatar.
 * In the final game the avatar represents the cat's "ghost" (a lost life);
 * for Step 1 it doubles as the visible test model proving rendering works.
 */
export class Player {
  readonly controller: PlayerController;
  readonly lives: NineLives;
  readonly avatar: CatAvatar;
  /** Live stat layer (task 3): base = class preset or GameConfig defaults;
   *  items/abilities/leveling (task 8) add modifiers. The controller reads
   *  through the snapshot provider, never GameConfig directly. */
  readonly stats: PlayerStats;
  private scene: Scene;
  private eventBus: EventBus;
  private colliders: ColliderBox[];
  private spawnPoint: Vector3;

  constructor(scene: Scene, eventBus: EventBus, canvas: HTMLCanvasElement, colliders: ColliderBox[], spawnPoint: Vector3) {
    this.scene = scene;
    this.eventBus = eventBus;
    this.colliders = colliders;
    this.spawnPoint = spawnPoint.clone();

    this.controller = new PlayerController(canvas, scene, spawnPoint, (p) =>
      resolveCollision(p, this.colliders, GameConfig.player.collisionRadius)
    );

    // stats: GameConfig defaults until a profile is applied (task 3)
    this.stats = new PlayerStats({
      walkSpeed: GameConfig.player.walkSpeed,
      sprintSpeed: GameConfig.player.sprintSpeed,
      jumpVelocity: GameConfig.player.jumpVelocity,
      maxHp: GameConfig.player.maxHp,
      damage: 1.0
    });
    this.controller.setStatsProvider(() => this.stats.snapshot());

    this.lives = new NineLives();
    this.lives.onLivesChanged = (lives) => this.eventBus.emit(GameEvents.LivesChanged, lives);

    // Visible test avatar near spawn, standing on the ground and facing the
    // player. Root is at ground level (the model's feet are at local y=0 —
    // anchoring it at eye height made it float 1.7 m off the floor). The
    // lost-life "ghost" float is a step-2 concern, not the test model's pose.
    const avatarPos = spawnPoint.clone().add(new Vector3(2.5, -GameConfig.player.eyeHeight, 2));
    this.avatar = new CatAvatar(scene, 'playerAvatar', avatarPos, 1.1);
    // Face the spawn point. Babylon v8's rotation.y maps local +Z to
    // (sin(yaw), 0, cos(yaw)) — the MIRROR of the forward convention the
    // camera's setTarget uses ((-sin(yaw), cos(yaw))). Do not copy angles
    // between the two; verify against engine readback (2026-12-02).
    const toPlayer = spawnPoint.clone().subtract(avatarPos).normalize();
    this.avatar.root.rotation.y = Math.atan2(toPlayer.x, toPlayer.z);
  }

  /**
   * Apply a profile at run start (task 3): class preset becomes the stat
   * base, the avatar takes the class tint, and the name is remembered.
   * Leveling (task 8) will layer modifiers on top of the same stats object.
   */
  applyProfile(profile: PlayerProfile): void {
    const preset = GameConfig.classes[profile.classId];
    this.stats.setBase('walkSpeed', preset.stats.walkSpeed);
    this.stats.setBase('sprintSpeed', preset.stats.sprintSpeed);
    this.stats.setBase('jumpVelocity', preset.stats.jumpVelocity);
    this.stats.setBase('maxHp', preset.stats.maxHp);
    this.stats.setBase('damage', preset.stats.damage);
    this.stats.clearModifiers();
    this.avatar.setTint(preset.color, preset.darkColor, preset.emissive);
    this.name = profile.name;
  }

  /** Active profile name (set by applyProfile; guest until then). */
  name = '';

  update(dt: number): void {
    this.controller.update(dt);
    this.avatar.update(dt);
  }

  /**
   * Damage scaffold: each hit costs one life.
   * TODO(step 2): real damage model, hitboxes, death sequence, gore hooks.
   */
  takeDamage(): void {
    if (!this.lives.isAlive) return;
    const survived = this.lives.loseLife();
    if (survived) {
      this.respawn();
    } else {
      this.eventBus.emit(GameEvents.PlayerDied);
    }
  }

  respawn(): void {
    this.controller.teleport(this.spawnPoint);
    this.eventBus.emit(GameEvents.PlayerRespawned);
  }

  dispose(): void {
    this.controller.dispose();
    this.avatar.dispose();
  }
}
