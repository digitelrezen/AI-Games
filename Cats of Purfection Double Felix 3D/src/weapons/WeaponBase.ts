import { Camera, Scene, TransformNode, Vector3 } from '@babylonjs/core';
import { EventBus } from '../events/EventBus';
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

  /** Begin a reload (R). Only when the mag isn't full and one isn't
   *  already running. An EMPTY mag also auto-starts one after the last
   *  round (the gun never sits dry waiting for R). */
  startReload(): void {
    if (this.magSize <= 0) return; // no mag = nothing to reload
    if (this.reloading) return;
    if (this.mag >= this.magSize) return;
    this.reloading = true;
    this.reloadTimer = this.reloadTime;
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
    return this.cooldown <= 0 && !this.reloading && (this.magSize <= 0 || this.mag > 0);
  }

  /** Consume one round (fire-rate cooldown + magazine). Subclass fire()
   *  calls this FIRST instead of setting the cooldown by hand. Auto-
   *  restarts a reload when the mag empties. */
  protected consumeRound(): boolean {
    if (!this.canFire) return false;
    this.cooldown = 1 / this.fireRate;
    if (this.magSize > 0) {
      this.mag--;
      if (this.mag <= 0) this.startReload();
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
      if (this.reloadTimer <= 0) {
        this.reloadTimer = 0;
        this.reloading = false;
        this.mag = this.magSize;
      }
    }
  }

  dispose(): void {
    this.root.dispose();
  }
}
