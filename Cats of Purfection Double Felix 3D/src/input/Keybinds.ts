/**
 * Keybinds (task 2, 0.2.0): the single source of truth for keyboard input.
 *
 * Every action maps to one or more keys (KeyboardEvent.code) plus a MODE:
 *   - hold:   active while any bound key is down (WASD, shift, ctrl)
 *   - toggle: active from keypress until the same key is pressed again
 *
 * Movement, abilities (task 9) and UI all read from this class. NO other
 * module may attach its own keydown listeners for game actions. Persisted to
 * localStorage; the dev panel (task 6) rebinds/modes actions through it.
 */
export type BindMode = 'hold' | 'toggle';
import type { MovementSource } from './MovementSource';

export interface ActionBinding {
  /**
   * KeyboardEvent.code values (e.g. 'KeyW', 'Space', 'ControlLeft') plus
   * mouse-button codes Mouse0..Mouse5 (1-based button index — Mouse4 is the
   * first side button, the user's "mouse 4"). 2026-12-03: mouse buttons
   * became first-class binds ("left shoots, right is ADS, mouse 4 sprints").
   */
  keys: string[];
  mode: BindMode;
}

export type KeybindConfig = Record<string, ActionBinding>;

/**
 * PointerEvent.button (0-based DOM values) -> bind code. Codes follow the
 * PHYSICAL button number the user sees on the mouse, so the user's
 * "mouse 4" (first side button) is Mouse4:
 *   0 = LMB -> Mouse1, 1 = middle -> Mouse2, 2 = RMB -> Mouse3,
 *   3 = side 1 (browser back) -> Mouse4, 4 = side 2 (browser fwd) -> Mouse5,
 *   5 = rare fifth button -> Mouse6.
 */
export function mouseCodeForButton(button: number): string | null {
  const PHYS: Record<number, number> = { 0: 1, 1: 2, 2: 3, 3: 4, 4: 5, 5: 6 };
  const n = PHYS[button];
  return n ? 'Mouse' + n : null;
}

