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

export type WeaponModel = 'pistol' | 'smg' | 'staff' | 'launcher';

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

/** The player's loadout: which weapon id fills each role slot. */
export interface Loadout {
  primary: string;
  special: string;
  heavy: string;
}
