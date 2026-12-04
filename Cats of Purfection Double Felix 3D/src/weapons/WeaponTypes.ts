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

export type WeaponModel = 'pistol' | 'smg' | 'mg' | 'shotgun' | 'compact' | 'ak47' | 'm16' | 'sniper' | 'launcher';

export interface WeaponDef {
  id: string;
  role: WeaponRole;
  displayName: string;
  /** shots per second */
  fireRate: number;
  /**
   * Full-auto trigger (user 2026-12-04: "guns that are fully automatic
   * need to fire fully automatically"). HOLD the fire button to fire at
   * `fireRate` (the internal cooldown gates the rhythm); undefined/false
   * = semi — one shot per trigger press.
   */
  auto?: boolean;
  /** base damage (the owner's PlayerStats damage multiplier applies) */
  damage: number;
  /** max raycast range (m) */
  range: number;
  /** aim spread in radians (hitscan jitter) */
  spread?: number;
  /**
   * Aim-down-sites tuning (user 2026-12-04: "ADS should give you a better
   * crosshair, be more accurate, and feel like you raised the gun to look
   * down sights"). `fov` = camera FOV in radians while aiming (falls back
   * to settings fov × GameConfig.ads.fovScale); `pos` = viewmodel rest
   * position in camera-local space while aiming (the gun RAISES toward the
   * crosshair instead of staying hip-fire); `spread` = multiplier on the
   * base spread while aiming (1 = unchanged, lower = more accurate).
   */
  ads?: { fov?: number; pos?: [number, number, number]; spread?: number };
  /**
   * Pellets per trigger (1/undefined = a single ray). `damage` is ALWAYS
   * per ray/pellet — a shotgun is 10 pellets × its damage, each ray
   * spreading independently, each hit routed through the normal
   * DamagePipeline (extra pellets on a dead target keep tearing the corpse
   * apart — the blow-apart spectacle).
   */
  pellets?: number;
  /** tracer/flash color (hex) */
  tracer?: string;
  /** Magazine size in rounds (2026-12-04, user: "weapons need to reload,
   *  press R to reload"). undefined = no mag (melee / future). */
  magSize?: number;
  /** Seconds a reload takes (R). undefined = 2.0 default. */
  reloadTime?: number;
  /** procedural viewmodel variant (placeholder art; also the behavior key) */
  model: WeaponModel;
  /**
   * Optional REAL glTF weapon model (CC0, e.g.
   * '/assets/weapons/k-weapon-pistol.glb' from the Shooter Asset Library).
   * When set and loadable it REPLACES the procedural `model` art in the
   * viewmodel; on load failure the procedural variant is the fallback, so
   * the weapon never renders empty.
   */
  modelGlb?: string;
  /** Fit for the GLB viewmodel (all values camera-local, meters/radians). */
  glbFit?: {
    /** uniform scale — default: auto-fit so the longest axis ≈ 0.42 m */
    scale?: number;
    /** yaw rotation for models whose forward is not +Z (the gun's barrel
     * should aim down the camera's +Z) */
    rotY?: number;
    /** pitch flip — e.g. π for models authored grip-up (barrel also flips,
     * so combine with rotY: π to keep the barrel forward) */
    rotX?: number;
    /** roll flip for sideways-authored models */
    rotZ?: number;
    /** offset from the viewmodel root (which sits at 0.28,-0.24,0.55) */
    pos?: [number, number, number];
    /** muzzle position relative to the viewmodel root */
    muzzle?: [number, number, number];
  };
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
