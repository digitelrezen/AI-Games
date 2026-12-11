import { STASH_SIZE, WEAPON_ROLES, emptyRoleLoadout } from '../weapons/WeaponTypes';
import type { Loadout, WeaponDef, WeaponRole } from '../weapons/WeaponTypes';

/**
 * Central tuning constants for Cats of Purfection Double Felix 3D.
 * All gameplay-feel numbers live here so maps/entities/weapons stay in sync.
 *
 * NOTE (0.2.0): these are BASE values only. Items/abilities/dev tools modify
 * live stats through systems/PlayerStats — gameplay code must read
 * PlayerStats, never this object, for anything an item could affect.
 */
/**
 * Class roster (goal 14 / user 2026-12-02). A class is a PRESET BUNDLE:
 * base stats + ability set + starting loadout (decision 12). The creation
 * screen composes a profile from one; task 12 fills the ability/loadout ids
 * with real weapon/ability objects. Kept as its own typed const (not in the
 * `as const` blob) so presets stay structurally typed.
 */
export type ClassId = 'titan' | 'warlock' | 'hunter';
/** PvP team tags (task 8) — every actor carries one; 'red' is the
 *  player's squad default, 'blue' is the bot team. */
export type TeamId = 'red' | 'blue';

export interface ClassPreset {
  id: ClassId;
  displayName: string;
  tagline: string;
  description: string;
  /** avatar fur tint (hex) */
  color: string;
  /** stripe/ear tint (hex) */
  darkColor: string;
  /** eye glow (hex) */
  emissive: string;
  /** absolute level-1 base stats for this class */
  stats: {
    maxHp: number;
    walkSpeed: number;
    sprintSpeed: number;
    jumpVelocity: number;
    /** damage multiplier applied to weapon damage */
    damage: number;
  };
  /** ability ids — placeholders until task 12 (abilities pass) */
  abilities: string[];
  /**
   * starting loadout (task 5, decision 16): which weapon id fills each
   * ROLE slot. The profile owns this; the class preset is the default
   * for fresh profiles. Weapon ids must exist in `GameConfig.weapons`.
   */
  loadout: { primary: string; special: string; heavy: string };
}

export const CLASSES: Record<ClassId, ClassPreset> = {
  titan: {
    id: 'titan',
    displayName: 'Titan',
    tagline: 'The wall that holds the line',
    description:
      'A super-cat built like a fortress. Slowest on the field, toughest in it. ' +
      'Titan absorbs punishment that would end others and pays it back in slow, heavy hits.',
    color: '#9aa7b8',
    darkColor: '#5a6a7d',
    emissive: '#38bdf8',
    stats: { maxHp: 150, walkSpeed: 4.8, sprintSpeed: 7.5, jumpVelocity: 6.8, damage: 0.9 },
    abilities: ['ironGuard', 'seismicSlam'],
    loadout: { primary: 'pistol', special: 'shotgun', heavy: 'launcher' }
  },
  warlock: {
    id: 'warlock',
    displayName: 'Warlock',
    tagline: 'Bends the dark between purflections',
    description:
      'Frail, quick, and quietly terrible. The Warlock trades health for raw damage and ' +
      'reaches past the frontline with spells that hit what the others cannot.',
    color: '#8b5cf6',
    darkColor: '#4c1d95',
    emissive: '#f0abfc',
    stats: { maxHp: 80, walkSpeed: 5.0, sprintSpeed: 8.0, jumpVelocity: 7.5, damage: 1.3 },
    abilities: ['hexBolt', 'soulDrain'],
    loadout: { primary: 'pistol', special: 'shotgun', heavy: 'launcher' }
  },
  hunter: {
    id: 'hunter',
    displayName: 'Hunter',
    tagline: 'Sees the shot before it happens',
    description:
      'The balanced blade. Fast, precise, and everywhere at once — the Hunter wins duels ' +
      'with position and punishes any mistake from across the room.',
    color: '#4ade80',
    darkColor: '#166534',
    emissive: '#facc15',
    stats: { maxHp: 100, walkSpeed: 5.5, sprintSpeed: 9.0, jumpVelocity: 7.5, damage: 1.1 },
    abilities: ['quickShot', 'trapLine'],
    loadout: { primary: 'smg', special: 'shotgun', heavy: 'launcher' }
  }
};

