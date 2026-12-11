import {
  AssetContainer,
  Color3,
  Matrix,
  Mesh,
  MeshBuilder,
  Node,
  Quaternion,
  Ray,
  Scene,
  SceneLoader,
  StandardMaterial,
  TransformNode,
  Vector3
} from '@babylonjs/core';
import { GLTFFileLoader } from '@babylonjs/loaders';
new GLTFFileLoader(); // idempotent — guarantees .glb support for SceneLoader
import { EventBus, GameEvents } from '../events/EventBus';
import { WeaponBase } from './WeaponBase';
import type { WeaponDef } from './WeaponTypes';

interface Fx {
  mesh: Mesh;
  life: number;
  maxLife: number;
}

function hexColor(hex: string): Color3 {
  return Color3.FromHexString(hex);
}

/**
 * Data-driven hitscan weapon (task 5, decisions 12/16). All stats come from
 * the `WeaponDef` roster entry in GameConfig; the viewmodel is procedural
 * placeholder art per `def.model` until the asset pipeline (task 6) ships
 * real glTF guns. Replaces the old single TestPistol class.
 *
 * VIEWMODEL ORIENTATION (Babylon v8, verified 2026-12-02): the camera looks
 * down its LOCAL +Z axis (left-handed convention). "In front of the camera"
 * is therefore POSITIVE z — negative z puts the viewmodel behind the camera
 * and it never renders.
 */
export class HitscanWeapon extends WeaponBase {
  readonly def: WeaponDef;
  private muzzle: TransformNode;
  private flash: Mesh;
  private flashTimer = 0;
  private tracers: Fx[] = [];
  private impacts: Fx[] = [];
  private tracerMat: StandardMaterial;
  private impactMat: StandardMaterial;
  private flashMat: StandardMaterial;
  /** Hip-fire rest position (captured after the variant builds). */
  private hipPos = new Vector3(0.28, -0.24, 0.55);
  /** ADS rest position — the gun RAISES toward the crosshair (2026-12-04). */
  private adsPos = new Vector3();
  /** The GLB's fit-transform node (child of this.root) — for the
   *  post-load muzzle refit (2026-12-04). */
  private glbInner: TransformNode | null = null;
  /** One-shot: re-fit the muzzle on the first update() frame after the
   *  GLB loads — the load callback can fire mid-frame, where the parent
   *  chain's world matrices are not all consistent yet (user 2026-12-04:
   *  "the muzzle flash is way off on both hip and ads"). */
  private muzzleRefitPending = false;

  /** World-space muzzle point (fire origin — see WeaponBase). */
  override muzzlePosition(): Vector3 {
    // force the chain OUTER-IN first: the root may have moved THIS frame
    // (ADS lerp) — computing the muzzle before its parent re-composed
    // reads a stale parent matrix (v9 caching).
    this.root.computeWorldMatrix(true);
    this.muzzle.computeWorldMatrix(true);
    return this.muzzle.getAbsolutePosition();
  }

  constructor(scene: Scene, eventBus: EventBus, def: WeaponDef) {
    super(scene, eventBus, def.displayName, def.fireRate, def.damage);
    this.def = def;
    this.setAuto(def.auto === true);
    this.setAmmo(def.magSize, def.reloadTime);
    // Shotguns have interruptible reloads (stop mid-reload, shoot what's loaded)
    if (def.id === 'shotgun' || def.id === 'shotgun_short') this.interruptibleReload = true;

    const tracer = hexColor(def.tracer ?? '#fbbf24');

    this.flashMat = new StandardMaterial(`hm_flash_${def.id}`, scene);
    this.flashMat.emissiveColor = tracer;
    this.flashMat.disableLighting = true;

    this.tracerMat = new StandardMaterial(`hm_tracer_${def.id}`, scene);
    this.tracerMat.emissiveColor = tracer;
    this.tracerMat.disableLighting = true;
    this.tracerMat.alpha = 0.85;

    this.impactMat = new StandardMaterial(`hm_impact_${def.id}`, scene);
    this.impactMat.emissiveColor = tracer;
    this.impactMat.disableLighting = true;

    this.muzzle = new TransformNode(`hm_muzzle_${def.id}`, scene);
    this.flash = MeshBuilder.CreateSphere(`hm_flashmesh_${def.id}`, { diameter: 0.09 }, scene);
    this.flash.material = this.flashMat;
    this.flash.parent = this.muzzle;
    // NON-IDENTITY local transform on purpose (v9.38): a child whose local
    // matrix is the identity hits Matrix.multiplyToRef's identity fast
    // path, which can leave its WORLD matrix stale on the GPU while the
    // parent moves — the flash froze at the hip-fire spot while ADS
    // raised the gun (user 2026-12-04: "the muzzle flash is center bottom
    // of screen not the end of the barrel" while aiming). The muzzle node
    // carries no rotation, so its +Z is the barrel axis: the small forward
    // offset both defeats the fast path and reads as gas leaving the tip.
    this.flash.position = new Vector3(0, 0, 0.035);
    this.flash.setEnabled(false);
  }

