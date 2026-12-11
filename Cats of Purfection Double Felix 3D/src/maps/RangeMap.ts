import {
  Color3,
  DirectionalLight,
  DynamicTexture,
  HemisphericLight,
  MeshBuilder,
  StandardMaterial,
  Scene,
  TransformNode,
  Vector3
} from '@babylonjs/core';
import { MapBase } from './MapBase';
import type { TeamId } from '../game/GameConfig';

/**
 * Shooting range / test sandbox (2026-12-04, user spec):
 *
 *   "we need a less annoying sandbox for testing all this... High Walls..
 *    Boxes.. Make/import a Truck/car... a Range and Target Dummies on set
 *    markers.. 10 20 30 40 50 60 and 70 meters.. two rows of them.. boxes to
 *    hide behind... an option for bots... target dummies should be enough..
 *    we blow them up and they respawn 2 seconds later.. like a shooting
 *    range.. make smaller targets so we can tune accuracy... boxes like
 *    stairs... a nice wall that we can shoot or take a screen shot in game
 *    with F12"
 *
 * Static by design: NO waves spawn here (the Game gates the spawner in
 * range mode) so the user can tune weapons without being swarmed. What the
 * map provides:
 *  - a long straight floor with a firing line (z=0) and a centre lane of
 *    distance plates (10..70 m),
 *  - TWO rows of target stations (x = ±14) at each distance — each with a
 *    painted distance backboard (the RangeTarget dummy itself is spawned
 *    by the Game at the station),
 *  - a big dark BACKDROP at the far end with the title painted on it —
 *    the clean wall the user wanted to shoot at / frame F12 screenshots
 *    against,
 *  - 12 m perimeter walls (high — no accidental map exits),
 *  - cover boxes and stair stacks (0.5 m steps — the climbable terrain for
 *    future stair climbing),
 *  - two procedural trucks (CC0-safe: built in code, no external asset).
 *
 * Every mesh is named `ra_*` so MapBase.dispose() (map hot-swap back to
 * the TestArena) frees exactly this map's geometry.
 */
export class RangeMap extends MapBase {
  /** Firing-line spawn (player): behind the line, aiming down the range. */
  readonly playerSpawn = new Vector3(0, 0, -12);
  /** Bot spawns sit behind the line too (the optional bots watch from
   *  the firing line — they never spawn ON the target lanes). */
  readonly teamSpawns = {
    red: new Vector3(-4, 0, -10),
    blue: new Vector3(4, 0, -14)
  };

  /** PvP mode teleports (same pads the bots watch from). */
  getTeamSpawns(): Record<TeamId, Vector3> {
    return this.teamSpawns;
  }

  /** Containment net: the range floor is 120 wide (x ±60) × 150 deep
   *  (z −20..130). */
  outOfBounds(p: Vector3): boolean {
    return Math.abs(p.x) > 62 || p.z < -22 || p.z > 132 || p.y < -5;
  }

  /** Target station positions (two rows × seven distances). */
  readonly stations: { x: number; z: number; distance: number }[] = [];

  constructor(scene: Scene) {
    super(scene, 'RangeMap');
    const distances = [10, 20, 30, 40, 50, 60, 70];
    for (const d of distances) {
      for (const x of [-14, 14]) {
        this.stations.push({ x, z: d, distance: d });
      }
    }
  }

  build(): void {
    this.buildLighting();
    this.buildFloor();
    this.buildPerimeter();
    this.buildBackdrop();
    this.buildStations();
    this.buildCentreLane();
    this.buildCover();
    this.buildTrucks();
  }

  // ---------------------------------------------------------------- lighting

  private buildLighting(): void {
    const hemi = new HemisphericLight('ra_hemi', new Vector3(0, 1, 0), this.scene);
    hemi.intensity = 0.5;
    hemi.groundColor = new Color3(0.1, 0.09, 0.08);

    const sun = new DirectionalLight('ra_sun', new Vector3(-0.4, -1, -0.3), this.scene);
    sun.intensity = 0.9;
    sun.position = new Vector3(30, 40, 20);
  }

  // ------------------------------------------------------------------- floor

