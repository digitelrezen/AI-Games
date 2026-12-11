import { Scene, StandardMaterial, Color3, Vector3, MeshBuilder, Mesh, PointLight, DirectionalLight, SceneLoader, AssetContainer, AbstractMesh } from '@babylonjs/core';
import { GLTFFileLoader } from '@babylonjs/loaders';
import { buildSwitchbackTower } from './SwitchbackTower';
new GLTFFileLoader(); // register .glb support
import type { EventBus } from '../events/EventBus';
import { MapBase, ColliderBox } from './MapBase';
import type { TeamId } from '../game/GameConfig';
import { DoorEntity } from './DoorEntity';
import { InteractablePanel } from './InteractablePanel';
import { PickupEntity } from './PickupEntity';
import { Zipline } from './Zipline';

/**
 * 3-Story Training Map.
 *
 * Building: 16m (x) x 12m (z), centered at origin. 3 floors, FH=3.5m.
 *
 * STAIRWELLS (interior, enclosed):
 *   West: NW corner, x[-8..-5] z[-6..-2] (3m x 4m)
 *   East: SE corner, x[5..8]  z[2..6]   (3m x 4m)
 *   Each has a door opening in the inner wall (x=-5 / x=+5).
 *   Stairs run from the door toward the building corner, going UP.
 *   Floor slabs simply don't cover the stairwell footprint.
 *
 * EXTERIOR: main door (south), windows with fire-escape platforms,
 *            ziplines from roof.
 * INTERIOR: elevator (center), panels, grenade pickups.
 */
export class TrainingMap extends MapBase {
  readonly doors: DoorEntity[] = [];
  readonly panels: InteractablePanel[] = [];
  readonly pickups: PickupEntity[] = [];
  readonly ziplines: Zipline[] = [];

  private elevPlatform: Mesh | null = null;
  private elevY = 0;
  private elevTarget = 0;
  private elevMoving = false;
  private elevStop = 0;

  private static readonly W = 16;
  private static readonly D = 12;
  private static readonly FH = 3.5;
  private static readonly T = 0.3;
  // Stairwell dimensions
  private static readonly SW_W = 3;  // stairwell width
  private static readonly SW_D = 4;  // stairwell depth
  private static readonly STEP_RISE = 0.5;  // 0.5m per step
  private static readonly STEP_RUN = 0.35;  // 0.35m per step
  private static readonly STEPS = 7;        // 7 steps per flight
  private static readonly STAIR_W = 2.0;   // stair width

  private eventBus: EventBus;
  private player: import('../entities/player/PlayerController').PlayerController | null = null;

  setPlayer(p: import('../entities/player/PlayerController').PlayerController): void {
    this.player = p;
  }

  constructor(scene: Scene, eventBus: EventBus) {
    super(scene, 'training');
    this.eventBus = eventBus;
  }

  async build(): Promise<void> {
    this.ground();
    this.building();
    await this.stairwells();
    this.switchback();
    this.elevator();
    this.ziplines2();
    this.pickups2();
    this.panels2();
    this.doors2();
    this.lights();
    this.perimeter();
    this.windowPlatforms();
  }

  get playerSpawn(): Vector3 { return new Vector3(0, 0, 14); }
  getTeamSpawns(): Record<TeamId, Vector3> {
    return { red: new Vector3(-6, 0, 14), blue: new Vector3(6, 0, 14) };
  }
  outOfBounds(p: Vector3): boolean {
    // y ceiling: the switchback TOWER legitimately reaches 21 m (summit pad)
    // + eye height — 12 (pre-tower) OOB-kicked climbers back to spawn.
    // Horizontal bounds still catch wall escapes; nothing else flies.
    return Math.abs(p.x) > 20 || Math.abs(p.z) > 20 || p.y > 26;
  }