/**
 * Weapon roster (task 5, decisions 12/16) — weapons are DATA.
 * Kept as its own typed const (like CLASSES) so the roster stays
 * structurally typed. Every class-preset loadout id must resolve here.
 * 2026-12-03: the Hex Staff was replaced by a Machine Gun (user: "no staffs
 * or swords for now.. hand guns.. auto rifles.. rocket launchers. machine
 * guns.. common stuff"). 2026-12-04 roster expansion (user: "that is the
 * auto rifle. machine guns are bigger.. ass ak 47 and m16 to primay as auto
 * rifles" + "we will need special sniper rilfe"): auto rifles (AK47/M16)
 * sit in PRIMARY next to pistol/compact/smg; the HEAVY slot got the big
 * machine gun (k-weapon-machinegunlauncher — the plain k-weapon-machinegun
 * is an auto rifle and now feeds M16); SPECIAL is the shotgun + sniper.
 * 2026-12-05: the queued slice lands as `shotgun_short` (the staged
 * k-weapon-shotgunshort.glb — the only staged viewmodel with no definition;
 * heavy MG / special shotgun / small 2nd pistol were already built in
 * 9e11e09 as mg / shotgun / compact). Pre-rack profiles storing 'staff'
 * (or a now-role-mismatched 'mg' in special) migrate to the class default
 * (shotgun).
 */
export const WEAPONS: Record<string, WeaponDef> = {
  pistol: {
    id: 'pistol',
    role: 'primary',
    displayName: 'Pistol',
    fireRate: 6,
    damage: 25,
    range: 200,
    magSize: 12,
    reloadTime: 1.6,
    tracer: '#fbbf24',
    model: 'pistol',
    modelGlb: '/assets/weapons/k-weapon-pistol.glb',
    description: 'The reliable sidearm. Steady fire, honest range.'
  },
  compact: {
    id: 'compact',
    role: 'primary',
    displayName: 'Compact',
    fireRate: 7.5,
    auto: true,
    damage: 19,
    range: 160,
    magSize: 16,
    reloadTime: 1.8,
    spread: 0.02,
    ads: { fov: 0.96, pos: [0.04, -0.15, 0.42], spread: 0.15 },
    tracer: '#a3e635',
    model: 'compact',
    modelGlb: '/assets/weapons/k-weapon-pistolsilencer.glb',
    description: 'The small one (user 2026-12-03: "something that is small"). Fast, light, quiet-looking — up close only.'
  },
  smg: {
    id: 'smg',
    role: 'primary',
    displayName: 'SMG',
    fireRate: 11,
    auto: true,
    damage: 13,
    range: 150,
    magSize: 30,
    reloadTime: 2.2,
    spread: 0.025,
    ads: { fov: 0.87, pos: [0.04, -0.17, 0.42], spread: 0.12 },
    tracer: '#67e8f9',
    model: 'smg',
    modelGlb: '/assets/weapons/q-guns50-submachinegun-1.glb',
    // guns50 pack is authored barrel-along +X; +90° yaw turns +X into +Z
    // (forward) — applied per glTF node at load time (see applyGlb).
    glbFit: { rotY: Math.PI / 2 },
    description: 'Spray-and-purfect. Shreds up close, fades at range.'
  },
  ak47: {
    id: 'ak47',
    role: 'primary',
    displayName: 'AK47',
    fireRate: 8,
    auto: true,
    damage: 16,
    range: 200,
    magSize: 30,
    reloadTime: 1.5,
    spread: 0.03,
    ads: { fov: 0.73, pos: [0.03, -0.17, 0.40], spread: 0.1 },
    tracer: '#fcd34d',
    model: 'ak47',
    modelGlb: '/assets/weapons/q-guns50-assaultrifle-1.glb',
    // guns50 pack is authored barrel-along +X; +90° yaw turns +X into +Z
    // (forward) — applied per glTF node at load time (see applyGlb).
    glbFit: { rotY: Math.PI / 2 },
    description: 'The auto rifle that never misses the argument. Steady full-auto, hits like a hammer.'
  },
  m16: {
    id: 'm16',
    role: 'primary',
    displayName: 'M16',
    fireRate: 7.5,
    auto: true,
    damage: 17,
    range: 220,
    magSize: 30,
    reloadTime: 2.4,
    spread: 0.035,
    ads: { fov: 0.73, pos: [0.03, -0.17, 0.40], spread: 0.1 },
    tracer: '#e2e8f0',
    model: 'm16',
    modelGlb: '/assets/weapons/q-assaultrifle.glb',
    glbFit: { rotY: -Math.PI / 2 },
    description: 'The other auto rifle (user 2026-12-04: "that is the auto rifle"). Crisp bursts, longer reach than the AK.'
  },
  shotgun: {
    id: 'shotgun',
    role: 'special',
    displayName: 'Shotgun',
    fireRate: 1.8,
    damage: 9,
    pellets: 10,
    range: 70,
    magSize: 8,
    reloadTime: 3.0,
    spread: 0.08,
    ads: { fov: 1.05, pos: [0.04, -0.15, 0.42], spread: 0.4 },
    tracer: '#f59e0b',
    model: 'shotgun',
    modelGlb: '/assets/weapons/k-weapon-shotgun.glb',
    glbFit: {},
    description: 'The special shotgun (user 2026-12-03). Ten pellets in a cone — point-blank it ends the conversation.'
  },
  shotgun_short: {
    id: 'shotgun_short',
    role: 'special',
    displayName: 'Short Shotgun',
    fireRate: 2.6,
    damage: 8,
    pellets: 6,
    range: 45,
    magSize: 5,
    reloadTime: 2.2,
    spread: 0.065,
    ads: { fov: 1.1, pos: [0.04, -0.14, 0.42], spread: 0.85 },
    tracer: '#fbbf24',
    // procedural FALLBACK only reuses the long-shotgun shape (no new
    // WeaponModel member); the GLB is the real short-barrel viewmodel.
    model: 'shotgun',
    modelGlb: '/assets/weapons/k-weapon-shotgunshort.glb',
    // k-weapon pack is authored barrel-along +Z (forward) — no rotation.
    glbFit: {},
    description: 'The short-barrel special (queued slice, staged k-weapon-shotgunshort). Six pellets, fast pump, no reach — a point-blank weapon.'
  },
  sniper: {
    id: 'sniper',
    role: 'special',
    displayName: 'Sniper',
    fireRate: 0.75,
    damage: 95,
    range: 400,
    magSize: 5,
    reloadTime: 3.2,
    spread: 0.001,
    ads: { fov: 0.31, pos: [0.02, -0.11, 0.35], spread: 0.1 },
    tracer: '#c4b5fd',
    model: 'sniper',
    modelGlb: '/assets/weapons/k-weapon-sniper.glb',
    glbFit: {},
    description: 'The special sniper rifle (user 2026-12-04: "we will need special sniper rilfe"). One shot, long way, big hit.'
  },
  mg: {
    id: 'mg',
    role: 'heavy',
    displayName: 'Heavy MG',
    fireRate: 15,
    auto: true,
    damage: 10,
    range: 170,
    magSize: 100,
    reloadTime: 3.0,
    spread: 0.012,
    ads: { fov: 0.78, pos: [0.03, -0.16, 0.42], spread: 0.35 },
    tracer: '#fb7185',
    model: 'mg',
    modelGlb: '/assets/weapons/k-weapon-machinegunlauncher.glb',
    glbFit: {},
    description:
      'The big machine gun (user 2026-12-04: "machine guns are bigger") — replaced the Hex Staff, now in the HEAVY slot. Hold it down.'
  },
  launcher: {
    id: 'launcher',
    role: 'heavy',
    displayName: 'Launcher',
    fireRate: 0.8,
    damage: 90,
    range: 250,
    magSize: 1,
    reloadTime: 2.5,
    spread: 0.004,
    ads: { fov: 0.92, pos: [0.03, -0.12, 0.40], spread: 0.5 },
    tracer: '#fb923c',
    model: 'launcher',
    modelGlb: '/assets/weapons/q-launcher.glb',
    glbFit: { rotY: -Math.PI / 2 },
    description: 'One shot ends arguments. Take the shot, then make it count.'
  }
};

