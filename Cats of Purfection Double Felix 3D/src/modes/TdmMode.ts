import { GameEvents } from '../events/EventBus';
import { GameConfig } from '../game/GameConfig';
import type { Actor } from '../entities/actors/Actor';
import { GameMode, type ModeContext, type ModeScore } from './GameMode';

/**
 * Team Deathmatch — the FIRST PvP mode (task 8 step 2, the reference
 * pipeline: mode module → team setup → shared bot combat → team-spawn
 * respawn). First team to `tdm.targetKills` wins; at the time limit
 * the team with the most kills takes it (a tie is a draw).
 *
 * CTF and TPC (steps 3–4) extend the same base with flag / point
 * rules; their scoring replaces the plain kill tally.
 */
export class TdmMode extends GameMode {
  readonly id = 'tdm';
  readonly displayName = 'Team Deathmatch';
  readonly scoreLabel = 'KILLS';

  private red = 0;
  private blue = 0;

  constructor(ctx: ModeContext) {
    super(ctx);
  }

  protected onReset(): void {
    this.red = 0;
    this.blue = 0;
  }

  protected onKill(killer: Actor): void {
    if (killer.team === 'red') this.red += 1;
    else this.blue += 1;
    this.ctx.eventBus.emit(GameEvents.ScoreUpdated, { mode: this.id, ...this.score() });
  }

  protected onTick(): void {
    const cfg = GameConfig.pvp.tdm;
    if (this.red >= cfg.targetKills) this.end('red');
    else if (this.blue >= cfg.targetKills) this.end('blue');
    else if (this.time >= cfg.timeLimit) {
      this.end(this.red === this.blue ? 'draw' : this.red > this.blue ? 'red' : 'blue');
    }
  }

  score(): ModeScore {
    return { label: this.scoreLabel, red: this.red, blue: this.blue };
  }
}
