import { Container, Control, TextBlock } from '@babylonjs/gui';
import type { AdvancedDynamicTexture } from '@babylonjs/gui';
import { Keybinds, mouseCodeForButton } from '../input/Keybinds';
import { keyLabel } from '../input/KeyLabels';

export interface SettingsCallbacks {
  /** Escape/close — the Game tears the panel down and restores input. */
  onClose: () => void;
}

/**
 * Keybinds settings page (controls pass, 2026-12-03).
 *
 * One row per action: the current key(s) and the HOLD/TOGGLE mode. Click a
 * key cell to capture the next key press (Esc cancels); keys in use by
 * another action are refused. Click the mode cell to flip hold/toggle
 * (crouch is the contextual one: toggle = press again to stand; user spec
 * "toggle or hold controls in the key bindings"). Everything persists to
 * localStorage through the shared `Keybinds` instance (cop.keybinds.v1) —
 * the page is a pure editor over it, no second source of truth.
 *
 * HOSTING (verified v8 constraint): the panel is a plain `Container` on an
 * EXISTING fullscreen ADT (the dev console's), NOT its own
 * CreateFullscreenUI. Two CreateFullscreenUI ADTs at once → each builds its
 * own Layer, and the first one swallows ALL canvas pointer events — the
 * second panel is visible but dead (found by headless verification
 * 2026-12-03). One ADT, one interactive surface, no starvation.
 *
 * Keyboard discipline (Babylon v8): the page registers its keydown listener
 * on `window` in the CAPTURE phase and stops propagation, so rebind
 * keypresses and the close key never leak to the `Keybinds` input system or
 * the ADT's focused control. The Game gates the player controller
 * (inputEnabled = false) while the page is up.
 */
export class SettingsScreen {
  private host: AdvancedDynamicTexture;
  private root: Container;
  private panel: Container;
  private keybinds: Keybinds;
  private callbacks: SettingsCallbacks;
  private keyLabels = new Map<string, TextBlock>();
  private keyCells = new Map<string, Container>();
  private altLabels = new Map<string, TextBlock>();
  private altCells = new Map<string, Container>();
  private modeLabels = new Map<string, TextBlock>();
  /** Display names for the action ids (conflict messages). */
  private actionNames = new Map<string, string>();
  private status: TextBlock;
  /** Action currently capturing a new key (null = idle). */
  private captureAction: string | null = null;
  /** Which slot of that action is capturing (0 = KEY, 1 = ALT). */
  private captureSlot: 0 | 1 = 0;
  private active = false;

