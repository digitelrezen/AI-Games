import { Scene, Vector3 } from '@babylonjs/core';
import { EventBus, GameEvents } from '../../events/EventBus';
import { ColliderBox } from '../../maps/MapBase';
import { GameConfig } from '../../game/GameConfig';
import { PlayerProfile } from '../../systems/PlayerProfile';
import { Actor } from '../actors/Actor';
import type { GoreSystem } from '../../effects/gore/GoreSystem';

/**
 * The player: an Actor with human input (decision 3 — player ≡ bot).
 *
 * DEATH MODEL (user 2026-12-02 — "nine lives are just a joke"):
 * the player has NO life counter. Lethal damage DOWNS the player in place
 * (input off, avatar falls). Two ways back:
 *   1. A squadmate with the revive capability re-joins — spawning back a
 *      ways behind — runs to them and channels a revive → up ON THE SPOT.
 *   2. The down timer runs out → respawn at the SAFE SPOT
 *      (Actor.respawnPoint — run spawn for now; checkpoints/zones set it
 *      as progress is made, task 13).
 * Any return grants a short invulnerability grace (coop.respawnGrace).
 */
export class Player extends Actor {
  /** Run spawn — the default safe spot. */
  readonly spawnPoint: Vector3;

  constructor(
    scene: Scene,
    eventBus: EventBus,
    canvas: HTMLCanvasElement,
    colliders: ColliderBox[],
    spawnPoint: Vector3,
    gore: GoreSystem
  ) {
    super(scene, eventBus, canvas, colliders, spawnPoint, {
      name: 'guest',
      classId: 'hunter', // placeholder until applyProfile (task 3 flow)
      isPlayer: true,
      gore
    });
    this.spawnPoint = spawnPoint.clone();
    this.respawnPoint.copyFrom(this.spawnPoint);
    void eventBus;
  }

  /**
   * At run start (task 3): the profile becomes the actor identity — name
   * remembered, class preset becomes the stat base, avatar re-tinted.
   * Leveling (task 11) layers modifiers on the same stats object.
   */
  applyProfile(profile: PlayerProfile): void {
    this.name = profile.name;
    this.applyClass(profile.classId);
    this.eventBus.emit(GameEvents.PlayerProfileLoaded, profile);
  }
}
