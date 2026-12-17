import { Color3, Color4, Engine, FreeCamera, Mesh, Scene, TransformNode, Vector3 } from '@babylonjs/core';
import { DebugOverlay } from '../admin/DebugOverlay';
import { ActionRegistry } from '../admin/ActionRegistry';
import { AdminPanel } from '../admin/AdminPanel';
import { ModeManager } from '../modes/ModeManager';
import type { Actor } from '../entities/actors/Actor';
import { AssetRegistry } from '../assets/AssetRegistry';
import { LanHooks } from '../admin/LanHooks';
import { GameConfig, TeamId, normalizeLoadout } from './GameConfig';
import { EventBus, GameEvents } from '../events/EventBus';
import { GoreSystem } from '../effects/gore/GoreSystem';
import { TestArena } from '../maps/TestArena';
import { RangeMap } from '../maps/RangeMap';
import { StaircaseMap } from '../maps/StaircaseMap';
import { HotelMap } from '../maps/HotelMap';
import type { DoorEntity } from '../maps/DoorEntity';
import { CTFMap } from '../maps/CTFMap';
import { TrainingMap } from '../maps/TrainingMap';
import { CastleMap } from '../maps/CastleMap';
import { MapBase, type ColliderBox } from '../maps/MapBase';
import { resolveCollision } from '../maps/collision';
import { RangeTarget } from '../entities/range/RangeTarget';
import { Player } from '../entities/player/Player';
import { Squad } from '../entities/actors/Squad';
import { TestDummy } from '../entities/enemies/TestDummy';
import { EnemyBase } from '../entities/enemies/EnemyBase';
import { EnemyBuilder } from '../entities/enemies/EnemyBuilder';
import { EnemyInstance } from '../entities/enemies/EnemyInstance';
import { EnemySpawner } from '../systems/EnemySpawner';
import { LevelSystem } from '../systems/LevelSystem';
import { Inventory } from '../systems/Inventory';
import { LootDrop } from '../loot/LootDrop';
import { generateItem, rollGruntLoot, rollRarity, type ItemData } from '../loot/LootTable';
import { EnemyBuilderScreen } from '../ui/EnemyBuilderScreen';
import { PathGrid, type IPathfinder } from '../pathfinding/PathGrid';
import type { EnemyDefinition, EnemySpawnEntry } from '../data/EnemyTypes';
import type { Combatant } from '../entities/Combatant';
import { SettingsSystem } from '../systems/SettingsSystem';
import { PART_NAMES, type PartName } from '../effects/gore/SegmentedBody';
import { HUD, HudMapData } from '../ui/HUD';
import { CreationScreen } from '../ui/CreationScreen';
import { SettingsScreen } from '../ui/SettingsScreen';
import { MainMenuScreen } from '../ui/MainMenuScreen';
import { InventoryScreen } from '../ui/InventoryScreen';
import { codeFromFriendly, keyLabel } from '../input/KeyLabels';
import { inputProbe } from '../input/InputProbe';
import { PlayerProfile, ProfileStore } from '../systems/PlayerProfile';
import { HitscanWeapon } from '../weapons/HitscanWeapon';
import { MeleeWeapon } from '../weapons/MeleeWeapon';
import { WeaponSlots } from '../weapons/WeaponSlots';
import type { RoleLoadout } from '../weapons/WeaponTypes';
import { WEAPONS, defaultLoadout, AUDIO } from './GameConfig';
import { DamagePipeline } from '../systems/DamagePipeline';
import { EntityRegistry } from '../systems/EntityRegistry';
import { StatsSystem } from '../systems/StatsSystem';
import { AudioEngine } from '../audio/AudioEngine';
import { MusicPlayer } from '../audio/MusicPlayer';

/**
 * Game orchestrator: owns the engine, scene, map, player, weapons, HUD
 * and admin tools. Runs the render loop and per-frame updates.
 *
 * Display & scaling: the canvas fills the window (CSS 100%); on window
 * resize the engine resizes its render buffer to the canvas client size.
 * Babylon derives camera aspect from the viewport, so any resolution —
 * 1080p, 1440p, 3440x1440 ultrawide — renders without distortion.
 */
/** Maps selectable at boot and hot-swappable from the menu/console
 *  (2026-12-11, user: "i hate the admin panel — how do i change to the
 *  stair map?"): all five live maps are now first-class citizens. */
type MapKind = 'arena' | 'range' | 'training' | 'staircase' | 'hotel' | 'ctf';
const MAP_ORDER: MapKind[] = ['arena', 'range', 'training', 'staircase', 'hotel', 'ctf'];

export class Game {
  readonly engine: Engine;
  readonly scene: Scene;
  readonly eventBus = new EventBus();
  readonly lan = new LanHooks();
  private canvas: HTMLCanvasElement;
  private map!: MapBase;
  /** Range targets (2026-12-04): one per station, spawned on the
   *  RangeMap — a separate list (NOT `enemies`): no waves, no loot, no
   *  XP; they re-erect themselves (see RangeTarget). */
  private rangeTargets: RangeTarget[] = [];
  private player!: Player;
  private squad!: Squad;
  /** PvP team (task 8): bots-only squad, parked while PvE. */
  private pvpTeam!: Squad;
  /** Live enemies (test dummies + built enemies; the spawner lands in task 11). */
  private enemies: EnemyBase[] = [];
  /** Pathfinding (task 10): A* grid built from the map's colliders.
   *  IPathfinder is the seam a real navmesh will plug into later. */
  private pathfinder!: IPathfinder;
  /** Enemy builder (task 10): data store + live instances + spawner. */
  private enemyBuilder!: EnemyBuilder;
  /** Enemy authoring screen (task 10, dev panel) — lazily created. */
  private builderScreen: EnemyBuilderScreen | null = null;
  private weapons!: WeaponSlots;
  /** Melee (task 15 slice 1): fires from the `melee` keybind, not a slot. */
  private melee!: MeleeWeapon;
  private hud!: HUD;
  private debug!: DebugOverlay;
  private devConsole!: AdminPanel;
  /** Action registry (task 9): the command/readout bus behind the admin
   *  panel and the headless `__cop` bridge. (Name avoids the pre-existing
   *  EntityRegistry field, also called `registry`. */
  private actionRegistry!: ActionRegistry;
  /** PvP mode lifecycle (task 8): tdm / ctf / tpc / pve. */
  private modeManager!: ModeManager;
  /** Asset registry (task 6) — skin packs are data in public/assets. */
  private assets!: AssetRegistry;
  private gore!: GoreSystem;
  private settings!: SettingsSystem;
  /** SFX engine (real samples + procedural fallback) — task 16. */
  private audio!: AudioEngine;
  /** Music loops (menu + run; files in src/assets/audio/music). */
  private musicPlayer!: MusicPlayer;
  /** LMB held down (the full-auto trigger; resets on mouseup/lock loss). */
  private fireHeld = false;
  /** 12-17S: a pointerdown for button 0 was OBSERVED this press/release
   *  cycle (whatever the gate outcome). A pointerup arriving with this
   *  false means the driver swallowed the PRESS — the release is proof a
   *  physical click happened, so the shot fires retroactively
   *  (recoverSwallowedPress). Telemetry 2026-12-17: the "cannot ads and
   *  shoot at the same time" session carried Pu-without-Pd events while
   *  RMB was held. */
  private fireDownSeen = false;
  /** 12-17T TAP QUEUE (supersedes the 12-17S single-slot buffer — user
   *  telemetry showed rapid blocked clicks OVERWRITING each other: four
   *  swallowed releases across one auto-reload all died and only the LAST
   *  ever fired). FIFO of {due,born}: a pull blocked by the fire-rate
   *  cooldown OR the empty-mag AUTO-RELOAD parks its shot to fire the
   *  instant the gate reopens — a click during reload now goes out the
   *  frame the fresh mag seats instead of evaporating into seconds of
   *  silence ("you CANNOT shoot while ADS'ing", 12-17). Max 3 deep;
   *  overflow drops play the bank's dryfire click (dry_*.ogg shipped
   *  12-04, never wired) so the gun AUDIBLY says busy; stale entries
   *  (>2.6 s = longer than any reload) are swept. */
  private shotQueue: Array<{ due: number; born: number }> = [];
  /** 12-17U: a RELEASE was observed+handled this cycle (pointerup OR
   *  mouseup) — the two release channels must never both run the
   *  swallowed-press recovery for one physical click. */
  private fireUpSeen = false;
  /** 12-17U INPUT SCOPE: on-screen live readout of what the game ACTUALLY
   *  receives (user: "still doesnt work" ×3 — blind loops end here: the
   *  corner panel SHOWS every pointer/trigger event + outcome). Toggle:
   *  ADMIN PANEL → SYSTEM → `inputscope` button. Persists (cop.scope.v1;
   *  DEFAULT ON while the chord-eater hunt is live). */
  private scopeEnabled = false;
  private scopeDiv: HTMLDivElement | null = null;
  private scopeHist: string[] = [];
  private scopeBootT = performance.now();
  private scopePollAt = 0;
  /** Timestamp (performance.now) of a trigger click that landed while the
   *  capture was down — that click re-captures the lock, and the round it
   *  was meant to fire goes out the frame the lock lands (0 = none). */
  private pendingRecaptureShot = 0;
  /** Last frame's ADS state (edge detection for telemetry). */
  private prevAds = false;
  /** True after the first pointer/key gesture (audio unlock happened). */
  private audioUnlocked = false;
  /** First-gesture unlock (window-level; registered in the constructor). */
  private onFirstGesture: ((e: Event) => void) | null = null;
  /** Combat glue (task 5 wiring): weapon:hit → entity → damage → death. */
  private registry!: EntityRegistry;
  private stats!: StatsSystem;
  /** PvE wave loop (task 11): the game spawns the enemies — endless. */
  private spawner!: EnemySpawner;
  /** Leveling (task 11): XP/level/skill points — profile-persisted. */
  private leveling!: LevelSystem;
  /** Player inventory (task 11 wiring): loot items, auto-applied mods. */
  private inventory!: Inventory;
  /** Visible loot pickups this run (orbs that bob until collected). */
  private lootDrops: LootDrop[] = [];
  /** Player kill streak (the profile's longestStreak updates live). */
  private killStreak = 0;
  /** Profile changed since the last throttled save (1.5 s). */
  private profileDirty = false;
  private profileSaveTimer = 0;
  private damagePipeline!: DamagePipeline;
  private consoleOpen = false;
  private profile: PlayerProfile | null = null;
  private creation: CreationScreen | null = null;
  /** Keybinds settings page (controls pass) — lazily created. */
  private settingsScreen: SettingsScreen | null = null;
  private inventoryScreen: InventoryScreen | null = null;
  /** Paused main menu (2026-12-03, Esc) — lazily created, one at a time. */
  private mainMenu: MainMenuScreen | null = null;
  /** True when the pause menu was opened from LOCKED gameplay (user Esc
   *  while playing) — RESUME then re-captures the mouse itself, instead
   *  of waiting for the next canvas click (user 2026-12-04: "sometimes i
   *  cannot get back in after going to the menu"). */
  private menuWasLocked = false;
  /** Console visibility at menu-open time (restored on close). */
  private menuWasConsole = false;
  /** Creation panel up at menu-open time (parked; restored on close). */
  private menuWasCreation = false;
  /** Settings page opened FROM the menu (close returns to the menu, not
   *  the console). */
  private settingsFromMenu = false;
  /** Admin panel opened FROM the menu (its close returns to the menu). */
  private adminFromMenu = false;
  /** Set while the creation screen was reached from the menu's CLASS
   *  SELECT — onLaunch UPDATES this profile instead of creating a new one. */
  private reentryProfile: PlayerProfile | null = null;
  /** Squad bots for this session (2026-12-03: off by default — the user
   *  doesn't want cats following him). GameConfig.coop.autoFillBots is the
   *  default; `bots <on|off>` flips THIS (config is as-const). */
  private squadBots: boolean = GameConfig.coop.autoFillBots;
  // Stairwell door interact latch (rising-edge only; see update()).
  private doorInteractWasDown: boolean = false;
  private lastTime = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.engine = new Engine(canvas, true, {
      antialias: true,
      stencil: true,
      powerPreference: 'high-performance'
    });
    this.scene = new Scene(this.engine);
    // v8: route DOM keyboard/pointer events from the canvas into the scene
    // (scene.inputManager). Keyboard events land on the FOCUSED element —
    // the input system focuses the canvas on pointer-down, and the GUI's
    // onPreKeyboardObservable path (ADT.focusedControl) consumes them.
    this.scene.attachControl(true, true, true);
    this.scene.clearColor = new Color4(0.05, 0.06, 0.09, 1);
    this.scene.fogMode = Scene.FOGMODE_EXP2;
    this.scene.fogDensity = 0.006;
    this.scene.fogColor = new Color3(0.05, 0.06, 0.09);

    // gore (scaffold) — must exist before buildWorld: the combat glue
    // below is what buildWorld's dummies register into, and the world
    // spawns during construction (constructor order matters here).
    this.gore = new GoreSystem(this.scene);
    this.settings = new SettingsSystem();
    // AUDIO (task 16): the SFX engine (sample bank first, the procedural
    // synth is the fallback — an event is never silent) and the music
    // player (menu/run loops from src/assets/audio/music).
    this.audio = new AudioEngine(this.settings);
    this.musicPlayer = new MusicPlayer(this.settings, this.eventBus, this.audio);
    // LIVE SETTINGS (2026-12-04): this hook was dormant — dev-panel
    // changes only took effect on the next play/load. Now: volumes →
    // audio, music on/off → music player, sensitivity/fov → controller.
    this.settings.onChanged = (s) => {
      this.audio.applySettings(s);
      this.musicPlayer.applySettings(s);
      this.player?.controller.applySettings(s);
      if (s.musicEnabled) {
        this.musicPlayer.setEnabled(true);
        // the last-queued track may not fit the current screen (boot
        // queued the menu loop; the user enables music mid-run) —
        // reselect; a matching track is left mid-song where it was.
        const want = this.musicTrackForScreen();
        if (this.musicPlayer.currentName !== want) this.musicPlayer.playByName(want);
      } else {
        this.musicPlayer.setEnabled(false);
      }
    };
    // Autoplay policy: the AudioContext can only start from a user
    // gesture — the FIRST pointer/key down unlocks it, pre-decodes the
    // hot samples (so the run's first shots land) and starts the music
    // for the current screen.
    const unlockAudio = (): void => {
      if (this.audioUnlocked) return;
      this.audio.unlock();
      const pitches: Record<string, number> = {};
      for (const [name, v] of Object.entries(GameConfig.audio.sfx)) {
        if (v.pitch !== undefined) pitches[name] = v.pitch;
      }
      this.audio.samples.setPitches(pitches);
      const warm: string[] = [];
      for (const v of Object.values(GameConfig.audio.sfx)) {
        for (const f of v.files ?? []) warm.push(f);
      }
      this.audio.samples.warm(warm);
      // music for the current screen (default: OFF — SFX only, 2026-12-04;
      // a suspended context queues it, the engine's onRunning starts it
      // later — and only if music is actually enabled)
      this.musicPlayer.playByName(this.musicTrackForScreen());
      // A context created outside a user activation starts SUSPENDED —
      // don't declare the unlock done; the NEXT gesture (any click/key)
      // resumes it and the onRunning hooks start the queued audio.
      const n = this.audio.audioNodes();
      this.audioUnlocked = !!(n && n.ctx.state === 'running');
    };
    this.onFirstGesture = unlockAudio;
    window.addEventListener('pointerdown', unlockAudio);
    window.addEventListener('keydown', unlockAudio);

