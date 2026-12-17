/**
 * HotelMap — the HOTEL test map (2026-12-16, user: "lets build a Hotel...
 * 8 stories, corners should have stairwells, inner center elevator, make
 * rooms, windows and furniture... this is a test map called hotel and it
 * is going to be large").
 *
 * SPEC (locked before writing):
 *   - 44 x 28 m footprint (x[-22,22], z[-14,14]), 8 floors @ 3.5 m
 *     (surfaces y = F*3.5, F=0..7) + ROOF at 28.0. Big.
 *   - FOUR CORNER STAIRWELLS: straight 7-step flights (0.5 rise / 0.35 run
 *     — the SwitchbackTower-proven auto-step climb) per level, gutter
 *     walkways beside every slab hole, E-door on every level facing the
 *     vestibule, stairwell windows, roof access from all four.
 *   - INNER-CENTER ELEVATOR: island core x[-3,3] z[-2.5,2.5] in the middle
 *     of the main corridor; 3.2 m shaft; 3.0 m car on both-face doors
 *     (north + south lobby pockets); STAND-ON floor pads (1-8) inside the
 *     car + wall call buttons per pocket per floor; sliding doors;
 *     floor indicator; the car floor is a LIVE collider box (mutated每帧)
 *     so the player literally rides it (the controller grounds on boxes).
 *   - 80 suites (4 side bays + 1 center luxury per side per floor):
 *     beds/nightstands/lamps, desk+chair+laptop, sofa/coffee-table/lounge
 *     chair, TV on dresser, rugs, plants, fridge + coffee console, open
 *     bathroom (toilet/shower/sink/cabinet/mirror + marble patch), coats,
 *     fans, trash — all CC0 GLBs via PropKit (thin-instanced, auto-fit,
 *     procedural fallback).
 *   - WINDOWS with glass on every exterior facade (room bays, center
 *     suites, corridor ends, stairwells) + the west ENTRANCE door.
 *   - ROOF: parapets, helipad with H, benches, plants, AC boxes, beacon.
 *
 * Construction rules honored (repo scar tissue):
 *   - every box uses POSITIVE dimensions; walls are composed SEGMENTS with
 *     opening gaps + lintel bands (never overlapping solids);
 *   - floor slabs are composed around rectangular holes (4 stair holes +
 *     shaft per level) by column decomposition — no CSG;
 *   - repeated identical boxes (steps, railings, glass, light strips, bath
 *     patches) are THIN-INSTANCE batches (ho_bi_*), one draw call each;
 *   - all meshes/lights named ho_*; dispose() prefix-sweeps them;
 *   - STAIRWELL_FAILURE lesson: stair holes are OPEN shafts (no enclosing
 *     boxes across lanes), holes align exactly with the flights, and every
 *     level has a verified door + gutter path. Headless-probe checklist in
 *     references (cats-of-purfection skill).
 */
