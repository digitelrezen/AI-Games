import { Vector3 } from '@babylonjs/core';
import { EventBus, GameEvents } from '../events/EventBus';
import { GameConfig, TeamId } from '../game/GameConfig';
import type { Actor } from '../entities/actors/Actor';
import { GameMode, type ModeContext } from './GameMode';
import { TdmMode } from './TdmMode';

/**
 * Mode manager (task 8): owns the PvP mode lifecycle. The dev console's
 * `mode <tdm|ctf|tpc|pve>` drives it; a menu screen will later (task 15+).
 *
 * Team setup lives HERE, not in the mode modules: entering PvP resets
 * both teams (full HP, whole bodies, teleport to the spawn pads, respawn
 * instead of down/revive); leaving PvP restores the PvE death model and
 * parks the blue bot team (in PvE the only enemies are the dummies).
 */
export class ModeManager {
  /** The live mode (null = pure PvE). */
  mode: GameMode | null = null;

  private ctx: ModeContext;
  private redProvider: () => Actor[];
  private blueProvider: () => Actor[];
  private spawns: Record<TeamId, Vector3>;
  /** Wake/park the bot team's squad with the mode (its active flag gates
   *  bot updates — a parked squad never ticks). */
  private onModeChange: ((active: boolean) => void) | null = null;

  constructor(
    eventBus: EventBus,
    redProvider: () => Actor[],
    blueProvider: () => Actor[],
    spawns: Record<TeamId, Vector3>,
    onModeChange?: (active: boolean) => void
  ) {
    this.redProvider = redProvider;
    this.blueProvider = blueProvider;
    this.spawns = spawns;
    this.onModeChange = onModeChange ?? null;
    this.ctx = {
      eventBus,
      team: (id) => (id === 'red' ? this.redProvider() : this.blueProvider()),
      teamSpawns: spawns
    };
    // PvP kills are credited via lastAttacker; the mode decides what
    // scores (TDM: cross-team only — CTF/TPC add their own hooks).
    eventBus.on(GameEvents.ActorDied, (p) => {
      const victim = (p as { actor: Actor }).actor;
      if (victim && victim.pvp && this.mode) this.mode.onActorDied(victim);
    });
    // A mode ending on its own (target score / time limit) clears the
    // manager: teams reset to the PvE model and the bot team re-parks.
    // (The abandoned stop() path sets mode=null first, so this is a no-op
    // there — no double reset.)
    eventBus.on(GameEvents.ModeEnded, (p) => {
      const e = p as { mode: string };
      if (this.mode && this.mode.id === e.mode) {
        this.mode = null;
        for (const a of this.ctx.team('red')) a.setPvp(false);
        for (const a of this.ctx.team('blue')) {
          a.setPvp(false);
          a.setVisible(false);
        }
        this.onModeChange?.(false);
      }
    });
  }

  /** True while any PvP mode is running. */
  get active(): boolean {
    return this.mode !== null;
  }

  /** Start/stop a mode. Returns a human summary for the dev console. */
  setMode(id: string): string {
    const a = id.toLowerCase();
    if (a === 'pve') {
      this.stop();
      return 'back to PvE — down/revive restored, blue team parked';
    }
    if (a === 'tdm') {
      this.start(new TdmMode(this.ctx));
      const t = GameConfig.pvp.tdm;
      return `TDM: first to ${t.targetKills} kills or most at ${t.timeLimit}s`;
    }
    if (a === 'ctf') return 'CTF — placeholder (task 8 step 3: flag entity + carry/return rules)';
    if (a === 'tpc') return 'TPC — placeholder (task 8 step 4: point holds + per-second accrual)';
    return `unknown mode '${id}' — tdm | ctf | tpc | pve`;
  }

  private start(m: GameMode): void {
    this.mode = m;
    for (const a of this.ctx.team('red')) a.setPvp(true, 'red', this.spawns.red);
    for (const a of this.ctx.team('blue')) a.setPvp(true, 'blue', this.spawns.blue);
    this.onModeChange?.(true);
    this.ctx.eventBus.emit(GameEvents.ModeStarted, { mode: m.id });
  }

  /** Stop the mode: restore the PvE death model, hide the blue team. */
  stop(): void {
    if (!this.mode) return;
    const id = this.mode.id;
    this.mode = null;
    for (const a of this.ctx.team('red')) a.setPvp(false);
    for (const a of this.ctx.team('blue')) {
      a.setPvp(false);
      a.setVisible(false);
    }
    this.onModeChange?.(false);
    this.ctx.eventBus.emit(GameEvents.ModeEnded, { mode: id, winner: null, abandoned: true });
  }

  update(dt: number): void {
    this.mode?.update(dt);
  }
}
