/**
 * Thrown grenade entity (2026-12-05).
 *
 * Physics: simple arc with gravity + ground bounce (damped). The fuse starts
 * on throw; on expiry the grenade detonates (damage / fire zone / smoke cloud)
 * and destroys itself.
 */
import { MeshBuilder, StandardMaterial, Color3, Vector3, Scene, TransformNode, Mesh } from '@babylonjs/core';
import { EventBus, GameEvents } from '../events/EventBus';
import type { GrenadeDef } from './GrenadeTypes';
import type { Actor } from '../entities/actors/Actor';

interface GrenadeOpts {
  scene: Scene;
  eventBus: EventBus;
  def: GrenadeDef;
  /** Throw origin (player position). */
  origin: Vector3;
  /** Normalized throw direction (aim). */
  direction: Vector3;
  /** Who threw it (for friendly-fire checks). */
  thrower: Actor | null;
}

function hexColor(hex: string): Color3 {
  return Color3.FromHexString(hex);
}

export class Grenade {
  private scene: Scene;
  private eventBus: EventBus;
  private def: GrenadeDef;
  private thrower: Actor | null;

  /** Current world position. */
  private pos: Vector3;
  /** Current velocity. */
  private vel: Vector3;
  /** Fuse countdown (seconds). */
  private fuseLeft: number;
  private dead = false;
  private bounces = 0;

  private root: TransformNode;
  private mesh: Mesh;

  /** Gravity (m/s²). */
  private readonly GRAVITY = -18;
  /** Bounce energy retention. */
  private readonly BOUNCE_DAMP = 0.4;
  /** Ground height. */
  private readonly GROUND_Y = 0.05;

  constructor(opts: GrenadeOpts) {
    this.scene = opts.scene;
    this.eventBus = opts.eventBus;
    this.def = opts.def;
    this.thrower = opts.thrower;
    this.pos = opts.origin.clone();
    this.vel = opts.direction.scale(opts.def.throwSpeed);
    this.vel.y += 6; // upward arc component
    this.fuseLeft = opts.def.fuse;

    // Visual: small sphere
    this.root = new TransformNode(`grenade_${opts.def.kind}`, this.scene);
    this.mesh = MeshBuilder.CreateSphere(`grenade_m_${opts.def.kind}`, { diameter: 0.12, segments: 8 }, this.scene);
    const mat = new StandardMaterial(`grenade_mat_${opts.def.kind}`, this.scene);
    mat.diffuseColor = hexColor(opts.def.color);
    mat.emissiveColor = hexColor(opts.def.color).scale(0.4);
    this.mesh.material = mat;
    this.mesh.parent = this.root;
    this.mesh.isPickable = false;
    this.root.position.copyFrom(this.pos);
  }

  /** Per-frame update. Returns false when dead (caller removes). */
  update(dt: number): boolean {
    if (this.dead) return false;

    // Integrate
    this.vel.y += this.GRAVITY * dt;
    this.pos.addInPlace(this.vel.scale(dt));

    // Ground bounce
    if (this.pos.y < this.GROUND_Y) {
      this.pos.y = this.GROUND_Y;
      this.vel.y = Math.abs(this.vel.y) * this.BOUNCE_DAMP;
      this.vel.x *= 0.7; // friction
      this.vel.z *= 0.7;
      this.bounces++;
      // Kill tiny bounces
      if (Math.abs(this.vel.y) < 0.3) {
        this.vel.y = 0;
        this.vel.x = 0;
        this.vel.z = 0;
      }
    }

    // Fuse
    this.fuseLeft -= dt;
    if (this.fuseLeft <= 0) {
      this.detonate();
      return false;
    }

    this.root.position.copyFrom(this.pos);
    // Spin for visual flair
    this.root.rotation.y += dt * 5;
    return true;
  }

  private detonate(): void {
    this.dead = true;
    const { kind, radius, damage, fireDuration, fireTickDamage, smokeRadius, smokeDuration } = this.def;

    // Emit event for damage / effects (Game listens)
    this.eventBus.emit(GameEvents.GrenadeDetonated, {
      kind,
      position: this.pos.clone(),
      radius,
      damage,
      fireDuration: fireDuration ?? 0,
      fireTickDamage: fireTickDamage ?? 0,
      smokeRadius: smokeRadius ?? 0,
      smokeDuration: smokeDuration ?? 0,
      thrower: this.thrower,
    });

    // Quick explosion flash
    this.showFlash();
    this.dispose();
  }

  /** Small expanding sphere flash at detonation. */
  private showFlash(): void {
    const flash = MeshBuilder.CreateSphere('grenade_flash', { diameter: 0.1, segments: 6 }, this.scene);
    const mat = new StandardMaterial('grenade_flash_mat', this.scene);
    mat.diffuseColor = hexColor(this.def.color);
    mat.emissiveColor = hexColor('#ffffff');
    mat.alpha = 0.9;
    flash.material = mat;
    flash.position.copyFrom(this.pos);
    flash.isPickable = false;

    let t = 0;
    const dur = 0.3;
    const maxScale = (this.def.radius > 0 ? this.def.radius : (this.def.smokeRadius ?? 3)) * 0.8;
    const action = this.scene.onBeforeRenderObservable.add(() => {
      t += this.scene.getEngine().getDeltaTime() / 1000;
      const p = t / dur;
      if (p >= 1) {
        flash.dispose();
        this.scene.onBeforeRenderObservable.remove(action);
        return;
      }
      const s = 0.1 + p * maxScale;
      flash.scaling.set(s, s, s);
      mat.alpha = 0.9 * (1 - p);
    });
  }

  dispose(): void {
    this.mesh.dispose();
    this.root.dispose();
  }
}