  buildViewModel(): void {
    // bottom-right of the player's view (camera-local; +z = in front)
    this.root.position.set(0.28, -0.24, 0.55);
    this.buildVariant();
    // Capture the hip-fire rest (the GLB fit may have moved the root), then
    // the ADS rest the gun raises to (user 2026-12-04: ADS should "feel
    // like you raised the gun to look down sights"). Fallback when a def
    // has no explicit pos: pull toward centre and slightly closer.
    this.hipPos.copyFrom(this.root.position);
    this.restPos.copyFrom(this.hipPos);
    const adsPosCfg = this.def.ads?.pos;
    this.adsPos.set(
      adsPosCfg?.[0] ?? this.hipPos.x * 0.35,
      adsPosCfg?.[1] ?? this.hipPos.y * 0.45,
      adsPosCfg?.[2] ?? this.hipPos.z * 0.85
    );
  }

  private mat(hex: string): StandardMaterial {
    const m = new StandardMaterial(`hwm_${this.def.id}_${hex.slice(1)}`, this.scene);
    m.diffuseColor = hexColor(hex);
    m.specularColor = new Color3(0.25, 0.25, 0.28);
    return m;
  }

  /** Viewmodel builder: real GLB model when the def has one (Shooter
   * Asset Library, see ASSETS.md), procedural placeholder art as fallback. */
  private buildVariant(): void {
    if (this.def.modelGlb) {
      this.buildGlbVariant();
      return;
    }
    this.buildProceduralVariant();
  }

  /**
   * Real glTF viewmodel (2026-12-03, asset stack ASSETS.md): the def's .glb
   * is loaded into a container, centered + auto-scaled under a TransformNode,
   * and parented to the viewmodel root. The muzzle is placed SYNCHRONOUSLY
   * (before the async load settles) so early shots still originate
   * correctly; on load failure the procedural art builds instead, so a bad
   * or missing file never leaves the hands view empty.
   */
  private buildGlbVariant(): void {
    const def = this.def;
    const fit = def.glbFit ?? {};
    this.muzzle.position.set(...(fit.muzzle ?? [0, 0, 0.3]));
    this.muzzle.parent = this.root;
    this.flash.isPickable = false;
    this.glbInner = null;
    this.muzzleRefitPending = false;

    // same call shape as AssetRegistry.importGltf (v9):
    // (rootUrl, url, scene, onSuccess, onLoadFile, onError) — no
    // pluginExtension, SceneLoader derives ".glb" from the URL
    SceneLoader.LoadAssetContainer(
      def.modelGlb!,
      undefined,
      this.scene,
      (container) => this.applyGlb(container, fit),
      undefined,
      (_scene, message) => {
        console.warn(
          `[weapon ${def.id}] GLB viewmodel failed (${message}) — falling back to procedural art`
        );
        this.buildProceduralVariant();
      }
    );
  }

