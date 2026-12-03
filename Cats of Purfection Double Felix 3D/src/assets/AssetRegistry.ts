import {
  AssetContainer,
  Color3,
  Mesh,
  MeshBuilder,
  Node,
  Scene,
  SceneLoader,
  StandardMaterial,
  TransformNode,
  Vector3
} from '@babylonjs/core';
import { freshWorldMatrix } from '../math/MatrixUtil';
import { GLTFFileLoader } from '@babylonjs/loaders';
import { ASSET_INDEX } from './assetIndex';
import type { AssetIndexEntry, GltfPartDef, ProceduralPartDef, SkinPartDef, SkinSlot } from './AssetTypes';

new GLTFFileLoader(); // registers the .glb/.gltf plugins for SceneLoader

/**
 * AssetRegistry (task 6, decision 15 — assets are DATA, zero code per asset).
 *
 * Reads the BUILD-GENERATED index (`assetIndex.ts`, written by
 * scripts/assets-sync.mjs, which also validated every manifest). At runtime
 * the registry:
 *   - lists packs for the creation-screen picker / dev console
 *   - loads a part for a slot: procedural (pure data) or glTF (any file,
 *     AUTO-FIT: uniform-scale + center onto the slot's target box, so an
 *     arbitrary downloaded model drops in without manual rigging)
 *   - caches loaded AssetContainers per URL — N actors wearing the same
 *     pack share one download (each actor gets a clone of the subtree)
 *
 * Babylon v8 notes: no Scene.importMesh / Sphere|Cylinder|Cone classes —
 * meshes come from MeshBuilder.Create*, glTF via SceneLoader.LoadAsset-
 * ContainerAsync, and point transforms via the Vector3.TransformCoordinates
 * static (v8's Matrix has none).
 */
export class AssetRegistry {
  readonly packs: AssetIndexEntry[];
  private scene: Scene;
  /** imported glTF containers, keyed by pack-relative URL (shared source) */
  private loaded = new Map<string, AssetContainer>();
  /** in-flight imports, keyed by pack-relative URL */
  private pending = new Map<string, Promise<AssetContainer>>();
  /** load problems surfaced to the dev console (should be none) */
  readonly warnings: string[] = [];

  constructor(scene: Scene) {
    this.scene = scene;
    this.packs = [...ASSET_INDEX].sort((a, b) => a.displayName.localeCompare(b.displayName));
  }

  get packCount(): number {
    return this.packs.length;
  }

  getPack(id: string): AssetIndexEntry | null {
    return this.packs.find((p) => p.id === id) ?? null;
  }

  /** "none" + every pack, picker order (creation-screen skin row). */
  pickerList(): { id: string; label: string }[] {
    return [
      { id: 'none', label: 'SKIN · None (base cat)' },
      ...this.packs.map((p) => ({ id: p.id, label: `SKIN · ${p.displayName}` }))
    ];
  }

  creditsLine(pack: AssetIndexEntry): string {
    const s = pack.source;
    return `${pack.displayName} v${pack.version} — ${s.name} [${s.license}]${s.url ? ` ${s.url}` : ''}`;
  }

  /**
   * Load a part def as a scene-ready node, fitted to `target` — a
   * center + size box in the SEGMENT node's local space (the caller
   * computes it from the original part; see CatAvatar.computeSlotTarget).
   * The result is parented by the caller to the segment node.
   */
  loadPart(
    pack: AssetIndexEntry,
    slot: SkinSlot,
    def: SkinPartDef,
    target: { center: Vector3; size: Vector3 }
  ): Promise<TransformNode> {
    if (def.kind === 'procedural') {
      const node = new TransformNode(`skin_${pack.id}_${slot}`, this.scene);
      const mesh = this.buildProcedural(node.name, def, pack);
      mesh.parent = node;
      this.fitInto(node, target, 1);
      return Promise.resolve(node);
    }
    return this.loadGltfPart(pack, slot, def, target);
  }

  // ------------------------------------------------------------------

  private buildProcedural(name: string, def: ProceduralPartDef, pack: AssetIndexEntry): Mesh {
    const mat = new StandardMaterial(`skmat_${pack.id}_${name}`, this.scene);
    mat.diffuseColor = Color3.FromHexString(def.color);
    if (def.emissive) mat.emissiveColor = Color3.FromHexString(def.emissive);
    mat.specularColor = new Color3(0.12, 0.12, 0.12);
    const s = def.size;
    let m: Mesh;
    switch (def.shape) {
      case 'sphere':
        m = MeshBuilder.CreateSphere(name, { diameter: s[0], segments: 16 }, this.scene);
        break;
      case 'capsule':
        m = MeshBuilder.CreateCapsule(name, { radius: s[0] / 2, height: s[1] ?? s[0], tessellation: 12 }, this.scene);
        break;
      case 'cylinder':
        m = MeshBuilder.CreateCylinder(name, { diameterTop: s[1] ?? s[0], diameterBottom: s[0], height: s[2] ?? s[0], tessellation: 16 }, this.scene);
        break;
      case 'cone':
        // v8 has no CreateCone — a zero-top cylinder IS the cone
        m = MeshBuilder.CreateCylinder(name, { diameterTop: 0, diameterBottom: s[0], height: s[1] ?? s[0], tessellation: 16 }, this.scene);
        break;
      default:
        m = MeshBuilder.CreateBox(name, { width: s[0], height: s[1] ?? s[0], depth: s[2] ?? s[0] }, this.scene);
    }
    m.material = mat;
    return m;
  }