  private buildFloor(): void {
    const floor = MeshBuilder.CreateGround('ra_ground', { width: 120, height: 150 }, this.scene);
    floor.position.set(0, 0, 55); // z runs -20 (behind firing line) .. +130
    const mat = new StandardMaterial('ra_groundMat', this.scene);
    const tex = this.makeGridTexture();
    tex.uScale = 12;
    tex.vScale = 15;
    mat.diffuseTexture = tex;
    mat.specularColor = new Color3(0.03, 0.03, 0.04);
    floor.material = mat;

    // firing line: a bright strip across the floor at z = 0
    const line = MeshBuilder.CreateGround('ra_fireLine', { width: 120, height: 0.5 }, this.scene);
    line.position.set(0, 0.01, 0);
    const lm = new StandardMaterial('ra_fireLineMat', this.scene);
    lm.diffuseColor = new Color3(0.9, 0.75, 0.2);
    lm.emissiveColor = new Color3(0.25, 0.2, 0.05);
    line.material = lm;
  }

  private makeGridTexture(): DynamicTexture {
    const res = 256;
    const dt = new DynamicTexture('ra_gridTex', { width: res, height: res }, this.scene, false);
    const ctx = dt.getContext();
    ctx.fillStyle = '#1b1e24';
    ctx.fillRect(0, 0, res, res);
    ctx.fillStyle = 'rgba(255,255,255,0.02)';
    ctx.fillRect(0, 0, res / 2, res / 2);
    ctx.fillRect(res / 2, res / 2, res / 2, res / 2);
    ctx.strokeStyle = '#2e3440';
    ctx.lineWidth = 3;
    ctx.strokeRect(0, 0, res, res);
    dt.update();
    return dt;
  }

  // -------------------------------------------------------------- perimeter

  private buildPerimeter(): void {
    const h = 12;
    const t = 1;
    const w = 120; // x -60..60
    const d = 150; // z -20..130
    const cy = 55; // floor centre z
    const mat = this.wallMat('#23262e');

    const defs: { pos: Vector3; size: Vector3 }[] = [
      { pos: new Vector3(0, h / 2, -20 - t / 2), size: new Vector3(w + 2 * t, h, t) },
      { pos: new Vector3(0, h / 2, 130 + t / 2), size: new Vector3(w + 2 * t, h, t) },
      { pos: new Vector3(-60 - t / 2, h / 2, cy), size: new Vector3(t, h, d) },
      { pos: new Vector3(60 + t / 2, h / 2, cy), size: new Vector3(t, h, d) }
    ];
    for (const dd of defs) {
      const wall = MeshBuilder.CreateBox('ra_wall', { width: dd.size.x, height: dd.size.y, depth: dd.size.z }, this.scene);
      wall.position = dd.pos;
      wall.material = mat;
      this.addBoxCollider(dd.pos, dd.size.scale(0.5));
    }
  }

  // --------------------------------------------------------------- backdrop

  /** The big painted wall at the far end — the wall the user wants to
   *  shoot at and frame screenshots with. Built as its own (taller,
   *  wider) slab standing in front of the far perimeter wall. */
  private buildBackdrop(): void {
    const w = 120;
    const h = 16;
    const wall = MeshBuilder.CreateBox('ra_backdrop', { width: w, height: h, depth: 0.8 }, this.scene);
    wall.position.set(0, h / 2, 124);

    const mat = new StandardMaterial('ra_backdropMat', this.scene);
    mat.diffuseTexture = this.makeBackdropTexture(w, h);
    mat.specularColor = new Color3(0, 0, 0);
    wall.material = mat;
    this.addBoxCollider(wall.position, new Vector3(w / 2, h / 2, 0.4));
  }

