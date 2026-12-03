import {
  Color3,
  Mesh,
  MeshBuilder,
  Quaternion,
  Ray,
  Scene,
  StandardMaterial,
  TransformNode,
  Vector3
} from '@babylonjs/core';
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

  /** Procedural placeholder viewmodels — one per def.model. */
  private buildVariant(): void {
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
    const range = this.def.range;
    const dir = direction.clone();
    const spread = this.def.spread ?? 0;
    if (spread > 0) {
      dir.x += (Math.random() * 2 - 1) * spread;
      dir.y += (Math.random() * 2 - 1) * spread;
      dir.z += (Math.random() * 2 - 1) * spread;
      dir.normalize();
    }
    const ray = new Ray(origin, dir, range);
    const hit = this.scene.pickWithRay(ray);

    const muzzlePos = this.muzzle.getAbsolutePosition();
    const end = hit && hit.pickedPoint ? hit.pickedPoint : origin.add(dir.scale(range));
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