export const DEFAULT_KEYBINDS: KeybindConfig = {
  // Settings menu (2026-12-03): the settings key opens/closes the keybind
  // panel while NOT pointer-locked (Esc releases the lock; the next press
  // opens the panel). Rebindable like everything else.
  settings: { keys: ['Escape'], mode: 'hold' },
  forward: { keys: ['KeyW'], mode: 'hold' },
  back: { keys: ['KeyS'], mode: 'hold' },
  left: { keys: ['KeyA'], mode: 'hold' },
  right: { keys: ['KeyD'], mode: 'hold' },
  // User spec 2026-12-03: "Mouse 4 is sprint.. it can also be shift" —
  // side button 1 (DOM button 3, browser back) as a second sprint option.
  // TOGGLE (user: "sprint should be a toggle i should just tap it and it is
  // on.. and then tap it or stop moving to turn if off"): tap to latch, tap
  // again to release, or simply stop moving (auto-release: PlayerController).
  // Second-row layout (2026-12-03): a binding shows KEY + ALT — exactly
  // TWO keys; R-Shift dropped (L-Shift covers "shift", Mouse4 is the alt).
  sprint: { keys: ['ShiftLeft', 'Mouse4'], mode: 'toggle' },
  // Melee (user 2026-12-03: "make sure a mele key is bound", then "i have it
  // bound to 9 in the icue software.. so bind mele to 9" — his sniper
  // side-button remaps to keyboard 9 in iCUE, so pressing it fires melee).
  // V stays as the plain-keyboard fallback. The action itself lands with the
  // weapons module (task 15).
  melee: { keys: ['Digit9', 'KeyV'], mode: 'hold' },
  // Aim down sights (user spec 2026-12-03: "right mouse aim down sites").
  // Mouse3 = physical button 3 = RMB. HOLD: zoomed while the button is down.
  // Rebindable like everything else.
  ads: { keys: ['Mouse3'], mode: 'hold' },
  // Jump is edge-triggered by the controller; the mode is nominal here.
  jump: { keys: ['Space'], mode: 'hold' },
  // Contextual (user spec): press while running fast -> slide, otherwise
  // crouch. Hold: crouch/slide ends on release. Toggle: press again to end.
  // 2026-12-05: crouch is Ctrl (user's standard FPS binding). The
  // keyboard lock (fullscreen + navigator.keyboard.lock) now prevents
  // Ctrl+W from closing the tab, so the old "browser eats the combo"
  // problem no longer applies in game mode. C stays as a secondary.
  crouch: { keys: ['ControlLeft', 'ControlRight', 'KeyC'], mode: 'hold' },
  // Dive / Prone: Z or middle mouse. Running = dive (forward lunge),
  // standing = prone (go flat). User 2026-12-05.
  dive: { keys: ['KeyZ', 'Mouse5'], mode: 'hold' },
  // UI: M toggles the mini-map radar (top-left) open to the full map.
  // Edge-triggered by the Game (pressed() read before the player update);
  // rebindable like everything else (decision 2).
  map: { keys: ['KeyM'], mode: 'hold' },
  // Inventory (2026-12-03, user spec: "press I should open to something
  // like [the Destiny character screen]"). Edge-triggered by the Game
  // (OPEN only; while up, the screen's capture listener owns the key).
  inventory: { keys: ['KeyI'], mode: 'hold' },
  // Weapon role slots (task 5, decision 16): 1=primary, 2=special,
  // 3=heavy. Edge-triggered by the Game via pressed(); rebindable.
  weapon1: { keys: ['Digit1'], mode: 'hold' },
  weapon2: { keys: ['Digit2'], mode: 'hold' },
  weapon3: { keys: ['Digit3'], mode: 'hold' },
  // Reload (2026-12-04, user: "weapons need to reload.. Press R to Reload").
  // Edge-triggered by the Game via pressed() (hold mode, like map/inventory
  // — the press edge is what matters); rebindable like everything else.
  reload: { keys: ['KeyR'], mode: 'hold' },
  // Grenade throw (2026-12-05): Q throws the selected type.
  grenade: { keys: ['KeyQ'], mode: 'hold' },
  // Cycle grenade type (2026-12-05): G switches frag/he/fire/smoke.
  grenadeCycle: { keys: ['KeyG'], mode: 'hold' },
  // Interact / pick up (2026-12-05, user spec): E
  interact: { keys: ['KeyE'], mode: 'hold' }
  // task 9: ability1/ability2/ability3, ...
};

const STORAGE_KEY = 'cop.keybinds.v1';

/**
 * Every event.code value this KeyboardEvent could correspond to.
 *
 * Primary: the real `e.code`. Fallback: derived from `e.key` for digits
 * (Digit0-9), letters (KeyA-Z) and F1-F12.
 *
 * WHY: driver-level remaps (the user's iCUE sniper side-button → keyboard
 * 9) can deliver an event whose `key` is right but whose `code` is mangled
 * or empty — a code-only match sees nothing. Matching the candidates makes
 * the action fire either way. A genuine top-row 9 press yields exactly
 * ['Digit9'], so ordinary keyboards are byte-for-byte unaffected.
 * (Numpad 9 also maps to Digit9 as a bonus alias — harmless for hold binds.)
 */
export function candidateCodes(e: KeyboardEvent): string[] {
  const out: string[] = [];
  if (e.code) out.push(e.code);
  const k = e.key;
  let alt: string | null = null;
  if (k.length === 1) {
    if (k >= '0' && k <= '9') alt = 'Digit' + k;
    else {
      const up = k.toUpperCase();
      if (up >= 'A' && up <= 'Z') alt = 'Key' + up;
    }
  } else if (/^F(1[0-2]|[1-9])$/.test(k)) {
    alt = k;
  }
  if (alt && !out.includes(alt)) out.push(alt);
  return out;
}