  constructor(host: AdvancedDynamicTexture, keybinds: Keybinds, callbacks: SettingsCallbacks) {
    this.host = host;
    this.keybinds = keybinds;
    this.callbacks = callbacks;

    this.root = new Container('settingsRoot');

    // dim the world behind the panel; swallows pointer input. Lives inside
    // `root` (not directly on the host) so show()/dispose() toggle ONE node.
    const veil = new Container('settingsVeil');
    veil.width = '100%';
    veil.height = '100%';
    veil.background = '#01020499';
    veil.isPointerBlocker = true;
    this.root.addControl(veil);
    this.host.addControl(this.root);

    this.panel = new Container('settingsPanel');
    this.panel.widthInPixels = 860;
    this.panel.heightInPixels = 700;
    this.panel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    this.panel.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
    this.panel.background = '#0a0d15f5';
    this.root.addControl(this.panel);

    // v8 layout ground truth (same as CreationScreen): LEFT+TOP +
    // leftInPixels/topInPixels = deterministic absolute placement; bare
    // numbers are percentage ratios, so always the *InPixels setters.
    const place = (c: Control, x: number, y: number, w: number, h: number) => {
      c.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
      c.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
      c.leftInPixels = x;
      c.topInPixels = y;
      c.widthInPixels = w;
      c.heightInPixels = h;
    };
    const hcenter = (c: Control) => {
      c.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
      c.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    };

    const title = new TextBlock('settingsTitle', 'SETTINGS');
    title.fontSize = 38;
    title.color = '#fbbf24';
    title.isPointerBlocker = false;
    place(title, 0, 16, 700, 52);
    title.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    this.panel.addControl(title);

    const subtitle = new TextBlock('settingsSubtitle', 'KEYBINDS — every control has a KEY and an optional ALT key; EITHER one triggers it. Click a cell, press the new key or a mouse button (Esc cancels; pressing the key already in that cell clears it)');
    subtitle.fontSize = 14;
    subtitle.color = '#94a3b8';
    subtitle.isPointerBlocker = false;
    place(subtitle, 0, 72, 860, 20);
    subtitle.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    this.panel.addControl(subtitle);

    // column headers (2nd row, 2026-12-03: ALT column added)
    const hAction = new TextBlock('settingsHAction', 'ACTION');
    const hKey = new TextBlock('settingsHKey', 'KEY');
    const hAlt = new TextBlock('settingsHAlt', 'ALT (2ND)');
    const hMode = new TextBlock('settingsHMode', 'MODE');
    for (const [h, x, w] of [
      [hAction, 24, 200],
      [hKey, 236, 190],
      [hAlt, 438, 190],
      [hMode, 640, 150]
    ] as [TextBlock, number, number][]) {
      h.fontSize = 11;
      h.color = '#64748b';
      h.isPointerBlocker = false;
      place(h, x, 98, w, 14);
      this.panel.addControl(h);
    }

    const ROWS: { action: string; label: string }[] = [
      { action: 'settings', label: 'Settings menu' },
      { action: 'forward', label: 'Forward' },
      { action: 'back', label: 'Back' },
      { action: 'left', label: 'Left' },
      { action: 'right', label: 'Right' },
      { action: 'sprint', label: 'Sprint' },
      { action: 'ads', label: 'Aim (ADS)' },
      { action: 'jump', label: 'Jump' },
      { action: 'crouch', label: 'Crouch / Slide' },
      { action: 'dive', label: 'Dive / Prone' },
      { action: 'grenade', label: 'Grenade' },
      { action: 'interact', label: 'Interact' },
      // Melee (user 2026-12-03: "make sure a mele key is bound") — key bound
      // now; the action itself lands with the weapons module (task 15).
      { action: 'melee', label: 'Melee' },
      { action: 'map', label: 'Map' },
      { action: 'inventory', label: 'Inventory' },
      { action: 'weapon1', label: 'Weapon 1 · Primary' },
      { action: 'weapon2', label: 'Weapon 2 · Special' },
      { action: 'weapon3', label: 'Weapon 3 · Heavy' }
    ];

    // 15 rows (Melee added 2026-12-03): 33px pitch from y 114 keeps the last
    // row (y 576..608) clear of the reset button at 618 (panel 700 tall,
    // status line at 626). Each row: label + KEY cell + ALT cell + MODE.
    ROWS.forEach((row, i) => {
      const y = 114 + i * 33;

      const label = new TextBlock(`bindLbl_${row.action}`, row.label);
      label.fontSize = 15;
      label.color = '#e2e8f0';
      label.isPointerBlocker = false;
      place(label, 24, y, 200, 32);
      this.panel.addControl(label);

      const cell = new Container(`bindKey_${row.action}`);
      cell.background = '#111827';
      cell.isPointerBlocker = true;
      cell.onPointerClickObservable.add(() => this.startCapture(row.action, 0));
      place(cell, 236, y, 190, 32);
      this.panel.addControl(cell);
      this.keyCells.set(row.action, cell);

      const keyLbl = new TextBlock(`bindKeyLbl_${row.action}`, '');
      keyLbl.fontSize = 14;
      keyLbl.color = '#e2e8f0';
      keyLbl.isPointerBlocker = false;
      place(keyLbl, 0, 0, 190, 32);
      hcenter(keyLbl);
      cell.addControl(keyLbl);
      this.keyLabels.set(row.action, keyLbl);

      // ALT (2nd row) cell — optional; either key triggers the action
      const altCell = new Container(`bindAlt_${row.action}`);
      altCell.background = '#111827';
      altCell.isPointerBlocker = true;
      altCell.onPointerClickObservable.add(() => this.startCapture(row.action, 1));
      place(altCell, 438, y, 190, 32);
      this.panel.addControl(altCell);
      this.altCells.set(row.action, altCell);

      const altLbl = new TextBlock(`bindAltLbl_${row.action}`, '');
      altLbl.fontSize = 14;
      altLbl.color = '#e2e8f0';
      altLbl.isPointerBlocker = false;
      place(altLbl, 0, 0, 190, 32);
      hcenter(altLbl);
      altCell.addControl(altLbl);
      this.altLabels.set(row.action, altLbl);

      const modeBtn = new Container(`bindMode_${row.action}`);
      modeBtn.background = '#111827';
      modeBtn.isPointerBlocker = true;
      modeBtn.onPointerClickObservable.add(() => {
        const b = this.keybinds.getBinding(row.action);
        if (!b) return;
        this.keybinds.setMode(row.action, b.mode === 'hold' ? 'toggle' : 'hold');
        this.refreshRow(row.action);
        this.setStatus(`${row.label}: mode ${this.keybinds.getBinding(row.action)?.mode}`);
      });
      place(modeBtn, 640, y, 150, 32);
      this.panel.addControl(modeBtn);

      const modeLbl = new TextBlock(`bindModeLbl_${row.action}`, '');
      modeLbl.fontSize = 13;
      modeLbl.color = '#94a3b8';
      modeLbl.isPointerBlocker = false;
      place(modeLbl, 0, 0, 150, 32);
      hcenter(modeLbl);
      modeBtn.addControl(modeLbl);
      this.modeLabels.set(row.action, modeLbl);

      this.actionNames.set(row.action, row.label);
      this.refreshRow(row.action);
    });

    const resetBtn = new Container('settingsReset');
    resetBtn.background = '#1f2937';
    resetBtn.isPointerBlocker = true;
    resetBtn.onPointerClickObservable.add(() => {
      this.keybinds.reset();
      for (const a of this.keyLabels.keys()) this.refreshRow(a);
      this.setStatus('keybinds reset to defaults');
    });
    place(resetBtn, 24, 618, 220, 40);
    this.panel.addControl(resetBtn);

    const resetLbl = new TextBlock('settingsResetLbl', 'RESET TO DEFAULTS');
    resetLbl.fontSize = 14;
    resetLbl.color = '#e2e8f0';
    resetLbl.isPointerBlocker = false;
    place(resetLbl, 0, 0, 220, 40);
    hcenter(resetLbl);
    resetBtn.addControl(resetLbl);

    this.status = new TextBlock('settingsStatus', 'bindings save automatically');
    this.status.fontSize = 13;
    this.status.color = '#64748b';
    this.status.isPointerBlocker = false;
    place(this.status, 236, 626, 554, 24);
    this.panel.addControl(this.status);
  }

