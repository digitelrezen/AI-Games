/**
 * CTFMap — 3-floor zigzag hotel.
 * Floor 1 (y=0): Stair LEFT (x=-5.5), z +5→-2.7, y 0→5.5
 * Floor 2 (y=5.5): Stair RIGHT (x=+5.5), z -2.7→+5, y 5.5→11
 * Floor 3 (y=11): solid top
 */
import { Color3, HemisphericLight, MeshBuilder, StandardMaterial, Vector3 } from '@babylonjs/core';
import type { Scene } from '@babylonjs/core';
import { MapBase } from './MapBase';
import type { TeamId } from '../game/GameConfig';

const RISE = 0.5;
const RUN = 0.7;
const N = 11;
const TOTAL_RISE = N * RISE;   // 5.5
const TOTAL_RUN = N * RUN;     // 7.7
const STAIR_W = 3.0;
const STAIR1_X = -5.5;
const STAIR2_X = 5.5;

const ROOM_W = 16;
const ROOM_D = 20;
const HW = ROOM_W / 2;
const HD = ROOM_D / 2;
const WALL_T = 0.3;
const WALL_H = 12;

const Y1 = 0;
const Y2 = TOTAL_RISE;
const Y3 = TOTAL_RISE * 2;

const SZ1 = 5;
const SZ2 = SZ1 - TOTAL_RUN;

export class CTFMap extends MapBase {
  constructor(scene: Scene) { super(scene, 'ctf'); }
  get playerSpawn(): Vector3 { return new Vector3(0, 0, 8); }
  getTeamSpawns(): Record<TeamId, Vector3> {
    return { red: new Vector3(0, 0, 8), blue: new Vector3(STAIR2_X, Y3, 7) };
  }
  outOfBounds(p: Vector3): boolean {
    return Math.abs(p.x) > 10 || Math.abs(p.z) > 12 || p.y < -1 || p.y > 14;
  }

  getGroundHeight(x: number, z: number, _y: number): number {
    const inS1 = Math.abs(x - STAIR1_X) <= STAIR_W / 2;
    const inS2 = Math.abs(x - STAIR2_X) <= STAIR_W / 2;

    if (z >= SZ2 && z <= SZ1) {
      if (inS1) {
        const t = (SZ1 - z) / TOTAL_RUN;
        return Y1 + t * TOTAL_RISE;
      }
      if (inS2) {
        const t = (z - SZ2) / TOTAL_RUN;
        return Y2 + t * TOTAL_RISE;
      }
      return Y2;
    }
    if (z < SZ2) return Y2;
    if (z > SZ1) {
      if (x > 0) return Y3;
      return Y1;
    }
    return Y1;
  }

