import { Color3, Color4, Engine, Scene, Vector3 } from '@babylonjs/core';
import { DebugOverlay } from '../admin/DebugOverlay';
import { DevConsole } from '../admin/DevConsole';
import { LanHooks } from '../admin/LanHooks';
import { GameConfig } from './GameConfig';
import { EventBus, GameEvents } from '../events/EventBus';
import { GoreSystem } from '../effects/gore/GoreSystem';
import { TestArena } from '../maps/TestArena';
import { Player } from '../entities/player/Player';
import { Squad } from '../entities/actors/Squad';
import { TestDummy } from '../entities/enemies/TestDummy';
import { EnemyBase } from '../entities/enemies/EnemyBase';
import { HUD, HudMapData } from '../ui/HUD';
import { CreationScreen } from '../ui/CreationScreen';
import { PlayerProfile, ProfileStore } from '../systems/PlayerProfile';
import { TestPistol } from '../weapons/TestPistol';
import { WeaponSlots } from '../weapons/WeaponSlots';

/**
 * Game orchestrator: owns the engine, scene, map, player, weapons, HUD
 * and admin tools. Runs the render loop and per-frame updates.
 *
 * Display & scaling: the canvas fills the window (CSS 100%); on window
 * resize the engine resizes its render buffer to the canvas client size.
 * Babylon derives camera aspect from the viewport, so any resolution —
 * 1080p, 1440p, 3440x1440 ultrawide — renders without distortion.
 */
export class Game {
  readonly engine: Engine;
  readonly scene: Scene;
  readonly eventBus = new EventBus();
  readonly lan = new LanHooks();
  private canvas: HTMLCanvasElement;
  private map!: TestArena;
  private player!: Player;
  private squad!: Squad;
  /** Live enemies (test dummies now; the spawner lands in task 11). */
  private enemies: EnemyBase[] = [];
  private weapons!: WeaponSlots;
  private hud!: HUD;
  private debug!: DebugOverlay;
  private devConsole!: DevConsole;
  private gore!: GoreSystem;
  private consoleOpen = false;
  private profile: PlayerProfile | null = null;
  private creation: CreationScreen | null = null;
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
    // map
    this.map = new TestArena(this.scene);
    this.map.build();

    // test dummies (placeholder until the enemy spawner, task 11)
    this.spawnDummy(2);

    // player
    const spawn = new Vector3(0, GameConfig.player.eyeHeight, 12);
    this.player = new Player(this.scene, this.eventBus, this.canvas, this.map.getColliders(), spawn);

    // co-op squad (task 4): slot 0 = the player; fill() auto-fills the rest
    // with cat bots — solo-playable, any class combo (decision 14).
    this.squad = new Squad(this.scene, this.eventBus, this.canvas, this.map.getColliders());
    this.squad.setPlayer(this.player);
    this.squad.setEnemiesProvider(() => this.enemies);

    // weapons
    this.weapons = new WeaponSlots(this.scene, this.eventBus);
    const pistol = new TestPistol(this.scene, this.eventBus);
    pistol.buildViewModel();
    pistol.attachToCamera(this.player.controller.camera);
    this.weapons.equip(0, pistol);

    // gore (scaffold)
    this.gore = new GoreSystem(this.scene);

    // ui + admin
    this.hud = new HUD(
      this.scene,
      this.canvas,
      this.eventBus,
      () => this.weapons.currentWeapon?.name ?? '—',
      this.player,
      () => [this.squad.aliveCount(), this.squad.slots.length],
      () => this.mapData()
    );
    this.debug = new DebugOverlay(this.scene, this.canvas, this.engine, () => this.debugInfo());
    this.devConsole = new DevConsole(this.scene, this.canvas);
    this.devConsole.onToggle = (open) => {
      this.consoleOpen = open;
      this.eventBus.emit(GameEvents.ConsoleToggled, open);
    };
    this.registerConsoleCommands();

    // firing input (left mouse while pointer-locked)
    this.canvas.addEventListener('mousedown', this.onMouseDown);

    this.lan.onStatusChanged(() => this.eventBus.emit(GameEvents.LanStatusChanged, this.lan.status));

