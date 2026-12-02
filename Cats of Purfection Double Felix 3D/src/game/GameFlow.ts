/**
 * Run state machine (0.2.0): boot → playing ⇄ respawning → runover.
 * The Game orchestrates transitions; player input, weapons and enemies only
 * run while `canPlay()` is true.
 */
export type GameState = 'boot' | 'playing' | 'respawning' | 'runover';

export class GameFlow {
  state: GameState = 'boot';
  respawnTimer = 0;
  /** Seconds the player waits out between lives. */
  readonly respawnDuration = 3.0;
  /** Brief invulnerability after respawn so the player isn't instakilled. */
  private invulnTimer = 0;
  /** Invulnerability window after respawn (seconds). */
  readonly invulnDuration = 2.0;

  /** Called on every consumed life (stats, sfx, HUD). */
  onLifeLost?: () => void;
  /** Called when the last life is spent. */
  onRunOver?: () => void;

  /** Start (or restart) a run. */
  start(): void {
    this.state = 'playing';
    this.respawnTimer = 0;
    this.invulnTimer = 0;
  }

  canPlay(): boolean {
    return this.state === 'playing';
  }

  /** Player hit 0 HP. `livesLeft` is the count AFTER this life was consumed. */
  playerDied(livesLeft: number): 'respawn' | 'runover' {
    if (this.state === 'runover') return 'runover';
    if (livesLeft <= 0) {
      this.state = 'runover';
      this.onRunOver?.();
      return 'runover';
    }
    this.state = 'respawning';
    this.respawnTimer = this.respawnDuration;
    this.invulnTimer = this.respawnDuration + this.invulnDuration;
    this.onLifeLost?.();
    return 'respawn';
  }

  /** Advance timers. Returns true on the frame the respawn completes. */
  update(dt: number): boolean {
    if (this.invulnTimer > 0) this.invulnTimer -= dt;
    if (this.state !== 'respawning') return false;
    this.respawnTimer -= dt;
    if (this.respawnTimer <= 0) {
      this.respawnTimer = 0;
      this.state = 'playing';
      return true;
    }
    return false;
  }

  isInvulnerable(): boolean {
    return this.invulnTimer > 0;
  }
}