    // combat glue (task 5): the damage pipeline was defined but never
    // constructed — weapon hits never reached enemies. Now: hit mesh →
    // registry → takeDamage; death → stats + gore + the task-11
    // kill hook (XP by tier, loot drop, profile history).
    this.registry = new EntityRegistry();
    this.stats = new StatsSystem();
    // --- SFX WIRING (task 16): bus events → semantic samples. Every
    // play() is bank-first with the procedural synth as fallback, so a
    // missing/undecodable file never silences an event.
    // displayName → id (the WeaponFired payload carries the displayName;
    // the sfx map is keyed by id)
    const idByDisplay: Record<string, string> = Object.fromEntries(
      Object.values(WEAPONS).map((w) => [w.displayName, w.id])
    );
    this.eventBus.on(GameEvents.WeaponFired, (e) => {
      const p = e as { weapon: string; id?: string };
      if (p.weapon === 'Melee') {
        // a LANDED swing (WeaponFired fires only when hits > 0)
        this.audio.play('meleeHit', AUDIO.sfx.meleeHit);
        return;
      }
      const id = p.id ?? idByDisplay[p.weapon] ?? 'pistol';
      const key = `shoot_${id}`;
      this.audio.play(key, AUDIO.sfx[key]);
    });
    this.eventBus.on(GameEvents.WeaponSwung, () => {
      this.audio.play('melee', AUDIO.sfx.melee);
    });
    // 12-17T: WIRE THE RELOAD SOUNDS. reload_<id> cues (+ startSilent for
    // the shotgun pump) lived in AUDIO since 12-05 — user decree
    // "different reload type per gun" — with ZERO subscribers, so every
    // reload was SILENT and an empty-mag auto-reload gave the player no
    // feedback at all (telemetry 12-17: four clicks / 1.3 s of total
    // silence mid-ADS = "you CANNOT shoot while ADS'ing"). 'start' speaks
    // for normal guns; startSilent guns (shotgun) speak at 'end'.
    this.eventBus.on(GameEvents.WeaponReload, (e) => {
      const p = e as { weapon: string; phase?: string };
      const id = idByDisplay[p.weapon] ?? 'pistol';
      const key = `reload_${id}`;
      const cfg = AUDIO.sfx[key];
      if (!cfg) return;
      if ((p.phase === 'start' && !cfg.startSilent) || (p.phase === 'end' && cfg.startSilent)) {
        this.audio.play(key, cfg);
      }
    });
    this.eventBus.on(GameEvents.WeaponHit, (e) => {
      const p = e as { mesh?: Mesh | TransformNode | null };
      // hitmarker only when the shot resolved to a living entity — wall
      // hits stay quiet (impact SFX rides the death/gore path)
      if (p.mesh && this.registry.resolve(p.mesh)) {
        this.audio.play('hitmarker', AUDIO.sfx.hitmarker);
      }
    });
    this.eventBus.on(GameEvents.EntityDied, () => {
      this.audio.play('enemyDeath', AUDIO.sfx.enemyDeath);
    });
    this.eventBus.on(GameEvents.ActorDied, (e) => {
      const p = e as { actor: Actor };
      if (p.actor.isPlayer) {
        this.audio.play('playerDown', AUDIO.sfx.playerDown);
      }
    });
    this.eventBus.on(GameEvents.LootPicked, () => {
      this.audio.play('pickup', AUDIO.sfx.pickup);
    });
    this.damagePipeline = new DamagePipeline(
      this.eventBus,
      this.registry,
      this.stats,
      {
        onEntityDied: (entity, point) => this.onEnemyKilled(entity, point)
      },
      this.gore
    );
    // death cleanup for the Game's enemy list (enemies array + registry).
    // 2026-12-03: a dead dummy's CORPSE stays — it collapses and remains a
    // shootable target until it is torn apart (purgeCorpse → onPurged) or
    // decays.
    this.eventBus.on(GameEvents.EntityDied, (e) => {
      const p = e as { entity: EnemyBase };
      // range targets self-manage (2 s re-erect on the SAME station — the
      // respawn reuses the same meshes), so they must STAY registered.
      if (p.entity instanceof RangeTarget) return;
      // a collapsed corpse (dummy OR built enemy) stays in the list +
      // registry — it remains a shootable target until torn apart or it
      // decays (purgeCorpse → onPurged does the removal)
      if (p.entity instanceof EnemyBase && p.entity.corpseRemains) return;
      if (p.entity instanceof EnemyBase) {
        const idx = this.enemies.indexOf(p.entity);
        if (idx >= 0) this.enemies.splice(idx, 1);
        this.registry.unregister(p.entity);
      }
    });
    // loot pickup (task 11): orb collected → inventory (auto-applied
    // mods, re-ordered with the level mods) + run stats + a little XP +
    // the profile's lifetime counter.
    this.eventBus.on(GameEvents.LootPicked, (e) => {
      const p = e as { item: ItemData };
      this.inventory.add(p.item);
      this.refreshPlayerMods();
      this.stats.pickups += 1;
      this.leveling.addXp(GameConfig.leveling.xp.loot);
      if (this.profile) {
        this.profile.history.lootCollected += 1;
        this.profileDirty = true;
      }
    });
    // player downed/died (task 11): lifetime history + streak reset.
    // Bots die too — only the player's own deaths count here.
    this.eventBus.on(GameEvents.ActorDied, (e) => {
      const p = e as { actor: Actor; downed: boolean };
      if (p.actor !== this.player) return;
      this.stats.livesLost += 1;
      this.killStreak = 0;
      if (this.profile) {
        this.profile.history.deaths += 1;
        this.profileDirty = true;
      }
    });

    // Fullscreen / ultrawide scaling hook
    window.addEventListener('resize', () => {
      this.engine.resize();
      this.applyUiScale();
    });