  update(dt: number): void {
    for (const p of this.pickups) p.update(dt);
    if (this.player) for (const z of this.ziplines) z.update(dt, this.player);
    if (this.elevPlatform && this.elevMoving) {
      const dir = this.elevTarget > this.elevY ? 1 : -1;
      this.elevY += dir * 1.0 * dt;
      if (this.elevStop > 0.1 && ((dir > 0 && this.elevY >= this.elevStop) || (dir < 0 && this.elevY <= this.elevStop))) {
        this.elevY = this.elevStop; this.elevStop = 0; this.elevMoving = false;
        this.elevPlatform.position.y = this.elevY + 0.12; return;
      }
      if ((dir > 0 && this.elevY >= this.elevTarget) || (dir < 0 && this.elevY <= this.elevTarget)) {
        this.elevY = this.elevTarget; this.elevMoving = false;
      }
      this.elevPlatform.position.y = this.elevY + 0.12;
      if (this.player) {
        if (Math.abs(this.player.position.x) < 1.2 && Math.abs(this.player.position.z) < 1.2)
          this.player.position.y = this.elevY + 0.25 + this.player.eyeHeight();
      }
    }
  }

  tryElevator(pos: Vector3): boolean {
    if (Math.abs(pos.x) > 2.5 || Math.abs(pos.z) > 2.5) return false;
    const FH = TrainingMap.FH;
    const y = this.elevY;
    if (y < 0.5) { this.elevTarget = FH; this.elevStop = FH; this.elevMoving = true; }
    else if (Math.abs(y - FH) < 0.5) { this.elevTarget = FH * 2; this.elevStop = 0; this.elevMoving = true; }
    else if (y > FH * 1.5) { this.elevTarget = 0; this.elevStop = FH; this.elevMoving = true; }
    else return false;
    return true;
  }

  dispose(): void {
    for (const d of this.doors) d.dispose();
    for (const p of this.pickups) p.dispose();
    for (const z of this.ziplines) z.dispose();
    if (this.elevPlatform) this.elevPlatform.dispose();
    // Sweeping OUR OWN meshes: MapBase.dispose's name-prefix filter knows
    // arena/range names only — tr_*/sb_* geometry (incl. the switchback
    // tower) leaked as ghosts on every hot-swap until 2026-12-11. Only one
    // map is live at a time, so prefix-sweeping here is exact.
    const deadMats = new Set<StandardMaterial>();
    for (const m of [...this.scene.meshes]) {
      if (!(m.name.startsWith('tr_') || m.name.startsWith('sb_'))) continue;
      const mat = m.material as StandardMaterial | null;
      if (mat && !deadMats.has(mat)) {
        deadMats.add(mat);
        mat.dispose();
      }
      m.dispose(false, true);
    }
    for (const l of [...this.scene.lights]) {
      if (l.name.startsWith('tr_')) l.dispose();
    }
    this.colliders.length = 0;
  }

  // ─── helpers ──────────────────────────────────────────────────────
  // DISTINCT BRIGHT COLORS so every element type is instantly identifiable
  private mat(c: [number,number,number], em?: [number,number,number]): StandardMaterial {
    const m = new StandardMaterial('tr_' + Math.random().toString(36).slice(2,7), this.scene);
    m.diffuseColor = new Color3(...c);
    m.emissiveColor = em ? new Color3(...em) : new Color3(0.02,0.02,0.03);
    m.specularColor = new Color3(0.15,0.15,0.15);
    return m;
  }
  // Pre-made distinct materials
  private matFloor(): StandardMaterial { return this.mat([0.0, 1.0, 0.0], [0.0, 0.3, 0.0]); }      // BRIGHT GREEN = floor
  private matRoof(): StandardMaterial { return this.mat([0.0, 1.0, 0.5], [0.0, 0.3, 0.15]); }     // CYAN-GREEN = roof
  private matWall(): StandardMaterial { return this.mat([1.0, 0.0, 0.0], [0.2, 0.0, 0.0]); }      // BRIGHT RED = exterior wall
  private matStairWall(): StandardMaterial { return this.mat([1.0, 0.0, 1.0], [0.2, 0.0, 0.2]); } // BRIGHT PINK = stairwell wall
  private matStair(): StandardMaterial { return this.mat([0.0, 0.0, 1.0], [0.0, 0.0, 0.3]); }     // BRIGHT BLUE = stairs
  private matDoor(): StandardMaterial { return this.mat([1.0, 1.0, 0.0], [0.3, 0.3, 0.0]); }      // BRIGHT YELLOW = door
  private matElev(): StandardMaterial { return this.mat([0.5, 0.0, 1.0], [0.15, 0.0, 0.3]); }     // BRIGHT PURPLE = elevator
  private matPlat(): StandardMaterial { return this.mat([0.0, 1.0, 1.0], [0.0, 0.3, 0.3]); }      // CYAN = window platform
  private matPerim(): StandardMaterial { return this.mat([0.5, 0.5, 0.5], [0.1, 0.1, 0.1]); }     // GREY = perimeter
  private box(x:number,y:number,z:number,w:number,h:number,d:number,mat:StandardMaterial,id:string):void {
    const m = MeshBuilder.CreateBox(id, {width:w,height:h,depth:d}, this.scene);
    m.position.set(x,y,z); m.material = mat; m.isPickable = false;
    this.addBoxCollider(new Vector3(x,y,z), new Vector3(w/2,h/2,d/2));
  }

