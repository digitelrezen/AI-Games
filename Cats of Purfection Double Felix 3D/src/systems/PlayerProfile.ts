import { ClassId } from '../game/GameConfig';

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
  createdAt: number;
  lastPlayedAt: number;
  /** lifetime aggregates (per-run StatsSystem rolls up here, task 8) */
  history: ProfileHistory;
  /** owned item ids — filled by task 11 (vault/bank) */
  vault: string[];
  /** unread mail ids — filled by task 11 (mail) */
  mail: string[];
}

const STORAGE_KEY = 'cop_profile_v1';

export class ProfileStore {
  /** Load the active profile (solo = one profile per browser for now). */
  static load(): PlayerProfile | null {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? (JSON.parse(raw) as PlayerProfile) : null;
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
  static newProfile(name: string, classId: ClassId): PlayerProfile {
    return {
      id: `p_${Date.now().toString(36)}`,
      name: name.trim(),
      classId,
      level: 1,
      xp: 0,
      createdAt: Date.now(),
      lastPlayedAt: Date.now(),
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
      mail: []
    };
  }
}
