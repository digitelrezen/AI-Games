import type { TransformNode } from "@babylonjs/core";
import { Matrix } from "@babylonjs/core";

/**
 * Compose a node's local matrix (T * Rx * Ry * Rz * S) from its plain
 * position/rotation/scaling properties.
 */
export function localMatrixOf(n: TransformNode): Matrix {
  const p = n.position;
  const s = n.scaling;
  let m = Matrix.Translation(p.x, p.y, p.z);
  if (n.rotation.x) m = m.multiply(Matrix.RotationX(n.rotation.x));
  if (n.rotation.y) m = m.multiply(Matrix.RotationY(n.rotation.y));
  if (n.rotation.z) m = m.multiply(Matrix.RotationZ(n.rotation.z));
  m = m.multiply(Matrix.Scaling(s.x, s.y, s.z));
  return m;
}

/**
 * World matrix built FRESH by walking the parent chain (scene root =
 * identity). Use this anywhere the cached `getWorldMatrix()` may hold a
 * stale translation — v8 caches per-node matrices and does not always
 * invalidate ancestors when descendants are queried (observed: a segment
 * reported a world z 24 units off its real 12).
 */
export function freshWorldMatrix(n: TransformNode): Matrix {
  const chain: TransformNode[] = [];
  let cur: TransformNode | null = n;
  while (cur) {
    chain.push(cur);
    if (cur === cur.parent) break;
    cur = cur.parent as TransformNode | null;
  }
  let m = Matrix.Identity();
  for (let i = chain.length - 1; i >= 0; i--) {
    m = m.multiply(localMatrixOf(chain[i]));
  }
  return m;
}
