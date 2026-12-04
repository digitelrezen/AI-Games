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

export interface LockProbe {
  /** 'change' = the lock was gained/lost; 'error' = a capture request was refused. */
  kind: 'change' | 'error';
  /** (change only) true when this event GAINED the lock. */
  gained: boolean;
  /** DOM buttons physically held at the moment (tracked from pointer down/up/cancel). */
  held: number[];
  /** epoch ms. */
  t: number;
}

const RING = 8;
const LOCK_RING = 16;

class InputProbeImpl {
  private keys: KeyProbe[] = [];
  private pointers: PointerProbe[] = [];
  private locks: LockProbe[] = [];
  /** Buttons currently held, tracked passively from the same raw events. */
  private heldButtons = new Set<number>();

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
      this.heldButtons.add(e.button);
      this.pointers.push({
        button: e.button,
        pointerType: e.pointerType,
        trusted: e.isTrusted
      });
      if (this.pointers.length > RING) this.pointers.shift();
    });
    // A held button is gone when the OS says so — up OR cancel (a pointer
    // lock release cancels every held button, so cancel is the event that
    // tells us the hand state went quiet mid-ADS).
    const release = (e: PointerEvent): void => {
      this.heldButtons.delete(e.button);
    };
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    // 2026-12-04: log capture gain/loss/refusal with the buttons that were
    // held at the moment — the diagnostic for "RMB held + LMB click = no
    // shot": if a 'change gained=false' lands while held=[2] (or [1,2]),
    // the OS/browser dropped the capture under the held button and no
    // in-game code can see the click that followed.
    document.addEventListener('pointerlockchange', () => {
      this.locks.push({
        kind: 'change',
        gained: !!document.pointerLockElement,
        held: [...this.heldButtons].sort((a, b) => a - b),
        t: Date.now()
      });
      if (this.locks.length > LOCK_RING) this.locks.shift();
    });
    document.addEventListener('pointerlockerror', () => {
      this.locks.push({
        kind: 'error',
        gained: false,
        held: [...this.heldButtons].sort((a, b) => a - b),
        t: Date.now()
      });
      if (this.locks.length > LOCK_RING) this.locks.shift();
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

  /** Ring of the most recent capture change/refusal events (oldest first). */
  lockLog(): LockProbe[] {
    return [...this.locks];
  }

  /** One-line human summary of a capture event (admin panel readout). */
  describeLock(l: LockProbe): string {
    const what = l.kind === 'error' ? 'refused' : (l.gained ? 'gained' : 'LOST');
    const held = l.held.length ? ` held=[${l.held.join(',')}]` : '';
    return `${what}${held} @ ${new Date(l.t).toLocaleTimeString()}`;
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
