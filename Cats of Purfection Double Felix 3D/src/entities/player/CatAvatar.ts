import { Color3, Mesh, MeshBuilder, Scene, StandardMaterial, TransformNode, Vector3 } from '@babylonjs/core';
import type { SegmentName } from '../../effects/gore/SegmentedBody';
import { freshWorldMatrix } from '../../math/MatrixUtil';

/**
 * Procedural GM super-cat avatar — the visible test player model.
 * Built from primitives (no external assets): body, head, ears, eyes,
 * muzzle, legs, stripes and a wagging tail. Idle animation: tail wag + breathing.
 *
 * Task 6 (skins): every part is tracked by name in `partMeshes`, grouped
 * into SLOTS that mirror the body SEGMENTS (SegmentedBody) — a skin pack
 * hides a slot's originals and parents its replacement under that segment,
 * so task 7's detach() keeps working on a skinned body.
 */
export class CatAvatar {
  readonly root: TransformNode;
  private scene: Scene;
  private tailRoot: TransformNode;
  private body: Mesh;
  private time = 0;
  /** shared materials — exposed for re-tinting (class selection, task 3) */
  private furMat!: StandardMaterial;
  private darkMat!: StandardMaterial;
  private eyeMat!: StandardMaterial;
  /** every built part, by its UNPREFIXED name (task 6 slot mapping) */
  private partMeshes = new Map<string, Mesh>();

  constructor(scene: Scene, name: string, position: Vector3, scale = 1) {
    this.scene = scene;
    this.root = new TransformNode(name, scene);
    this.root.position = position;
    this.root.scaling.setAll(scale);
    this.tailRoot = new TransformNode(`${name}_tailRoot`, scene);
    this.body = MeshBuilder.CreateBox(`${name}_body`, { width: 0.5, height: 0.45, depth: 0.9 }, scene);
    this.build();
  }

  private mat(name: string, color: string, emissive?: string): StandardMaterial {
    const m = new StandardMaterial(name, this.scene);
    m.diffuseColor = Color3.FromHexString(color);
    if (emissive) m.emissiveColor = Color3.FromHexString(emissive);
    m.specularColor = new Color3(0.12, 0.12, 0.12);
    return m;
  }

  private build(): void {
    const fur = (this.furMat = this.mat(`${this.root.name}_fur`, '#e8842c'));
    const dark = (this.darkMat = this.mat(`${this.root.name}_dark`, '#b35a17'));
    const white = this.mat(`${this.root.name}_white`, '#f5f0e6');
    const eyeMat = (this.eyeMat = this.mat(`${this.root.name}_eyes`, '#101418', '#7cfc00'));
    const noseMat = this.mat(`${this.root.name}_nose`, '#ff6b9d');

    // body (created in ctor, parented here)
    this.body.position.y = 0.5;
    this.body.material = fur;
    this.body.parent = this.root;
    this.partMeshes.set('body', this.body);

    // head
    const head = MeshBuilder.CreateBox(`${this.root.name}_head`, { width: 0.42, height: 0.4, depth: 0.4 }, this.scene);
    head.position.set(0, 0.95, 0.55);
    head.material = fur;
    head.parent = this.root;
    this.partMeshes.set('head', head);

    // ears
    for (const side of [-1, 1]) {
      const ear = MeshBuilder.CreateCylinder(`${this.root.name}_ear${side > 0 ? 'R' : 'L'}`, {
        diameterBottom: 0.18,
        diameterTop: 0,
        height: 0.22,
        tessellation: 12
      }, this.scene);
      ear.position.set(0.12 * side, 1.24, 0.55);
      ear.material = dark;
      ear.parent = this.root;
      this.partMeshes.set(side > 0 ? 'earR' : 'earL', ear);
    }

    // eyes (glowing)
    for (const side of [-1, 1]) {
      const eye = MeshBuilder.CreateSphere(`${this.root.name}_eye${side > 0 ? 'R' : 'L'}`, { diameter: 0.08 }, this.scene);
      eye.position.set(0.1 * side, 1.0, 0.76);
      eye.material = eyeMat;
      eye.parent = this.root;
      this.partMeshes.set(side > 0 ? 'eyeR' : 'eyeL', eye);
    }

    // muzzle + nose
    const muzzle = MeshBuilder.CreateBox(`${this.root.name}_muzzle`, { width: 0.18, height: 0.12, depth: 0.1 }, this.scene);
    muzzle.position.set(0, 0.88, 0.78);
    muzzle.material = white;
    muzzle.parent = this.root;
    this.partMeshes.set('muzzle', muzzle);
    const nose = MeshBuilder.CreateSphere(`${this.root.name}_nose`, { diameter: 0.05 }, this.scene);
    nose.position.set(0, 0.9, 0.84);
    nose.material = noseMat;
    nose.parent = this.root;
    this.partMeshes.set('nose', nose);

    // legs
    const legSpots: [number, number][] = [
      [-0.15, 0.3],
      [0.15, 0.3],
      [-0.15, -0.3],
      [0.15, -0.3]
    ];
    legSpots.forEach(([x, z], i) => {
      const leg = MeshBuilder.CreateBox(`${this.root.name}_leg${i}`, { width: 0.12, height: 0.3, depth: 0.12 }, this.scene);
      leg.position.set(x, 0.15, z);
      leg.material = fur;
      leg.parent = this.root;
      this.partMeshes.set(`leg${i}`, leg);
    });

    // stripes
    for (let i = 0; i < 3; i++) {
      const stripe = MeshBuilder.CreateBox(`${this.root.name}_stripe${i}`, { width: 0.52, height: 0.08, depth: 0.1 }, this.scene);
      stripe.position.set(0, 0.5, -0.2 + i * 0.2);
      stripe.material = dark;
      stripe.parent = this.root;
      this.partMeshes.set(`stripe${i}`, stripe);
    }

    // tail (segmented, wagging)
    this.tailRoot.position.set(0, 0.6, -0.45);
    this.tailRoot.parent = this.root;
    for (let i = 0; i < 4; i++) {
      const seg = MeshBuilder.CreateSphere(`${this.root.name}_tail${i}`, { diameter: 0.15 - i * 0.02 }, this.scene);
      seg.position.set(0, i * 0.13, -i * 0.09);
      seg.material = dark;
      seg.parent = this.tailRoot;
      this.partMeshes.set(`tail${i}`, seg);
    }
  }

