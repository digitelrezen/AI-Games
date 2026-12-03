import { AbstractMesh, Color3, Mesh, MeshBuilder, Quaternion, Ray, Scene, StandardMaterial, Vector3 } from '@babylonjs/core';
import { EventBus, GameEvents } from '../../events/EventBus';
import { GameConfig } from '../../game/GameConfig';
import { WeaponBase } from '../../weapons/WeaponBase';
import type { EnemyBase } from '../enemies/EnemyBase';
import type { Actor } from './Actor';

interface Fx {
  mesh: Mesh;
  life: number;
  maxLife: number;
}

/**
 * Bot hitscan weapon (task 4): same damage/cooldown data as the player's
 * pistol, NO viewmodel (a bot's body is a third-person model), and firing
 * is aimed at an explicit target by the BotBrain. Damage is scaled by the
 * owner's live damage stat; kill credit goes to the owning actor.
 *
 * The ray only ever hits the intended target's meshes, so bots cannot
 * shoot their own squad through a grunt.
 */
export class BotHitscan extends WeaponBase {
  // A bot gun ALWAYS has an owner (constructor-guaranteed). The base's
  // `owner` is Actor|null (a loadout weapon's owner is optional); keep a
  // non-null mirror for the bot's own damage/name lookups.
  private readonly shooter: Actor;
  private tracerMat: StandardMaterial;
  private tracers: Fx[] = [];

  constructor(scene: Scene, eventBus: EventBus, owner: Actor) {
    const cfg = GameConfig.coop;
    super(scene, eventBus, `botgun_${owner.name.toLowerCase()}`, 1 / cfg.fireCooldown, GameConfig.weapons['pistol'].damage);
    this.shooter = owner;
    this.attachOwner(owner);

    this.tracerMat = new StandardMaterial(`bottracer_${owner.name.toLowerCase()}`, scene);
    this.tracerMat.emissiveColor = new Color3(1, 0.85, 0.45);
    this.tracerMat.disableLighting = true;
    this.tracerMat.alpha = 0.7;
  }

  /** Bots have no first-person viewmodel. */
  buildViewModel(): void {}

  /** Fire from `origin` at `target` (direction is re-aimed with spread). */
  fire(origin: Vector3, direction: Vector3, target?: EnemyBase): boolean {
    if (!this.canFire || this.shooter.isOutOfAction) return false;
    this.cooldown = 1 / this.fireRate;

    const dir = direction.clone();
    const s = GameConfig.coop.spread;
    dir.x += (Math.random() * 2 - 1) * s;
    dir.y += (Math.random() * 2 - 1) * s;
    dir.z += (Math.random() * 2 - 1) * s;
    dir.normalize();

    const range = GameConfig.weapons['pistol'].range;
    let hitPoint: Vector3 | null = null;
    if (target && !target.isDead) {
      const hit = this.scene.pickWithRay(
        new Ray(origin, dir, range),
        (m: AbstractMesh) => m.name === target.root.name || m.name.startsWith(target.root.name + '_')
      );
      if (hit && hit.pickedPoint) {
        const pt = hit.pickedPoint.clone();
        hitPoint = pt;
        // task 7: pass the picked mesh so the hit resolves to a segment
        target.takeDamage(this.damage * this.shooter.stats.stat('damage'), pt, this.shooter, hit.pickedMesh as Mesh | null);
      }
    }
    this.spawnTracer(origin, hitPoint ?? origin.add(dir.scale(range)));
    this.eventBus.emit(GameEvents.WeaponFired, { weapon: this.name, actor: this.shooter.name });
    return true;
  }

  private spawnTracer(from: Vector3, to: Vector3): void {
    const dir = to.subtract(from);
    const len = dir.length();
    if (len < 0.01) return;
    const tracer = MeshBuilder.CreateCylinder('bottracer', { height: len, diameter: 0.02, tessellation: 6 }, this.scene);
    tracer.position = from.add(to).scale(0.5);
    tracer.rotationQuaternion = this.alignYTo(dir);
    tracer.material = this.tracerMat;
    tracer.isPickable = false;
    this.tracers.push({ mesh: tracer, life: 0.05, maxLife: 0.05 });
    if (this.tracers.length > 12) this.tracers.splice(0, this.tracers.length - 12);
  }

  private alignYTo(dir: Vector3): Quaternion {
    const d = dir.normalize();
    const dot = Vector3.Dot(Vector3.Up(), d);
    if (dot > 0.9999) return Quaternion.Identity();
    if (dot < -0.9999) return Quaternion.RotationAxis(new Vector3(1, 0, 0), Math.PI);
    const axis = Vector3.Cross(Vector3.Up(), d).normalize();
    return Quaternion.RotationAxis(axis, Math.acos(dot));
  }

  update(dt: number): void {
    super.update(dt);
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const fx = this.tracers[i];
      fx.life -= dt;
      if (fx.life <= 0) {
        fx.mesh.dispose();
        this.tracers.splice(i, 1);
      }
    }
  }
}
