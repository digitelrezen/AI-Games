import { GameConfig } from '../game/GameConfig';
import type { PlayerProfile } from './PlayerProfile';
import type { PlayerStats } from './PlayerStats';
import type { EventBus } from '../events/EventBus';
import { GameEvents } from '../events/EventBus';

/**
 * Leveling (task 11 — "character keeps evolving as the player progresses",
 * goal 16; endless, no max level — goal 23).
 *
 * XP sources (all through addXp): kills (scaled by enemy tier), wave
 * completion bonuses, loot pickups. The curve is LINEAR and open:
 * level n -> n+1 costs xpBase + (n-1)*xpStep, so the grind stays readable
 * and never terminates.
 *
 * Persistence: the profile is the persistence unit (decision) — level,
 * xp and skill points live on it and are updated live here (Game throttles
 * the actual localStorage save). Level-UP REWARDS are stat modifiers
 * (GameConfig.leveling.levelUp, per level): the Game re-applies them onto
 * the player's PlayerStats through refreshPlayerMods, so leveling up while
 * fighting immediately raises the player's effective maxHp/speed/damage.
 * Skill points are BANKED here; the spend screen (skill tree) lands with
 * task 15 — points earned in earlier tasks are already in the profile.
 */
export class LevelSystem {
  level = 1;
  xp = 0;
  skillPoints = 0;

  private profile: PlayerProfile | null = null;
  private stats: PlayerStats;
  private bus: EventBus;

  /** Called on every level up (Game re-applies the stat modifiers + maxHp). */
  onLevelUp: ((level: number, skillPoints: number) => void) | null = null;

  constructor(stats: PlayerStats, bus: EventBus) {
    this.stats = stats;
    this.bus = bus;
  }

  /** Bind a profile (run start): the run starts from the persisted level. */
  bind(profile: PlayerProfile): void {
    this.profile = profile;
    this.level = Math.max(1, profile.level);
    this.xp = Math.max(0, profile.xp);
    this.skillPoints = Math.max(0, profile.skillPoints);
  }

  /** XP needed to go from `level` to `level + 1` (open linear curve). */
  xpNeeded(level: number): number {
    const c = GameConfig.leveling;
    return c.xpBase + (Math.max(1, level) - 1) * c.xpStep;
  }

  /** Fraction of the current level's XP bar filled (0..1, HUD). */
  get progress(): number {
    const need = this.xpNeeded(this.level);
    return need > 0 ? Math.min(1, this.xp / need) : 0;
  }

  /**
   * Add XP (any source). Levels up as many times as earned — a boss kill
   * over a low level can jump several levels at once. Mirrors every change
   * into the profile live (Game persists on its throttle).
   */
  addXp(amount: number): void {
    if (amount <= 0) return;
    this.xp += amount;
    let leveled = false;
    while (this.xp >= this.xpNeeded(this.level)) {
      this.xp -= this.xpNeeded(this.level);
      this.level += 1;
      this.skillPoints += GameConfig.leveling.skillPointsPerLevel;
      leveled = true;
    }
    if (this.profile) {
      this.profile.level = this.level;
      this.profile.xp = this.xp;
      this.profile.skillPoints = this.skillPoints;
    }
    if (leveled) {
      this.bus.emit(GameEvents.LevelUp, { level: this.level, skillPoints: this.skillPoints });
      if (this.onLevelUp) this.onLevelUp(this.level, this.skillPoints);
    }
  }

  /**
   * Apply the level's stat bonuses to a stats layer as ADDITIVE modifiers
   * (damage is the fractional multiplier). Call AFTER clearModifiers —
   * the Game owns the ordering (level mods first, inventory mods after).
   * The bonus is (level - 1) * per-level value: level 1 is the bare
   * class preset, exactly as before leveling existed.
   */
  applyLevelMods(stats: PlayerStats): void {
    const bonus = GameConfig.leveling.levelUp;
    const n = Math.max(0, this.level - 1);
    if (n === 0) return;
    stats.addModifier('maxHp', bonus.maxHp * n);
    stats.addModifier('walkSpeed', bonus.walkSpeed * n);
    stats.addModifier('sprintSpeed', bonus.sprintSpeed * n);
    stats.addModifier('damage', bonus.damage * n);
  }

  /** One-line readout (console `level`). */
  summary(): string {
    return `lvl ${this.level} · ${this.xp}/${this.xpNeeded(this.level)} xp · ${this.skillPoints} skill point(s)`;
  }
}