  // ─── GROUND ───────────────────────────────────────────────────────
  private ground(): void {
    const g = MeshBuilder.CreateGround('tr_ground', {width:40,height:40}, this.scene);
    g.material = this.matPerim(); g.isPickable = false;
  }

  // ─── BUILDING (solid floors, walls with windows) ──────────────────
  /**
   * Floor slabs: full 16x12 rectangle with the stairwell footprint removed.
   * West stairwell: x[-8..-5] z[-6..-2] → floor = south strip + east strip
   * East stairwell:  x[5..8]  z[2..6]   → floor = north strip + west strip
   *
   * For 2nd floor (y=FH):
   *   South strip: x[-8..8], z[-2..6]  → 16 x 8m
   *   East strip:  x[-5..8], z[-6..-2] → 13 x 4m
   *   (These two cover everything EXCEPT the stairwell areas)
   *   Wait — that doesn't work for BOTH stairwells. Let me think...
   *
   * Actually: the two stairwells are in OPPOSITE corners.
   *   West stairwell: x[-8..-5], z[-6..-2] (NW)
   *   East stairwell:  x[5..8],  z[2..6]   (SE)
   *
   * The floor needs to exclude BOTH areas. I'll use 3 strips:
   *   Strip 1 (south): x[-8..8], z[2..6] → but east stair is here!
   *
   * OK let me just do it properly with a grid approach:
   *   The building is 16x12. Two 3x4 holes in opposite corners.
   *   I'll divide the floor into regions that avoid both holes:
   *
   *   Zone A: x[-8..-5], z[-2..6]  (3 x 8)  — west of east stair, south of west stair
   *   Zone B: x[-5..5], z[-6..6]  (10 x 12) — middle column, full depth
   *   Zone C: x[5..8], z[-6..2]   (3 x 8)  — east of west stair, north of east stair
   *
   * That's 3 boxes that cover the full floor minus both stairwells!
   */
  private building(): void {
    const W = TrainingMap.W, D = TrainingMap.D, FH = TrainingMap.FH, T = TrainingMap.T;
    const HW = W/2, HD = D/2;
    const wallMat = this.matWall();
    const floorMat = this.matFloor();
    const T2 = T/2;

    // ── FLOOR SLABS (2nd floor at y=FH, roof at y=2*FH) ──
    // Three strips that avoid both stairwell corners:
    //   Zone A: x[-8..-5], z[-2..6]  → center=(-6.5, 2), size=(3, 8)
    //   Zone B: x[-5..5],  z[-6..6]  → center=(0, 0),   size=(10, 12)
    //   Zone C: x[5..8],   z[-6..2]  → center=(6.5, -2), size=(3, 8)
    for (const yBase of [FH, FH * 2]) {
      const y = yBase + T2;
      this.box(-6.5, y, 2,   3,  T, 8,  floorMat, 'fA_' + yBase);
      this.box(0,    y, 0,   10, T, 12, floorMat, 'fB_' + yBase);
      this.box(6.5,  y, -2,  3,  T, 8,  floorMat, 'fC_' + yBase);
    }

    // ── WALLS (with window openings) ──
    // Each wall has 2 windows per floor. 3.5m floor height.
    // Window: 1.2m wide, 1.4m tall, sill at 0.8m from floor below.
    for (let fl = 0; fl < 2; fl++) {
      const yB = fl * FH;
      this.wallNorth(yB, FH, T, wallMat, 'n' + fl);
      this.wallSouth(yB, FH, T, wallMat, 's' + fl, fl === 0);
      this.wallWest(yB, FH, T, wallMat, 'w' + fl);
      this.wallEast(yB, FH, T, wallMat, 'e' + fl);
    }
  }