/** Roster weapons filtered to one role — for the loadout pickers. */
export function weaponsByRole(role: WeaponRole): WeaponDef[] {
  return Object.values(WEAPONS).filter((w) => w.role === role);
}

/**
 * Class-preset default loadout (rack form), used to seed a fresh profile
 * and to migrate pre-rack profiles (2026-12-03 loadout rework).
 */
export function defaultLoadout(classId: ClassId): Loadout {
  const l = CLASSES[classId].loadout;
  return {
    primary: emptyRoleLoadout(l.primary),
    special: emptyRoleLoadout(l.special),
    heavy: emptyRoleLoadout(l.heavy)
  };
}

/**
 * Normalize ANY stored loadout into the rack form (2026-12-03). Accepts the
 * pre-rack shape `{ primary: 'smg', ... }`, the rack shape, or a mix;
 * unknown/missing weapon ids fall back per-role to the class default.
 * ProfileStore.load and the inventory picker share this one migrator.
 */
export function normalizeLoadout(raw: unknown, classId: ClassId): Loadout {
  const defaults = defaultLoadout(classId);
  const out = {
    primary: emptyRoleLoadout(defaults.primary.equipped),
    special: emptyRoleLoadout(defaults.special.equipped),
    heavy: emptyRoleLoadout(defaults.heavy.equipped)
  } as Loadout;
  if (!raw || typeof raw !== 'object') return out;
  const r = raw as Record<string, unknown>;
  for (const role of WEAPON_ROLES) {
    const cell = r[role];
    if (typeof cell === 'string') {
      // pre-rack shape: plain equipped id
      if (WEAPONS[cell] && WEAPONS[cell].role === role) out[role].equipped = cell;
      continue;
    }
    if (cell && typeof cell === 'object') {
      const c = cell as Record<string, unknown>;
      if (typeof c.equipped === 'string' && WEAPONS[c.equipped] && WEAPONS[c.equipped].role === role) {
        out[role].equipped = c.equipped;
      }
      if (Array.isArray(c.stash)) {
        for (let i = 0; i < STASH_SIZE; i++) {
          const w = c.stash[i];
          if (typeof w === 'string' && WEAPONS[w] && WEAPONS[w].role === role) out[role].stash[i] = w;
        }
      }
    }
  }
  // a weapon may only live in one place: dedupe across the whole loadout
  // (keep first occurrence), so the picker's "unused" math stays honest.
  const seen = new Set<string>();
  for (const role of WEAPON_ROLES) {
    const rack = out[role];
    const keep = (id: string): string | null => {
      if (seen.has(id)) return null;
      seen.add(id);
      return id;
    };
    rack.equipped = keep(rack.equipped) ?? rack.equipped;
    rack.stash = rack.stash.map((w) => (w ? keep(w) : null));
  }
  return out;
}