  /**
   * Uniform-scale `node` so its subtree's combined bounding box —
   * expressed in the NODE'S LOCAL space — fits `target.size` on its
   * longest side, then place it at `target.center`.
   */
  private fitInto(node: TransformNode, target: { center: Vector3; size: Vector3 }, scaleMul = 1): void {
    node.position.setAll(0);
    node.scaling.setAll(1);
    const invNode = freshWorldMatrix(node).invert();
    const min = new Vector3(Infinity, Infinity, Infinity);
    const max = new Vector3(-Infinity, -Infinity, -Infinity);
    const corner = new Vector3();
    for (const m of node.getDescendants().filter((d): d is Mesh => d instanceof Mesh)) {
      const bb = m.getBoundingInfo().boundingBox;
      const mm = freshWorldMatrix(m).multiply(invNode);
      for (const sx of [0, 1])
        for (const sy of [0, 1])
          for (const sz of [0, 1]) {
            corner.set(
              sx ? bb.maximum.x : bb.minimum.x,
              sy ? bb.maximum.y : bb.minimum.y,
              sz ? bb.maximum.z : bb.minimum.z
            );
            Vector3.TransformCoordinatesToRef(corner, mm, corner);
            min.minimizeInPlace(corner);
            max.maximizeInPlace(corner);
          }
    }
    if (min.x >= max.x) return; // nothing measured
    const span = max.subtract(min);
    const longest = Math.max(span.x, span.y, span.z);
    if (longest <= 0) return;
    const targetLongest = Math.max(target.size.x, target.size.y, target.size.z);
    const c = min.add(max).scale(0.5);
    // shift the DIRECT children (their whole subtrees follow) so the
    // bbox center sits on the node origin, then scale about the origin
    for (const child of node.getChildren() as (TransformNode | Mesh)[]) {
      child.position.x -= c.x;
      child.position.y -= c.y;
      child.position.z -= c.z;
    }
    node.position.copyFrom(target.center);
    node.scaling.setAll((targetLongest / longest) * scaleMul);
  }

  private importGltf(url: string): Promise<AssetContainer> {
    const cached = this.loaded.get(url);
    if (cached) return Promise.resolve(cached);
    const queued = this.pending.get(url);
    if (queued) return queued;
    const p = new Promise<AssetContainer>((resolve, reject) => {
      // NO pluginExtension: SceneLoader derives it from the URL
      // (".glb" — dotted) and finds the 2.0 loader; a bare "glb"
      // matches nothing and silently falls back to the .babylon plugin.
      SceneLoader.LoadAssetContainer(
        url,
        undefined,
        this.scene,
        (container) => {
          this.pending.delete(url);
          this.loaded.set(url, container);
          resolve(container);
        },
        undefined,
        (scene, message) => {
          this.pending.delete(url);
          this.warnings.push(`glTF load failed for ${url}: ${message}`);
          reject(new Error(`glTF load failed: ${url}: ${message}`));
        }
      );
    });
    this.pending.set(url, p);
    return p;
  }

  /** Find a node by name anywhere in the container's root subtrees. */
  private findNode(container: AssetContainer, name: string): Node | null {
    for (const root of container.rootNodes) {
      if (root.name === name) return root;
      const hit = root.getDescendants().find((d) => d.name === name);
      if (hit) return hit;
    }
    return null;
  }

  private loadGltfPart(
    pack: AssetIndexEntry,
    slot: SkinSlot,
    def: GltfPartDef,
    target: { center: Vector3; size: Vector3 }
  ): Promise<TransformNode> {
    return this.importGltf(`${pack.url}/${def.file}`).then((container) => {
      // pick the sub-tree: the named node when given, else the first root
      // (v8 types container.rootNodes as Node[] — glTF nodes are
      // TransformNodes, so a cast is safe)
      let source: TransformNode | null =
        def.node
          ? ((this.findNode(container, def.node) ?? null) as TransformNode | null)
          : ((container.rootNodes[0] ?? null) as TransformNode | null);
      if (!source) source = (container.rootNodes[0] ?? null) as TransformNode | null;
      if (!source) {
        this.warnings.push(`${def.file} has no root nodes`);
        return Promise.reject(new Error(`${def.file} has no root nodes`)) as Promise<TransformNode>;
      }
      const node = new TransformNode(`skin_${pack.id}_${slot}_${Math.random().toString(36).slice(2, 8)}`, this.scene);
      // every wearer gets a clone — the container stays cached/shared.
      // v8: clone(name, newParent) — the parent arg is MANDATORY.
      const cl = source.clone(`${node.name}_src`, node);
      if (!cl) throw new Error(`clone failed for ${def.file}`);
      this.fitInto(node, target, def.scale ?? 1);
      return node;
    });
  }

  dispose(): void {
    for (const c of this.loaded.values()) c.dispose();
    this.loaded.clear();
    this.pending.clear();
  }
}