    // boot flow (task 3): existing profile → straight into the run;
    // no profile → creation screen (name + class) over the live arena
    const existing = ProfileStore.load();
    if (existing) {
      this.beginRun(existing);
    } else {
      this.showCreation();
    }
  }

  /** Show the creation screen; player input gated until launch. */
  private showCreation(): void {
    this.player.controller.inputEnabled = false;
    if (document.pointerLockElement) document.exitPointerLock();
    // canvas focus routes keyboard to the GUI's focused control (v8)
    this.canvas.focus();
    this.creation = new CreationScreen(this.scene, this.canvas, {
      onClassSelected: (classId) => {
        const preset = GameConfig.classes[classId];
        this.player.avatar.setTint(preset.color, preset.darkColor, preset.emissive);
      },
      onLaunch: (name, classId) => {
        this.creation?.dispose();
        this.creation = null;
        this.beginRun(ProfileStore.newProfile(name, classId));
      }
    });
    this.creation.open();
  }

  /** Activate a profile and go live: class stats + tint applied, run begins. */
  private beginRun(profile: PlayerProfile): void {
    this.profile = profile;
    profile.history.runs += 1;
    ProfileStore.save(profile);
    this.player.applyProfile(profile); // also emits PlayerProfileLoaded (task 4)
    this.player.controller.inputEnabled = true;
    this.squad.fill(); // co-op crew: auto-fill empty slots with bots (task 4)
    this.eventBus.emit(GameEvents.GameStarted);
  }

  private debugInfo(): string {
    const p = this.player.controller.position;
    const who = this.profile ? `${this.profile.name} (${GameConfig.classes[this.profile.classId].displayName})` : 'guest';
    const state = this.player.isDowned ? ' | DOWN' : this.player.isDead ? ' | DEAD' : '';
    return `pos ${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)} | squad ${this.squad.aliveCount()}/${this.squad.slots.length} | hp ${Math.ceil(this.player.hp)}/${this.player.maxHp}${state} | ${who}`;
  }

  /** World positions for the HUD map/radar (task 4). */
  private mapData(): HudMapData {
    return {
      playerPos: this.player.controller.position,
      squad: this.squad.slots
        .filter((a): a is NonNullable<typeof a> => a !== null)
        .map((a) => ({ name: a.name, pos: a.controller.position })),
      enemies: this.enemies.map((e) => ({ pos: e.position })),
      safePos: this.player.respawnPoint,
      arenaCenter: new Vector3(0, 0, 0),
      arenaSize: GameConfig.arena.size
    };
  }

  // ------------------------------------------------------------------ testing

  /** Spawn n test dummies at spread positions (placeholder spawner). */
  spawnDummy(n = 1): void {
    for (let i = 0; i < n; i++) {
      const d = new TestDummy(this.scene, new Vector3(-4 + i * 8, 0, -18));
      d.setOnDeath((killer) => {
        const idx = this.enemies.indexOf(d);
        if (idx >= 0) this.enemies.splice(idx, 1);
        this.eventBus.emit(GameEvents.EntityDied, { entity: d, killer });
      });
      this.enemies.push(d);
    }
  }

  /** Drop the first squad bot for the death/revive test. */
  killFirstBot(): void {
    const bot = this.squad.slots.find((a) => a && !a.isPlayer);
    if (bot) bot.takeDamage(9999, this.player);
  }

  private registerConsoleCommands(): void {
    this.devConsole.registerCommand('help', () =>
      'commands: help | map | respawn | kill | dummy [n] | dclear | killbot | squad | pos | clear | lan | gore'
    );
    this.devConsole.registerCommand('map', () => {
      this.hud.toggleMap();
      return `map mode: ${this.hud.mapMode}`;
    });
    this.devConsole.registerCommand('respawn', () => {
      this.player.respawnAtSafe();
      return 'respawned at safe spot';
    });
    this.devConsole.registerCommand('kill', () => {
      this.player.takeDamage(9999);
      return 'you are down (watch the revive/respawn timer)';
    });
    this.devConsole.registerCommand('dummy', (args) => {
      const n = Math.max(1, Math.min(10, args.length > 0 ? parseInt(args[0], 10) || 1 : 1));
      this.spawnDummy(n);
      return `${n} dummy(ies) spawned`;
    });
    this.devConsole.registerCommand('dclear', () => {
      const n = this.enemies.length;
      for (const e of this.enemies) e.root.dispose(true);
      this.enemies.length = 0;
      return `cleared ${n} dummies`;
    });
    this.devConsole.registerCommand('killbot', () => {
      this.killFirstBot();
      return 'squad bot dropped — titan will revive it';
    });
    this.devConsole.registerCommand('squad', () => {
      const list = this.squad.slots
        .map((a, i) =>
          a
            ? `${i}:${a.name}${a.isPlayer ? '(you)' : ''}${a.isDowned ? ' [down]' : a.isDead ? ' [dead]' : ''}`
            : `${i}:empty`
        )
        .join('  ');
      return list;
    });
    this.devConsole.registerCommand('pos', () => {
      const p = this.player.controller.position;
      return `pos: ${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)}`;
    });
    this.devConsole.registerCommand('clear', () => {
      this.devConsole.clear();
      return '';
    });
    this.devConsole.registerCommand('lan', () => `LAN: ${this.lan.status} (max ${this.lan.maxPlayers} players, relay in step 4)`);
    this.devConsole.registerCommand('gore', () => `gore system: ${this.gore.isEnabled ? 'enabled' : 'disabled'} (scaffold — effects land in step 2/3)`);
  }

  private onMouseDown = (e: MouseEvent): void => {
    if (e.button !== 0 || !this.player.controller.isLocked) return;
    const origin = this.player.controller.camera.position.clone();
    const dir = this.player.controller.forward;
    if (this.weapons.currentWeapon?.fire(origin, dir)) {
      this.player.controller.addRecoil(0.006);
    }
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
    this.player.controller.inputEnabled = !(this.hud.mapOpen || this.consoleOpen || this.creation !== null);

    this.player.update(dt);
    this.squad.update(dt);
    this.weapons.update(dt);
    this.gore.update(dt);
    this.hud.update(dt);
    this.debug.update(dt);
  }

  dispose(): void {
    this.canvas.removeEventListener('mousedown', this.onMouseDown);
    this.creation?.dispose();
    this.player.dispose();
    this.weapons.dispose();
    this.hud.dispose();
    this.squad.dispose(); // bots only — the player belongs to the Game
    this.debug.dispose();
    this.devConsole.dispose();
    this.eventBus.clear();
    this.scene.dispose();
    this.engine.dispose();
  }
}