import {
  Color3,
  DynamicTexture,
  HemisphericLight,
  Mesh,
  MeshBuilder,
  Matrix,
  PointLight,
  StandardMaterial,
  Texture,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import type { Scene } from '@babylonjs/core';
import { MapBase } from './MapBase';
import type { ColliderBox } from './MapBase';
import { DoorEntity } from './DoorEntity';
import { PropKit } from './HotelProps';
import type { EventBus } from '../events/EventBus';
import type { TeamId } from '../game/GameConfig';

// ─── DIMENSIONS (single source of truth) ───────────────────────────────
const HX = 22;            // half footprint x
const HZ = 14;            // half footprint z
const WT = 0.3;           // exterior/core wall thickness
const IW_T = 0.15;        // interior partition thickness
const FH = 4.5;           // floor-to-floor (12-17d: taller floors, user ask)
const FLOORS = 8;         // surfaces 0..7
const SLAB_T = 0.3;
const ROOF_Y = FLOORS * FH;              // 28.0
const WALL_TOP = ROOF_Y + 1.2;           // 29.2 core crowns / parapet 29.1
const CORR_HALF = 2.5;       // main corridor z[-2.5,2.5]
const ROOM_EDGE = 5.5;       // side-bay outer edge of center zone
const BAY_OUT = 15.5;        // outermost party wall x
const FACE_Z = HZ - WT;      // 13.7 interior facade face
const FACE_X = HX - WT;      // 21.7
const DOOR_W = 1.0;          // DoorEntity slab width (openings match exactly)
const DOOR_H = 2.2;
const ELEV_W = 1.8;          // elevator door opening width
const ELEV_H = 2.3;

interface Opening { c: number; w: number; y0: number; y1: number }
interface Rect { x0: number; x1: number; z0: number; z1: number }

/** Thin-instance batch for identical boxes (steps, glass, strips...). */
class MatBatch {
  private groups = new Map<string, { mat: StandardMaterial; mats: Matrix[] }>();
  add(key: string, mat: StandardMaterial, x: number, y: number, z: number,
      sx: number, sy: number, sz: number, yawDeg = 0): void {
    let g = this.groups.get(key);
    if (!g) { g = { mat, mats: [] }; this.groups.set(key, g); }
    const m = Matrix.Scaling(sx, sy, sz)
      .multiply(Matrix.RotationYawPitchRoll((yawDeg * Math.PI) / 180, 0, 0));
    m.setTranslationFromFloats(x, y, z);
    g.mats.push(m);
  }
  finish(scene: Scene, prefix: string): void {
    for (const [key, g] of this.groups) {
      const master = MeshBuilder.CreateBox(`${prefix}bi_${key}`, { size: 1 }, scene);
      master.material = g.mat;
      master.isPickable = false;
      for (const m of g.mats) master.thinInstanceAdd(m);
      master.thinInstanceRefreshBoundingInfo?.();
      master.freezeWorldMatrix();
    }
    this.groups.clear();
  }
}

/** Stair-core corner descriptor. u axis = climb (always world Z),
 *  w axis = lanes (always world X). Signs flip per corner. */
interface CoreSpec {
  name: 'sw' | 'se' | 'nw' | 'ne';
  uz0: number; sz: 1 | -1;   // z = uz0 + sz*u   (u in [0,7.4] interior)
  wx0: number; sx: 1 | -1;   // x = wx0 + sx*w   (w in [0,4.4] interior)
  doorSwing: 1 | -1;         // +1 = doors swing toward +z (south cores)
}

const CORES: CoreSpec[] = [
  { name: 'sw', uz0: -FACE_Z, sz: 1,  wx0: -FACE_X, sx: 1,  doorSwing: 1 },
  { name: 'se', uz0: -FACE_Z, sz: 1,  wx0: FACE_X,  sx: -1, doorSwing: 1 },
  { name: 'nw', uz0: FACE_Z,  sz: -1, wx0: -FACE_X, sx: 1,  doorSwing: -1 },
  { name: 'ne', uz0: FACE_Z,  sz: -1, wx0: FACE_X,  sx: -1, doorSwing: -1 },
];
/** ★ BUILD PHASES — 12-17, user instruction: "do it in steps instead of
 *  trying to one shot it". Each phase ships ALONE; the user playtests and
 *  approves BEFORE the next is enabled. Bump per sign-off:
 *   P1 = 4 stairwells + bare slabs + outer shell ONLY (current build)
 *   P2 = floors / rooms / window dressing / furniture
 *   P3 = elevator shaft + all door entities                       */
const PHASE: number = 2;   // 12-17: STEP 3 — rooms/suites ON (user go). P3 (elevator+entry door) still OFF.

const U_LEN = 7.4;
const W_LEN = 4.4;
/** U-TURN switchback per floor (12-17b) — replaces the 12-17 morning layout
 *  whose doors faced flight END-FACES ("backwards to the door / blocking me"):
 *  bands in u: door strip [DS_U0,U_LEN] solid EVERY floor; stair band
 *  [FZ_U0,DS_U0]; far end [0,FZ_U0] = full-width 180° HALF-landings at the
 *  half levels (open light shaft at floor levels). Flight A (lane A) climbs
 *  the door strip -> half-landing (+2.25m via 4 treads); flight B (lane B)
 *  climbs the half-landing -> NEXT door strip (4 treads + deck = +4.5m).
 *  10 risers of 0.45 per floor (< 0.55 auto-step cap); a solid ridge
 *  DIVIDER wall (top +1.0 over the landing = un-climbable) seals the 0.4m
 *  lane gap. EVERY door faces rising treads. Tower DNA: 0.35 treads, ~2m lanes. */
const HR = 0.45, SR = 0.35;        // riser (÷5 per half-floor) / tread run
const DS_U0 = 4.9;                 // door-strip edge — solid deck at u >= DS_U0
const FZ_U0 = DS_U0 - 4 * SR;      // = 3.5: landing edge; 4 treads per flank fit [FZ_U0,DS_U0]
const RG_W0 = 2.0, RG_W1 = 2.4;    // lane A ends at RG_W0; centre ridge between lanes
const UA_U1 = 4.2;                 // lane-A slab void u[0,UA_U1] (headroom over tread k2)
const RB_W0 = 2.4;                 // lane B starts (w[RB_W0,W_LEN]); its void runs u[0,DS_U0]
const TA_HW = 1.0;                 // tread half-width (2.0m lanes)
const TREADS = 8;                  // tread boxes per floor per core (4+4); 10 risers x 0.45

export class HotelMap extends MapBase {
  readonly doors: DoorEntity[] = [];
  private eventBus: EventBus;
  private kit!: PropKit;
  private batch!: MatBatch;
  private elevator: ElevatorUnit | null = null;   // P3 — null in P1/P2 builds
  private callButtons: { floor: number; x: number; y: number; z: number; lamp: Mesh; flash: number }[] = [];
  private hudTexN!: DynamicTexture;
  private hudTexS!: DynamicTexture;
  private t = 0;

  // verification handle (headless probes)
  stats: Record<string, number> = {};
  propsReady = false;

  constructor(scene: Scene, eventBus: EventBus) {
    super(scene, 'hotel');
    this.eventBus = eventBus;
  }

  get playerSpawn(): Vector3 { return new Vector3(0, 0, -4.3); }
  getTeamSpawns(): Record<TeamId, Vector3> {
    return { red: new Vector3(-4, 0, 4.3), blue: new Vector3(4, 0, -4.3) };
  }
  outOfBounds(p: Vector3): boolean {
    return p.x > 26 || p.x < -26 || p.z > 18 || p.z < -18 || p.y < -4 || p.y > 33;
  }

  // ─── MATERIALS ───────────────────────────────────────────────────────
  matWall!: StandardMaterial;   // interior plaster (cream, tinted)
  matFace!: StandardMaterial;   // exterior plaster (sand, tinted)
  matCore!: StandardMaterial;   // stair cores (concrete)
  matSlab!: StandardMaterial;
  matParquet!: StandardMaterial;
  matCarpet!: StandardMaterial;
  matMarble!: StandardMaterial;
  matGlass!: StandardMaterial;
  matMetal!: StandardMaterial;
  matStrip!: StandardMaterial;  // emissive light strips
  matDark!: StandardMaterial;
  matWhite!: StandardMaterial;

  private tex(name: string): Texture {
    return new Texture(`/assets/textures/hotel/${name}`, this.scene);
  }
  private pbrSet(diffuseName: string, normalName: string, tint: Color3, uScale = 1): StandardMaterial {
    const m = new StandardMaterial(`ho_mat_${diffuseName}`, this.scene);
    const d = this.tex(`${diffuseName}_diffuse.jpg`);
    d.gammaSpace = true;                       // albedo = sRGB (ASSETS.md rule)
    m.diffuseTexture = d;
    const n = this.tex(`${normalName}_normal.jpg`);
    n.gammaSpace = false;                      // normal = linear
    n.level = 0.6;
    m.bumpTexture = n;
    m.diffuseColor = tint;                     // tints the texture
    m.specularColor = new Color3(0.04, 0.04, 0.04);
    // Interior light floor (12-16 hotel probe: sealed volumes rendered
    // murkily dark — noGI, hemi-only): a faint emissive pedestal keeps
    // plaster/wood/stone readable without lights or shadow maps.
    m.emissiveColor = tint.scale(0.14);
    void uScale;
    return m;
  }

  build(): void {
    const scene = this.scene;
    this.batch = new MatBatch();
    this.kit = new PropKit(scene, (c) => this.addBoxCollider(c.center, c.half));

    // ── materials ──
    this.matWall = this.pbrSet('painted_plaster_wall', 'painted_plaster_wall', new Color3(0.93, 0.89, 0.82));
    this.matFace = this.pbrSet('painted_plaster_wall', 'painted_plaster_wall', new Color3(0.82, 0.74, 0.6));
    this.matCore = this.pbrSet('painted_plaster_wall', 'painted_plaster_wall', new Color3(0.78, 0.78, 0.8));
    this.matSlab = this.pbrSet('painted_plaster_wall', 'painted_plaster_wall', new Color3(0.55, 0.55, 0.57));
    this.matParquet = this.pbrSet('rectangular_parquet', 'rectangular_parquet', new Color3(0.85, 0.72, 0.58));
    this.matCarpet = this.pbrSet('dirty_carpet', 'dirty_carpet', new Color3(0.52, 0.2, 0.22));   // burgundy hotel carpet
    this.matMarble = this.pbrSet('marble_tiles', 'marble_tiles', new Color3(0.9, 0.9, 0.92));
    this.matGlass = new StandardMaterial('ho_mat_glass', scene);
    this.matGlass.diffuseColor = new Color3(0.55, 0.72, 0.85);
    this.matGlass.alpha = 0.28;
    this.matGlass.specularColor = new Color3(0.5, 0.5, 0.5);
    this.matGlass.backFaceCulling = false;
    this.matMetal = new StandardMaterial('ho_mat_metal', scene);
    this.matMetal.diffuseColor = new Color3(0.62, 0.64, 0.68);
    this.matMetal.specularColor = new Color3(0.35, 0.35, 0.38);
    this.matMetal.emissiveColor = new Color3(0.62, 0.64, 0.68).scale(0.1);
    this.matStrip = new StandardMaterial('ho_mat_strip', scene);
    this.matStrip.diffuseColor = new Color3(0.2, 0.2, 0.2);
    this.matStrip.emissiveColor = new Color3(1, 0.93, 0.78);
    this.matDark = new StandardMaterial('ho_mat_dark', scene);
    this.matDark.diffuseColor = new Color3(0.16, 0.16, 0.18);
    this.matWhite = new StandardMaterial('ho_mat_white', scene);
    this.matWhite.diffuseColor = new Color3(0.92, 0.92, 0.9);
    this.matWhite.emissiveColor = new Color3(0.25, 0.25, 0.24);

    this.buildOutside();
    for (let F = 0; F < FLOORS; F++) this.buildFloor(F);
    this.buildCores();
    if (PHASE >= 3) this.buildElevatorIsland();   // P3: elevator shaft + cabin
    this.buildRoof();
    this.buildLights();

    // ── suites: queue prop placements, then load+finalize async — P2+ ──
    if (PHASE >= 2) this.queueSuites();
    this.stats.suites ??= 0;
    this.stats.trees ??= 0;
    this.stats.roofProps ??= 0;
    void this.kit.loadAll().then(() => {
      this.kit.finalize();
      this.batch.finish(scene, 'ho_');
      this.propsReady = true;
      console.log(`[HotelMap] props ready: ${this.kit.placedCount} placed, ` +
        `${this.kit.failures.length} failures ${this.kit.failures.join('; ')}`);
    });

    this.exposeDebug();
    console.log(`[HotelMap] built PHASE ${PHASE}: ${FLOORS}-story shell — 4 corner U-switchback ` +
      `stairwells (${this.stats.treads} treads, ${this.stats.landings} half-landings, ` +
      `${this.stats.stairDoors} door openings), roof ${ROOF_Y}. Colliders: ${this.colliders.length}.`);
  }

  // ─── BOX HELPERS ─────────────────────────────────────────────────────
  private box(id: string, cx: number, cy: number, cz: number,
              hw: number, hh: number, hd: number, mat: StandardMaterial,
              collide = true): Mesh | null {
    if (hw <= 0 || hh <= 0 || hd <= 0) return null;   // positive-dims rule
    const m = MeshBuilder.CreateBox(id, { width: hw * 2, height: hh * 2, depth: hd * 2 }, this.scene);
    m.position.set(cx, cy, cz);
    m.material = mat;
    m.isPickable = false;
    if (collide) this.addBoxCollider(new Vector3(cx, cy, cz), new Vector3(hw, hh, hd));
    return m;
  }

  /** Wall running along X at fixed z (or along Z at fixed x), composed
   *  from piers + sill/header bands around the openings. Absolute coords.
   *  BAND STACKING (12-16 hotel probe): with several openings in ONE call
   *  sharing a column (stacked doors), each sill/header must stop at the
   *  neighbour's band — a naive "sill from wall base" filled the doorway
   *  BELOW with the next floor's sill. Bounds = nearest overlapping
   *  opener's y1 below / y0 above. */
  private bandBounds(openings: Opening[], op: Opening, y0: number, y1: number): [number, number, number, number] {
    const oa = op.c - op.w / 2, ob = op.c + op.w / 2;
    let sillBot = y0;
    let headTop = y1;
    for (const o of openings) {
      if (o === op) continue;
      const na = o.c - o.w / 2, nb = o.c + o.w / 2;
      if (nb <= oa + 1e-6 || na >= ob - 1e-6) continue;   // no x-overlap
      if (o.y1 <= op.y0 + 1e-6) sillBot = Math.max(sillBot, o.y1);
      if (o.y0 >= op.y1 - 1e-6) headTop = Math.min(headTop, o.y0);
    }
    return [sillBot, op.y0, op.y1, headTop];
  }
  private wallX(id: string, zPlane: number, x0: number, x1: number,
                y0: number, y1: number, thick: number, openings: Opening[],
                mat: StandardMaterial): void {
    const ops = [...openings].sort((a, b) => a.c - b.c);
    let cursor = x0;
    let pi = 0;
    const pier = (a: number, b: number): void => {
      if (b - a > 0.01) this.box(`${id}_pier${pi++}`, (a + b) / 2, (y0 + y1) / 2, zPlane, (b - a) / 2, (y1 - y0) / 2, thick / 2, mat);
    };
    for (const op of ops) {
      const oa = op.c - op.w / 2, ob = op.c + op.w / 2;
      pier(cursor, oa);
      const [sb, sy0, sy1, ht] = this.bandBounds(openings, op, y0, y1);
      if (sy0 > sb + 0.01) this.box(`${id}_sill${pi}`, op.c, (sb + sy0) / 2, zPlane, op.w / 2, (sy0 - sb) / 2, thick / 2, mat);
      if (ht > sy1 + 0.01) this.box(`${id}_head${pi}`, op.c, (sy1 + ht) / 2, zPlane, op.w / 2, (ht - sy1) / 2, thick / 2, mat);
      cursor = ob;
      pi++;
    }
    pier(cursor, x1);
  }
  private wallZ(id: string, xPlane: number, z0: number, z1: number,
                y0: number, y1: number, thick: number, openings: Opening[],
                mat: StandardMaterial): void {
    const ops = [...openings].sort((a, b) => a.c - b.c);
    let cursor = z0;
    let pi = 0;
    const pier = (a: number, b: number): void => {
      if (b - a > 0.01) this.box(`${id}_pier${pi++}`, xPlane, (y0 + y1) / 2, (a + b) / 2, thick / 2, (y1 - y0) / 2, (b - a) / 2, mat);
    };
    for (const op of ops) {
      const oa = op.c - op.w / 2, ob = op.c + op.w / 2;
      pier(cursor, oa);
      const [sb, sy0, sy1, ht] = this.bandBounds(openings, op, y0, y1);
      if (sy0 > sb + 0.01) this.box(`${id}_sill${pi}`, xPlane, (sb + sy0) / 2, op.c, thick / 2, (sy0 - sb) / 2, op.w / 2, mat);
      if (ht > sy1 + 0.01) this.box(`${id}_head${pi}`, xPlane, (sy1 + ht) / 2, op.c, thick / 2, (ht - sy1) / 2, op.w / 2, mat);
      cursor = ob;
      pi++;
    }
    pier(cursor, z1);
  }

  /** Glass pane batched per opening (axis-aware). */
  private glass(id: string, axis: 'x' | 'z', plane: number, c: number, w: number, y0: number, y1: number): void {
    const h = y1 - y0;
    if (axis === 'x') this.batch.add('glassNS', this.matGlass, c, (y0 + y1) / 2, plane, w, h, 0.05);
    else this.batch.add('glassEW', this.matGlass, plane, (y0 + y1) / 2, c, 0.05, h, w);
    void id;
  }

  /** Slab: outer rect minus rectangular holes, column-decomposed. */
  private slab(id: string, yTop: number, holes: Rect[], mat: StandardMaterial,
               x0 = -HX, x1 = HX, z0 = -HZ, z1 = HZ): void {
    const xs = new Set<number>([x0, x1]);
    for (const h of holes) {
      if (h.x0 > x0 && h.x0 < x1) xs.add(h.x0);
      if (h.x1 > x0 && h.x1 < x1) xs.add(h.x1);
    }
    const sorted = [...xs].sort((a, b) => a - b);
    let bi = 0;
    for (let i = 0; i < sorted.length - 1; i++) {
      const sa = sorted[i], sb = sorted[i + 1];
      if (sb - sa < 0.01) continue;
      // holes fully spanning this strip
      const covering: Rect[] = holes.filter((h) => h.x0 <= sa + 1e-6 && h.x1 >= sb - 1e-6);
      const zs: [number, number][] = covering
        .map((h): [number, number] => [Math.max(z0, h.z0), Math.min(z1, h.z1)])
        .sort((a, b) => a[0] - b[0]);
      let cursor = z0;
      const emit = (za: number, zb: number): void => {
        if (zb - za > 0.01) this.box(`${id}_${bi++}`, (sa + sb) / 2, yTop - SLAB_T / 2, (za + zb) / 2, (sb - sa) / 2, SLAB_T / 2, (zb - za) / 2, mat);
      };
      for (const [za, zb] of zs) {
        if (za > cursor + 0.01) emit(cursor, za);
        cursor = Math.max(cursor, zb);
      }
      if (z1 > cursor + 0.01) emit(cursor, z1);
    }
  }

  // ─── OUTSIDE ─────────────────────────────────────────────────────────
  private buildOutside(): void {
    const scene = this.scene;
    // grass field
    const grass = new StandardMaterial('ho_mat_grass', scene);
    grass.diffuseColor = new Color3(0.24, 0.55, 0.24);
    grass.specularColor = new Color3(0.05, 0.05, 0.05);
    const g = MeshBuilder.CreateBox('ho_grass', { width: 150, height: 0.4, depth: 150 }, scene);
    g.position.set(0, -0.25, 0);   // top at -0.05 (building slab top y=0 steps up)
    g.material = grass;
    g.isPickable = false;
    // entrance path
    this.box('ho_path', -27, -0.02, 0, 5, 0.03, 1.4, this.matDark, false);
    // canopy over the entrance
    this.box('ho_canopy', -23.4, 2.7, 0, 1.7, 0.08, 1.9, this.matMetal);
    this.box('ho_canopyPostL', -24.6, 1.35, -1.6, 0.07, 1.35, 0.07, this.matMetal);
    this.box('ho_canopyPostR', -24.6, 1.35, 1.6, 0.07, 1.35, 0.07, this.matMetal);
    // entrance door (west facade, swings outward -x) — ENTITY is P3; the
    // facade opening itself is composed in buildFacade (west, floor 0)
    if (PHASE >= 3) {
      this.doors.push(new DoorEntity(scene, this.eventBus,
        new Vector3(-FACE_X - WT / 2, 0, -DOOR_W / 2), new Vector3(0, 0, 1), -Math.PI / 2, 'ho_door_entry'));
    }
    // outdoor trees — P2 (P1 = no assets at all)
    if (PHASE >= 2) {
      this.kit.place({ type: 'tree', x: -30, y: 0, z: 9, yawDeg: 20 });
      this.kit.place({ type: 'treetall', x: -27.5, y: 0, z: -11, yawDeg: 140 });
      this.kit.place({ type: 'tree', x: 29, y: 0, z: 12, yawDeg: 260 });
      this.kit.place({ type: 'treetall', x: 31, y: 0, z: -7, yawDeg: 80 });
      this.stats.trees = 4;
    }
  }

  // ─── PER-FLOOR ───────────────────────────────────────────────────────
  private coreHoles(): Rect[] {
    const hs: Rect[] = [];
    for (const c of CORES) {
      // U-turn voids (12-17c; 12-17k: TWO rects per core):
      //  lane-A shaft  u[0,UA_U1] x w[0,RG_W0]     (tread headroom + light shaft)
      //  lane-B shaft  u[0,DS_U0] x w[RG_W0,W_LEN] (arrival = deck strip directly)
      //   12-17k MERGED the old ridge band (u[FZ_U0,DS_U0] x w[RG_W0,RG_W1]) into
      //   the lane-B void: that stub slab hung at y[+4.2,+4.5] — RIGHT BESIDE
      //   flight-B tread-1 (top +2.7, head 4.4 = mid-slab-band) → user bonked
      //   his head going DOWN the stairs (ridge-side corner graze, all 4 cores).
      //   The merged void removes the stub; the ridge DIVIDER wall (top +3.25)
      //   still seals the 0.4m lane gap below deck level, and open-shaft
      //   doctrine (STAIRWELL_FAILURE) governs the rest.
      // Complement stays solid => walkable deck ring: door strip u>=DS_U0
      // full width + lane-A stub u[UA_U1,DS_U0]. That ring is what every door
      // opens onto; flight-B's arrival tread (top +4.05) still meets the deck.
      const rects: [number, number, number, number][] = [
        [0, UA_U1, 0, RG_W0],
        [0, DS_U0, RG_W0, W_LEN],
      ];
      for (const [ua, ub, wa, wb] of rects) {
        const za = c.uz0 + c.sz * ua, zb = c.uz0 + c.sz * ub;
        const xa = c.wx0 + c.sx * wa, xb = c.wx0 + c.sx * wb;
        hs.push({ z0: Math.min(za, zb), z1: Math.max(za, zb), x0: Math.min(xa, xb), x1: Math.max(xa, xb) });
      }
    }
    return hs;
  }

  private buildFloor(F: number): void {
    const y = F * FH;
    const wallY1 = y + FH - SLAB_T;    // up to the slab above's underside
    const holes: Rect[] = [];
    if (F >= 1) {
      holes.push(...this.coreHoles());
      if (PHASE >= 3) holes.push({ x0: -1.6, x1: 1.6, z0: -1.6, z1: 1.6 });   // elevator shaft — P3
    }
    this.slab(`ho_slab${F}`, y, holes, this.matSlab);

    if (PHASE >= 2) {
      // ── floor overlays (visual only, 0.02 above the collider tops) — P2 dressing ──
      const ov = (id: string, cx: number, cz: number, hw: number, hd: number, mat: StandardMaterial, _tile: number): void => {
        this.box(id, cx, y + 0.01, cz, hw, 0.01, hd, mat, false);
      };
    // room bands (parquet) — one box per band per floor
    ov(`ho_ov_roomN${F}`, 0, (CORR_HALF + FACE_Z) / 2, BAY_OUT, (FACE_Z - CORR_HALF) / 2, this.matParquet, 2.4);
    ov(`ho_ov_roomS${F}`, 0, -(CORR_HALF + FACE_Z) / 2, BAY_OUT, (FACE_Z - CORR_HALF) / 2, this.matParquet, 2.4);
    // corridor (carpet): west + east segments around the elevator island
    ov(`ho_ov_corrW${F}`, -(3 + HX - WT) / 2 - 0.0, 0, (FACE_X - 3) / 2, CORR_HALF, this.matCarpet, 2.0);
    ov(`ho_ov_corrE${F}`, (3 + FACE_X) / 2, 0, (FACE_X - 3) / 2, CORR_HALF, this.matCarpet, 2.0);
    // vestibules (carpet): x[±15.5..±21.7] z[±2.5..±6] (contiguous with alcoves)
    ov(`ho_ov_vestNW${F}`, -(BAY_OUT + FACE_X) / 2, (CORR_HALF + 6) / 2, (FACE_X - BAY_OUT) / 2, (6 - CORR_HALF) / 2, this.matCarpet, 2.0);
    ov(`ho_ov_vestNE${F}`, (BAY_OUT + FACE_X) / 2, (CORR_HALF + 6) / 2, (FACE_X - BAY_OUT) / 2, (6 - CORR_HALF) / 2, this.matCarpet, 2.0);
    ov(`ho_ov_vestSW${F}`, -(BAY_OUT + FACE_X) / 2, -(CORR_HALF + 6) / 2, (FACE_X - BAY_OUT) / 2, (6 - CORR_HALF) / 2, this.matCarpet, 2.0);
    ov(`ho_ov_vestSE${F}`, (BAY_OUT + FACE_X) / 2, -(CORR_HALF + 6) / 2, (FACE_X - BAY_OUT) / 2, (6 - CORR_HALF) / 2, this.matCarpet, 2.0);
    // elevator lobby pockets (marble)
    ov(`ho_ov_pokN${F}`, 0, (CORR_HALF + 6) / 2, ROOM_EDGE, (6 - CORR_HALF) / 2, this.matMarble, 1.6);
    ov(`ho_ov_pokS${F}`, 0, -(CORR_HALF + 6) / 2, ROOM_EDGE, (6 - CORR_HALF) / 2, this.matMarble, 1.6);

      this.buildInteriorWalls(F, y, wallY1);
      this.buildRoomDoors(F, y);
      this.buildCeilingStrips(F, y);
    }
    this.buildFacade(F, y, wallY1);   // outer shell: ALWAYS on (P1 = bare but enclosed)
  }

  private buildInteriorWalls(F: number, y: number, wallY1: number): void {
    const t = IW_T;
    const hc = FH - SLAB_T;
    const yc = y + hc / 2;
    // party walls x = ±15.5, ±5.5 — room bands north + south
    // (12-17 revamp: ±10.5 REMOVED — side bays merged 4×5m -> 2×10m, ~2.2× area)
    for (const px of [-BAY_OUT, -ROOM_EDGE, ROOM_EDGE, BAY_OUT]) {
      this.box(`ho_party${F}_n${px}`, px, yc, (CORR_HALF + FACE_Z) / 2, t / 2, hc / 2, (FACE_Z - CORR_HALF) / 2, this.matWall);
      this.box(`ho_party${F}_s${px}`, px, yc, -(CORR_HALF + FACE_Z) / 2, t / 2, hc / 2, (FACE_Z - CORR_HALF) / 2, this.matWall);
    }
    // corridor-facing room walls with door openings (one 10m run per side, 12-17)
    const bays: [number, number][] = [[-BAY_OUT, -ROOM_EDGE], [ROOM_EDGE, BAY_OUT]];
    for (const [a, b] of bays) {
      const c = (a + b) / 2;
      const ops: Opening[] = [{ c, w: DOOR_W, y0: y, y1: y + DOOR_H }];
      this.wallX(`ho_corwallN${F}_${a}`, CORR_HALF + t / 2, a, b, y, wallY1, t, ops, this.matWall);
      this.wallX(`ho_corwallS${F}_${a}`, -(CORR_HALF + t / 2), a, b, y, wallY1, t, ops, this.matWall);
    }
    // center-suite walls (z=±6) with their doors
    this.wallX(`ho_suiteN${F}`, 6 + t / 2, -ROOM_EDGE, ROOM_EDGE, y, wallY1, t,
      [{ c: 0, w: DOOR_W, y0: y, y1: y + DOOR_H }], this.matWall);
    this.wallX(`ho_suiteS${F}`, -(6 + t / 2), -ROOM_EDGE, ROOM_EDGE, y, wallY1, t,
      [{ c: 0, w: DOOR_W, y0: y, y1: y + DOOR_H }], this.matWall);
    // service chases sealing the corner slivers (solid columns, x[±15.5..±17])
    for (const sxg of [-1, 1]) {
      for (const szg of [-1, 1]) {
        this.box(`ho_chase${F}_${sxg}${szg}`, sxg * ((BAY_OUT + FACE_X - 4.7) / 2 + 0.0),
          yc, szg * (6 + FACE_Z) / 2, (FACE_X - 4.7 - BAY_OUT) / 2, hc / 2, (FACE_Z - 6) / 2, this.matWall);
      }
    }
    // chase zone x[15.5..17.0] → center 16.25, half 0.75 (FACE_X-4.7 = 17.0)
  }

  private buildFacade(F: number, y: number, wallY1: number): void {
    const t = WT;
    const opsFor = (bayCenters: number[][]): Opening[] => {
      const ops: Opening[] = [];
      for (const centers of bayCenters) {
        for (const c of centers) ops.push({ c, w: 1.6, y0: y + 0.9, y1: y + 2.5 });
      }
      return ops;
    };
    // north + south facades: x[-17,17] (core corner walls cover |x| 17..22)
    const sideBays = [[-13.75, -10.5, -7.25], [7.25, 10.5, 13.75]]; // 3 windows per merged 10m bay (12-17)
    const nsOps = opsFor([...sideBays, [-3, 0, 3]]);
    this.wallX(`ho_faceN${F}`, HZ - t / 2, -17, 17, y, wallY1, t, nsOps, this.matFace);
    this.wallX(`ho_faceS${F}`, -(HZ - t / 2), -17, 17, y, wallY1, t, nsOps, this.matFace);
    for (const op of nsOps) {
      this.glass(`gn${F}`, 'x', HZ - t / 2, op.c, op.w, op.y0, op.y1);
      this.glass(`gs${F}`, 'x', -(HZ - t / 2), op.c, op.w, op.y0, op.y1);
    }
    // east + west facades: z[-6,6] — corridor-end windows; west floor 0 = entrance
    for (const op of [{ c: 0, w: 1.6, y0: y + 0.9, y1: y + 2.5 }]) {
      if (F === 0) {
        // entrance door opening instead of a window (west only)
        this.wallZ(`ho_faceW${F}`, -(HX - t / 2), -6, 6, y, wallY1, t,
          [{ c: 0, w: DOOR_W, y0: y, y1: y + 2.4 }], this.matFace);
      } else {
        this.wallZ(`ho_faceW${F}`, -(HX - t / 2), -6, 6, y, wallY1, t, [op], this.matFace);
        this.glass(`gw${F}`, 'z', -(HX - t / 2), op.c, op.w, op.y0, op.y1);
      }
      this.wallZ(`ho_faceE${F}`, HX - t / 2, -6, 6, y, wallY1, t, [op], this.matFace);
      this.glass(`ge${F}`, 'z', HX - t / 2, op.c, op.w, op.y0, op.y1);
    }
  }

  private buildRoomDoors(F: number, y: number): void {
    const scene = this.scene;
    const bays = [-10.5, 10.5];   // 12-17: merged-bay centers (was ±8, ±13)
    for (const c of bays) {
      // north rooms: hinge west jamb, swing INTO the room (+z)
      this.doors.push(new DoorEntity(scene, this.eventBus,
        new Vector3(c - DOOR_W / 2, y, CORR_HALF + IW_T / 2), new Vector3(1, 0, 0), -Math.PI / 2,
        `ho_door_n${F}_${c}`));
      // south rooms: swing INTO the room (-z)
      this.doors.push(new DoorEntity(scene, this.eventBus,
        new Vector3(c - DOOR_W / 2, y, -(CORR_HALF + IW_T / 2)), new Vector3(1, 0, 0), Math.PI / 2,
        `ho_door_s${F}_${c}`));
    }
    // center suites (z=±6 walls)
    this.doors.push(new DoorEntity(scene, this.eventBus,
      new Vector3(-DOOR_W / 2, y, 6 + IW_T / 2), new Vector3(1, 0, 0), -Math.PI / 2, `ho_door_cn${F}`));
    this.doors.push(new DoorEntity(scene, this.eventBus,
      new Vector3(-DOOR_W / 2, y, -(6 + IW_T / 2)), new Vector3(1, 0, 0), Math.PI / 2, `ho_door_cs${F}`));
  }

  private buildCeilingStrips(F: number, y: number): void {
    const ys = y + FH - SLAB_T - 0.05;
    for (const x of [-19, -15, -11, -7, 7, 11, 15, 19]) {
      this.batch.add('strip', this.matStrip, x, ys, 0, 1.5, 0.06, 0.28);
    }
    for (const sxg of [-1, 1]) {
      for (const szg of [-1, 1]) {
        this.batch.add('strip', this.matStrip, sxg * 18.6, ys, szg * 4.2, 1.2, 0.06, 0.28);   // vestibules
        this.batch.add('strip', this.matStrip, sxg * 4.2, ys, szg * 4.2, 1.2, 0.06, 0.28);    // pockets
      }
    }
  }

  // ─── STAIR CORES ─────────────────────────────────────────────────────
  private buildCores(): void {
    const scene = this.scene;
    for (const core of CORES) {
      const wx = (w: number): number => core.wx0 + core.sx * w;
      const wz = (u: number): number => core.uz0 + core.sz * u;
      const idp = `ho_core_${core.name}`;

      // ── walls (full height 0..WALL_TOP) ──
      // door wall (u = U_LEN face): composed with a door OPENING per level
      // (swing-door ENTITIES arrive in P3; P1/P2 = open passages). Roof is
      // reached by climbing the top floor's flight B onto the roof's lane-B
      // stub — no roof-level door (nothing to connect to up there yet).
      const doorLevels = [...Array(FLOORS).keys()].map((i) => i * FH);
      const doorOps: Opening[] = doorLevels.map((L) => ({ c: wx(2.2), w: DOOR_W, y0: L, y1: L + DOOR_H }));
      const zDoor = wz(U_LEN + WT / 2);
      this.wallX(`${idp}_doorwall`, zDoor, Math.min(wx(-0.3), wx(4.7)), Math.max(wx(-0.3), wx(4.7)),
        0, WALL_TOP, WT, doorOps, this.matCore);
      // outer wall u=0 (facade corner) with a stairwell window per level
      const winOps: Opening[] = [];
      for (let F = 0; F < FLOORS; F++) {
        winOps.push({ c: wx(2.2), w: 0.9, y0: F * FH + 1.0, y1: F * FH + 2.2 });
      }
      const zU0 = wz(-WT / 2);
      this.wallX(`${idp}_u0`, zU0, Math.min(wx(-0.3), wx(4.7)), Math.max(wx(-0.3), wx(4.7)),
        0, WALL_TOP, WT, winOps, this.matCore);
      for (const op of winOps) this.glass(`${idp}_win`, 'x', zU0, op.c, op.w, op.y0, op.y1);
      // side wall w=0 (the other facade corner) with stairwell windows
      const xW0 = wx(-WT / 2);
      this.wallZ(`${idp}_w0`, xW0, Math.min(wz(-WT / 2), wz(U_LEN + WT / 2)), Math.max(wz(-WT / 2), wz(U_LEN + WT / 2)),
        0, WALL_TOP, WT, winOps.map((o) => ({ ...o, c: wz(2.2) })), this.matCore);
      for (const op of winOps) this.glass(`${idp}_winS`, 'z', xW0, wz(2.2), op.w, op.y0, op.y1);
      // side wall w=W_LEN (interior, solid)
      const xW1 = wx(W_LEN + WT / 2);
      this.wallZ(`${idp}_w1`, xW1, Math.min(wz(0), wz(U_LEN)), Math.max(wz(0), wz(U_LEN)),
        0, WALL_TOP, WT, [], this.matCore);

      // ── U-TURN switchback per floor (12-17d: FH 4.5, 4 treads/flank).
      // Per floor f (y0 = f*FH):
      //   flight A (lane A, w[0,2]) climbs -u AWAY from the door: k=0 tread
      //     sits right at the door-strip edge (top y0+0.45) — every door
      //     faces RISING TREADS, never a flight end-face. 4 treads; the
      //     half-landing is the 5th riser (top y0+2.25).
      //   half-landing: full-width platform u[0,FZ_U0] at y0+2.25 + glowing
      //     turnaround pad. NO tread sits under the next flight's mass
      //     (headroom >= 2.7m everywhere on the path — probe-verified).
      //   flight B (lane B, w[RB_W0,W_LEN]) climbs +u back toward the door:
      //     4 treads; the NEXT floor's deck strip is the 5th riser (+4.5m).
      //   Ridge DIVIDER wall (u[FZ_U0,DS_U0] x w[2.0,2.4], top = landing+1.0,
      //     un-climbable) seals the 0.4m lane gap — no fall slot, no nose bonk.
      //   All risers 0.45 < 0.55 cap; solid waist masses (12-17 look).
      for (let f = 0; f < FLOORS; f++) {
        const y0 = f * FH, yh = y0 + FH / 2;
        for (let k = 0; k < 4; k++) {                          // flight A: climbs -u
          const u = DS_U0 - SR / 2 - k * SR;                   // 4.725 .. 3.675
          const topY = y0 + (k + 1) * HR;
          const h = (topY - y0) / 2;                           // solid waist from floor
          this.box(`${idp}_sa${f}_${k}`, wx(RG_W0 / 2), y0 + h, wz(u),
            TA_HW, h, SR / 2, this.matCore);
          this.batch.add('nosings', this.matStrip, wx(RG_W0 / 2), topY + 0.015,
            wz(u + SR / 2 - 0.07), TA_HW - 0.05, 0.015, 0.04); // glowing nose ON the tread (climb side +u)
        }
        this.box(`${idp}_hl${f}`, wx(W_LEN / 2), yh - SLAB_T / 2, wz(FZ_U0 / 2),    // half-landing
          W_LEN / 2, SLAB_T / 2, FZ_U0 / 2, this.matSlab);
        this.box(`${idp}_hb${f}`, wx((RG_W0 + RG_W1) / 2), y0 + (FH / 2 + 1.0) / 2, wz((DS_U0 + FZ_U0) / 2), // ridge divider
          (RG_W1 - RG_W0) / 2, (FH / 2 + 1.0) / 2, (DS_U0 - FZ_U0) / 2, this.matCore);
        for (let k = 0; k < 4; k++) {                          // flight B: climbs +u
          const u = FZ_U0 + SR / 2 + k * SR;                   // 3.675 .. 4.725
          const topY = yh + (k + 1) * HR;
          const h = (topY - yh) / 2;                           // cantilevers off landing
          this.box(`${idp}_sb${f}_${k}`, wx(RB_W0 + TA_HW), yh + h, wz(u),
            TA_HW, h, SR / 2, this.matCore);
          this.batch.add('nosings', this.matStrip, wx(RB_W0 + TA_HW), topY + 0.015,
            wz(u - SR / 2 + 0.07), TA_HW - 0.05, 0.015, 0.04); // glowing nose ON the tread (climb side -u)
        }
        this.batch.add('hlglow', this.matStrip, wx(W_LEN / 2), yh + 0.02, wz(FZ_U0 / 2),
          W_LEN / 2 - 0.3, 0.03, FZ_U0 / 2 - 0.3);              // turnaround glow pad
        this.batch.add('nosings', this.matStrip, wx(W_LEN / 2), yh + 0.015,
          wz(FZ_U0 - 0.07), W_LEN / 2 - 0.05, 0.015, 0.04);    // lip of the landing ON the deck
      }
      // ── per-level light: door-strip ceiling panel (hangs from the SOLID
      //    slab above) + the half-landing glow pads added with each flight.
      //    Far-end zone = open light shaft by design (corner windows daylight
      //    the whole stack down to the ground floor).
      for (let L = 0; L < FLOORS; L++) {
        const py = (L + 1) * FH - SLAB_T - 0.05;
        this.batch.add('coutilite', this.matStrip, wx(2.2), py, wz(6.15), 2.2, 0.06, 1.2);
      }
      // ── E-doors per level, swinging OUT into the vestibule — P3. Until
      //    then the openings stay open passages (P1: walk straight in).
      if (PHASE >= 3) {
        for (const L of doorLevels) {
          const hingeW = 1.7;
          const hinge = new Vector3(wx(hingeW), L, zDoor);
          const closedDir = new Vector3(core.sx, 0, 0);          // toward w=2.7
          const swing = core.doorSwing;                          // +1 => +z
          // derive openAngle: slab local +X -> closedDir; rotate to swing dir
          const openAngle = closedDir.x > 0
            ? (swing > 0 ? -Math.PI / 2 : Math.PI / 2)
            : (swing > 0 ? Math.PI / 2 : -Math.PI / 2);
          this.doors.push(new DoorEntity(scene, this.eventBus, hinge, closedDir, openAngle,
            `${idp}_door_${Math.round(L * 10)}`));
        }
      }
    }
    this.doors.forEach((d) => d.setColliders(this.getColliders()));
    this.stats.stairDoors = FLOORS * CORES.length;               // door OPENINGS (entities: P3)
    this.stats.treads = CORES.length * FLOORS * TREADS;          // 4 + 3 per floor per core
    this.stats.landings = CORES.length * FLOORS;                 // far-end half-landings
  }

  // ─── ELEVATOR ISLAND ─────────────────────────────────────────────────
  private buildElevatorIsland(): void {
    const scene = this.scene;
    const H = ROOF_Y - SLAB_T;             // walls up to the roof slab underside
    const yc = H / 2;
    const levels = [...Array(FLOORS).keys()].map((i) => i * FH);
    const elevOps = (y0base: number): Opening[] =>
      levels.map((L) => ({ c: 0, w: ELEV_W, y0: L + y0base, y1: L + y0base + ELEV_H }));

    // island shell: west/east solid, north/south with door openings per floor
    this.box('ho_isl_w', -3 + WT / 2, yc, 0, WT / 2, H / 2, 2.5, this.matCore);
    this.box('ho_isl_e', 3 - WT / 2, yc, 0, WT / 2, H / 2, 2.5, this.matCore);
    this.wallX('ho_isl_n', 2.5 - WT / 2, -3, 3, 0, H, WT, elevOps(0), this.matCore);
    this.wallX('ho_isl_s', -(2.5 - WT / 2), -3, 3, 0, H, WT, elevOps(0), this.matCore);
    // shaft walls (interior 3.2 x 3.2 at origin), openings aligned
    this.box('ho_shaft_w', -1.6 - WT / 2, yc, 0, WT / 2, H / 2, 1.6 + WT, this.matCore);
    this.box('ho_shaft_e', 1.6 + WT / 2, yc, 0, WT / 2, H / 2, 1.6 + WT, this.matCore);
    this.wallX('ho_shaft_n', 1.6 + WT / 2, -1.6 - WT, 1.6 + WT, 0, H, WT, elevOps(0), this.matCore);
    this.wallX('ho_shaft_s', -(1.6 + WT / 2), -1.6 - WT, 1.6 + WT, 0, H, WT, elevOps(0), this.matCore);
    // throat side walls (guide the door corridor between shaft + island walls)
    for (const szg of [-1, 1]) {
      for (const xg of [-1, 1]) {
        this.box(`ho_throat${szg}${xg}`, xg * (1.6 + WT / 2), yc, szg * (1.9 + 0.15), WT / 2, H / 2, 0.15, this.matCore);
      }
    }
    // machinery cap + beacon on the roof
    this.box('ho_cap', 0, ROOF_Y + 0.45, 0, 1.2, 0.45, 1.2, this.matMetal);
    const beacon = MeshBuilder.CreateSphere('ho_beacon', { diameter: 0.3 }, scene);
    beacon.position.set(0, ROOF_Y + 1.1, 0);
    const bm = new StandardMaterial('ho_mat_beacon', scene);
    bm.emissiveColor = new Color3(1, 0.15, 0.1);
    bm.diffuseColor = new Color3(0.4, 0.05, 0.02);
    beacon.material = bm;
    beacon.isPickable = false;
    this.box('ho_beaconPole', 0, ROOF_Y + 0.95, 0, 0.04, 0.15, 0.04, this.matMetal, false);

    const el = new ElevatorUnit(this, scene);
    this.elevator = el;
    this.callButtons = el.callButtons;
    this.hudTexN = el.hudTexN;
    this.hudTexS = el.hudTexS;
  }

  // ─── ROOF ────────────────────────────────────────────────────────────
  private buildRoof(): void {
    const scene = this.scene;
    this.slab('ho_slabRoof', ROOF_Y, this.coreHoles(), this.matSlab);
    // parapets (butt-jointed at corners)
    const py = ROOF_Y + 0.55;
    this.box('ho_parapetN', 0, py, HZ - WT / 2, HX, 0.55, WT / 2, this.matFace);
    this.box('ho_parapetS', 0, py, -(HZ - WT / 2), HX, 0.55, WT / 2, this.matFace);
    this.box('ho_parapetE', HX - WT / 2, py, 0, WT / 2, 0.55, HZ - WT, this.matFace);
    this.box('ho_parapetW', -(HX - WT / 2), py, 0, WT / 2, 0.55, HZ - WT, this.matFace);
    // helipad (east-free zone): dark disc + white H
    const pad = MeshBuilder.CreateDisc('ho_heli', { radius: 3, tessellation: 40 }, scene);
    pad.rotation.x = -Math.PI / 2;
    pad.position.set(9.5, ROOF_Y + 0.03, -7.5);
    const pm = new StandardMaterial('ho_mat_heli', scene);
    pm.diffuseColor = new Color3(0.12, 0.12, 0.14);
    pm.specularColor = new Color3(0.02, 0.02, 0.02);
    pad.material = pm;
    pad.isPickable = false;
    this.box('ho_heliL', 9.5 - 0.8, ROOF_Y + 0.05, -7.5, 0.15, 0.01, 1.1, this.matWhite, false);
    this.box('ho_heliR', 9.5 + 0.8, ROOF_Y + 0.05, -7.5, 0.15, 0.01, 1.1, this.matWhite, false);
    this.box('ho_heliC', 9.5, ROOF_Y + 0.05, -7.5, 0.95, 0.01, 0.15, this.matWhite, false);
    // roof decor props — P2 (P1 = bare roof: slab + parapets + helipad + tank)
    if (PHASE >= 2) {
      this.kit.place({ type: 'crate3', x: 5, y: ROOF_Y, z: 4, yawDeg: 15 });
      this.kit.place({ type: 'crate4', x: -5.5, y: ROOF_Y, z: -3, yawDeg: 70 });
      this.kit.place({ type: 'crate4', x: -4, y: ROOF_Y, z: 6.5, yawDeg: -30 });
      this.kit.place({ type: 'pottedplant', x: 14, y: ROOF_Y, z: 10, yawDeg: 0 });
      this.kit.place({ type: 'pottedplant', x: -14, y: ROOF_Y, z: 10, yawDeg: 90 });
      this.kit.place({ type: 'pottedplant', x: 14, y: ROOF_Y, z: -11, yawDeg: 180 });
      this.kit.place({ type: 'pottedplant', x: -13, y: ROOF_Y, z: -10.5, yawDeg: 270 });
      this.kit.place({ type: 'benchcushion', x: 0, y: ROOF_Y, z: 11.5, yawDeg: 0 });
      this.kit.place({ type: 'benchcushion', x: 12.5, y: ROOF_Y, z: 0, yawDeg: 90 });
      this.stats.roofProps = 9;
    }
    // water tank
    const tank = MeshBuilder.CreateCylinder('ho_tank', { height: 2.4, diameter: 2.2 }, scene);
    tank.position.set(-16.5, ROOF_Y + 1.2, 8.5);
    tank.material = this.matMetal;
    tank.isPickable = false;
    this.addBoxCollider(new Vector3(-16.5, ROOF_Y + 1.2, 8.5), new Vector3(1.1, 1.2, 1.1));
  }

  // ─── LIGHTS ──────────────────────────────────────────────────────────
  private buildLights(): void {
    const scene = this.scene;
    const hemi = new HemisphericLight('ho_lt_hemi', new Vector3(0.2, 1, 0.1), scene);
    hemi.intensity = 1.0;
    hemi.diffuse = new Color3(1, 0.98, 0.94);
    hemi.groundColor = new Color3(0.4, 0.38, 0.36);
    for (const core of CORES) {
      const cx = core.wx0 + core.sx * 2.2;
      const cz = core.uz0 + core.sz * 3.7;
      const pl = new PointLight(`ho_lt_core_${core.name}`, new Vector3(cx, ROOF_Y / 2, cz), scene);
      pl.intensity = 1.6;   // 12-17O: was 1.5 — slight bump offsets the shorter range
      pl.diffuse = new Color3(1, 0.92, 0.8);
      // 12-17O: range 42 -> 14. Babylon punctual lights cast NO shadows, so the
      // shaft light (y 18, range 42) illuminated every floor THROUGH every slab —
      // bright patches reading as "lights coming through the floor". Range 14
      // keeps shaft + landings lit; inter-floor bleed cut ~3x.
      pl.range = 14;        // was 42
    }
    for (const szg of [-1, 1]) {
      const pl = new PointLight(`ho_lt_lobby${szg}`, new Vector3(0, 2.7, szg * 4.3), scene);
      pl.intensity = 0.8;
      pl.diffuse = new Color3(1, 0.95, 0.85);
      pl.range = 13;
    }
  }

  // ─── SUITES (prop placements) ────────────────────────────────────────
  /** Seeded RNG so the hotel is identical every boot. */
  private rng(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let x = Math.imul(a ^ (a >>> 15), 1 | a);
      x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
      return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    };
  }

  private queueSuites(): void {
    let seed = 1216;
    const bays = [-10.5, 10.5];   // 12-17: two merged 10m bays per side (was 4×5m)
    let suites = 0;
    for (let F = 0; F < FLOORS; F++) {
      const y = F * FH + 0.02;
      for (const side of [1, -1] as const) {
        for (const bc of bays) {
          this.queueSideSuite(F, y, side, bc, false, seed++);
          suites++;
        }
        this.queueLuxurySuite(F, y, side, seed++);
        suites++;
      }
    }
    this.stats.suites = suites;
  }

  /** Place a prop inside a suite: local (xl along bay width, zl inward from
   *  the corridor wall). South suites mirror: z negated, yaw = 180 - yaw. */
  private suitePlace(side: 1 | -1, bc: number, y: number,
                     type: string, xl: number, zl: number, yaw: number, dy = 0): void {
    const x = bc + xl;
    const z = side * (CORR_HALF + zl);
    const yawW = side > 0 ? yaw : 180 - yaw;
    this.kit.place({ type, x, y: y + dy, z, yawDeg: yawW });
  }

  private queueSideSuite(F: number, y: number, side: 1 | -1, bc: number, _lux: boolean, sd: number): void {
    const rnd = this.rng(sd);
    const pick = <T,>(arr: T[]): T => arr[Math.floor(rnd() * arr.length)];
    const P = (type: string, xl: number, zl: number, yaw: number, dy = 0): void =>
      this.suitePlace(side, bc, y, type, xl, zl, yaw, dy);

    // 12-17 revamp: bays merged 5m -> 10m wide (~112 sqm). Spread accordingly:
    // bath hugs the WEST party wall (xl ~ -4..-5), work nook the EAST wall,
    // living mid-room, bedroom across the window end. xl in [-4.6, 4.6],
    // zl in [0.4, 10.9] keeps every prop inside the bay.
    // entry
    P('rugdoormat', 0, 0.55, 0, 0.015);
    P('coatrackstanding', -1.3, 1.1, 0);
    // open bathroom (west corner along the party wall): marble patch + fixtures
    this.batch.add('bathpatch', this.matMarble,
      bc - 3.95, y + 0.012, side * (CORR_HALF + 2.0), 2.1, 0.024, 2.9);
    // NOTE: bathpatch uses world coords directly (batch is world-space)
    P('toilet', -4.35, 1.0, 90);
    P('bathroomcabinet', -4.45, 2.1, 90);
    P('bathroomsink', -4.45, 2.1, 90, 0.85);
    P('shower', -4.15, 3.2, 0);
    P('bathroommirror', -4.85, 2.1, 90, 1.5);
    // work nook (east party wall)
    P('desk', 4.3, 3.4, -90);
    P('chairdesk', 3.55, 3.4, 90);
    if (rnd() < 0.6) P('laptop', 4.3, 3.4, -90, 0.76);
    P('trashcan', 4.45, 4.5, 0);
    // living (mid-room, generous circle)
    P('sidetabledrawers', -1.7, 6.4, 90);            // dresser under the TV
    P('televisionmodern', -1.7, 6.4, 90, 0.92);
    P('loungesofa', 1.1, 6.4, -90);
    P('tablecoffee', -0.3, 6.4, 0);
    P('loungechair', 0.6, 8.1, 205);
    if (rnd() < 0.7) P('loungechair', 2.9, 7.7, 150);
    P(pick(['rugrectangle', 'rugsquare']), -0.2, 6.3, 0, 0.015);
    // bedroom (window end)
    const twin = F % 2 === 0;
    if (twin) {
      P('bedsingle', -2.0, 9.9, 180);
      P('bedsingle', 2.0, 9.9, 180);
      P('sidetable', 0, 10.7, 180);
      P('lamproundtable', 0, 10.7, 0, 0.55);
      P('pillow', -2.0, 10.65, 180, 0.42);
      P('pillow', 2.0, 10.65, 180, 0.42);
    } else {
      P('beddouble', 0, 9.85, 180);
      P('sidetable', -1.95, 10.6, 180);
      P('lamproundtable', -1.95, 10.6, 0, 0.55);
      P('sidetable', 1.95, 10.6, 180);
      P('lamproundtable', 1.95, 10.6, 0, 0.55);
      P('pillow', -0.45, 10.55, 180, 0.5);
      P('pillow', 0.45, 10.55, 180, 0.5);
      P('rugsquare', 0, 8.2, 0, 0.015);
    }
    // kitchenette (east of the door) + decor
    P('kitchenfridgesmall', 3.9, 1.2, -90);
    P('sidetabledrawers', 2.7, 0.9, 180);
    P('kitchencoffeemachine', 2.7, 0.9, 180, 0.92);
    if (rnd() < 0.5) P('radio', -2.6, 2.5, 0);
    P('pottedplant', 4.35, 10.6, 0);
    if (rnd() < 0.6) P('pottedplant', -4.3, 10.6, 0);
    if (rnd() < 0.5) P('plantsmall1', -2.7, 8.5, 0);
    if (rnd() < 0.4) P('books', 4.3, 3.1, -90, 0.76);   // on the desk
    if (rnd() < 0.3) this.queueFan(bc, side, y);
  }

  private queueFan(bc: number, side: 1 | -1, y: number): void {
    // 12-17O: the fan asset is a flat disc with NO down-rod (fbShape [1,0.2,1]),
    // so it must mount FLUSH under the ceiling — at floor+2.95 it floated a
    // metre-and-a-half below the ceiling on nothing (user's "random things").
    // Ceiling underside = floor top + 4.2; centre the 0.22-thick disc 0.03 below it.
    this.kit.place({ type: 'ceilingfan', x: bc, y: y + 4.06, z: side * (CORR_HALF + 6.5), yawDeg: 0 });
  }

  private queueLuxurySuite(F: number, y: number, side: 1 | -1, sd: number): void {
    const rnd = this.rng(sd);
    // The luxury suite sits BEHIND the z=±6 suite wall (interior z 6..13.7),
    // but suitePlace measures zl from the CORRIDOR wall (z=±2.5). Shift every
    // zl by +3.5 so the front-zone furniture (bath/kitchen/desk at zl 0.5-1.6)
    // lands INSIDE the suite instead of in the public vestibule (12-16 census).
    const LZ = 3.5;
    const P = (type: string, xl: number, zl: number, yaw: number, dy = 0): void =>
      this.suitePlace(side, 0, y, type, xl, zl + LZ, yaw, dy);   // center suite: bc = 0
    // entry
    P('rugdoormat', 0, 0.55, 0, 0.015);
    // bathroom (east corner this time)
    this.batch.add('bathpatch', this.matMarble, 4.55, y + 0.012, side * (6 + 1.05), 1.9, 0.024, 1.8);
    P('toilet', 4.0, 0.7, -90);
    P('bathroomcabinet', 4.05, 1.55, -90);
    P('bathroomsink', 4.05, 1.55, -90, 0.85);
    P('shower', 4.75, 1.6, 180);
    P('bathroommirror', 5.42, 1.55, -90, 1.5);
    // king bedroom (window end)
    P('beddouble', 0, 5.6, 180);
    P('sidetable', -1.65, 6.7, 180);
    P('sidetable', 1.65, 6.7, 180);
    P('lamproundtable', -1.65, 6.7, 0, 0.55);
    P('lampsquaretable', 1.65, 6.7, 0, 0.5);
    P('pillow', -0.4, 6.45, 180, 0.5);
    P('pillow', 0.4, 6.45, 180, 0.5);
    P('rugrectangle', 0, 3.9, 0, 0.015);
    // living (west)
    P('loungesofalong', -3.6, 2.9, 0);
    P('tablecoffeesquare', -3.6, 4.3, 0);
    P('loungedesignchair', -4.7, 4.5, 135);
    // TV (east wall)
    P('sidetabledrawers', 4.9, 3.6, -90);
    P('televisionmodern', 4.9, 3.6, -90, 0.92);
    // dining (northeast)
    P('table', 3.6, 6.2, 0);
    P('chair', 2.9, 6.2, 90);
    P('chair', 4.3, 6.2, -90);
    // desk nook (west wall)
    P('desk', -4.95, 1.6, 90);
    P('chairdesk', -4.2, 1.6, -90);
    if (rnd() < 0.7) P('laptop', -4.95, 1.6, 90, 0.76);
    // kitchenette + decor
    P('kitchenfridgesmall', 2.3, 0.8, 180);
    P('kitchencoffeemachine', 1.35, 0.8, 180, 0);
    P('coatrackstanding', -1.9, 0.7, 0);
    P('pottedplant', -5.0, 7.1, 0);
    P('pottedplant', 5.0, 7.1, 90);
    P('trashcan', -2.6, 1.2, 0);
    if (rnd() < 0.5) P('books', -3.6, 4.3, 20, 0.42);
    if (rnd() < 0.6) this.queueFan(0, side, y);
    void F;
  }

  // ─── PER-FRAME ───────────────────────────────────────────────────────
  /** dt seconds; interactPressed = rising edge of E; feet = player feet pos.
   *  Door swing animations are pumped by Game.update (shared door block);
   *  this drives the elevator state machine + call-button flashes. */
  update(dt: number, interactPressed: boolean, feet: Vector3): void {
    this.t += dt;
    this.elevator?.update(dt, feet);   // null in P1/P2 (no elevator yet)
    if (interactPressed) {
      for (const b of this.callButtons) {
        const dx = feet.x - b.x, dz = feet.z - b.z;
        if (Math.hypot(dx, dz) < 1.5 && Math.abs(feet.y - b.y) < 1.6) {
          this.elevator?.call(b.floor);
          b.flash = 0.6;
        }
      }
    }
    for (const b of this.callButtons) {
      if (b.flash > 0) {
        b.flash -= dt;
        const on = b.flash > 0;
        (b.lamp.material as StandardMaterial).emissiveColor = on
          ? new Color3(1, 0.75, 0.2) : new Color3(0.25, 0.18, 0.05);
      }
    }
  }

  private exposeDebug(): void {
    // Verification handle for headless probes (cats-of-purfection skill):
    // poll __hotel.ready / .failures / .placed() / .phase() / .carY().
    const h: Record<string, unknown> = {
      stats: this.stats,
      failures: this.kit.failures,
      placed: () => this.kit.placedCount,
      phase: () => this.elevator?.phaseName() ?? 'n/a',
      carY: () => this.elevator?.carY() ?? -1,
      call: (f: number) => { this.elevator?.call(f); },
      doorCount: this.doors.length,
      colliderCount: this.colliders.length,
    };
    Object.defineProperty(h, 'ready', { get: () => this.propsReady });
    (window as unknown as { __hotel?: unknown }).__hotel = h;
  }

  // ─── DISPOSE ─────────────────────────────────────────────────────────
  dispose(): void {
    for (const d of this.doors) d.dispose();
    this.doors.length = 0;
    this.elevator?.dispose();
    const deadMats = new Set<StandardMaterial>();
    for (const m of [...this.scene.meshes]) {
      if (!m.name.startsWith('ho_')) continue;
      const mat = m.material as StandardMaterial | null;
      if (mat && !deadMats.has(mat)) {
        deadMats.add(mat);
        const tex = mat.diffuseTexture as { dispose?: () => void } | null;
        if (tex && typeof tex.dispose === 'function') tex.dispose();
        const bmp = mat.bumpTexture as { dispose?: () => void } | null;
        if (bmp && typeof bmp.dispose === 'function') bmp.dispose();
        mat.dispose();
      }
      m.dispose(false, true);
    }
    for (const n of [...this.scene.transformNodes]) {
      if (n.name.startsWith('ho_')) n.dispose();
    }
    for (const l of [...this.scene.lights]) {
      if (l.name.startsWith('ho_lt_')) l.dispose();
    }
    this.colliders.length = 0;
    (window as unknown as { __hotel?: unknown }).__hotel = undefined;
  }
}

