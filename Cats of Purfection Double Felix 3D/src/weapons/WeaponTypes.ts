/**
 * Weapon types (task 5, decision 16: weapon slots are ROLES).
 *
 * A weapon is DATA: the roster lives in `GameConfig.weapons`. The three
 * player slots are ROLES — primary / special / heavy — swapped on 1/2/3
 * (rebindable, decision 2/13). The profile owns which weapon fills each
 * role (the loadout); the class preset defines the per-role defaults.
 *
 * `model` selects the procedural placeholder viewmodel until the asset
 * pipeline (task 6) delivers real glTF guns.
 */
export type WeaponRole = 'primary' | 'special' | 'heavy';

export const WEAPON_ROLES: WeaponRole[] = ['primary', 'special', 'heavy'];

export type WeaponModel = 'pistol' | 'smg' | 'mg' | 'launcher';

export interface WeaponDef {
  id: string;
  role: WeaponRole;
  displayName: string;
  /** shots per second */
  fireRate: number;
  /** base damage (the owner's PlayerStats damage multiplier applies) */
  damage: number;
  /** max raycast range (m) */
  range: number;
  /** aim spread in radians (hitscan jitter) */
  spread?: number;
  /** tracer/flash color (hex) */
  tracer?: string;
  /** procedural viewmodel variant (placeholder art) */
  model: WeaponModel;
  description: string;
}

/**
 * One role slot with its weapon rack (2026-12-03, user spec: "each slot has
 * spaces for more weapons"; 2026-12-03 rework: each rack box holds 9 —
 * equipped + 8 stashed). `equipped` is the live weapon for the role;
 * `stash` holds up to 8 extra weapons for that role (null = empty). The
 * inventory screen (I) edits this; the Game only ever builds weapons from
 * `equipped`.
 */
export interface RoleLoadout {
  /** weapon id (GameConfig.WEAPONS key) currently equipped in this role */
  equipped: string;
  /** up to 8 stashed weapons (null = empty slot) */
  stash: (string | null)[];
}

export const STASH_SIZE = 8;

/** Empty rack: the given equipped weapon, no stashes. */
export function emptyRoleLoadout(equipped: string): RoleLoadout {
  return { equipped, stash: Array.from({ length: STASH_SIZE }, () => null) };
}

/** The player's loadout: one role rack per slot (primary/special/heavy). */
export interface Loadout {
  primary: RoleLoadout;
  special: RoleLoadout;
  heavy: RoleLoadout;
}

/** Deep clone of a loadout (the creation screen hands out copies). */
export function cloneLoadout(l: Loadout): Loadout {
  const c = (r: RoleLoadout): RoleLoadout => ({ equipped: r.equipped, stash: [...r.stash] });
  return { primary: c(l.primary), special: c(l.special), heavy: c(l.heavy) };
}