  /** North wall (z=-HD): 2 windows at x=-2, x=3. No stair openings (stairwell is enclosed). */
  private wallNorth(yB: number, h: number, t: number, mat: StandardMaterial, id: string): void {
    const HD = TrainingMap.D / 2;
    // Segments between/around windows
    this.box((-8 + -2.6) / 2, yB + h/2, -HD, 5.4, h, t, mat, id + '_s1');
    this.box((-1.4 + 2.4) / 2, yB + h/2, -HD, 3.8, h, t, mat, id + '_s2');
    this.box((3.6 + 8) / 2, yB + h/2, -HD, 4.4, h, t, mat, id + '_s3');
    // Window sills + headers
    for (const wc of [-2, 3]) {
      this.box(wc, yB + 0.4, -HD, 1.2, 0.8, t, mat, id + '_wb');
      const ah = h - 0.8 - 1.4;
      if (ah > 0.01) this.box(wc, yB + 2.2 + ah/2, -HD, 1.2, ah, t, mat, id + '_wt');
    }
  }

  /** South wall (z=+HD): main door (ground) + 2 windows. */
  private wallSouth(yB: number, h: number, t: number, mat: StandardMaterial, id: string, isGround: boolean): void {
    const HD = TrainingMap.D / 2;
    if (isGround) {
      // Segments: [-8..-2.6], win[-2.6..-1.4], seg[-1.4..-0.5], DOOR[-0.5..0.5], seg[0.5..2.4], win[2.4..3.6], seg[3.6..8]
      this.box((-8 + -2.6) / 2, yB + h/2, HD, 5.4, h, t, mat, id + '_s1');
      this.box((-1.4 + -0.5) / 2, yB + h/2, HD, 0.9, h, t, mat, id + '_s2');
      this.box((0.5 + 2.4) / 2, yB + h/2, HD, 1.9, h, t, mat, id + '_s3');
      this.box((3.6 + 8) / 2, yB + h/2, HD, 4.4, h, t, mat, id + '_s4');
      // Above door (2.2m tall)
      const ah = h - 2.2;
      if (ah > 0.01) this.box(0, yB + 2.2 + ah/2, HD, 1.0, ah, t, mat, id + '_dt');
      // Window sills/headers
      for (const wc of [-2, 3]) {
        this.box(wc, yB + 0.4, HD, 1.2, 0.8, t, mat, id + '_wb');
        const wh = h - 0.8 - 1.4;
        if (wh > 0.01) this.box(wc, yB + 2.2 + wh/2, HD, 1.2, wh, t, mat, id + '_wt');
      }
    } else {
      // Upper floors: 2 windows only
      this.box((-8 + -2.6) / 2, yB + h/2, HD, 5.4, h, t, mat, id + '_s1');
      this.box((-1.4 + 2.4) / 2, yB + h/2, HD, 3.8, h, t, mat, id + '_s2');
      this.box((3.6 + 8) / 2, yB + h/2, HD, 4.4, h, t, mat, id + '_s3');
      for (const wc of [-2, 3]) {
        this.box(wc, yB + 0.4, HD, 1.2, 0.8, t, mat, id + '_wb');
        const ah = h - 0.8 - 1.4;
        if (ah > 0.01) this.box(wc, yB + 2.2 + ah/2, HD, 1.2, ah, t, mat, id + '_wt');
      }
    }
  }

  /** West wall (x=-HW): 2 windows at z=-3, z=2. */
  private wallWest(yB: number, h: number, t: number, mat: StandardMaterial, id: string): void {
    const HW = TrainingMap.W / 2;
    this.box(-HW, yB + h/2, (-6 + -3.6) / 2, t, h, 2.4, mat, id + '_s1');
    this.box(-HW, yB + h/2, (-2.4 + 1.4) / 2, t, h, 3.8, mat, id + '_s2');
    this.box(-HW, yB + h/2, (2.6 + 6) / 2, t, h, 3.4, mat, id + '_s3');
    for (const wz of [-3, 2]) {
      this.box(-HW, yB + 0.4, wz, t, 0.8, 1.2, mat, id + '_wb');
      const ah = h - 0.8 - 1.4;
      if (ah > 0.01) this.box(-HW, yB + 2.2 + ah/2, wz, t, ah, 1.2, mat, id + '_wt');
    }
  }