  /** Parent the loaded container, center it on the root origin, scale it. */
  private applyGlb(container: AssetContainer, fit: NonNullable<WeaponDef['glbFit']>): void {
    const root = new TransformNode(`hwm_glb_${this.def.id}`, this.scene);
    root.parent = this.root; // origin, unrotated, unit-scaled while fitting
    this.glbInner = root; // kept for the one-shot post-load muzzle refit
    const content = new TransformNode(`hwm_glbcontent_${this.def.id}`, this.scene);
    content.parent = root;
    // v9: container nodes load OUT of the scene (blocked entity collection),
    // and `node.parent = sceneNode` alone never moves them into the scene —
    // only CLONE into a scene-parented node does (the exact pattern
    // AssetRegistry.loadGltfPart uses for skin packs). Geometry/materials
    // are shared by the clone, so the originals can stay inert.
    for (const n of container.rootNodes) {
      const cl = n.clone(`glb_${this.def.id}_${n.name}`, content);
      if (!cl) continue;
      cl.setEnabled(true);
      // isPickable is a MESH property, not geometry — the clone shares
      // buffers with the original but keeps the DEFAULT isPickable=true.
      // Without flipping the clones, the first-person gun eats its own
      // hitscan ray: every shot picked the barrel 0.27 m in front of the
      // muzzle and no-op'd (found 2026-12-04: every GLB weapon was
      // unshunnable — the ray died on the viewmodel).
      const unpick = (node: Node): void => {
        if (node instanceof Mesh) node.isPickable = false;
        for (const c of node.getChildren()) unpick(c);
      };
      unpick(cl);
    }
    for (const m of container.meshes) m.isPickable = false;

    // accumulate a world-space box over the model's meshes — with the root
    // at the identity pose that IS the model's own space (no TransformNode
    // bounding helpers exist in v9, so the 8 box corners are transformed
    // by hand)
    const corners: number[] = [];
    for (const m of container.meshes) {
      m.computeWorldMatrix(true);
      const b = m.getBoundingInfo().boundingBox;
      const wm = m.getWorldMatrix();
      for (const x of [b.minimum.x, b.maximum.x]) {
        for (const y of [b.minimum.y, b.maximum.y]) {
          for (const z of [b.minimum.z, b.maximum.z]) {
            const w = Vector3.TransformCoordinates(new Vector3(x, y, z), wm);
            corners.push(w.x, w.y, w.z);
          }
        }
      }
    }
    let hasBox = false;
    let minX = 0, minY = 0, minZ = 0, maxX = 0, maxY = 0, maxZ = 0;
    for (let i = 0; i < corners.length; i += 3) {
      if (!hasBox) {
        minX = maxX = corners[i];
        minY = maxY = corners[i + 1];
        minZ = maxZ = corners[i + 2];
        hasBox = true;
      } else {
        minX = Math.min(minX, corners[i]);
        maxX = Math.max(maxX, corners[i]);
        minY = Math.min(minY, corners[i + 1]);
        maxY = Math.max(maxY, corners[i + 1]);
        minZ = Math.min(minZ, corners[i + 2]);
        maxZ = Math.max(maxZ, corners[i + 2]);
      }
    }
    if (hasBox) {
      // center the model on the root origin, then aim + scale it — both act
      // about that origin, so the center stays put.
      //
      // v9.38 TRS pitfall (traced 2026-12-04 in transformNode.pure.js):
      // field writes (`node.rotation.y = x`) never set the value-object
      // _isDirty flags, so `_isSynchronized()` keeps returning true and the
      // world matrix is never recomposed — the model renders in its authored
      // orientation forever. Object-assignment setters (the exact API the
      // glTF loader's _LoadTransform uses: `node.position = v`,
      // `node.rotationQuaternion = q`) call `_markAsDirtyInternal()`, and a
      // node that has not rendered yet composes them on its first
      // computeWorldMatrix. These assignments therefore run ONCE here at
      // load time, before the node's first frame; mutating these nodes
      // after they have rendered is unreliable in v9.
      content.position = new Vector3(-(minX + maxX) / 2, -(minY + maxY) / 2, -(minZ + maxZ) / 2);
      const longest = Math.max(maxX - minX, maxY - minY, maxZ - minZ);
      const s = fit.scale ?? (longest > 0 ? 0.55 / longest : 1);
      root.scaling = new Vector3(s, s, s);
      const rotY = fit.rotY ?? 0;
      const rotX = fit.rotX ?? 0;
      const rotZ = fit.rotZ ?? 0;
      if (rotX || rotY || rotZ) {
        root.rotationQuaternion = Quaternion.RotationYawPitchRoll(rotY, rotX, rotZ);
      }
      root.position = new Vector3(...(fit.pos ?? [0, 0, 0]));
    } else {
      root.position = new Vector3(...(fit.pos ?? [0, 0, 0]));
    }
    // Put the muzzle/flash on the ACTUAL barrel tip (measured after the
    // centering + scale + fit rotation above), not a blind offset — the old
    // fixed `[0, 0.02, 0.3]` sat by the grip for the rotated guns50 models,
    // so the flash fired under the barrel and the tracers didn't leave the
    // muzzle (user 2026-12-04). The CLONES (scene-parented under `content`)
    // are the live geometry — the container originals sit out of the scene
    // and have useless world matrices.
    const collectMeshes = (n: Node): Mesh[] => {
      const out: Mesh[] = [];
      for (const c of n.getChildren()) {
        if (c instanceof Mesh) out.push(c);
        out.push(...collectMeshes(c));
      }
      return out;
    };
    this.repositionMuzzleToBarrelTip(root, collectMeshes(content));
    // ONE-SHOT RE-FIT (2026-12-04): this callback can fire mid-frame,
    // where the camera-side parent chain's world matrices are not all
    // consistent yet — the synchronous fit can land a few cm short of the
    // real tip (measured live: stored muzzle z 0.195 vs tip 0.275).
    // Re-run on the next update() frame when every matrix is fresh; the
    // centroid is deterministic, so this is a no-op when the synchronous
    // pass was already correct.
    this.muzzleRefitPending = true;
    // NO container.dispose(): v9.38 AssetContainer.dispose() disposes EVERY
    // entry in container.rootNodes — i.e. the whole model we just
    // reparented. AssetRegistry keeps loaded containers alive for the same
    // reason (they're reference holders, not owners of the reparented
    // subtree).
  }