export class Keybinds implements MovementSource {
  private config: KeybindConfig;
  private down = new Set<string>();
  /** Mouse keys added by REAL pointerdown events and removed only by the
   *  matching pointerup/pointercancel — the page's model of which buttons
   *  the hand is physically holding. Deliberately NOT cleared by
   *  clearHeld (lock loss): that is what lets the ADS latch tell "the
   *  button is still down" from "the controller re-asserted it" — and it
   *  is keyed by `e.button` CODES, which stay correct on drivers that
   *  corrupt the raw `buttons` bitmask (user's iCUE delivers RMB presses
   *  with buttons=2 instead of 4, 2026-12-05 telemetry). */
  private userHeld = new Set<string>();
  private toggled = new Set<string>();
  private prevDown: Record<string, boolean> = {};
  /** Physical mouse-button bitmask from the latest pointer event (bit 2 =
   *  RMB). Pointer events carry the REAL button state even while the
   *  pointer is unlocked, so this is ground truth for "is RMB still held"
   *  across a lock loss (2026-12-05: the driver-drop ADS latch). */
  private lastButtons = 0;
  /** Previous frame's button bitmask — used to detect chorded transitions
   *  that arrive as pointermove (not pointerdown/up) when a second button
   *  is pressed while the first is held. */
  private prevButtons = 0;
  /** True while the game is in "game mode" (fullscreen + keyboard lock). */
  private gameMode = false;

  constructor() {
    this.config = { ...DEFAULT_KEYBINDS };
    for (const [action, binding] of Object.entries(this.load())) {
      if (binding) this.config[action] = binding;
    }
    // 2026-12-03: sprint's default flipped hold -> toggle (user: "sprint
    // should be a toggle i should just tap it and it is on.."). A saved
    // binding that is EXACTLY the old default (same keys, old mode) is
    // upgraded; a customized sprint binding keeps the user's chosen mode.
    const sb = this.config.sprint;
    const sd = DEFAULT_KEYBINDS.sprint;
    if (
      sb &&
      sb.mode === 'hold' &&
      sb.keys.length === sd.keys.length &&
      sd.keys.every((k) => sb.keys.includes(k))
    ) {
      sb.mode = 'toggle';
      this.persist();
    }
    // 2026-12-03: melee's default moved KeyV -> Digit9+KeyV (user: his iCUE
    // sniper side-button remaps to keyboard 9, "bind mele to 9"). A saved
    // binding that is EXACTLY the old default gets the new keys; a
    // customized binding keeps the user's.
    const mb = this.config.melee;
    if (mb && mb.mode === 'hold' && mb.keys.length === 1 && mb.keys[0] === 'KeyV') {
      mb.keys = [...DEFAULT_KEYBINDS.melee.keys];
      this.persist();
    }
    // 2026-12-04: ADS must be HOLD (user: "you should have to hold the
    // right click to ADS.. and when you let go it goes back to Hip
    // Fire"). A saved binding that is exactly the default key in TOGGLE
    // mode is upgraded; a customized binding keeps the user's choice.
    const ab = this.config.ads;
    if (ab && ab.mode === 'toggle' && ab.keys.length === 1 && ab.keys[0] === 'Mouse3') {
      ab.mode = 'hold';
      this.persist();
    }
    // 2026-12-03 (second row): the settings UI shows exactly KEY + ALT, so
    // the defaults were trimmed to two keys each. A saved binding whose
    // keys are all inside the LEGACY union for that action (old 3-key
    // defaults, or the intermediate states shipped between releases) gets
    // the new pair; a genuinely customized binding (any key outside the
    // legacy set) keeps the user's keys.
    const legacy: Record<string, string[]> = {
      sprint: ['ShiftLeft', 'ShiftRight', 'Mouse4'],
      crouch: ['ControlLeft', 'ControlRight', 'KeyC']
    };
    for (const action of ['sprint', 'crouch'] as string[]) {
      const nb = this.config[action];
      const nd = DEFAULT_KEYBINDS[action];
      if (nb && nb.keys.length > 0 && nb.keys.every((k) => legacy[action].includes(k))) {
        nb.keys = [...nd.keys];
        this.persist();
      }
    }
    for (const a of Object.keys(this.config)) this.prevDown[a] = false;
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    // Mouse-button binds (2026-12-03): pointer events cover all five
    // buttons + touch; window-level so pointer-lock state doesn't matter.
    window.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointerup', this.onPointerUp);
    // pointercancel reuses onPointerUp: the OS cancels a pointer operation
    // (button released outside the window / lock loss mid-press) without
    // a pointerup — without this a stuck RMB left ADS latched forever
    // (user 2026-12-04: ADS felt like a toggle).
    window.addEventListener('pointercancel', this.onPointerUp);
    // pointermove carries the physical `buttons` bitmask even while the
    // pointer is unlocked — the only continuous source of "which buttons
    // are really down" after a lock loss (2026-12-05 ADS latch).
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('blur', this.onBlur);
    // Game mode: when fullscreen activates, lock the keyboard so browser
    // shortcuts (Ctrl+W, F5, etc.) reach the page instead of being eaten.
    document.addEventListener('fullscreenchange', this.onFullscreenChange);
    // Safety net: if Ctrl is held when the page is about to unload (e.g.
    // Ctrl+R on a browser without keyboard lock support), show a
    // confirmation dialog so the user can cancel.
    window.addEventListener('beforeunload', this.onBeforeUnload);
  }