export interface SfxMapEntry {
  /** explicit file list (random pick per play); absent = the semantic
   * name itself (+ number-suffixed variants, random pick) */
  files?: string[];
  /** base pitch multiplier (per-play jitter applies on top) */
  pitch?: number;
  /** If true, the reload start phase plays nothing (shotgun: no detach,
   * just shells going in). Only the end phase plays. */
  startSilent?: boolean;
}

export interface GameAudioConfig {
  /**
   * Semantic SFX events → { file(s) + base pitch }. A weapon's shoot
   * event is `shoot_<weaponId>` when mapped.
   */
  sfx: Record<string, SfxMapEntry>;
  /** Music tracks (MusicPlayer, files in `src/assets/audio/music/`). */
  music: {
    /** Loops during a run. */
    main: string;
    /** Plays on the menu screens until the first gesture starts it. */
    menu: string;
    /** One-shot stingers (no loop). */
    stingers: Record<string, string>;
  };
}

/**
 * AUDIO (2026-12-04, task 16 — user: "we should get the sounds going").
 *
 * Data-driven by FILE NAME: `src/assets/audio/` is auto-discovered
 * (AudioBank) and `src/assets/audio/music/` by MusicPlayer. Nothing in
 * this block names a file unless it tunes one — the `sfx` map below is
 * a SEMANTIC layer (Game maps events to these names) so swapping a
 * file's NAME never breaks the wiring.
 *
 * Sources (CC0 — ASSETS.md standing rule): SFX = Mixkit (previews are
 * the full tracks); extra takes = Kenney (interface/impact/sci-fi/
 * jingles packs). The Shooter Asset Library "pack" has ZERO audio
 * files (verified: 6,644 files in its tree), so nothing could be
 * pulled from it.
 */
export const AUDIO: GameAudioConfig = {
  sfx: {
    // gunshots — per weapon (real recordings from Freesound CC0)
    shoot_pistol: { files: ['shotPistol_0', 'shotPistol_1'] },
    shoot_compact: { files: ['shotPistol_0', 'shotPistol_1'], pitch: 1.12 },
    shoot_smg: { files: ['shotPistol_0', 'shotPistol_1'], pitch: 0.95 },
    shoot_ak47: { files: ['shotAk_0'] },
    shoot_m16: { files: ['shotLmg_0', 'shotLmg_1', 'shotLmg_2', 'shotLmg_3', 'shotLmg_4'] },
    shoot_sniper: { files: ['shotSniper_0'] },
    // the shotgun gets its OWN samples (real recordings, 3 takes random)
    shoot_shotgun: { files: ['shotShotgun_0', 'shotShotgun_1', 'shotShotgun_2'] },
    // the short shotgun reuses the same takes, pitched up (smaller gun)
    shoot_shotgun_short: { files: ['shotShotgun_0', 'shotShotgun_1', 'shotShotgun_2'], pitch: 1.18 },
    // the MG is the loudest — real M60 recordings, pitched slightly low
    shoot_mg: { files: ['shotLmg_0', 'shotLmg_1', 'shotLmg_2', 'shotLmg_3', 'shotLmg_4'], pitch: 0.95 },
    shoot_launcher: { files: ['explosion_0'] },
    // the world
    explosion: { files: ['explosion_0', 'explosion_1', 'explosion_2', 'explosion_3'] },
    impact: { files: ['hitConcrete_0', 'hitConcrete_1', 'hitConcrete_2', 'hitWood_0', 'hitWood_1', 'hitWood_2'] },
    hitmarker: { files: ['hitFlesh_0', 'hitFlesh_1', 'hitFlesh_2'] },
    enemyDeath: { files: ['enemyDeath0', 'enemyDeath1', 'enemyDeath2', 'enemyDeath3'] },
    playerDown: { files: ['bodyfall', 'pain_0', 'pain_1', 'pain_2'] },
    pickup: { files: ['casing_0', 'casing_1', 'casing_2'] },
    melee: { files: ['whiz_0', 'whiz_1', 'whiz_2'] },
    meleeHit: { files: ['hitFlesh_0', 'hitFlesh_1', 'hitFlesh_2'] },
    // footstep rotation (outdoor: grass + gravel mix)
    footstep: { files: ['step-grass-0', 'step-grass-1', 'step-grass-2', 'step-grass-3', 'step-grass-4', 'step-gravel-1', 'step-gravel-2', 'step-gravel-3', 'step-gravel-4'] },
    // Per-weapon reload sounds (user 2026-12-05: different reload type per gun)
    reload_pistol: { files: ['magOut_0', 'magIn_0', 'magIn_1'] },
    reload_compact: { files: ['magOut_0', 'magIn_0', 'magIn_1'], pitch: 1.08 },
    reload_smg: { files: ['magOut_1', 'magIn_0', 'magIn_2'], pitch: 1.05 },
    reload_ak47: { files: ['magOut_0', 'magIn_1', 'magIn_2'] },
    reload_m16: { files: ['magOut_0', 'magIn_2', 'magIn_3'] },
    reload_shotgun: { files: ['pump_0'], startSilent: true },
    reload_sniper: { files: ['magIn_0', 'magIn_1'], pitch: 0.9 },
    reload_mg: { files: ['magOut_1', 'magIn_0', 'magIn_1', 'magIn_2'], pitch: 0.85 },
    reload_launcher: { files: ['dry_0', 'magIn_0'], pitch: 0.95 },
    dryfire: { files: ['dry_0', 'dry_1', 'dry_2'] },
    diveLanded: { files: ['hitConcrete_0'], pitch: 0.55 },
    diveGotUp: { files: ['pump_1'], pitch: 0.9 },
    pump: { files: ['pump_0'] },
    ricochet: { files: ['ricochet_0', 'ricochet_1'] },
    uiOpen: { files: ['ui_open'] },
    uiClose: { files: ['ui_close'] },
    uiSelect: { files: ['ui_select'] },
    uiToggle: { files: ['ui_toggle'] },
    uiHover: { files: ['ui_hover'] },
    uiBack: { files: ['ui_back'] },
    uiConfirm: { files: ['ui_confirm'] },
    uiError: { files: ['ui_error'] }
  },
  music: {
    main: 'music_main',
    menu: 'music_menu',
    stingers: { victory: 'jingle1' }
  }
};

