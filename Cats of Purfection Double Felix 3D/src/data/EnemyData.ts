import { TIERS, type EnemyDataFile, type EnemyDefinition, type EnemySet } from './EnemyTypes';

/**
 * Enemy data loading + live store (task 10).
 *
 * Sources, in merge order:
 *   1. DEFAULT_DEFINITIONS — the four shipped tier examples (always
 *      available, even if the fetch fails).
 *   2. /assets/enemies/*.json — data files the BUILDER writes (Decision 17:
 *      the builder writes data, never code). The browser can't write into
 *      the user's repo, so saving generates a downloadable .json that the
 *      user drops into public/assets/enemies/; on the next load the file is
 *      fetched and merged. Files OVERRIDE same-id defaults and can add new
 *      ids/sets freely.
 *   3. In-session saves (builder "SAVE" while playing) — merged live into
 *      the store so the new enemy is spawnable immediately; persistence is
 *      the downloaded file.
 */

/** The four shipped tier examples — one per tier, escalating kits. */
export const DEFAULT_DEFINITIONS: EnemyDefinition[] = [
  {
    id: 'scrapper',
    name: 'Scrap Cat',
    tier: 'trash',
    model: 'biped',
    scale: TIERS.trash.scale,
    stats: { maxHp: 70, speed: 2.6, aggroRange: 12, deaggroRange: 20, wanderRadius: 8 },
    attacks: [{ kind: 'melee', range: 1.6, windup: 0.35, cooldown: 0.9, damage: 14 }],
    description: 'Cheap scavenger cat — fast claws, paper armor. Spawns in packs.'
  },
  {
    id: 'blitzhound',
    name: 'Blitz Hound',
    tier: 'champion',
    model: 'biped',
    scale: TIERS.champion.scale,
    stats: { maxHp: 200, speed: 3.6, aggroRange: 16, deaggroRange: 28, wanderRadius: 10 },
    attacks: [
      { kind: 'melee', range: 1.7, windup: 0.3, cooldown: 0.8, damage: 24 },
      { kind: 'charge', range: 14, windup: 0.8, cooldown: 3.0, damage: 40 }
    ],
    description: 'Elite runner — claws up close, then charges across the arena.'
  },
  {
    id: 'furnace_warden',
    name: 'Furnace Warden',
    tier: 'miniboss',
    model: 'biped',
    scale: TIERS.miniboss.scale,
    stats: { maxHp: 550, speed: 2.8, aggroRange: 20, deaggroRange: 34, wanderRadius: 12 },
    attacks: [
      { kind: 'ranged', range: 18, windup: 0.6, cooldown: 1.4, damage: 30 },
      { kind: 'explosive', range: 16, windup: 1.0, cooldown: 4.0, damage: 55 }
    ],
    description: 'Heavy enforcer — keeps distance and throws furnace fire.'
  },
  {
    id: 'the_overclock',
    name: 'The Overclock',
    tier: 'boss',
    model: 'biped',
    scale: TIERS.boss.scale,
    stats: { maxHp: 1600, speed: 2.4, aggroRange: 24, deaggroRange: 999, wanderRadius: 16 },
    attacks: [
      { kind: 'melee', range: 1.9, windup: 0.4, cooldown: 1.0, damage: 30 },
      { kind: 'ranged', range: 20, windup: 0.7, cooldown: 1.6, damage: 40 },
      { kind: 'explosive', range: 18, windup: 1.1, cooldown: 5.0, damage: 70 }
    ],
    description: 'The map climax — a giant overclocked machine cat that never deaggros.'
  }
];

/** Default per-map set (used when no data file defines the map's set). */
export const DEFAULT_SETS: EnemySet[] = [
  {
    mapId: 'TestArena',
    name: 'TestArena default set',
    anchor: [0, 0, -25],
    entries: [
      { defId: 'scrapper', count: 4, spread: 12 },
      { defId: 'blitzhound', count: 2, spread: 14 },
      { defId: 'furnace_warden', count: 1, spread: 0 },
      { defId: 'the_overclock', count: 1, spread: 0 }
    ]
  }
];

/** Where the builder-written data files live (public/ serves at /). */
export const ENEMY_DATA_GLOB = '/assets/enemies/enemies.json';

/**
 * Fetch + parse the builder data file. Returns null (callers fall back to
 * defaults) on any failure — a missing/invalid file must never break boot.
 */
export async function loadEnemyData(): Promise<EnemyDataFile | null> {
  try {
    const res = await fetch(ENEMY_DATA_GLOB, { cache: 'no-store' });
    if (!res.ok) return null;
    const file = (await res.json()) as EnemyDataFile;
    if (!file || !Array.isArray(file.definitions)) return null;
    return file;
  } catch {
    return null;
  }
}

/**
 * Live store for the running game: definitions + per-map sets.
 * Merged defaults + data file + in-session builder saves.
 */
export class EnemyDataStore {
  readonly definitions: Map<string, EnemyDefinition> = new Map();
  readonly sets: Map<string, EnemySet> = new Map();

  constructor(file: EnemyDataFile | null) {
    for (const def of DEFAULT_DEFINITIONS) this.definitions.set(def.id, def);
    for (const set of DEFAULT_SETS) this.sets.set(set.mapId, set);
    if (file) this.mergeFile(file);
  }

  /** Merge a data file: definitions override by id, sets override by mapId. */
  mergeFile(file: EnemyDataFile): void {
    for (const def of file.definitions ?? []) {
      if (def && def.id) this.definitions.set(def.id, def);
    }
    for (const set of file.sets ?? []) {
      if (set && set.mapId) this.sets.set(set.mapId, set);
    }
  }

  getDefinition(id: string): EnemyDefinition | undefined {
    return this.definitions.get(id);
  }

  getSet(mapId: string): EnemySet | undefined {
    return this.sets.get(mapId);
  }

  /** In-session builder save: adds/updates live (persistence = the file). */
  addDefinition(def: EnemyDefinition): void {
    this.definitions.set(def.id, def);
  }

  upsertSet(set: EnemySet): void {
    this.sets.set(set.mapId, set);
  }

  /** All definitions as a data file (the shape the builder downloads). */
  toFile(): EnemyDataFile {
    return {
      definitions: [...this.definitions.values()],
      sets: [...this.sets.values()]
    };
  }

  /** One-line list for the `enemies` console command. */
  listSummary(): string {
    const lines: string[] = [];
    for (const def of this.definitions.values()) {
      const kit = def.attacks.map((a) => `${a.kind}`).join(',');
      lines.push(`${def.id} [${def.tier}] ${def.name} — hp ${def.stats.maxHp}, ${kit || 'no attacks'}`);
    }
    return lines.length > 0 ? lines.join('\n') : 'no enemy definitions loaded';
  }
}
