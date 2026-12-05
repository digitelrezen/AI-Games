import type { Vector3 } from '@babylonjs/core';
import type { ActionBinding } from './Keybinds';

/**
 * MovementSource (task 4): the input contract the shared grounded
 * controller reads every frame.
 *
 * Two implementations exist:
 *  - `Keybinds` (human player) — real DOM keyboard state.
 *  - `BotBrain` (squad bots)   — virtual keys decided by the bot AI.
 *
 * This is what makes decision 3 (player ≡ bot, ONE controller) work:
 * the physics/feel model is identical; only the decision-maker differs.
 *
 * `directedMove()` (optional) lets a source bypass the 4-cardinal-key
 * model and hand the controller a world-space movement direction —
 * BotBrain uses it (walking toward a point is not W/A/S/D-shaped).
 */
export interface MovementSource {
  /** Action is active right now. */
  isDown(action: string): boolean;
  /** True only on the frame the action transitions (either direction). */
  pressed(action: string): boolean;
  /** Binding metadata (hold/toggle) for an action. */
  getBinding(action: string): ActionBinding | undefined;
  /** Drop all held state (lock lost / frame reset). */
  clearHeld(): void;
  /** Optional: latch/release a toggle action from outside (sprint auto-off
   *  when the player stops moving — 2026-12-03 user spec). */
  setToggled?(action: string, on: boolean): void;
  /** Call once per frame, at the END of the update pass. */
  endFrame(): void;
  dispose(): void;
  /** Optional: world-space desired movement direction (unit), or null. */
  directedMove?(): Vector3 | null;
  /** Optional: physical mouse-button bitmask from the latest pointer event
   *  (bit 2 = RMB). Only `Keybinds` provides it (BotBrain has no physical
   *  mouse) — it keeps updating while the pointer is UNLOCKED, which is
   *  how the controller detects a button still physically held across a
   *  pointer-lock loss. */
  readonly physicalButtons?: number;
  /** Optional: latch/unlatch one key in memory directly (never touches the
   *  persisted bindings). Lets the controller restore a key that was
   *  physically held when the lock dropped — the OS never re-fires
   *  pointerdown for a button that is already down. */
  setHeld?(key: string, on: boolean): void;
  /** Optional: true while a key's real pointerdown has no matching release
   *  yet (Keybinds only). The driver-proof "button physically held"
   *  signal the controller's ADS latch queries — unlike the raw `buttons`
   *  bitmask, it survives drivers that corrupt it (2026-12-05). */
  isUserHeld?(key: string): boolean;
}