  /**
   * Measure the loaded model's barrel tip AFTER the fit transform and put
   * the muzzle there.
   *
   * 2026-12-04 REWRITE (user: "the muzzel flash is way off on both hip
   * and ads"): the old version took the AXIS-ALIGNED BOUNDING BOX corner
   * with the max outer-local Z. Two problems: (a) an AABB corner sits at
   * the box's CORNER — offset from the barrel's axis by half the barrel's
   * cross-section — so the flash drifted off the bore centreline; (b) it
   * forced the INNER root's world matrix BEFORE the outer root's, so when
   * the load callback fired mid-frame the inner's matrix baked in a
   * STALE outer matrix that the later-recomputed `outerInv` no longer
   * cancelled out — the result was a muzzle ~8 cm short of the real tip
   * (measured live: stored z 0.195 vs true tip 0.275, x/y correct).
   *
   * Now: force the chain OUTER→INNER→MESHES (consistent matrices), then
   * walk the ACTUAL VERTEX buffer: pass 1 finds the max forward (outer-
   * local +Z = barrel axis after the fit), pass 2 averages every vertex
   * within EPS of that max — the centroid of the far-end rim is the bore
   * CENTRE (correct x/y AND z). Verified live: proposed muzzle
   * [-0.0241,-0.1206,0.257] vs true tip [-0.0241,-0.1206,0.275] = the tip
   * minus the 0.015 m gas pull-back, on the bore axis.
   */
  private repositionMuzzleToBarrelTip(root: TransformNode, meshes: Mesh[]): void {
    if (meshes.length === 0) return;
    // OUTER first — every child below composes against the FRESH outer
    // matrix, so outerInv below cancels exactly (see the class comment).
    this.root.computeWorldMatrix(true);
    root.computeWorldMatrix(true);
    const outerInv = this.root.getWorldMatrix().clone();
    outerInv.invert();
    const toOuter = (wm: Matrix, px: number, py: number, pz: number): Vector3 =>
      Vector3.TransformCoordinates(
        Vector3.TransformCoordinates(new Vector3(px, py, pz), wm),
        outerInv
      );
    // pass 1 — the furthest-along-barrel-axis vertex
    let maxZ = -Infinity;
    for (const m of meshes) {
      m.computeWorldMatrix(true);
      const wm = m.getWorldMatrix();
      const pos = m.getVerticesData('position');
      if (!pos) continue;
      for (let i = 0; i < pos.length; i += 3) {
        const l = toOuter(wm, pos[i], pos[i + 1], pos[i + 2]);
        if (l.z > maxZ) maxZ = l.z;
      }
    }
    if (!isFinite(maxZ) || maxZ <= 0) return; // degenerate model — keep temp
    // pass 2 — centroid of the far-end rim vertices = bore centre at the tip
    const EPS = 0.006;
    let cx = 0, cy = 0, cz = 0, n = 0;
    for (const m of meshes) {
      const wm = m.getWorldMatrix();
      const pos = m.getVerticesData('position');
      if (!pos) continue;
      for (let i = 0; i < pos.length; i += 3) {
        const l = toOuter(wm, pos[i], pos[i + 1], pos[i + 2]);
        if (maxZ - l.z <= EPS) {
          cx += l.x; cy += l.y; cz += l.z; n++;
        }
      }
    }
    if (n === 0) return;
    cx /= n; cy /= n; cz /= n;
    // A hair inside the bore along the barrel axis (outer-local +Z) so the
    // flash reads as muzzle gas, not a floating sphere past the metal.
    this.muzzle.position = new Vector3(cx, cy, cz - 0.015);
  }

