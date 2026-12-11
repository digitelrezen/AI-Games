/**
 * Moving range targets (2026-12-05, user: "flying and moving targets in the
 * back of the range that go side to side, different levels and depths, just a few").
 *
 * Simple side-to-side oscillation (sine wave) at fixed height and depth.
 * An EnemyBase on purpose: the existing DamagePipeline routes every resolved
 * hit mesh through takeDamage() so stats and telemetry all work.
 */
import { MeshBuilder, StandardMaterial, Color3, Scene, TransformNode, DynamicTexture, Mesh } from '@babylonjs/core';
import { EnemyBase } from '../enemies/EnemyBase';
import { EventBus } from '../../events/EventBus';

interface MovingTargetOpts {
  scene: Scene;
  eventBus: EventBus;
  /** Base position (centre of the oscillation). */
  x: number;
  y: number;
  z: number;
  /** Oscillation amplitude (meters, side to side). */
  amplitude: number;
  /** Oscillation speed (radians/sec). */
  speed: number;
  /** Target diameter (meters). */
  size: number;
  /** Color for the target rings. */
  color: string;
  /** Phase offset (so multiple targets aren't in sync). */
  phase: number;
}

export class MovingTarget extends EnemyBase {
  readonly name = 'movingTarget';
  /** Loot/XP gate (Game's EntityDied handler skips drops for these). */
  readonly isRangeTarget = true;
  /** Station distance in meters — ride-along for hit telemetry. */
  readonly stationDistance: number;

  private amplitude: number;
  private speed: number;
  private phase: number;
  private baseX: number;
  private baseY: number;
  private baseZ: number;
  private time = 0;
  private face: TransformNode;

  constructor(opts: MovingTargetOpts) {
    super(opts.scene, `movingTarget_${opts.z}`, 20);
    this.stationDistance = Math.round(opts.z);
    this.amplitude = opts.amplitude;
    this.speed = opts.speed;
    this.phase = opts.phase;
    this.baseX = opts.x;
    this.baseY = opts.y;
    this.baseZ = opts.z;
    this.root.position.set(opts.x, opts.y, opts.z);
    this.attachBus(opts.eventBus);

    // The hit target: a flat disc facing the player
    this.face = new TransformNode('mt_face', opts.scene);
    this.face.parent = this.root;
    const disc = MeshBuilder.CreateDisc('mt_disc', { radius: opts.size / 2, tessellation: 16 }, opts.scene);
    disc.parent = this.face;
    const mat = new StandardMaterial('mt_mat', opts.scene);
    mat.diffuseTexture = this.makeTargetTexture(opts.color);
    mat.backFaceCulling = false;
    disc.material = mat;
    disc.isPickable = true;
    this.registerMesh(disc);
  }

  private makeTargetTexture(color: string): DynamicTexture {
    const res = 128;
    const dt = new DynamicTexture('mt_tex', { width: res, height: res }, this.scene, false);
    const ctx = dt.getContext() as unknown as CanvasRenderingContext2D;
    const c = res / 2;
    // dark background
    ctx.fillStyle = '#1a1a1a';
    ctx.fillRect(0, 0, res, res);
    // concentric rings
    const rings = [
      { r: 0.9, color: '#ffffff' },
      { r: 0.7, color },
      { r: 0.5, color: '#ffffff' },
      { r: 0.3, color },
      { r: 0.12, color: '#ffd700' },
    ];
    for (const ring of rings) {
      ctx.fillStyle = ring.color;
      ctx.beginPath();
      ctx.arc(c, c, ring.r * c, 0, Math.PI * 2);
      ctx.fill();
    }
    dt.update();
    return dt;
  }

  override update(dt: number): void {
    this.time += dt;
    const offset = Math.sin(this.time * this.speed + this.phase) * this.amplitude;
    this.root.position.set(this.baseX + offset, this.baseY, this.baseZ);
  }

  override die(): void {
    // Quick shrink, then hide (the Game removes it from the array)
    let t = 0;
    const dur = 0.25;
    const action = this.scene.onBeforeRenderObservable.add(() => {
      t += this.scene.getEngine().getDeltaTime() / 1000;
      const p = Math.min(t / dur, 1);
      const s = 1 - p;
      this.root.scaling.set(s, s, s);
      if (p >= 1) {
        this.scene.onBeforeRenderObservable.remove(action);
        this.root.setEnabled(false);
      }
    });
  }

  dispose(): void {
    this.face.dispose();
    super.dispose();
  }
}
