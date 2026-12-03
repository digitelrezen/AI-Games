import { Vector3 } from '@babylonjs/core';
import { EventBus, GameEvents } from '../events/EventBus';
import { TeamId } from '../game/GameConfig';
import type { Actor } from '../entities/actors/Actor';

/**
 * A live PvP mode (task 8): TDM, CTF and Team Point Control are each a
 * separate rules module (user 2026-12-03: "it should have a pvp mode..
 * Team Death Match, Capture the Flag, and Team Point Control" — the
 * game is mainly PvE-focused; the modes are its PvP side).
 *
 * A mode only knows its own scoring / win rules. Team setup (teleport
 * to the spawn pads, full-HP reset, down/revive vs respawn switching)
 * lives in ModeManager, so the modes stay thin and the bot pipeline
 * (BotBrain/BotHitscan, task 8 step 1) is shared unchanged.
 */
export interface ModeContext {
  eventBus: EventBus;
  /** Actors on a team (red = player + squad, blue = bot squad). */
  team: (id: TeamId) => Actor[];
  /** Team spawn pads (map-provided). */
  teamSpawns: Record<TeamId, Vector3>;
}

/** A mode's scoreboard line (HUD + future dev panel). */
export interface ModeScore {
  label: string;
  red: number;
  blue: number;
}

export abstract class GameMode {
  /** Command key ('tdm' | 'ctf' | 'tpc') — matches the dev `mode` command. */
  abstract id: string;
  /** Human name for the HUD banner. */
  abstract displayName: string;
  /** What the two scoreboard numbers mean (KILLS / CAPTURES / POINTS). */
  abstract scoreLabel: string;

  protected ctx: ModeContext;
  protected time = 0;
  private ended = false;

  constructor(ctx: ModeContext) {
    this.ctx = ctx;
    this.onReset();
  }

  /** Called on mode start — zero the score. */
  protected abstract onReset(): void;

  /** An actor on either team died (PvP death only — the manager checks
   *  `victim.pvp` before calling in). Credits the kill to the killer's
   *  team; the subclass decides what a cross-team kill is worth. */
  onActorDied(victim: Actor): void {
    const killer = victim.lastAttacker;
    if (!killer) return;
    if (killer.team && killer.team !== victim.team) this.onKill(killer, victim);
  }

  /** A cross-team kill (only fires when killer.team !== victim.team). */
  protected abstract onKill(killer: Actor, victim: Actor): void;

  /** Per-frame rules tick (score accrual, win checks). */
  protected abstract onTick(dt: number): void;

  update(dt: number): void {
    if (this.ended) return;
    this.time += dt;
    this.onTick(dt);
  }

  get isEnded(): boolean {
    return this.ended;
  }

  abstract score(): ModeScore;

  /** Win the mode — emits ModeEnded with the winner ('draw' for a tie). */
  protected end(winner: TeamId | 'draw'): void {
    if (this.ended) return;
    this.ended = true;
    this.ctx.eventBus.emit(GameEvents.ModeEnded, { mode: this.id, winner });
  }
}
