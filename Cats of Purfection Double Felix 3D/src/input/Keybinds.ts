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
  /** KeyboardEvent.code values (e.g. 'KeyW', 'Space', 'ControlLeft'). */
  keys: string[];
  mode: BindMode;
}

export type KeybindConfig = Record<string, ActionBinding>;

export const DEFAULT_KEYBINDS: KeybindConfig = {
  // Settings menu (2026-12-03): the settings key opens/closes the keybind
  // panel while NOT pointer-locked (Esc releases the lock; the next press
  // opens the panel). Rebindable like everything else.
  settings: { keys: ['Escape'], mode: 'hold' },
  forward: { keys: ['KeyW'], mode: 'hold' },
  back: { keys: ['KeyS'], mode: 'hold' },
  left: { keys: ['KeyA'], mode: 'hold' },
  right: { keys: ['KeyD'], mode: 'hold' },
  sprint: { keys: ['ShiftLeft', 'ShiftRight'], mode: 'hold' },
  // Jump is edge-triggered by the controller; the mode is nominal here.
  jump: { keys: ['Space'], mode: 'hold' },
  // Contextual (user spec): press while running fast -> slide, otherwise
  // crouch. Hold: crouch/slide ends on release. Toggle: press again to end.
  crouch: { keys: ['ControlLeft', 'ControlRight'], mode: 'hold' },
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
  weapon3: { keys: ['Digit3'], mode: 'hold' }
  // task 9: ability1/ability2/ability3, interact, reload, ...
};

const STORAGE_KEY = 'cop.keybinds.v1';

export class Keybinds implements MovementSource {
  private config: KeybindConfig;
  private down = new Set<string>();
  private toggled = new Set<string>();
  private prevDown: Record<string, boolean> = {};

  constructor() {
    this.config = { ...DEFAULT_KEYBINDS };
    for (const [action, binding] of Object.entries(this.load())) {
      if (binding) this.config[action] = binding;
    }
    for (const a of Object.keys(this.config)) this.prevDown[a] = false;
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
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
    this.persist();
  }

  /** Drop all held keys (pointer lock lost, focus changes). */
  clearHeld(): void {
    this.down.clear();
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    this.down.add(e.code);
    // Page-scroll suppression is the input system's job, not the controller's.
    if (e.code === 'Space') e.preventDefault();
    for (const [action, b] of Object.entries(this.config)) {
      if (b.mode === 'toggle' && b.keys.includes(e.code) && !e.repeat) {
        if (this.toggled.has(action)) this.toggled.delete(action);
        else this.toggled.add(action);
      }
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.down.delete(e.code);
  };

  private onBlur = (): void => {
    this.down.clear();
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
