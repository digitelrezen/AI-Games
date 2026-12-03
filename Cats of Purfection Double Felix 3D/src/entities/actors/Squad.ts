import { Scene, Vector3 } from '@babylonjs/core';
import { EventBus, GameEvents } from '../../events/EventBus';
import { ColliderBox } from '../../maps/MapBase';
import { ClassId, GameConfig } from '../../game/GameConfig';
import type { EnemyBase } from '../enemies/EnemyBase';
import type { GoreSystem } from '../../effects/gore/GoreSystem';
import { Actor } from './Actor';

/**
 * Squad (task 4 — decision 14, goal 24): the PvE session is ALWAYS
 * `squadSize` actors with no class-combo rules ("all 3 titans is ok").
 *
 * Slot 0 is the human player; the remaining slots are filled with cat bot
 * allies when playing solo. When task 17 (server) lands, networked humans
 * fill the slots the bots fill today — the rest of the game is agnostic.
 *
 * Bots draw a random class; the class set as `coop.reviveClass` (placeholder:
 * titan) gets the 'revive' capability — the "certain ones" (user 2026-12-02)
 * that can revive other members.
 */
export class Squad {
  /** Slot 0 = player; the rest are bots once fill() runs. */
  readonly slots: (Actor | null)[] = [];
  player: Actor | null = null;

  private scene: Scene;
  private eventBus: EventBus;
  private canvas: HTMLCanvasElement;
  private colliders: ColliderBox[];
  private enemiesProvider: () => EnemyBase[] = () => [];
  private usedNames: string[] = [];
  /** Smoothed squad travel direction (for the mid-run rejoin point). */
  private travelDir: Vector3;
  private lastPlayerPos = new Vector3();
  private hasLastPos = false;

  constructor(scene: Scene, eventBus: EventBus, canvas: HTMLCanvasElement, colliders: ColliderBox[], private gore: GoreSystem) {
    this.scene = scene;
    this.eventBus = eventBus;
    this.canvas = canvas;
    this.colliders = colliders;
    this.travelDir = new Vector3(0, 0, 1); // away from the arena center at spawn
    const n = GameConfig.coop.squadSize;
    for (let i = 0; i < n; i++) this.slots.push(null);
  }

  setPlayer(p: Actor): void {
    this.slots[0] = p;
    this.player = p;
    this.lastPlayerPos.copyFrom(p.controller.position);
    this.hasLastPos = true;
  }

  /** Live enemy list (Game wires it: the dummy pool, later the spawner). */
  setEnemiesProvider(fn: () => EnemyBase[]): void {
    this.enemiesProvider = fn;
  }

  /** Fill empty slots with bot allies (solo auto-fill — idempotent). */
  fill(): void {
    const cfg = GameConfig.coop;
    const playerPos = (this.player?.controller.position ?? (this.hasLastPos ? this.lastPlayerPos : undefined))?.clone() ?? new Vector3();
    for (let i = 1; i < this.slots.length; i++) {
      if (this.slots[i]) continue;

      const classIds = Object.keys(GameConfig.classes) as ClassId[];
      const classId = classIds[Math.floor(Math.random() * classIds.length)];
      const name = this.takeName();
      const formation = cfg.formation[i] ?? { x: 0, z: 0 };
      const spawn = playerPos.clone();
      spawn.x += formation.x;
      spawn.z += formation.z;

      const capabilities: string[] = [];
      if (classId === cfg.reviveClass) capabilities.push('revive');

      const bot = new Actor(this.scene, this.eventBus, this.canvas, this.colliders, spawn, {
        name,
        classId,
        isPlayer: false,
        formationOffset: formation,
        capabilities,
        gore: this.gore
      });
      bot.setRespawnAnchor(playerPos);

      // Wire the brain's live context now that the squad exists.
      bot.brain?.setContext({
        player: () => this.player,
        enemies: () => this.enemiesProvider(),
        allies: () => this.actors(),
        rejoinPoint: (downedPos) => this.rejoinPoint(downedPos)
      });

      this.slots[i] = bot;
    }
    this.eventBus.emit(GameEvents.SquadFormed, { size: this.slots.length, alive: this.aliveCount() });
  }

  /** Unique bot name from the pool (cycles with a number when exhausted). */
  private takeName(): string {
    const pool = GameConfig.coop.botNames;
    const free = pool.find((n) => !this.usedNames.includes(n));
    const name = free ?? `${pool[this.usedNames.length % pool.length]} ${this.usedNames.length + 1}`;
    this.usedNames.push(name);
    return name;
  }

  /**
   * Mid-run rejoin point (user 2026-12-02): a teammate reviving a downed
   * ally "just spawns back a ways and has to run to you" — rejoinDistance
   * BEHIND the ally along the squad's smoothed travel direction, at eye
   * height. In co-op (task 17) a joining/returning human spawns here too.
   */
  rejoinPoint(downedPos: Vector3): Vector3 {
    const p = downedPos.clone().subtract(this.travelDir.scale(GameConfig.coop.rejoinDistance));
    p.y = GameConfig.player.eyeHeight;
    return p;
  }

  update(dt: number): void {
    const p = this.player;
    if (!p) return;
    const pos = p.controller.position;

    // Smoothed travel direction (for the rejoin point).
    if (this.hasLastPos) {
      const d = pos.clone().subtract(this.lastPlayerPos);
      if (d.lengthSquared() > 1e-5) {
        this.travelDir.addInPlace(d.normalize().scale(0.15));
        if (this.travelDir.lengthSquared() > 1e-9) this.travelDir.normalize();
      }
    }
    this.lastPlayerPos.copyFrom(pos);
    this.hasLastPos = true;

    // The player is updated by the Game; the squad updates its bots.
    for (const a of this.slots) {
      if (a && !a.isPlayer) {
        a.setRespawnAnchor(pos.clone());
        a.update(dt);
      }
    }
  }

  /** All filled members (player first). */
  actors(): Actor[] {
    return this.slots.filter((a): a is Actor => a !== null);
  }

  /** Members not downed/dead. */
  aliveCount(): number {
    return this.actors().filter((a) => !a.isOutOfAction).length;
  }

  /** Test hook: down the first actionable bot (exercises bot respawn). */
  killFirstBot(): Actor | null {
    for (const a of this.slots) {
      if (a && !a.isPlayer && !a.isOutOfAction) {
        a.takeDamage(a.maxHp + 1);
        return a;
      }
    }
    return null;
  }

  /** Bots only — the Game disposes the player itself. */
  dispose(): void {
    for (const a of this.slots) {
      if (a && !a.isPlayer) a.dispose();
    }
    this.slots.length = 0;
    this.usedNames = [];
  }
}