  /** Procedural placeholder viewmodels — one per def.model. */
  private buildProceduralVariant(): void {
    const s = this.scene;
    const pick: Mesh[] = [];
    const box = (name: string, w: number, h: number, d: number, hex: string,
                 pos: [number, number, number], rotX = 0) => {
      const m = MeshBuilder.CreateBox(name, { width: w, height: h, depth: d }, s);
      m.position.set(...pos);
      m.rotation.x = rotX;
      m.material = this.mat(hex);
      m.parent = this.root;
      m.isPickable = false;
      pick.push(m);
      return m;
    };
    const cyl = (name: string, diam: number, height: number, hex: string,
                 pos: [number, number, number], emissive = false) => {
      const m = MeshBuilder.CreateCylinder(name, { diameter: diam, height: height, tessellation: 10 }, s);
      m.position.set(...pos);
      if (emissive) {
        const mat = new StandardMaterial(`hwe_${this.def.id}_${name}`, s);
        mat.emissiveColor = hexColor(hex);
        mat.disableLighting = true;
        m.material = mat;
      } else {
        m.material = this.mat(hex);
      }
      m.parent = this.root;
      m.isPickable = false;
      pick.push(m);
      return m;
    };

    switch (this.def.model) {
      case 'pistol': {
        box('slide', 0.06, 0.07, 0.28, '#2b2f36', [0, 0, 0]);
        box('frame', 0.055, 0.05, 0.2, '#3a4048', [0, -0.055, 0.03]);
        box('grip', 0.05, 0.14, 0.07, '#1d2026', [0, -0.13, -0.1], 0.25);
        this.muzzle.position.set(0, 0, 0.16);
        break;
      }
      case 'smg': {
        box('body', 0.06, 0.09, 0.34, '#26303c', [0, 0, 0]);
        box('mag', 0.045, 0.16, 0.06, '#151b23', [0, -0.11, 0.05], -0.15);
        box('stock', 0.05, 0.06, 0.14, '#1d242d', [0, -0.01, -0.22]);
        box('grip', 0.045, 0.12, 0.06, '#151b23', [0, -0.1, -0.05], 0.2);
        this.muzzle.position.set(0, 0.01, 0.19);
        break;
      }
      case 'mg': {
        // Machine Gun (2026-12-03: the Hex Staff is out — user wants common
        // guns only: pistols, rifles, machine guns, launchers).
        box('body', 0.07, 0.1, 0.4, '#232b35', [0, 0, 0]);
        box('barrel', 0.035, 0.035, 0.32, '#1b222b', [0, 0.015, 0.34]);
        box('mag', 0.05, 0.17, 0.07, '#151b23', [0, -0.12, 0.03], -0.12);
        box('stock', 0.055, 0.08, 0.16, '#1d242d', [0, -0.02, -0.26]);
        box('grip', 0.045, 0.12, 0.06, '#151b23', [0, -0.1, -0.06], 0.2);
        box('handle', 0.03, 0.05, 0.1, '#2b333d', [0, 0.075, -0.05]);
        this.muzzle.position.set(0, 0.015, 0.5);
        break;
      }
      case 'compact': {
        // small pistol (user 2026-12-03: "something that is small")
        box('slide', 0.045, 0.05, 0.2, '#2b2f36', [0, 0, 0]);
        box('frame', 0.04, 0.04, 0.15, '#3a4048', [0, -0.04, 0.02]);
        box('grip', 0.04, 0.1, 0.055, '#1d2026', [0, -0.1, -0.07], 0.25);
        box('sil', 0.028, 0.028, 0.12, '#14171c', [0, 0.012, 0.16]);
        this.muzzle.position.set(0, 0.012, 0.22);
        break;
      }
      case 'ak47': {
        // auto rifle (user 2026-12-04: "ass ak 47 and m16 to primay as auto rifles")
        box('body', 0.055, 0.08, 0.3, '#3a3227', [0, 0, 0]);
        box('barrel', 0.03, 0.03, 0.26, '#2a241d', [0, 0.01, 0.27]);
        box('mag', 0.045, 0.15, 0.06, '#4d4436', [0, -0.11, 0.04], 0.45);
        box('stock', 0.05, 0.07, 0.18, '#4d4436', [0, -0.01, -0.24]);
        box('grip', 0.04, 0.11, 0.05, '#2a241d', [0, -0.09, -0.06], 0.2);
        this.muzzle.position.set(0, 0.01, 0.4);
        break;
      }
      case 'm16': {
        // auto rifle, crisper than the AK
        box('body', 0.05, 0.075, 0.3, '#232b33', [0, 0, 0]);
        box('barrel', 0.028, 0.028, 0.3, '#1b2229', [0, 0.01, 0.3]);
        box('mag', 0.04, 0.14, 0.055, '#2f3a45', [0, -0.1, 0.04], -0.1);
        box('stock', 0.05, 0.075, 0.18, '#2f3a45', [0, -0.005, -0.24]);
        box('grip', 0.04, 0.11, 0.05, '#1b2229', [0, -0.09, -0.05], 0.2);
        box('handle', 0.025, 0.04, 0.08, '#2b333d', [0, 0.065, -0.02]);
        this.muzzle.position.set(0, 0.01, 0.45);
        break;
      }
      case 'shotgun': {
        // the special shotgun (user 2026-12-03)
        box('body', 0.065, 0.09, 0.34, '#2e2620', [0, 0, 0]);
        box('barrel', 0.05, 0.05, 0.3, '#1f1a15', [0, 0.015, 0.32]);
        box('pump', 0.06, 0.05, 0.14, '#4d4034', [0, -0.035, 0.12]);
        box('stock', 0.055, 0.09, 0.18, '#4d4034', [0, -0.015, -0.26]);
        box('grip', 0.045, 0.1, 0.06, '#1f1a15', [0, -0.09, -0.08], 0.2);
        this.muzzle.position.set(0, 0.015, 0.47);
        break;
      }
      case 'sniper': {
        // the special sniper rifle (user 2026-12-04: "we will need special sniper rilfe")
        box('body', 0.05, 0.07, 0.4, '#232b33', [0, 0, 0]);
        box('barrel', 0.026, 0.026, 0.44, '#1b2229', [0, 0.012, 0.4]);
        box('scope', 0.04, 0.045, 0.24, '#14171c', [0, 0.075, 0.05]);
        box('stock', 0.05, 0.08, 0.2, '#2f3a45', [0, -0.01, -0.3]);
        box('grip', 0.04, 0.11, 0.05, '#1b2229', [0, -0.09, -0.1], 0.2);
        this.muzzle.position.set(0, 0.012, 0.62);
        break;
      }
      case 'launcher': {
        cyl('tube', 0.14, 0.62, '#3a2f28', [0, 0, 0.05]);
        box('body', 0.1, 0.12, 0.3, '#241d18', [0, -0.07, -0.05]);
        box('grip', 0.05, 0.15, 0.07, '#181410', [0, -0.16, -0.02], 0.25);
        this.muzzle.position.set(0, 0, 0.38);
        break;
      }
    }
    this.muzzle.parent = this.root;
    this.flash.isPickable = false;
  }

