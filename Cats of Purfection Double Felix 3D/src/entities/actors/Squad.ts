import { Scene, Vector3 } from '@babylonjs/core';
import { EventBus, GameEvents } from '../../events/EventBus';
import { ColliderBox } from '../../maps/MapBase';
import { ClassId, GameConfig, TeamId } from '../../game/GameConfig';
import type { Combatant } from '../Combatant';
import type { GoreSystem } from '../../effects/gore/GoreSystem';
import { Actor } from './Actor';

/** Squad options (task 8): the same squad works as the player's PvE crew
 *  (slot 0 = human, bots fill the rest) or as a bots-only team in PvP. */
export interface SquadOptions {
  /** Team tag (PvP). Default 'red' — the PvE squad. */
  team?: TeamId;
  /** false = bots-only team (the blue squad in PvP). Default true. */
  withPlayer?: boolean;
  /** Slot count when withPlayer=false. Default GameConfig.pvp.teamSize. */
  size?: number;
}

/**
 * Squad (task 4 — decision 14, goal 24): the PvE session is ALWAYS
 * `squadSize` actors with no class-combo rules ("all 3 titans is ok").
 *
 * Slot 0 is the human player; the remaining slots are filled with cat
 * bot allies when playing solo. Task 8: a squad with `withPlayer: false`
 * is a pure bot team — it anchors on a provider (its lead bot / team
 * spawn) and fills every slot with bots.
 *
 * Bots draw a random class; the class set as `coop.reviveClass`
 * (placeholder: titan) gets the 'revive' capability — the "certain
 * ones" (user 2026-12-02) that can revive other members. Revive is
 * PvE-only — PvP death is death (task 8).
 */
export class Squad {
  /** Slot 0 = player (when withPlayer); the rest are bots once fill() runs. */
  readonly slots: (Actor | null)[] = [];
  player: Actor | null = null;
  /** Team tag (task 8). */
  readonly team: TeamId;
  /** false = bots-only team (task 8 PvP). */
  readonly withPlayer: boolean;
  /** Whether this squad's bots run at all (the enemy team parks in PvE). */
  private active = true;

  private scene: Scene;
  private eventBus: EventBus;
  private canvas: HTMLCanvasElement;
  private colliders: ColliderBox[];
  private enemiesProvider: () => Combatant[] = () => [];
  /** Bot-team follow anchor (its lead bot's position, else the team spawn). */
  private anchorProvider: () => Vector3 | null = () => null;
  private usedNames: string[] = [];
  /** Smoothed travel direction (for the mid-run rejoin point). */
  private travelDir: Vector3;
  private lastAnchorPos = new Vector3();
  private hasLastAnchor = false;

  constructor(
    scene: Scene,
    eventBus: EventBus,
    canvas: HTMLCanvasElement,
    colliders: ColliderBox[],
    private gore: GoreSystem,
    opts: SquadOptions = {}
  ) {
    this.scene = scene;
    this.eventBus = eventBus;
    this.canvas = canvas;
    this.colliders = colliders;
    this.travelDir = new Vector3(0, 0, 1); // away from the arena center at spawn
    this.team = opts.team ?? 'red';
    this.withPlayer = opts.withPlayer ?? true;
    const n = this.withPlayer ? GameConfig.coop.squadSize : (opts.size ?? GameConfig.pvp.teamSize);
    for (let i = 0; i < n; i++) this.slots.push(null);
  }

  setPlayer(p: Actor): void {
    this.slots[0] = p;
    this.player = p;
    this.lastAnchorPos.copyFrom(p.controller.position);
    this.hasLastAnchor = true;
  }

  /** Live target list (Game wires it: PvE = the dummy pool, PvP = the
   *  enemy team's actors — both satisfy Combatant). */
  setEnemiesProvider(fn: () => Combatant[]): void {
    this.enemiesProvider = fn;
  }

  /** Follow anchor for a bots-only team (its lead bot, else the spawn). */
  setAnchor(fn: () => Vector3 | null): void {
    this.anchorProvider = fn;
  }

  /** Park/wake the squad's bots (the enemy team hides during PvE). */
  setActive(on: boolean): void {
    this.active = on;
    for (const a of this.actors()) {
      if (!a.isPlayer) a.setVisible(on);
    }
  }

  /** The first bot — the follow anchor of a bots-only team. */
  leadActor(): Actor | null {
    for (const a of this.slots) {
      if (a && !a.isPlayer) return a;
    }
    return null;
  }