  /** Show/hide the panel without touching the keyboard interceptor. */
  show(visible: boolean): void {
    this.root.isVisible = visible;
  }

  /** Show the page and install the capture-phase keyboard interceptor. */
  open(): void {
    this.active = true;
    this.captureAction = null;
    this.captureSlot = 0;
    this.show(true);
    this.setStatus('bindings save automatically');
    window.addEventListener('keydown', this.onKeyDownCapture, true);
    window.addEventListener('pointerdown', this.onPointerDownCapture, true);
  }

  get isOpen(): boolean {
    return this.active;
  }

  dispose(): void {
    this.active = false;
    this.captureAction = null;
    this.captureSlot = 0;
    window.removeEventListener('keydown', this.onKeyDownCapture, true);
    window.removeEventListener('pointerdown', this.onPointerDownCapture, true);
    // remove the container tree from the host ADT; never dispose the ADT
    // itself — it belongs to the dev console (and the console input rides
    // on the same one, so disposing it would kill the console too).
    this.root.dispose();
  }

  /** Begin capturing a key for the action's slot (0 = primary, 1 = alt). */
  private startCapture(action: string, slot: 0 | 1): void {
    this.captureAction = action;
    this.captureSlot = slot;
    this.setCaptureText(action, slot, 'PRESS A KEY / CLICK A MOUSE BUTTON…  (Esc cancels)');
    this.setStatus(`waiting for a new ${slot === 0 ? 'key' : 'alt key'} or mouse button for ${action}`);
  }

  private cancelCapture(): void {
    if (!this.captureAction) return;
    const a = this.captureAction;
    this.captureAction = null;
    this.captureSlot = 0;
    this.refreshRow(a);
    this.setStatus('capture cancelled');
  }