  /** Action is active right now (respecting hold/toggle). */
  isDown(action: string): boolean {
    const b = this.config[action];
    if (!b) return false;
    if (b.mode === 'toggle') return this.toggled.has(action);
    return b.keys.some((k) => this.down.has(k));
  }

  /** True only on the frame the action transitions (either direction). */
  pressed(action: string): boolean {
    const now = this.isDown(action);
    return now !== (this.prevDown[action] ?? false);
  }

  /** Call once per frame, at the END of the update pass. */
  endFrame(): void {
    for (const a of Object.keys(this.config)) this.prevDown[a] = this.isDown(a);
  }

  getBinding(action: string): ActionBinding | undefined {
    return this.config[action];
  }

  /** All current bindings (settings page / dev console read this). */
  all(): KeybindConfig {
    return this.config;
  }

  /** Name of the action that currently uses this key (null if none / owned). */
  findOwner(code: string, skipAction?: string): string | null {
    for (const [a, b] of Object.entries(this.config)) {
      if (a !== skipAction && b.keys.includes(code)) return a;
    }
    return null;
  }

  /** Rebind an action's keys (dev panel). Persists. */
  setKeys(action: string, keys: string[]): void {
    const b = this.config[action];
    if (!b) return;
    b.keys = keys;
    this.persist();
  }

  /**
   * Set ONE slot of an action's key row (settings second row, 2026-12-03):
   * slot 0 = primary, slot 1 = alt. The other slot keeps its current key;
   * `code = null` clears the slot. Duplicate keys are dropped (a key can't
   * be both primary and alt of the same action). Persists.
   */
  setKeySlot(action: string, slot: 0 | 1, code: string | null): void {
    const b = this.config[action];
    if (!b) return;
    const keys: (string | undefined)[] = [...b.keys];
    if (slot === 0) {
      keys[0] = code ?? undefined;
      if (code && keys[1] === code) keys[1] = undefined;
    } else {
      keys[1] = code ?? undefined;
      if (code && keys[0] === code) keys[0] = code; // same key: keep it once, as primary
    }
    b.keys = keys.filter((k): k is string => Boolean(k));
    this.persist();
  }

  /** Switch an action between hold/toggle (dev panel). Persists. */
  setMode(action: string, mode: BindMode): void {
    const b = this.config[action];
    if (!b) return;
    b.mode = mode;
    if (mode === 'hold') this.toggled.delete(action);
    this.persist();
  }

  reset(): void {
    this.config = { ...DEFAULT_KEYBINDS };
    this.toggled.clear();
    this.down.clear();
    this.userHeld.clear();
    this.persist();
  }

  /** Drop all held keys (pointer lock lost, focus changes). `userHeld`
   *  survives by design — it only moves on real press/release events,
   *  which is what the controller's ADS latch queries (see isUserHeld). */
  clearHeld(): void {
    this.down.clear();
    this.prevButtons = 0;
  }

  /** True while a key's real pointerdown has no matching release yet.
   *  This is the driver-proof "is the button physically held" signal
   *  (the raw `buttons` bitmask is not — see the userHeld field note). */
  isUserHeld(key: string): boolean {
    return this.userHeld.has(key);
  }

