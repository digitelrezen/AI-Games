import { Color3, Mesh, MeshBuilder, Scene, StandardMaterial, TransformNode, Vector3 } from '@babylonjs/core';
import type { SegmentName } from '../../effects/gore/SegmentedBody';
import { freshWorldMatrix } from '../../math/MatrixUtil';

/**
 * Procedural cyborg super-cat avatar — the visible test player model.
 *
 * 2026-12-03 (user: "on two legs upright humanoids... not walking around on
 * all 4's like a cat... Cyborg Humanoid Cat with human like arm and hands
 * legs feet, so the weapons obviously match and line up"): rebuilt from the
 * low quad cat into an UPRIGHT BIPEDAL humanoid — organic white cat head
 * (ears, mask markings, whiskers, glowing eyes, forehead sensor, earpieces)
 * on a humanoid mecha body (broad shoulders, plated chest with core glow,
 * two articulated arms with hands, two legs with boots, segmented tail).
 * Built from primitives (no external assets).
 *
 * Proportions: root origin at the FLOOR (Actor anchors it at spawn -
 * eyeHeight), the eyes sit at y=1.7 exactly on the FPS eye height, ear tips
 * top out at ~2.0. All part names carry their side as the last character
 * (…L / …R) — SegmentedBody.attachTo() groups them into the bipedal segment
 * set (head/torso/armL/armR/legL/legR/tail), so gore severs an arm or a leg
 * as a unit and the weapons' hand attachment matches human-like hands.
 *
 * Task 6 (skins): every part is tracked by name in `partMeshes`, grouped
 * into SLOTS that mirror the body SEGMENTS (SegmentedBody) — a skin pack
 * hides a slot's originals and parents its replacement under that segment,
 * so task 7's detach() keeps working on a skinned body.
 */
/** Hip pivot height (root-local; root origin sits on the floor). The
 *  spine rotates about this point for the crouch/slide bend. */
export const HIP_Y = 1.05;

/** Lower-body part names that stay ROOT-anchored (never bend): the
 *  pelvis + the leg chains. Everything else in `partMeshes` (and the
 *  tail) is moved under the spine by rig() so the midsection bends. */
export const LOWER_PARTS: ReadonlySet<string> = new Set([
  'hip', 'hipJointL', 'hipJointR',
  'thighL', 'kneeL', 'shinL', 'footL',
  'thighR', 'kneeR', 'shinR', 'footR'
]);

export class CatAvatar {
  readonly root: TransformNode;
  /** Midsection pivot: the hip. The upper body (everything rig() moves
   *  here) rotates about this node's origin for the crouch/slide bend
   *  (2026-12-03, user: "make our mid section flexible so we can bend"). */
  readonly spine: TransformNode;
  private scene: Scene;
  private tailRoot: TransformNode;
  private body: Mesh;
  private time = 0;
  /** Bend target (radians about the hip) — the Actor feeds crouch/slide. */
  private bendTarget = 0;
  /** Smoothed bend actually applied to the spine this frame. */
  private bendNow = 0;
  /** shared materials — the first three are re-tintable (class selection) */
  private armorMat!: StandardMaterial;
  private darkMat!: StandardMaterial;
  private glowMat!: StandardMaterial;
  private organicMat!: StandardMaterial;
  private noseMat!: StandardMaterial;
  /** every built part, by its UNPREFIXED name (task 6 slot mapping) */
  private partMeshes = new Map<string, Mesh>();

  constructor(scene: Scene, name: string, position: Vector3, scale = 1) {
    this.scene = scene;
    this.root = new TransformNode(name, scene);
    this.root.position = position;
    this.root.scaling.setAll(scale);
    // spine BEFORE build(): rig() moves the upper body under it (build
    // leaves every part parented to the root; rig() is the reparent pass)
    this.spine = new TransformNode(`${name}_spine`, scene);
    this.spine.position.set(0, HIP_Y, 0);
    this.spine.parent = this.root;
    this.tailRoot = new TransformNode(`${name}_tailRoot`, scene);
    this.body = MeshBuilder.CreateBox(`${name}_body`, { width: 0.48, height: 0.4, depth: 0.28 }, scene);
    this.build();
    this.rig();
  }

