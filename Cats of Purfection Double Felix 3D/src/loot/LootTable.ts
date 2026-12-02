/**
 * Loot framework (scaffolding).
 * Items drop from enemies/bosses via LootTable weighted rolls.
 * Concrete items (step 3+): weapons, ammo, cat power-ups, life shards.
 */
export enum Rarity {
  Common = 0,
  Uncommon = 1,
  Rare = 2,
  Epic = 3,
  Legendary = 4
}

export const RARITY_COLORS: Record<Rarity, string> = {
  [Rarity.Common]: '#c8c8c8',
  [Rarity.Uncommon]: '#4caf50',
  [Rarity.Rare]: '#2196f3',
  [Rarity.Epic]: '#9c27b0',
  [Rarity.Legendary]: '#ff9800'
};

export abstract class ItemBase {
  abstract readonly name: string;
  readonly rarity: Rarity;

  constructor(rarity: Rarity) {
    this.rarity = rarity;
  }

  /** Apply the item's effect to the player (scaffold signature). */
  abstract applyTo(player: unknown): void;
}

interface LootEntry {
  factory: () => ItemBase;
  weight: number;
}

export class LootTable {
  private entries: LootEntry[] = [];

  add(factory: () => ItemBase, weight: number): void {
    if (weight <= 0) return;
    this.entries.push({ factory, weight });
  }

  /** Weighted random roll. Returns null if the table is empty or roll misses. */
  roll(rng: () => number = Math.random, missChance = 0): ItemBase | null {
    if (this.entries.length === 0) return null;
    if (rng() < missChance) return null;
    const total = this.entries.reduce((sum, e) => sum + e.weight, 0);
    let r = rng() * total;
    for (const e of this.entries) {
      r -= e.weight;
      if (r <= 0) return e.factory();
    }
    return this.entries[this.entries.length - 1].factory();
  }
}

// ---------------------------------------------------------------------------
// Data items (0.2.0) — plain objects with stat mods, used by Inventory and
// LootDrop. Stat keys match PlayerStats base names (see Game.createPlayerStats).
// ItemBase/ItemData both exist for now: data items are the live path, class
// items remain for future special-behavior items.
// ---------------------------------------------------------------------------

export interface ItemData {
  id: string;
  name: string;
  rarity: Rarity;
  /** Additive stat modifiers keyed by PlayerStats base name. */
  mods: Record<string, number>;
}

const RARITY_POWER: Record<Rarity, number> = {
  [Rarity.Common]: 1,
  [Rarity.Uncommon]: 2,
  [Rarity.Rare]: 3,
  [Rarity.Epic]: 5,
  [Rarity.Legendary]: 8
};

const RARITY_WEIGHTS: [Rarity, number][] = [
  [Rarity.Common, 45],
  [Rarity.Uncommon, 30],
  [Rarity.Rare, 15],
  [Rarity.Epic, 7],
  [Rarity.Legendary, 3]
];

const ITEM_ADJECTIVES = ['Furry', 'Sharp', 'Lucky', 'Swift', 'Feral', 'Mystic', 'Buffy', 'Purrfect', 'Sneaky', 'Golden'];
const ITEM_NOUNS = ['Claw', 'Whisker', 'Bell', 'Tail', 'Yarn', 'Feather', 'Mitten', 'Collar', 'Paw', 'Fang'];

/** Base magnitudes per stat — scaled by RARITY_POWER at generation. */
const MOD_POOL: Record<string, number> = {
  maxHp: 10,
  walkSpeed: 0.6,
  sprintSpeed: 0.8,
  jumpVelocity: 0.5,
  fireRate: 0.4,
  damage: 4,
  regenRate: 2
};

let itemIdCounter = 0;

/** Weighted rarity roll (Common 45% … Legendary 3%). */
export function rollRarity(rng: () => number = Math.random): Rarity {
  const total = RARITY_WEIGHTS.reduce((s, [, w]) => s + w, 0);
  let r = rng() * total;
  for (const [rarity, weight] of RARITY_WEIGHTS) {
    r -= weight;
    if (r <= 0) return rarity;
  }
  return Rarity.Legendary;
}

/** Generate a random data item of the given rarity (2–3 stat mods). */
export function generateItem(rarity: Rarity, rng: () => number = Math.random): ItemData {
  const power = RARITY_POWER[rarity];
  const keys = Object.keys(MOD_POOL);
  const picked: string[] = [];
  const modCount = 2 + Math.floor(rng() * 2);
  while (picked.length < modCount && picked.length < keys.length) {
    const k = keys[Math.floor(rng() * keys.length)];
    if (!picked.includes(k)) picked.push(k);
  }
  const mods: Record<string, number> = {};
  for (const k of picked) mods[k] = +(MOD_POOL[k] * power).toFixed(1);
  const name = `${ITEM_ADJECTIVES[Math.floor(rng() * ITEM_ADJECTIVES.length)]} ${ITEM_NOUNS[Math.floor(rng() * ITEM_NOUNS.length)]}`;
  itemIdCounter++;
  return { id: `item_${itemIdCounter}_${Date.now()}`, name, rarity, mods };
}

/** One enemy drop: rarity roll + miss chance (no drop most of the time). */
export function rollGruntLoot(missChance = 0.35, rng: () => number = Math.random): ItemData | null {
  if (rng() < missChance) return null;
  return generateItem(rollRarity(rng), rng);
}
