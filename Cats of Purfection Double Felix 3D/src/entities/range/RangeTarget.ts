import { Color3, Mesh, MeshBuilder, Scene, StandardMaterial, Vector3 } from '@babylonjs/core';
import { EnemyBase } from '../enemies/EnemyBase';
import { Actor } from '../actors/Actor';
import { EventBus, GameEvents } from '../../events/EventBus';
import type { GoreSystem } from '../../effects/gore/GoreSystem';

/**
 * Shooting-range target (2026-12-04, user spec):
 *
 *   "a Range and Target Dummies on set markers.. 10..70 meters.. two rows..
 *    target dummies should be enough.. we blow them up and they respawn 2
 *    seconds later.. like a shooting range.. make smaller targets so we can
 *    tune accuracy of the weapons"
 *
 * A SMALL (≈1.3 m) destructible humanoid on a range station. Part logic
 * follows the house rule the user set for everything destructible
 * ("two of any parts = death and head shot = death"):
 *   - head hit = instant kill,
 *   - any other part dies after 2 hits,
 *   - two parts lost = kill.
 * Killed = every part hidden (setEnabled(false) — never disposed, the v9
 * TRS rule) with a gore puff; 2 s later the same station re-erects the
 * target with full parts. No loot, no XP, no wave — it exists to tune
 * weapon accuracy and feel (hits land in the remote telemetry log with
 * station distance + part, GameConfig.telemetry).
 *
 * An EnemyBase on purpose: the existing DamagePipeline routes every
 * resolved hit mesh through takeDamage() and emits EntityDamaged/
 * EntityDied, so stats, gore and the telemetry hook all see the target
 * without new plumbing. The Game gates loot/XP off via `isRangeTarget`.
 */
export class RangeTarget extends EnemyBase {
  readonly name = 'rangeTarget';
  /** Loot/XP gate (Game's EntityDied handler skips drops for these). */
  readonly isRangeTarget = true;
  /** Station distance in meters (10..70) — ride-along for hit telemetry. */
  readonly stationDistance: number;
  /** Seconds between death and re-erect (user: "respawn 2 seconds later"). */
  respawnDelay = 2;
  private respawnTimer = 0;

  /** Part meshes by name (head / torso / armL / armR / legL / legR). */
  private parts: Record<string, Mesh> = {};
  /** Hits landed per part (2 = part destroyed; head = 1). */
  private partHits: Record<string, number> = {};
  private partsLost = 0;

  constructor(scene: Scene, bus: EventBus, x: number, z: number, distance: number) {
    super(scene, `rangeTarget_${x < 0 ? 'L' : 'R'}${distance}`, 90);
    this.stationDistance = distance;
    this.root.position.set(x, 0, z);
    this.attachBus(bus);

    const skin = new StandardMaterial('rt_mat', scene);
    skin.diffuseColor = new Color3(0.75, 0.78, 0.82);
    skin.specularColor = new Color3(0.05, 0.05, 0.06);
    const vest = new StandardMaterial('rt_vestMat', scene);
    vest.diffuseColor = new Color3(0.25, 0.3, 0.4);

    // legs 0..0.5, torso 0.5..1.05, head 1.05..1.3 (small — accuracy tuning)
    this.addPart('legL', new Vector3(-0.15, 0.25, 0), new Vector3(0.2, 0.5, 0.2), skin);
    this.addPart('legR', new Vector3(0.15, 0.25, 0), new Vector3(0.2, 0.5, 0.2), skin);
    this.addPart('torso', new Vector3(0, 0.775, 0), new Vector3(0.55, 0.55, 0.3), vest);
    this.addPart('armL', new Vector3(-0.38, 0.75, 0), new Vector3(0.16, 0.55, 0.16), skin);
    this.addPart('armR', new Vector3(0.38, 0.75, 0), new Vector3(0.16, 0.55, 0.16), skin);
    this.addPart('head', new Vector3(0, 1.175, 0), new Vector3(0.3, 0.25, 0.3), skin);
  }

  /** Optional gore source (the Game wires it; standalone tests run none). */
  private goreRef: GoreSystem | null = null;
  setGore(g: GoreSystem | null): void {
    this.goreRef = g;
  }

  private addPart(name: string, pos: Vector3, size: Vector3, mat: StandardMaterial): void {
    const m = MeshBuilder.CreateBox(`rt_${name}`, { width: size.x, height: size.y, depth: size.z }, this.scene);
    m.position.copyFrom(pos);
    m.material = mat;
    m.parent = this.root;
    this.parts[name] = m;
    this.registerMesh(m);
  }

  /** Override: part pools ARE the health (no separate HP pool). Every hit
   *  lands on a part; the head kills at once, other parts at 2 hits, two
   *  parts lost kills the target. EntityDamaged still fires per hit so the
   *  stats/telemetry pipeline sees everything. */
  takeDamage(amount: number, point?: Vector3, attacker?: Actor, mesh?: Mesh | null): void {
    if (this.isDead) return;
    if (point) this.lastHitPoint = point.clone();
    if (attacker instanceof Actor) this.lastAttacker = attacker;

    const part = this.partNameOf(mesh);
    if (part === 'head') {
      this.killPart('head');
      this.finalizeDeath();
    } else if (part) {
      this.partHits[part] = (this.partHits[part] ?? 0) + 1;
      if (this.partHits[part] >= 2) {
        this.killPart(part);
        this.partsLost++;
      }
      if (this.partsLost >= 2) this.finalizeDeath();
    }

    this.bus?.emit(GameEvents.EntityDamaged, {
      entity: this,
      damage: amount,
      point: this.lastHitPoint
    });
  }

  private partNameOf(mesh: Mesh | null | undefined): string | null {
    if (!mesh) return null;
    const n = mesh.name.replace(/^rt_/, '');
    return n in this.parts ? n : null;
  }

  /** Hide one part (never dispose — v9 TRS rule) + a gore puff. */
  private killPart(name: string): void {
    const m = this.parts[name];
    if (!m || !m.isEnabled) return;
    m.setEnabled(false);
    this.goreRef?.burst(m.getAbsolutePosition());
  }

  protected die(): void {
    for (const n of Object.keys(this.parts)) {
      this.parts[n].setEnabled(false);
    }
    const p = this.lastHitPoint ?? this.root.position.add(new Vector3(0, 1, 0));
    this.goreRef?.burst(p);
    this.respawnTimer = this.respawnDelay;
    this.notifyDeath();
  }

  /** Re-erect with full parts (same station — it's a range, not a raid). */
  respawn(): void {
    this.health = this.maxHealth;
    this.resetDeath();
    this.partHits = {};
    this.partsLost = 0;
    for (const n of Object.keys(this.parts)) {
      this.parts[n].setEnabled(true);
    }
    this.respawnTimer = 0;
  }

  update(dt: number): void {
    if (this.isDead && this.respawnTimer > 0) {
      this.respawnTimer -= dt;
      if (this.respawnTimer <= 0) this.respawn();
    }
  }

  dispose(): void {
    this.goreRef = null;
    super.dispose();
  }
}
