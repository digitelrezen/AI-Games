import type { TransformNode } from '@babylonjs/core';
import type { CatAvatar } from './CatAvatar';
import type { SegmentedBody, SegmentName } from '../../effects/gore/SegmentedBody';
import type { AssetRegistry } from '../../assets/AssetRegistry';
import type { AssetIndexEntry, SkinPartDef, SkinSlot } from '../../assets/AssetTypes';

/**
 * Skin-pack application shared by the player (Actor) and the target-dummy
 * copies (2026-12-03 — "make the target dummies a copy of the player").
 *
 * Each listed part HIDES the slot's procedural cat part and parents the
 * replacement under that slot's SEGMENT node (the COARSE 7-slot layer —
 * skin packs keep one part per coarse segment), fitted to the original
 * part's bounding box. Slots the pack doesn't cover keep the base cat;
 * the body's detach/sever (coarse AND the fine sub-parts) still works on
 * a skinned body — a severed coarse limb carries its skin part with it,
 * and a severed fine sub-part leaves the coarse skin part where it sits.
 * Async glTF parts restore the original part on load failure.
 */

/** Where the loaded replacement nodes live (owned by the caller). */
export interface SkinSink {
  nodes: TransformNode[];
  packId: string | undefined;
}

export function makeSkinSink(): SkinSink {
  return { nodes: [], packId: undefined };
}

/** Wear a skin pack on any avatar + segmented body. */
export function applySkinPackTo(
  avatar: CatAvatar,
  body: SegmentedBody,
  skinId: string | undefined,
  registry: AssetRegistry,
  sink: SkinSink
): void {
  clearSkinSink(avatar, sink);
  if (!skinId || skinId === 'none') return;
  const pack = registry.getPack(skinId);
  if (!pack) {
    console.warn(`[skinApply] unknown skin pack '${skinId}' — keeping base cat`);
    return;
  }
  sink.packId = skinId;
  for (const [slot, def] of Object.entries(pack.parts) as [SkinSlot, SkinPartDef][]) {
    const s = slot as SegmentName;
    const segment = body.segments.get(s);
    if (!segment) continue;
    avatar.hideSlotParts(s);
    const target = avatar.computeSlotTarget(s, segment);
    registry
      .loadPart(pack, s, def, target)
      .then((node) => {
        node.parent = segment;
        sink.nodes.push(node);
      })
      .catch((err) => {
        console.warn(`[skinApply] skin part ${slot} failed to load — keeping base part`, err);
        avatar.showSlotParts(s);
      });
  }
}

/** Remove the current skin: dispose replacement nodes, restore originals. */
export function clearSkinSink(avatar: CatAvatar, sink: SkinSink): void {
  for (const n of sink.nodes) n.dispose(true);
  sink.nodes = [];
  avatar.showAllParts();
  sink.packId = undefined;
}

/** Convenience for logging: the applied pack's index entry (or null). */
export function packOf(registry: AssetRegistry, sink: SkinSink): AssetIndexEntry | null {
  if (!sink.packId) return null;
  return registry.getPack(sink.packId);
}
