import { Scene, Vector3 } from '@babylonjs/core';
import { GameConfig, CLASSES, type ClassId } from '../../game/GameConfig';
import { EnemyBase } from './EnemyBase';
import { SegmentedBody } from '../../effects/gore/SegmentedBody';
import { DestructibleBody } from '../../effects/gore/DestructibleBody';
import type { GoreSystem } from '../../effects/gore/GoreSystem';
import type { AssetRegistry } from '../../assets/AssetRegistry';
import { CatAvatar } from '../player/CatAvatar';
import {
  applySkinPackTo,
  clearSkinSink,
  makeSkinSink,
  type SkinSink
} from '../player/skinApply';

let dummyCount = 0;

/** What the dummy copies from the player (the reference model). */
export interface DummyReference {
  classId: ClassId;
  skin?: string;
}

/**
 * Test dummy (task 4 → task 7 → 2026-12-03 player-copy, user: "the two
 * purple cats do not need to follow me around… just make the target
 * dummies a copy of the player so i can see… the target dummies need to be
 * fully destructable — even when the body lays on the ground you should
 * still be able to shoot it and have it explode into gore. heads, hands,
 * elbows, shoulders, feet, knees and hips all need to separate if shot,
 * spraying gore").
 *
 * A static REFERENCE MODEL: a CatAvatar wearing the player's own class
 * tint + skin pack, standing in the arena. No AI, no movement — you walk
 * around it and see yourself.
 *
 * Destruction model:
 *   - alive: 15 damage units (head/torso/tail + the 12 fine limb
 *     sub-parts) each with their own HP; a hit severs its unit and sprays.
 *   - death: the body COLLAPSES to the ground (topples toward the player)
 *     and STAYS a target — post-mortem hits keep severing units while it
 *     lies there, spraying gore, until the torso breaks or everything is
 *     gone (onFullyDestroyed → purge) or the decay timer expires.
 */
export class TestDummy extends EnemyBase {
  readonly name = 'TestDummy';
  readonly body: SegmentedBody;
  readonly destructible: DestructibleBody;
  readonly avatar: CatAvatar;
  readonly skinSink: SkinSink = makeSkinSink();
  private gore: GoreSystem;

  /** True from the collapse (death) until the corpse is purged — the
   *  Game keeps the corpse registered/targetable while this is set. */
  get corpseRemains(): boolean {
    return this.isDead && !this.corpseGone && this.destructible.postMortem;
  }
  private corpseGone = false;
  private corpseTimer = 0;

  /** Fired by the Game when the corpse is purged (list/registry cleanup). */
  onPurged: (() => void) | null = null;

  constructor(
    scene: Scene,
    pos: Vector3,
    gore: GoreSystem,
    ref: DummyReference,
    registry: AssetRegistry | null
  ) {
    const cfg = GameConfig.enemy.dummy;
    super(scene, `dummy_${(dummyCount += 1)}`, cfg.hp);
    this.gore = gore;

    this.root.position.copyFrom(pos);

    // the copy of the player: same class tint, same skin pack,
    // anchored at the dummy's root (feet on the ground)
    const preset = CLASSES[ref.classId] ?? CLASSES.hunter;
    this.avatar = new CatAvatar(scene, this.root.name, this.root.position.clone(), 1.0);
    this.avatar.root.parent = this.root;
    this.avatar.root.position.set(0, 0, 0);
    this.avatar.setTint(preset.color, preset.darkColor, preset.emissive);
    for (const m of this.avatar.partMeshList()) this.registerMesh(m);

    // the segmented body groups the avatar's parts: 7 coarse segments
    // (skin layer) + 12 fine sub-parts (per-joint sever)
    this.body = new SegmentedBody(scene, this.root.name);
    this.body.attachTo(this.avatar.root, this.avatar.spine);
    this.segmentBody = this.body;

    this.destructible = new DestructibleBody(this.body, gore, this.maxHealth);
    this.destructible.collapseOnDeath = true;
    this.destructible.onFullyDestroyed = () => this.purgeCorpse();
    // per-part death rule (user 2026-12-04: "two of any parts = death and
    // head shot = death") — dummies get it too, so the rule is directly
    // playable (chop head = instant, chop two limbs = death)
    this.wirePartDeath();

    if (registry && ref.skin && ref.skin !== 'none') {
      applySkinPackTo(this.avatar, this.body, ref.skin, registry, this.skinSink);
    }
  }

  update(dt: number): void {
    this.avatar.update(dt);
    if (this.corpseRemains) {
      this.corpseTimer += dt;
      if (this.corpseTimer >= GameConfig.enemy.dummy.corpseDecay) {
        this.purgeCorpse();
      }
    } else {
      this.corpseTimer = 0;
    }
  }

  protected die(): void {
    const base = this.root.position.clone();
    const dir = new Vector3(0, 1, 0);
    if (this.lastHitPoint) {
      const delta = this.lastHitPoint.subtract(base);
      if (delta.lengthSquared() > 0.0001) dir.copyFrom(delta.normalize());
    }
    // collapseOnDeath → the body topples and STAYS a target; the owner
    // (Game) keeps the corpse in the enemy list / registry for it
    this.destructible.onDeath(this.lastHitPoint, base, dir);
    this.notifyDeath();
    // NOTE: no root.setEnabled(false) — the corpse stays visible and
    // shootable until it is torn apart or decays.
  }

  /** Purge the corpse (fully torn apart, decay timer, or dclear): a last
   *  burst, then everything is disposed. */
  purgeCorpse(): void {
    if (this.corpseGone) return;
    this.corpseGone = true;
    const p = this.root.position.clone();
    this.gore.spawnBloodPool(p, 0.8);
    this.gore.spawnGuts(p);
    clearSkinSink(this.avatar, this.skinSink);
    this.destructible.dispose();
    this.body.dispose();
    this.avatar.dispose();
    this.root.dispose(true);
    this.onPurged?.();
  }

  dispose(): void {
    this.purgeCorpse();
    super.dispose();
  }
}