// ═══ ELEVATOR UNIT ═════════════════════════════════════════════════════
type ElevPhase = 'idle' | 'moving' | 'opening' | 'open' | 'closing';

class ElevatorUnit {
  private map: HotelMap;
  private scene: Scene;
  private car!: TransformNode;
  private pads: Mesh[] = [];
  private padFloors: number[] = [];
  private panelsN: Mesh[] = [];
  private panelsS: Mesh[] = [];
  private panelBoxes: ColliderBox[] = [];
  private floorCol!: ColliderBox;
  private ceilCol!: ColliderBox;
  private y = 0.02;             // car floor TOP world y (floor 0 stop = 0.02)
  private phase: ElevPhase = 'idle';
  private target = 0;
  private hold = 0;
  private doorT = 0;            // 0 closed .. 1 open (both faces)
  private dwell = 0;
  private dwellFloor = -1;
  private cooldown = 0;
  private speed = 2.4;
  readonly callButtons: { floor: number; x: number; y: number; z: number; lamp: Mesh; flash: number }[] = [];
  hudTexN!: DynamicTexture;
  hudTexS!: DynamicTexture;

  constructor(map: HotelMap, scene: Scene) {
    this.map = map;
    this.scene = scene;
    this.build();
  }

  phaseName(): string { return this.phase; }
  carY(): number { return this.y; }

