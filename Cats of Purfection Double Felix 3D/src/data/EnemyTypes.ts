/**
 * Enemy data types (task 10 — the enemy builder).
 *
 * Decision 17: the builder writes DATA, never code. Everything an enemy
 * needs — tier, stats, attacks, spawn set — lives in a plain JSON shape
 * (`EnemyDefinition` / `EnemySet`), loaded from `public/assets/enemies/`.
 * The runtime (`EnemyBuilder` / `EnemyInstance` / `EnemyBrain`) is a fixed
 * engine that interprets these records; adding or tuning an enemy is a
 * data edit, not a code edit.
 */

/** Enemy tier (user spec: "trash, champions, mini bosses, and bosses"). */
export type EnemyTier = 'trash' | 'champion' | 'miniboss' | 'boss';

export interface TierColor {
  body: string;
  dark: string;
  emissive: string;
}

/** Fixed tier presets — the builder pre-fills scale/color from these. */
export interface TierInfo {
  id: EnemyTier;
  name: string;
  /** Base body scale the builder pre-fills (author can override). */
  scale: number;
  color: TierColor;
  blurb: string;
}

export const TIERS: Record<EnemyTier, TierInfo> = {
  trash: {
    id: 'trash',
    name: 'Trash',
    scale: 1.0,
    color: { body: '#8a6d4a', dark: '#3a2f22', emissive: '#ff7b3d' },
    blurb: 'cheap fodder — dies fast, spawns in packs'
  },
  champion: {
    id: 'champion',
    name: 'Champion',
    scale: 1.15,
    color: { body: '#b0762a', dark: '#43300f', emissive: '#ffc83d' },
    blurb: 'elite — tougher, faster, hits harder'
  },
  miniboss: {
    id: 'miniboss',
    name: 'Mini-Boss',
    scale: 1.6,
    color: { body: '#7d4bb8', dark: '#2e1a4a', emissive: '#c05cff' },
    blurb: 'phase-like set pieces — mixed attack kit'
  },
  boss: {
    id: 'boss',
    name: 'Boss',
    scale: 2.4,
    color: { body: '#b83a2e', dark: '#40100b', emissive: '#ff4d2e' },
    blurb: 'map climax — full kit, big body'
  }
};

export const TIER_ORDER: EnemyTier[] = ['trash', 'champion', 'miniboss', 'boss'];

/**
 * How an enemy attacks. All kinds are instant-hitscan deliveries for now
 * (the projectile/charge visuals are the next slice) — `range` gates the
 * delivery, `windup` is the telegraph, `cooldown` is the recovery.
 */
export type AttackKind = 'melee' | 'ranged' | 'charge' | 'explosive';

export interface EnemyAttack {
  kind: AttackKind;
  /** Max delivery distance (m). */
  range: number;
  /** Telegraph time before the hit lands (s). */
  windup: number;
  /** Recovery after the hit (s) — the enemy is vulnerable. */
  cooldown: number;
  damage: number;
}

export const ATTACK_KINDS: AttackKind[] = ['melee', 'ranged', 'charge', 'explosive'];

export interface EnemyStats {
  maxHp: number;
  /** m/s while moving. */
  speed: number;
  /** Start chasing when a target is this close (m). */
  aggroRange: number;
  /** Stop chasing when the target escapes past this (m). */
  deaggroRange: number;
  /** Wander radius around the home (spawn) point (m). */
  wanderRadius: number;
}

/**
 * One authored enemy. `model` is 'biped' (the procedural cyborg-cat body,
 * tinted per tier) or an asset-pack id — skin-pack models are the retarget
 * path: a skinned glTF from a pack replaces the procedural body and v9
 * animation retargeting drives it (documented, next slice).
 */
export interface EnemyDefinition {
  id: string;
  name: string;
  tier: EnemyTier;
  model: string;
  scale: number;
  /** Optional tint override (defaults to the tier color). */
  color?: TierColor;
  stats: EnemyStats;
  attacks: EnemyAttack[];
  description?: string;
}

/** One entry of a per-map enemy set. */
export interface EnemySpawnEntry {
  defId: string;
  count: number;
  /** Spread radius (m) around the spawn anchor for `count` units. */
  spread: number;
}

/**
 * The enemy set for one map (user: "these i can tweak and keep adding for
 * each different map, more and more"). Task 11's spawner walks these;
 * task 10's builder authors them.
 */
export interface EnemySet {
  mapId: string;
  name: string;
  /** Anchor point (world); default center. */
  anchor?: [number, number, number];
  entries: EnemySpawnEntry[];
}

/** Shape of `public/assets/enemies/*.json` files. */
export interface EnemyDataFile {
  definitions: EnemyDefinition[];
  sets: EnemySet[];
}
