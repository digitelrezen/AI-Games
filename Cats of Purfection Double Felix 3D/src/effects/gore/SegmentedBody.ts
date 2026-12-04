import { Scene, TransformNode, Vector3 } from '@babylonjs/core';

/**
 * Segment names — the SKELETAL segmentation of a biped body.
 * This is the BODY segmentation (used for segment-based damage,
 * ragdoll, and skin slot mapping). It is independent of the entity's
 * logical mesh groups.
 *
 * TWO LAYERS (2026-12-03, user spec — see DestructibleBody):
 *  - COARSE (7, the original set): head, torso, armL, armR, legL, legR, tail.
 *    These stay the SKIN-SLOT units (AssetTypes/SLOTS, skin pack
 *    manifests) and the "whole limb flies off" amputation layer.
 *  - FINE (12 sub-parts, the new set): shoulder/elbow/hand per side,
 *    hip/knee/foot per side. Each is a child TransformNode of its coarse
 *    segment; the procedural body parts group into the fine sub-part that
 *    owns them, so a shot at the hand severs ONLY the hand (and sprays).
 */
export type SegmentName =
  | 'head' | 'torso'
  | 'armL' | 'armR'
  | 'legL' | 'legR'
  | 'tail';

/** Fine limb sub-parts (one per named joint, per side). */
export type LimbPart =
  | 'shoulderL' | 'elbowL' | 'handL'
  | 'shoulderR' | 'elbowR' | 'handR'
  | 'hipL' | 'kneeL' | 'footL'
  | 'hipR' | 'kneeR' | 'footR';

/** Any damage unit: a coarse segment or a fine sub-part. */
export type PartName = SegmentName | LimbPart;

export const SEGMENT_NAMES: SegmentName[] = [
  'head', 'torso', 'armL', 'armR', 'legL', 'legR', 'tail'
];

export const LIMB_PARTS: LimbPart[] = [
  'shoulderL', 'elbowL', 'handL',
  'shoulderR', 'elbowR', 'handR',
  'hipL', 'kneeL', 'footL',
  'hipR', 'kneeR', 'footR'
];

/** All 15 damage units — the ragdoll iterates this (coarse first, then
 *  the fine parts of any limb whose coarse node still survives). */
export const PART_NAMES: PartName[] = [
  ...SEGMENT_NAMES, ...LIMB_PARTS
];

/** Which coarse segment owns each fine sub-part (parent node). */
const LIMB_PARENT: Record<LimbPart, SegmentName> = {
  shoulderL: 'armL', elbowL: 'armL', handL: 'armL',
  shoulderR: 'armR', elbowR: 'armR', handR: 'armR',
  hipL: 'legL', kneeL: 'legL', footL: 'legL',
  hipR: 'legR', kneeR: 'legR', footR: 'legR'
};

/** Fine parts that live under each coarse limb (for the sever cascade). */
const LIMBS_OF: Record<SegmentName, LimbPart[]> = {
  head: [], torso: [], tail: [],
  armL: ['shoulderL', 'elbowL', 'handL'],
  armR: ['shoulderR', 'elbowR', 'handR'],
  legL: ['hipL', 'kneeL', 'footL'],
  legR: ['hipR', 'kneeR', 'footR']
};

/**
 * Coarse parts that come OFF with a severed coarse part (2026-12-04
 * playtest: "it is like the center body blows out and not like the arms..
 * shouldnt be able to blow the body out and still have arms connected").
 * The upper parts are SIBLINGS under the spine pivot, so tearing the torso
 * out would leave the head/arms/tail floating where the body was — when a
 * part's unit severs, everything physically attached to it severs with it.
 * (Legs stay root-parented: a blown-out leg does not take the other leg.)
 */
export const COARSE_CASCADE: Record<SegmentName, SegmentName[]> = {
  head: [],
  torso: ['head', 'armL', 'armR', 'tail'],
  armL: [],
  armR: [],
  legL: [],
  legR: [],
  tail: []
};

