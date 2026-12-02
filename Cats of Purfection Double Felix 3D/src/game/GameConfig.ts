/**
 * Central tuning constants for Cats of Purfection Double Felix 3D.
 * All gameplay-feel numbers live here so maps/entities/weapons stay in sync.
 *
 * NOTE (0.2.0): these are BASE values only. Items/abilities/dev tools modify
 * live stats through systems/PlayerStats — gameplay code must read
 * PlayerStats, never this object, for anything an item could affect.
 */
export const GameConfig = {
  version: '0.2.0',
  player: {
    eyeHeight: 1.7,
    walkSpeed: 5.5,
    sprintSpeed: 9.0,
    jumpVelocity: 7.5,
    gravity: 20.0,
    mouseSensitivity: 0.0022,
    maxPitch: Math.PI / 2 - 0.05,
    collisionRadius: 0.45,
    maxHp: 100,
    /** Seconds after the last damage taken before HP regen starts. */
    regenDelay: 4.0,
    /** HP per second once regen starts. */
    regenRate: 25
  },
  arena: {
    size: 80,
    wallHeight: 6,
    wallThickness: 1
  },
  lives: {
    max: 9
  },
  weapon: {
    pistol: {
      fireRate: 6, // shots per second
      damage: 25,
      range: 200
    }
  },
  enemy: {
    grunt: {
      hp: 100,
      speed: 2.2,
      attackRange: 1.7,
      attackCooldown: 1.8,
      damage: 12
    }
  },
  spawner: {
    /** Seconds between spawn waves. */
    interval: 8.0,
    /** Hard cap on simultaneously alive grunts. */
    maxAlive: 6,
    /** Grace period after run start before the first wave. */
    startDelay: 3.0,
    /** Base grunts per wave (grows slowly with elapsed time). */
    waveSize: 2
  },
  loot: {
    /** Distance at which a loot orb is picked up. */
    pickupRadius: 1.3
  }
} as const;
