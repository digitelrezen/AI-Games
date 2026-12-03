import { Vector3 } from '@babylonjs/core';
import type { ColliderBox } from '../maps/MapBase';

/**
 * Pathfinding interface for AI movement (task 10).
 *
 * Enemy brains and (later) bot brains call `findPath` and then follow the
 * returned waypoints. The interface is the swap seam: `PathGrid` ships as
 * the default implementation; a real navmesh (RecastJS plugin or an
 * imported baked mesh) can be dropped in later without touching the brains.
 */
export interface IPathfinder {
  /** Waypoints start -> goal (both inclusive), world space, or null when unreachable. */
  findPath(start: Vector3, goal: Vector3): Vector3[] | null;
  /** Short description of the solver (readouts / diagnostics). */
  readonly dimensions: string;
}

/**
 * A* over a coarse 2-D grid.
 *
 * v9.38 ships NO NavMesh class in @babylonjs/core (Navigation is a
 * RecastJS plugin that needs an external WASM library + worker URL), so
 * the game ships its own grid pathfinder. The arena is 80x80 m with a
 * handful of box colliders: a 1 m cell grid is 6400 cells, and an A* over
 * it runs in well under a millisecond — cheap enough to re-plan on demand
 * (brains re-plan every ~0.5 s while chasing).
 *
 * Blocked cells come straight from the map's `getColliders()` boxes —
 * the same colliders the player pushes against, so a path is never
 * "walkable" in a spot the player can't stand.
 */
export class PathGrid implements IPathfinder {
  private nx: number;
  private nz: number;
  private cell: number;
  private originX: number;
  private originZ: number;
  private blocked: Uint8Array;
  /** scratch buffers (reused across calls — brains path-finder a lot) */
  private gScore: Float32Array;
  private cameFrom: Int32Array;
  private closed: Uint8Array;
  private openIdx: Int32Array;
  private heap: number[] = [];
  private fHeap: number[] = [];

  constructor(arenaSize: number, cellSize: number, colliders: ColliderBox[]) {
    this.cell = cellSize;
    this.nx = Math.max(8, Math.round(arenaSize / cellSize));
    this.nz = this.nx;
    this.originX = -arenaSize / 2;
    this.originZ = -arenaSize / 2;
    const n = this.nx * this.nz;
    this.blocked = new Uint8Array(n);
    this.gScore = new Float32Array(n);
    this.cameFrom = new Int32Array(n);
    this.closed = new Uint8Array(n);
    this.openIdx = new Int32Array(n).fill(-1);

    for (const box of colliders) {
      const x0 = Math.floor((box.center.x - box.half.x - this.originX) / this.cell);
      const x1 = Math.floor((box.center.x + box.half.x - this.originX) / this.cell);
      const z0 = Math.floor((box.center.z - box.half.z - this.originZ) / this.cell);
      const z1 = Math.floor((box.center.z + box.half.z - this.originZ) / this.cell);
      for (let z = Math.max(0, z0); z <= Math.min(this.nz - 1, z1); z++) {
        for (let x = Math.max(0, x0); x <= Math.min(this.nx - 1, x1); x++) {
          this.blocked[z * this.nx + x] = 1;
        }
      }
    }
  }

  /** Grid dimensions (readout / diagnostics). */
  get dimensions(): string {
    return `${this.nx}x${this.nz} @ ${this.cell} m`;
  }

  isWalkableWorld(x: number, z: number): boolean {
    const cx = Math.floor((x - this.originX) / this.cell);
    const cz = Math.floor((z - this.originZ) / this.cell);
    return cx >= 0 && cz >= 0 && cx < this.nx && cz < this.nz && this.blocked[cz * this.nx + cx] === 0;
  }

  private cellIndex(x: number, z: number): number {
    return z * this.nx + x;
  }

  private worldOf(cx: number, cz: number): Vector3 {
    return new Vector3(this.originX + (cx + 0.5) * this.cell, 0, this.originZ + (cz + 0.5) * this.cell);
  }

