/**
 * Grenade type definitions (2026-12-05, user: "we need Grenades.. Multiple type
 * Frag High Energy Fire and Smoke").
 */
export type GrenadeKind = 'frag' | 'he' | 'fire' | 'smoke';

export interface GrenadeDef {
  kind: GrenadeKind;
  displayName: string;
  /** Seconds from throw to detonation. */
  fuse: number;
  /** Explosion radius (meters). */
  radius: number;
  /** Max damage at centre (falls off linearly to 0 at radius edge). */
  damage: number;
  /**
   * Fire-type only: duration of the fire zone (seconds) and damage per tick
   * (ticks at 4 Hz while a target is inside the radius).
   */
  fireDuration?: number;
  fireTickDamage?: number;
  /** Smoke-type only: cloud radius and duration. */
  smokeRadius?: number;
  smokeDuration?: number;
  /** Throw arc power (initial velocity multiplier). */
  throwSpeed: number;
  /** Color for the HUD selector and effects. */
  color: string;
}

export const GRENADES: Record<GrenadeKind, GrenadeDef> = {
  frag: {
    kind: 'frag',
    displayName: 'Frag',
    fuse: 2.5,
    radius: 5,
    damage: 80,
    throwSpeed: 14,
    color: '#4ade80',
  },
  he: {
    kind: 'he',
    displayName: 'High Energy',
    fuse: 2.0,
    radius: 3,
    damage: 150,
    throwSpeed: 12,
    color: '#f97316',
  },
  fire: {
    kind: 'fire',
    displayName: 'Fire',
    fuse: 1.5,
    radius: 4,
    damage: 10, // initial blast (small)
    fireDuration: 6,
    fireTickDamage: 15,
    throwSpeed: 13,
    color: '#ef4444',
  },
  smoke: {
    kind: 'smoke',
    displayName: 'Smoke',
    fuse: 1.0,
    radius: 0, // no damage
    damage: 0,
    smokeRadius: 6,
    smokeDuration: 12,
    throwSpeed: 15,
    color: '#d1d5db',
  },
};

/** Starting inventory per type (one round each to start). */
export const GRENADE_START_INVENTORY: Record<GrenadeKind, number> = {
  frag: 3,
  he: 2,
  fire: 2,
  smoke: 3,
};