  /**
   * Move the upper body under the spine so the midsection bends.
   * Pure translation: the spine has no rotation/scale yet, so
   * `y -= HIP_Y` keeps every mesh's world position identical at bend 0
   * (standing poses, dummies and the preview are byte-identical to the
   * old hierarchy). The leg chains + pelvis (LOWER_PARTS) stay at the
   * root, and the tail segments follow tailRoot (moved as a whole).
   */
  private rig(): void {
    for (const [name, m] of this.partMeshes) {
      if (LOWER_PARTS.has(name)) continue;
      if (name.startsWith('tail')) continue; // follows tailRoot
      m.parent = this.spine;
      m.position.y -= HIP_Y;
    }
    this.tailRoot.parent = this.spine;
    this.tailRoot.position.y -= HIP_Y;
  }

  /** Bend target for the midsection (radians about the hip pivot).
   *  0 = upright; the Actor feeds crouch/slide states. */
  setBendTarget(rad: number): void {
    this.bendTarget = rad;
  }

  private mat(name: string, color: string, emissive?: string, specular = 0.12): StandardMaterial {
    const m = new StandardMaterial(name, this.scene);
    m.diffuseColor = Color3.FromHexString(color);
    if (emissive) m.emissiveColor = Color3.FromHexString(emissive);
    m.specularColor = new Color3(specular, specular, specular);
    return m;
  }

  private part(
    name: string,
    make: (parent: TransformNode) => Mesh
  ): Mesh {
    const m = make(this.root);
    m.parent = this.root;
    this.partMeshes.set(name, m);
    return m;
  }