  /** Nearest free cell to (cx,cz) via expanding rings (start/goal may sit
   *  inside a collider box when an entity is shoved against a wall). */
  private nearestFree(cx: number, cz: number, maxRing = 8): number {
    if (cx >= 0 && cz >= 0 && cx < this.nx && cz < this.nz && !this.blocked[this.cellIndex(cx, cz)]) {
      return this.cellIndex(cx, cz);
    }
    for (let r = 1; r <= maxRing; r++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          const x = cx + dx, z = cz + dz;
          if (x < 0 || z < 0 || x >= this.nx || z >= this.nz) continue;
          if (!this.blocked[this.cellIndex(x, z)]) return this.cellIndex(x, z);
        }
      }
    }
    return -1;
  }

  findPath(start: Vector3, goal: Vector3): Vector3[] | null {
    const sc = this.toCell(start), gc = this.toCell(goal);
    if (sc < 0 || gc < 0) return null;

    const s = this.nearestFree(this.cx(sc), this.cz(sc));
    const g = this.nearestFree(this.cx(gc), this.cz(gc));
    if (s < 0 || g < 0) return null;

    this.gScore.fill(Infinity);
    this.cameFrom.fill(-1);
    this.closed.fill(0);
    this.openIdx.fill(-1);
    this.heap.length = 0;

    this.gScore[s] = 0;
    this.pushHeap(s, this.hOctile(this.cx(s), this.cz(s), this.cx(g), this.cz(g)));

    const DX = [1, -1, 0, 0, 1, 1, -1, -1];
    const DZ = [0, 0, 1, -1, 1, -1, 1, -1];
    const COST = [1, 1, 1, 1, 1.41421356, 1.41421356, 1.41421356, 1.41421356];
    let found = false;

    while (this.heap.length > 0) {
      const cur = this.popHeap();
      if (cur === g) { found = true; break; }
      if (this.closed[cur]) continue;
      this.closed[cur] = 1;
      const cx = this.cx(cur), cz = this.cz(cur);

      for (let d = 0; d < 8; d++) {
        const nx = cx + DX[d], nz = cz + DZ[d];
        if (nx < 0 || nz < 0 || nx >= this.nx || nz >= this.nz) continue;
        const ni = this.cellIndex(nx, nz);
        if (this.blocked[ni] || this.closed[ni]) continue;
        // no corner cutting through blocked diagonals
        if (DX[d] !== 0 && DZ[d] !== 0) {
          if (this.blocked[this.cellIndex(cx + DX[d], cz)] || this.blocked[this.cellIndex(cx, cz + DZ[d])]) continue;
        }
        const ng = this.gScore[cur] + COST[d];
        if (ng < this.gScore[ni]) {
          this.gScore[ni] = ng;
          this.cameFrom[ni] = cur;
          const f = ng + this.hOctile(nx, nz, this.cx(g), this.cz(g));
          if (this.openIdx[ni] >= 0) {
            this.updateHeap(ni, f);
          } else {
            this.pushHeap(ni, f);
          }
        }
      }
    }

    if (!found) return null;

    const cells: number[] = [];
    let c = g;
    while (c !== -1) {
      cells.push(c);
      if (c === s) break;
      c = this.cameFrom[c];
    }
    cells.reverse();

    // waypoint simplification: keep only cells where direction changes
    // (string-pull-lite) so brains get ~3-8 waypoints instead of one per cell
    const pts: Vector3[] = [];
    for (let i = 0; i < cells.length; i++) {
      const prev = cells[i - 1], next = cells[i + 1];
      if (i === 0 || i === cells.length - 1 || !prev || !next) {
        pts.push(this.worldOf(this.cx(cells[i]), this.cz(cells[i])));
        continue;
      }
      const ax = this.cx(prev), az = this.cz(prev);
      const bx = this.cx(cells[i]), bz = this.cz(cells[i]);
      const dx2 = this.cx(next), dz2 = this.cz(next);
      const cross = (bx - ax) * (dz2 - bz) - (bz - az) * (dx2 - bx);
      if (cross !== 0) pts.push(this.worldOf(bx, bz));
    }

    // replace the synthetic first point with the REAL start so the first
    // waypoint points exactly where the entity is standing
    if (pts.length > 0) pts[0].copyFrom(start);
    return pts;
  }

  private cx(i: number): number { return i % this.nx; }
  private cz(i: number): number { return (i / this.nx) | 0; }

  private toCell(p: Vector3): number {
    const cx = Math.floor((p.x - this.originX) / this.cell);
    const cz = Math.floor((p.z - this.originZ) / this.cell);
    if (cx < 0 || cz < 0 || cx >= this.nx || cz >= this.nz) return -1;
    return this.cellIndex(cx, cz);
  }

  private hOctile(x0: number, z0: number, x1: number, z1: number): number {
    const dx = Math.abs(x0 - x1), dz = Math.abs(z0 - z1);
    return (dx > dz ? dx + 0.41421356 * dz : dz + 0.41421356 * dx);
  }

  // tiny binary heap keyed by f-score (heap[] <-> fHeap[] stay in lockstep)
  private pushHeap(idx: number, f: number): void {
    this.heap.push(idx);
    this.fHeap.push(f);
    this.openIdx[idx] = this.heap.length - 1;
    this.siftUp(this.heap.length - 1);
  }
  private updateHeap(idx: number, f: number): void {
    const pos = this.openIdx[idx];
    this.fHeap[pos] = f;
    this.siftUp(pos);
  }
  private popHeap(): number {
    const top = this.heap[0];
    this.openIdx[top] = -1;
    this.heap[0] = this.heap[this.heap.length - 1];
    this.fHeap[0] = this.fHeap[this.fHeap.length - 1];
    this.heap.pop();
    this.fHeap.pop();
    if (this.heap.length > 0) this.openIdx[this.heap[0]] = 0;
    this.siftDown(0);
    return top;
  }
  private siftUp(i: number): void {
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.fHeap[i] < this.fHeap[p]) {
        this.swap(i, p);
        i = p;
      } else break;
    }
  }
  private siftDown(i: number): void {
    const n = this.heap.length;
    for (;;) {
      const l = 2 * i + 1, r = 2 * i + 2;
      let m = i;
      if (l < n && this.fHeap[l] < this.fHeap[m]) m = l;
      if (r < n && this.fHeap[r] < this.fHeap[m]) m = r;
      if (m === i) break;
      this.swap(i, m);
      i = m;
    }
  }
  private swap(i: number, j: number): void {
    const a = this.heap[i], b = this.heap[j];
    this.heap[i] = b; this.heap[j] = a;
    this.openIdx[a] = j; this.openIdx[b] = i;
    const f = this.fHeap[i]; this.fHeap[i] = this.fHeap[j]; this.fHeap[j] = f;
  }
}