  private makeBackdropTexture(w: number, h: number): DynamicTexture {
    const res = 1024;
    const resH = Math.round(res * (h / w));
    const dt = new DynamicTexture('ra_backdropTex', { width: res, height: resH }, this.scene, false);
    const ctx = dt.getContext() as unknown as CanvasRenderingContext2D;
    const cw = res;
    const ch = resH;
    // dark matte panel with a subtle vignette
    ctx.fillStyle = '#15171c';
    ctx.fillRect(0, 0, cw, ch);
    const g = ctx.createRadialGradient(cw / 2, ch * 0.45, 60, cw / 2, ch * 0.45, cw * 0.7);
    g.addColorStop(0, 'rgba(70,80,100,0.28)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, cw, ch);
    // title block
    ctx.textAlign = 'center';
    ctx.fillStyle = '#e8ecf4';
    ctx.font = `bold ${Math.round(ch * 0.16)}px sans-serif`;
    ctx.fillText('CATS OF PURFECTION', cw / 2, ch * 0.42);
    ctx.fillStyle = '#8b95a8';
    ctx.font = `${Math.round(ch * 0.07)}px sans-serif`;
    ctx.fillText('S H O O T I N G   R A N G E', cw / 2, ch * 0.52);
    ctx.fillStyle = '#4a5261';
    ctx.font = `${Math.round(ch * 0.045)}px sans-serif`;
    ctx.fillText('10  ·  20  ·  30  ·  40  ·  50  ·  60  ·  70 M', cw / 2, ch * 0.60);
    // floor line
    ctx.fillStyle = '#2a2e37';
    ctx.fillRect(0, ch * 0.72, cw, Math.max(2, ch * 0.01));
    dt.update();
    return dt;
  }

  // --------------------------------------------------------------- stations

  /** Two rows of distance flags + floor pads. The backboards are GONE
   *  (they blocked the line of sight to farther targets). Instead: a
   *  small flag pole to the SIDE of each station with the distance
   *  painted on the flag. The RangeTarget dummy itself is spawned by
   *  the Game at the station. */
  private buildStations(): void {
    for (const s of this.stations) {
      // Distance flag: a thin pole with a small flag to the side (x ± 2.5
      // from the station centre) — visible from the firing line but does
      // NOT block the shooting lane.
      const flagX = s.x + (s.x > 0 ? 2.5 : -2.5);
      const pole = MeshBuilder.CreateCylinder('ra_flagPole', { height: 2.5, diameter: 0.08, tessellation: 8 }, this.scene);
      pole.position.set(flagX, 1.25, s.z);
      pole.material = this.wallMat('#555555');

      // Two planes back-to-back so the text reads correctly from both sides.
      // The player is at z=-12 looking +Z, so they see the -Z face.
      // A plane rotated PI around Y faces -Z but mirrors the texture, so we
      // pre-draw the text mirrored for that plane.
      const flagX2 = flagX + (s.x > 0 ? 0.6 : -0.6);
      const flagMatFront = new StandardMaterial('ra_flagMatF', this.scene);
      flagMatFront.diffuseTexture = this.makeFlagTexture(s.distance, false);
      flagMatFront.backFaceCulling = true;
      const flagMatBack = new StandardMaterial('ra_flagMatB', this.scene);
      flagMatBack.diffuseTexture = this.makeFlagTexture(s.distance, true);
      flagMatBack.backFaceCulling = true;

      // -Z facing (player side): rotated PI, pre-mirrored texture
      const flagPlayer = MeshBuilder.CreatePlane('ra_flagPlayer', { width: 1.2, height: 0.7 }, this.scene);
      flagPlayer.position.set(flagX2, 2.2, s.z - 0.03);
      flagPlayer.rotation.y = Math.PI;
      flagPlayer.material = flagMatBack;
      flagPlayer.isPickable = false;

      // +Z facing (far side): no rotation, normal texture
      const flagFar = MeshBuilder.CreatePlane('ra_flagFar', { width: 1.2, height: 0.7 }, this.scene);
      flagFar.position.set(flagX2, 2.2, s.z + 0.03);
      flagFar.material = flagMatFront;
      flagFar.isPickable = false;

      // Floor marker: a flat square plate (no curved edges to confuse
      // with a wall at low viewing angles).
      const pad = MeshBuilder.CreateGround('ra_pad', { width: 3.5, height: 3.5 }, this.scene);
      pad.position.set(s.x, 0.015, s.z);
      const pm = new StandardMaterial('ra_padMat', this.scene);
      pm.diffuseColor = new Color3(0.35, 0.38, 0.45);
      pm.emissiveColor = new Color3(0.05, 0.05, 0.07);
      pad.material = pm;
    }
  }

  /** Small painted flag: bright background with the distance number. */
  private makeFlagTexture(distance: number, mirror = false): DynamicTexture {
    const dt = new DynamicTexture(`ra_flagTex_${distance}${mirror ? '_m' : ''}`, { width: 128, height: 72 }, this.scene, false);
    const ctx = dt.getContext() as unknown as CanvasRenderingContext2D;
    // bright yellow-orange flag (high visibility)
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(0, 0, 128, 72);
    // border
    ctx.strokeStyle = '#1a1a1a';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, 124, 68);
    // distance number (mirrored for the -Z-facing plane so it reads
    // correctly after the PI rotation mirrors the texture)
    ctx.save();
    if (mirror) {
      ctx.translate(128, 0);
      ctx.scale(-1, 1);
    }
    ctx.fillStyle = '#1a1a1a';
    ctx.textAlign = 'center';
    ctx.font = 'bold 48px sans-serif';
    ctx.fillText(`${distance}m`, 64, 52);
    ctx.restore();
    dt.update();
    return dt;
  }