  /**
   * CAPTURE-phase window listener: fires before the Keybinds input system
   * (window, bubble phase) and before the ADT's focused-control routing —
   * stopPropagation keeps rebind/close presses from reaching either.
   */
  private onKeyDownCapture = (e: KeyboardEvent): void => {
    if (!this.active) return;
    if (this.captureAction) {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape') {
        this.cancelCapture();
        return;
      }
      if (e.repeat) return;
      const a = this.captureAction;
      const slot = this.captureSlot;
      // pressing the key ALREADY in that slot clears the slot
      const cur = this.keybinds.getBinding(a)?.keys[slot];
      if (cur === e.code) {
        this.keybinds.setKeySlot(a, slot, null);
        this.captureAction = null;
        this.captureSlot = 0;
        this.refreshRow(a);
        this.setStatus(`${a} ${slot === 0 ? 'key' : 'alt'} cleared`);
        return;
      }
      const owner = this.keybinds.findOwner(e.code, this.captureAction);
      if (owner) {
        const ownerName = this.actionNames.get(owner) ?? owner;
        this.setCaptureText(this.captureAction, slot, `${ownerName.toUpperCase()} USES ${keyLabel(e.code)} — ESC TO CANCEL`, '#f87171');
        this.setStatus(`key is in use by ${ownerName}`);
        return;
      }
      this.keybinds.setKeySlot(a, slot, e.code);
      this.captureAction = null;
      this.captureSlot = 0;
      this.refreshRow(a);
      this.setStatus(`${a} ${slot === 0 ? 'key' : 'alt'} → ${keyLabel(e.code)}`);
      return;
    }
    // not capturing: the settings menu key (currently bound) closes the page
    const sb = this.keybinds.getBinding('settings');
    if (sb && sb.keys.includes(e.code) && !e.repeat) {
      e.preventDefault();
      e.stopPropagation();
      this.callbacks.onClose();
    }
  };

  /**
   * CAPTURE-phase window listener for MOUSE-BUTTON binds (2026-12-03:
   * "left shoots, right is ADS, mouse 4 sprints"). Runs before the GUI's
   * own click routing, so the click that sets a bind never also toggles
   * whatever control sits under it. The click that STARTS a capture is
   * safe: at that pointerdown, captureAction is still null (the GUI sets it
   * on pointerup), so only follow-up clicks are consumed.
   */
  private onPointerDownCapture = (e: PointerEvent): void => {
    if (!this.active || !this.captureAction) return;
    const code = mouseCodeForButton(e.button);
    if (!code) return; // unmappable button — keep waiting
    e.preventDefault();
    e.stopPropagation();
    const a = this.captureAction;
    const slot = this.captureSlot;
    // clicking the button ALREADY in that slot clears the slot
    const cur = this.keybinds.getBinding(a)?.keys[slot];
    if (cur === code) {
      this.keybinds.setKeySlot(a, slot, null);
      this.captureAction = null;
      this.captureSlot = 0;
      this.refreshRow(a);
      this.setStatus(`${a} ${slot === 0 ? 'key' : 'alt'} cleared`);
      return;
    }
    const owner = this.keybinds.findOwner(code, this.captureAction);
    if (owner) {
      const ownerName = this.actionNames.get(owner) ?? owner;
      this.setCaptureText(this.captureAction, slot, `${ownerName.toUpperCase()} USES ${keyLabel(code)} — ESC TO CANCEL`, '#f87171');
      this.setStatus(`mouse button is in use by ${ownerName}`);
      return;
    }
    this.keybinds.setKeySlot(a, slot, code);
    this.captureAction = null;
    this.captureSlot = 0;
    this.refreshRow(a);
    this.setStatus(`${a} ${slot === 0 ? 'key' : 'alt'} → ${keyLabel(code)}`);
  };

  /** Refresh one row's key + alt + mode labels from the shared config. */
  refreshRow(action: string): void {
    const b = this.keybinds.getBinding(action);
    const keyLbl = this.keyLabels.get(action);
    const altLbl = this.altLabels.get(action);
    const modeLbl = this.modeLabels.get(action);
    const cell = this.keyCells.get(action);
    const altCell = this.altCells.get(action);
    if (!b || !keyLbl || !modeLbl) return;
    // the row shows KEY + ALT; a 3+-key legacy binding shows the first two
    // plus an ellipsis so the user knows the extra lives outside the row
    keyLbl.text = b.keys[0] ? keyLabel(b.keys[0]) : '—';
    keyLbl.color = b.keys[0] ? '#e2e8f0' : '#64748b';
    if (altLbl) {
      const alt = b.keys[1] ? keyLabel(b.keys[1]) : '—';
      altLbl.text = b.keys.length > 2 ? alt + ' …' : alt;
      altLbl.color = b.keys[1] ? '#e2e8f0' : '#64748b';
    }
    modeLbl.text = b.mode.toUpperCase();
    if (cell && this.captureAction !== action) cell.background = '#111827';
    if (altCell && this.captureAction !== action) altCell.background = '#111827';
  }

  private setCaptureText(action: string, slot: 0 | 1, text: string, color?: string): void {
    const lbl = slot === 0 ? this.keyLabels.get(action) : this.altLabels.get(action);
    const cell = slot === 0 ? this.keyCells.get(action) : this.altCells.get(action);
    if (lbl) {
      lbl.text = text;
      lbl.color = color ?? '#fbbf24';
    }
    if (cell) cell.background = '#1d4ed8';
  }

  private setStatus(text: string): void {
    this.status.text = text;
  }
}
