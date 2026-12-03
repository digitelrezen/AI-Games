import { Vector3 } from '@babylonjs/core';
import { GameConfig } from '../game/GameConfig';
import { EnemyBuilder } from '../entities/enemies/EnemyBuilder';
import type { EnemyInstance } from '../entities/enemies/EnemyInstance';
import type { EnemyDefinition, EnemyTier } from '../data/EnemyTypes';

/**
 * The PvE wave spawner (task 11 — "the game should spawn them", endless,
 * no end — goal 23).
 *
 * Drives the existing EnemyBuilder: each wave is a composition of the
 * loaded definitions (trash always; champion/miniboss/boss unlock on the
 * configured waves) with stats SCALED per wave (+hpGrowth per wave on HP
 * and attack damage — speed never creeps). Spawns are staggered around a
 * ring at the player's position so the wave is visible as it arrives, and
 * each enemy's aggro range is raised to at least cover its spawn distance
 * (a trash spawned 20 m out must not wait at home for the player to walk
 * into its 12 m radius).
 *
 * State machine: idle -> intermission (countdown) -> active (staggered
 * spawns until the last of this spawner's enemies dies) -> intermission
 * for the next wave. Forever. Difficulty comes from count + scaling;
 * there is deliberately no final wave.
 *
 * One wave composition is decided at wave START (pending list), so the
 * wave is deterministic mid-fight; the per-enemy aggro lift uses the
 * actual spawn distance.
 */
export interface SpawnerHooks {
  /** Where to center the spawn ring (the player's live position). */
  playerPos: () => Vector3;
  /** Arena half-extent — spawn positions clamp inside it (2 m margin). */
  arenaHalf: number;
  /** A wave begins (n units will spawn this wave). */
  onWaveStarted: (wave: number, total: number) => void;
  /** Every enemy of the wave is dead (intermission follows). */
  onWaveComplete: (wave: number) => void;
}

export type SpawnerState = 'idle' | 'intermission' | 'active';

interface PendingSpawn {
  def: EnemyDefinition;
  pos: Vector3;
}

export class EnemySpawner {
  /** Highest wave currently in progress (0 = none yet). */
  wave = 0;
  state: SpawnerState = 'idle';
  /** Seconds left in the current intermission (readout). */
  countdown = 0;
  /** Enemies of the current wave still alive (readout). */
  remaining = 0;

  private hooks: SpawnerHooks;
  private builder: EnemyBuilder;
  private pending: PendingSpawn[] = [];
  private spawnTimer = 0;
  /** Instances THIS spawner created (the completion check ignores
   *  console-spawned or builder-screen test enemies). */
  private mine: Set<EnemyInstance> = new Set();

  constructor(builder: EnemyBuilder, hooks: SpawnerHooks) {
    this.builder = builder;
    this.hooks = hooks;
  }

  /** Begin the wave sequence from wave 1 (run start). */
  start(): void {
    if (this.state !== 'idle') return;
    this.beginIntermission(1, GameConfig.waves.firstWaveDelay);
  }

  /** Reset to idle (new run): drops any pending/owned tracking. */
  reset(): void {
    this.state = 'idle';
    this.wave = 0;
    this.countdown = 0;
    this.remaining = 0;
    this.pending = [];
    this.mine.clear();
  }

  /** Skip the current intermission (console `wavestart`). */
  skipIntermission(): void {
    if (this.state === 'intermission') this.startWave(this.wave);
  }

  /** Jump straight to a given wave (console `wave <n>`). */
  jumpTo(wave: number): void {
    const w = Math.max(1, Math.min(99, Math.round(wave)));
    this.mine.clear();
    this.pending = [];
    this.beginIntermission(w, 1.5);
  }

  private beginIntermission(wave: number, seconds: number): void {
    this.state = 'intermission';
    this.wave = wave;
    this.countdown = seconds;
  }

  /** Compose + begin a wave: build the pending spawn list, fire the hook. */
  private startWave(wave: number): void {
    this.state = 'active';
    this.countdown = 0;
    this.pending = this.composeWave(wave);
    this.spawnTimer = 0;
    this.mine.clear();
    this.remaining = this.pending.length;
    this.hooks.onWaveStarted(wave, this.pending.length);
  }

