/**
 * StaircaseMap — the STAIRWELL (rebuilt 2026-12-11, user: "can you make this
 * a stair well with walls and an exit door on each level?").
 *
 * Flat grass field + a full-height walled stairwell housing the six-level
 * switchback tower, and NOTHING else. Every climbable level gets an exit:
 *
 *   level 0.0  entrance door ............ south face (ground)
 *   level 3.5  exit door + balcony ...... south face (landing m0)
 *   level 7.0  exit door + balcony ...... north face (deck m0)
 *   level 10.5 exit door + balcony ...... south face (landing m1)
 *   level 14.0 exit door + balcony ...... north face (deck m1)
 *   level 17.5 exit door + balcony ...... south face (landing m2)
 *   level 21.0 exit door + balcony ...... north face (SUMMIT)
 *
 * Doors are DoorEntity slabs (1.0 × 2.2) hinged at the west jamb, swinging
 * OUTWARD over their balcony; the closed collider lives in the map's live
 * collider array and is spliced out the instant the door opens. Game.update
 * pumps the swing animation + the E edge (nearest door ON ITS OWN LEVEL —
 * isInInteractRange is horizontal-only, so the vertical delta from
 * centerPos.y - 1.1 breaks ties between stacked doors).
 *
 * Construction rules honored (the repo's stairwell scar tissue):
 *   - every box uses POSITIVE dimensions (negative silently inverts halved)
 *   - walls sit FLUSH against every plate (TOWER rects; matchedSummit tower)
 *   - door openings are composed wall-segment gaps + lintel bands, never
 *     overlapping solids across the climbing lanes
 *   - walls rise to y=23.5: a 2.5 m crown above the 21.0 summit — the jump
 *     apex (~22) cannot clear it, so the shell contains the player
 *   - 0.9 m balcony parapets: fall-proof edges that auto-step cannot climb
 *   - this map's dispose() prefix-sweeps sc_/sb_ meshes + doors + lights and
 *     clears colliders (MapBase's filter knows arena/range names only)
 */
import { Color3, HemisphericLight, MeshBuilder, PointLight, StandardMaterial, Vector3 } from '@babylonjs/core';
import type { Scene } from '@babylonjs/core';
import { MapBase } from './MapBase';
import { buildSwitchbackTower, TOWER } from './SwitchbackTower';
import { DoorEntity } from './DoorEntity';
import type { EventBus } from '../events/EventBus';
import type { TeamId } from '../game/GameConfig';

// Tower sits centered on the origin (raw footprint x[9..15.5] → shifted).
const OX = -12.25;
const OZ = -3;

const WALL_T = 0.3;          // wall thickness
const WALL_TOP = 23.5;       // crown 2.5 m above the summit floor
const DOOR_W = 1.0;          // DoorEntity slab width — openings match exactly
const DOOR_H = 2.2;          // DoorEntity slab height
const DOOR_X0 = 11.7;        // door column x[11.7..12.7] (plate center 12.2)
const DOOR_X1 = DOOR_X0 + DOOR_W;
const SOUTH_DOORS = [0, 3.5, 10.5, 17.5];   // entrance + landing levels
const NORTH_DOORS = [7, 14, 21];            // deck levels + summit
const PARAPET_H = 0.9;       // balcony edge height (> auto-step 0.55)

export class StaircaseMap extends MapBase {
  readonly doors: DoorEntity[] = [];
  private eventBus: EventBus;

  constructor(scene: Scene, eventBus: EventBus) {
    super(scene, 'staircase');
    this.eventBus = eventBus;
  }

  /** South of the entrance door, facing +z → the stairwell is straight ahead. */
  get playerSpawn(): Vector3 {
    return new Vector3(0, 0, -9);
  }

  getTeamSpawns(): Record<TeamId, Vector3> {
    return { red: new Vector3(-8, 0, -9), blue: new Vector3(8, 0, 9) };
  }

  outOfBounds(p: Vector3): boolean {
    // Roomy field; Y ceiling clears the 23.5 wall crown + jump headroom.
    return p.x > 30 || p.x < -30 || p.z > 30 || p.z < -30 || p.y < -5 || p.y > 26;
  }