  /** East wall (x=+HW): 2 windows at z=-3, z=-1. */
  private wallEast(yB: number, h: number, t: number, mat: StandardMaterial, id: string): void {
    const HW = TrainingMap.W / 2;
    this.box(HW, yB + h/2, (-6 + -3.6) / 2, t, h, 2.4, mat, id + '_s1');
    this.box(HW, yB + h/2, (-2.4 + -1.6) / 2, t, h, 0.8, mat, id + '_s2');
    this.box(HW, yB + h/2, (-0.4 + 6) / 2, t, h, 6.4, mat, id + '_s3');
    for (const wz of [-3, -1]) {
      this.box(HW, yB + 0.4, wz, t, 0.8, 1.2, mat, id + '_wb');
      const ah = h - 0.8 - 1.4;
      if (ah > 0.01) this.box(HW, yB + 2.2 + ah/2, wz, t, ah, 1.2, mat, id + '_wt');
    }
  }

  // ─── STAIRWELLS (interior, enclosed, with door openings) ──────────
  /**
   * West stairwell: x[-8..-5], z[-6..-2] (NW corner)
   *   - Enclosed by: building wall x=-8, building wall z=-6,
   *                  interior wall x=-5 (has door), interior wall z=-2 (solid)
   *   - Door opening in x=-5 wall: 1.2m wide, 2.2m tall, centered at z=-4
   *   - Stairs: 7 steps, run from z=-3 (door side) toward z=-6 (back)
   *   - Player enters from room (x > -5), walks through door into stairwell,
   *     faces -z direction, climbs stairs.
   *
   * East stairwell: x[5..8], z[2..6] (SE corner) — mirror
   */
  private async stairwells(): Promise<void> {
    const FH = TrainingMap.FH, T = TrainingMap.T;
    const HW = TrainingMap.W / 2, HD = TrainingMap.D / 2;
    const RISE = TrainingMap.STEP_RISE;
    const RUN = TrainingMap.STEP_RUN;
    const STEPS = TrainingMap.STEPS;
    const SW = TrainingMap.STAIR_W;
    const wallMat = this.matStairWall();
    const stairMat = this.matStair();

    // GLB disabled — the model's internal geometry (handrail, balusters)
    // doesn't align with arbitrary collision box placement. Use box stairs only.
    const stairMesh: AbstractMesh | null = null;

    // ═══ WEST STAIRWELL: x[-8..-5], z[-6..-2] ═══
    const wxMid = (-8 + -5) / 2; // -6.5
    const wzMid = (-6 + -2) / 2; // -4

    // Interior wall x=-5 (separates stairwell from room): door at south end
    // Only on ground floor (fl<1) so player can exit onto 2F from the landing
    // Door: 1.2m wide centered at z=-2.5, 2.2m tall from floor
    // Wall segments: z[-6..-3.1] (north of door), header z[-3.1..-2] (above door)
    for (let fl = 0; fl < 1; fl++) {
      const yB = fl * FH;
      // North wall segment (z from -6 to -3.1)
      this.box(-5, yB + FH/2, (-6 + -3.1) / 2, T, FH, 2.9, wallMat, 'wsd_l' + fl);
      // Header above door (z from -3.1 to -2, above 2.2m)
      const ah = FH - 2.2;
      if (ah > 0.01) this.box(-5, yB + 2.2 + ah/2, (-3.1 + -2) / 2, T, ah, 1.1, wallMat, 'wsd_t' + fl);
    }

    // Interior wall z=-2 (solid, south side of stairwell) — ground floor only
    for (let fl = 0; fl < 1; fl++) {
      this.box(wxMid, fl * FH + FH/2, -2, 3, FH, T, wallMat, 'wss_' + fl);
    }

    // Stairs: 7 steps from z=-3 toward z=-6, going UP
    // Centered so east edge aligns with door wall (x=-5): center = -6.0
    const stairX = -5 - SW / 2; // -5 - 1.0 = -6.0
    // Step i: z = -3 - i*RUN, top y = baseY + (i+1)*RISE
    for (let fl = 0; fl < 2; fl++) {
      const baseY = fl * FH;
      for (let i = 0; i < STEPS; i++) {
        const z = -3 - i * RUN;
        const y = baseY + (i + 1) * RISE;
        this.box(stairX, y - RISE/2, z, SW, RISE, RUN, stairMat, 'ws_s' + fl + '_' + i);
      }
      // Landing: fits between last step back edge and wall inner face
      // Last step back: z = -3 - 6*RUN - RUN/2 = -5.275
      // Wall inner face: z = -6 + T/2 = -5.85
      // Available: 0.575m → use 0.5m landing
      const lastStepBack = -3 - (STEPS - 1) * RUN - RUN / 2;
      const wallInner = -HD + T / 2;
      const landDepth = Math.min(0.5, wallInner - lastStepBack - 0.05);
      const landZ = lastStepBack - landDepth / 2;
      this.box(stairX, baseY + STEPS * RISE - 0.05, landZ, SW + 0.4, 0.1, landDepth, stairMat, 'ws_l' + fl);
    }
    // Floor platforms in the stairwell at each level (so the player has ground to stand on)
    const swFloorMat = this.matFloor();
    for (let fl = 0; fl < 3; fl++) {
      const y = fl * FH;
      // 3m x 4m platform, top surface at floor level
      this.box(wxMid, y - 0.15, wzMid, 2.8, 0.3, 3.8, swFloorMat, 'ws_f' + fl);
    }

    // ═══ EAST STAIRWELL: x[5..8], z[2..6] ═══
    const exMid = (5 + 8) / 2; // 6.5
    const ezMid = (2 + 6) / 2; // 4

    // Interior wall x=5 (separates stairwell from room): door at north end
    // Only on ground floor (fl<1) so player can exit onto 2F from the landing
    // Wall segments: z[3.1..6] (south of door), header z[2..3.1] (above door)
    for (let fl = 0; fl < 1; fl++) {
      const yB = fl * FH;
      // South wall segment (z from 3.1 to 6)
      this.box(5, yB + FH/2, (3.1 + 6) / 2, T, FH, 2.9, wallMat, 'esd_r' + fl);
      // Header above door (z from 2 to 3.1, above 2.2m)
      const ah = FH - 2.2;
      if (ah > 0.01) this.box(5, yB + 2.2 + ah/2, (2 + 3.1) / 2, T, ah, 1.1, wallMat, 'esd_t' + fl);
    }

    // Interior wall z=2 (solid, north side of stairwell) — ground floor only
    for (let fl = 0; fl < 1; fl++) {
      this.box(exMid, fl * FH + FH/2, 2, 3, FH, T, wallMat, 'ess_' + fl);
    }

    // Stairs: 7 steps from z=3 toward z=6, going UP
    // Centered so west edge aligns with door wall (x=5): center = 6.0
    const eastStairX = 5 + SW / 2; // 5 + 1.0 = 6.0
    for (let fl = 0; fl < 2; fl++) {
      const baseY = fl * FH;
      for (let i = 0; i < STEPS; i++) {
        const z = 3 + i * RUN;
        const y = baseY + (i + 1) * RISE;
        this.box(eastStairX, y - RISE/2, z, SW, RISE, RUN, stairMat, 'es_s' + fl + '_' + i);
      }
      // Landing: fits between last step back edge and wall inner face
      const lastStepBack = 3 + (STEPS - 1) * RUN + RUN / 2;
      const wallInner = HD - T / 2;
      const landDepth = Math.min(0.5, wallInner - lastStepBack - 0.05);
      const landZ = lastStepBack + landDepth / 2;
      this.box(eastStairX, baseY + STEPS * RISE - 0.05, landZ, SW + 0.4, 0.1, landDepth, stairMat, 'es_l' + fl);
    }
    // Floor platforms in the stairwell at each level
    const swFloorMat2 = this.matFloor();
    for (let fl = 0; fl < 3; fl++) {
      const y = fl * FH;
      this.box(exMid, y - 0.15, ezMid, 2.8, 0.3, 3.8, swFloorMat2, 'es_f' + fl);
    }
  }

