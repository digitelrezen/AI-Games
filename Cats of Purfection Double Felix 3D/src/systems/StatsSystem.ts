/**
 * Per-run statistics (0.2.0). Reset on run start/restart; fed by the
 * damage pipeline, weapons, loot and spawner. Feeds the run-over screen
 * and the dev panel readout.
 */
export class StatsSystem {
  shotsFired = 0;
  hits = 0;
  kills = 0;
  damageDealt = 0;
  damageTaken = 0;
  livesLost = 0;
  pickups = 0;
  timeAlive = 0;

  /** Advance the run clock (call only while the run is live). */
  update(dt: number): void {
    this.timeAlive += dt;
  }

  reset(): void {
    this.shotsFired = 0;
    this.hits = 0;
    this.kills = 0;
    this.damageDealt = 0;
    this.damageTaken = 0;
    this.livesLost = 0;
    this.pickups = 0;
    this.timeAlive = 0;
  }

  get accuracy(): number {
    return this.shotsFired > 0 ? this.hits / this.shotsFired : 0;
  }

  /** mm:ss format for the run clock. */
  get timeString(): string {
    const t = Math.floor(this.timeAlive);
    const m = Math.floor(t / 60);
    const s = t % 60;
    return `${m}:${s.toString().padStart(2, '0')}`;
  }

  snapshot(): Record<string, number | string> {
    return {
      timeAlive: this.timeString,
      shotsFired: this.shotsFired,
      hits: this.hits,
      accuracy: +this.accuracy.toFixed(3),
      kills: this.kills,
      damageDealt: this.damageDealt,
      damageTaken: this.damageTaken,
      livesLost: this.livesLost,
      pickups: this.pickups
    };
  }
}
