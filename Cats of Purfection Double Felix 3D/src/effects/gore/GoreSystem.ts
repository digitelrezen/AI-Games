import {
  Color3, Color4, DynamicTexture, Mesh, MeshBuilder, Node, ParticleSystem, Scene, StandardMaterial, TransformNode, Vector3
} from '@babylonjs/core';
import { GameConfig } from '../../game/GameConfig';

interface DebrisRecord {
  node: TransformNode;
  owner: string;
  vel: Vector3;
  angVel: Vector3;
  bounces: number;
  age: number;
  state: 'air' | 'rest' | 'sink';
  sink: number;
  onLand?: (point: Vector3) => void;
  /** Shattered chunks (head shatter etc.): age at which the fade starts —
   *  set means the record runs its OWN short life (fly → fade → dispose)
   *  instead of the normal rest/TTL/sink path. */
  life?: number;
  /** Fresh per-chunk materials to fade + dispose with the chunk (never the
   *  source material — it may be shared with the living body). */
  mats?: StandardMaterial[];
  fade?: number;
}

interface PoolRecord {
  root: TransformNode;
  mat: StandardMaterial;
  age: number;
  grow: number;
  fade: number;
  baseScale: number;
}

interface BurstRecord {
  ps: ParticleSystem;
  age: number;
  life: number;
}

/**
 * Gore system (task 7 — user: "destructable bloody body parts ... blowing
 * arms legs and heads off"). All effects are PROCEDURAL (particles + decal
 * meshes) — no external assets, so skin/armor packs never need gore
 * textures (decision 15: assets stay user data).
 *
 *  - spawnBloodSpray: directional particle burst at a hit point
 *  - spawnBloodPool:  persistent ground decal (grows in, fades after poolLife)
 *  - spawnGuts:       chunk burst + splatter for kills / heavy hits
 *  - launchDebris:    ballistic flight for severed body segments — gravity,
 *                     bounces, spin, sink-away after debrisTtl
 *
 * The settings `gore` toggle gates ALL new spawning (existing effects
 * finish their life). Every count is capped so a kill-fest can't melt the
 * scene; tuning lives in GameConfig.gore.
 */
export class GoreSystem {
  private scene: Scene;
  private enabled = true;
  private cfg = GameConfig.gore;
  private counter = 0;
  private debris: DebrisRecord[] = [];
  private pools: PoolRecord[] = [];
  private bursts: BurstRecord[] = [];
  private softTexture?: DynamicTexture;