  // ─── SWITCHBACK TOWER (exterior, open — east yard) ────────────────
  /**
   * SIX-LEVEL switchback tower (raised 2026-12-11 from the verified
   * U-turn test; STAIRWELL_FAILURE.md lesson: OPEN exterior structure,
   * no enclosing walls, no ceiling penetration). The U-turn module
   * (flight A → 180° landing → reversed flight B → deck = +7.0 m =
   * TWO levels at FH 3.5) is STACKED 3× → summit pad at 21.0 m.
   *
   * Per module m (base B = m*7.0; identical lanes/footprints at every
   * level — the tower is a vertical spiral, one continuous route):
   *   Flight A: lane x[10..12], ENTER from z>2.95 walking -z; 7 steps
   *             bottom z=2.775 (top B+0.5) → top z=0.675 (top B+3.5),
   *             flush against the landing front edge
   *   Landing:  x[10..14.4] z[-2..0.5], top B+3.5 — turn-around (180°)
   *   Flight B: lane x[12.4..14.4], climbs +z back past flight A's
   *             z-band in the ADJACENT lane: z=0.675 (top B+4.0) →
   *             z=2.775 (top B+7.0)
   *   Deck:     x[10..14.4] z[2.95..5.35], top B+7.0 — summit module
   *             gets a wider lookout pad x[9..15.5] z[2.95..7.95]
   *
   * Level-to-level link: on deck m (top B+7) walk -z onto module m+1's
   * flight A bottom step (top B+7.5). Every transition is a single
   * 0.5 m auto-step; every platform is a solid walkable slab.
   *
   * Step boxes use the same solid-box + auto-step climbing as the
   * interior stairwells (collision closure via this.box()'s ColliderBox).
   */
  private switchback(): void {
    // Shared builder (src/maps/SwitchbackTower.ts) — the SAME tower now
    // lives on the StaircaseMap too (tower-only rebuild, 2026-12-11).
    buildSwitchbackTower(
      this.scene,
      (cx, cy, cz, hw, hh, hd) => this.addBoxCollider(new Vector3(cx, cy, cz), new Vector3(hw, hh, hd)),
    );
  }