  fire(origin: Vector3, direction: Vector3): boolean {
    // magazine + fire-rate gate (2026-12-04 reload): consumeRound sets the
    // cooldown AND decrements the mag (auto-reloading on an empty one).
    if (!this.consumeRound()) return false;

    // force the chain OUTER→INNER in the right order: root → muzzle →
    // flash (the flash is a CHILD of the muzzle). The flash used to be
    // computed BEFORE its own parent, so on any frame the root moved (ADS
    // lerp) it inherited the muzzle's PREVIOUS frame's world matrix —
    // one frame of visible drift (user 2026-12-04: "the muzzel flash is
    // way off on both hip and ads").
    this.root.computeWorldMatrix(true);
    this.muzzle.computeWorldMatrix(true);
    this.flash.setEnabled(true);
    this.flash.computeWorldMatrix(true);
    this.flashTimer = 0.05;

    // hitscan raycast (viewmodel meshes are isPickable=false)
    // Pellets (shotgun): `damage` is PER ray/pellet; each pellet spreads
    // independently, each hit routes through the normal DamagePipeline —
    // extra pellets landing on a dead target keep tearing the corpse apart.
    const pellets = this.def.pellets ?? 1;
    // muzzle world matrix forced above — the tracers leave the muzzle the
    // flash is rendered at (same frame, no lag).
    const muzzlePos = this.muzzle.getAbsolutePosition();
    for (let i = 0; i < pellets; i++) {
      const dir = direction.clone();
      // ADS accuracy (2026-12-04): while aiming the spread is multiplied
      // by the def's `ads.spread` (sniper 0.1 = near-perfect; hip 1 = base).
      const adsMul = this.aimState?.() ? (this.def.ads?.spread ?? 0.3) : 1;
      const spread = (this.def.spread ?? 0) * adsMul;
      if (spread > 0) {
        dir.x += (Math.random() * 2 - 1) * spread;
        dir.y += (Math.random() * 2 - 1) * spread;
        dir.z += (Math.random() * 2 - 1) * spread;
        dir.normalize();
      }
      const ray = new Ray(origin, dir, this.def.range);
      const hit = this.scene.pickWithRay(ray);
      const end = hit && hit.pickedPoint ? hit.pickedPoint : origin.add(dir.scale(this.def.range));
      this.spawnTracer(muzzlePos, end);
      if (hit && hit.pickedPoint) {
        this.spawnImpact(hit.pickedPoint);
        // mesh must be the picked Mesh INSTANCE — EntityRegistry resolves
        // instance keys (a name string never matches the Map<Mesh, entity>).
        this.eventBus.emit(GameEvents.WeaponHit, {
          point: hit.pickedPoint,
          mesh: hit.pickedMesh ?? null,
          damage: this.damage,
          attacker: this.owner
        });
      }
    }
    this.eventBus.emit(GameEvents.WeaponFired, { weapon: this.name, id: this.def.id });
    return true;
  }