    this.buildWorld();
    this.applyUiScale();
  }

  /**
   * HUD scale: 1080p baseline × render-height ratio (clamped 1–1.5).
   * 3440×1440 → 1.33, so the ultrawide desktop gets proportionally sized
   * HUD/map text instead of 1080p pixels stretched across 1.5x the glass.
   * The 3D view needs no help — the camera derives aspect from the viewport.
   */
  private applyUiScale(): void {
    const s = Math.min(1.5, Math.max(1, this.engine.getRenderHeight() / 1080));
    this.hud.setScale(s);
  }

  private buildWorld(): void {
    // assets (task 6): packs are data (public/assets/**/manifest.json),
    // indexed at build time — the registry just serves them at runtime
    this.assets = new AssetRegistry(this.scene);

    // map (2026-12-04): arena = the wave gameplay map; range = the
    // weapon-tuning sandbox. The boot choice is persisted (GameConfig.map)
    // so a reboot lands where the user last was.
    // ?map=<kind> forces a map for testing; otherwise the persisted boot
    // choice lands where the user last was (2026-12-11: all five maps are
    // boot- and menu-selectable, not just arena/range)
    const dbgRaw = new URLSearchParams(window.location.search).get('map') ?? '';
    const dbgMap = (MAP_ORDER as string[]).includes(dbgRaw) ? (dbgRaw as MapKind) : null;
    this.map = this.makeMap(dbgMap ?? this.loadMapChoice());
    this.map.build();

    // pathfinding (task 10): 1 m A* grid from the arena's collider boxes —
    // same colliders the player pushes against, so paths stay honest
    this.pathfinder = new PathGrid(GameConfig.arena.size, 1.0, this.map.getColliders());
    // enemy builder (task 10): store + spawner + authoring screen
    this.enemyBuilder = new EnemyBuilder(this.scene, this.gore, this.pathfinder, this.eventBus, () => this.getCombatants(), () => this.player, (inst) => {
      this.enemies.push(inst);
      // EVERY spawned enemy joins the mesh→entity registry (its part meshes
      // were registered on the entity in the ctor) so DamagePipeline.resolve
      // can route shots/melee to takeDamage. Wave enemies skipped this for
      // the whole wave era → unkillable (see EnemyInstance note).
      this.registry.register(inst);
      // corpse purge (torn apart / decay / eclear) → drop from the lists
      inst.onPurged = () => this.onEnemyPurged(inst);
    });
    void this.enemyBuilder.loadFromDataFile(); // merges public/assets/enemies/enemies.json (defaults are the fallback)

    // player
    const spawn = this.map.playerSpawn.clone();
    spawn.y = GameConfig.player.eyeHeight;
    this.player = new Player(this.scene, this.eventBus, this.canvas, this.map.getColliders(), spawn, this.gore);
    // footsteps ride the shared SFX engine (task 16); squad bots stay
    // silent (no 3D panning yet)
    this.player.controller.sfx = this.audio;
    // the historic spawn faces +z (the arena's red-pad side / the range's
    // 10 m stations — both sit at +z from their firing line)
    this.player.controller.setLookDir(new Vector3(0, 0, 1));
    // Invisible ramp: stair/ctf maps provide a terrain height function so the
    // player slides up/down slopes without fighting step colliders
    // (rewireGroundHeight re-points it on every hot-swap too).
    this.rewireGroundHeight();

    // target dummies (player copies) are spawned by beginRun — the run
    // start is the single spawn point, so a first boot with a saved
    // profile doesn't double-spawn (beginRun runs after buildWorld there).

    // co-op squad (task 4): slot 0 = the player; fill() auto-fills the rest
    // with cat bots — solo-playable, any class combo (decision 14).
    this.squad = new Squad(this.scene, this.eventBus, this.canvas, this.map.getColliders(), this.gore);
    this.squad.setPlayer(this.player);
    // Target list is mode-aware (task 8): PvE = the dummy pool, PvP = the
    // enemy team's actors. Both satisfy Combatant, so the brain never cares.
    this.squad.setEnemiesProvider(() => (
      this.modeManager.active
        ? this.actorsOf('blue')
        // dead dummies (collapsed corpses) are targets of the player, not
        // of the bots — they don't fight back and shouldn't pull aggro
        : this.enemies.filter((e) => !(e instanceof TestDummy && e.isDead))
    ));

    // PvP team (task 8): a bots-only squad parked at the blue spawn pad,
    // hidden while PvE — the mode manager wakes it for the modes.
    const teamSpawns = this.map.getTeamSpawns();
    this.pvpTeam = new Squad(this.scene, this.eventBus, this.canvas, this.map.getColliders(), this.gore, {
      team: 'blue',
      withPlayer: false,
      size: GameConfig.pvp.teamSize
    });
    this.pvpTeam.setAnchor(() => this.pvpTeam.leadActor()?.controller.position ?? teamSpawns.blue);
    this.pvpTeam.setEnemiesProvider(() => this.actorsOf('red'));
    this.pvpTeam.fill();
    this.pvpTeam.setActive(false); // parked until a mode starts

    // Collider wiring for ground-snap + auto-step (2026-12-11 fix): each
    // controller keeps ITS OWN collider array for step-up/ground detection;
    // push-out collision comes from the ctor closure. Nobody called
    // setColliders on initial load, so the arrays stayed empty and every
    // staircase in the game was unclimbable (see STAIRWELL_FAILURE.md).
    const liveColliders = this.map.getColliders();
    this.player.controller.setColliders(liveColliders);
    for (const a of this.squad.slots) if (a) a.controller.setColliders(liveColliders);
    for (const a of this.pvpTeam.actors()) a.controller.setColliders(liveColliders);

    this.modeManager = new ModeManager(this.eventBus, () => this.actorsOf('red'), () => this.pvpTeam.actors(), teamSpawns, (on) => this.pvpTeam.setActive(on));

    // weapons (task 5): the three ROLE slots are filled in beginRun from the
    // profile loadout — no weapon exists before a profile is active.
    this.weapons = new WeaponSlots(this.scene, this.eventBus);
    // melee (2026-12-03, task 15 slice 1): the action behind the `melee`
    // keybind (Digit9/KeyV — the user's iCUE sniper side-button remaps to
    // top-row 9). Not a loadout slot: it fires from the keybind edge only.
    this.melee = new MeleeWeapon(this.scene, this.eventBus, GameConfig.player.melee);
    this.melee.attachToCamera(this.player.controller.camera);
    // The strike rays must pass THROUGH the player's own body AND their own
    // viewmodels: the visible arms (avatar) and the gun/fist (parented to
    // the camera) sit inside the punch cone and would stop every ray before
    // it reaches the enemy behind (self-hits are pipeline no-ops, but the
    // occlusion still killed the punch — "top-row 9 does nothing").
    // Player/Actor is NOT an EntityBase (registry only maps entities), so
    // the self-test walks the parent chain to the avatar root OR the camera
    // (viewmodels parent there). Everything else still occludes normally.
    // (the camera is typed FreeCamera — cast for the identity check; at
    // runtime every Node walks parent the same way)
    const cam = this.player.controller.camera as unknown as TransformNode;
    this.melee.excludeMesh = (m) => {
      let node: (Mesh | TransformNode) | null = m;
      for (let i = 0; node && i < 16; i++) {
        if (node === this.player.root || node === cam) return true;
        node = node.parent as (Mesh | TransformNode) | null;
      }
      return false;
    };
    this.melee.onStrike = (n) => {
      if (n > 0) this.player.controller.addRecoil(GameConfig.player.melee.recoil * Math.min(2, n));
    };
    // viewmodel swap on role switch: old detaches, new attaches to camera
    this.eventBus.on(GameEvents.WeaponSwitched, () => {
      const cam = this.player.controller.camera;
      for (const w of this.weapons.allEquipped()) w.detachFromCamera();
      const active = this.weapons.currentWeapon as HitscanWeapon | null;
      if (active) active.attachToCamera(cam);
      // ADS wiring (2026-12-04): per-weapon zoom FOV on the controller +
      // the aim-state hook every weapon reads to raise its viewmodel.
      // 2026-12-05: reads `active.def.ads` — the old `active.ads` was
      // undefined (WeaponBase has no such field), so every 1/2/3 SWITCH
      // dropped to the global baseFov×fovScale fallback (0.473) instead of
      // the per-weapon fov (loadLoadout read it correctly, which is why
      // boot-equipment looked fine).
      this.player.controller.adsFov = active?.def.ads?.fov ?? null;
      for (const w of this.weapons.allEquipped()) {
        w.aimState = () => this.player.controller.isAds;
      }
    });

    // ui + admin
    this.hud = new HUD(
      this.scene,
      this.canvas,
      this.eventBus,
      () => this.weapons.currentWeapon?.name ?? '—',
      () => this.ammoString(),
      this.player,
      () => [this.squad.aliveCount(), this.squad.slots.length],
      () => this.mapData()
    );
    this.debug = new DebugOverlay(this.scene, this.canvas, this.engine, () => this.debugInfo());
    // task 9: the action registry is the single command bus — the on-screen
    // admin panel and the headless __cop bridge both execute through it.
    this.actionRegistry = new ActionRegistry();
    this.registerConsoleCommands();
    this.devConsole = new AdminPanel(this.scene, this.canvas, this.actionRegistry);
    this.devConsole.onToggle = (open) => {
      this.consoleOpen = open;
      this.eventBus.emit(GameEvents.ConsoleToggled, open);
      // the admin panel was opened from the paused menu: when it closes
      // on its own (Esc / close button), go back to the MENU, not the world
      if (!open && this.adminFromMenu && this.mainMenu) {
        this.adminFromMenu = false;
        this.mainMenu.setRootVisible(true);
      }
    };
    // headless bridge (task 9): automation drives the SAME registry the
    // panel runs — __cop.run('chop armL'), __cop.readouts(), __cop.help().
    // (window.__game in main.ts stays for older probes.)
    (window as unknown as {
      __cop: { run: (l: string) => string; readouts: () => Record<string, string>; help: () => string };
    }).__cop = {
      run: (l: string) => this.actionRegistry.run(l),
      readouts: () => this.actionRegistry.readoutMap(),
      help: () => this.actionRegistry.help()
    };
    // Freecam debug: ?freecam=1 creates a free camera puppeteer can drive.
    // The player controller's camera is disabled so it stops fighting.
    if (new URLSearchParams(window.location.search).has('freecam')) {
      const fc = new FreeCamera('freecam', new Vector3(0, 5, 10), this.scene);
      fc.minZ = 0.05;
      fc.maxZ = 200;
      fc.attachControl(this.canvas, true);
      this.scene.activeCamera = fc;
      // Disable the player controller's camera so it stops overwriting
      if (this.player && this.player.controller) {
        this.player.controller.camera.setEnabled(false);
      }
      (window as any).__freecam = fc;
      console.log('FRECAM ACTIVE');
    }

    // leveling (task 11): XP/level/skill points on the profile (the
    // persistence unit). The run binds the profile in beginRun; level-up
    // rewards rebuild the player's stat layer (Game owns the order).
    this.leveling = new LevelSystem(this.player.stats, this.eventBus);
    this.leveling.onLevelUp = () => this.refreshPlayerMods();
    // inventory (task 11 wiring): items persist in their own localStorage
    // key and stack modifiers on the SAME PlayerStats layer as leveling
    // (level mods first, item mods on top — refreshPlayerMods).
    this.inventory = new Inventory(this.player.stats);
    // pve wave spawner (task 11): endless waves composed from the
    // builder's definitions (tier unlocks + wave scaling in GameConfig).
    // Built after the HUD — the wave events feed its banner/rows.
    // beginRun starts the sequence (GameConfig.waves.autoStart).
    this.spawner = new EnemySpawner(this.enemyBuilder, {
      playerPos: () => this.player.controller.position,
      arenaHalf: GameConfig.arena.size / 2,
      onWaveStarted: (wave, total) => {
        this.eventBus.emit(GameEvents.WaveStarted, { wave, total });
      },
      onWaveComplete: (wave) => {
        const bonus = GameConfig.leveling.xp.waveBonus * wave;
        this.leveling.addXp(bonus);
        if (this.profile) {
          this.profile.history.bestRun = Math.max(this.profile.history.bestRun, wave);
          this.profileDirty = true;
        }
        this.eventBus.emit(GameEvents.WaveComplete, { wave, bonusXp: bonus });
      }
    });

    // firing input (left pointer button while pointer-locked — pointer
    // events, see onFireDown)
    this.canvas.addEventListener('pointerdown', this.onFireDown);
    // 12-17U: legacy mouse channel — second trigger path for drivers that
    // eat the Pointer Event stream during button chords (see onLegacy*).
    window.addEventListener('mousedown', this.onLegacyMouseDown, true);
    window.addEventListener('mouseup', this.onLegacyMouseUp, true);
    // trigger release (window-level — see onFireUp)
    window.addEventListener('pointerup', this.onFireUp);
    // 12-17U INPUT SCOPE: passive raw-event taps feed the corner overlay
    window.addEventListener('pointerdown', this.scopeTap, true);
    window.addEventListener('pointerup', this.scopeTap, true);
    this.scopeSet(localStorage.getItem('cop.scope.v1') !== '0');   // default ON during the hunt
    // RMB is the ADS button (2026-12-03): suppress the browser context menu
    // so right-click never pops it while aiming.
    // Window-level (not canvas): a right button from ANYWHERE — including
    // a driver-corrupted RMB the browser hit-tests off-canvas — must never
    // open the context menu: the menu steals focus, which kills the
    // pointer lock, which starts the whole trapped-mouse chain
    // (2026-12-05).
    window.addEventListener('contextmenu', this.onContextMenu);

    this.lan.onStatusChanged(() => this.eventBus.emit(GameEvents.LanStatusChanged, this.lan.status));

    // Passive input telemetry (2026-12-04): start recording BEFORE the run
    // begins so the first boot events are in the log — the diagnosis for
    // "RMB held + LMB click = no shot" comes back from a normal play
    // session, no dev console needed (see GameConfig.telemetry).
    inputProbe.configureTelemetry(GameConfig.telemetry.inputLogUrl, GameConfig.telemetry.flushMs);

    // boot flow (task 3): existing profile → straight into the run;
    // no profile → creation screen (name + class) over the live arena
    const existing = ProfileStore.load();
    // ?autostart=1 (debug): force a fresh profile into the run, skip menu
    const autostart = new URLSearchParams(window.location.search).has('autostart');
    if (autostart && !existing) {
      const now = Date.now();
      const fresh: PlayerProfile = {
        id: 'p_auto_' + now.toString(36),
        name: 'debug', classId: 'hunter',
        level: 1, xp: 0, skillPoints: 0,
        createdAt: now, lastPlayedAt: now,
        history: { runs: 0, kills: 0, deaths: 0, damageDealt: 0, damageTaken: 0, lootCollected: 0, longestStreak: 0, bestRun: 0 },
        vault: [], mail: [],
        loadout: defaultLoadout('hunter'),
      };
      this.beginRun(fresh);
    } else if (existing) {
      this.beginRun(existing);
    } else {
      this.showCreation(null);
    }
  }

  /** Show the creation screen; player input gated until launch. */
  private showCreation(existing?: PlayerProfile | null): void {
    this.player.controller.inputEnabled = false;
    this.player.controller.preview = true; // orbit the avatar so the pick is visible
    this.player.controller.previewFrame = 'select'; // avatar left of centre (select layout)
    if (document.pointerLockElement) document.exitPointerLock();
    // canvas focus routes keyboard to the GUI's focused control (v8)
    this.canvas.focus();
    this.creation = new CreationScreen(
      this.scene,
      this.canvas,
      {
        onClassSelected: (classId) => {
          const preset = GameConfig.classes[classId];
          this.player.avatar.setTint(preset.color, preset.darkColor, preset.emissive);
        },
        // the preview avatar wears the picked skin live (see it before you commit)
        onSkinSelected: (skinId) => {
          this.player.applySkinPack(skinId, this.assets);
        },
        onLaunch: (name, classId, loadout, skin) => {
          this.creation?.dispose();
          this.creation = null;
          const reentry = this.reentryProfile;
          this.reentryProfile = null;
          if (reentry) {
            // CLASS SELECT re-entry (2026-12-03): UPDATE the existing
            // profile (level/XP/history/skills carry over; class, name,
            // skin and loadout become what was just picked) instead of
            // throwing the old one away.
            reentry.name = name;
            reentry.classId = classId;
            reentry.skin = skin;
            reentry.loadout = normalizeLoadout(loadout, classId);
            reentry.lastPlayedAt = Date.now();
            this.profileDirty = true;
            this.beginRun(reentry);
          } else {
            this.beginRun(ProfileStore.newProfile(name, classId, loadout, skin));
          }
        },
        // the creation screen's KEYBINDS button opens the settings page on
        // top (a later-created ADT renders above the creation ADT)
        onKeybinds: () => this.openSettings()
      },
      existing?.loadout,
      existing?.skin,
      this.assets.pickerList(),
      existing ? `#${existing.id.slice(-4).toUpperCase()}` : undefined,
      existing?.name
    );
    this.creation.open();
  }

  /** True when the dev console was open (root visible) at settings-open time. */
  private consoleWasOpen = false;
  /** True when the creation screen was up at settings-open time (panel parked). */
  private creationWasOpen = false;

  /**
   * Open the keybinds settings page (controls pass). Entry points: the
   * settings key (default Esc) while NOT pointer-locked, the creation
   * screen's KEYBINDS button, or dev console `binds`. While it is up the
   * player controller is gated and the page owns the keyboard (capture
   * phase); the settings key — or a click-away close — calls closeSettings.
   *
   * The panel is hosted on the DEV CONSOLE's ADT (verified v8 constraint:
   * two CreateFullscreenUI ADTs → the first one swallows all canvas
   * pointer events, leaving a second ADT's controls visible but dead).
   * While the page is up the console root is parked so the page is the
   * sole interactive surface; its pre-open visibility is restored on close.
   * (The inventory screen shares the same host + parking pattern.)
   */
  openSettings(fromMenu = false): void {
    if (this.settingsScreen) return;
    const kb = this.player.controller.keybinds;
    if (!kb) return;
    if (document.pointerLockElement) document.exitPointerLock();
    this.player.controller.inputEnabled = false;
    if (fromMenu && this.mainMenu) {
      // From the paused menu: park the MENU (its Esc listener comes off),
      // the console/creation were already parked when the menu opened.
      this.mainMenu.setRootVisible(false);
      this.settingsFromMenu = true;
    } else {
      // park the console root (remember state) and drop any ADT focus so
      // stray characters can't land in the console input under the panel
      this.consoleWasOpen = this.devConsole.isVisible;
      if (this.consoleWasOpen) this.devConsole.setRootVisible(false);
      // park the creation panel too: v8 fullscreen ADTs pick independently,
      // so a visible creation ADT would also process clicks that hit the
      // settings panel (stray class-card selections behind the veil).
      this.creationWasOpen = this.creation !== null;
      if (this.creationWasOpen && this.creation) {
        this.creation.setPanelVisible(false);
        this.creation.hostTexture.focusedControl = null;
      }
    }
    this.devConsole.hostTexture.focusedControl = null;
    this.canvas.blur();
    this.settingsScreen = new SettingsScreen(this.devConsole.hostTexture, kb, { onClose: () => this.closeSettings() });
    this.settingsScreen.open();
  }

  /** Tear the settings page down and restore normal input/focus. */
  closeSettings(): void {
    if (!this.settingsScreen) return;
    this.settingsScreen.dispose();
    this.settingsScreen = null;
    if (this.settingsFromMenu) {
      // opened from the paused menu → back to the menu (not the console)
      this.settingsFromMenu = false;
      if (this.mainMenu) this.mainMenu.setRootVisible(true);
      this.canvas.focus();
      return;
    }
    if (this.consoleWasOpen) this.devConsole.setRootVisible(true);
    this.consoleWasOpen = false;
    // Re-enable player input ONLY when settings was opened from gameplay
    // (dev-console `binds` / the settings key while un-locked): openSettings
    // gated the controller, and no other path re-opens it. When it was
    // opened over the creation screen the input was already gated by the
    // creation flow (showCreation) and must STAY gated until launch.
    if (!this.creationWasOpen) this.player.controller.inputEnabled = true;
    if (this.creationWasOpen && this.creation) {
      this.creation.setPanelVisible(true);
      this.creation.refocus();
    }
    this.creationWasOpen = false;
    // re-grab canvas focus so the creation screen (if up) keeps working
    this.canvas.focus();
  }

  /**
   * The track for the current screen state: the MAIN loop while a run is
   * live, the MENU loop on any menu/creation screen (2026-12-04: shared by
   * boot, menu close and the music on/off settings transition).
   */
  private musicTrackForScreen(): string {
    const inRun =
      !!this.profile &&
      !this.creation &&
      !this.mainMenu &&
      !this.settingsScreen &&
      !this.builderScreen &&
      !this.inventoryScreen;
    return inRun ? AUDIO.music.main : AUDIO.music.menu;
  }

  // ------------------------------------------------------------------ main menu
  /**
   * Open the paused main menu (2026-12-03, user spec: "Esc should take you
   * to a menu screen with links/buttons to Settings, Keybinds, Admin Panel,
   * Exit and restart… and there should be a return to start screen /
   * selection menu to pick another class"). Same one-ADT hosting + parking
   * as the settings page (§14.19); the world keeps running behind the veil.
   */
  openMainMenu(): void {
    if (this.mainMenu || this.settingsScreen || this.inventoryScreen || this.builderScreen) return;
    // menu feedback + the menu loop (task 16: the run loop pauses here)
    this.audio.play('uiOpen', AUDIO.sfx.uiOpen);
    this.musicPlayer.playByName(AUDIO.music.menu);
    // Capture the lock state BEFORE releasing it (Esc releases the lock
    // on the same keypress — Chrome may or may not have applied it by the
    // time our handler runs, hence the controller's short recent-loss
    // window): a menu opened from locked gameplay re-captures on RESUME.
    this.menuWasLocked = this.player.controller.isLocked || this.player.controller.recentlyUnlocked;
    if (document.pointerLockElement) document.exitPointerLock();
    this.player.controller.inputEnabled = false;
    this.menuWasConsole = this.devConsole.isVisible;
    if (this.menuWasConsole) this.devConsole.setRootVisible(false);
    this.devConsole.hostTexture.focusedControl = null;
    this.menuWasCreation = this.creation !== null;
    if (this.menuWasCreation && this.creation) {
      this.creation.setPanelVisible(false);
      this.creation.hostTexture.focusedControl = null;
    }
    this.canvas.blur();
    this.mainMenu = new MainMenuScreen(this.devConsole.hostTexture, {
      onResume: () => this.closeMainMenu(),
      onMapSwitch: () => this.cycleMap(),
      onClassSelect: () => this.returnToSelect(),
      onKeybinds: () => this.openSettings(true),
      onAdmin: () => this.openAdminFromMenu(),
      onRestart: () => this.restartRun(),
      onExit: () => this.exitToDesktop(),
      sfx: {
        hover: () => this.audio.play('uiHover', AUDIO.sfx.uiHover),
        click: () => this.audio.play('uiSelect', AUDIO.sfx.uiSelect)
      }
    });
    this.mainMenu.open();
  }

  /** Close the menu and restore the world to the state it had.
   *  `restoreLock` (RESUME only): when the menu was opened from locked
   *  gameplay, re-capture the mouse right away — this runs inside the
   *  RESUME click's user activation, so Chrome accepts the request and
   *  the player is aiming on the first frame back instead of hunting
   *  for the canvas with a free mouse. */
  closeMainMenu(restoreLock = true): void {
    if (!this.mainMenu) return;
    this.audio.play('uiClose', AUDIO.sfx.uiClose);
    this.mainMenu.dispose();
    this.mainMenu = null;
    this.adminFromMenu = false;
    this.settingsFromMenu = false;
    // back to the track for the restored screen (was the menu loop)
    this.musicPlayer.playByName(this.musicTrackForScreen());
    if (this.menuWasConsole) this.devConsole.setRootVisible(true);
    this.menuWasConsole = false;
    if (this.menuWasCreation && this.creation) {
      this.creation.setPanelVisible(true);
      this.creation.refocus();
    }
    this.menuWasCreation = false;
    this.player.controller.inputEnabled = true;
    // The menu is disposed above — unlock the re-capture path NOW, before
    // the resume request below (update() recomputes both next frame; the
    // request cannot wait for it — that ordering deadlock was why the
    // old inputEnabled-gated requestLock would have refused here).
    this.player.controller.lockRequestable = true;
    this.canvas.focus();
    if (restoreLock && this.menuWasLocked) this.player.controller.requestLock(true, 'resume');
    this.menuWasLocked = false;
  }

  /** ADMIN PANEL from the menu: the dev console itself (same ADT). Its own
   *  close (Esc/close button) returns to the menu via onToggle. */
  private openAdminFromMenu(): void {
    if (!this.mainMenu) return;
    this.adminFromMenu = true;
    this.mainMenu.setRootVisible(false);
    this.devConsole.setRootVisible(true);
  }

  /**
   * CLASS SELECT: back to the creation screen to pick another class. The
   * run is torn down (waves, enemies, dummies, drops, bots); the profile
   * is kept — onLaunch updates it in place (level/XP/history carry over).
   */
  private returnToSelect(): void {
    if (!this.profile) return;
    this.closeMainMenu(false); // class select needs a free mouse
    if (document.pointerLockElement) document.exitPointerLock();
    this.player.controller.inputEnabled = false;
    this.player.controller.preview = true;
    this.player.controller.previewFrame = 'select';
    this.cleanupRun();
    this.reentryProfile = this.profile;
    this.showCreation(this.profile);
  }

  /** RESTART: same character, fresh run (waves/score reset, profile kept). */
  private restartRun(): void {
    if (!this.profile) return;
    this.closeMainMenu(false); // the fresh run re-locks on the first canvas click
    if (document.pointerLockElement) document.exitPointerLock();
    this.player.controller.inputEnabled = false;
    this.player.controller.preview = true;
    this.player.controller.previewFrame = 'center';
    this.cleanupRun();
    this.beginRun(this.profile);
  }

  /** EXIT: close the tab (browsers may block scripted close — the user
   *  then closes it by hand). */
  private exitToDesktop(): void {
    this.closeMainMenu(false);
    window.close();
  }

  /** Tear down the current run so a fresh run / class pick starts clean.
   *  The player + world survive; everything spawned in the run does not. */
  private cleanupRun(): void {
    this.spawner.reset();
    // built enemies: the builder's own kill+purge pass
    this.enemyBuilder.clear();
    this.enemyBuilder.purgeDead();
    // dummies: purge corpses (gore burst) and live ones alike
    for (const e of [...this.enemies]) {
      if (e instanceof TestDummy) {
        e.purgeCorpse();
        continue;
      }
      // built enemies torn down without a death event — drop the registry
      // entries so a disposed node never resolves to a dead entity (the
      // EntityDied path already unregistered the killed ones)
      this.registry.unregister(e);
      e.dispose();
    }
    this.enemies.length = 0;
    for (const o of this.lootDrops) o.dispose();
    this.lootDrops.length = 0;
    this.squad.clearBots();
    this.stats.reset();
    this.killStreak = 0;
  }

  /**
   * Open the enemy builder screen (task 10 — the roadmap's "authoring tool,
   * dev panel section"). Same one-ADT hosting + console/creation parking as
   * the settings page (§14.19): while it is up it is the sole interactive
   * surface, the player controller is gated, and the world keeps running
   * behind the veil (test spawns are live in the world).
   */
  openBuilderScreen(): void {
    if (this.builderScreen || this.settingsScreen || this.inventoryScreen) return;
    if (document.pointerLockElement) document.exitPointerLock();
    this.player.controller.inputEnabled = false;
    this.consoleWasOpen = this.devConsole.isVisible;
    if (this.consoleWasOpen) this.devConsole.setRootVisible(false);
    this.devConsole.hostTexture.focusedControl = null;
    this.creationWasOpen = this.creation !== null;
    if (this.creationWasOpen && this.creation) {
      this.creation.setPanelVisible(false);
      this.creation.hostTexture.focusedControl = null;
    }
    this.canvas.blur();
    this.builderScreen = new EnemyBuilderScreen(this.devConsole.hostTexture, {
      onClose: () => this.closeBuilderScreen(),
      onTestSpawn: (def, atPlayer) => {
        const pos = atPlayer
          ? this.player.controller.position.clone().add(new Vector3(6, 0, 0))
          : new Vector3(Math.random() * 60 - 30, 0, Math.random() * 60 - 30);
        const inst = this.enemyBuilder.spawnDefinition(def, pos);
        return inst
          ? `${def.name} [${def.tier}] spawned ${atPlayer ? '6 m ahead of you' : 'in the arena'} — aggro ${def.stats.aggroRange} m, watch it path and attack`
          : 'spawn failed (unknown definition)';
      },
      onSave: (def, entry, mapId) => {
        this.enemyBuilder.store.addDefinition(def);
        const set = this.enemyBuilder.store.getSet(mapId)
          ?? { mapId, name: `${mapId} set`, entries: [] };
        set.entries = set.entries.filter((e) => e.defId !== def.id);
        set.entries.push(entry);
        this.enemyBuilder.store.upsertSet(set);
        return {
          message: `saved "${def.id}" live — ${this.enemyBuilder.store.definitions.size} defs, ${this.enemyBuilder.store.sets.size} set(s) now loaded. Try:  enemy ${def.id}`,
          fileJson: JSON.stringify(this.enemyBuilder.store.toFile(), null, 2)
        };
      }
    });
    this.builderScreen.open();
  }

  /** Close the builder screen and restore console/creation state. */
  closeBuilderScreen(): void {
    if (!this.builderScreen) return;
    this.builderScreen.dispose();
    this.builderScreen = null;
    if (this.consoleWasOpen) this.devConsole.setRootVisible(true);
    this.consoleWasOpen = false;
    if (this.creationWasOpen && this.creation) {
      this.creation.setPanelVisible(true);
      this.creation.refocus();
    }
    this.creationWasOpen = false;
    this.canvas.focus();
  }

  /**
   * Open the inventory screen (2026-12-03, user spec: "press I should open to
   * something like [Destiny character screen]"). Hosted on the dev console's
   * ADT (same parking pattern as the settings page — one interactive
   * fullscreen ADT at a time, §14.19). The player's own avatar is shown
   * centre-frame via the creation-style orbit (previewFrame 'center') and
   * the viewmodels are parked so the full body reads clean. While it is up
   * the screen owns the keyboard (capture phase) and the player controller
   * is gated; the world (squad, enemies, PvP teams) keeps simulating behind
   * it — the inventory edits the LIVE profile.loadout, and a changed
   * EQUIPPED weapon rebuilds that role's weapon instance in place.
   */
  openInventory(): void {
    if (this.inventoryScreen || !this.profile) return;
    if (this.creation || this.settingsScreen) return;
    if (document.pointerLockElement) document.exitPointerLock();
    this.player.controller.inputEnabled = false;
    // park the console root (remember state) + drop ADT focus, like settings
    this.consoleWasOpen = this.devConsole.isVisible;
    if (this.consoleWasOpen) this.devConsole.setRootVisible(false);
    this.devConsole.hostTexture.focusedControl = null;
    this.canvas.blur();
    // park viewmodels, then orbit the player's own avatar centre-frame
    for (const w of this.weapons.allEquipped()) w.detachFromCamera();
    this.player.controller.preview = true;
    this.player.controller.previewFrame = 'center';
    const prof = this.profile;
    const kb = this.player.controller.keybinds;
    if (!kb) return;
    this.inventoryScreen = new InventoryScreen(this.devConsole.hostTexture, prof, kb, {
      onClose: () => this.closeInventory(),
      onChange: (equippedChanged) => {
        ProfileStore.save(prof);
        if (equippedChanged) this.loadLoadout(prof);
      }
    }, this.inventory);
    this.inventoryScreen.open();
  }

  /** Tear the inventory down and restore the first-person view. */
  closeInventory(): void {
    if (!this.inventoryScreen) return;
    this.inventoryScreen.dispose();
    this.inventoryScreen = null;
    this.player.controller.preview = false; // normal update re-pins the camera to the eye
    this.weapons.currentWeapon?.attachToCamera(this.player.controller.camera);
    if (this.consoleWasOpen) this.devConsole.setRootVisible(true);
    this.consoleWasOpen = false;
    this.canvas.focus();
  }

  /** Activate a profile and go live: class stats + tint applied, run begins. */
  private beginRun(profile: PlayerProfile): void {
    this.profile = profile;
    profile.history.runs += 1;
    // the run loop takes over from the menu loop (task 16)
    this.musicPlayer.playByName(AUDIO.music.main);
    this.loadLoadout(profile); // task 5: build the three role weapons
    this.player.applyProfile(profile); // also emits PlayerProfileLoaded (task 4)
    this.player.applySkinPack(profile.skin, this.assets); // task 6: wear the profile's skin
    // leveling (task 11): the run starts from the profile's PERSISTED
    // level — applyProfile just reset the stat layer to the class preset,
    // so the level bonuses and item mods come back on top.
    this.leveling.bind(profile);
    this.refreshPlayerMods();
    // wave loop (task 11): a fresh run is a fresh sequence (no leftover
    // state from the previous one); auto-start per config.
    this.spawner.reset();
    this.stats.reset();
    this.killStreak = 0;
    // range mode (2026-12-04): NO wave spawner — the sandbox stays quiet
    // so weapon tuning is not fought for. Arena runs auto-start as before.
    if (GameConfig.waves.autoStart && !this.isRange() && !(this.map instanceof StaircaseMap) && !(this.map instanceof CTFMap) && !(this.map instanceof TrainingMap) && !(this.map instanceof HotelMap)) this.spawner.start();
    this.profileDirty = false;
    this.profileSaveTimer = 0;
    ProfileStore.save(profile);
    this.player.controller.preview = false; // leave the creation-screen orbit
    this.player.controller.inputEnabled = true;
    // co-op crew (task 4): bots auto-fill the empty slots — 2026-12-03
    // (user: "the two purple cats do not need to follow me around") this is
    // OFF by default; the reference model is the player-copy dummies.
    // `bots on` (dev panel) re-enables + fills for a session.
    if (this.squadBots) this.squad.fill();
    // target dummies (player copies) reappear on every run — cleanupRun
    // tore them down for the restart/class-select, so a fresh run spawns
    // a fresh row (same count as the first boot). On the RANGE the
    // destructible station targets persist instead (spawnRangeTargets is
    // idempotent — they were built with the map, not the run).
    if (this.isRange()) this.spawnRangeTargets();
    else if (!(this.map instanceof StaircaseMap) && !(this.map instanceof CTFMap) && !(this.map instanceof HotelMap)) this.spawnDummy(GameConfig.enemy.dummy.count);
    this.eventBus.emit(GameEvents.GameStarted);
  }

  /**
   * Build the three role weapons from the profile loadout (task 5,
   * decision 16). Unknown ids fall back to the class default for that
   * role, then to the pistol — a loadout never boots an empty slot.
   */
  private loadLoadout(profile: PlayerProfile): void {
    const cam = this.player.controller.camera;
    const keep = this.weapons.currentIndexSlot; // active role — restored below
    this.weapons.dispose();
    const defaults = defaultLoadout(profile.classId);
    const kit = profile.loadout ?? defaults;
    const built: (HitscanWeapon | null)[] = [];
    this.weapons.roles.forEach((role, i) => {
      const rack = kit[role] ?? defaults[role];
      const id = rack?.equipped ?? defaults[role].equipped ?? 'pistol';
      const def = WEAPONS[id] ?? WEAPONS['pistol'];
      const w = new HitscanWeapon(this.scene, this.eventBus, def);
      w.attachOwner(this.player); // kill credit on hits (task 5)
      w.buildViewModel();
      built[i] = w;
    });
    this.weapons.equipAll(built); // equipAll resets the active slot to primary...
    if (built[keep]) this.weapons.equip(keep, built[keep]); // ...restore the role that was active
    this.weapons.currentWeapon?.attachToCamera(cam);
    // ADS wiring on run start (same as on switch, 2026-12-04): per-weapon
    // zoom FOV on the controller + the aim-state hook every weapon reads
    // to raise its viewmodel; the control hint re-teaches a fresh run.
    const active = this.weapons.currentWeapon as HitscanWeapon | null;
    this.player.controller.adsFov = active?.def.ads?.fov ?? null;
    for (const w of this.weapons.allEquipped()) {
      w.aimState = () => this.player.controller.isAds;
    }
    this.hud.showHint();
    if (this.map instanceof StaircaseMap || this.map instanceof CTFMap || this.map instanceof HotelMap) this.hud.hideHint();
  }

  private debugInfo(): string {
    const p = this.player.controller.position;
    const who = this.profile ? `${this.profile.name} (${GameConfig.classes[this.profile.classId].displayName})` : 'guest';
    const state = this.player.isDowned ? ' | DOWN' : this.player.isDead ? ' | DEAD' : '';
    return `pos ${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)} | squad ${this.squad.aliveCount()}/${this.squad.slots.length} | hp ${Math.ceil(this.player.hp)}/${this.player.maxHp}${state} | ${who}`;
  }

  /** World positions for the HUD map/radar (task 4). The range is a
   *  120×150 sheet centred at z=55, so its radar frame differs from the
   *  square arena's (same HudMapData shape — size drives the scale). */
  private mapData(): HudMapData {
    const range = this.map instanceof RangeMap;
    return {
      playerPos: this.player.controller.position,
      squad: this.squad.slots
        .filter((a): a is NonNullable<typeof a> => a !== null)
        .map((a) => ({ name: a.name, pos: a.controller.position })),
      enemies: this.enemies.map((e) => ({ pos: e.position })),
      safePos: this.player.respawnPoint,
      arenaCenter: range ? new Vector3(0, 0, 55) : new Vector3(0, 0, 0),
      arenaSize: range ? 150 : GameConfig.arena.size
    };
  }

  /**
   * An enemy died (the DamagePipeline hook, task 11): XP by tier, a loot
   * roll, and the profile's lifetime history.
   *
   * Credit goes to the KILLER — the player's own kills pay XP and drop
   * loot; a squad bot's kill is a team win but has nowhere to persist
   * (solo = one profile), so no XP/loot on those. Test dummies are pure
   * targets and drop nothing either.
   */
  private onEnemyKilled(entity: EnemyBase, point: Vector3): void {
    if (!(entity instanceof EnemyInstance)) return;
    if (entity.lastAttacker !== this.player) return;
    const tier = entity.def.tier;
    this.leveling.addXp(GameConfig.leveling.xp.kill[tier]);
    if (!this.profile) return;
    this.profile.history.kills += 1;
    this.killStreak += 1;
    this.profile.history.longestStreak = Math.max(this.profile.history.longestStreak, this.killStreak);
    // "best single-run score" = the deepest wave reached (endless game,
    // goal 23 — the wave number IS the score).
    this.profile.history.bestRun = Math.max(this.profile.history.bestRun, this.spawner.wave);
    // Loot: miss chance by tier — bosses ALWAYS drop (the map climax pays),
    // trash mostly doesn't.
    const miss = tier === 'boss' ? 0 : tier === 'miniboss' ? 0.1 : tier === 'champion' ? 0.3 : 0.5;
    const item = rollGruntLoot(miss);
    if (item) {
      this.lootDrops.push(new LootDrop(this.scene, point, item, GameConfig.loot.pickupRadius, this.eventBus));
    }
    this.profileDirty = true;
  }

  /**
   * Rebuild the player's stat layer (task 11): clear, then level bonuses,
   * then inventory item mods on top, then re-derive maxHp from the layer
   * (a level up while fighting raises the bar immediately; items can push
   * it further). Called on run start (after the class-preset reset in
   * applyProfile), on every level up, and on every inventory change.
   */
  private refreshPlayerMods(): void {
    this.player.stats.clearModifiers();
    this.leveling.applyLevelMods(this.player.stats);
    this.inventory.applyModsOnly();
    this.player.maxHp = this.player.stats.stat('maxHp');
    if (this.player.hp > this.player.maxHp) this.player.hp = this.player.maxHp;
  }

  // ------------------------------------------------------------------ testing

  /** Spawn n test dummies at spread positions.
   *  2026-12-03 (user): each dummy is a COPY OF THE PLAYER — same class
   *  tint + skin pack — standing as a reference model you can walk around.
   *  On death the body collapses and stays shootable (see TestDummy). */
  spawnDummy(n = 1): void {
    const ref = {
      classId: this.profile?.classId ?? 'hunter',
      skin: this.profile?.skin
    };
    for (let i = 0; i < n; i++) {
      const d = new TestDummy(this.scene, new Vector3(-4 + i * 8, 0, -18), this.gore, ref, this.assets);
      // face the player so the reference reads from the spawn angle
      // (lenient: at first boot the player may not exist yet)
      const playerPos = this.player?.controller.position;
      if (playerPos) {
        const toPlayer = playerPos.subtract(d.root.position);
        if (toPlayer.lengthSquared() > 0.01) {
          d.root.rotation.y = Math.atan2(toPlayer.x, toPlayer.z);
        }
      } else {
        d.root.rotation.y = Math.PI; // face the (default) player spawn
      }
      // bus feed: damage/death events reach the pipeline (task 5 wiring);
      // the EntityDied subscription keeps the corpse (corpseRemains gate).
      d.attachBus(this.eventBus);
      d.onPurged = () => this.onDummyPurged(d);
      this.registry.register(d);
      this.enemies.push(d);
    }
  }

  /** A built enemy's corpse was purged (torn apart / decay / eclear) —
   *  drop it from the live lists now (mirrors the dummy purge). */
  private onEnemyPurged(e: EnemyInstance): void {
    const idx = this.enemies.indexOf(e);
    if (idx >= 0) this.enemies.splice(idx, 1);
    this.registry.unregister(e);
  }

  /** A dummy's corpse was purged (torn apart / decay / dclear) — drop it
   *  from the live lists now. */
  private onDummyPurged(d: TestDummy): void {
    const idx = this.enemies.indexOf(d);
    if (idx >= 0) this.enemies.splice(idx, 1);
    this.registry.unregister(d);
  }

  // ------------------------------------------------- shooting range (2026-12-04)

  /** Boot map choice (persisted — `gamemap <name>` writes it): 'arena'
   *  (default) or 'range' (the sandbox). */
  private loadMapChoice(): MapKind {
    try {
      const v = localStorage.getItem(GameConfig.map.storageKey);
      if (v && (MAP_ORDER as string[]).includes(v)) return v as MapKind;
    } catch {
      /* storage unavailable (private mode) — fall back to the config */
    }
    return GameConfig.map.default;
  }

  private saveMapChoice(name: MapKind): void {
    try {
      localStorage.setItem(GameConfig.map.storageKey, name);
    } catch {
      /* ignore — the swap still applies for this session */
    }
  }

  /** True while the range sandbox is the active map. */
  private isRange(): boolean {
    return this.map instanceof RangeMap;
  }

  /** One target per range station (idempotent — a run re-entry on the
   *  range must not double-spawn). */
  private spawnRangeTargets(): void {
    if (this.rangeTargets.length) return;
    const map = this.map;
    if (!(map instanceof RangeMap)) return;
    for (const s of map.stations) {
      const t = new RangeTarget(this.scene, this.eventBus, s.x, s.z, s.distance);
      t.setGore(this.gore);
      this.registry.register(t);
      this.rangeTargets.push(t);
    }
  }

  /** Tear down the targets (map hot-swap / game dispose). */
  private clearRangeTargets(): void {
    for (const t of this.rangeTargets) {
      this.registry.unregister(t);
      t.dispose();
    }
    this.rangeTargets = [];
  }

  /** `range reset`: re-erect every killed target immediately (skip 2 s). */
  private reErectRangeTargets(): string {
    let n = 0;
    for (const t of this.rangeTargets) {
      if (t.isDead) {
        t.respawn();
        n++;
      }
    }
    return `${n} target(s) re-erected — ${this.rangeTargets.length - n} were still standing`;
  }

  /** HUD ammo readout (2026-12-04 reload): '' = no mag to show (melee /
   *  magless). Shown on the weapon line: "AK47   27/30" /
   *  "AK47   RELOADING 40%". */
  private ammoString(): string {
    const w = this.weapons.currentWeapon;
    if (!w || w.magSizePublic <= 0) return '';
    if (w.isReloading) return `RELOADING ${Math.round(w.reloadProgress * 100)}%`;
    return `${w.currentMag}/${w.magSizePublic}`;
  }

  /**
   * Live map hot-swap (2026-12-04, user: "we need a less annoying sandbox
   * for testing all this"; 2026-12-11 generalized to ALL five maps after
   * user: "i hate the admin panel — how do i change to the stair map?").
   * Disposes the old map's geometry, builds the new one, re-points every
   * collider consumer (their controllers close over the OLD colliders array
   * — setCollisionCheck fixes that) plus the terrain-height function,
   * rebuilds the pathfinder, moves the player to the new map's spawn and
   * faces +z. Only ARENA runs waves; range/training/staircase/ctf stay quiet
   * (mirrors beginRun gating), and a live PvP mode stops on any swap (its
   * pads belonged to the old map). The choice persists — a reboot lands on
   * the same map. Driven by the main-menu MAP button and `gamemap <kind>`.
   */
  private swapMapTo(kind: MapKind): string {
    const cur = this.currentMapKind();
    if (cur === kind) return `already on the ${kind.toUpperCase()} map`;

    // 1. clear entities that live on the OLD map (dummies, wave enemies,
    //    loot orbs, range targets) — they would float in the void
    if (this.map instanceof RangeMap) this.clearRangeTargets();
    for (const e of [...this.enemies]) {
      const idx = this.enemies.indexOf(e);
      if (idx >= 0) this.enemies.splice(idx, 1);
      this.registry.unregister(e);
      e.dispose();
    }
    for (const d of [...this.lootDrops]) {
      const idx = this.lootDrops.indexOf(d);
      if (idx >= 0) this.lootDrops.splice(idx, 1);
      d.dispose();
    }

    // 2. swap the map itself (dispose frees the old map's meshes)
    this.map.dispose();
    this.map = this.makeMap(kind);
    this.map.build();
    this.saveMapChoice(kind);

    // 3. pathfinding for the next wave / enemy spawn
    this.pathfinder = new PathGrid(GameConfig.arena.size, 1.0, this.map.getColliders());
    this.enemyBuilder.setPathfinder(this.pathfinder);

    // 4. re-point the collision resolvers (player + squad bots + pvp team)
    const colliders = this.map.getColliders();
    const check = (pos: Vector3) => resolveCollision(pos, colliders, GameConfig.player.collisionRadius);
    this.player.controller.setCollisionCheck(check);
    this.player.controller.setColliders(colliders);
    for (const a of this.squad.slots) if (a) { a.controller.setCollisionCheck(check); a.controller.setColliders(colliders); }
    for (const a of this.pvpTeam.actors()) { a.controller.setCollisionCheck(check); a.controller.setColliders(colliders); }

    // 5. player: new respawn point, move, face +z; terrain ramps re-pointed
    const spawn = this.map.playerSpawn.clone();
    spawn.y = GameConfig.player.eyeHeight;
    this.player.setRespawnPoint(spawn);
    this.player.controller.teleport(spawn);
    this.player.controller.setLookDir(new Vector3(0, 0, 1));
    this.rewireGroundHeight();

    // 6. wave/mode gating: arena resumes waves for an active run; every
    //    other map is quiet; a live PvP mode stops on any swap
    if (this.modeManager.active) this.modeManager.stop();
    this.spawner.reset();
    if (kind === 'arena' && this.profile && GameConfig.waves.autoStart) this.spawner.start();

    // 7. the range's destructible targets
    if (kind === 'range') this.spawnRangeTargets();

    const hints: Record<MapKind, string> = {
      arena: 'waves resume, dummies reappear at the next run start',
      range: `${this.rangeTargets.length} targets at 10–70 m (two rows), 2 s re-erect; waves OFF`,
      training: 'training rigs + the 6-level switchback TOWER in the east yard; waves OFF',
      staircase: 'walled STAIRWELL — 7 doors (E to open), balconies per level; waves OFF',
      hotel: 'HOTEL — PHASE 1/3 STAIRWELL TEST: 4 corner U-switchback cores (every door opens onto rising treads + 180deg far half-landings), bare floors; rooms/elevator/doors later; waves OFF',
      ctf: 'capture-the-flag arena; waves OFF'
    };
    return `on the ${kind.toUpperCase()} map — ${hints[kind]}`;
  }

  /** Which of the five selectable maps is live right now. */
  private currentMapKind(): MapKind {
    if (this.map instanceof TrainingMap) return 'training';
    if (this.map instanceof StaircaseMap) return 'staircase';
    if (this.map instanceof HotelMap) return 'hotel';
    if (this.map instanceof CTFMap) return 'ctf';
    if (this.map instanceof RangeMap) return 'range';
    return 'arena';
  }

  private makeMap(kind: MapKind): MapBase {
    switch (kind) {
      case 'training': return new TrainingMap(this.scene, this.eventBus);
      case 'staircase': return new StaircaseMap(this.scene, this.eventBus);
      case 'hotel': return new HotelMap(this.scene, this.eventBus);
      case 'ctf': return new CTFMap(this.scene);
      case 'range': return new RangeMap(this.scene);
      default: return new TestArena(this.scene);
    }
  }

  /** Terrain height function for slope maps (invisible ramps); null on flat
   *  maps. Called at boot AND on every hot-swap so a stale map's ramp can
   *  never leak onto its successor. */
  private rewireGroundHeight(): void {
    const m = this.map;
    // StaircaseMap went FLAT (tower-only rebuild, 2026-12-11) — its
    // invisible-ramp heightfield is gone; CTF is the only other provider.
    // Maps without one get null so a stale ramp can never leak onward.
    if (m instanceof CTFMap) {
      this.player.controller.setGroundHeightFn((x: number, z: number, y: number) => m.getGroundHeight(x, z, y));
    } else {
      this.player.controller.setGroundHeightFn(null);
    }
  }

  /** Menu MAP button: advance to the next map in MAP_ORDER. */
  private cycleMap(): string {
    const i = MAP_ORDER.indexOf(this.currentMapKind());
    return this.swapMapTo(MAP_ORDER[(i + 1) % MAP_ORDER.length]);
  }

  /** Living squad members (player + bots) — the enemy brains' target list
   *  (task 10). Both Actor and EnemyInstance satisfy Combatant. */
  getCombatants(): Combatant[] {
    const list: Combatant[] = [this.player];
    for (const a of this.squad.slots) if (a) list.push(a);
    return list;
  }

  /** All actors of a team (task 8): red = player + squad bots,
   *  blue = the bot squad. The mode manager and the brains both query this. */
  private actorsOf(team: TeamId): Actor[] {
    if (team === 'red') {
      return [this.player, ...this.squad.slots.filter((a): a is Actor => a !== null && !a.isPlayer)];
    }
    return this.pvpTeam.actors();
  }

  /** Drop the first squad bot for the death/revive test. */
  killFirstBot(): void {
    const bot = this.squad.slots.find((a) => a && !a.isPlayer);
    if (bot) bot.takeDamage(9999, undefined, this.player);
  }

  /** Command line entries (task 9): every legacy dev-console command is now
   *  registered on the ActionRegistry under a section, plus live readouts.
   *  'help'/'clear' are panel builtins (help is generated from the registry). */
  private registerConsoleCommands(): void {
    const reg = this.actionRegistry;

    // ── Player ─────────────────────────────────────────────────────────
    reg.registerCommand('Player', {
      name: 'respawn',
      desc: 'back to a safe spot, full HP',
      run: () => {
        this.player.respawnAtSafe();
        return 'respawned at safe spot';
      }
    });
    reg.registerCommand('Player', {
      name: 'kill',
      desc: 'take 9999 damage — downed',
      run: () => {
        this.player.takeDamage(9999);
        return 'you are down (watch the revive/respawn timer)';
      }
    });
    reg.registerCommand('Player', {
      name: 'pos',
      desc: 'print the eye position',
      run: () => {
        const p = this.player.controller.position;
        return `pos: ${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)}`;
      }
    });
    reg.registerReadout('Player', {
      name: 'pos',
      get: () => {
        const p = this.player.controller.position;
        return `${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)}`;
      }
    });
    reg.registerReadout('Player', { name: 'speed', get: () => `${this.player.controller.speed.toFixed(2)} m/s` });
    reg.registerReadout('Player', { name: 'hp', get: () => `${this.player.hp} / ${this.player.maxHp}` });
    reg.registerReadout('Player', { name: 'state', get: () => (this.player.isDowned ? 'DOWNED' : 'alive') });

    // ── Movement / input ───────────────────────────────────────────────
    reg.registerCommand('Movement', {
      name: 'binds',
      desc: 'open the keybind settings page',
      run: () => {
        this.openSettings();
        return 'keybinds settings panel opened (the settings key — Esc by default — closes it)';
      }
    });
    reg.registerCommand('Movement', {
      name: 'bind',
      usage: 'bind <action> <key>',
      desc: 'rebind one action to a single key',
      run: (args) => {
        const kb = this.player.controller.keybinds;
        if (!kb || !args[0] || !args[1]) return 'usage: bind <action> <key>   (e.g. bind left Q | bind crouch lctrl)';
        const action = args[0].toLowerCase();
        if (!kb.getBinding(action)) return `unknown action '${action}'`;
        const code = codeFromFriendly(args[1]);
        if (!code) return `unknown key '${args[1]}'`;
        const owner = kb.findOwner(code, action);
        if (owner) return `key '${code}' is in use by '${owner}' — rebind that one first`;
        kb.setKeys(action, [code]);
        return `${action} → ${keyLabel(code)}`;
      }
    });
    reg.registerCommand('Movement', {
      name: 'bindmode',
      usage: 'bindmode <action> <hold|toggle>',
      desc: "set an action's hold/toggle mode",
      run: (args) => {
        const kb = this.player.controller.keybinds;
        if (!kb || !args[0] || !args[1]) return 'usage: bindmode <action> <hold|toggle>';
        const action = args[0].toLowerCase();
        if (!kb.getBinding(action)) return `unknown action '${action}'`;
        const mode = args[1].toLowerCase() === 'toggle' ? 'toggle' : 'hold';
        kb.setMode(action, mode);
        return `${action} mode → ${mode}`;
      }
    });
    reg.registerCommand('Movement', {
      name: 'bindreset',
      desc: 'all keybinds back to defaults (persisted)',
      run: () => {
        this.player.controller.keybinds?.reset();
        return 'keybinds reset to defaults (persisted)';
      }
    });
    reg.registerReadout('Movement', {
      name: 'sprint',
      get: () => {
        const kb = this.player.controller.keybinds;
        return kb && kb.isDown('sprint') ? 'LATCHED' : 'off';
      }
    });
    reg.registerReadout('Movement', {
      name: 'ads',
      get: () => {
        const kb = this.player.controller.keybinds;
        return kb && kb.isDown('ads') ? 'aiming' : 'off';
      }
    });

    // ── Weapons ────────────────────────────────────────────────────────
    reg.registerCommand('Weapons', {
      name: 'loadout',
      desc: 'print the equipped rack + active weapon',
      run: () => {
        if (!this.profile) return 'no active profile';
        const kit = this.profile.loadout ?? defaultLoadout(this.profile.classId);
        const nm = (id: string | null) => (id ? WEAPONS[id]?.displayName ?? id : '—');
        const rack = (r: RoleLoadout) =>
          `${nm(r.equipped)} [${r.stash.map(nm).join(' | ') || 'no stashes'}]`;
        const active = this.weapons.currentWeapon;
        return `loadout: P ${rack(kit.primary)} · S ${rack(kit.special)} · H ${rack(kit.heavy)} | active: ${active ? active.name : '—'} (${this.weapons.roleAt(this.weapons.currentIndexSlot)})`;
      }
    });
    reg.registerCommand('Weapons', {
      name: 'inv',
      desc: 'toggle the inventory screen',
      run: () => {
        if (this.inventoryScreen) {
          this.closeInventory();
          return 'inventory closed';
        }
        this.openInventory();
        return 'inventory opened (I / Esc closes it · click a weapon slot for details)';
      }
    });
    reg.registerCommand('Weapons', {
      name: 'skin',
      usage: 'skin <id|none>',
      desc: 'wear a skin pack (assets lists ids)',
      run: (args) => {
        const id = args[0] ?? 'none';
        this.player.clearSkinPack();
        if (id !== 'none') this.player.applySkinPack(id, this.assets);
        const p = id === 'none' ? null : this.assets.getPack(id);
        return p ? `wearing ${p.id} (${this.assets.creditsLine(p)})` : `skin cleared (id '${id}' ${p === null && id !== 'none' ? 'is not a known pack' : ''})`;
      }
    });
    reg.registerCommand('Weapons', {
      name: 'assets',
      desc: 'list skin packs + credits',
      run: () => {
        if (this.assets.packCount === 0) return 'no asset packs (public/assets/models/<id>/manifest.json)';
        const lines = [`${this.assets.packCount} skin pack(s) — 'skin <id>' to wear, 'skin none' to clear`];
        for (const p of this.assets.packs) lines.push(`  ${p.id} — ${this.assets.creditsLine(p)}`);
        for (const w of this.assets.warnings) lines.push(`  WARN: ${w}`);
        return lines.join('\n');
      }
    });
    reg.registerReadout('Weapons', {
      name: 'weapon',
      get: () => {
        const w = this.weapons.currentWeapon;
        return w ? `${w.name} (${this.weapons.roleAt(this.weapons.currentIndexSlot)})` : '—';
      }
    });

    // ── Enemies ────────────────────────────────────────────────────────
    reg.registerCommand('Enemies', {
      name: 'dummy',
      usage: 'dummy [n]',
      desc: 'spawn n (1-10) segmented test dummies',
      run: (args) => {
        const n = Math.max(1, Math.min(10, args.length > 0 ? parseInt(args[0], 10) || 1 : 1));
        this.spawnDummy(n);
        return `${n} dummy(ies) spawned`;
      }
    });
    reg.registerCommand('Enemies', {
      name: 'dclear',
      desc: 'purge all dummies — living ones and collapsed corpses (gore burst)',
      run: () => {
        let n = 0;
        for (const e of [...this.enemies]) {
          if (!(e instanceof TestDummy)) continue;
          e.purgeCorpse();
          n++;
        }
        this.gore.clearAll();
        return `cleared ${n} dummies (pools wiped)`;
      }
    });
    reg.registerCommand('Enemies', {
      name: 'enemy',
      usage: 'enemy <id> [n]',
      desc: 'spawn n (1-10) built enemies from a definition around you',
      run: (args) => {
        if (args.length === 0) return 'usage: enemy <id> [n]   (list defs: enemies)   e.g. enemy scrapper 3';
        const id = args[0].toLowerCase();
        const n = Math.max(1, Math.min(10, args.length > 1 ? parseInt(args[1], 10) || 1 : 1));
        let spawned = 0;
        for (let i = 0; i < n; i++) {
          const ang = (i / Math.max(1, n)) * Math.PI * 2;
          const pos = this.player.controller.position.add(new Vector3(Math.cos(ang) * 6, 0, Math.sin(ang) * 6));
          if (this.enemyBuilder.spawn(id, pos)) spawned++;
        }
        if (spawned === 0) return `no definition "${id}" — list them with: enemies`;
        return `${spawned}x ${id} spawned around you — they aggro in ${this.enemyBuilder.store.getDefinition(id)?.stats.aggroRange} m`;
      }
    });
    reg.registerCommand('Enemies', {
      name: 'enemies',
      desc: 'list all loaded enemy definitions (defaults + data files)',
      run: () => this.enemyBuilder.store.listSummary()
    });
    reg.registerCommand('Enemies', {
      name: 'eclear',
      desc: 'kill + clear all built enemies (dummies untouched)',
      run: () => {
        const n = this.enemyBuilder.clear();
        const p = this.enemyBuilder.purgeDead();
        return `${n > 0 ? `removed ${n} built enem(ies)` : 'no live built enemies'}${p > 0 ? `, purged ${p} dead` : ''}`.trim();
      }
    });
    reg.registerCommand('Enemies', {
      name: 'enemybuilder',
      desc: 'open the enemy authoring screen (tier, stats, attacks, map set -> data file)',
      run: () => {
        this.openBuilderScreen();
        return 'enemy builder opened — Esc or CLOSE when done';
      }
    });
    reg.registerCommand('Enemies', {
      name: 'wave',
      usage: 'wave [n]',
      desc: 'wave state — "wave 4" jumps straight to wave 4',
      run: (args) => {
        if (args.length > 0) {
          const n = Math.max(1, Math.min(99, parseInt(args[0], 10) || 1));
          this.spawner.jumpTo(n);
          return `jumping to wave ${n} (1.5s)`;
        }
        return this.spawner.summary();
      }
    });
    reg.registerCommand('Enemies', {
      name: 'wavestart',
      desc: 'skip the intermission — start the next wave now',
      run: () => {
        this.spawner.skipIntermission();
        return this.spawner.summary();
      }
    });
    reg.registerCommand('Enemies', {
      name: 'loot',
      desc: 'drop a random item at your feet (loot test)',
      run: () => {
        const item = generateItem(rollRarity());
        this.lootDrops.push(new LootDrop(this.scene, this.player.controller.position, item, GameConfig.loot.pickupRadius, this.eventBus));
        return `dropped ${item.name} — walk over it to collect`;
      }
    });
    reg.registerCommand('Enemies', {
      name: 'killbot',
      desc: 'drop a squad bot (titan revives it)',
      run: () => {
        this.killFirstBot();
        return 'squad bot dropped — titan will revive it';
      }
    });
    reg.registerCommand('Enemies', {
      name: 'bots',
      usage: 'bots <on|off>',
      desc: 'squad bots (follow the player) on/off — off = solo (default since 2026-12-03)',
      run: (args) => {
        const v = (args[0] ?? '').toLowerCase();
        if (v !== 'on' && v !== 'off') return 'usage: bots <on|off>';
        this.squadBots = v === 'on';
        if (v === 'on') {
          this.squad.clearBots();
          this.squad.fill();
          const n = this.squad.slots.filter((a) => a && !a.isPlayer).length;
          return `squad bots ON — ${n} bot(s) follow you now (next run auto-fills)`;
        }
        this.squad.clearBots();
        return 'squad bots OFF — it is just you (the dummies are your reference model; next run stays solo)';
      }
    });
    reg.registerCommand('Enemies', {
      name: 'squad',
      desc: 'list squad slot states',
      run: () => {
        const list = this.squad.slots
          .map((a, i) =>
            a
              ? `${i}:${a.name}${a.isPlayer ? '(you)' : ''}${a.isDowned ? ' [down]' : a.isDead ? ' [dead]' : ''}`
              : `${i}:empty`
          )
          .join('  ');
        return list;
      }
    });
    reg.registerCommand('Enemies', {
      name: 'chop',
      usage: 'chop <part> [dummy|enemy|<name>] — name e.g. enemy_scrapper_3 (or scrapper_3)',
      desc: 'chop a body part off a dummy (default), the nearest live enemy, or a named enemy — head/torso/arms/legs/tail or the fine parts shoulder/elbow/hand/hip/knee/foot (L/R). Rule: head = death, two coarse parts = death. Upper fine parts cascade down the limb (thigh -> calf -> foot).',
      run: (args) => {
        // case-insensitive match against the part names ('armL' typed any-case
        // — the old toLowerCase() broke them)
        const raw = (args[0] ?? '').toLowerCase();
        const seg = PART_NAMES.find((s) => s.toLowerCase() === raw) as PartName | undefined;
        if (!seg) {
          return `part must be one of: ${PART_NAMES.join(', ')}`;
        }
        const which = (args[1] ?? '').toLowerCase();
        const segmented = this.enemies.filter((e) => e.destructible && e.segmentBody);
        // the entity `name` is the display id ('TestDummy' / 'enemy_x_N');
        // the ROOT name carries the dummy_/enemy_ prefix
        const dummies = segmented.filter((e) => e.root.name.startsWith('dummy_'));
        const foes = segmented.filter((e) => !e.root.name.startsWith('dummy_'));
        // target: 'dummy' / 'enemy' pools, or a NAME — exact display-id match
        // ('enemy_scrapper_3') or suffix match ('scrapper_3'); anything else
        // falls back to the dummy pool (the historic default).
        let pool = segmented;
        if (which === 'enemy') pool = foes.filter((e) => !e.isDead); // never chop corpses
        else if (which === 'dummy') pool = dummies;
        else if (which) {
          pool = segmented.filter(
            (e) => e.name.toLowerCase() === which || e.name.toLowerCase().endsWith('_' + which)
          );
          if (pool.length === 0) pool = dummies.length ? dummies : foes;
        } else {
          pool = dummies.length ? dummies : foes;
        }
        // nearest to the player (ties broken by list order)
        let target = null;
        let bestD = Infinity;
        for (const e of pool) {
          const d = e.position.subtract(this.player.position).lengthSquared();
          if (d < bestD) { bestD = d; target = e; }
        }
        if (!target || !target.destructible) {
          return 'no segmented target present — spawn one first (dummy 1 / enemy <id>)';
        }
        target.destructible.chop(seg, target.root.position.clone());
        return `chopped ${seg} off ${target.name} — lost parts: ${target.destructible.lostPartNames.join(', ') || 'none'}${target.isDead ? ' — IT DIED (part rule)' : ''}; dclear wipes everything`;
      }
    });
    reg.registerReadout('Enemies', { name: 'dummies', get: () => `${this.enemies.length}` });
    reg.registerReadout('Enemies', {
      name: 'bots',
      get: () => `${this.squad.slots.filter((a) => a && !a.isDowned && !a.isDead).length} up`
    });

    // ── World ──────────────────────────────────────────────────────────
    reg.registerCommand('World', {
      name: 'map',
      desc: 'toggle the map overlay (M)',
      run: () => {
        this.hud.toggleMap();
        return `map mode: ${this.hud.mapMode}`;
      }
    });
    reg.registerCommand('World', {
      name: 'gamemap',
      usage: 'gamemap <arena|range|training|staircase|hotel|ctf>',
      desc: 'hot-swap the map (persisted — a reboot lands on it). arena = waves; range = the 10–70 m weapon-tuning sandbox; training = rigs + switchback tower; staircase/hotel/ctf = the quiet maps. The main-menu MAP button cycles through all six.',
      run: (args) => {
        const v = (args[0] ?? '').toLowerCase();
        if (!(MAP_ORDER as string[]).includes(v)) return 'usage: gamemap <arena|range|training|staircase|hotel|ctf>';
        return this.swapMapTo(v as MapKind);
      }
    });
    reg.registerCommand('World', {
      name: 'range',
      usage: 'range reset',
      desc: 'range sandbox tools — reset: re-erect every target immediately (skip the 2 s)',
      run: (args) => {
        if ((args[0] ?? '').toLowerCase() !== 'reset') return 'usage: range reset';
        return this.reErectRangeTargets();
      }
    });
    reg.registerReadout('World', {
      name: 'map',
      get: () =>
        `${this.map.name}${this.isRange() ? ' (sandbox — no waves)' : ''} · targets ${this.rangeTargets.length} · ${this.player.respawnPoint.x.toFixed(0)},${this.player.respawnPoint.z.toFixed(0)}`
    });
    reg.registerCommand('World', {
      name: 'mode',
      usage: 'mode <tdm|ctf|tpc|pve>',
      desc: 'switch the live game mode',
      run: (args) => this.modeManager.setMode(args[0] ?? 'tdm')
    });
    reg.registerCommand('World', {
      name: 'gore',
      usage: 'gore <on|off>',
      desc: 'gore on/off (settings)',
      run: (args) => {
        const on = (args[0] ?? 'on').toLowerCase() === 'on';
        this.settings.set('gore', on);
        return `gore ${on ? 'ON' : 'OFF'} (settings) — off = clean hits, no spray/pools/debris`;
      }
    });
    reg.registerReadout('World', {
      name: 'mode',
      get: () => {
        const m = this.modeManager.mode;
        return m ? `${m.id} — ${m.displayName}` : 'none (pve)';
      }
    });
    reg.registerReadout('World', { name: 'gore', get: () => (Boolean(this.settings.get('gore')) ? 'on' : 'off') });

    // ── Audio (2026-12-04: "mute the music ... i just want sound fx") ──
    reg.registerCommand('Audio', {
      name: 'music',
      usage: 'music <on|off>',
      desc: 'music on/off (settings; OFF = SFX only, the default)',
      run: (args) => {
        const on = (args[0] ?? 'on').toLowerCase() === 'on';
        this.settings.set('musicEnabled', on);
        return `music ${on ? 'ON' : 'OFF'} (settings) — off = SFX only`;
      }
    });
    reg.registerCommand('Audio', {
      name: 'sfxvol',
      usage: 'sfxvol <0..1>',
      desc: 'SFX volume (settings)',
      run: (args) => {
        const n = Number(args[0]);
        if (!Number.isFinite(n)) return 'usage: sfxvol <0..1>';
        this.settings.set('sfxVolume', n);
        return `sfx volume ${n}`;
      }
    });
    reg.registerCommand('Audio', {
      name: 'musicvol',
      usage: 'musicvol <0..1>',
      desc: 'music volume (settings)',
      run: (args) => {
        const n = Number(args[0]);
        if (!Number.isFinite(n)) return 'usage: musicvol <0..1>';
        this.settings.set('musicVolume', n);
        return `music volume ${n}`;
      }
    });
    reg.registerReadout('Audio', {
      name: 'music',
      get: () =>
        this.settings.getBool('musicEnabled')
          ? `on — ${this.musicPlayer.currentName ?? 'none'} (${this.musicPlayer.playing ? 'playing' : 'stopped'})`
          : 'off (SFX only)'
    });
    reg.registerReadout('Audio', {
      name: 'sfx volume',
      get: () => `${Math.round(this.settings.getNumber('sfxVolume') * 100)}%`
    });

    // ── Network ────────────────────────────────────────────────────────
    reg.registerCommand('Network', {
      name: 'lan',
      desc: 'LAN bridge status',
      run: () => `LAN: ${this.lan.status} (max ${this.lan.maxPlayers} players, relay in step 4)`
    });
    reg.registerReadout('Network', { name: 'lan', get: () => `${this.lan.status} (max ${this.lan.maxPlayers})` });
    reg.registerReadout('Enemies', {
      name: 'enemies',
      get: () => `${this.enemyBuilder.alive.length} alive · ${this.enemyBuilder.store.definitions.size} defs · grid ${this.pathfinder.dimensions}`
    });
    // wave state readout (task 11)
    reg.registerReadout('Enemies', { name: 'wave', get: () => this.spawner.summary() });
    // leveling readout (task 11)
    reg.registerReadout('Player', { name: 'level', get: () => this.leveling.summary() });

    // ── System ─────────────────────────────────────────────────────────
    reg.registerReadout('System', { name: 'fps', get: () => `${this.engine.getFps().toFixed(0)}` });
    // Input probe (2026-12-03): what the OS ACTUALLY delivered for the last
    // key/button — the diagnostic for driver remaps (iCUE side button → 9).
    reg.registerReadout('System', { name: 'last key', get: () => inputProbe.describeKey(inputProbe.lastKey) });
    reg.registerReadout('System', { name: 'last button', get: () => inputProbe.describePointer(inputProbe.lastPointer) });
    reg.registerCommand('System', {
      name: 'keytest',
      desc: 'Dump the last raw input events (diagnose remaps)',
      run: () => {
        const lines: string[] = [];
        for (const k of inputProbe.keyLog()) lines.push(`key  code=${k.code || '(empty)'} key=${JSON.stringify(k.key)} ${k.location === 1 ? 'numpad ' : ''}${k.trusted ? '' : 'SYNTH'}`);
        for (const p of inputProbe.pointerLog()) lines.push(`ptr  button=${p.button} ${p.pointerType} ${p.trusted ? '' : 'SYNTH'}`);
        for (const l of inputProbe.lockLog()) lines.push(`lock ${inputProbe.describeLock(l)}`);
        return lines.length ? lines.join('\n') : 'no input captured yet — press the button, run keytest again';
      }
    });
    // Remote input telemetry control (2026-12-04): the log is sent to the
    // LAN collector by default (GameConfig.telemetry) so a normal play
    // session diagnoses input mysteries without this panel.
    reg.registerCommand('System', {
      name: 'tel',
      desc: 'input telemetry on|off|status (remote log)',
      usage: 'tel [on|off|status]',
      run: (args: string[]) => {
        const a = (args[0] ?? 'status').toLowerCase();
        if (a === 'on') {
          inputProbe.configureTelemetry(GameConfig.telemetry.inputLogUrl, GameConfig.telemetry.flushMs);
          inputProbe.flush();
          return `telemetry ON → ${GameConfig.telemetry.inputLogUrl}`;
        }
        if (a === 'off') {
          inputProbe.disableTelemetry();
          return 'telemetry OFF';
        }
        return `telemetry ${inputProbe.telemetryEnabled ? 'ON' : 'off'} · build ${inputProbe.buildTag()} · flushes ${inputProbe.telFlushes} (${inputProbe.telLastStatus})`;
      }
    });
    // 12-17R one-click telemetry toggle (user: "add a button in the admin
    // panel i hate typing stuff in"): NO `usage` => the ActionRegistry
    // contract renders it as a click-to-fire BUTTON in the panel's System
    // section; `telemetry` also works from the typed line. Flips on/off.
    reg.registerCommand('System', {
      name: 'telemetry',
      desc: 'input telemetry ON/OFF — one-click toggle (collector :8765)',
      run: () => {
        if (inputProbe.telemetryEnabled) {
          inputProbe.disableTelemetry();
          return 'telemetry OFF';
        }
        inputProbe.configureTelemetry(GameConfig.telemetry.inputLogUrl, GameConfig.telemetry.flushMs);
        inputProbe.flush();
        return `telemetry ON → ${GameConfig.telemetry.inputLogUrl}`;
      }
    });
    // 12-17U one-click INPUT SCOPE toggle — same no-usage => button contract.
    reg.registerCommand('System', {
      name: 'inputscope',
      desc: 'INPUT SCOPE overlay ON/OFF — see every event the game receives',
      run: () => {
        const on = !this.scopeEnabled;
        this.scopeSet(on);
        return `input scope ${on ? 'ON (corner readout)' : 'OFF'}`;
      }
    });
  }

  /**
   * Fire trigger PRESS (left pointer button). Pointer events, not mouse
   * events (2026-12-04): pointerdown is the current standard — it fires
   * for real mice, pen, touch AND CDP-synthesized input, whereas legacy
   * mousedown is no longer dispatched for CDP input in current Chrome,
   * which made the relay playtest unable to pull the trigger at all.
   * LMB is the trigger: it STAYS held until pointerup — full-auto
   * weapons keep firing from the per-frame loop (2026-12-04 user: "guns
   * that are fully automatic need to fire fully automatically"). Semi
   * weapons fire only on this press edge.
   */
  private onFireDown = (e: PointerEvent): void => {
    // 12-17U DUP-CHORD DETECTOR: pointerdown for a button that is ALREADY
    // held is impossible in a healthy browser — the OS only emits state
    // TRANSITIONS. This user's driver corrupts chords instead: telemetry
    // shows LMB clicks under an RMB hold arriving as duplicate `pd b=2`
    // (RMB re-sends), `pd b=3 btn=8`, stray `pu b=0` — and in sid hwyxyn
    // (build C_mtBE_R, Chrome 159) the LMB clicks under an RMB hold
    // produced NO pointer events AT ALL: the page was BLIND to the
    // trigger. A `pd b=2` while ADS is live = "another button went down"
    // → honour it as the trigger. The `dup` note measures how often.
    if (e.button === 2 && this.player.controller.isAds) {
      inputProbe.note({ e: 'dup', b: e.button, btn: e.buttons });
      this.triggerDown('dup', true);
      return;
    }
    if (e.button !== 0) return;
    this.triggerDown('pd', false);
  };

  /** 12-17U: ONE trigger path for every channel — pd = pointerdown,
   *  md = legacy mousedown (a separate Chromium event pipeline that can
   *  survive drivers eating the Pointer Event), dup = the chord-anomaly
   *  detector. force=true bypasses the seen-marker (a dup press is a NEW
   *  pull even while an older one is still open). Chromium fires
   *  pointerdown BEFORE mousedown, so normal clicks land on pd first and
   *  the md copy dedupes — one physical click, exactly one shot. */
  private triggerDown(src: 'pd' | 'md' | 'dup', force = false): void {
    if (this.fireDownSeen && !force) return;
    // 12-17S cycle marker BEFORE any gate: this press was seen, so its
    // eventual release must NOT trigger the swallowed-press recovery.
    this.fireDownSeen = true;
    this.fireUpSeen = false;
    this.scopePush(`${src} b0 down`);
    // a downed/dead player keeps no lock and no trigger (Actor sets the
    // controller's down flag; inputEnabled alone can't carry it —
    // Game.update overwrites it every frame)
    if (this.player.isDowned || this.player.isDead) {
      inputProbe.note({ e: 'fire', ok: false, why: 'downed' });
      return;
    }
    if (!this.player.controller.isLocked) {
      // The trigger click that lands while the capture is DOWN is the
      // re-capture click itself (the canvas click handler requests the
      // lock on it). Queue the shot this click was meant to fire: when
      // the lock lands, the round goes out from the muzzle — the camera
      // kept its aim, so it goes exactly where they were looking.
      // Without this the user's sequence (hold RMB for ADS → click LMB)
      // is a dead click after a capture drop and the gun feels broken
      // (2026-12-04: "right mouse held... clicking left click to shoot"
      // → no shot on AK/shotgun/MG).
      inputProbe.note({ e: 'fire', ok: false, why: '!locked' });
      this.pendingRecaptureShot = performance.now();
      this.scopePush(`${src}: !locked → recapture-queued`);
      return;
    }
    this.fireHeld = true;
    // Fire from the viewmodel's MUZZLE, not the camera (user 2026-12-03:
    // "the bullets come out of my face it looks like and not the gun").
    // The hitscan ray and the tracer both start here, so hit detection and
    // what you see agree. Falls back to the eye point before a weapon exists.
    const weapon = this.weapons.currentWeapon;
    const origin = weapon ? weapon.muzzlePosition() : this.player.controller.camera.position.clone();
    const dir = this.player.controller.forward;
    if (weapon?.fire(origin, dir)) {
      this.player.controller.addRecoil(0.006);
      const note: Record<string, unknown> = { e: 'fire', ok: true, w: weapon?.name ?? 'none', ads: this.player.controller.isAds };
      if (src !== 'pd') note.src = src;                      // 12-17U: which channel fired it
      inputProbe.note(note);
      this.scopePush(`${src}: FIRE ${weapon?.name ?? ''}`);
    } else {
      // 12-17T TAP QUEUE: a click blocked by the fire-rate COOLDOWN or the
      // empty-mag AUTO-RELOAD parks its shot (FIFO ≤3) instead of dying
      // silently; truly-dry cases (no weapon / no mag) get the dryfire
      // click. Telemetry 12-17: a full ADS spray emptied the mag, the
      // silent auto-reload ate every click for 2+ s — perceived as
      // "cannot shoot while ADS'ing".
      if (weapon && weapon.blockedByCooldown) {
        this.enqueueShot(weapon.cooldownLeft * 1000);   // cooldown-paced
        this.scopePush(`${src}: cooldown → QUEUED`);
      } else if (weapon && weapon.isReloading) {
        this.enqueueShot(weapon.reloadRemainMs + 60);   // fires as the mag seats
        this.scopePush(`${src}: RELOADING → QUEUED`);
      } else {
        this.audio.play('dryfire', AUDIO.sfx.dryfire);  // audible dry click
        this.scopePush(`${src}: DRY`);
      }
      inputProbe.note({ e: 'fire', ok: false, why: weapon ? (weapon.isReloading ? '!reloading' : '!canfire') : 'no-weapon', ads: this.player.controller.isAds });
    }
  };

  /**
   * Trigger release. Window-level (not canvas): a lock loss mid-hold
   * delivers the release to wherever the cursor actually is, and a stale
   * held trigger must not survive (it would machine-gun behind a menu).
   */
  private onFireUp = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    this.releaseDown('pu');
  };

  /** 12-17U LEGACY MOUSE CHANNEL (capture, passive — never prevented):
   *  mousedown/mouseup are a DIFFERENT Chromium pipeline than Pointer
   *  Events; a driver that eats/corrupts the pointer stream during a chord
   *  may still deliver these. md feeds the same triggerDown (deduped by
   *  the seen-marker); mu feeds the same releaseDown. Telemetry md/mu
   *  notes measure which channels survive a chord on this machine. */
  private onLegacyMouseDown = (e: MouseEvent): void => {
    inputProbe.note({ e: 'md', b: e.button, btn: e.buttons });
    if (e.button !== 0) return;
    // 12-17U gate: the WINDOW-level md channel also hears clicks on menus
    // /panels the canvas-level pd never saw. Process it only when the game
    // may own the mouse at all (locked, or lock-requestable = no GUI open).
    const c = this.player?.controller;
    if (!c || (!c.isLocked && !c.lockRequestable)) return;
    this.triggerDown('md', false);
  };
  private onLegacyMouseUp = (e: MouseEvent): void => {
    inputProbe.note({ e: 'mu', b: e.button, btn: e.buttons });
    if (e.button !== 0) return;
    this.releaseDown('mu');
  };

  /** ONE release path (pointerup OR mouseup): resets the trigger and runs
   *  the 12-17S swallowed-press recovery exactly once per physical click,
   *  whichever channel gets there first. */
  private releaseDown(src: 'pu' | 'mu'): void {
    if (this.fireUpSeen) return;              // the other channel already handled this release
    this.fireUpSeen = true;
    const sawPress = this.fireDownSeen;
    this.fireHeld = false;
    this.fireDownSeen = false;
    this.scopePush(`${src} up${sawPress ? '' : ' — PRESS WAS EATEN → recover'}`);
    // 12-17S SWALLOWED-PRESS RECOVERY: the driver ate the LMB PRESS of a
    // chord but the RELEASE arrived — a click physically happened. Honour
    // the intent: fire the round now (or queue it for the re-capture when
    // the lock is down). One recovered round beats the dead-click spiral
    // this caused ("cannot ads and shoot at the same time"). Tags swl /
    // swl-q in telemetry measure the rate.
    if (!sawPress) this.recoverSwallowedPress();
  }

  // ── 12-17U INPUT SCOPE ─────────────────────────────────────────────
  /** Passive raw pointer-event tap: shows EVERY pd/pu the page receives
   *  (button + mask) — when the user says "I clicked and nothing happened",
   *  the overlay settles whether the event ever arrived. */
  private scopeTap = (e: Event): void => {
    if (!this.scopeEnabled) return;
    const pe = e as PointerEvent;
    this.scopePush(`${pe.type === 'pointerdown' ? 'pd' : 'pu'} b${pe.button} m${pe.buttons}`);
  };
  private scopePush(msg: string): void {
    if (!this.scopeEnabled) return;
    const s = ((performance.now() - this.scopeBootT) / 1000).toFixed(1);
    this.scopeHist.unshift(`${s}s ${msg}`);
    if (this.scopeHist.length > 12) this.scopeHist.pop();
    this.scopeRender();
  }
  private scopeRender(): void {
    if (!this.scopeDiv) return;
    const w = this.weapons.currentWeapon;
    const c = this.player?.controller;
    const head = `SCOPE  lock:${c?.isLocked ? 'Y' : 'N'} ads:${c?.isAds ? 'Y' : 'N'} mag:${w ? w.currentMag + '/' + w.magSizePublic : '-'} q:${this.shotQueue.length}`;
    this.scopeDiv.textContent = [head, ...this.scopeHist].join('\n');
  }
  private scopeSet(on: boolean): void {
    this.scopeEnabled = on;
    try { localStorage.setItem('cop.scope.v1', on ? '1' : '0'); } catch { /* private mode */ }
    if (on) {
      if (!this.scopeDiv) {
        const d = document.createElement('div');
        d.id = 'input-scope';
        d.style.cssText = 'position:fixed;top:10px;right:10px;z-index:99999;pointer-events:none;font:11px/1.45 ui-monospace,Consolas,monospace;color:#8dff8d;background:rgba(0,0,0,0.62);border:1px solid #2f6f2f;border-radius:6px;padding:6px 9px;white-space:pre;max-width:430px';
        document.body.appendChild(d);
        this.scopeDiv = d;
      }
      this.scopeRender();
    } else {
      this.scopeDiv?.remove();
      this.scopeDiv = null;
      this.scopeHist.length = 0;
    }
  }

  /** 12-17T: park one blocked trigger pull (see shotQueue docs). */
  private enqueueShot(dueMs: number): void {
    const now = performance.now();
    this.shotQueue.push({ due: now + dueMs, born: now });
    if (this.shotQueue.length > 3) {
      this.shotQueue.shift();
      this.audio.play('dryfire', AUDIO.sfx.dryfire);   // audible "busy"
    }
  }

  private recoverSwallowedPress(): void {
    if (this.player.isDowned || this.player.isDead) return;
    const ctrl = this.player.controller;
    if (!ctrl.isLocked) {
      // Capture down: mirror the pd path — the queued round rides the
      // re-capture (TTL/flush machinery already exists).
      inputProbe.note({ e: 'fire', ok: false, why: '!locked-swallowed' });
      this.pendingRecaptureShot = performance.now();
      return;
    }
    const w = this.weapons.currentWeapon;
    if (w && w.fire(w.muzzlePosition(), ctrl.forward)) {
      ctrl.addRecoil(0.006);
      inputProbe.note({ e: 'fire', ok: true, w: w.name, ads: ctrl.isAds, swl: 1 });
      this.scopePush(`RECOVER: swl FIRE ${w.name}`);
    } else {
      if (w && w.blockedByCooldown) this.enqueueShot(w.cooldownLeft * 1000);
      else if (w && w.isReloading) this.enqueueShot(w.reloadRemainMs + 60);
      inputProbe.note({ e: 'fire', ok: false, why: w ? (w.isReloading ? '!reloading-swallowed' : '!canfire-swallowed') : 'no-weapon', ads: ctrl.isAds });
    }
  }

  /** RMB = ADS → no browser context menu on the game canvas. */
  private onContextMenu = (e: Event): void => {
    e.preventDefault();
  };

  start(): void {
    this.lastTime = performance.now();
    this.engine.runRenderLoop(() => {
      const now = performance.now();
      const dt = Math.min((now - this.lastTime) / 1000, 0.1);
      this.lastTime = now;
      this.update(dt);
      this.scene.render();
    });
  }

  private update(dt: number): void {
    // map toggle (M, edge-triggered) + input gating while the map is open,
    // the console is open, or the creation screen is showing
    const kb = this.player.controller.keybinds;
    if (kb && kb.pressed('map') && !this.creation) this.hud.toggleMap();
    // weapon role swap (task 5): 1=primary 2=special 3=heavy (rebindable) —
    // suppressed while a panel owns the screen (inventory/settings/console)
    if (kb && this.profile && !this.inventoryScreen && !this.settingsScreen && !this.consoleOpen && !this.builderScreen) {
      if (kb.pressed('weapon1')) this.weapons.switchTo(0);
      else if (kb.pressed('weapon2')) this.weapons.switchTo(1);
      else if (kb.pressed('weapon3')) this.weapons.switchTo(2);
    }
    // reload (2026-12-04, user: "weapons need to reload.. Press R to
    // Reload"): the R edge starts a mag swap on the active weapon. An
    // empty mag also auto-starts one after the last round, so a fired-out
    // gun never sits dry waiting for R.
    if (kb && this.profile && !this.hud.mapOpen && !this.inventoryScreen && !this.settingsScreen && !this.consoleOpen && !this.builderScreen) {
      if (kb.pressed('reload')) this.weapons.currentWeapon?.startReload();
    }
    // melee (2026-12-03, task 15 slice 1): edge-triggered from the `melee`
    // keybind (default Digit9/KeyV), same screen gates as the weapon swap.
    // The punch telegraphs for `windup`, then fans short rays across the
    // arc — every unique enemy mesh struck takes one hit through the normal
    // WeaponHit pipeline (segment HP / gore / kill credit / stats). Hitting
    // the player's own avatar is a silent no-op (the pipeline only damages
    // EnemyBase entities), so no self-damage guard is needed.
    if (kb && this.profile && !this.hud.mapOpen && !this.inventoryScreen && !this.settingsScreen && !this.consoleOpen && !this.builderScreen && !this.player.isDowned && !this.player.isDead) {
      if (kb.pressed('melee')) {
        this.melee.tryAttack(
          this.player,
          this.player.controller.camera.position.clone(),
          this.player.controller.forward.clone()
        );
      }
    }
    // Stairwell + HOTEL doors (2026-12-11 / 2026-12-16): pump the swing
    // animation every frame and bind the E edge. isInInteractRange is
    // HORIZONTAL-only, and doors stack in the same x/z column at different
    // heights — the vertical delta from the door's floor level
    // (centerPos.y - 1.1) picks the right one, nearest-wins otherwise.
    // Gated like other gameplay input.
    // RISING EDGE ONLY: Keybinds.pressed() is a BOTH-direction transition
    // detector (fires on key-up too), which would snap the door shut the
    // moment E is released. Latch our own was-down flag: one physical
    // press = one toggle. On the HOTEL the same edge also feeds the
    // elevator call buttons (map.update).
    if (this.map instanceof StaircaseMap || this.map instanceof HotelMap) {
      const dm = this.map as StaircaseMap | HotelMap;
      for (const d of dm.doors) d.update(dt);
      const kbOk = kb && this.profile && this.player.controller.inputEnabled
        && !this.hud.mapOpen && !this.inventoryScreen && !this.settingsScreen
        && !this.consoleOpen && !this.builderScreen;
      let eEdge = false;
      if (kbOk) {
        const nowDown = kb!.isDown('interact');
        eEdge = nowDown && !this.doorInteractWasDown;
        if (eEdge) {
          const pp = this.player.controller.position;
          const feetY = pp.y - GameConfig.player.eyeHeight;
          let best: DoorEntity | null = null;
          let bestD = Infinity;
          for (const d of dm.doors) {
            if (!d.isInInteractRange(pp)) continue;
            if (Math.abs(feetY - (d.centerPos.y - 1.1)) > 1.6) continue;
            const dd = Math.hypot(pp.x - d.centerPos.x, pp.z - d.centerPos.z);
            if (dd < bestD) { bestD = dd; best = d; }
          }
          if (best) best.toggle();
        }
        this.doorInteractWasDown = nowDown;
      } else {
        this.doorInteractWasDown = false;
      }
      if (this.map instanceof HotelMap) {
        const pp = this.player.controller.position;
        this.map.update(dt, eEdge, new Vector3(pp.x, pp.y - GameConfig.player.eyeHeight, pp.z));
      }
    }
    // main menu (2026-12-03): the settings key (default Esc) opens the
    // PAUSED MENU while NOT pointer-locked (the first Esc releases the lock
    // in the controller; the second Esc reaches here). While the menu is UP,
    // the menu owns the close key (capture phase), so this branch only ever
    // OPENS. (Direct Esc → keybinds page is gone; KEYBINDS is a menu button.)
    if (kb && this.profile && !this.settingsScreen && !this.mainMenu && !this.consoleOpen && !this.builderScreen) {
      if (kb.pressed('settings') && !this.player.controller.isLocked) this.openMainMenu();
    }
    // inventory (2026-12-03): I toggles. OPEN is edge-triggered here from the
    // normal keybinds path (only while the inventory is CLOSED — while it is
    // UP the screen's capture-phase listener eats the key and closes it via
    // its own callback, so no double-handling). Works from pointer-locked:
    // openInventory exits the lock first.
    if (kb && this.profile && this.creation === null && !this.settingsScreen && !this.inventoryScreen && !this.consoleOpen && !this.builderScreen) {
      if (kb.pressed('inventory')) this.openInventory();
    }
    // Two gates (2026-12-05 "trapped mouse" rework — the standard
    // browser-FPS contract, researched: 1v1.lol-style click-to-resume,
    // MineVoxel blur-cancels-holds, Day Hike pause-on-unlock):
    //  - lockRequestable: may the free mouse RE-REQUEST the lock? No while
    //    a GUI screen is up (the GUI needs the free mouse); yes otherwise.
    //  - inputEnabled: may GAMEPLAY input run? Only when the pointer is
    //    actually LOCKED and no GUI is up. With the lock down (Esc, Alt,
    //    driver drop, context menu — whatever took it) the keyboard is
    //    dead until a fresh click/press re-captures the mouse. That is
    //    what kills the trap chains the user hit: a Ctrl held for crouch
    //    + W = the browser's RESERVED Ctrl+W (unblockable from the page —
    //    Chrome never delivers it) closing the tab, and stuck held-state
    //    surviving an OS focus steal.
    const lockFree = !(this.hud.mapOpen || this.consoleOpen || this.creation !== null || this.settingsScreen !== null || this.inventoryScreen !== null || this.builderScreen !== null || this.mainMenu !== null);
    this.player.controller.lockRequestable = lockFree;
    this.player.controller.inputEnabled = lockFree && this.player.controller.isLocked;

    this.player.update(dt);
    // ADS edge telemetry (2026-12-04): log aim-state transitions so the
    // remote record shows exactly when the user raised/dropped the aim —
    // controller.update ran above, so isAds is fresh.
    const nowAds = this.player.controller.isAds;
    if (nowAds !== this.prevAds) {
      this.prevAds = nowAds;
      inputProbe.note({ e: 'ads', v: nowAds });
    }
    // Containment net (2026-12-04): if the player ever ends up OUTSIDE the
    // arena — jumped over the perimeter wall (pre-fix builds had uncapped
    // loot stats), a bug, whatever — bring them straight back to the safe
    // spot. groundY=0 is an infinite floor, so without this the void is a
    // prison with no way back (user: "jump out of the map" → "end up
    // closing the window").
    {
      const p = this.player;
      if (this.map.outOfBounds(p.position)) {
        // log BEFORE the teleport (the net's value is the escape vector)
        inputProbe.note({ e: 'oob', x: p.position.x, y: p.position.y, z: p.position.z });
        p.teleportTo(p.respawnPoint);
      }
    }
    this.squad.update(dt);
    this.pvpTeam.update(dt); // no-op while parked; runs the bot team in PvP
    this.modeManager.update(dt);
    // enemies (task 10): dummies are static no-ops; built enemies run their
    // brains (wander/chase/attack over the pathfinder)
    for (const e of this.enemies) e.update(dt);
    // range targets (2026-12-04): death → 2 s → re-erect (self-managed)
    for (const t of this.rangeTargets) t.update(dt);
    // PvE wave loop (task 11): the spawner ticks ONLY while no PvP mode is
    // running (a TDM match must not be fed by the wave spawner). The row
    // mirrors the live state; the moment banners ride the bus events.
    if (!this.modeManager.active) {
      this.spawner.update(dt);
      this.hud.setWaveRow(
        this.spawner.state === 'idle'
          ? null
          : this.spawner.state === 'intermission'
            ? `WAVE ${this.spawner.wave} IN ${Math.max(1, Math.ceil(this.spawner.countdown))}s`
            : `WAVE ${this.spawner.wave} — ${this.spawner.remaining} LEFT`
      );
    } else {
      this.hud.setWaveRow(null);
    }
    this.hud.setLevelRow(
      this.leveling.level,
      this.leveling.xp,
      this.leveling.xpNeeded(this.leveling.level),
      this.leveling.skillPoints,
      this.profile !== null
    );
    // visible loot pickups: bob/spin, collect on proximity — collection
    // emits loot:picked (the constructor subscription banks item + XP +
    // history), so this only drives the animation + list cleanup
    if (this.lootDrops.length > 0) {
      const ppos = this.player.controller.position;
      for (const d of this.lootDrops) d.update(dt, ppos);
      this.lootDrops = this.lootDrops.filter((d) => !d.isCollected);
    }
    // profile persistence (task 11): level/xp/skill points/history update
    // LIVE (that's how the run "rolls up" — there is no run-over screen in
    // the endless game); the localStorage write itself is throttled.
    if (this.profileDirty) {
      this.profileSaveTimer += dt;
      if (this.profileSaveTimer >= 1.5) {
        this.profileSaveTimer = 0;
        if (this.profile) ProfileStore.save(this.profile);
        this.profileDirty = false;
      }
    }
    if (this.inventoryScreen) this.inventoryScreen.update(dt); // hint label sync
    this.hud.setTeamScore(this.modeManager.active && this.modeManager.mode ? this.modeManager.mode.score() : null);
    this.weapons.update(dt);
    this.melee.update(dt);
    // FULL-AUTO (user 2026-12-04: "guns that are fully automatic need to
    // fire fully automatically"): while the trigger is HELD, auto weapons
    // re-fire every frame the cooldown gate allows (the press edge in
    // onMouseDown covers the first round; the cooldown paces the rest at
    // the weapon's fireRate). Semi weapons fire only on the press edge.
    // The hold resets when the lock drops or a screen takes over, so a
    // stale LMB never machine-guns behind a menu.
    if (!this.player.controller.isLocked) this.fireHeld = false;
    if (
      this.fireHeld && this.player.controller.inputEnabled && this.player.controller.isLocked &&
      !this.player.isDowned && !this.player.isDead
    ) {
      const w = this.weapons.currentWeapon;
      if (w && w.auto && w.canFire) {
        const origin = w.muzzlePosition();
        if (w.fire(origin, this.player.controller.forward)) {
          this.player.controller.addRecoil(0.006);
        }
      }
    }
    // SEMI RE-ARM ON ADS (user 2026-12-04: "the gun doesnt shoot when i
    // ads"): holding the trigger, then raising or lowering the aim,
    // produces NO new pointerdown — a semi-auto weapon would stay silent
    // until the trigger is released and re-pressed (relay repro: pistol,
    // LMB held + RMB 1.5 s = 0 extra shots; a fresh click fires fine).
    // While the trigger is physically HELD, re-fire one round on the
    // aim-state edge (controller.adsEdge, either direction). The cooldown
    // gate still applies; auto weapons are excluded (their hold loop
    // already covers the whole hold, edge or not).
    if (
      this.fireHeld && this.player.controller.inputEnabled && this.player.controller.isLocked &&
      !this.player.isDowned && !this.player.isDead &&
      this.player.controller.adsEdge
    ) {
      const w = this.weapons.currentWeapon;
      if (w && !w.auto && w.canFire) {
        if (w.fire(w.muzzlePosition(), this.player.controller.forward)) {
          this.player.controller.addRecoil(0.006);
        }
      }
    }
    // 12-17U INPUT SCOPE: keep the head line (lock/ads/mag/q) fresh even
    // with no events arriving (4 Hz; text rewrites only when changed cheap).
    if (this.scopeEnabled && performance.now() - this.scopePollAt > 250) {
      this.scopePollAt = performance.now();
      this.scopeRender();
    }
    // TAP QUEUE FLUSH (12-17T, supersedes the 12-17S single slot): drain
    // the OLDEST DUE entry the frame its gate reopens (cooldown tick or
    // reload completion) — one shot per flush, the weapon cooldown paces
    // the rest across frames, so rapid blocked clicks become a rate-
    // limited stream instead of silent losses. Stale entries (>2.6 s =
    // longer than any reload) are swept. Gated exactly like onFireDown.
    if (this.shotQueue.length) {
      const nowMs = performance.now();
      while (this.shotQueue.length && nowMs - this.shotQueue[0].born > 2600) this.shotQueue.shift();
      const bw = this.weapons.currentWeapon;
      if (this.shotQueue.length && bw && bw.canFire &&
        this.player.controller.inputEnabled && this.player.controller.isLocked &&
        !this.player.isDowned && !this.player.isDead && this.shotQueue[0].due <= nowMs) {
        this.shotQueue.shift();
        if (bw.fire(bw.muzzlePosition(), this.player.controller.forward)) {
          this.player.controller.addRecoil(0.006);
          inputProbe.note({ e: 'fire', ok: true, w: bw.name, ads: this.player.controller.isAds, buf: 1 });
        }
      }
    }
    // RECAPTURE SHOT (user 2026-12-04: "holding right click... clicking
    // left click to shoot" → no shot on AK/shotgun/MG): a trigger click
    // that lands while the capture is DOWN is the re-capture click itself
    // (the canvas click handler requests the lock on it). Once the lock
    // lands, the queued round goes out from the muzzle — the camera kept
    // its aim, so it flies exactly where they were looking. If the capture
    // never comes back (refused request, menu takeover, down/dead) the
    // queued shot is dropped instead of firing late with a drifted aim.
    // Every new LMB click while still unlocked refreshes the TTL, so a
    // user re-clicking keeps the shot alive until a re-capture succeeds.
    if (this.pendingRecaptureShot > 0) {
      const ctrl = this.player.controller;
      if (
        this.player.isDowned || this.player.isDead ||
        performance.now() - this.pendingRecaptureShot > 3000
      ) {
        inputProbe.note({ e: 'recap', ok: false, why: this.player.isDowned || this.player.isDead ? 'downed' : 'ttl' });
        this.pendingRecaptureShot = 0;
      } else if (ctrl.inputEnabled && ctrl.isLocked) {
        this.pendingRecaptureShot = 0;
        const w = this.weapons.currentWeapon;
        if (w && w.canFire) {
          if (w.fire(w.muzzlePosition(), ctrl.forward)) {
            ctrl.addRecoil(0.006);
            inputProbe.note({ e: 'recap', ok: true });
          } else {
            inputProbe.note({ e: 'recap', ok: false, why: '!canfire' });
          }
        } else {
          inputProbe.note({ e: 'recap', ok: false, why: w ? '!canfire' : 'no-weapon' });
        }
      }
    }
    this.stats.update(dt);
    this.gore.update(dt);
    this.hud.update(dt);
    this.debug.update(dt);
  }

  dispose(): void {
    this.canvas.removeEventListener('pointerdown', this.onFireDown);
    window.removeEventListener('mousedown', this.onLegacyMouseDown, true);
    window.removeEventListener('mouseup', this.onLegacyMouseUp, true);
    window.removeEventListener('pointerup', this.onFireUp);
    window.removeEventListener('pointerdown', this.scopeTap, true);
    window.removeEventListener('pointerup', this.scopeTap, true);
    this.scopeDiv?.remove();
    this.scopeDiv = null;
    if (this.onFirstGesture) {
      window.removeEventListener('pointerdown', this.onFirstGesture);
      window.removeEventListener('keydown', this.onFirstGesture);
    }
    this.musicPlayer.dispose();
    this.audio.dispose();
    window.removeEventListener('contextmenu', this.onContextMenu);
    this.damagePipeline.dispose();
    this.creation?.dispose();
    this.settingsScreen?.dispose();
    this.inventoryScreen?.dispose();
    this.mainMenu?.dispose();
    for (const t of this.rangeTargets) t.dispose();
    this.rangeTargets = [];
    this.player.dispose();
    this.weapons.dispose();
    this.melee.dispose();
    this.assets.dispose(); // cached glTF containers
    this.hud.dispose();
    this.squad.dispose();
    this.pvpTeam.dispose(); // bots only — the player belongs to the Game
    this.debug.dispose();
    this.builderScreen?.dispose();
    this.spawner.dispose();
    for (const d of this.lootDrops) d.dispose();
    this.lootDrops = [];
    this.enemyBuilder.dispose();
    this.devConsole.dispose();
    this.eventBus.clear();
    this.scene.dispose();
    this.engine.dispose();
  }
}
