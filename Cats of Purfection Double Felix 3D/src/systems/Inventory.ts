import { PlayerStats } from './PlayerStats';
import type { ItemData } from '../loot/LootTable';

const STORAGE_KEY = 'cop.inventory.v1';
/** Storage cap: keep only the strongest N items (by total |mod|). Older
 *  builds never cleared this list and it persists in localStorage, so two
 *  days of waves stacked hundreds of item mods onto one player — the
 *  PlayerStats caps keep that harmless, and the trim keeps the file small. */
const MAX_ITEMS = 200;

/**
 * Player inventory (0.2.0): data items + localStorage persistence.
 *
 * Items apply automatically (looter loadout, no equip slots yet) — every
 * change re-applies all item modifiers onto PlayerStats as additive mods.
 */
export class Inventory {
  items: ItemData[] = [];
  private stats: PlayerStats;

  constructor(stats: PlayerStats) {
    this.stats = stats;
    this.load();
    this.applyAll();
  }

  get count(): number {
    return this.items.length;
  }

  add(item: ItemData): void {
    this.items.push(item);
    this.trim();
    this.applyAll();
    this.persist();
  }

  /** Keep only the MAX_ITEMS strongest items (total |mod| descending). */
  private trim(): void {
    if (this.items.length <= MAX_ITEMS) return;
    this.items.sort((a, b) => this.power(b) - this.power(a));
    this.items.length = MAX_ITEMS;
  }

  private power(item: ItemData): number {
    let total = 0;
    for (const v of Object.values(item.mods)) total += Math.abs(v);
    return total;
  }

  clear(): void {
    this.items = [];
    this.applyAll();
    this.persist();
  }

  /** Re-apply every item's modifiers onto the player stats layer
   *  (clears the layer first). */
  applyAll(): void {
    this.stats.clearModifiers();
    this.applyModsOnly();
  }

  /** Add item modifiers WITHOUT clearing the layer (task 11: the Game
   *  owns the order — level mods first, item mods on top). */
  applyModsOnly(): void {
    for (const item of this.items) {
      for (const [stat, value] of Object.entries(item.mods)) {
        this.stats.addModifier(stat, value);
      }
    }
  }

  /** Panel / run-over / save representation. */
  snapshot(): { count: number; items: { name: string; rarity: number; mods: Record<string, number> }[] } {
    return {
      count: this.items.length,
      items: this.items.map((i) => ({ name: i.name, rarity: i.rarity, mods: { ...i.mods } }))
    };
  }

  private load(): void {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as ItemData[];
        this.items = Array.isArray(parsed) ? parsed.filter((i) => i && i.name && i.mods) : [];
        this.trim();
      }
    } catch {
      this.items = [];
    }
  }

  private persist(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.items));
    } catch {
      // storage unavailable (private mode) — inventory stays in-memory
    }
  }
}