/** Fine-part damage cascade (2026-12-04, user: "i shot the thigh out..
 * the calf and foot were still moving towards me even though i shot
 * the calf out"). A limb's fine units are FLAT siblings under the coarse
 * limb node (thigh/calf/foot each hang off the leg node directly), so
 * severing one does NOT structurally take the ones below it — the damage
 * layer must sever them explicitly. A blown-out upper part takes
 * everything further down the same limb: no dangling feet/hands left
 * swinging on the gait. */
export const FINE_CHAIN: Record<LimbPart, LimbPart[]> = {
  shoulderL: ['elbowL', 'handL'],
  elbowL: ['handL'],
  handL: [],
  shoulderR: ['elbowR', 'handR'],
  elbowR: ['handR'],
  handR: [],
  hipL: ['kneeL', 'footL'],
  kneeL: ['footL'],
  footL: [],
  hipR: ['kneeR', 'footR'],
  kneeR: ['footR'],
  footR: []
};

const ALL_PARTS: Record<string, PartName> = Object.fromEntries(
  PART_NAMES.map((p) => [p, p])
);

/** The prefix every segment/sub-part node carries (name-based resolution). */
const SEG_PREFIX = '_seg_';

/**
 * Segmented body — a logical body model that groups an entity's mesh
 * into damage segments and tracks sever state.
 *
 * Works at two levels:
 *   1. Attach: take the entity's root TransformNode and assign each
 *      child mesh to a segment (coarse) / sub-part (fine) TransformNode.
 *   2. Sever: detach a node so it can be launched as debris.
 *   3. Reattach: re-parent for reset.
 *
 * Resolution is NAME-FIRST: a child named `_seg_head` (or the fine
 * `_seg_handL` etc.) is assigned by that name, with a keyword fallback
 * for un-named children.
 *
 * This class is body-agnostic: it doesn't own HP, particles, or physics.
 * DestructibleBody layers damage + gore on top.
 */
export class SegmentedBody {
  /** The entity's root node (all parts live under it). */
  root: TransformNode | null = null;

  /** Coarse segment nodes (the 7 SKIN-SLOT units — the skin replacement
   *  parts parent under these, so skin-slot manifests keep working). */
  segments = new Map<SegmentName, TransformNode>();

  /** The parent each part node was attached under (attachTo) — upper
   *  coarse nodes live under the avatar's SPINE so the midsection can
   *  bend; resetSegments() must restore THAT parent, not the root, or
   *  every respawn/reattach un-bends the hierarchy (found 2026-12-03:
   *  reattaching on beginRun dragged the head/torso/arm segs back to the
   *  root, and the whole upper body rendered un-bent at root height). */
  private nodeParent = new Map<TransformNode, TransformNode>();

  /** Fine sub-part nodes (the 12 damage sub-parts) — children of their
   *  coarse segment node at its origin. */
  subSegments = new Map<PartName, TransformNode>();

  /** Per-segment HP pool (initial HP; decremented on hit). Keyed by any
   *  PartName. Damage lands here — see DestructibleBody.damageSegment. */
  segHp = new Map<PartName, number>();

  /** Whether a segment is currently severed (detached from root). */
  segmentSevered = new Map<PartName, boolean>();

  private scene: Scene;

  /** Stable key for gore bookkeeping (debris ownership, purge on dispose). */
  readonly key: string;

  constructor(scene: Scene, key: string) {
    this.scene = scene;
    this.key = key;
  }