  // ─── ELEVATOR ─────────────────────────────────────────────────────
  private elevator(): void {
    const FH = TrainingMap.FH;
    const mat = this.matElev();
    this.elevPlatform = MeshBuilder.CreateBox('tr_elev', {width:2, height:0.25, depth:2}, this.scene);
    this.elevPlatform.position.set(0, 0.12, 0);
    this.elevPlatform.material = mat;
    this.elevPlatform.isPickable = false;
    const tmat = this.matPerim();
    for (const [ox, oz] of [[-0.9,-0.9],[0.9,-0.9],[-0.9,0.9],[0.9,0.9]]) {
      const tr = MeshBuilder.CreateBox('tr_et', {width:0.1, height:FH*2, depth:0.1}, this.scene);
      tr.position.set(ox, FH, oz); tr.material = tmat; tr.isPickable = false;
    }
    const sign = MeshBuilder.CreateBox('tr_es', {width:1.2, height:0.3, depth:0.05}, this.scene);
    sign.position.set(0, 2.5, 1.1);
    sign.material = this.mat([0.1, 0.7, 0.3], [0.05, 0.5, 0.2]);
    sign.isPickable = false;
  }

  // ─── ZIPLINES (roof to ground, outside) ────────────────────────────
  private ziplines2(): void {
    const FH = TrainingMap.FH;
    this.ziplines.push(new Zipline(this.scene, this.eventBus,
      new Vector3(0, 2*FH + 0.5, 5.5), new Vector3(0, 0.5, 14)));
    this.ziplines.push(new Zipline(this.scene, this.eventBus,
      new Vector3(7.5, 2*FH + 0.5, 0), new Vector3(12, 0.5, 5)));
  }

  // ─── PICKUPS ──────────────────────────────────────────────────────
  private pickups2(): void {
    const FH = TrainingMap.FH;
    const pos: [number,number,number][] = [
      [3, 0.5, 10], [-3, 0.5, 10],
      [0, FH + 0.5, 0], [4, FH + 0.5, -2],
      [0, 2*FH + 0.5, 0], [-4, 2*FH + 0.5, 2],
    ];
    for (const [x, y, z] of pos) this.pickups.push(new PickupEntity(this.scene, this.eventBus, new Vector3(x, y, z)));
  }

