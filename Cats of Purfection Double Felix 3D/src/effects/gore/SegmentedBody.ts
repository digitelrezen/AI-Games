import { Quaternion, Scene, TransformNode } from '@babylonjs/core';
import type { Node } from '@babylonjs/core';
import { freshWorldMatrix } from '../../math/MatrixUtil';

/**
 * Segmented body (task 4 groundwork, task 7 live).
 *
 * Every actor body is grouped into named segments under the avatar root:
 * head / torso / four legs / tail. Each segment is a TransformNode at the
 * root's origin, so reparented meshes keep their world position.
 *
 * Task 7 (user: "blowing arms legs and heads off"): each segment carries
 * its own HP. When a segment's HP breaks it is SEVERED — reparented to
 * the scene at its exact world position/orientation and given a ballistic
 * impulse by the GoreSystem (DestructibleBody orchestrates it). Respawn
 * re-attaches the severed segments (reattachAll/resetSegments).
 *
 * (Decision 6: all bodies — player, bots, enemies, bosses — are segmented
 * from day one, so no entity ever needs a gore retrofit.)
 */
export type SegmentName = 'head' | 'torso' | 'legFL' | 'legFR' | 'legBL' | 'legBR' | 'tail';

export const SEGMENT_NAMES: SegmentName[] = ['head', 'torso', 'legFL', 'legFR', 'legBL', 'legBR', 'tail'];

/** Matches a segment TransformNode name (`<prefix>_seg_<name>`). */
const SEG_SUFFIX = /_seg_(head|torso|legFL|legFR|legBL|legBR|tail)$/;

export class SegmentedBody {
  readonly segments = new Map<SegmentName, TransformNode>();
  /** Stable key for gore bookkeeping (debris ownership, purge on dispose). */
  readonly key: string;
  private scene: Scene;
  private avatarRoot: TransformNode | null = null;
  private segHp = new Map<SegmentName, number>();
  private segmentSevered = new Map<SegmentName, boolean>();

  constructor(scene: Scene, key: string) {
    this.scene = scene;
    this.key = key;
  }

  /**
   * Group the avatar's meshes into segment nodes.
   * Must run while the avatar root is the meshes' parent; safe to call once
   * per body (re-calls are no-ops for already-grouped children).
   */
  attachTo(avatarRoot: TransformNode): void {
    this.avatarRoot = avatarRoot;
    const prefix = avatarRoot.name;
    const seg = (n: SegmentName): TransformNode => {
      let t = this.segments.get(n);
      if (!t) {
        t = new TransformNode(`${prefix}_seg_${n}`, this.scene);
        t.position.setAll(0);
        t.parent = avatarRoot;
        this.segments.set(n, t);
      }
      return t;
    };

    // iterate a copy: reparenting mutates the child list
    for (const child of [...avatarRoot.getChildren()] as TransformNode[]) {
      const n = child.name;
      // the tail root node already exists and wags — use it as the segment
      if (n === `${prefix}_tailRoot`) {
        this.segments.set('tail', child);
        continue;
      }
      if (n === `${prefix}_head` || n === `${prefix}_muzzle` || n === `${prefix}_nose`
        || n.includes(`${prefix}_ear`) || n.includes(`${prefix}_eye`)) {
        child.parent = seg('head');
      } else if (n === `${prefix}_body` || n.includes(`${prefix}_stripe`)) {
        child.parent = seg('torso');
      } else if (n === `${prefix}_leg0`) {
        child.parent = seg('legFL');
      } else if (n === `${prefix}_leg1`) {
        child.parent = seg('legFR');
      } else if (n === `${prefix}_leg2`) {
        child.parent = seg('legBL');
      } else if (n === `${prefix}_leg3`) {
        child.parent = seg('legBR');
      }
    }
  }

  // ------------------------------------------------------------------
  // Task 7 — per-segment health
  // ------------------------------------------------------------------

  setSegmentHp(name: SegmentName, hp: number): void {
    this.segHp.set(name, Math.max(1, Math.round(hp)));
  }

  segmentHp(name: SegmentName): number {
    return this.segHp.get(name) ?? 0;
  }

  isSevered(name: SegmentName): boolean {
    return this.segmentSevered.get(name) === true;
  }

  /** Damage a segment. Returns remaining HP + whether it just severed. */
  damageSegment(name: SegmentName, amount: number): { hp: number; severed: boolean } {
    if (this.isSevered(name)) return { hp: 0, severed: true };
    const hp = Math.max(0, (this.segHp.get(name) ?? 0) - amount);
    this.segHp.set(name, hp);
    const severed = hp <= 0;
    if (severed) this.segmentSevered.set(name, true);
    return { hp, severed };
  }

  /**
   * Detach a segment from its actor: reparented to the scene at its
   * current world position/orientation, ready for an impulse.
   * Reads the FRESH world matrix BEFORE any mutation — the cached
   * getWorldMatrix() goes stale (§14.13) and setting position first would
   * corrupt a matrix read after it.
   */
  detach(name: SegmentName): TransformNode | null {
    const s = this.segments.get(name);
    if (!s || s.parent === null) return null;
    const wm = freshWorldMatrix(s);
    s.position.set(wm.m[12], wm.m[13], wm.m[14]);
    s.rotationQuaternion = Quaternion.FromRotationMatrix(wm);
    s.parent = null;
    return s;
  }

  /** Sever a segment (force): detach + mark so it stays gone until
   *  resetSegments() (respawn). Returns the freed node. */
  sever(name: SegmentName): TransformNode | null {
    if (this.isSevered(name)) return null;
    this.segHp.set(name, 0);
    this.segmentSevered.set(name, true);
    return this.detach(name);
  }

  /**
   * Put every severed segment back at its local rest position (respawn /
   * revive). Geometry only — the DestructibleBody re-initializes the HP.
   */
  resetSegments(): void {
    if (!this.avatarRoot) return;
    for (const [name, s] of this.segments) {
      if (s.parent !== this.avatarRoot) {
        s.position.setAll(0);
        s.rotationQuaternion = null;
        s.rotation.setAll(0);
        s.scaling.setAll(1);
        s.parent = this.avatarRoot;
      }
      this.segmentSevered.set(name, false);
    }
  }

  /**
   * Resolve which segment a hit mesh belongs to. Walks the parent chain
   * looking for a `_seg_<name>` node, then falls back to part-name
   * keywords (skin-pack parts carry the same naming convention).
   */
  segmentOfNode(start: Node | null): SegmentName | null {
    let n: Node | null = start;
    for (let i = 0; n && i < 8; i++) {
      const m = SEG_SUFFIX.exec(n.name);
      if (m) return m[1] as SegmentName;
      if (n === this.avatarRoot) break;
      n = n.parent;
    }
    const nm = start?.name ?? '';
    if (nm.includes('_head') || nm.includes('_muzzle') || nm.includes('_nose')
      || nm.includes('_ear') || nm.includes('_eye')) return 'head';
    if (nm.includes('_body') || nm.includes('_stripe')) return 'torso';
    if (nm.includes('_leg0')) return 'legFL';
    if (nm.includes('_leg1')) return 'legFR';
    if (nm.includes('_leg2')) return 'legBL';
    if (nm.includes('_leg3')) return 'legBR';
    if (nm.includes('_tail')) return 'tail';
    return null;
  }

  dispose(): void {
    for (const s of this.segments.values()) s.dispose();
    this.segments.clear();
    this.segHp.clear();
    this.segmentSevered.clear();
    this.avatarRoot = null;
  }
}