  private stopY(f: number): number { return f * FH + 0.02; }

  private build(): void {
    const scene = this.scene;
    // car root
    this.car = new TransformNode('ho_car', scene);
    this.car.position.set(0, this.y, 0);
    const mk = (id: string, w: number, h: number, d: number, mat: StandardMaterial,
                ly: number, lx = 0, lz = 0): Mesh => {
      const m = MeshBuilder.CreateBox(id, { width: w, height: h, depth: d }, scene);
      m.position.set(lx, ly, lz);
      m.parent = this.car;
      m.material = mat;
      m.isPickable = false;
      return m;
    };
    const matFloor = new StandardMaterial('ho_mat_carfloor', scene);
    matFloor.diffuseColor = new Color3(0.3, 0.26, 0.22);
    matFloor.specularColor = new Color3(0.1, 0.1, 0.1);
    const matWallIn = new StandardMaterial('ho_mat_carwall', scene);
    matWallIn.diffuseColor = new Color3(0.75, 0.72, 0.66);
    matWallIn.specularColor = new Color3(0.08, 0.08, 0.08);
    mk('ho_carFloor', 3.0, 0.12, 3.0, matFloor, -0.06);
    mk('ho_carCeil', 3.0, 0.1, 3.0, matWallIn, 2.55);
    for (const px of [-1, 1]) {
      for (const pz of [-1, 1]) {
        mk(`ho_carPost${px}${pz}`, 0.1, 2.5, 0.1, this.map.matMetal, 1.25, px * 1.45, pz * 1.45);
      }
    }
    // light panel under the ceiling + a moving point light
    const lp = mk('ho_carLight', 1.4, 0.05, 0.7, (() => {
      const m = new StandardMaterial('ho_mat_carlight', scene);
      m.emissiveColor = new Color3(1, 0.95, 0.85);
      m.diffuseColor = new Color3(0.3, 0.3, 0.3);
      return m;
    })(), 2.47);
    void lp;
    const cl = new PointLight('ho_lt_car', new Vector3(0, 2.3, 0), scene);
    cl.parent = this.car;
    cl.intensity = 0.9;
    cl.diffuse = new Color3(1, 0.95, 0.85);
    cl.range = 6;
    // stand-on floor pads (1..8) — DynamicTexture digits
    const padMatBack = new StandardMaterial('ho_mat_padback', scene);
    padMatBack.diffuseColor = new Color3(0.12, 0.12, 0.14);
    for (let f = 0; f < FLOORS; f++) {
      const row = f < 4 ? -0.62 : 0.62;
      const col = f % 4;
      const lx = -1.05 + col * 0.7;
      const tex = new DynamicTexture(`ho_padTex${f}`, { width: 128, height: 128 }, scene, true);
      const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
      ctx.fillStyle = '#1a1c22';
      ctx.fillRect(0, 0, 128, 128);
      ctx.fillStyle = '#ffd77a';
      ctx.font = 'bold 84px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(f + 1), 64, 70);
      tex.update();
      const pm = new StandardMaterial(`ho_mat_pad${f}`, scene);
      pm.diffuseTexture = tex;
      pm.emissiveTexture = tex;
      pm.specularColor = new Color3(0.05, 0.05, 0.05);
      const pad = MeshBuilder.CreateBox(`ho_pad${f}`, { width: 0.55, height: 0.03, depth: 0.55 }, scene);
      pad.position.set(lx, 0.015, row);
      pad.parent = this.car;
      pad.material = pm;
      pad.isPickable = false;
      this.pads.push(pad);
      this.padFloors.push(f);
      void padMatBack;
    }
    // sliding doors: north + south faces, 2 panels each (park inside the wall)
    const matDoor = new StandardMaterial('ho_mat_elevdoor', scene);
    matDoor.diffuseColor = new Color3(0.68, 0.7, 0.74);
    matDoor.specularColor = new Color3(0.4, 0.4, 0.42);
    matDoor.emissiveColor = new Color3(0.68, 0.7, 0.74).scale(0.12);   // reads as metal in the unlit doorway recess
    for (const szg of [1, -1] as const) {
      for (const xg of [-1, 1] as const) {
        const panel = MeshBuilder.CreateBox(`ho_edoor${szg > 0 ? 'N' : 'S'}${xg > 0 ? 'R' : 'L'}`,
          { width: 0.92, height: ELEV_H, depth: 0.08 }, scene);
        panel.position.set(xg * 0.46, ELEV_H / 2, szg * 2.35);
        panel.material = matDoor;
        panel.isPickable = false;
        (szg > 0 ? this.panelsN : this.panelsS).push(panel);
        // static collider (removed while open)
        const bx: ColliderBox = {
          center: new Vector3(xg * 0.46, ELEV_H / 2, szg * 2.35),
          half: new Vector3(0.46, ELEV_H / 2, 0.04),
        };
        this.panelBoxes.push(bx);
        this.map.getColliders().push(bx);
      }
    }
    // car colliders (LIVE boxes — mutated as the car moves => rideable)
    this.floorCol = { center: new Vector3(0, this.y - 0.06, 0), half: new Vector3(1.5, 0.06, 1.5) };
    this.ceilCol = { center: new Vector3(0, this.y + 2.55, 0), half: new Vector3(1.5, 0.05, 1.5) };
    this.map.getColliders().push(this.floorCol, this.ceilCol);
    // call buttons (both pockets, per floor) + indicators
    for (let f = 0; f < FLOORS; f++) {
      for (const szg of [1, -1] as const) {
        const btn = MeshBuilder.CreateBox(`ho_ecall${f}_${szg}`, { width: 0.24, height: 0.4, depth: 0.06 }, scene);
        btn.position.set(1.35, f * FH + 1.35, szg * 2.53);
        const bm = new StandardMaterial(`ho_mat_ecall${f}_${szg}`, scene);
        bm.diffuseColor = new Color3(0.2, 0.21, 0.24);
        bm.specularColor = new Color3(0.1, 0.1, 0.1);
        btn.material = bm;
        btn.isPickable = false;
        const lamp = MeshBuilder.CreateBox(`ho_ecallLamp${f}_${szg}`, { width: 0.1, height: 0.1, depth: 0.02 }, scene);
        lamp.position.set(1.35, f * FH + 1.47, szg * 2.57);
        const lm = new StandardMaterial(`ho_mat_elamp${f}_${szg}`, scene);
        lm.diffuseColor = new Color3(0.25, 0.18, 0.05);
        lm.emissiveColor = new Color3(0.25, 0.18, 0.05);
        lamp.material = lm;
        lamp.isPickable = false;
        this.callButtons.push({ floor: f, x: 1.35, y: f * FH, z: szg * 2.53, lamp, flash: 0 });
      }
    }
    // floor indicators above both doors
    this.hudTexN = this.makeHud('ho_hudN');
    this.hudTexS = this.makeHud('ho_hudS');
    for (const [szg, tex] of [[1, this.hudTexN], [-1, this.hudTexS]] as const) {
      const hud = MeshBuilder.CreateBox(`ho_hud${szg > 0 ? 'N' : 'S'}`, { width: 0.9, height: 0.45, depth: 0.06 }, scene);
      hud.position.set(0, 2.62, szg * 2.56);
      const hm = new StandardMaterial(`ho_mat_hud${szg}`, scene);
      hm.diffuseTexture = tex;
      hm.emissiveTexture = tex;
      hm.specularColor = new Color3(0.05, 0.05, 0.05);
      hud.material = hm;
      hud.isPickable = false;
    }
    this.drawHud();
  }

