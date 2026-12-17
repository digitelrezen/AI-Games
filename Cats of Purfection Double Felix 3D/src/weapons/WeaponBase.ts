import { Camera, Scene, TransformNode, Vector3 } from '@babylonjs/core';
import { EventBus, GameEvents } from '../events/EventBus';
import type { Actor } from '../entities/actors/Actor';

/**
 * Weapon base class: viewmodel root + fire-rate/cooldown + firing hook.
 * Concrete weapons build their viewmodel (procedural or GLTF) and implement
 * fire() (raycast, projectiles, spread, gore hooks...).
 */
export abstract class WeaponBase {
  readonly name: string;
  protected scene: Scene;
  protected eventBus: EventBus;
  protected root: TransformNode;
  protected cooldown = 0;
  protected fireRate: number; // shots per second
  protected damage: number;
  /** Full-auto trigger (WeaponDef.auto): the trigger button is HELD, not
   * pressed — Game drives this, and the auto-fire loop in Game calls
   * fire() every frame while it is true (the cooldown gates the rhythm).
   * Semi weapons keep the edge-triggered path (one shot per press). */
  protected isAuto = false;
  /** Is the fire button currently held down (any weapon; melee ignores). */
  protected triggerHeld = false;

  // --- magazine / reload (2026-12-04, user: "weapons need to reload..
  //     Press R to Reload") — magSize 0 = no mag (melee / magless future
  //     weapons): the gates below pass straight through. ---
  protected magSize = 0;
  protected mag = 0;
  protected reloadTime = 2;
  protected reloading = false;
  protected reloadTimer = 0;
  /** Interruptible reload (shotgun: can stop mid-reload and shoot what's loaded). */
  protected interruptibleReload = false;
  /** Shells loaded so far during the current reload (interruptible only). */
  protected shellsLoaded = 0;

  /** Configure the magazine from the weapon def (HitscanWeapon ctor). */
  setAmmo(magSize: number | undefined, reloadTime: number | undefined): void {
    this.magSize = magSize ?? 0;
    this.reloadTime = reloadTime ?? 2;
    this.mag = this.magSize;
    this.reloading = false;
    this.reloadTimer = 0;
  }

  get currentMag(): number {
    return this.mag;
  }

  get magSizePublic(): number {
    return this.magSize;
  }

  get isReloading(): boolean {
    return this.reloading;
  }

  /** 0..1 reload progress (HUD). 0 when not reloading. */
  get reloadProgress(): number {
    if (!this.reloading || this.reloadTime <= 0) return 0;
    return 1 - this.reloadTimer / this.reloadTime;
  }

  /** Ms until the reload completes (0 when not reloading). 12-17T: the
   *  Game tap queue aims a reload-swallowed shot at the exact completion
   *  moment so a trigger pull during an auto-reload still fires. */
  get reloadRemainMs(): number {
    if (!this.reloading || this.reloadTime <= 0) return 0;
    return Math.max(0, this.reloadTimer) * 1000;
  }

  /** Begin a reload (R). Only when the mag isn't full and one isn't
   *  already running. An EMPTY mag also auto-starts one after the last
   *  round (the gun never sits dry waiting for R). */
  startReload(): void {
    if (this.magSize <= 0) return; // no mag = nothing to reload
    if (this.reloading) return;
    if (this.mag >= this.magSize) return;
    this.reloading = true;
    this.reloadTimer = this.reloadTime;
    this.shellsLoaded = 0;
    // Detach sound at the START (mag out / belt release)
    this.eventBus.emit(GameEvents.WeaponReload, { weapon: this.name, phase: 'start' });
  }

  /** Interrupt the reload: bank however many shells are loaded so far. */
  cancelReload(): void {
    if (!this.reloading) return;
    this.reloading = false;
    this.reloadTimer = 0;
    const loaded = this.shellsLoaded;
    if (this.interruptibleReload && loaded > 0) {
      this.mag = Math.min(this.magSize, this.mag + loaded);
      this.eventBus.emit(GameEvents.WeaponReload, { weapon: this.name, phase: 'end' });
    }
    this.shellsLoaded = 0;
  }

  get auto(): boolean {
    return this.isAuto;
  }

  /** Set the auto flag from the weapon definition (post-constructor). */
  setAuto(auto: boolean): void {
    this.isAuto = auto;
  }

  /** Game pushes the LMB held-state every frame (auto weapons read it). */
  setTrigger(held: boolean): void {
    this.triggerHeld = held;
  }
  /** Owner (kill credit on hits) — the player for loadout weapons. */
  protected owner: Actor | null = null;

  /**
   * Optional ADS state source (Game wires it to the player controller).
   * Weapons that raise their viewmodel while aiming read this every frame
   * (user 2026-12-04: ADS should "feel like you raised the gun").
   */
  aimState: (() => boolean) | null = null;

  /** Set the damage owner (kill credit). */
  attachOwner(actor: Actor): void {
    this.owner = actor;
  }

