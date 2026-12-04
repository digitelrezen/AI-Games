import {
  AssetContainer,
  Color3,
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

  /** World-space muzzle point (fire origin — see WeaponBase). */
  override muzzlePosition(): Vector3 {
    this.muzzle.computeWorldMatrix(true);
    return this.muzzle.getAbsolutePosition();
  }

  constructor(scene: Scene, eventBus: EventBus, def: WeaponDef) {
    super(scene, eventBus, def.displayName, def.fireRate, def.damage);
    this.def = def;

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
    this.flash.setEnabled(false);
  }

  buildViewModel(): void {
    // bottom-right of the player's view (camera-local; +z = in front)
    this.root.position.set(0.28, -0.24, 0.55);
    this.buildVariant();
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
      const s = fit.scale ?? (longest > 0 ? 0.42 / longest : 1);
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
    // NO container.dispose(): v9.38 AssetContainer.dispose() disposes EVERY
    // entry in container.rootNodes — i.e. the whole model we just
    // reparented. AssetRegistry keeps loaded containers alive for the same
    // reason (they're reference holders, not owners of the reparented
    // subtree).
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
    if (!this.canFire) return false;
    this.cooldown = 1 / this.fireRate;

    // muzzle flash
    this.flash.setEnabled(true);
    this.flashTimer = 0.05;

    // hitscan raycast (viewmodel meshes are isPickable=false)
    // Pellets (shotgun): `damage` is PER ray/pellet; each pellet spreads
    // independently, each hit routes through the normal DamagePipeline —
    // extra pellets landing on a dead target keep tearing the corpse apart.
    const pellets = this.def.pellets ?? 1;
    const muzzlePos = this.muzzle.getAbsolutePosition();
    for (let i = 0; i < pellets; i++) {
      const dir = direction.clone();
      const spread = this.def.spread ?? 0;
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
    this.eventBus.emit(GameEvents.WeaponFired, { weapon: this.name });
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
