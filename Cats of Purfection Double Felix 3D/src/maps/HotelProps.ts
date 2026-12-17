/**
 * HotelProps — the HOTEL map's CC0 prop kit (2026-12-16).
 *
 * Sources (ASSETS.md): Shooter Asset Library (github.com/Touhid-HZ/shooter-
 * asset-library) — the `k-furniture-*` / `k-factory-*` / `k-survival-tree*`
 * files, CC0 1.0 (Kenney packs, repackaged). Downloaded into
 * `public/assets/props/`. Textures: Poly Haven 1K (CC0) in
 * `public/assets/textures/hotel/`.
 *
 * Pipeline per prop TYPE (loaded ONCE, instantiated MANY):
 *   1. SceneLoader.LoadAssetContainer (same call shape as HitscanWeapon's
 *      viewmodel loader — the v9-proven form), rootNodes CLONED into a
 *      scene node (v9 pitfall: container nodes load out of the scene; only
 *      clones into scene-parented nodes render; geometry/materials shared).
 *   2. Materials converted PBR -> Standard (ASSETS.md rule #1: glTF PBR
 *      materials render washed-out/black without an IBL; albedo=sRGB,
 *      normal=linear).
 *   3. Fit baked INTO the geometry with bakeTransformIntoVertices: x/z
 *      centred on the bbox centre, y grounded (bbox min -> 0), uniform
 *      scale so the max dimension == spec.size, optional def.rotY baked.
 *      (Baking sidesteps the v9.38 TRS field-write dirtiness trap AND makes
 *      every later instance matrix a plain T*R — no node-transform games.)
 *   4. Instances: mesh.thinInstanceAdd per placement — ONE draw call per
 *      mesh per prop type no matter how many chairs the hotel has. Masters
 *      stay at identity so instance matrices are world-space.
 *   5. Colliders: conservative AABB per placement computed from the baked
 *      local bbox (spec.blocker !== false). Rugs/flat/wall decor excluded.
 *   6. Failure = never fatal: a type whose GLB 404s/corrupts falls back to
 *      a tinted procedural box per placement (the weapon-loader doctrine —
 *      a bad asset never leaves a room visibly empty-broken).
 */