  // ------------------------------------------------------------------
  // Task 6 — skin slots (mirror the SegmentedBody segment names)
  // ------------------------------------------------------------------

  /** Part names (unprefixed) belonging to each skin slot. */
  private static SLOT_PARTS: Record<SegmentName, string[]> = {
    head: ['head', 'muzzle', 'nose', 'earL', 'earR', 'eyeL', 'eyeR'],
    torso: ['body', 'stripe0', 'stripe1', 'stripe2'],
    legFL: ['leg0'],
    legFR: ['leg1'],
    legBL: ['leg2'],
    legBR: ['leg3'],
    tail: ['tail0', 'tail1', 'tail2', 'tail3']
  };

  /** Hide a slot's original parts (a skin replacement takes their place). */
  hideSlotParts(slot: SegmentName): void {
    for (const n of CatAvatar.SLOT_PARTS[slot]) {
      this.partMeshes.get(n)?.setEnabled(false);
    }
  }

  /** Restore a slot's original parts (skin removed or its load failed). */
  showSlotParts(slot: SegmentName): void {
    for (const n of CatAvatar.SLOT_PARTS[slot]) {
      this.partMeshes.get(n)?.setEnabled(true);
    }
  }

  /** Restore every slot (clearSkinPack). */
  showAllParts(): void {
    for (const m of this.partMeshes.values()) m.setEnabled(true);
  }

  /**
   * The slot's target box — the union of the ORIGINAL parts' bounding
   * boxes, expressed in the SLOT SEGMENT's local space (segment node at
   * the avatar-root origin for all slots but the tail; the tail's
   * tailRoot carries its own offset + wag, so its target is local to it).
   * Skin replacements fit into this box, so they occupy the same space
   * as the procedural part and follow the segment when it detaches.
   */
  computeSlotTarget(slot: SegmentName, segment: TransformNode): { center: Vector3; size: Vector3 } {
    // FRESH matrices (parent-chain walk) — the cached getWorldMatrix()
    // held a stale ancestor translation and produced a slot center 24m
    // off, which sent the first glTF head 12m behind the player.
    const inv = freshWorldMatrix(segment).invert();
    const min = new Vector3(Infinity, Infinity, Infinity);
    const max = new Vector3(-Infinity, -Infinity, -Infinity);
    const corner = new Vector3();
    for (const n of CatAvatar.SLOT_PARTS[slot]) {
      const m = this.partMeshes.get(n);
      if (!m) continue;
      const bb = m.getBoundingInfo().boundingBox;
      const mm = freshWorldMatrix(m).multiply(inv);
      for (const sx of [0, 1])
        for (const sy of [0, 1])
          for (const sz of [0, 1]) {
            corner.set(
              sx ? bb.maximum.x : bb.minimum.x,
              sy ? bb.maximum.y : bb.minimum.y,
              sz ? bb.maximum.z : bb.minimum.z
            );
            Vector3.TransformCoordinatesToRef(corner, mm, corner);
            min.minimizeInPlace(corner);
            max.maximizeInPlace(corner);
          }
    }
    if (min.x >= max.x) return { center: new Vector3(0, 0, 0), size: new Vector3(0.4, 0.4, 0.4) };
    return {
      center: min.add(max).scale(0.5),
      size: max.subtract(min)
    };
  }

  update(dt: number): void {
    this.time += dt;
    // tail wag
    this.tailRoot.rotation.y = Math.sin(this.time * 3) * 0.45;
    // breathing
    const s = 1 + Math.sin(this.time * 2) * 0.012;
    this.body.scaling.set(s, 1, s);
  }

  /** Re-tint the avatar (class selection on the creation screen, task 3). */
  setTint(fur: string, dark: string, emissive: string): void {
    this.furMat.diffuseColor = Color3.FromHexString(fur);
    this.darkMat.diffuseColor = Color3.FromHexString(dark);
    this.eyeMat.emissiveColor = Color3.FromHexString(emissive);
  }

  dispose(): void {
    this.root.dispose();
  }
}