  private makeHud(name: string): DynamicTexture {
    const tex = new DynamicTexture(name, { width: 256, height: 128 }, this.scene, true);
    return tex;
  }

  private drawHud(): void {
    const label = this.phase === 'moving'
      ? `${this.target + 1} ${this.target * FH + 0.02 > this.y ? '▲' : '▼'}`
      : `${Math.round((this.y - 0.02) / FH) + 1}`;
    for (const tex of [this.hudTexN, this.hudTexS]) {
      const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
      ctx.fillStyle = '#0c0d10';
      ctx.fillRect(0, 0, 256, 128);
      ctx.fillStyle = '#ffb347';
      ctx.font = 'bold 84px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, 128, 68);
      tex.update();
    }
  }

  /** Summon the car to floor f (call button / pad). */
  call(f: number): void {
    if (f < 0 || f >= FLOORS) return;
    if (this.phase === 'idle' && Math.abs(this.y - this.stopY(f)) < 0.05) {
      this.phase = 'opening';       // already here: open the doors
      this.hold = 5;
      return;
    }
    this.target = f;
    if (this.phase !== 'moving') this.phase = 'moving';
    this.drawHud();
  }

  update(dt: number, feet: Vector3): void {
    this.cooldown = Math.max(0, this.cooldown - dt);
    // ── motion ──
    if (this.phase === 'moving') {
      const dist = this.stopY(this.target) - this.y;
      const step = Math.sign(dist) * Math.min(this.speed, Math.max(0.45, Math.abs(dist) * 1.9)) * dt;
      if (Math.abs(dist) <= Math.abs(step) + 0.005) {
        this.y = this.stopY(this.target);
        this.phase = 'opening';
        this.hold = 5;
        this.doorT = Math.min(this.doorT, 0.0);
        this.drawHud();
      } else {
        this.y += step;
      }
      this.car.position.y = this.y;
      this.floorCol.center.y = this.y - 0.06;
      this.ceilCol.center.y = this.y + 2.55;
    } else if (this.phase === 'opening') {
      this.doorT = Math.min(1, this.doorT + dt / 0.45);
      if (this.doorT >= 1) { this.phase = 'open'; this.hold = 5; }
      this.animatePanels();
    } else if (this.phase === 'open') {
      this.hold -= dt;
      this.dwellCheck(dt, feet);
      if (this.hold <= 0) this.beginClose();
    } else if (this.phase === 'closing') {
      this.doorT = Math.max(0, this.doorT - dt / 0.45);
      this.animatePanels();
      if (this.doorT <= 0) {
        if (this.target !== Math.round((this.y - 0.02) / FH)) {
          this.phase = 'moving';
          this.drawHud();
        } else {
          this.phase = 'idle';
        }
      }
    }
  }