  // ----------------------------------------------------------- centre lane

  /** A centre stripe running the length of the range with a number plate
   *  at each distance — quick distance reference while walking it. */
  private buildCentreLane(): void {
    const stripe = MeshBuilder.CreateGround('ra_stripe', { width: 0.8, height: 70 }, this.scene);
    stripe.position.set(0, 0.012, 35);
    const sm = new StandardMaterial('ra_stripeMat', this.scene);
    sm.diffuseColor = new Color3(0.5, 0.55, 0.65);
    sm.emissiveColor = new Color3(0.06, 0.06, 0.08);
    stripe.material = sm;

    for (const d of [10, 20, 30, 40, 50, 60, 70]) {
      const plate = MeshBuilder.CreateGround('ra_plate', { width: 3, height: 2 }, this.scene);
      plate.position.set(0, 0.014, d);
      const mat = new StandardMaterial('ra_plateMat', this.scene);
      mat.diffuseTexture = ((): DynamicTexture => {
        const dt = new DynamicTexture(`ra_plateTex_${d}`, { width: 128, height: 64 }, this.scene, false);
        const ctx = dt.getContext() as unknown as CanvasRenderingContext2D;
        ctx.fillStyle = '#181b21';
        ctx.fillRect(0, 0, 128, 64);
        ctx.fillStyle = '#dfe5f0';
        ctx.textAlign = 'center';
        ctx.font = 'bold 44px sans-serif';
        ctx.fillText(String(d), 64, 46);
        dt.update();
        return dt;
      })();
      plate.material = mat;
    }
  }

  // ------------------------------------------------------------------ cover

  /** Cover boxes (hide behind) + stair stacks (0.5 m steps — the
   *  climbable terrain for when stair climbing lands). */
  private buildCover(): void {
    const boxMat = this.wallMat('#333845');
    const boxDefs: { pos: Vector3; size: Vector3 }[] = [
      // mid-field cover, off the target lanes and the centre lane
      { pos: new Vector3(-8, 0.9, 12), size: new Vector3(2.4, 1.8, 2.4) },
      { pos: new Vector3(8, 0.9, 18), size: new Vector3(2.4, 1.8, 2.4) },
      { pos: new Vector3(-20, 1.1, 28), size: new Vector3(3, 2.2, 3) },
      { pos: new Vector3(20, 1.1, 34), size: new Vector3(3, 2.2, 3) },
      { pos: new Vector3(-8, 0.9, 44), size: new Vector3(2.4, 1.8, 2.4) },
      { pos: new Vector3(8, 0.9, 52), size: new Vector3(2.4, 1.8, 2.4) },
      { pos: new Vector3(-22, 1.1, 58), size: new Vector3(3, 2.2, 3) },
      { pos: new Vector3(22, 1.1, 64), size: new Vector3(3, 2.2, 3) },
      // double-stack for a taller hide
      { pos: new Vector3(0, 0.75, 26), size: new Vector3(4, 1.5, 1.5) },
      { pos: new Vector3(0, 2.25, 26), size: new Vector3(4, 1.5, 1.5) }
    ];
    for (const d of boxDefs) {
      const b = MeshBuilder.CreateBox('ra_box', { width: d.size.x, height: d.size.y, depth: d.size.z }, this.scene);
      b.position = d.pos;
      b.material = boxMat;
      this.addBoxCollider(d.pos, d.size.scale(0.5));
    }

    // stair stacks: 5 steps × 0.5 m, ascending away from the lane
    const stairDefs: { x: number; z: number }[] = [
      { x: -30, z: 16 },
      { x: 30, z: 40 },
      { x: -30, z: 66 }
    ];
    const stairMat = this.wallMat('#3d4350');
    for (const s of stairDefs) {
      for (let i = 0; i < 5; i++) {
        const stepH = 0.5 * (i + 1);
        const step = MeshBuilder.CreateBox('ra_stair', { width: 3, height: 0.5, depth: 1 }, this.scene);
        step.position.set(s.x, stepH - 0.25, s.z + i * 1);
        step.material = stairMat;
        this.addBoxCollider(step.position, new Vector3(1.5, 0.25, 0.5));
      }
    }
  }

