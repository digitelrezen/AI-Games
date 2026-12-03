/**
 * InputProbe (2026-12-03): a passive tap on raw keyboard + pointer events.
 *
 * Keeps a small ring buffer of what the OS ACTUALLY delivered, so the admin
 * panel can show exactly how a hardware button arrives in the browser. This
 * is the diagnostic for driver-level remaps (e.g. iCUE's mouse side button
 * remapped to keyboard 9): if the remap delivers a KeyboardEvent with a
 * wrong/empty `code` but a right `key`, the panel shows it — and Keybinds'
 * candidate matching (see candidateCodes) makes the action fire anyway. If
 * NOTHING arrives at all, the remap is dead on the OS side (iCUE profile /
 * game mode) and no in-game change can fix it.
 *
 * The probe is read-only: it never preventDefaults, never blocks, never
 * drives game state — Keybinds is still the only input authority.
 */

export interface KeyProbe {
  /** KeyboardEvent.code as delivered ('' when the browser could not derive it). */
  code: string;
  /** KeyboardEvent.key as delivered (the character, e.g. '9'). */
  key: string;
  /** KeyboardEvent.location (0 = standard, 1 = numpad, 2 = keypad). */
  location: number;
  /** true only for real hardware events (false for synthetic dispatches). */
  trusted: boolean;
}

export interface PointerProbe {
  /** PointerEvent.button (DOM 0-based). */
  button: number;
  /** 'mouse' | 'pen' | 'touch'. */
  pointerType: string;
  trusted: boolean;
}

const RING = 8;

class InputProbeImpl {
  private keys: KeyProbe[] = [];
  private pointers: PointerProbe[] = [];

  constructor() {
    window.addEventListener('keydown', (e: KeyboardEvent) => {
      this.keys.push({
        code: e.code,
        key: e.key,
        location: e.location,
        trusted: e.isTrusted
      });
      if (this.keys.length > RING) this.keys.shift();
    });
    window.addEventListener('pointerdown', (e: PointerEvent) => {
      this.pointers.push({
        button: e.button,
        pointerType: e.pointerType,
        trusted: e.isTrusted
      });
      if (this.pointers.length > RING) this.pointers.shift();
    });
  }

  get lastKey(): KeyProbe | null {
    return this.keys[this.keys.length - 1] ?? null;
  }

  get lastPointer(): PointerProbe | null {
    return this.pointers[this.pointers.length - 1] ?? null;
  }

  /** Ring of the most recent raw keyboard events (oldest first). */
  keyLog(): KeyProbe[] {
    return [...this.keys];
  }

  /** Ring of the most recent raw pointerdown events (oldest first). */
  pointerLog(): PointerProbe[] {
    return [...this.pointers];
  }

  /** One-line human summary (admin panel readout). */
  describeKey(k: KeyProbe | null): string {
    if (!k) return 'none yet — press a key';
    return `code=${k.code || '(empty)'} key=${JSON.stringify(k.key)} ${k.location === 1 ? '(numpad) ' : ''}${k.trusted ? '(real)' : '(synthetic)'}`;
  }

  describePointer(p: PointerProbe | null): string {
    if (!p) return 'none yet — press a button';
    return `button=${p.button} ${p.pointerType} ${p.trusted ? '(real)' : '(synthetic)'}`;
  }
}

/** Module-level singleton: constructing it attaches the passive listeners. */
export const inputProbe = new InputProbeImpl();