  /**
   * The wave's composition (deterministic per wave number):
   *   count = startCount + (wave-1)*countPerWave, capped at maxCount
   *   trash always; champion from tierUnlock.champion, miniboss from
   *   tierUnlock.miniboss; one boss every bossEvery-th wave (steals one
   *   slot from the rest)
   *   the remaining slots split by tier weight (trash 60 / champion 30 /
   *   miniboss 10, renormalized over what is unlocked)
   * Every definition is CLONED with wave-scaled stats — the store's
   * definitions are never mutated (builder-authored data stays intact).
   */
  private composeWave(wave: number): PendingSpawn[] {
    const w = GameConfig.waves;
    const scale = 1 + w.hpGrowth * (wave - 1);
    const count = Math.min(w.maxCount, w.startCount + (wave - 1) * w.countPerWave);

    const avail: { tier: EnemyTier; weight: number }[] = [{ tier: 'trash', weight: 60 }];
    if (wave >= w.tierUnlock.champion) avail.push({ tier: 'champion', weight: 30 });
    if (wave >= w.tierUnlock.miniboss) avail.push({ tier: 'miniboss', weight: 10 });

    let n = count;
    const out: PendingSpawn[] = [];
    const center = this.hooks.playerPos();
    const place = (def: EnemyDefinition): void => {
      const ang = Math.random() * Math.PI * 2;
      const radius = w.spawnRingMin + Math.random() * (w.spawnRingMax - w.spawnRingMin);
      const half = this.hooks.arenaHalf - 2;
      const pos = new Vector3(
        Math.max(-half, Math.min(half, center.x + Math.cos(ang) * radius)),
        0,
        Math.max(-half, Math.min(half, center.z + Math.sin(ang) * radius))
      );
      out.push(this.scaleDef(def, scale, center, pos));
    };

    // boss every Nth wave (one slot, guaranteed presence)
    if (w.bossEvery > 0 && wave % w.bossEvery === 0) {
      const boss = this.findTier('boss');
      if (boss) {
        place(boss);
        n--;
      }
    }

    const totalWeight = avail.reduce((s, a) => s + a.weight, 0);
    for (const a of avail) {
      const share = Math.round((n * a.weight) / totalWeight);
      for (let i = 0; i < share; i++) {
        const def = this.findTier(a.tier);
        if (def) place(def);
      }
    }
    // top up any rounding remainder with trash
    while (out.length < n && n > 0) {
      const def = this.findTier('trash');
      if (def) place(def);
      n--;
    }
    return out;
  }

  /** A stored definition of the tier (first match — user data wins by
   *  insertion order over the shipped defaults). */
  private findTier(tier: EnemyTier): EnemyDefinition | undefined {
    for (const def of this.builder.store.definitions.values()) {
      if (def.tier === tier) return def;
    }
    return undefined;
  }

  /** Wave-scaled CLONE of a definition (store untouched): HP and attack
   *  damage scale with the wave; aggro range is raised to at least cover
   *  the actual spawn distance (engagement is guaranteed, no waiting). */
  private scaleDef(def: EnemyDefinition, scale: number, center: Vector3, pos: Vector3): PendingSpawn {
    const dist = Vector3.Distance(pos, center);
    const stats = {
      maxHp: Math.round(def.stats.maxHp * scale),
      speed: def.stats.speed,
      aggroRange: Math.max(def.stats.aggroRange, dist + 2),
      deaggroRange: Math.max(def.stats.deaggroRange, dist + 8),
      wanderRadius: def.stats.wanderRadius
    };
    const attacks = def.attacks.map((a) => ({
      ...a,
      damage: Math.round(a.damage * scale * 10) / 10
    }));
    return { def: { ...def, stats, attacks }, pos };
  }

  update(dt: number): void {
    if (this.state === 'intermission') {
      this.countdown -= dt;
      if (this.countdown <= 0) this.startWave(this.wave);
      return;
    }
    if (this.state !== 'active') return;

    // staggered spawns: one unit every spawnInterval seconds
    if (this.pending.length > 0) {
      this.spawnTimer += dt;
      const interval = GameConfig.waves.spawnInterval;
      while (this.spawnTimer >= interval && this.pending.length > 0) {
        this.spawnTimer -= interval;
        const p = this.pending.shift();
        if (!p) break;
        const inst = this.builder.spawnDefinition(p.def, p.pos);
        if (inst) this.mine.add(inst);
      }
    }

    // wave complete: nothing left to spawn and every owned enemy is dead
    if (this.pending.length === 0 && this.mine.size > 0) {
      const alive = [...this.mine].filter((e) => !e.isDead).length;
      this.remaining = alive;
      if (alive === 0) {
        const done = this.wave;
        this.hooks.onWaveComplete(done);
        this.beginIntermission(done + 1, GameConfig.waves.intermission);
      }
    }
  }

  /** One-line state for the console readout. */
  summary(): string {
    if (this.state === 'idle') return 'no wave running (wave <n> jumps straight in)';
    if (this.state === 'intermission') return `wave ${this.wave} starts in ${Math.max(0, this.countdown).toFixed(0)}s`;
    return `wave ${this.wave} active — ${this.remaining} left`;
  }

  dispose(): void {
    this.pending = [];
    this.mine.clear();
    this.state = 'idle';
  }
}