  /**
   * Melee drop state (user 2026-12-05: "when you punch the gun should go
   * down"). Game calls this every frame: true while the punch is in
   * progress (the gun lowers out of the way), false when it ends (the gun
   * eases back to its natural position). The weapon's update() applies it.
   */
  meleeDrop = false;
  /** The weapon's natural rest position (set by the concrete class). */
  protected restPos = new Vector3(0.28, -0.24, 0.55);

  /** Apply the melee drop offset to the viewmodel root. Called from
   *  update() by concrete weapon classes. */
  protected applyMeleeDrop(dt: number): void {
    if (this.meleeDrop) {
      // Drop down and to the right, out of the punch's path
      this.root.position.y = Math.max(this.root.position.y - dt * 3.0, this.restPos.y - 0.25);
      this.root.position.x = Math.min(this.root.position.x + dt * 2.0, this.restPos.x + 0.12);
    } else {
      // Ease back to natural rest
      const t = Math.min(1, dt * 10);
      this.root.position.x += (this.restPos.x - this.root.position.x) * t;
      this.root.position.y += (this.restPos.y - this.root.position.y) * t;
    }
  }

  constructor(scene: Scene, eventBus: EventBus, name: string, fireRate: number, damage: number) {
    this.scene = scene;
    this.eventBus = eventBus;
    this.name = name;
    this.fireRate = fireRate;
    this.damage = damage;
    this.root = new TransformNode(`weapon_${name}`, scene);
  }

  /** Build the viewmodel meshes under this.root. */
  abstract buildViewModel(): void;

  /** Parent the viewmodel to the player camera. */
  attachToCamera(camera: Camera): void {
    this.root.parent = camera;
  }

  /** Unparent the viewmodel (weapon switch / dispose path). */
  detachFromCamera(): void {
    this.root.parent = null;
  }

  /**
   * World-space muzzle point — the Game uses this as the FIRE origin
   * (2026-12-03 user: "the bullets come out of my face it looks like and
   * not the gun"). Default: the viewmodel root; HitscanWeapon overrides
   * with its dedicated muzzle TransformNode.
   */
  muzzlePosition(): Vector3 {
    this.root.computeWorldMatrix(true);
    return this.root.getAbsolutePosition();
  }

  get canFire(): boolean {
    // Interruptible reload (shotgun): can fire if shells are loaded mid-reload
    if (this.reloading) {
      if (this.interruptibleReload && this.shellsLoaded > 0) return this.cooldown <= 0;
      return false;
    }
    return this.cooldown <= 0 && (this.magSize <= 0 || this.mag > 0);
  }

  /** Seconds until the fire-rate gate reopens (0 = ready). 12-17S tap buffer. */
  get cooldownLeft(): number {
    return Math.max(0, this.cooldown);
  }

  /** True when a round IS available (mag/reload OK) but the fire-rate
   *  cooldown is what blocks the shot — the tap-buffer precondition
   *  (12-17S: clicks landing inside the cooldown died silently; "cannot
   *  ads and shoot at the same time", user telemetry 2026-12-17). */
  get blockedByCooldown(): boolean {
    return !this.reloading && this.cooldown > 0 && (this.magSize <= 0 || this.mag > 0);
  }

  /** Consume one round (fire-rate cooldown + magazine). Subclass fire()
   *  calls this FIRST instead of setting the cooldown by hand. Auto-
   *  restarts a reload when the mag empties. */
  protected consumeRound(): boolean {
    if (!this.canFire) return false;
    // Interrupt the reload if we're firing mid-reload (shotgun)
    if (this.reloading && this.interruptibleReload) this.cancelReload();
    this.cooldown = 1 / this.fireRate;
    if (this.magSize > 0) {
      this.mag--;
      if (this.mag <= 0 && !this.reloading) this.startReload();
    }
    return true;
  }

  get currentDamage(): number {
    return this.damage;
  }

  /** Fire from `origin` along `direction`. Returns true if a shot was made. */
  abstract fire(origin: Vector3, direction: Vector3): boolean;

  update(dt: number): void {
    this.cooldown = Math.max(0, this.cooldown - dt);
    if (this.reloading) {
      this.reloadTimer -= dt;
      // Track shells loaded over time (interruptible reload: shotgun)
      if (this.interruptibleReload && this.magSize > 0) {
        const elapsed = this.reloadTime - this.reloadTimer;
        const newShells = Math.min(this.magSize, Math.floor(elapsed / (this.reloadTime / this.magSize)));
        if (newShells > this.shellsLoaded) {
          this.shellsLoaded = newShells;
        }
      }
      if (this.reloadTimer <= 0) {
        this.reloadTimer = 0;
        this.reloading = false;
        this.shellsLoaded = 0;
        this.mag = this.magSize;
        // Sound plays when the reload COMPLETES (mag goes in)
        this.eventBus.emit(GameEvents.WeaponReload, { weapon: this.name, phase: 'end' });
      }
    }
  }

  dispose(): void {
    this.root.dispose();
  }
}