  /** Fill empty slots with bot allies (solo auto-fill — idempotent). */
  fill(): void {
    const cfg = GameConfig.coop;
    const anchor = this.anchorPos();
    for (let i = (this.withPlayer ? 1 : 0); i < this.slots.length; i++) {
      if (this.slots[i]) continue;

      const classIds = Object.keys(GameConfig.classes) as ClassId[];
      const classId = classIds[Math.floor(Math.random() * classIds.length)];
      const name = this.takeName();
      const formation = this.withPlayer ? (cfg.formation[i] ?? { x: 0, z: 0 }) : this.botFormation(i);
      const spawn = anchor.clone();
      spawn.x += formation.x;
      spawn.z += formation.z;

      const capabilities: string[] = [];
      if (this.withPlayer && classId === cfg.reviveClass) capabilities.push('revive');

      const bot = new Actor(this.scene, this.eventBus, this.canvas, this.colliders, spawn, {
        name,
        classId,
        isPlayer: false,
        team: this.team,
        formationOffset: formation,
        capabilities,
        gore: this.gore
      });
      bot.setRespawnAnchor(anchor);

      // Wire the brain's live context now that the squad exists.
      bot.brain?.setContext({
        player: () => this.player ?? this.leadActor(),
        enemies: () => this.enemiesProvider(),
        allies: () => this.actors(),
        rejoinPoint: (downedPos) => this.rejoinPoint(downedPos)
      });

      this.slots[i] = bot;
    }
    this.eventBus.emit(GameEvents.SquadFormed, { size: this.slots.length, alive: this.aliveCount() });
  }

  /** Bots-only teams spread around the anchor in a loose ring. */
  private botFormation(i: number): { x: number; z: number } {
    const a = (i / Math.max(1, this.slots.length)) * Math.PI * 2;
    return { x: Math.cos(a) * 2.5, z: Math.sin(a) * 2.5 };
  }

  private anchorPos(): Vector3 {
    if (this.withPlayer) {
      if (this.player) return this.player.controller.position.clone();
      return this.hasLastAnchor ? this.lastAnchorPos.clone() : new Vector3();
    }
    const p = this.anchorProvider();
    return p ? p.clone() : this.hasLastAnchor ? this.lastAnchorPos.clone() : new Vector3();
  }

  /**
   * Mid-run rejoin point (task 4 — user 2026-12-02): "they just spawn
   * back a ways and have to run to you" — the anchor offset by recent
   * travel, clamped to stay inside the arena.
   */
  private rejoinPoint(downedPos: Vector3): Vector3 {
    const anchor = this.anchorPos();
    if (!this.hasLastAnchor) return anchor.clone();
    const behind = this.travelDir.clone().scale(3);
    const p = anchor.clone().subtract(behind);
    // v8 has no Vector3.ClampToBoundingBox — clamp x/z by hand.
    const half = GameConfig.arena.size / 2;
    p.x = Math.min(half, Math.max(-half, p.x));
    p.z = Math.min(half, Math.max(-half, p.z));
    return p;
  }

  /**
   * Tick the squad. With a player: anchor = the player (bots follow).
   * Bots-only teams (task 8): anchor = the anchor provider (lead bot or
   * spawn) — the squad coheres around whoever is leading.
   */
  update(dt: number): void {
    if (!this.active) return;
    if (this.withPlayer && !this.player) return;
    const anchor = this.withPlayer ? this.player!.controller.position : this.anchorProvider();
    if (anchor) {
      if (this.hasLastAnchor) {
        const d = anchor.clone().subtract(this.lastAnchorPos);
        if (d.lengthSquared() > 1e-5) {
          this.travelDir.addInPlace(d.normalize().scale(0.15));
          if (this.travelDir.lengthSquared() > 1e-9) this.travelDir.normalize();
        }
      }
      this.lastAnchorPos.copyFrom(anchor);
      this.hasLastAnchor = true;
    }
    for (const a of this.slots) {
      if (a && !a.isPlayer) {
        if (this.withPlayer) a.setRespawnAnchor(anchor ? anchor.clone() : this.lastAnchorPos);
        a.update(dt);
      }
    }
  }

  actors(): Actor[] {
    return this.slots.filter((a): a is Actor => a !== null);
  }

  aliveCount(): number {
    return this.actors().filter((a) => !a.isDead).length;
  }

  /** First named bot (dev `killbot`). */
  killFirstBot(): Actor | null {
    return this.slots.find((a) => a && !a.isPlayer) ?? null;
  }

  /** Dispose the bot slots only — slot 0 (the player) stays (2026-12-03:
   *  the `bots off` toggle and run cleanup must not touch the player). */
  clearBots(): void {
    for (let i = 0; i < this.slots.length; i++) {
      const a = this.slots[i];
      if (a && !a.isPlayer) a.dispose();
      this.slots[i] = null;
    }
    this.hasLastAnchor = false;
  }

  dispose(): void {
    for (const a of this.actors()) a.dispose();
    this.slots.length = 0;
    this.hasLastAnchor = false;
  }

  private takeName(): string {
    // Separate pools per team so the two squads never show duplicate
    // names on the radar / dev list (task 8).
    const names = this.withPlayer
      ? ['Whisker', 'Talon', 'Mist', 'Ash', 'Jinx', 'Pixel', 'Biscuit', 'Ranger', 'Vex', 'Nimbus']
      : ['Blaze', 'Onyx', 'Frost', 'Rune', 'Spike', 'Nova', 'Echo', 'Jolt', 'Dusk', 'Fang'];
    for (const n of names) {
      if (!this.usedNames.includes(n)) {
        this.usedNames.push(n);
        return n;
      }
    }
    const n = `Cat${this.slots.length}`;
    this.usedNames.push(n);
    return n;
  }
}
