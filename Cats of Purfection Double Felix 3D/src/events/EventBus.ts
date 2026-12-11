export type GameEventHandler = (payload?: unknown) => void;

/**
 * Minimal typed-ish event bus. All cross-module communication in the game
 * goes through this bus so systems (player, weapons, HUD, admin, gore)
 * stay decoupled and easy to extend.
 */
export class EventBus {
  private handlers = new Map<string, Set<GameEventHandler>>();

  /** Subscribe. Returns an unsubscribe function. */
  on(event: string, handler: GameEventHandler): () => void {
    let set = this.handlers.get(event);
    if (!set) {
      set = new Set();
      this.handlers.set(event, set);
    }
    set.add(handler);
    return () => this.off(event, handler);
  }

  off(event: string, handler: GameEventHandler): void {
    this.handlers.get(event)?.delete(handler);
  }

  emit(event: string, payload?: unknown): void {
    const set = this.handlers.get(event);
    if (!set) return;
    for (const handler of [...set]) {
      try {
        handler(payload);
      } catch (err) {
        console.error(`[EventBus] Handler error for "${event}"`, err);
      }
    }
  }

  clear(): void {
    this.handlers.clear();
  }
}

/** Canonical event names. */
export const GameEvents = {
  GameStarted: 'game:started',
  GamePaused: 'game:paused',
  GameResumed: 'game:resumed',
  /** task 3: a profile (name/class) is active and the run is live */
  PlayerProfileLoaded: 'profile:loaded',
  PlayerDied: 'player:died',
  PlayerRespawned: 'player:respawned',
  HpChanged: 'player:hp',
  // --- death / revive (task 4: down → revive or timer → safe spot) ---
  ReviveStarted: 'revive:started',
  ReviveProgress: 'revive:progress',
  ReviveComplete: 'revive:complete',
  WeaponFired: 'weapon:fired',
  /** a melee swing STARTS (payload { weapon }) — the whoosh; WeaponFired
   * only fires on a landed swing (hits > 0) */
  WeaponSwung: 'weapon:swung',
  WeaponHit: 'weapon:hit',
  WeaponReload: 'weapon:reload',
  WeaponSwitched: 'weapon:switched',
  ConsoleToggled: 'console:toggled',
  LanStatusChanged: 'lan:status',
  // --- step 2 (0.2.0) ---
  EntityDamaged: 'entity:damaged',
  EntityDied: 'entity:died',
  LootPicked: 'loot:picked',
  SettingsChanged: 'settings:changed',
  MusicStatus: 'music:status',
  RunOverStarted: 'run:over',
  RunRestarted: 'run:restart',
  // --- actors / co-op squad (task 4, decision 14) ---
  SquadFormed: 'squad:formed',
  ActorSpawned: 'actor:spawned',
  ActorDied: 'actor:died',
  ActorRespawned: 'actor:respawned',
  // --- pvp modes (task 8: modes are separate rules modules) ---
  ModeStarted: 'mode:started',
  ScoreUpdated: 'score:updated',
  ModeEnded: 'mode:ended',
  // --- pve wave loop + leveling (task 11) ---
  /** A wave begins (payload { wave, total }) */
  WaveStarted: 'wave:started',
  /** Every enemy of a wave is dead (payload { wave, bonusXp }) */
  WaveComplete: 'wave:complete',
  /** The player leveled up (payload { level, skillPoints }) */
  LevelUp: 'level:up',
  // --- grenades (2026-12-05) ---
  /** A grenade detonates (payload { kind, position, radius, damage, fireDuration, fireTickDamage, smokeRadius, smokeDuration, thrower }) */
  GrenadeDetonated: 'grenade:detonated',
  /** The player's grenade inventory changes (payload { kind, count }) */
  GrenadeInventory: 'grenade:inventory',
  // --- training area (2026-12-05) ---
  /** A training door opened or closed (payload { door, open }) */
  DoorToggled: 'door:toggled',
  /** A wall-mounted panel toggled on/off (payload { panel, on }) */
  PanelToggled: 'panel:toggled',
  /** A training pickup was collected (payload { pickup }) */
  ItemCollected: 'item:collected',
  /** The player attached to a zipline (payload { zipline }) */
  ZiplineAttached: 'zipline:attached',
  /** The player finished a zipline run (payload { zipline }) */
  ZiplineCompleted: 'zipline:completed',
  DiveLanded: 'dive:landed',
  DiveGotUp: 'dive:gotup',
} as const;