  private spawnTracer(from: Vector3, to: Vector3): void {
    const dir = to.subtract(from);
    const len = dir.length();
    if (len < 0.01) return;
    const dia = this.def.model === 'launcher' ? 0.06 : 0.02;
    const tracer = MeshBuilder.CreateCylinder(`hm_tr_${this.def.id}`, {
      height: len, diameter: dia, tessellation: 6
    }, this.scene);
    tracer.position = from.add(to).scale(0.5);
    tracer.rotationQuaternion = this.alignYTo(dir);
    tracer.material = this.tracerMat;
    tracer.isPickable = false;
    this.tracers.push({ mesh: tracer, life: 0.06, maxLife: 0.06 });
  }

  /** Quaternion aligning a cylinder's local +Y axis with `dir`. */
  private alignYTo(dir: Vector3): Quaternion {
    const d = dir.normalize();
    const dot = Vector3.Dot(Vector3.Up(), d);
    if (dot > 0.9999) return Quaternion.Identity();
    if (dot < -0.9999) return Quaternion.RotationAxis(new Vector3(1, 0, 0), Math.PI);
    const axis = Vector3.Cross(Vector3.Up(), d).normalize();
    return Quaternion.RotationAxis(axis, Math.acos(dot));
  }

  private spawnImpact(point: Vector3): void {
    const dia = this.def.model === 'launcher' ? 0.3 : 0.12;
    const spark = MeshBuilder.CreateSphere(`hm_imp_${this.def.id}`, { diameter: dia }, this.scene);
    spark.position = point;
    spark.material = this.impactMat;
    spark.isPickable = false;
    this.impacts.push({ mesh: spark, life: 0.15, maxLife: 0.15 });
  }