  private build(): void {
    const p = this.root.name;
    // silver-white armor plate (tintable "fur" slot), charcoal internals,
    // cyan energy glow (tintable emissive), organic cat fur, pink nose.
    const armor = (this.armorMat = this.mat(`${p}_armor`, '#dde2e8', undefined, 0.22));
    const dark = (this.darkMat = this.mat(`${p}_dark`, '#23262c'));
    const glow = (this.glowMat = this.mat(`${p}_glow`, '#0a0e12', '#35d5ff'));
    const organic = (this.organicMat = this.mat(`${p}_organic`, '#f0ebe2'));
    const nose = (this.noseMat = this.mat(`${p}_nose`, '#ff6b9d'));

    // ------------------------------------------------------------------ torso
    // chest (created in ctor): shoulder line 1.53, waist 1.13
    this.body.position.y = 1.33;
    this.body.material = armor;
    this.body.parent = this.root;
    this.partMeshes.set('body', this.body);

    this.part('chestCore', () =>
      MeshBuilder.CreateCylinder(`${p}_chestCore`, { diameter: 0.08, height: 0.03 }, this.scene)
    ).rotation.x = Math.PI / 2;
    (this.partMeshes.get('chestCore') as Mesh).position.set(0, 1.38, 0.145);
    this.partMeshes.get('chestCore')!.material = glow;

    for (const side of [-1, 1]) {
      const s = side > 0 ? 'R' : 'L';
      this.part(`ab${s}`, () =>
        MeshBuilder.CreateBox(`${p}_ab${s}`, { width: 0.05, height: 0.18, depth: 0.06 }, this.scene)
      ).position.set(0.075 * side, 1.14, 0.1);
      this.partMeshes.get(`ab${s}`)!.material = dark;

      this.part(`hipJoint${s}`, () =>
        MeshBuilder.CreateSphere(`${p}_hipJoint${s}`, { diameter: 0.09, segments: 10 }, this.scene)
      ).position.set(0.17 * side, 1.03, 0.02);
      this.partMeshes.get(`hipJoint${s}`)!.material = dark;
    }

    this.part('hip', () =>
      MeshBuilder.CreateBox(`${p}_hip`, { width: 0.36, height: 0.14, depth: 0.24 }, this.scene)
    ).position.set(0, 1.05, 0);
    this.partMeshes.get('hip')!.material = armor;

    // ------------------------------------------------------------------ arms
    for (const side of [-1, 1]) {
      const s = side > 0 ? 'R' : 'L';
      this.part(`shoulder${s}`, () =>
        MeshBuilder.CreateSphere(`${p}_shoulder${s}`, { diameter: 0.15, segments: 12 }, this.scene)
      ).position.set(0.31 * side, 1.47, 0);
      this.partMeshes.get(`shoulder${s}`)!.material = armor;

      this.part(`upperArm${s}`, () =>
        MeshBuilder.CreateBox(`${p}_upperArm${s}`, { width: 0.085, height: 0.25, depth: 0.085 }, this.scene)
      ).position.set(0.345 * side, 1.315, 0);
      this.partMeshes.get(`upperArm${s}`)!.material = armor;

      this.part(`foreArm${s}`, () =>
        MeshBuilder.CreateBox(`${p}_foreArm${s}`, { width: 0.075, height: 0.23, depth: 0.075 }, this.scene)
      ).position.set(0.375 * side, 1.075, 0.01);
      this.partMeshes.get(`foreArm${s}`)!.material = armor;

      this.part(`hand${s}`, () =>
        MeshBuilder.CreateBox(`${p}_hand${s}`, { width: 0.07, height: 0.095, depth: 0.045 }, this.scene)
      ).position.set(0.39 * side, 0.905, 0.015);
      this.partMeshes.get(`hand${s}`)!.material = armor;

      for (let i = 0; i < 4; i++) {
        this.part(`finger${s}${i}`, () =>
          MeshBuilder.CreateBox(`${p}_finger${s}${i}`, { width: 0.015, height: 0.055, depth: 0.03 }, this.scene)
        ).position.set(0.39 * side + (i - 1.5) * 0.014 * side, 0.835, 0.02);
        this.partMeshes.get(`finger${s}${i}`)!.material = dark;
      }

      const thumb = this.part(`thumb${s}`, () =>
        MeshBuilder.CreateBox(`${p}_thumb${s}`, { width: 0.016, height: 0.05, depth: 0.03 }, this.scene)
      );
      thumb.position.set(0.352 * side, 0.875, 0.035);
      thumb.rotation.z = -0.55 * side; // angled toward the body
      thumb.material = dark;
    }

    // ------------------------------------------------------------------ legs
    for (const side of [-1, 1]) {
      const s = side > 0 ? 'R' : 'L';
      this.part(`thigh${s}`, () =>
        MeshBuilder.CreateBox(`${p}_thigh${s}`, { width: 0.13, height: 0.34, depth: 0.14 }, this.scene)
      ).position.set(0.11 * side, 0.85, 0);
      this.partMeshes.get(`thigh${s}`)!.material = armor;

      this.part(`knee${s}`, () =>
        MeshBuilder.CreateBox(`${p}_knee${s}`, { width: 0.115, height: 0.08, depth: 0.125 }, this.scene)
      ).position.set(0.11 * side, 0.62, 0.005);
      this.partMeshes.get(`knee${s}`)!.material = dark;

      this.part(`shin${s}`, () =>
        MeshBuilder.CreateBox(`${p}_shin${s}`, { width: 0.1, height: 0.32, depth: 0.11 }, this.scene)
      ).position.set(0.11 * side, 0.42, 0);
      this.partMeshes.get(`shin${s}`)!.material = armor;

      this.part(`foot${s}`, () =>
        MeshBuilder.CreateBox(`${p}_foot${s}`, { width: 0.13, height: 0.08, depth: 0.24 }, this.scene)
      ).position.set(0.11 * side, 0.04, 0.05);
      this.partMeshes.get(`foot${s}`)!.material = armor;
    }

    // ------------------------------------------------------------------ head
    this.part('head', () =>
      MeshBuilder.CreateBox(`${p}_head`, { width: 0.34, height: 0.34, depth: 0.32 }, this.scene)
    ).position.set(0, 1.66, 0);
    this.partMeshes.get('head')!.material = organic;

    this.part('muzzle', () =>
      MeshBuilder.CreateBox(`${p}_muzzle`, { width: 0.16, height: 0.11, depth: 0.1 }, this.scene)
    ).position.set(0, 1.615, 0.205);
    this.partMeshes.get('muzzle')!.material = organic;

    this.part('nose', () =>
      MeshBuilder.CreateSphere(`${p}_nose`, { diameter: 0.05, segments: 10 }, this.scene)
    ).position.set(0, 1.65, 0.26);
    this.partMeshes.get('nose')!.material = nose;

    for (const side of [-1, 1]) {
      const s = side > 0 ? 'R' : 'L';

      // almond glowing eyes
      const eye = this.part(`eye${s}`, () =>
        MeshBuilder.CreateSphere(`${p}_eye${s}`, { diameter: 0.07, segments: 10 }, this.scene)
      );
      eye.scaling.set(1.15, 0.6, 0.4);
      eye.position.set(0.1 * side, 1.685, 0.165);
      eye.material = glow;

      // black mask marking under each eye
      const mask = this.part(`mask${s}`, () =>
        MeshBuilder.CreateBox(`${p}_mask${s}`, { width: 0.11, height: 0.05, depth: 0.02 }, this.scene)
      );
      mask.position.set(0.1 * side, 1.625, 0.175);
      mask.rotation.z = 0.15 * side;
      mask.material = dark;

      // whiskers (two per side, fanned)
      for (let i = 0; i < 2; i++) {
        const w = this.part(`whisker${s}${i}`, () =>
          MeshBuilder.CreateBox(`${p}_whisker${s}${i}`, { width: 0.14, height: 0.008, depth: 0.008 }, this.scene)
        );
        w.position.set(0.085 * side, 1.63 - i * 0.015, 0.245);
        w.rotation.z = -side * (0.1 + i * 0.25);
        w.material = organic;
      }

      // ears — outer plate + inner-ear fur cone (tips ~y 2.0)
      const ear = this.part(`ear${s}`, () =>
        MeshBuilder.CreateCylinder(`${p}_ear${s}`, {
          diameterBottom: 0.15,
          diameterTop: 0,
          height: 0.3,
          tessellation: 12
        }, this.scene)
      );
      ear.position.set(0.135 * side, 1.9, -0.02);
      ear.rotation.z = -0.16 * side; // tips flare outward
      ear.material = armor;

      const inner = this.part(`earInner${s}`, () =>
        MeshBuilder.CreateCylinder(`${p}_earInner${s}`, {
          diameterBottom: 0.085,
          diameterTop: 0,
          height: 0.19,
          tessellation: 10
        }, this.scene)
      );
      inner.position.set(0.127 * side, 1.878, -0.02);
      inner.rotation.z = -0.16 * side;
      inner.material = dark;

      // V-shaped forehead sensor strip
      const vl = this.part(`foreSensor${s === 'L' ? 'L' : 'R'}`, () =>
        MeshBuilder.CreateBox(`${p}_foreSensor${s}`, { width: 0.03, height: 0.03, depth: 0.02 }, this.scene)
      );
      vl.position.set(0.035 * side, 1.8, 0.155);
      vl.rotation.z = -0.7 * side;
      vl.material = glow;

      // mechanical earpiece + glow ring on the skull side
      const ep = this.part(`earpiece${s}`, () =>
        MeshBuilder.CreateCylinder(`${p}_earpiece${s}`, { diameter: 0.07, height: 0.02, tessellation: 16 }, this.scene)
      );
      ep.position.set(0.185 * side, 1.64, 0.02);
      ep.rotation.z = Math.PI / 2;
      ep.material = dark;

      const epg = this.part(`earpieceGlow${s}`, () =>
        MeshBuilder.CreateCylinder(`${p}_earpieceGlow${s}`, { diameter: 0.035, height: 0.024, tessellation: 16 }, this.scene)
      );
      epg.position.set(0.187 * side, 1.64, 0.02);
      epg.rotation.z = Math.PI / 2;
      epg.material = glow;
    }

    // centre of the forehead V (sits between the two slanted strips)
    this.part('foreSensorC', () =>
      MeshBuilder.CreateBox(`${p}_foreSensorC`, { width: 0.024, height: 0.05, depth: 0.02 }, this.scene)
    ).position.set(0, 1.775, 0.16);
    this.partMeshes.get('foreSensorC')!.material = glow;

    // ------------------------------------------------------------------ tail
    this.tailRoot.position.set(0, 1.0, -0.13);
    this.tailRoot.parent = this.root;
    for (let i = 0; i < 4; i++) {
      const seg = this.part(`tail${i}`, () =>
        MeshBuilder.CreateSphere(`${p}_tail${i}`, { diameter: 0.14 - i * 0.02, segments: 10 }, this.scene)
      );
      seg.position.set(0, 0.02 + i * 0.11, -0.05 - i * 0.06);
      seg.material = i === 3 ? glow : dark; // the tip glows
      seg.parent = this.tailRoot;
    }
  }