  /** Physical mouse-button bitmask from the latest pointer event (bit 2 =
   *  RMB). Kept live while unlocked — see the class field note. */
  get physicalButtons(): number {
    return this.lastButtons;
  }

  /** Latch/unlatch one key in memory (MovementSource contract). Never
   *  touches the persisted bindings. */
  setHeld(key: string, on: boolean): void {
    if (on) this.down.add(key);
    else this.down.delete(key);
  }

  /**
   * Externally latch/release a toggle action (2026-12-03): the controller
   * auto-releases a toggled sprint when the player stops moving. Touches
   * only the in-memory latch — never the persisted key bindings.
   */
  setToggled(action: string, on: boolean): void {
    if (on) this.toggled.add(action);
    else this.toggled.delete(action);
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('blur', this.onBlur);
    document.removeEventListener('fullscreenchange', this.onFullscreenChange);
    window.removeEventListener('beforeunload', this.onBeforeUnload);
    this.exitGameMode();
  }

  /**
   * Enter game mode: request fullscreen on the canvas's parent (the page
   * element). The keyboard lock activates automatically via
   * onFullscreenChange once fullscreen is confirmed. Call from a user
   * gesture (click / pointerdown) — the browser requires one for
   * requestFullscreen.
   */
  enterGameMode(): void {
    this.gameMode = true;
    // requestFullscreen on the document root (the page). The canvas is
    // inside it, so the game fills the screen.
    const el = document.documentElement;
    if (!document.fullscreenElement) {
      el.requestFullscreen?.().catch(() => {});
    }
  }