  build(): void {
    const scene = this.scene;

    // ─── GRASS FIELD (visual only — flat map, standing plane y=0) ───
    const matGround = new StandardMaterial('sc_g', scene);
    matGround.diffuseColor = new Color3(0.2, 0.8, 0.2);
    matGround.specularColor = new Color3(0.1, 0.1, 0.1);
    const ground = MeshBuilder.CreateBox('sc_ground', { width: 60, height: 0.4, depth: 60 }, scene);
    ground.position.set(0, -0.2, 0);
    ground.material = matGround;
    ground.isPickable = false;

    // ─── THE TOWER (matchedSummit → shell-flush plates; summit top 21.0) ───
    buildSwitchbackTower(
      scene,
      (cx, cy, cz, hw, hh, hd) => this.addBoxCollider(new Vector3(cx, cy, cz), new Vector3(hw, hh, hd)),
      { ox: OX, oz: OZ, matchedSummit: true },
    );

    // ─── MATERIALS for the shell ───
    const matWall = new StandardMaterial('sc_wallmat', scene);
    matWall.diffuseColor = new Color3(0.72, 0.66, 0.55);   // sandstone
    matWall.specularColor = new Color3(0.08, 0.08, 0.08);
    const matConc = new StandardMaterial('sc_concmat', scene);
    matConc.diffuseColor = new Color3(0.55, 0.55, 0.58);   // balcony concrete
    matConc.specularColor = new Color3(0.1, 0.1, 0.1);

    // Box in TOWER-LOCAL coords (offset applied here — meshes AND colliders).
    const wb = (x: number, y: number, z: number, w: number, h: number, d: number, mat: StandardMaterial, id: string): void => {
      const m = MeshBuilder.CreateBox(id, { width: w, height: h, depth: d }, scene);
      m.position.set(x + OX, y, z + OZ);
      m.material = mat;
      m.isPickable = false;
      this.addBoxCollider(new Vector3(x + OX, y, z + OZ), new Vector3(w / 2, h / 2, d / 2));
    };

    // ─── WALL SHELL: west/east solids + segmented south/north faces ───
    // Interior rect = x[10..14.4] × z[-2..5.35] — every plate butts flush.
    const midZ = (TOWER.LAND_Z0 + TOWER.DECK_Z1) / 2;           // 1.675
    const depthZ = TOWER.DECK_Z1 - TOWER.LAND_Z0;               // 7.35
    wb(9.85, WALL_TOP / 2, midZ, WALL_T, WALL_TOP, depthZ, matWall, 'sc_wal_west');
    wb(14.55, WALL_TOP / 2, midZ, WALL_T, WALL_TOP, depthZ, matWall, 'sc_wal_east');

    // A door face = two full-height side strips + column bands between the
    // openings (openings left empty; the band above an opening is its lintel).
    const doorFace = (zFace: number, floors: number[], prefix: string): void => {
      wb(10.7, WALL_TOP / 2, zFace, DOOR_X0 - 9.7, WALL_TOP, WALL_T, matWall, prefix + '_stripL');
      wb(13.7, WALL_TOP / 2, zFace, 14.7 - DOOR_X1, WALL_TOP, WALL_T, matWall, prefix + '_stripR');
      let cursor = 0;
      let bi = 0;
      for (const F of floors) {
        if (F > cursor + 0.01) {
          const bandH = F - cursor;
          wb(12.2, cursor + bandH / 2, zFace, DOOR_W, bandH, WALL_T, matWall, `${prefix}_band${bi++}`);
        }
        cursor = F + DOOR_H;
      }
      if (cursor < WALL_TOP - 0.01) {
        const bandH = WALL_TOP - cursor;
        wb(12.2, cursor + bandH / 2, zFace, DOOR_W, bandH, WALL_T, matWall, `${prefix}_band${bi++}`);
      }
    };
    doorFace(-2.15, SOUTH_DOORS, 'sc_wal_south');
    doorFace(5.5, NORTH_DOORS, 'sc_wal_north');

    // ─── BALCONIES (one per exit level) + 0.9 m parapets ───
    const balcony = (F: number, side: 's' | 'n'): void => {
      const zSign = side === 's' ? -1 : 1;
      const wallFaceZ = side === 's' ? -2.3 : 5.65;            // outer wall face
      const slabCz = wallFaceZ + zSign * 0.8;                  // 1.6 m deep slab
      wb(12.2, F - 0.125, slabCz, 2.0, 0.25, 1.6, matConc, `sc_bal_${side}${Math.round(F * 10)}`);
      const parZ = wallFaceZ + zSign * (1.6 - 0.075);          // outer parapet
      wb(12.2, F + PARAPET_H / 2, parZ, 2.0, PARAPET_H, 0.15, matConc, `sc_par_${side}o${Math.round(F * 10)}`);
      wb(DOOR_X0 - 0.425, F + PARAPET_H / 2, slabCz, 0.15, PARAPET_H, 1.6, matConc, `sc_par_${side}l${Math.round(F * 10)}`);
      wb(DOOR_X1 + 0.425, F + PARAPET_H / 2, slabCz, 0.15, PARAPET_H, 1.6, matConc, `sc_par_${side}r${Math.round(F * 10)}`);
    };
    for (const F of [3.5, 10.5, 17.5]) balcony(F, 's');
    for (const F of [7, 14, 21]) balcony(F, 'n');

    // ─── DOORS: hinged at the west jamb, swinging OUTWARD over balconies ───
    // South wall plane z=-2.15: +PI/2 swings the slab toward -z (outward).
    // North wall plane z=5.5: -PI/2 swings toward +z (outward).
    for (const F of SOUTH_DOORS) {
      this.doors.push(new DoorEntity(this.scene, this.eventBus,
        new Vector3(OX + DOOR_X0, F, OZ - 2.15), new Vector3(1, 0, 0), Math.PI / 2,
        `sc_door_s${Math.round(F * 10)}`));
    }
    for (const F of NORTH_DOORS) {
      this.doors.push(new DoorEntity(this.scene, this.eventBus,
        new Vector3(OX + DOOR_X0, F, OZ + 5.5), new Vector3(1, 0, 0), -Math.PI / 2,
        `sc_door_n${Math.round(F * 10)}`));
    }
    // Bind to the LIVE collider array (same instance the controllers hold):
    // opening splices the closed collider out instantly.
    for (const d of this.doors) d.setColliders(this.getColliders());

    // ─── LIGHTS: hemi daylight + three warm interior lamps ───
    const light = new HemisphericLight('sc_light', new Vector3(0, 1, 0), scene);
    light.intensity = 1.2;
    for (let i = 0; i < 3; i++) {
      const pl = new PointLight(`sc_il${i}`, new Vector3(OX + 12.2, 5 + i * 7, OZ + 1.7), scene);
      pl.intensity = 0.75;
      pl.diffuse = new Color3(1, 0.95, 0.85);
      pl.range = 14;
    }

    console.log('[StaircaseMap] built: WALLED STAIRWELL + 6-level switchback tower — 7 doors ' +
      `(entry + one exit per level), balconies, summit 21.0, walls to ${WALL_TOP}. Nothing else.`);
  }

  // Sweep the doors, then the sc_ and sb_ meshes + lights, then clear
  // colliders. MapBase.dispose's prefix filter doesn't know these names —
  // ghost-geometry leak fixed 2026-12-11; prefix sweeps here are exact
  // because only one map is live at a time.
  dispose(): void {
    for (const d of this.doors) d.dispose();
    this.doors.length = 0;
    const deadMats = new Set<StandardMaterial>();
    for (const m of [...this.scene.meshes]) {
      if (!(m.name.startsWith('sc_') || m.name.startsWith('sb_'))) continue;
      const mat = m.material as StandardMaterial | null;
      if (mat && !deadMats.has(mat)) {
        deadMats.add(mat);
        mat.dispose();
      }
      m.dispose(false, true);
    }
    for (const l of [...this.scene.lights]) {
      if (l.name.startsWith('sc_')) l.dispose();
    }
    this.colliders.length = 0;
  }
}