  /** Build the 7 coarse segment nodes + the 12 fine sub-part nodes, then
   *  assign every body part to its part node.
   *  Idempotent: re-calling clears previous nodes first.
   *
   *  `spine` (optional, CatAvatar bodies): a midsection pivot the upper
   *  segments hang from so crouch/slide can BEND the torso/head/arms
   *  (2026-12-03, user: "make our mid section flexible"). When given:
   *    - coarse {head, torso, tail, armL, armR} parent under the spine
   *      at its origin (spine-local 0,0,0 = the hip pivot), so their
   *      meshes (already spine-parented by CatAvatar.rig()) keep their
   *      world positions at bend 0;
   *    - coarse {legL, legR} stay under the root (legs never bend);
   *    - the spine node itself is never routed as a body part;
   *    - parts are snapshotted from BOTH root and spine children.
   *  Bodies without a spine (enemies, old models) behave exactly as
   *  before. */
  attachTo(root: TransformNode, spine?: TransformNode): void {
    this.root = root;

    // fresh pass: dispose any prior part nodes
    for (const n of this.segsToDispose()) n.dispose(false);
    this.segments.clear();
    this.subSegments.clear();

    // the upper coarse segments bend with the spine; the leg pair stays
    // root-anchored (the hip/knee/foot fine chain hangs off them)
    const UPPER = new Set<string>(['head', 'torso', 'tail', 'armL', 'armR']);

    // SNAPSHOT the body's parts FIRST (getChildren() returns the live
    // array — creating the part nodes below would grow it, and routing a
    // part node to itself creates a parent cycle → _syncParentEnabledState
    // infinite recursion)
    const sources = spine ? [root, spine] : [root];
    const bodyParts = sources.flatMap((r) => (r.getChildren() as TransformNode[]).slice());

    // coarse segments — the node name carries the ENTITY prefix
    // ('dummy_1_seg_armL'): EnemyInstance.buildJoints looks the joints up
    // as `${avatarRootName}_seg_<part>`, and segmentOfNode's parent walk
    // finds them via indexOf('_seg_')
    for (const name of SEGMENT_NAMES) {
      const node = new TransformNode(`${root.name}${SEG_PREFIX}${name}`, this.scene);
      if (spine && UPPER.has(name)) node.parent = spine;
      else node.parent = root;
      this.nodeParent.set(node, node.parent as TransformNode);
      this.segments.set(name, node);
    }
    // fine sub-parts — children of their coarse limb, at its origin
    for (const limb of LIMB_PARTS) {
      const node = new TransformNode(`${root.name}${SEG_PREFIX}${limb}`, this.scene);
      node.parent = this.segments.get(LIMB_PARENT[limb])!;
      this.nodeParent.set(node, node.parent as TransformNode);
      this.subSegments.set(limb, node);
    }

    // assign every body part (the pre-created snapshot) to a part node
    for (const child of bodyParts) {
      if (child === spine) continue; // the pivot is not a body part
      this.route(child);
    }
  }

  /** Dispose the part nodes from the last attach pass. */
  private segsToDispose(): TransformNode[] {
    const list: TransformNode[] = [];
    this.segments.forEach((n) => list.push(n));
    this.subSegments.forEach((n) => list.push(n));
    return list;
  }

  /**
   * Assign a node to the part node that owns it.
   * Name-first: if the node is already named `_seg_<part>`, use that;
   * otherwise classify by keyword.
   * Returns the part the node was routed to (for testing/logging).
   */
  route(node: TransformNode): PartName {
    const part = this.classify(node.name);
    const target = this.partNode(part);
    if (target && target !== node && node.parent !== target) node.parent = target;
    return part;
  }

  /** The part node (coarse or fine) for a name. */
  partNode(part: PartName): TransformNode | null {
    return this.subSegments.get(part) ?? this.segments.get(part as SegmentName) ?? null;
  }