  /** Exit game mode: release keyboard lock + fullscreen. */
  exitGameMode(): void {
    this.gameMode = false;
    this.unlockKeyboard();
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    }
  }

  /** True while in game mode (fullscreen + keyboard lock active). */
  get inGameMode(): boolean {
    return this.gameMode;
  }

  private unlockKeyboard(): void {
    try {
      if ('keyboard' in navigator && 'unlock' in (navigator as Navigator & { keyboard: { unlock: () => void } })) {
        (navigator as Navigator & { keyboard: { unlock: () => void } }).keyboard.unlock();
      }
    } catch { /* not supported or not locked — ignore */ }
  }

  private onFullscreenChange = (): void => {
    if (document.fullscreenElement && this.gameMode) {
      // Fullscreen is active — lock all keys so Ctrl+W, F5, etc. reach
      // the page. The browser's escape hatch (2s Esc hold) still works.
      try {
        if ('keyboard' in navigator && 'lock' in (navigator as Navigator & { keyboard: { lock: () => Promise<void> } })) {
          (navigator as Navigator & { keyboard: { lock: () => Promise<void> } }).keyboard.lock().catch(() => {});
        }
      } catch { /* not supported — game still works without lock */ }
    } else if (!document.fullscreenElement) {
      // Fullscreen exited — release the keyboard lock.
      this.unlockKeyboard();
    }
  };

  /** Safety net: block page unload while Ctrl is held (crouch). Catches
   *  Ctrl+R / Ctrl+W on browsers without keyboard lock support. The
   *  dialog gives the user a chance to cancel. */
  private onBeforeUnload = (e: Event): void => {
    if (this.gameMode && (this.down.has('ControlLeft') || this.down.has('ControlRight'))) {
      e.preventDefault();
      (e as BeforeUnloadEvent).returnValue = '';
    }
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    for (const c of candidateCodes(e)) this.down.add(c);
    // In game mode (fullscreen + keyboard lock), suppress the browser's
    // default action for ALL keys. The keyboard lock means the browser
    // won't act on reserved shortcuts (Ctrl+W, Ctrl+R, F5) — but on
    // browsers without keyboard lock support, preventDefault at least
    // stops non-reserved combos (Ctrl+S, Ctrl+P, F11, etc.).
    if (this.gameMode) {
      e.preventDefault();
    } else if (e.code === 'Space') {
      // Outside game mode: only suppress page-scroll keys.
      e.preventDefault();
    }
    const codes = candidateCodes(e);
    for (const [action, b] of Object.entries(this.config)) {
      if (b.mode === 'toggle' && !e.repeat && b.keys.some((k) => codes.includes(k))) {
        if (this.toggled.has(action)) this.toggled.delete(action);
        else this.toggled.add(action);
      }
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    for (const c of candidateCodes(e)) this.down.delete(c);
  };

  private onPointerDown = (e: PointerEvent): void => {
    this.lastButtons = e.buttons;
    this.prevButtons = e.buttons;
    const code = mouseCodeForButton(e.button);
    if (!code) return;
    this.down.add(code);
    this.userHeld.add(code);
    for (const [action, b] of Object.entries(this.config)) {
      if (b.mode === 'toggle' && b.keys.includes(code)) {
        if (this.toggled.has(action)) this.toggled.delete(action);
        else this.toggled.add(action);
      }
    }
  };

  private onPointerUp = (e: PointerEvent): void => {
    this.lastButtons = e.buttons;
    this.prevButtons = e.buttons;
    const code = mouseCodeForButton(e.button);
    if (!code) return;
    this.down.delete(code);
    this.userHeld.delete(code);
  };

  private onPointerMove = (e: PointerEvent): void => {
    // Moves flow whether locked or not and carry a physical `buttons`
    // snapshot — USABLE FOR ADDITIONS, LYING FOR SUBTRACTIONS.
    // 12-17S LAW (user telemetry 2026-12-17: "cannot ads and shoot at the
    // same time"): this machine's mouse driver corrupts the bitmask
    // MID-CHORD (measured 2026-12-04: lone RMB = buttons 2, not 4; while
    // RMB+LMB chord, moves arrive with the RMB bit MISSING or the whole
    // mask zeroed). The old code mirrored those ghosts into `down` AND
    // `userHeld` — the one set the CODE-event law says is trustworthy —
    // so holding RMB (ADS) + clicking LMB made a pointermove DELETE
    // Mouse3 and drop the aim mid-hold (log t=...437717-437728: stray
    // Pu b=0 → ADS=False eleven ms later on a zeroed mask).
    // Therefore: the mask may ADD states (rescue presses the driver
    // swallowed) but NEVER REMOVE them. Removal comes only from real
    // pointerup/pointercancel (code-correct) or blur. A truly eaten
    // release self-heals on the user's NEXT press+release pair.
    this.lastButtons = e.buttons;
    if (e.pointerType !== 'touch') {
      for (let i = 0; i < 5; i++) {
        const bit = 1 << i;
        const isDown = (e.buttons & bit) !== 0;
        const wasDown = (this.prevButtons & bit) !== 0;
        const code = mouseCodeForButton(i);
        if (!code) continue;
        if (isDown && !wasDown) {
          // Button just went down (arrived via pointermove, not pointerdown)
          this.down.add(code);
          this.userHeld.add(code);
        }
        // (!isDown && wasDown): DELIBERATELY IGNORED — a corrupted mask
        // must never delete a held state (12-17S).
      }
      // Safety net, narrowed (12-17S): clear stale `down` codes ONLY when
      // nothing is believed physically held (userHeld empty — real events
      // own that set). While a real press stands unreleased the net stays
      // quiet instead of wiping a live ADS/fire hold on a lying mask.
      if (e.button < 0 && e.buttons === 0 && this.userHeld.size === 0) {
        for (const code of ['Mouse0', 'Mouse1', 'Mouse2', 'Mouse3', 'Mouse4']) {
          this.down.delete(code);
        }
      }
    }
    this.prevButtons = e.buttons;
  };

  private onBlur = (): void => {
    this.down.clear();
    this.userHeld.clear();
    // Window blur = the physical hand state is unknown again.
    this.lastButtons = 0;
    this.prevButtons = 0;
  };

  private load(): Partial<KeybindConfig> {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? (JSON.parse(raw) as Partial<KeybindConfig>) : {};
    } catch {
      return {};
    }
  }

  private persist(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.config));
    } catch {
      // storage unavailable (private mode) — bindings stay in-memory
    }
  }
}