  private beginClose(): void {
    // a pad pressed during 'open' sets target + closes first
    this.phase = 'closing';
  }

  private animatePanels(): void {
    const ease = this.doorT * this.doorT * (3 - 2 * this.doorT);
    const set = (panels: Mesh[], szg: 1 | -1): void => {
      for (let i = 0; i < panels.length; i++) {
        const xg = i === 0 ? -1 : 1;
        panels[i].position.x = xg * (0.46 + ease * 0.96);
        panels[i].position.z = szg * (2.35 + ease * 0.09);
      }
    };
    set(this.panelsN, 1);
    set(this.panelsS, -1);
    const open = this.doorT > 0.02;
    const cols = this.map.getColliders();
    for (const bx of this.panelBoxes) {
      const idx = cols.indexOf(bx);
      if (open && idx >= 0) cols.splice(idx, 1);
      else if (!open && idx < 0) cols.push(bx);
    }
  }

  /** Stand-on pads: dwell 0.35 s on a pad => request that floor. */
  private dwellCheck(dt: number, feet: Vector3): void {
    const inCar = Math.abs(feet.x) < 1.45 && Math.abs(feet.z) < 1.45 &&
      feet.y > this.y - 0.25 && feet.y < this.y + 0.95;
    let onFloor = -1;
    if (inCar) {
      for (let i = 0; i < this.pads.length; i++) {
        const p = this.pads[i];
        const wxp = this.car.position.x + p.position.x;
        const wzp = this.car.position.z + p.position.z;
        if (Math.abs(feet.x - wxp) < 0.33 && Math.abs(feet.z - wzp) < 0.33) { onFloor = this.padFloors[i]; break; }
      }
    }
    if (onFloor >= 0 && onFloor !== this.dwellFloor) { this.dwellFloor = onFloor; this.dwell = 0; }
    if (onFloor < 0) { this.dwellFloor = -1; this.dwell = 0; return; }
    this.dwell += dt;
    if (this.dwell > 0.35 && this.cooldown <= 0 && onFloor !== Math.round((this.y - 0.02) / FH)) {
      this.cooldown = 1.2;
      this.dwell = 0;
      this.dwellFloor = -1;
      this.target = onFloor;
      this.beginClose();
    }
  }

  dispose(): void {
    const cols = this.map.getColliders();
    for (const bx of [this.floorCol, this.ceilCol, ...this.panelBoxes]) {
      const i = cols.indexOf(bx);
      if (i >= 0) cols.splice(i, 1);
    }
    this.car?.dispose();
  }
}