  // ------------------------------------------------------------------
  // Task 6 — skin slots (mirror the SegmentedBody segment names)
  // ------------------------------------------------------------------

  /** Part names (unprefixed) belonging to each skin slot. */
  private static SLOT_PARTS: Record<SegmentName, string[]> = {
    head: [
      'head', 'muzzle', 'nose', 'eyeL', 'eyeR', 'maskL', 'maskR',
      'whiskerL0', 'whiskerL1', 'whiskerR0', 'whiskerR1',
      'earL', 'earR', 'earInnerL', 'earInnerR',
      'foreSensorL', 'foreSensorC', 'foreSensorR',
      'earpieceL', 'earpieceGlowL', 'earpieceR', 'earpieceGlowR'
    ],
    torso: ['body', 'chestCore', 'abL', 'abR', 'hip', 'hipJointL', 'hipJointR'],
    armL: ['shoulderL', 'upperArmL', 'foreArmL', 'handL', 'fingerL0', 'fingerL1', 'fingerL2', 'fingerL3', 'thumbL'],
    armR: ['shoulderR', 'upperArmR', 'foreArmR', 'handR', 'fingerR0', 'fingerR1', 'fingerR2', 'fingerR3', 'thumbR'],
    legL: ['thighL', 'kneeL', 'shinL', 'footL'],
    legR: ['thighR', 'kneeR', 'shinR', 'footR'],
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

  /** All part meshes (hit-surface registration for non-Actor owners like
   *  the target dummies). */
  partMeshList(): Mesh[] {
    const out: Mesh[] = [];
    this.partMeshes.forEach((m) => out.push(m));
    return out;
  }

  update(dt: number): void {
    this.time += dt;
    // tail wag
    this.tailRoot.rotation.y = Math.sin(this.time * 3) * 0.45;
    // breathing
    const s = 1 + Math.sin(this.time * 2) * 0.012;
    this.body.scaling.set(s, 1, s);
    // midsection bend (crouch/slide): Babylon is left-handed — a POSITIVE
    // X rotation tips +Y toward +Z (verified 2026-12-03 with the project's
    // own Matrix.RotationX: +0.9 rad sends (0,1,0) to z +0.78). The face
    // points +Z, so positive bend = lean forward over the feet.
    const k = Math.min(1, dt * 9);
    this.bendNow += (this.bendTarget - this.bendNow) * k;
    if (Math.abs(this.bendNow) < 1e-4) this.bendNow = 0;
    this.spine.rotation.x = this.bendNow;
  }

  /** Re-tint the avatar (class selection on the creation screen). */
  setTint(armor: string, dark: string, emissive: string): void {
    this.armorMat.diffuseColor = Color3.FromHexString(armor);
    this.darkMat.diffuseColor = Color3.FromHexString(dark);
    this.glowMat.emissiveColor = Color3.FromHexString(emissive);
  }

  dispose(): void {
    this.root.dispose();
    this.armorMat.dispose();
    this.darkMat.dispose();
    this.glowMat.dispose();
    this.organicMat.dispose();
    this.noseMat.dispose();
  }
}