import {
  AssetContainer,
  Color3,
  Matrix,
  Mesh,
  MeshBuilder,
  Node as BabylonNode,
  PBRMaterial,
  Scene,
  SceneLoader,
  StandardMaterial,
  Texture,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import { GLTFFileLoader } from '@babylonjs/loaders';
import type { ColliderBox } from './MapBase';

new GLTFFileLoader(); // idempotent — guarantees .glb support for SceneLoader

export interface PropDef {
  /** file stem under public/assets/props/ */
  file: string;
  /** target MAX dimension in metres (uniform scale target) */
  size: number;
  /** baked yaw in degrees — per-model orientation fix (tuned by eye) */
  rotY?: number;
  /** flat decor (rugs): no collider, callers lift ~0.015 */
  flat?: boolean;
  /** wall/ceiling mounted: no grounding surprise, callers set y */
  wall?: boolean;
  /** add an AABB collider (default true unless flat) */
  blocker?: boolean;
  /** fallback box colour when the GLB fails */
  color?: string;
  /** fallback box proportions [w,h,d] × size when the GLB fails */
  fbShape?: [number, number, number];
}

export const PROPS: Record<string, PropDef> = {
  // ── bedrooms ──
  beddouble:     { file: 'k-furniture-beddouble', size: 2.1, color: '#7a5230', fbShape: [1.0, 0.35, 1.0] },
  bedsingle:     { file: 'k-furniture-bedsingle', size: 2.0, color: '#7a5230', fbShape: [0.9, 0.35, 1.0] },
  pillow:        { file: 'k-furniture-pillow', size: 0.6, color: '#e8e4da', fbShape: [1.0, 0.3, 0.6] },
  sidetable:     { file: 'k-furniture-sidetable', size: 0.55, color: '#6b4a2f', fbShape: [1, 1.1, 1] },
  sidetabledrawers: { file: 'k-furniture-sidetabledrawers', size: 0.9, color: '#6b4a2f', fbShape: [1, 0.9, 0.7] },
  lamproundtable: { file: 'k-furniture-lamproundtable', size: 0.55, color: '#edd9a3', fbShape: [0.7, 1.4, 0.7] },
  lampsquaretable: { file: 'k-furniture-lampsquaretable', size: 0.5, color: '#edd9a3', fbShape: [0.7, 1.4, 0.7] },
  televisionmodern: { file: 'k-furniture-televisionmodern', size: 1.1, color: '#111318', fbShape: [1.6, 0.9, 0.15] },
  radio:         { file: 'k-furniture-radio', size: 0.3, color: '#8a6a4a', fbShape: [1.2, 0.7, 0.8] },
  laptop:        { file: 'k-furniture-laptop', size: 0.35, color: '#3a3f4a', fbShape: [1.2, 0.1, 0.8] },
  books:         { file: 'k-furniture-books', size: 0.3, color: '#7a3b3b', fbShape: [1, 0.4, 0.7] },
  // ── work / storage ──
  desk:          { file: 'k-furniture-desk', size: 1.4, color: '#6b4a2f', fbShape: [1, 0.55, 0.55] },
  chairdesk:     { file: 'k-furniture-chairdesk', size: 0.9, color: '#2c2f38', fbShape: [0.8, 1.0, 0.8] },
  chair:         { file: 'k-furniture-chair', size: 0.85, color: '#4a3627', fbShape: [0.8, 1.0, 0.8] },
  chaircushion:  { file: 'k-furniture-chaircushion', size: 0.85, color: '#5a4632', fbShape: [0.8, 1.0, 0.8] },
  coatrackstanding: { file: 'k-furniture-coatrackstanding', size: 1.7, color: '#3d3a35', fbShape: [0.35, 1, 0.35] },
  trashcan:      { file: 'k-furniture-trashcan', size: 0.5, color: '#4c4f55', fbShape: [0.8, 1, 0.8] },
  // ── living ──
  loungesofa:    { file: 'k-furniture-loungesofa', size: 1.9, color: '#54423a', fbShape: [1, 0.55, 0.5] },
  loungesofalong: { file: 'k-furniture-loungesofalong', size: 2.2, color: '#54423a', fbShape: [1, 0.55, 0.5] },
  loungechair:   { file: 'k-furniture-loungechair', size: 0.95, color: '#6a5142', fbShape: [0.9, 0.8, 0.9] },
  loungedesignchair: { file: 'k-furniture-loungedesignchair', size: 0.9, color: '#77594a', fbShape: [0.9, 0.8, 0.9] },
  tablecoffee:   { file: 'k-furniture-tablecoffee', size: 1.0, color: '#5c4126', fbShape: [1, 0.45, 0.6] },
  tablecoffeesquare: { file: 'k-furniture-tablecoffeesquare', size: 0.8, color: '#5c4126', fbShape: [1, 0.45, 0.6] },
  table:         { file: 'k-furniture-table', size: 1.2, color: '#5c4126', fbShape: [1, 0.8, 0.7] },
  benchcushion:  { file: 'k-furniture-benchcushion', size: 1.4, color: '#4f5d46', fbShape: [1, 0.5, 0.45] },
  // ── rugs (flat, no collider) ──
  rugrectangle:  { file: 'k-furniture-rugrectangle', size: 2.4, flat: true, color: '#6e3b3b', fbShape: [1, 0.02, 0.66] },
  rugsquare:    { file: 'k-furniture-rugsquare', size: 1.6, flat: true, color: '#3b556e', fbShape: [1, 0.02, 1] },
  rugdoormat:    { file: 'k-furniture-rugdoormat', size: 0.8, flat: true, color: '#4a4238', fbShape: [1, 0.03, 0.6] },
  // ── greenery ──
  pottedplant:   { file: 'k-furniture-pottedplant', size: 0.9, color: '#3f6b34', fbShape: [0.6, 1, 0.6] },
  plantsmall1:   { file: 'k-furniture-plantsmall1', size: 0.45, color: '#47733a', fbShape: [0.7, 1, 0.7] },
  plantsmall2:   { file: 'k-furniture-plantsmall2', size: 0.45, color: '#3d6631', fbShape: [0.7, 1, 0.7] },
  // ── bathroom ──
  toilet:        { file: 'k-furniture-toilet', size: 0.75, color: '#e9e9e4', fbShape: [0.7, 0.9, 1] },
  shower:        { file: 'k-furniture-shower', size: 1.0, color: '#cfd6da', fbShape: [1, 1, 1] },
  bathroomsink:  { file: 'k-furniture-bathroomsink', size: 0.6, color: '#e9e9e4', fbShape: [1, 0.9, 0.7] },
  bathroomcabinet: { file: 'k-furniture-bathroomcabinet', size: 0.8, color: '#7c6248', fbShape: [1, 0.9, 0.6] },
  bathroommirror: { file: 'k-furniture-bathroommirror', size: 0.7, wall: true, color: '#9fb4c0', fbShape: [1, 1.3, 0.06] },
  // ── kitchenette ──
  kitchenfridgesmall: { file: 'k-furniture-kitchenfridgesmall', size: 1.4, color: '#b9bec4', fbShape: [0.6, 1, 0.6] },
  kitchencoffeemachine: { file: 'k-furniture-kitchencoffeemachine', size: 0.35, color: '#26282d', fbShape: [0.8, 1, 0.8] },
  // ── ambience / misc ──
  ceilingfan:    { file: 'k-furniture-ceilingfan', size: 1.1, wall: true, color: '#5a5148', fbShape: [1, 0.2, 1] },
  lampwall:      { file: 'k-furniture-lampwall', size: 0.4, wall: true, color: '#edd9a3', fbShape: [0.6, 1, 0.6] },
  // ── outdoor / structure ──
  // 12-16: the k-survival-tree*/k-factory-box* GLBs reference an external
  // Textures/colormap.png that DOES NOT EXIST upstream (broken Kenney export
  // — verified: no Textures/ entry in the repo tree, raw 404). Swapped for
  // fully-self-contained cousins from the same CC0 library: k-nature trees
  // (vertex-coloured, images=0) + Quaternius sci-fi crates (embedded).
  crate3:          { file: 'q-scifi-mod-prop-crate3', size: 1.6, color: '#8b8f96', fbShape: [1, 0.8, 0.8] },
  crate4:          { file: 'q-scifi-mod-prop-crate4', size: 1.0, color: '#8b8f96', fbShape: [1, 0.8, 0.8] },
  tree:            { file: 'k-nature-tree-oak', size: 6.0, color: '#3f6b34', fbShape: [0.5, 1, 0.5] },
  treetall:        { file: 'k-nature-tree-tall', size: 8.0, color: '#37612d', fbShape: [0.45, 1, 0.45] },
};

export interface Placement {
  type: string;
  x: number;
  y: number;
  z: number;
  yawDeg: number;
}

interface FittedProp {
  def: PropDef;
  /** scene-rooted meshes at identity transform, geometry already fit-baked */
  meshes: Mesh[];
  /** baked local AABB (post scale/centre/ground/rotY) */
  min: Vector3;
  max: Vector3;
}

/** PBR -> Standard conversion (ASSETS.md: no IBL in this scene). */
function toStandard(src: StandardMaterial | PBRMaterial | unknown, scene: Scene): StandardMaterial {
  const m = src as { name?: string; albedoTexture?: Texture; albedoColor?: Color3; emissiveTexture?: Texture; opacityTexture?: Texture; bumpTexture?: Texture; normalTexture?: Texture };
  if (src instanceof PBRMaterial || (m && 'metallic' in (src as object))) {
    const s = new StandardMaterial(`${(m.name ?? 'glbmat')}_std`, scene);
    if (m.albedoTexture) {
      s.diffuseTexture = m.albedoTexture;
      // gammaSpace comes from the glTF loader (albedo=sRGB, normals=linear) —
      // v9 renamed isRGB -> gammaSpace; never stomp what the loader set.
    } else if (m.albedoColor) {
      s.diffuseColor = m.albedoColor.clone();
    }
    const nrm = (m.bumpTexture ?? m.normalTexture) as Texture | undefined;
    if (nrm) s.bumpTexture = nrm;
    if (m.emissiveTexture) s.emissiveTexture = m.emissiveTexture;
    if (m.opacityTexture) s.opacityTexture = m.opacityTexture;
    s.specularColor = new Color3(0.04, 0.04, 0.04);
    s.backFaceCulling = true;
    return s;
  }
  return src as StandardMaterial;
}

export class PropKit {
  private scene: Scene;
  private addColliderSink: (c: ColliderBox) => void;
  private fitted = new Map<string, FittedProp>();
  private pending: Placement[] = [];
  private fallbackMat = new Map<string, StandardMaterial>();
  private neutralMat: StandardMaterial | null = null;
  private loadedTypes = new Set<string>();
  private failedTypes = new Set<string>();
  readonly failures: string[] = [];
  placedCount = 0;
  ready = false;

  constructor(scene: Scene, addColliderSink: (c: ColliderBox) => void) {
    this.scene = scene;
    this.addColliderSink = addColliderSink;
  }

  /** Queue a placement (positions may be queued before templates load). */
  place(p: Placement): void {
    this.pending.push(p);
  }

  /** Load every queued type's template. Resolves even if some fail. */
  async loadAll(): Promise<void> {
    const types = [...new Set(this.pending.map((p) => p.type))];
    await Promise.all(types.map((t) => this.loadOne(t)));
    // Retry pass (12-16 hotel probe): 40 parallel SceneLoader calls raced —
    // two VALID glTFs (magic-checked on disk) came back as load failures once.
    // Serial retry of whatever didn't fit settles transient races for good.
    const missed = types.filter((t) => !this.fitted.has(t));
    for (const t of missed) {
      await this.loadOne(t);
      if (this.fitted.has(t)) {
        // retry succeeded — scrub the transient first-pass failure lines
        for (let i = this.failures.length - 1; i >= 0; i--) {
          if (this.failures[i].startsWith(`${t}:`)) this.failures.splice(i, 1);
        }
      }
    }
  }

  private loadOne(type: string): Promise<void> {
    const def = PROPS[type];
    if (!def) {
      this.failures.push(`${type}: no PROPS entry`);
      return Promise.resolve();
    }
    this.loadedTypes.add(type);
    const url = `/assets/props/${def.file}.glb`;
    return new Promise((resolve) => {
      // Same call shape as HitscanWeapon.buildGlbVariant (v9-proven):
      // (rootUrl, url, scene, onSuccess, onProgress, onError).
      SceneLoader.LoadAssetContainer(
        url,
        undefined,
        this.scene,
        (container) => {
          try {
            this.fitContainer(type, def, container);
            this.failedTypes.delete(type);
          } catch (err) {
            this.failedTypes.add(type);
            this.failures.push(`${type}: fit threw (${String(err)})`);
          }
          resolve();
        },
        undefined,
        (_sc: unknown, msg?: string, exc?: unknown) => {
          this.failedTypes.add(type);
          this.failures.push(`${type}: GLB load failed (${url})${msg ? ` :: ${msg}` : ''}${exc ? ` :: ${String(exc).slice(0, 200)}` : ''}`);
          resolve();
        },
      );
    });
  }

  private fitContainer(type: string, def: PropDef, container: AssetContainer): void {
    // v9: clone rootNodes into a scene-parented node (containers load inert).
    const holder = new TransformNode(`ho_tpl_${type}`, this.scene);
    const unpick = (node: BabylonNode): void => {
      if (node instanceof Mesh) node.isPickable = false;
      for (const c of node.getChildren()) unpick(c);
    };
    for (const n of container.rootNodes) {
      const cl = n.clone(`ho_tplm_${type}_${n.name}`, holder);
      if (!cl) continue;
      cl.setEnabled(true);
      unpick(cl);
    }
    // THE MESHES WE INSTANCE MUST BE THE SCENE CLONES, not container.meshes:
    // containers load inert (12-16 probe: instancing the originals attached
    // all 2321 placements to ghost meshes — room rendered empty). Clone
    // rootNodes deep (children come along), then collect what holder owns.
    const meshes = holder.getChildMeshes(false).filter((m): m is Mesh => m instanceof Mesh);
    if (meshes.length === 0) {
      this.failures.push(`${type}: container had no meshes`);
      holder.dispose();
      return;
    }
    // Materials: convert PBR -> Standard once per source material.
    const conv = new Map<unknown, StandardMaterial>();
    for (const m of meshes) {
      const src = m.material;
      if (!src) continue;
      if (!conv.has(src)) conv.set(src, toStandard(src, this.scene));
      m.material = conv.get(src) ?? null;
    }
    // 12-16 census: EVERY one of the 41 prop GLBs ships its root mesh with NO
    // material (loader leaves it null -> flat white slab or invisible main
    // body while coloured children float). Kit neutral keeps them cohesive.
    if (!this.neutralMat) {
      const nm = new StandardMaterial('ho_tplm_neutral', this.scene);
      nm.diffuseColor = Color3.FromHexString('#b7ae9f');
      nm.specularColor = new Color3(0.04, 0.04, 0.04);
      nm.emissiveColor = Color3.FromHexString('#b7ae9f').scale(0.14);
      this.neutralMat = nm;
    }
    for (const m of meshes) if (!m.material) m.material = this.neutralMat;
    // World-space bbox with holder at identity == the model's own space.
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const m of meshes) {
      m.computeWorldMatrix(true);
      const b = m.getBoundingInfo().boundingBox;
      const wm = m.getWorldMatrix();
      for (const x of [b.minimum.x, b.maximum.x]) {
        for (const y of [b.minimum.y, b.maximum.y]) {
          for (const z of [b.minimum.z, b.maximum.z]) {
            const w = Vector3.TransformCoordinates(new Vector3(x, y, z), wm);
            minX = Math.min(minX, w.x); maxX = Math.max(maxX, w.x);
            minY = Math.min(minY, w.y); maxY = Math.max(maxY, w.y);
            minZ = Math.min(minZ, w.z); maxZ = Math.max(maxZ, w.z);
          }
        }
      }
    }
    if (!Number.isFinite(minX)) {
      this.failures.push(`${type}: empty bbox`);
      holder.dispose();
      return;
    }
    // Fit matrix: centre x/z, ground y, uniform scale, baked rotY.
    const maxDim = Math.max(maxX - minX, maxY - minY, maxZ - minZ);
    const s = maxDim > 1e-6 ? def.size / maxDim : 1;
    const cx = (minX + maxX) / 2;
    const cz = (minZ + maxZ) / 2;
    const cy = def.wall ? (minY + maxY) / 2 : minY; // wall items keep their y
    const rotY = ((def.rotY ?? 0) * Math.PI) / 180;
    // Fit matrix ORDER (12-16 census bug): Babylon is row-major/row-vector —
    // A.multiply(B) applies A THEN B. Centre first, then scale, then spin:
    //   v * T(-c) * S * R   →  T.multiply(S).multiply(R)
    // (The old S·R·T order translated by the UNSCALED, UNSPIN centroid.)
    const fit = Matrix.Translation(-cx, -cy, -cz)
      .multiply(Matrix.Scaling(s, s, s))
      .multiply(Matrix.RotationYawPitchRoll(rotY, 0, 0));
    // 12-17e BAKE FIX (floating toilets/beds/trees): thin instances draw
    // bakedLocal * R*T and IGNORE the master node matrix, so each child mesh's
    // LOCAL vertices must be composed with ITS OWN node transform WM *before*
    // the world-space fit: bakedLocal = v * WM * fit. The conjugated
    // WM*fit*WM^-1 was WRONG — its WM^-1 un-scaled child prims (toilet prim
    // scale .475 -> 2.1x) and shifted the cover = the "floating" bug across
    // every multi-child GLB. eff = WM*fit needs no inverse (singular-safe).
    // 12-17P SHARED-BUFFER BAKE FIX ("white panels through the ceiling" / fault #8):
    // glTF primitives of ONE mesh share a single POSITION buffer; Babylon hands
    // each primitive its own Mesh over that SAME Geometry. Baking every mesh then
    // re-baked the shared vertices cumulatively: primitive k got fit (k+1) times
    // (diag proof: prim1.vBefore === prim0.vAfter). Kitchen fridge: body 2 prims
    // -> x s^2, door 3 prims -> x s^3 (s=2.33): a 0.49 m door baked into a 6.2 m
    // white slab floating through the ceiling of all 48 suites. Any template with
    // multi-prim meshes was silently compounded. Fix: bake each UNIQUE shared
    // vertex array ONCE — primitives of one source mesh read the same mutated
    // positions (diag: prim1.vBefore === prim0.vAfter), so one bake serves all
    // primitives (accessor min/max identical per parse = correct semantic).
    // Discriminator: a sibling primitive shares the baked buffer iff its
    // PRE-bake vertex head equals the previous bake's POST head (float-exact).
    // Shared-source primitives match -> skip (fixes compounding); genuinely
    // separate primitives have different native heads -> each bakes itself.
    // No reliance on Geometry/VertexBuffer wrapper identity (12-17P probes:
    // wrappers differ; `.buffer` comparison proved inconclusive/undefined).
    const lastBakedHead = new Map<string, number[]>();
    for (const m of meshes) {
      const nameKey = m.name.replace(/_primitive\d+$/, '');
      const vd = m.getVerticesData('position');
      const head = vd && vd.length >= 3 ? [vd[0], vd[1], vd[2]] : null;
      const prev = lastBakedHead.get(nameKey);
      if (head && prev && head[0] === prev[0] && head[1] === prev[1] && head[2] === prev[2]) continue;
      const wm = m.getWorldMatrix();
      m.bakeTransformIntoVertices(wm.multiply(fit));
      const vd2 = m.getVerticesData('position');
      if (vd2 && vd2.length >= 3) lastBakedHead.set(nameKey, [vd2[0], vd2[1], vd2[2]]);
      else lastBakedHead.delete(nameKey);
    }
    // 12-17N SUBTREE RESET ("exploded furniture in every room"): bake folds each
    // child's FULL node chain into the vertices, after which every local TRS in
    // the template is dead weight — and at park time the per-part composite could
    // not cancel it: scaled / axis-swapped / offset children (bed cover L =
    // permuted 0.5-scale + translation) left residues that dropped parts ~500-1000
    // m off (live probe: cover composite y = -999.98; pillows sank under rails,
    // slabs floated, table tops detached — the poke-through report). Toggle proof:
    // unparking the holder made ONLY this template's instances vanish => thin
    // instances composite masterWorld × inst. Fix: reset the WHOLE subtree (meshes
    // AND intermediate TransformNodes) to identity so every part's draw-time master
    // world is exactly T(-EVAC); then ONE shared instance matrix
    // T(+EVAC)·R·T_place cancels deterministically for every part.
    const subtree: BabylonNode[] = [];
    (function walk(n: BabylonNode): void {
      subtree.push(n);
      for (const c of n.getChildren()) walk(c);
    })(holder);
    for (const n of subtree) {
      if (n.getClassName() === 'InstancedMesh') {
        // Classic InstancedMesh children (kit census: 3 total — beddouble pillow,
        // sidetabledrawers ×2) bypass the thin-instance pipeline entirely and ride
        // the parked holder ~1 km down (invisible ghosts). Dispose: identical
        // visuals, one fewer failure path. Their source meshes keep instancing.
        n.dispose();
        continue;
      }
      if (n instanceof Mesh || n instanceof TransformNode) {
        n.position.set(0, 0, 0);
        n.rotationQuaternion = null;
        n.rotation.set(0, 0, 0);
        n.scaling.set(1, 1, 1);
      }
    }
    // Post-bake AABB: after baking WM*fit into LOCAL vertices those vertices
    // already live in fitted MODEL space, so the collider bbox is just the local
    // bbox — do NOT re-multiply by WM (double-applies the node transform and
    // mis-sizes colliders for multi-mesh props). Identical to before for
    // single-mesh props (WM = identity).
    minX = minY = minZ = Infinity;
    maxX = maxY = maxZ = -Infinity;
    for (const m of meshes) {
      const b = m.getBoundingInfo().boundingBox;
      minX = Math.min(minX, b.minimum.x); maxX = Math.max(maxX, b.maximum.x);
      minY = Math.min(minY, b.minimum.y); maxY = Math.max(maxY, b.maximum.y);
      minZ = Math.min(minZ, b.minimum.z); maxZ = Math.max(maxZ, b.maximum.z);
    }
    for (const m of meshes) {
      m.isPickable = false;
      m.receiveShadows = false;
      m.alwaysSelectAsActiveMesh = false;
    }
    this.fitted.set(type, { def, meshes, min: new Vector3(minX, minY, minZ), max: new Vector3(maxX, maxY, maxZ) });
  }

  /** Apply every queued placement: thin-instance the successes, boxes for the failures. */
  finalize(): void {
    const perType = new Map<string, Placement[]>();
    for (const p of this.pending) {
      const list = perType.get(p.type) ?? [];
      list.push(p);
      perType.set(p.type, list);
      this.colliderFor(p);
    }
    for (const [type, ps] of perType) {
      const fp = this.fitted.get(type);
      if (fp) {
        // ORDER (12-16 census bug): row-major convention — rotate about the
        // prop's OWN origin FIRST, then translate into place:
        //   v * R * T.  The old T.multiply(R) spun every placement about the
        // WORLD ORIGIN (a bed at (-15,8.7) with yaw 90 landed at (8.7,15)).
        // 12-17i PER-MESH PARK COMPENSATION ("things sticking through the
        // ceiling"): bake folds each child's own chain L=WM into the vertices
        // (baked = v·L·fit), but bakeTransformIntoVertices does NOT reset the
        // node TRS — at park time the mesh world is STILL T(−EVAC)·L. A shared
        // T(+EVAC) in the instance matrix therefore cancels ONLY for pure-
        // translation chains; any child with scale≠1 (toilet prims: sy=0.475)
        // left a 1000·(1−sy) metre residue — prims flew ~525 m up (toilets
        // "fixed" = lid plates only) and near-unity scales (cm↔m exports,
        // sy≈0.9995) landed ±½ m off, STICKING THROUGH CEILINGS. Per-mesh:
        // inst = L⁻¹·T(+EVAC)·R·T_p, drawn = v·L·fit·T₋·L·L⁻¹·T₊·R·T_p —
        // L·L⁻¹ and T₋·T₊ are ADJACENT cancellations → exact for ANY L.
        // Singular node matrix → leave the whole template unparked (legacy
        // path: instances still right, self-copy pile remains — never seen).
        const EVAC = 1000;
        const yawPitchRoll = (p: Placement) =>
          Matrix.RotationYawPitchRoll((p.yawDeg * Math.PI) / 180, 0, 0);
        // 12-17N: ONE shared matrix per placement. fitContainer now resets every
        // template node's TRS to identity after baking, so each part's draw-time
        // master world is exactly T(-EVAC) and T(-EVAC)·T(+EVAC) cancels for ALL
        // parts with zero per-part algebra (the old per-mesh L⁻¹ compensation left
        // scale / axis-swap / offset residues that dropped parts 500-1000 m off and
        // exploded multi-part furniture — see 12-17N notes in fitContainer). No
        // singular-node path anymore: identity TRS cannot degenerate.
        const shared = ps.map((p) =>
          Matrix.Translation(0, EVAC, 0)
            .multiply(yawPitchRoll(p))
            .multiply(Matrix.Translation(p.x, p.y, p.z)),
        );
        for (const m of fp.meshes) {
          for (const mat of shared) m.thinInstanceAdd(mat);
        }
        const holder = this.scene.getNodeByName(`ho_tpl_${type}`);
        if (holder instanceof TransformNode) holder.position.y = -EVAC;
        for (const m of fp.meshes) {
          m.thinInstanceRefreshBoundingInfo?.();
          m.alwaysSelectAsActiveMesh = true;
          m.freezeWorldMatrix();
        }
      } else {
        this.fallbackBoxes(type, ps);
      }
      this.placedCount += ps.length;
    }
    this.pending.length = 0;
    this.ready = true;
  }

  private fallbackBoxes(type: string, ps: Placement[]): void {
    const def = PROPS[type];
    const key = def?.color ?? '#888888';
    let mat = this.fallbackMat.get(key);
    if (!mat) {
      mat = new StandardMaterial(`ho_fb_${key}`, this.scene);
      mat.diffuseColor = Color3.FromHexString(key);
      mat.specularColor = new Color3(0.03, 0.03, 0.03);
      this.fallbackMat.set(key, mat);
    }
    const [fw, fh, fd] = def?.fbShape ?? [0.8, 0.8, 0.8];
    const size = def?.size ?? 0.8;
    for (const p of ps) {
      const box = MeshBuilder.CreateBox(`ho_fb_${type}`, { width: size * fw, height: size * fh, depth: size * fd }, this.scene);
      box.material = mat;
      box.isPickable = false;
      box.position.set(p.x, p.y + (size * fh) / 2, p.z);
      box.rotation.y = (p.yawDeg * Math.PI) / 180;
      box.freezeWorldMatrix();
    }
  }

  private colliderFor(p: Placement): void {
    const def = PROPS[p.type];
    if (!def || def.flat || def.blocker === false) return;
    const fp = this.fitted.get(p.type);
    let hx: number, hy: number, hz: number, cyOff: number;
    if (fp) {
      const totalYaw = (((def.rotY ?? 0) + p.yawDeg) * Math.PI) / 180;
      const c = Math.abs(Math.cos(totalYaw));
      const sn = Math.abs(Math.sin(totalYaw));
      const ex = (fp.max.x - fp.min.x) / 2;
      const ez = (fp.max.z - fp.min.z) / 2;
      hx = c * ex + sn * ez;
      hz = sn * ex + c * ez;
      hy = (fp.max.y - fp.min.y) / 2;
      cyOff = p.y + (fp.max.y + fp.min.y) / 2;
    } else {
      const [fw, fh, fd] = def.fbShape ?? [0.8, 0.8, 0.8];
      const size = def.size ?? 0.8;
      hx = (size * fw) / 2; hy = (size * fh) / 2; hz = (size * fd) / 2;
      cyOff = p.y + hy;
    }
    this.addColliderSink({
      center: new Vector3(p.x, cyOff, p.z),
      half: new Vector3(hx, hy, hz),
    });
  }
}