  // ----------------------------------------------------------------- trucks

  /** Procedural low-poly trucks (user: "make/import a truck/car" — built
   *  in code to stay CC0-clean; the same shapes work as big silhouettes on
   *  the range or as cover). One near the first stations (big silhouette
   *  target), one mid-range as cover. */
  private buildTrucks(): void {
    this.buildTruck(26, 14, 0);
    this.buildTruck(-26, 48, Math.PI / 2);
  }

  private buildTruck(x: number, z: number, yaw: number): void {
    const body = new StandardMaterial('ra_truckMat', this.scene);
    body.diffuseColor = new Color3(0.45, 0.48, 0.55);
    body.specularColor = new Color3(0.1, 0.1, 0.12);
    const dark = new StandardMaterial('ra_truckDark', this.scene);
    dark.diffuseColor = new Color3(0.12, 0.12, 0.14);

    // TransformNode parent: invisible by nature (a hidden BOX parent would
    // suppress its children's rendering through the isEnabled hierarchy).
    const root = new TransformNode('ra_truck', this.scene);

    const parts: { name: string; pos: [number, number, number]; size: [number, number, number]; mat: StandardMaterial }[] = [
      // chassis
      { name: 'ra_truckChassis', pos: [0, 0.75, 0], size: [2.6, 0.5, 5.6], mat: dark },
      // cab
      { name: 'ra_truckCab', pos: [0, 1.6, -1.4], size: [2.4, 1.5, 2.0], mat: body },
      // cab glass
      { name: 'ra_truckGlass', pos: [0, 1.8, -2.28], size: [2.2, 0.9, 0.12], mat: dark },
      // hood
      { name: 'ra_truckHood', pos: [0, 1.15, -0.1], size: [2.3, 0.5, 1.2], mat: body },
      // bed
      { name: 'ra_truckBed', pos: [0, 1.35, 1.6], size: [2.4, 1.2, 2.6], mat: body },
      // wheels
      { name: 'ra_truckW1', pos: [-1.15, 0.45, -1.5], size: [0.35, 0.9, 0.9], mat: dark },
      { name: 'ra_truckW2', pos: [1.15, 0.45, -1.5], size: [0.35, 0.9, 0.9], mat: dark },
      { name: 'ra_truckW3', pos: [-1.15, 0.45, 1.6], size: [0.35, 0.9, 0.9], mat: dark },
      { name: 'ra_truckW4', pos: [1.15, 0.45, 1.6], size: [0.35, 0.9, 0.9], mat: dark }
    ];
    for (const p of parts) {
      const m = MeshBuilder.CreateBox(p.name, { width: p.size[0], height: p.size[1], depth: p.size[2] }, this.scene);
      m.position.set(p.pos[0], p.pos[1], p.pos[2]);
      m.material = p.mat;
      m.parent = root;
    }
    root.position.set(x, 0, z);
    root.rotation.y = yaw;
    // one collider for the whole truck (arcade)
    const c = new Vector3(x, 1.4, z);
    const hw = new Vector3(1.6, 1.4, 3.1);
    hw.x += Math.abs(Math.sin(yaw)) * 1.4;
    hw.z += Math.abs(Math.cos(yaw)) * 1.4;
    this.addBoxCollider(c, hw);
  }

  private wallMat(hex: string): StandardMaterial {
    const m = new StandardMaterial('ra_wallMat', this.scene);
    const c = new Color3(parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255);
    m.diffuseColor = c;
    m.specularColor = new Color3(0.04, 0.04, 0.05);
    return m;
  }
}
