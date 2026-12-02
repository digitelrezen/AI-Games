import { Color3, Quaternion, Scene, TransformNode } from '@babylonjs/core';

/**
 * Segmented body (task 4 — groundwork for task 7 gore).
 *
 * Every actor body is grouped into named segments under the avatar root:
 * head / torso / four legs / tail. Each segment is a TransformNode at the
 * root's origin, so reparented meshes keep their world position. Task 7
 * "blows" a segment off by calling detach() (it lands where it was) and
 * giving it an impulse — the group structure is what makes that trivial.
 *
 * (Decision 6: all bodies — player, bots, enemies, bosses — are segmented
 * from day one, so no entity ever needs a gore retrofit.)
 */
export type SegmentName = 'head' | 'torso' | 'legFL' | 'legFR' | 'legBL' | 'legBR' | 'tail';

export const SEGMENT_NAMES: SegmentName[] = ['head', 'torso', 'legFL', 'legFR', 'legBL', 'legBR', 'tail'];

export class SegmentedBody {
  readonly segments = new Map<SegmentName, TransformNode>();
  private scene: Scene;

  constructor(scene: Scene) {
    this.scene = scene;
  }

  /**
   * Group the avatar's meshes into segment nodes.
   * Must run while the avatar root is the meshes' parent; safe to call once
   * per body (re-calls are no-ops for already-grouped children).
   */
  attachTo(avatarRoot: TransformNode): void {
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

  /**
   * Detach a segment from its actor: it is reparented to the scene at its
   * current world position/orientation. Task 7 adds the impulse/trajectory.
   */
  detach(name: SegmentName): TransformNode | null {
    const s = this.segments.get(name);
    if (!s) return null;
    // v8: parent is Node|null (not Scene) — null = "stays in its scene";
    // v8 renames ReadFromMatrix → FromRotationMatrix
    s.position = s.getAbsolutePosition();
    s.rotationQuaternion = Quaternion.FromRotationMatrix(s.getWorldMatrix());
    s.parent = null;
    return s;
  }

  /** Detach every segment (head explosion). */
  detachAll(): TransformNode[] {
    const out: TransformNode[] = [];
    for (const name of [...this.segments.keys()]) {
      const s = this.detach(name);
      if (s) out.push(s);
    }
    return out;
  }

  dispose(): void {
    for (const s of this.segments.values()) s.dispose();
    this.segments.clear();
  }
}
