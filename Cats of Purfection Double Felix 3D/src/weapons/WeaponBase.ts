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
    return this.cooldown <= 0;
  }

  get currentDamage(): number {
    return this.damage;
  }

  /** Fire from `origin` along `direction`. Returns true if a shot was made. */
  abstract fire(origin: Vector3, direction: Vector3): boolean;

  update(dt: number): void {
    this.cooldown = Math.max(0, this.cooldown - dt);
  }

  dispose(): void {
    this.root.dispose();
  }
}
