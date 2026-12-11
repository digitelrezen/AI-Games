/**
 * SwitchbackTower — the six-level exterior switchback tower, shared builder.
 * Lifted out of TrainingMap (2026-12-11) because the StaircaseMap rebuild
 * hosts the SAME tower — there as an open landmark, there as the core of a
 * walled stairwell with an exit door on every level.
 *
 * Geometry contract (do NOT regress — verified by the climb batteries):
 *   - steps 0.5 rise / 0.35 run / 7 per flight, lane width 2.0 (positive
 *     dims only — a negative box dimension silently inverts the collider)
 *   - every transition is a single 0.5 m auto-step; every platform is a
 *     solid walkable slab (solid-box + auto-step climbing, no heightfield)
 *   - THREE U-TURN MODULES × two levels each; summit top y = 21.0
 *   - every mesh/collider is named sb_*
 *
 * TOWER exports the layout RECTANGLES in tower-local coordinates so maps
 * that wrap the tower in architecture (StaircaseMap's stairwell shell) can
 * sit flush against every plate. Single source of truth: the builder below
 * constructs FROM these constants.
 */
import { Color3, MeshBuilder, StandardMaterial } from '@babylonjs/core';
import type { Scene } from '@babylonjs/core';

export const TOWER = {
  RISE: 0.5,                                  // m per step
  RUN: 0.35,                                  // m per step
  STEPS: 7,                                   // steps per flight (= one level, 3.5 m)
  STAIR_W: 2.0,                               // lane width
  MODULES: 3,                                 // 3 modules × 2 levels = 6 levels
  MODULE_H: 2 * 7 * 0.5,                      // 7.0 m per U-turn module
  SUMMIT_TOP: 21.0,
  // Rectangles (tower-local):
  PLATE_X0: 10, PLATE_X1: 14.4,               // landings/decks/(matched) summit span x
  LANE_AX: 11,                                // flight A lane center (x[10..12])
  LANE_BX: 13.4,                              // flight B lane center (x[12.4..14.4])
  LAND_Z0: -2, LAND_Z1: 0.5,                  // landing (turn-around) plates
  FLT_Z1: 0.5 + 7 * 0.35,                     // 2.95 — flight band z[LAND_Z1 .. FLT_Z1]
  DECK_Z0: 2.95, DECK_Z1: 5.35,               // deck plates (and matched summit)
  SUMMIT_WIDE: { cx: 12.25, cz: 5.45, w: 6.5, d: 5.0 }, // classic wide lookout pad
} as const;

export interface SwitchbackOpts {
  /** Shift the whole tower (world offset applied to meshes AND colliders).
   *  Default 0,0 = the original TrainingMap-east-yard position. */
  ox?: number;
  oz?: number;
  /** true = the summit pad gets the SAME footprint as the decks (4.4×2.4,
   *  flush against the shell walls) instead of the classic wide lookout —
   *  StaircaseMap's stairwell walls sit flush against every plate. */
  matchedSummit?: boolean;
}

/** Registers one solid box: visual mesh + collider half-extents (hw/hh/hd). */
export type TowerColliderSink = (
  cx: number, cy: number, cz: number,
  hw: number, hh: number, hd: number,
) => void;

export function buildSwitchbackTower(
  scene: Scene,
  addCollider: TowerColliderSink,
  opts: SwitchbackOpts = {},
): void {
  const ox = opts.ox ?? 0;
  const oz = opts.oz ?? 0;
  const T = TOWER;

  // Same palette as the TrainingMap interior stairs (bright blue steps,
  // cyan walkable platforms) so the tower reads identically on both maps.
  const mat = new StandardMaterial('sb_mat_steps', scene);
  mat.diffuseColor = new Color3(0, 0, 1);
  mat.specularColor = new Color3(0, 0, 0.3);
  const platMat = new StandardMaterial('sb_mat_plat', scene);
  platMat.diffuseColor = new Color3(0, 1, 1);
  platMat.specularColor = new Color3(0, 0.3, 0.3);

  const landCx = (T.PLATE_X0 + T.PLATE_X1) / 2;        // 12.2
  const landCz = (T.LAND_Z0 + T.LAND_Z1) / 2;          // -0.75
  const landDepth = T.LAND_Z1 - T.LAND_Z0;             // 2.5 POSITIVE (halves!)
  const plateW = T.PLATE_X1 - T.PLATE_X0;              // 4.4
  const deckCz = (T.DECK_Z0 + T.DECK_Z1) / 2;          // 4.15
  const deckD = T.DECK_Z1 - T.DECK_Z0;                 // 2.4

  const box = (
    x: number, y: number, z: number,
    w: number, h: number, d: number,
    m: StandardMaterial, id: string,
  ): void => {
    const mesh = MeshBuilder.CreateBox(id, { width: w, height: h, depth: d }, scene);
    mesh.position.set(x + ox, y, z + oz);
    mesh.material = m;
    mesh.isPickable = false;
    addCollider(x + ox, y, z + oz, w / 2, h / 2, d / 2);
  };

  for (let m = 0; m < T.MODULES; m++) {
    const B = m * T.MODULE_H;
    const tag = '_m' + m;

    // Flight A: climbs -z toward the landing. Step i (top B+(i+1)*RISE)
    // center z = LAND_Z1 + (STEPS-i)*RUN - RUN/2; top step flush at the landing.
    for (let i = 0; i < T.STEPS; i++) {
      const z = T.LAND_Z1 + (T.STEPS - i) * T.RUN - T.RUN / 2;
      const topY = B + (i + 1) * T.RISE;
      box(T.LANE_AX, topY - T.RISE / 2, z, T.STAIR_W, T.RISE, T.RUN, mat, 'sb_a' + tag + '_' + i);
    }

    // Landing: turn-around slab spanning BOTH lanes; top B+3.5.
    box(landCx, B + T.STEPS * T.RISE - 0.125, landCz, plateW, 0.25, landDepth, platMat, 'sb_land' + tag);

    // Flight B: the OPPOSITE direction — climbs +z back past flight A's
    // z-band in the adjacent lane. Step j (top B+3.5+(j+1)*RISE).
    for (let j = 0; j < T.STEPS; j++) {
      const z = T.LAND_Z1 + j * T.RUN + T.RUN / 2;
      const topY = B + T.STEPS * T.RISE + (j + 1) * T.RISE;
      box(T.LANE_BX, topY - T.RISE / 2, z, T.STAIR_W, T.RISE, T.RUN, mat, 'sb_b' + tag + '_' + j);
    }

    // Deck: top B+7.0 — beyond flight B's top step. The summit module gets
    // the wide lookout pad UNLESS matchedSummit (shell-flush) is requested.
    if (m === T.MODULES - 1 && !opts.matchedSummit) {
      const S = T.SUMMIT_WIDE;
      box(S.cx, B + T.MODULE_H - 0.125, S.cz, S.w, 0.25, S.d, platMat, 'sb_summit');
    } else {
      const id = m === T.MODULES - 1 ? 'sb_summit' : 'sb_deck' + tag;
      box(landCx, B + T.MODULE_H - 0.125, deckCz, plateW, 0.25, deckD, platMat, id);
    }
  }
}