  // ─── PANELS ───────────────────────────────────────────────────────
  private panels2(): void {
    const FH = TrainingMap.FH;
    const pos: [number,number,number][] = [
      [7.5, 1.5, 3], [-7.5, FH + 1.5, -3], [3, 2*FH + 0.5, -5.5],
    ];
    for (const [x, y, z] of pos) this.panels.push(new InteractablePanel(this.scene, this.eventBus, new Vector3(x, y, z), 0));
  }

  // ─── DOORS ─────────────────────────────────────────────────────────
  private doors2(): void {
    const FH = TrainingMap.FH, HD = TrainingMap.D / 2;
    this.doors.push(new DoorEntity(this.scene, this.eventBus,
      new Vector3(-0.5, 0, HD - 0.1), new Vector3(0, 0, 1), Math.PI / 2, 'door_main'));
    this.doors.push(new DoorEntity(this.scene, this.eventBus,
      new Vector3(-5.5, 0, -2.5), new Vector3(-1, 0, 0), Math.PI / 2, 'door_sw'));
    this.doors.push(new DoorEntity(this.scene, this.eventBus,
      new Vector3(-0.5, 2*FH, HD - 0.1), new Vector3(0, 0, 1), Math.PI / 2, 'door_roof'));
  }

  // ─── LIGHTS ────────────────────────────────────────────────────────
  private lights(): void {
    const FH = TrainingMap.FH;
    const mk = (y: number, id: string, i = 0.8) => {
      const l = new PointLight(id, new Vector3(0, y, 0), this.scene);
      l.intensity = i; l.diffuse = new Color3(1, 0.95, 0.85); l.range = 14;
    };
    mk(FH - 0.3, 'tr_lg');
    mk(FH * 2 - 0.3, 'tr_l2');
    mk(FH * 2 + 1, 'tr_lr', 0.5);
    const fl = new DirectionalLight('tr_fl', new Vector3(-1, -3, 1), this.scene);
    fl.intensity = 0.6; fl.diffuse = new Color3(0.9, 0.92, 1);
  }

  // ─── PERIMETER ─────────────────────────────────────────────────────
  private perimeter(): void {
    const mat = this.matPerim(), H = 3, T = 0.3, S = 20;
    this.box(0, H/2, -S, S*2, H, T, mat, 'pN');
    this.box(0, H/2, S, S*2, H, T, mat, 'pS');
    this.box(-S, H/2, 0, T, H, S*2, mat, 'pW');
    this.box(S, H/2, 0, T, H, S*2, mat, 'pE');
  }

  // ─── WINDOW PLATFORMS (exterior fire-escape ledges) ────────────────
  private windowPlatforms(): void {
    const FH = TrainingMap.FH, T = TrainingMap.T;
    const HW = TrainingMap.W / 2, HD = TrainingMap.D / 2;
    const mat = this.matPlat();
    const pw = 1.2, pd = 0.6, ph = 0.12;
    const sill = 0.8;

    // Ground floor (sill at y=0.8)
    for (const x of [-2, 3]) {
      this.box(x, sill - ph/2, -HD - pd/2 + T/2, pw, ph, pd, mat, 'wp_n_g' + x);
      this.box(x, sill - ph/2, HD + pd/2 - T/2, pw, ph, pd, mat, 'wp_s_g' + x);
    }
    for (const z of [-3, 2]) {
      this.box(-HW - pd/2 + T/2, sill - ph/2, z, pd, ph, pw, mat, 'wp_w_g' + z);
    }
    for (const z of [-3, -1]) {
      this.box(HW + pd/2 - T/2, sill - ph/2, z, pd, ph, pw, mat, 'wp_e_g' + z);
    }

    // 2nd floor (sill at y=FH+0.8)
    const y2 = FH + sill;
    for (const x of [-2, 3]) {
      this.box(x, y2 - ph/2, -HD - pd/2 + T/2, pw, ph, pd, mat, 'wp_n_2' + x);
      this.box(x, y2 - ph/2, HD + pd/2 - T/2, pw, ph, pd, mat, 'wp_s_2' + x);
    }
    for (const z of [-3, 2]) {
      this.box(-HW - pd/2 + T/2, y2 - ph/2, z, pd, ph, pw, mat, 'wp_w_2' + z);
    }
    for (const z of [-3, -1]) {
      this.box(HW + pd/2 - T/2, y2 - ph/2, z, pd, ph, pw, mat, 'wp_e_2' + z);
    }
  }
}