  build(): void {
    const S = this.scene;
    const V3 = Vector3;

    const mWall = new StandardMaterial('ctf_wall', S);
    mWall.diffuseColor = new Color3(0.7, 0.65, 0.55);
    mWall.specularColor = new Color3(0.05, 0.05, 0.05);

    const mFloor1 = new StandardMaterial('ctf_floor1', S);
    mFloor1.diffuseColor = new Color3(0.5, 0.48, 0.42);
    mFloor1.specularColor = new Color3(0.03, 0.03, 0.03);

    const mFloor2 = new StandardMaterial('ctf_floor2', S);
    mFloor2.diffuseColor = new Color3(0.45, 0.5, 0.55);
    mFloor2.specularColor = new Color3(0.03, 0.03, 0.03);

    const mFloor3 = new StandardMaterial('ctf_floor3', S);
    mFloor3.diffuseColor = new Color3(0.4, 0.45, 0.55);
    mFloor3.specularColor = new Color3(0.03, 0.03, 0.03);

    const mStair = new StandardMaterial('ctf_stair', S);
    mStair.diffuseColor = new Color3(0.55, 0.5, 0.4);
    mStair.specularColor = new Color3(0.1, 0.1, 0.1);

    const mNosing = new StandardMaterial('ctf_nosing', S);
    mNosing.diffuseColor = new Color3(0.9, 0.85, 0.7);
    mNosing.emissiveColor = new Color3(0.15, 0.13, 0.08);

    const mGround = new StandardMaterial('ctf_gnd', S);
    mGround.diffuseColor = new Color3(0.3, 0.35, 0.3);
    mGround.specularColor = new Color3(0.02, 0.02, 0.02);

    // ── GROUND ──
    const gnd = MeshBuilder.CreateBox('ctf_gnd', { width: 30, height: 0.4, depth: 30 }, S);
    gnd.position = new V3(0, -0.2, 0);
    gnd.material = mGround;

    // ── FLOOR 1 (y=0): full depth solid ──
    const f1 = MeshBuilder.CreateBox('ctf_f1', { width: ROOM_W, height: 0.2, depth: ROOM_D }, S);
    f1.position = new V3(0, 0.1, 0);
    f1.material = mFloor1;

    // ── FLOOR 2 (y=5.5): slab with stair 1 hole + elevator hole ──
    const f2bD = SZ2 - (-HD);
    const f2b = MeshBuilder.CreateBox('ctf_f2b', { width: ROOM_W, height: 0.2, depth: f2bD }, S);
    f2b.position = new V3(0, Y2 - 0.1, (-HD + SZ2)/2);
    f2b.material = mFloor2;
    const f2fD = HD - SZ1;
    const f2f = MeshBuilder.CreateBox('ctf_f2f', { width: ROOM_W, height: 0.2, depth: f2fD }, S);
    f2f.position = new V3(0, Y2 - 0.1, SZ1 + f2fD/2);
    f2f.material = mFloor2;
    const midD = SZ1 - SZ2;
    const midY = Y2 - 0.1;
    const midZ = (SZ2 + SZ1) / 2;
    const m1 = MeshBuilder.CreateBox('ctf_f2m1', { width: 1, height: 0.2, depth: midD }, S);
    m1.position = new V3(-HW + 0.5, midY, midZ);
    m1.material = mFloor2;
    const m2 = MeshBuilder.CreateBox('ctf_f2m2', { width: 2, height: 0.2, depth: midD }, S);
    m2.position = new V3(-3, midY, midZ);
    m2.material = mFloor2;
    const m3 = MeshBuilder.CreateBox('ctf_f2m3', { width: 6, height: 0.2, depth: midD }, S);
    m3.position = new V3(5, midY, midZ);
    m3.material = mFloor2;

    // ── FLOOR 3 (y=11): right half of front ──
    const f3d = HD - SZ1;
    const f3 = MeshBuilder.CreateBox('ctf_f3', { width: HW, height: 0.2, depth: f3d }, S);
    f3.position = new V3(HW/2, Y3 - 0.1, SZ1 + f3d/2);
    f3.material = mFloor3;

    // ── STAIR 1 (left, front→back) ──
    for (let i = 0; i < N; i++) {
      const step = MeshBuilder.CreateBox(`ctf_s1_${i}`, { width: STAIR_W, height: RISE, depth: RUN }, S);
      step.position = new V3(STAIR1_X, Y1 + (i + 0.5) * RISE, SZ1 - (i + 0.5) * RUN);
      step.material = mStair;
      const nos = MeshBuilder.CreateBox(`ctf_s1n_${i}`, { width: STAIR_W, height: 0.04, depth: 0.12 }, S);
      nos.position = new V3(STAIR1_X, Y1 + (i+1) * RISE - 0.02, SZ1 - (i+1) * RUN + 0.06);
      nos.material = mNosing;
    }
    const swD = TOTAL_RUN + 0.4;
    const swZ = (SZ1 + SZ2) / 2;
    const s1wR = MeshBuilder.CreateBox('ctf_s1wR', { width: WALL_T, height: WALL_H, depth: swD }, S);
    s1wR.position = new V3(STAIR1_X + STAIR_W/2 + WALL_T/2, WALL_H/2, swZ);
    s1wR.material = mWall;
    this.addBoxCollider(s1wR.position, new V3(WALL_T/2, WALL_H/2, swD/2));
    const s1wL = MeshBuilder.CreateBox('ctf_s1wL', { width: WALL_T, height: WALL_H, depth: swD }, S);
    s1wL.position = new V3(STAIR1_X - STAIR_W/2 - WALL_T/2, WALL_H/2, swZ);
    s1wL.material = mWall;
    this.addBoxCollider(s1wL.position, new V3(WALL_T/2, WALL_H/2, swD/2));
    const s1back = MeshBuilder.CreateBox('ctf_s1back', { width: STAIR_W + WALL_T*2, height: TOTAL_RISE + 0.5, depth: WALL_T }, S);
    s1back.position = new V3(STAIR1_X, (TOTAL_RISE + 0.5)/2, SZ2 - WALL_T/2);
    s1back.material = mWall;
    this.addBoxCollider(s1back.position, new V3((STAIR_W+WALL_T*2)/2, (TOTAL_RISE+0.5)/2, WALL_T/2));

    // ── STAIR 2 (right, back→front) ──
    for (let i = 0; i < N; i++) {
      const step = MeshBuilder.CreateBox(`ctf_s2_${i}`, { width: STAIR_W, height: RISE, depth: RUN }, S);
      step.position = new V3(STAIR2_X, Y2 + (i + 0.5) * RISE, SZ2 + (i + 0.5) * RUN);
      step.material = mStair;
      const nos = MeshBuilder.CreateBox(`ctf_s2n_${i}`, { width: STAIR_W, height: 0.04, depth: 0.12 }, S);
      nos.position = new V3(STAIR2_X, Y2 + (i+1) * RISE - 0.02, SZ2 + (i+1) * RUN - 0.06);
      nos.material = mNosing;
    }
    const s2wL = MeshBuilder.CreateBox('ctf_s2wL', { width: WALL_T, height: WALL_H, depth: swD }, S);
    s2wL.position = new V3(STAIR2_X - STAIR_W/2 - WALL_T/2, Y2 + WALL_H/2, swZ);
    s2wL.material = mWall;
    this.addBoxCollider(s2wL.position, new V3(WALL_T/2, WALL_H/2, swD/2));
    const s2wR = MeshBuilder.CreateBox('ctf_s2wR', { width: WALL_T, height: WALL_H, depth: swD }, S);
    s2wR.position = new V3(STAIR2_X + STAIR_W/2 + WALL_T/2, Y2 + WALL_H/2, swZ);
    s2wR.material = mWall;
    this.addBoxCollider(s2wR.position, new V3(WALL_T/2, WALL_H/2, swD/2));
    const s2back = MeshBuilder.CreateBox('ctf_s2back', { width: STAIR_W + WALL_T*2, height: TOTAL_RISE + 0.5, depth: WALL_T }, S);
    s2back.position = new V3(STAIR2_X, Y2 + (TOTAL_RISE + 0.5)/2, SZ1 + WALL_T/2);
    s2back.material = mWall;
    this.addBoxCollider(s2back.position, new V3((STAIR_W+WALL_T*2)/2, (TOTAL_RISE+0.5)/2, WALL_T/2));

    // ── OUTER WALLS ──
    const dw = 2.5, dh = 2.5;
    const segW = (ROOM_W - dw) / 2;
    const wf1 = MeshBuilder.CreateBox('ctf_wf1', { width: segW, height: WALL_H, depth: WALL_T }, S);
    wf1.position = new V3(-dw/2 - segW/2, WALL_H/2, HD);
    wf1.material = mWall; this.addBoxCollider(wf1.position, new V3(segW/2, WALL_H/2, WALL_T/2));
    const wf2 = MeshBuilder.CreateBox('ctf_wf2', { width: segW, height: WALL_H, depth: WALL_T }, S);
    wf2.position = new V3(dw/2 + segW/2, WALL_H/2, HD);
    wf2.material = mWall; this.addBoxCollider(wf2.position, new V3(segW/2, WALL_H/2, WALL_T/2));
    const wlint = MeshBuilder.CreateBox('ctf_wlint', { width: dw, height: WALL_H - dh, depth: WALL_T }, S);
    wlint.position = new V3(0, dh + (WALL_H-dh)/2, HD);
    wlint.material = mWall; this.addBoxCollider(wlint.position, new V3(dw/2, (WALL_H-dh)/2, WALL_T/2));
    const wb = MeshBuilder.CreateBox('ctf_wb', { width: ROOM_W, height: WALL_H, depth: WALL_T }, S);
    wb.position = new V3(0, WALL_H/2, -HD);
    wb.material = mWall; this.addBoxCollider(wb.position, new V3(HW, WALL_H/2, WALL_T/2));
    const wl = MeshBuilder.CreateBox('ctf_wl', { width: WALL_T, height: WALL_H, depth: ROOM_D }, S);
    wl.position = new V3(-HW, WALL_H/2, 0);
    wl.material = mWall; this.addBoxCollider(wl.position, new V3(WALL_T/2, WALL_H/2, HD));
    const wr = MeshBuilder.CreateBox('ctf_wr', { width: WALL_T, height: WALL_H, depth: ROOM_D }, S);
    wr.position = new V3(HW, WALL_H/2, 0);
    wr.material = mWall; this.addBoxCollider(wr.position, new V3(WALL_T/2, WALL_H/2, HD));

    // ── LIGHT ──
    const hemi = new HemisphericLight('ctf_hemi', new V3(0, 1, 0), S);
    hemi.intensity = 1.0;
    hemi.diffuse = new Color3(1, 0.95, 0.9);
    hemi.groundColor = new Color3(0.2, 0.18, 0.15);

    console.log('[CTFMap] 3F zigzag hotel');
  }
}
