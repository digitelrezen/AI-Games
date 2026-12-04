/**
 * Mutable player-stat layer (0.2.0).
 *
 * GameConfig holds BASE values only. Items, abilities and dev tools add
 * modifiers on top; any system that needs a live gameplay value must call
 * `stat(name)` and must never read GameConfig directly for it (GameConfig is
 * `as const` — the whole point of this class is that stats can change).
 */
interface StatModifiers {
  additive: number;
  /** multiplier applied as (1 + multiplicative) */
  multiplicative: number;
}

export class PlayerStats {
  private base: Record<string, number>;
  private mods: Record<string, StatModifiers>;
  /** Hard caps on the effective value (GameConfig.player.statCaps) —
   *  stacked loot must never break physics or game feel. */
  private caps: Record<string, number>;

  constructor(base: Record<string, number>, caps: Record<string, number> = {}) {
    this.base = { ...base };
    this.mods = {};
    this.caps = { ...caps };
  }

  setBase(name: string, value: number): void {
    this.base[name] = value;
  }

  getBase(name: string): number {
    return this.base[name] ?? 0;
  }

  /** Add (or merge) modifiers for a stat. Both parts optional. */
  addModifier(name: string, additive = 0, multiplicative = 0): void {
    const m = (this.mods[name] ??= { additive: 0, multiplicative: 0 });
    m.additive += additive;
    m.multiplicative += multiplicative;
  }

  removeModifier(name: string): void {
    delete this.mods[name];
  }

  /** Clear all item/ability modifiers (run reset, item unequipped, ...). */
  clearModifiers(): void {
    this.mods = {};
  }

  /** Effective (base + additive) * (1 + multiplicative) value, clamped to
   *  the hard caps (2026-12-04: uncapped loot stacking launched the player
   *  out of the map — see GameConfig.player.statCaps). */
  stat(name: string): number {
    const b = this.base[name] ?? 0;
    const m = this.mods[name];
    const v = m ? (b + m.additive) * (1 + m.multiplicative) : b;
    const cap = this.caps[name];
    return cap !== undefined ? Math.min(v, cap) : v;
  }

  /** All effective values (dev panel / run-over / save). */
  snapshot(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const k of Object.keys(this.base)) out[k] = this.stat(k);
    return out;
  }
}
