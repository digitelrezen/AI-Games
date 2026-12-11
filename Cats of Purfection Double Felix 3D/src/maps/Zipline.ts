import {
  Color3,
  MeshBuilder,
  Mesh,
  Quaternion,
  StandardMaterial,
  Scene,
  Vector3
} from '@babylonjs/core';
import { EventBus, GameEvents } from '../events/EventBus';
import type { PlayerController } from '../entities/player/PlayerController';

/**
 * Zipline / rope between two 3D points. The player attaches at the START
 * anchor (press E within 2 m) and is carried to the END point over ~2 s by
 * lerping their position along the line; when the end is reached they are
 * released there. While attached, a thin tether cylinder is drawn from the
 * player to the nearest point on the rope (repositioned every frame).
 *
 * The rope is rendered as a thin (0.03 m radius) grey cylinder between the
 * two points. All meshes are non-pickable (not shooting targets).
 */
export class Zipline {
  readonly start: Vector3;
  readonly end: Vector3;
  /** Horizontal distance to the start anchor that triggers attach (m). */
  static readonly ATTACH_RADIUS = 2;
  /** Seconds to travel the full length of the rope. */
  static readonly DURATION = 2;
  private rope: Mesh;
  private tether: Mesh;
  private attached = false;
  /** Progress along start→end (0..1). */
  private progress = 0;
  private eventBus: EventBus;

  constructor(scene: Scene, eventBus: EventBus, start: Vector3, end: Vector3) {
    this.start = start.clone();
    this.end = end.clone();
    this.eventBus = eventBus;

    // Rope: thin grey cylinder between start and end (aligned once).
    const dir = this.end.subtract(this.start);
    const len = Math.max(dir.length(), 0.01);
    const mid = this.start.add(this.end).scale(0.5);
    this.rope = MeshBuilder.CreateCylinder('tr_rope', { height: len, diameter: 0.06, tessellation: 8 }, scene);
    this.rope.position.copyFrom(mid);
    this.rope.isPickable = false;
    const mat = new StandardMaterial('tr_ropeMat', scene);
    mat.diffuseColor = new Color3(0.3, 0.31, 0.34);
    mat.specularColor = new Color3(0.03, 0.03, 0.04);
    this.rope.material = mat;
    const q = new Quaternion();
    Quaternion.FromUnitVectorsToRef(Vector3.Up(), dir.normalize(), q);
    this.rope.rotationQuaternion = q;

    // Tether: unit-height cylinder scaled to the segment length each frame.
    this.tether = MeshBuilder.CreateCylinder('tr_ropeTether', { height: 1, diameter: 0.03, tessellation: 6 }, scene);
    this.tether.isPickable = false;
    this.tether.material = mat;
    this.tether.isVisible = false;
  }

  /** True while the player is being carried along the rope. */
  get isAttached(): boolean {
    return this.attached;
  }

  /**
   * Attach the player if they are within ATTACH_RADIUS of the start anchor
   * and not already attached. Returns true when the attach succeeded.
   */
  attach(player: PlayerController): boolean {
    if (this.attached) return false;
    const d = player.position.subtract(this.start);
    if (d.length() > Zipline.ATTACH_RADIUS) return false;
    this.attached = true;
    this.progress = 0;
    this.eventBus.emit(GameEvents.ZiplineAttached, { zipline: this });
    return true;
  }

  /**
   * Advance the zip. While attached, lerp the player's position along the
   * rope over DURATION seconds (overriding their physics for the frame) and
   * keep the camera in sync. On reaching the end, release and emit
   * ZiplineCompleted.
   */
  update(dt: number, player: PlayerController): void {
    if (!this.attached) return;
    this.progress = Math.min(1, this.progress + dt / Zipline.DURATION);
    const p = Vector3.Lerp(this.start, this.end, this.progress);
    player.position.copyFrom(p);
    player.camera.position.copyFrom(p);

    // Tether: thin line from the player to the nearest point on the rope.
    const nearest = this.nearestPointOnSegment(player.position);
    this.alignTether(player.position, nearest);

    if (this.progress >= 1) {
      this.attached = false;
      this.tether.isVisible = false;
      this.eventBus.emit(GameEvents.ZiplineCompleted, { zipline: this });
    }
  }

  /** Nearest point on the start→end segment to `pos`. */
  private nearestPointOnSegment(pos: Vector3): Vector3 {
    const dir = this.end.subtract(this.start);
    const lenSq = dir.lengthSquared();
    if (lenSq < 1e-9) return this.start.clone();
    let t = (pos.subtract(this.start)).dot(dir) / lenSq;
    t = Math.max(0, Math.min(1, t));
    return this.start.add(dir.scale(t));
  }

  /** Position + scale the tether cylinder to span `from`→`to`. */
  private alignTether(from: Vector3, to: Vector3): void {
    const dir = to.subtract(from);
    const len = dir.length();
    if (len < 0.05) {
      this.tether.isVisible = false;
      return;
    }
    this.tether.position.copyFrom(from.add(to).scale(0.5));
    this.tether.scaling.set(1, len, 1);
    const q = new Quaternion();
    Quaternion.FromUnitVectorsToRef(Vector3.Up(), dir.normalize(), q);
    this.tether.rotationQuaternion = q;
    this.tether.isVisible = true;
  }

  /** Tear the rope and tether out of the scene. */
  dispose(): void {
    this.rope.dispose(false, true);
    this.tether.dispose(false, true);
  }
}