  constructor(scene: Scene) {
    this.scene = scene;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  /** Arena floor height — zone maps (task 13) can override this per floor. */
  private floorY(): number {
    return 0;
  }

  /** Shared soft-dot particle texture (radial gradient, no asset). */
  private soft(): DynamicTexture {
    if (this.softTexture) return this.softTexture;
    const tex = new DynamicTexture(`gore_soft_${++this.counter}`, { width: 64, height: 64 }, this.scene, false);
    tex.hasAlpha = true;
    const ctx = tex.getContext();
    const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.5, 'rgba(255,255,255,0.85)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    tex.update();
    this.softTexture = tex;
    return tex;
  }

  /** One-shot particle burst in a cone around `direction`. */
  private makeBurst(
    color1: Color4,
    color2: Color4,
    size: [number, number],
    power: [number, number],
    life: [number, number],
    point: Vector3,
    direction: Vector3,
    count: number
  ): void {
    const ps = new ParticleSystem(`goreburst_${++this.counter}`, 256, this.scene);
    ps.particleTexture = this.soft();
    ps.emitter = point.clone();

    const d = direction.clone();
    if (d.lengthSquared() < 0.001) d.set(0, 1, 0);
    d.normalize();
    const up = new Vector3(0, 1, 0);
    let side = Vector3.Cross(d, up);
    if (side.lengthSquared() < 0.001) side.set(1, 0, 0);
    side.normalize();
    const side2 = Vector3.Cross(d, side);
    const spread = 0.55;
    ps.particleEmitterType = ps.createPointEmitter(
      d.subtract(side.scale(spread)).subtract(side2.scale(spread * 0.6)),
      d.add(side.scale(spread)).add(side2.scale(spread * 0.6))
    );

    ps.blendMode = ParticleSystem.BLENDMODE_STANDARD;
    ps.minEmitPower = power[0];
    ps.maxEmitPower = power[1];
    ps.minLifeTime = life[0];
    ps.maxLifeTime = life[1];
    ps.minSize = size[0];
    ps.maxSize = size[1];
    ps.color1 = color1;
    ps.color2 = color2;
    ps.colorDead = new Color4(color1.r, color1.g, color1.b, 0);
    ps.gravity = new Vector3(0, -this.cfg.gravity, 0);
    ps.updateSpeed = 1;
    ps.manualEmitCount = count;
    ps.start();

    this.bursts.push({ ps, age: 0, life: life[1] + 0.5 });
    // v8 removed isInactive() — age bursts out and dispose them
    if (this.bursts.length > 14) {
      const old = this.bursts.shift();
      old?.ps.dispose();
    }
  }

  /** Blood burst at a hit point along the impact direction. */
  spawnBloodSpray(point: Vector3, direction: Vector3, amount = 1): void {
    if (!this.enabled) return;
    const n = Math.round(this.cfg.sprayParticles * amount);
    if (n <= 0) return;
    this.makeBurst(
      new Color4(0.62, 0.05, 0.05, 1),
      new Color4(0.42, 0.03, 0.03, 1),
      [0.02, 0.055],
      [1.2, 4.2],
      [0.3, 0.8],
      point, direction, n
    );
  }

  /** Compact death/kill burst (DamagePipeline entry point). */
  burst(point: Vector3): void {
    if (!this.enabled) return;
    this.spawnBloodSpray(point, new Vector3(0, 1, 0), 1.5);
    this.spawnBloodPool(point, 0.4);
  }

  /** Persistent pool on the surface below the point (grows in, fades out). */
  spawnBloodPool(point: Vector3, radius = 0.5): void {
    if (!this.enabled) return;
    const root = new TransformNode(`gorepool_${++this.counter}`, this.scene);
    root.position = new Vector3(point.x, this.floorY() + 0.015, point.z);
    const mat = new StandardMaterial(`gorepoolmat_${root.name}`, this.scene);
    mat.diffuseColor = new Color3(0.32, 0.02, 0.02);
    mat.emissiveColor = new Color3(0.08, 0.01, 0.01);
    mat.disableLighting = true;
    mat.alpha = 0.85;
    mat.backFaceCulling = false;

    const main = MeshBuilder.CreateCylinder(`poolmain_${root.name}`, { height: 0.02, diameter: radius * 2 }, this.scene);
    main.material = mat;
    main.isPickable = false;
    main.parent = root;
    // satellite blobs around the main pool
    const blobs = 3 + Math.floor(Math.random() * 3);
    for (let i = 0; i < blobs; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = radius * (0.6 + Math.random() * 0.9);
      const b = MeshBuilder.CreateCylinder(`poolblob_${root.name}_${i}`, { height: 0.018, diameter: 0.08 + Math.random() * 0.22 }, this.scene);
      b.material = mat;
      b.isPickable = false;
      b.position.set(Math.cos(a) * r, 0, Math.sin(a) * r);
      b.parent = root;
    }

    const rec: PoolRecord = { root, mat, age: 0, grow: 0, fade: 0, baseScale: 1 + Math.random() * 0.15 };
    this.pools.push(rec);
    if (this.pools.length > this.cfg.poolMax) {
      const old = this.pools.shift();
      if (old) old.fade = Math.max(old.fade, 0.99); // force the oldest to fade now
    }
  }

  /** Heavy-hit splatter: chunk burst + a larger pool. */
  spawnGuts(point: Vector3): void {
    if (!this.enabled) return;
    this.makeBurst(
      new Color4(0.45, 0.08, 0.05, 1),
      new Color4(0.3, 0.05, 0.04, 1),
      [0.05, 0.14],
      [2.0, 6.0],
      [0.8, 1.6],
      point, new Vector3(0, 1, 0),
      this.cfg.gutsChunks
    );
    this.spawnBloodPool(point, 0.7 + Math.random() * 0.4);
  }

  /**
   * Ballistic launch of a severed segment. The node must already be
   * reparented to the scene (SegmentedBody.sever/detach does that) — this
   * only gives it velocity/spin and bookkeeping.
   */
  launchDebris(
    node: TransformNode,
    point: Vector3,
    direction: Vector3,
    amount: number,
    opts: { owner: string; onLand?: (point: Vector3) => void }
  ): void {
    if (!this.enabled) return;
    const d = direction.clone();
    if (d.lengthSquared() < 0.001) d.set(0, 1, 0);
    d.normalize();
    const up = new Vector3(0, 1, 0);
    let side = Vector3.Cross(d, up);
    if (side.lengthSquared() < 0.001) side.set(1, 0, 0);
    side.normalize();
    const vel = d
      .scale(this.cfg.severImpulse * amount)
      .add(up.scale(1.6 + Math.random() * 1.8))
      .add(side.scale((Math.random() * 2 - 1) * 1.2));

    const rec: DebrisRecord = {
      node,
      owner: opts.owner,
      vel,
      angVel: new Vector3(Math.random() * 8 - 4, Math.random() * 8 - 4, Math.random() * 8 - 4),
      bounces: 0,
      age: 0,
      state: 'air',
      sink: 0,
      onLand: opts.onLand
    };
    this.debris.push(rec);
    if (this.debris.length > this.cfg.debrisMax) {
      const old = this.debris.shift();
      old?.node.dispose(true);
    }
    void point;
  }

  /** Drop all debris owned by `owner` (entity dispose / dclear). */
  purgeOwner(owner: string): void {
    for (let i = this.debris.length - 1; i >= 0; i--) {
      if (this.debris[i].owner === owner) {
        const r = this.debris[i];
        r.node.dispose(true);
        for (const m of r.mats ?? []) m.dispose();
        this.debris.splice(i, 1);
      }
    }
  }

  /**
   * Shatter a severed unit into a chunk burst (2026-12-04 playtest: "head
   * just fall off in a big block.. it should explode if you shoot them in
   * the head"). Every mesh of the unit becomes 2–3 small chunks on FRESH
   * materials (diffuse cloned — the originals may be shared with the
   * living body, a fade must never touch those), launched radially with a
   * short life (fly → fade → dispose). The original unit is HIDDEN, not
   * disposed — its TransformNode stays in the SegmentedBody's map so
   * reattach/reset paths never touch a dead object.
   */
  shatter(node: TransformNode, point: Vector3, direction: Vector3, owner: string, impulseScale = 1): void {
    if (!this.enabled) return;
    const d = direction.clone();
    if (d.lengthSquared() < 0.001) d.set(0, 1, 0);
    d.normalize();
    const up = new Vector3(0, 1, 0);
    let side = Vector3.Cross(d, up);
    if (side.lengthSquared() < 0.001) side.set(1, 0, 0);
    side.normalize();

    const meshes: Mesh[] = [];
    const walk = (n: Node): void => {
      for (const c of n.getChildren()) {
        if (c instanceof Mesh) meshes.push(c);
        walk(c);
      }
    };
    walk(node);

    let chunks = 0;
    for (const m of meshes) {
      if (chunks >= 14) break;
      m.computeWorldMatrix(true);
      const per = 2 + Math.floor(Math.random() * 2);
      for (let k = 0; k < per && chunks < 14; k++) {
        const src = m.material as StandardMaterial | null;
        const mat = new StandardMaterial(`shatter_mat_${owner}_${chunks}`, this.scene);
        mat.diffuseColor = src && src.diffuseColor ? src.diffuseColor.clone() : new Color3(0.55, 0.1, 0.1);
        mat.specularColor = new Color3(0.15, 0.15, 0.15);
        mat.alpha = 1;
        const size = 0.04 + Math.random() * 0.05;
        const holder = new TransformNode(`shatter_${owner}_${chunks}`, this.scene);
        const chunk = MeshBuilder.CreateBox(`shatter_chunk_${owner}_${chunks}`, { size }, this.scene);
        chunk.material = mat;
        chunk.isPickable = false;
        chunk.parent = holder;
        holder.position = new Vector3(
          m.getAbsolutePosition().x + (Math.random() - 0.5) * 0.08,
          m.getAbsolutePosition().y + (Math.random() - 0.5) * 0.08,
          m.getAbsolutePosition().z + (Math.random() - 0.5) * 0.08
        );
        const vel = d
          .scale(this.cfg.severImpulse * impulseScale * (0.5 + Math.random() * 0.9))
          .add(up.scale(1.4 + Math.random() * 2.4))
          .add(side.scale((Math.random() * 2 - 1) * 2.2));
        this.debris.push({
          node: holder,
          owner,
          vel,
          angVel: new Vector3(Math.random() * 10 - 5, Math.random() * 10 - 5, Math.random() * 10 - 5),
          bounces: 0,
          age: 0,
          state: 'air',
          sink: 0,
          life: 0.8 + Math.random() * 0.5,
          mats: [mat],
          fade: 0
        });
        chunks++;
      }
    }
    node.setEnabled(false);
    // the head-shot splatter
    this.spawnBloodSpray(point, d, 4);
    this.spawnBloodPool(point, 0.5);
  }

  /** Clear every gore effect at once (dev dclear) — bursts, pools, debris. */
  clearAll(): void {
    for (const b of this.bursts) b.ps.dispose();
    for (const p of this.pools) p.root.dispose(true);
    for (const d of this.debris) d.node.dispose(true);
    this.bursts = [];
    this.pools = [];
    this.debris = [];
  }

  update(dt: number): void {
    // particle bursts — age out
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const b = this.bursts[i];
      b.age += dt;
      if (b.age > b.life) {
        b.ps.dispose();
        this.bursts.splice(i, 1);
      }
    }
    // pools — grow in, fade out
    for (let i = this.pools.length - 1; i >= 0; i--) {
      const p = this.pools[i];
      p.age += dt;
      if (p.grow < 1) {
        p.grow = Math.min(1, p.grow + dt / 0.7);
        const e = 1 - (1 - p.grow) * (1 - p.grow); // ease-out
        p.root.scaling.setAll(Math.max(0.01, e * p.baseScale));
      }
      if (p.age > this.cfg.poolLife) {
        p.fade = Math.min(1, p.fade + dt / this.cfg.poolFade);
        p.mat.alpha = 0.85 * (1 - p.fade);
        if (p.fade >= 1) {
          p.root.dispose(true);
          this.pools.splice(i, 1);
        }
      }
    }
    // debris — ballistic flight, bounce, rest, sink
    const floor = this.floorY();
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const r = this.debris[i];
      r.age += dt;
      if (r.state === 'air') {
        r.vel.y -= this.cfg.gravity * dt;
        r.node.position.addInPlace(r.vel.scale(dt));
        r.node.rotation.x += r.angVel.x * dt;
        r.node.rotation.y += r.angVel.y * dt;
        r.node.rotation.z += r.angVel.z * dt;
        if (r.node.position.y <= floor + 0.12) {
          r.node.position.y = floor + 0.12;
          r.vel.y = -r.vel.y * 0.35;
          r.vel.x *= 0.6;
          r.vel.z *= 0.6;
          r.angVel.scaleInPlace(0.4);
          r.bounces++;
          r.onLand?.(r.node.position.clone());
          if (r.bounces >= 3 || r.vel.length() < 0.5) {
            r.state = 'rest';
            // the TTL clock runs from rest, not launch — but shatter chunks
            // keep their launch clock (their fade must not be postponed by
            // a bounce)
            if (r.life === undefined) r.age = 0;
          }
        }
      } else if (r.state === 'rest') {
        if (r.age > this.cfg.debrisTtl) r.state = 'sink';
      } else {
        r.node.position.y -= dt * 0.6;
        r.sink += dt * 0.6;
        if (r.sink > 0.9) {
          r.node.dispose(true);
          this.debris.splice(i, 1);
        }
      }
      // shatter chunks — fade + dispose at end of their short life
      if (r.life !== undefined) {
        if (r.age >= r.life) {
          r.fade = Math.min(1, (r.fade ?? 0) + dt / 0.3);
          for (const m of r.mats ?? []) m.alpha = Math.max(0, 1 - r.fade);
          if (r.fade >= 1) {
            r.node.dispose(true);
            for (const m of r.mats ?? []) m.dispose();
            this.debris.splice(i, 1);
          }
        }
      }
    }
  }

  dispose(): void {
    for (const b of this.bursts) b.ps.dispose();
    for (const p of this.pools) p.root.dispose(true);
    for (const d of this.debris) d.node.dispose(true);
    this.bursts = [];
    this.pools = [];
    this.debris = [];
    this.softTexture?.dispose();
  }
}