  update(dt: number): void {
    super.update(dt);

    // one-shot post-GLB-load muzzle refit (see applyGlb): the load callback
    // can fire mid-frame with a half-updated parent chain, so re-measure on
    // the first frame when every matrix is fresh.
    if (this.muzzleRefitPending) {
      this.muzzleRefitPending = false;
      if (this.glbInner) {
        const meshes: Mesh[] = [];
        const collect = (n: Node): void => {
          for (const c of n.getChildren()) {
            if (c instanceof Mesh) meshes.push(c);
            collect(c);
          }
        };
        collect(this.glbInner);
        this.repositionMuzzleToBarrelTip(this.glbInner, meshes);
      }
    }

    // ADS raise (2026-12-04): lerp the viewmodel between the hip-fire rest
    // and the raised (look-down-sights) rest. Object assignment — the v9
    // TRS rule: field writes on value objects never mark the matrix dirty.
    const aiming = this.aimState?.() ?? false;
    const t = aiming ? this.adsPos : this.hipPos;
    const p = this.root.position;
    if (Math.abs(p.x - t.x) > 1e-4 || Math.abs(p.y - t.y) > 1e-4 || Math.abs(p.z - t.z) > 1e-4) {
      const k = Math.min(1, dt * 12);
      this.root.position = new Vector3(
        p.x + (t.x - p.x) * k,
        p.y + (t.y - p.y) * k,
        p.z + (t.z - p.z) * k
      );
    }

    // Melee drop: when the punch is active, override the ADS lerp with the
    // gun-drop offset (down + right). When it ends, the ADS lerp above
    // naturally restores the hip/ADS position on the next frame.
    if (this.meleeDrop) {
      this.applyMeleeDrop(dt);
    }

    if (this.flashTimer > 0) {
      this.flashTimer -= dt;
      if (this.flashTimer <= 0) this.flash.setEnabled(false);
    }

    this.updateFx(this.tracers, dt);
    this.updateFx(this.impacts, dt);
  }

  private updateFx(list: Fx[], dt: number): void {
    for (let i = list.length - 1; i >= 0; i--) {
      const fx = list[i];
      fx.life -= dt;
      if (fx.life <= 0) {
        fx.mesh.dispose();
        list.splice(i, 1);
        continue;
      }
      const t = fx.life / fx.maxLife;
      fx.mesh.scaling.setAll(Math.max(0.01, t));
    }
  }

  dispose(): void {
    this.tracerMat.dispose();
    this.impactMat.dispose();
    this.flashMat.dispose();
    super.dispose();
  }
}