export const GameConfig = {
  version: '0.2.0',
  /**
   * Passive input telemetry (2026-12-04): the game records a compact log of
   * what the OS/browser actually delivered (pointer buttons + the `buttons`
   * bitmask, pointer-lock gain/loss/refusal, blur/focus/visibility, fire
   * attempts with the gate that blocked them) and POSTs it to a LAN
   * collector every `flushMs` (no-cors — the collector just writes the body
   * to a file; a dead collector never touches gameplay). `inputLogUrl`
   * empty = telemetry off. Why it exists: the "RMB held + LMB click = no
   * shot on every weapon" report could not be reproduced in the relay and
   * the user could not run the dev console — the diagnosis has to come back
   * from a NORMAL play session without any user effort.
   */
  telemetry: {
    inputLogUrl: 'http://192.168.1.8:8765/inputlog',
    flushMs: 4000
  },
  /** class presets (see CLASSES) — creation screen composes a profile from one */
  classes: CLASSES,

  /** Audio (task 16) — the semantic map + music selection (see AUDIO above). */
  audio: AUDIO,

  /**
   * Co-op squad tuning (task 4, decision 14, goal 24).
   *
   * A PvE session is ALWAYS `squadSize` actors with no class-combo rules
   * (all-Titan squads are fine). Solo play auto-fills the empty slots with
   * cat bot allies — same Actor class, same grounded controller, AI-fed
   * input. When task 17 (server) lands, networked humans simply fill the
   * slots the bots fill today.
   */
  coop: {
    /** Total squad slots — humans + bots. */
    squadSize: 3,
    /**
     * Auto-fill the empty squad slots with cat bot allies (task 4).
     * 2026-12-03 (user): OFF by default — "the two purple cats do not need
     * to follow me around… they get in my way." The reference model is now
     * the target dummies (copies of the player) instead. Toggle per session
     * with the dev-panel command `bots <on|off>`; the bots only exist while
     * on. (A settings-page row can be added later — user is tuning.)
     */
    autoFillBots: false,
    /** Bot name pool (drawn without replacement until exhausted, then indexed). */
    botNames: [
      'Whiskers', 'Smokey', 'Luna', 'Miso', 'Ozzy', 'Biscuit',
      'Cleo', 'Pixel', 'Rex', 'Nala', 'Mochi', 'Ziggy'
    ],
    /** Formation offsets per slot, relative to the player (m). Slot 0 = player. */
    formation: [
      { x: 0, z: 0 },
      { x: -3, z: -2.5 },
      { x: 3, z: -2.5 }
    ],
    /** Follow: stop closing within this of the formation point. */
    followStopDistance: 1.2,
    /** Follow: sprint when farther than this of the formation point. */
    followSprintDistance: 10.0,
    /** Bots engage enemies within this range of themselves. */
    aggroRange: 25.0,
    /** Bots stop closing and fire within this of the target. */
    attackRange: 16.0,
    /** Seconds between bot shots. */
    fireCooldown: 0.75,
    /** Aim inaccuracy (radians, uniform spread). */
    spread: 0.03,
    ads: { fov: 0.92, pos: [0.03, -0.12, 0.40], spread: 0.5 },
    /** Seconds a dead bot stays out before rejoining near the player.
     *  Bots do NOT go down — they just die and come back (user 2026-12-02). */
    botRespawnDelay: 5.0,
    // --- player death: down → revive (squadmate) or timer → safe spot ---
    /** Seconds a downed player stays down before auto-respawn at the safe
     *  spot (run spawn for now; checkpoints/zones set it, task 13). */
    downDuration: 12.0,
    /** Channel time to revive a downed ally (reviver must stay in range). */
    reviveTime: 4.0,
    /** Stand within this distance of the downed ally to channel. */
    reviveRange: 2.0,
    /** A reviver re-joins this far BEHIND the downed ally along the squad's
     *  travel direction and has to run to them (user 2026-12-02). Co-op
     *  joiners (task 17) spawn at this same rejoin point. */
    rejoinDistance: 12.0,
    /** Placeholder rule for "certain bots": which class carries the revive
     *  ability (titans hold the line — user to tune; data, not code). */
    reviveClass: 'titan' as ClassId,
    /** Brief invulnerability after any return so nobody instakilles back. */
    respawnGrace: 3.0
  },
  /** PvP modes (task 8): team sizes, respawn and per-mode win targets.
   *  Tuning only — the rules live in src/modes/. */
  pvp: {
    /** Actors per team (the player's team auto-fills from coop.squadSize). */
    teamSize: 3,
    /** Seconds a dead actor stays out before respawning at the team spawn. */
    respawnDelay: 5.0,
    /** Team Deathmatch: first to N kills, else most kills at the limit. */
    tdm: { targetKills: 20, timeLimit: 300 },
    /** Capture the Flag (task 8 step 3): first to N returns wins. */
    ctf: {
      targetCaptures: 5,
      timeLimit: 480,
      /** An uncarried flag returns home after this idle. */
      flagReturnDelay: 20
    },
    /** Team Point Control (task 8 step 4): hold points to accrue. */
    tpc: {
      targetPoints: 100,
      /** Seconds a team must hold a point before it is captured. */
      holdTime: 2.0,
      heldPointsPerSecond: 2,
      contestedPointsPerSecond: 1
    }
  },

  /**
   * PvE wave loop (task 11): the game spawns the enemies. Each run is an
   * endless sequence of waves — count grows per wave, HP/damage scale per
   * wave, higher tiers unlock on the configured waves, and a boss joins
   * every `bossEvery`-th wave. There is deliberately NO final wave
   * (goal 23: "there really is no end to the game"). The 0.2.0 `spawner`
   * placeholder block (dummy waves) is gone — this config drives the real
   * spawner, composed from the enemy builder's definitions.
   */
  waves: {
    /** Waves begin automatically when a run starts (false = console-driven). */
    autoStart: true,
    /** Enemies on wave 1. */
    startCount: 3,
    /** Extra enemies added per wave (capped by maxCount). */
    countPerWave: 2,
    /** Performance cap on enemies per wave. */
    maxCount: 18,
    /** HP + attack damage multiplier growth per wave (1 + (wave-1) *
     *  hpGrowth; wave 1 = x1.0, wave 10 = x1.72). Speed never creeps. */
    hpGrowth: 0.08,
    /** Seconds between staggered spawns within a wave. */
    spawnInterval: 0.6,
    /** Spawn ring around the player (m) — the wave is visible as it arrives. */
    spawnRingMin: 16,
    spawnRingMax: 24,
    /** Seconds between waves after a clear. */
    intermission: 6,
    /** Delay before wave 1 after the run starts. */
    firstWaveDelay: 5,
    /** Earliest wave each tier joins the composition. */
    tierUnlock: { champion: 2, miniboss: 4, boss: 5 },
    /** A boss joins every Nth wave (5, 10, 15, ...); 0 = never. */
    bossEvery: 5
  },

  /**
   * Leveling (task 11, goal 16): open linear XP curve (no max level —
   * goal 23). Level-up rewards are additive stat bonuses per level;
   * skill points are banked on the profile and spent in the skill tree
   * (task 15).
   */
  leveling: {
    /** XP for level 1 -> 2. */
    xpBase: 100,
    /** Extra XP required for each subsequent level (1->2: 100, 2->3: 150,
     *  3->4: 200, ... — the grind stays linear and readable). */
    xpStep: 50,
    /** Skill points granted per level (spent in the skill tree, task 15). */
    skillPointsPerLevel: 1,
    /** Per-LEVEL stat bonus, applied n * levelUp for a level-n character.
     *  maxHp/walkSpeed/sprintSpeed are additive; damage is a fractional
     *  multiplier (0.005 = +0.5% damage per level over class preset). */
    levelUp: { maxHp: 5, walkSpeed: 0.05, sprintSpeed: 0.07, damage: 0.005 },
    /** XP sources. Kill XP scales by the KILLED enemy's tier (task 11:
     *  "XP from kills/loot/completes — scales by enemy tier"). */
    xp: {
      kill: { trash: 15, champion: 40, miniboss: 90, boss: 200 },
      /** Wave-clear bonus = waveBonus * wave (clearing wave 5 = 125 xp). */
      waveBonus: 25,
      /** Per loot item collected. */
      loot: 5
    }
  },

  player: {
    eyeHeight: 1.7,
    walkSpeed: 5.5,
    sprintSpeed: 9.0,
    jumpVelocity: 7.5,
    gravity: 20.0,
    mouseSensitivity: 0.0022,
    maxPitch: Math.PI / 2 - 0.05,
    collisionRadius: 0.45,
    /** Hard caps on the EFFECTIVE stat value, applied in PlayerStats.stat()
     *  AFTER all additive/multiplicative mods (loot, leveling). Without
     *  these the localStorage inventory stacks forever: two days of waves
     *  = hundreds of items, jumpVelocity ≈ 80 → jump apex ≈ 170 m → the
     *  player leaps clean over the 6 m perimeter wall and ends up in the
     *  void (user 2026-12-04: "gravity got out of wack i can easily jump
     *  out of the map"). jumpVelocity 12 keeps apex + eye UNDER the wall:
     *  12²/40 = 3.6 m + 1.7 eye = 5.3 m < 6 m. Speed caps keep bunny hop
     *  from getting silly; damage/hp/regen are intentionally uncapped
     *  (more of those is the point of leveling). */
    statCaps: { jumpVelocity: 12, walkSpeed: 10, sprintSpeed: 13 },
    maxHp: 100,
    /** Seconds after the last damage taken before HP regen starts. */
    regenDelay: 4.0,
    /** HP per second once regen starts. */
    regenRate: 25,
    // --- task 2: movement (bunny hop / crouch / slide) ---
    /** Jump presses within this window before landing still jump on land.
     *  0.15 s (standard FPS range 0.1–0.2) — forgiving for pre-landed taps. */
    jumpBuffer: 0.15,
    /** Jump grace window after walking off a ledge (zones, task 8). */
    coyoteTime: 0.1,
    /** Air steering strength. 0 = PURE bunny hop (no steering while airborne). */
    airAcceleration: 0.0,
    /** Ground velocity decay per second when no move input (snappy stop). */
    groundFriction: 12.0,
    crouch: {
      speedScale: 0.5,
      eyeHeight: 1.0
    },
    /** Aim-down-sights (user spec 2026-12-03: "right mouse aim down sites").
     *  RMB by default; rebindable (mouse-button keybinds supported). */
    ads: {
      /** Zoom: camera fov = settings fov × this while aiming. */
      fovScale: 0.45,
      /** Movement multiplier while aiming. */
      speedScale: 0.45,
      /** FOV lerp rate (higher = snappier zoom). */
      zoomRate: 14
    },
    /** Melee (2026-12-03, task 15 slice 1 — the action behind the
     *  `melee` keybind, Digit9/KeyV: the user's iCUE sniper side-button
     *  remaps to top-row 9). A short telegraphed punch, then a ray cone:
     *  rays spread across the arc and dip `pitchDeg` below the view
     *  direction (a flat eye-height fan passes over shorter humanoids —
     *  the "9 does nothing" fix). Each unique mesh struck takes one hit
     *  through the normal WeaponHit pipeline (self-hits are no-ops — the
     *  pipeline only damages EnemyBase entities). */
    melee: {
      damage: 30,
      range: 2.0,
      arcDeg: 60,
      rays: 5,
      pitchDeg: 12,
      windup: 0.08,
      cooldown: 0.35,
      recoil: 0.005
    },
    slide: {
      /** Crouch-press above this horizontal speed (m/s) triggers a slide
       *  (sitting between walk 5.5 and sprint 9.0 = "running"). */
      minSpeed: 6.5,
      /** Multiplier on current speed at slide start. */
      boost: 1.5,
      /** Hard cap on slide speed. */
      maxSpeed: 15.0,
      /** Slide speed decays linearly to 0 over this many seconds. */
      duration: 0.8,
      /** How quickly steering turns the slide (0..1). */
      steerScale: 0.25,
      eyeHeight: 0.7
    }
  },
  arena: {
    size: 80,
    wallHeight: 6,
    wallThickness: 1
  },
  /** Boot map (2026-12-04, user: "we need a less annoying sandbox for
   *  testing all this" — high walls, cover boxes, trucks, a 10–70 m range
   *  with two rows of destructible targets that re-erect in 2 s).
   *  'range' = the test sandbox (DEFAULT since 2026-12-05, user: "make
   *  the shooting range the default map — I keep refreshing and it is
   *  always team deathmatch, I dont want things chasing me while I test
   *  guns"). The range is quiet: no wave spawner, nothing chases.
   *  'arena' = the wave gameplay map. The dev console's `gamemap <name>`
   *  swaps live AND persists the choice (localStorage) so a reboot lands
   *  on the same map — an explicit choice always wins over this default. */
  map: {
    default: 'range' as 'arena' | 'range',
    storageKey: 'cop.map.v1'
  },
  /** weapon roster (task 5, decisions 12/16) — weapons are data */
  weapons: WEAPONS,
  enemy: {
    /** Seconds a collapsed (post-mortem) built-enemy corpse stays
     *  shootable before it dissolves — same lifecycle as the dummies
     *  (2026-12-03, user: "when they die they should fall.. and when on
     *  the ground i should still be able to blow them apart"). */
    corpseDecay: 120,
    grunt: {
      hp: 100,
      speed: 2.2,
      attackRange: 1.7,
      attackCooldown: 1.8,
      damage: 12
    },
    /** Test dummy — static training target for players/bots (task 4).
     *  2026-12-03 (user): the dummy is a COPY OF THE PLAYER (same class
     *  tint + skin pack) — a reference model you can walk around. On death
     *  it collapses to the ground and STAYS a target (post-mortem damage)
     *  until torn apart or it decays (corpseDecay). */
    dummy: {
      /** How many player-copy dummies per run (first boot + every
       *  restart/class-select via beginRun). */
      count: 2,
      hp: 60,
      size: 0.9,
      /** Seconds a collapsed corpse stays shootable before it dissolves. */
      corpseDecay: 120
    }
  },
  /**
   * Gore tuning (task 7 — destructible bodies; user: "blowing arms legs and
   * heads off"). Entity HP still comes from class presets / enemy config;
   * these numbers are the per-segment destruction + visual layers.
   */
  gore: {
    /** Head HP before it flies off. */
    headHp: 30,
    /** Each leg's HP before it flies off. */
    legHp: 25,
    /** Each arm's HP before it flies off (bipedal cat, 2026-12-03).
     *  NOTE: the COARSE arm/leg pools only take damage from hits that
     *  resolve to the whole limb (e.g. a single-piece skinned arm) — the
     *  fine sub-parts below take the per-part hits (user 2026-12-03:
     *  "heads, hands, elbows, shoulders, feet, knees and hips all need to
     *  separate if shot"). */
    armHp: 25,
    /** Tail HP before it flies off. */
    tailHp: 15,
    /** Torso HP = entity maxHp × this (the core stays hard). */
    torsoHpFraction: 0.6,
    /** --- fine limb sub-parts (per side) — the 2026-12-03 spec --- */
    /** Shoulder ball + upper arm, before the whole thing flies off. */
    shoulderHp: 20,
    /** Forearm (elbow unit), before it flies off. */
    elbowHp: 18,
    /** Hand + fingers + thumb, before it flies off. */
    handHp: 12,
    /** Thigh (hip unit), before it flies off. */
    hipHp: 25,
    /** Knee + shin, before it flies off. */
    kneeHp: 22,
    /** Foot/boot, before it flies off. */
    footHp: 15,
    /** Ragdoll every remaining segment on death. */
    ragdollOnDeath: true,
    /** Impulse (m/s) of a severed segment along the impact direction. */
    severImpulse: 4.0,
    /** Impulse (m/s) base for a death ragdoll. */
    deathImpulse: 3.5,
    /** Blood-spray particles per hit (scales with damage). */
    sprayParticles: 14,
    /** Each chunk of this much hit damage adds a half spray unit. */
    sprayDamageStep: 25,
    /** Max simultaneous blood pools (oldest fades first). */
    poolMax: 30,
    /** Seconds a pool lingers before it starts fading. */
    poolLife: 45,
    /** Seconds for a pool to fade out. */
    poolFade: 6,
    /** Max simultaneous severed-segment debris (oldest sinks first). */
    debrisMax: 24,
    /** Seconds a landed segment lingers before it sinks away. */
    debrisTtl: 60,
    /** Gravity for particles/debris (m/s²). */
    gravity: 19.6,
    /** Chunk count for a death/kill gut burst. */
    gutsChunks: 24,
    /** Per-part death rule (user 2026-12-04, verbatim: "two of any parts
     *  = death and head shot = death"). A "part" = one of the 7 COARSE
     *  segments (head/torso/arms/legs/tail) — the fine sub-parts ride
     *  with their limb and never count. Entities opt in via
     *  EnemyBase.partDeathRule (all enemy tiers + the dummies). */
    partDeath: {
      /** The head is severed = instant death. */
      headKills: true,
      /** Losing this many parts = death. */
      partsToKill: 2
    }
  },
  /** Loot drops (task 11): visible rarity orbs at the kill point. */
  loot: {
    /** Walk within this many meters to collect a dropped item. */
    pickupRadius: 1.8
  }
} as const;