  /**
   * Classify a mesh/part name into a damage unit.
   *
   * The body is a bipedal cat (2026-12-03):
   *   head parts → 'head' (no sub-parts)
   *   torso parts → 'torso' (no sub-parts)
   *   tail → 'tail' (no sub-parts)
   *   shoulder ball + upper arm → shoulderL/R
   *   forearm → elbowL/R          knee + shin → kneeL/R
   *   hand/fingers/thumb → handL/R   thigh → hipL/R
   *   foot/boot → footL/R
   *   legacy quad stub legs → the coarse legL/R (kept for old bodies)
   *
   * Side comes from the part name ('shoulderL' vs 'shoulderR'), NOT from
   * the left/right world position.
   */
  private classify(name: string): PartName {
    const n = name.toLowerCase();

    // already a part node — the name may carry the entity prefix
    // ('dummy_1_seg_handL'), so search for '_seg_' anywhere
    const segIdx = n.indexOf('_seg_');
    if (segIdx !== -1) {
      const part = ALL_PARTS[n.slice(segIdx + SEG_PREFIX.length)];
      if (part) return part;
    }

    // Part meshes carry the ENTITY NAME as prefix ('dummy_1_earL',
    // 'cat_felix_upperArmL') — strip everything up to the last '_' so the
    // keyword rules see the bare part name.
    const core = n.split('_').pop() || n;

    // head set
    if (core.includes('muzzle') || core.includes('nose') || core.includes('eye') ||
        core.includes('mask') || core.includes('whisker') || core.startsWith('ear') ||
        core.includes('sensor') || core.includes('head') || core.includes('visor')) {
      return 'head';
    }

    // fine leg units — most specific first: the THIGH is the hip unit;
    // the pelvis ('hip'/'hipJoint') belongs to the TORSO set below
    if (core.includes('thigh')) return sideOf(core) === 'R' ? 'hipR' : 'hipL';
    if (core.includes('knee') || core.includes('shin')) return sideOf(core) === 'R' ? 'kneeR' : 'kneeL';
    if (core.includes('foot') || core.includes('boot')) return sideOf(core) === 'R' ? 'footR' : 'footL';

    // fine arm units
    if (core.includes('upperarm') || core.includes('shoulder')) return sideOf(core) === 'R' ? 'shoulderR' : 'shoulderL';
    if (core.includes('forearm') || core.includes('elbow')) return sideOf(core) === 'R' ? 'elbowR' : 'elbowL';
    if (core.includes('hand') || core.includes('thumb') || core.includes('finger') ||
        core.includes('claw') || core.includes('paw')) {
      return sideOf(core) === 'R' ? 'handR' : 'handL';
    }

    // tail
    if (core.startsWith('tail')) return 'tail';

    // torso set (includes the pelvis: 'hip'/'hips'/'hipJoint')
    if (core.includes('torso') || core.includes('body') || core.includes('chest') ||
        core.includes('back') || core.includes('ab') || core.includes('hip')) {
      return 'torso';
    }

    // legacy quad stub legs (pre-bipedal bodies keep coarse resolution)
    if (core === 'leg0' || core === 'leg3') return 'legL';
    if (core === 'leg1' || core === 'leg2') return 'legR';

    // generic keyword fallback (coarse)
    if (core.includes('arm')) return sideOf(core) === 'R' ? 'armR' : 'armL';
    if (core.includes('leg')) return sideOf(core) === 'R' ? 'legR' : 'legL';

    // default: torso (unknown parts group with the body)
    return 'torso';
  }

  /**
   * Which part owns the given node — walk up the parent chain looking for
   * a part node. The FIRST (nearest) match wins, so a procedural part
   * under `_seg_handL` (which sits under `_seg_armL`) resolves to the
   * FINE 'handL', while a skin part parented directly on `_seg_armL`
   * resolves to the COARSE 'armL'. Falls back to classifying by name.
   * Returns null if the node is not under any part node.
   */
  segmentOfNode(node: TransformNode | null): PartName | null {
    if (!node) return null;
    let cur: TransformNode | null = node;
    while (cur) {
      const n = cur.name.toLowerCase();
      const segIdx = n.indexOf('_seg_');
      if (segIdx !== -1) {
        const part = ALL_PARTS[n.slice(segIdx + SEG_PREFIX.length)];
        if (part) return part;
      }
      cur = (cur.parent as TransformNode | null) ?? null;
    }
    // name-keyword fallback
    const part = this.classify(node.name);
    return this.partNode(part) ? part : null;
  }

  /** Set the initial HP pool for a part (coarse or fine). */
  setSegmentHp(part: PartName, hp: number): void {
    this.segHp.set(part, hp);
  }

  /** Current HP of a part (0 if not initialized). */
  segmentHp(part: PartName): number {
    return this.segHp.get(part) ?? 0;
  }

