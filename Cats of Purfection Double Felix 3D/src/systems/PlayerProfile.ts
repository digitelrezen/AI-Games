import { ClassId, defaultLoadout, normalizeLoadout } from '../game/GameConfig';
import type { Loadout } from '../weapons/WeaponTypes';

/**
 * Player profile — the persistent record of a player's character (task 3).
 *
 * Solo persistence = localStorage (below). Task 14 moves the SAME interfaces
 * to the host server; nothing above this layer should notice the difference.
 * The profile is the anchor for leveling (task 8), mail/vault/vendors
 * (task 11) and player history — those fields are placeholders here and are
 * filled by their owning tasks.
 */
export interface ProfileHistory {
  /** total runs started */
  runs: number;
  kills: number;
  deaths: number;
  damageDealt: number;
  damageTaken: number;
  lootCollected: number;
  /** best kill streak across all runs */
  longestStreak: number;
  /** best single-run score */
  bestRun: number;
}

export interface PlayerProfile {
  /** stable id (p_<base36 timestamp>) */
  id: string;
  name: string;
  classId: ClassId;
  /** leveling lands in task 8 — the character keeps evolving with it */
  level: number;
  xp: number;
  /** Unspent skill points (task 11 banks them; the skill tree — task 15 —
   *  spends them). Old profiles gain 0 via the load() migration. */
  skillPoints: number;
  createdAt: number;
  lastPlayedAt: number;
  /** lifetime aggregates (per-run StatsSystem rolls up here, task 8) */
  history: ProfileHistory;
  /** owned item ids — filled by task 11 (vault/bank) */
  vault: string[];
  /** unread mail ids — filled by task 11 (mail) */
  mail: string[];
  /**
   * The player's loadout (task 5, decision 16): which weapon id fills each
   * role slot. Owned by the profile — the LAST loadout is remembered across
   * runs. Seeded from the class preset for fresh profiles; the creation
   * screen lets the player tune it before launch.
   */
  loadout: Loadout;
  /**
   * The player's skin pack (task 6, decision 15): an asset id from the
   * generated asset index (`public/assets/models/<id>/manifest.json`), or
   * undefined/`'none'` for the base procedural cat. Remembered across runs.
   */
  skin?: string;
}

const STORAGE_KEY = 'cop_profile_v1';

export class ProfileStore {
  /** Load the active profile (solo = one profile per browser for now). */
  static load(): PlayerProfile | null {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const p = JSON.parse(raw) as PlayerProfile;
      // Shape guard (2026-12-05): a PARTIALLY written / corrupted profile
      // (JSON parses fine but fields are missing) must never reach
      // beginRun — `history.runs += 1` on a missing history throws and
      // leaves a BLANK page, which the user reads as "the window closed".
      // Treat a malformed shape exactly like no profile: the creation
      // screen builds a fresh one.
      if (typeof p.name !== 'string' || !p.history || typeof p.history.runs !== 'number') {
        return null;
      }
      // Migration (task 5): pre-loadout profiles gain the class default.
      // Migration (2026-12-03 rack rework): pre-rack loadouts (plain weapon
      // ids per role) gain a 4-slot stash; one migrator handles both.
      // Migration (task 11): pre-leveling profiles gain 0 skill points.
      p.skillPoints = p.skillPoints ?? 0;
      p.loadout = normalizeLoadout(p.loadout, p.classId);
      return p;
    } catch {
      return null;
    }
  }

  /** Persist the profile (stamps lastPlayedAt). */
  static save(profile: PlayerProfile): void {
    profile.lastPlayedAt = Date.now();
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
    } catch {
      // storage full/blocked — solo mode, non-fatal
    }
  }

  /** Wipe the active profile (dev panel / "new character"). */
  static clear(): void {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
  }

  /** Fresh level-1 profile with zeroed history. */
  static newProfile(name: string, classId: ClassId, loadout?: Loadout, skin?: string): PlayerProfile {
    return {
      id: `p_${Date.now().toString(36)}`,
      name: name.trim(),
      classId,
      level: 1,
      xp: 0,
      skillPoints: 0,
      createdAt: Date.now(),
      lastPlayedAt: Date.now(),
      skin,
      history: {
        runs: 0,
        kills: 0,
        deaths: 0,
        damageDealt: 0,
        damageTaken: 0,
        lootCollected: 0,
        longestStreak: 0,
        bestRun: 0
      },
      vault: [],
      mail: [],
      loadout: loadout ? { ...loadout } : defaultLoadout(classId)
    };
  }
}
