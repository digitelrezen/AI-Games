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
 * 2026-12-04 addition: REMOTE TELEMETRY. The user reported "RMB held + LMB
 * click = no shot" on ALL weapons and could not run the dev console — the
 * diagnosis had to come back WITHOUT user effort. So the probe also records
 * a compact event log (every pointer/lock/focus/visibility event + fire
 * attempts with the gate that blocked them) and POSTs it to a LAN collector
 * (GameConfig.telemetry.inputLogUrl) every few seconds. `mode:'no-cors'`
 * means the response is opaque and never read — the bytes still arrive; a
 * dead collector must never touch gameplay.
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
const TEL_CAP = 6000;

class InputProbeImpl {
  private keys: KeyProbe[] = [];
  private pointers: PointerProbe[] = [];
  private locks: LockProbe[] = [];
  /** Buttons currently held, tracked passively from the same raw events. */
  private heldButtons = new Set<number>();

  /** Per-page session id (one file per tab load on the collector). */
  readonly sid: string;
  /** Pending telemetry lines (JSON, one event per line). */
  private tel: string[] = [];
  /** '' = telemetry disabled. */
  private telUrl = '';
  private telTimer: number | null = null;
  /** How many flushes actually landed (best effort; opaque in no-cors). */
  telFlushes = 0;
  /** Last flush outcome if the mode ever allows reading it (mostly 'opaque'). */
  telLastStatus: string = 'idle';

  constructor() {
    let sid = '';
    try {
      sid = (crypto as Crypto & { randomUUID?: () => string }).randomUUID?.() ??
        Math.random().toString(36).slice(2) + Date.now().toString(36);
    } catch {
      sid = Math.random().toString(36).slice(2);
    }
    this.sid = sid;

    window.addEventListener('keydown', (e: KeyboardEvent) => {
      this.keys.push({
        code: e.code,
        key: e.key,
        location: e.location,
        trusted: e.isTrusted
      });
      if (this.keys.length > RING) this.keys.shift();
      this.note({ e: 'kd', c: e.code, k: e.key, tr: e.isTrusted });
    });
    window.addEventListener('keyup', (e: KeyboardEvent) => {
      this.note({ e: 'ku', c: e.code, tr: e.isTrusted });
    });
    window.addEventListener('pointerdown', (e: PointerEvent) => {
      this.heldButtons.add(e.button);
      this.pointers.push({
        button: e.button,
        pointerType: e.pointerType,
        trusted: e.isTrusted
      });
      if (this.pointers.length > RING) this.pointers.shift();
      // `btn` = the raw `buttons` bitmask — the collector can tell which
      // buttons were ALREADY held when this one landed (the RMB+LMB combo).
      this.note({ e: 'pd', b: e.button, btn: e.buttons, tr: e.isTrusted, ty: e.pointerType });
    });
    // A held button is gone when the OS says so — up OR cancel (a pointer
    // lock release cancels every held button, so cancel is the event that
    // tells us the hand state went quiet mid-ADS).
    const release = (tag: string) => (e: PointerEvent): void => {
      this.heldButtons.delete(e.button);
      this.note({ e: tag, b: e.button, btn: e.buttons, tr: e.isTrusted });
    };
    window.addEventListener('pointerup', release('pu'));
    window.addEventListener('pointercancel', release('pc'));
    // 2026-12-04: log capture gain/loss/refusal with the buttons that were
    // held at the moment — the diagnostic for "RMB held + LMB click = no
    // shot": if a 'change gained=false' lands while held=[2] (or [1,2]),
    // the OS/browser dropped the capture under the held button and no
    // in-game code can see the click that followed.
    document.addEventListener('pointerlockchange', () => {
      const gained = !!document.pointerLockElement;
      const held = [...this.heldButtons].sort((a, b) => a - b);
      this.locks.push({ kind: 'change', gained, held, t: Date.now() });
      if (this.locks.length > LOCK_RING) this.locks.shift();
      this.note({ e: 'lock', g: gained, held, vis: document.visibilityState });
    });
    document.addEventListener('pointerlockerror', () => {
      const held = [...this.heldButtons].sort((a, b) => a - b);
      this.locks.push({ kind: 'error', gained: false, held, t: Date.now() });
      if (this.locks.length > LOCK_RING) this.locks.shift();
      this.note({ e: 'lockerr', held });
    });
    // Window focus + page visibility: a capture loss that coincides with a
    // blur/hidden transition points at the OS (another app, sleep, the
    // browser itself); a loss with focus intact points at Chrome's lock.
    window.addEventListener('blur', () => this.note({ e: 'blur' }));
    window.addEventListener('focus', () => this.note({ e: 'focus' }));
    document.addEventListener('visibilitychange', () => {
      this.note({ e: 'vis', v: document.visibilityState });
      if (document.visibilityState === 'hidden') this.flush();
    });
    window.addEventListener('pagehide', () => this.flush());
  }

  /** Enable remote telemetry. No-op when already enabled or url empty. */
  configureTelemetry(url: string, flushMs: number): void {
    if (!url || this.telTimer !== null) return;
    this.telUrl = url;
    this.note({
      e: 'boot',
      build: this.buildTag(),
      href: location.href,
      vis: document.visibilityState,
      ua: navigator.userAgent.slice(0, 120),
      ts: new Date().toISOString()
    });
    this.telTimer = window.setInterval(() => this.flush(), flushMs);
  }

  /** Disable remote telemetry (dev console `tel off`). */
  disableTelemetry(): void {
    if (this.telTimer !== null) window.clearInterval(this.telTimer);
    this.telTimer = null;
    this.telUrl = '';
    this.tel = [];
  }

  get telemetryEnabled(): boolean {
    return this.telUrl !== '';
  }

  /** Name of the loaded index bundle (which build is actually running). */
  buildTag(): string {
    try {
      const names = (performance.getEntriesByType('resource') as PerformanceResourceTiming[])
        .map(r => r.name);
      const idx = names.find(n => /index-[A-Za-z0-9_-]+\.js$/.test(n));
      return idx ? idx.split('/').pop()! : 'unknown';
    } catch {
      return 'unknown';
    }
  }

  /** Append one compact event (no-op while telemetry is off). */
  note(ev: Record<string, unknown>): void {
    if (!this.telUrl) return;
    this.tel.push(JSON.stringify({ ...ev, t: Date.now(), sid: this.sid }));
    if (this.tel.length > TEL_CAP) this.tel.splice(0, this.tel.length - TEL_CAP);
  }

  /** POST the pending log to the collector (best effort, never throws). */
  flush(): void {
    if (!this.telUrl || this.tel.length === 0) return;
    const body = this.tel.join('\n') + '\n';
    this.tel = [];
    try {
      fetch(this.telUrl, { method: 'POST', mode: 'no-cors', body }).then(
        () => {
          this.telFlushes++;
          this.telLastStatus = 'opaque-ok';
        },
        () => {
          this.telLastStatus = 'failed';
        }
      );
    } catch {
      this.telLastStatus = 'threw';
    }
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