  /**
   * Apply damage to a part's HP pool. Returns true when the pool
   * drops to 0 (sever threshold reached).
   */
  damageSegment(part: PartName, amount: number): boolean {
    const cur = this.segHp.get(part);
    if (cur === undefined) return false;
    const next = Math.max(0, cur - amount);
    this.segHp.set(part, next);
    return next <= 0;
  }

  /** Whether a part is currently severed. */
  isSevered(part: PartName): boolean {
    return this.segmentSevered.get(part) === true;
  }

  /**
   * Sever a part: capture its world matrix and detach it from the body so
   * the caller can launch it as debris (see DestructibleBody.detach).
   * Detaching a COARSE limb also severs its fine sub-parts (they ride
   * with the limb). Returns the detached node (null if already severed).
   */
  sever(part: PartName): TransformNode | null {
    if (this.isSevered(part)) return null;
    this.segmentSevered.set(part, true);
    const node = this.partNode(part);
    if (!node) return null;
    if (SEGMENT_NAMES.includes(part as SegmentName)) {
      for (const sub of LIMBS_OF[part as SegmentName]) this.segmentSevered.set(sub, true);
    }
    // detach: reparent to scene root, reproducing the world transform
    const world = node.getWorldMatrix().clone();
    node.parent = null;
    world.decomposeToTransformNode(node);
    return node;
  }

  /**
   * Reattach a previously severed part (for reset/respawn). Restores the
   * node under its proper parent and clears the sever flag.
   */
  reattach(part: PartName): void {
    const node = this.partNode(part);
    if (!node) return;
    this.segmentSevered.set(part, false);
    if (SEGMENT_NAMES.includes(part as SegmentName)) {
      for (const sub of LIMBS_OF[part as SegmentName]) this.segmentSevered.set(sub, false);
    }
    const parent = this.root ?? node.parent;
    if (part in LIMB_PARENT) {
      node.parent = this.segments.get(LIMB_PARENT[part as LimbPart]) ?? parent;
    } else {
      node.parent = parent;
    }
    node.position.set(0, 0, 0);
    node.rotation.set(0, 0, 0);
    node.scaling.set(1, 1, 1);
  }

  /** Reattach every part + clear all sever flags. */
  resetSegments(): void {
    for (const part of PART_NAMES) {
      this.segmentSevered.set(part, false);
    }
    if (!this.root) return;
    for (const name of SEGMENT_NAMES) {
      const node = this.segments.get(name);
      if (node) {
        node.parent = this.nodeParent.get(node) ?? this.root;
        node.position.set(0, 0, 0);
        node.rotation.set(0, 0, 0);
        node.scaling.set(1, 1, 1);
      }
    }
    for (const limb of LIMB_PARTS) {
      const node = this.subSegments.get(limb);
      if (node) {
        node.parent = this.nodeParent.get(node) ?? this.segments.get(LIMB_PARENT[limb])!;
        node.position.set(0, 0, 0);
        node.rotation.set(0, 0, 0);
        node.scaling.set(1, 1, 1);
      }
    }
  }

  /** Dispose all part nodes (meshes are owned by the entity). */
  dispose(): void {
    this.segsToDispose().forEach((n) => n.dispose(false));
    this.nodeParent.clear();
    this.segments.clear();
    this.subSegments.clear();
    this.segHp.clear();
    this.segmentSevered.clear();
    this.root = null;
  }
}

/**
 * Determine the side (L/R/C) from a part name.
 * The last alphabetic character is the side marker for CatAvatar parts
 * ('shoulderL', 'earInnerR', 'foreSensorC'). Finger parts carry the side
 * before the digit ('fingerL2'). Center parts end in a non-side letter.
 */
function sideOf(name: string): 'L' | 'R' | 'C' {
  const n = name.toLowerCase();
  const m = n.match(/(l|r)(?:\d+)?$/);
  if (!m) return 'C';
  return m[1] === 'l' ? 'L' : 'R';
}

/** Helper: world-space position of a part node (for gore emission). */
export function partWorldPosition(node: TransformNode | null): Vector3 {
  if (!node) return new Vector3(0, 0, 0);
  return node.getAbsolutePosition();
}
