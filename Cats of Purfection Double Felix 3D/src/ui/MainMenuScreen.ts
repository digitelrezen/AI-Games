import {
  AdvancedDynamicTexture,
  Control,
  Container,
  TextBlock
} from '@babylonjs/gui';

/**
 * Main menu (2026-12-03, user: "Esc should take you to a menu screen with
 * links/buttons to Settings, Keybinds, Admin Panel, Exit and restart — you
 * can arrange it correctly, those are more of ideas of what should be in
 * there" + "there should be a return to start screen / selection menu to
 * pick another class").
 *
 * Arrangement (top → bottom, most-used first):
 *   RESUME        — back to the action
 *   MAP           — hot-swap map: cycles arena → range → training → staircase → ctf
 *   CLASS SELECT  — return to character creation (pick another class)
 *   KEYBINDS      — the keybind editor (the settings screen)
 *   ADMIN PANEL   — the dev console
 *   RESTART       — restart the run with the same character
 *   EXIT          — close the tab
 *
 * One-ADT rule (§14.19): this is a plain Container on the EXISTING
 * dev-console ADT (the same hosting as the settings/inventory screens) —
 * a second fullscreen ADT would swallow all canvas pointer events.
 * While it is up it owns the keyboard (capture-phase Esc) and the player
 * controller is gated; the world keeps running behind the veil.
 */
export interface MainMenuCallbacks {
  onResume(): void;
  onMapSwitch(): string;
  onClassSelect(): void;
  onKeybinds(): void;
  onAdmin(): void;
  onRestart(): void;
  onExit(): void;
  /** Optional UI feedback (task 16): hover/click sounds for the buttons. */
  sfx?: { hover(): void; click(): void };
}

export class MainMenuScreen {
  private root: Container;
  private panel: Container;
  private statusLine: TextBlock;
  private keyHandler: (e: KeyboardEvent) => void;

  constructor(
    private host: AdvancedDynamicTexture,
    private callbacks: MainMenuCallbacks
  ) {
    this.root = new Container('mainMenuRoot');

    // dim the world behind the panel; swallows pointer input (one node
    // to toggle, like the settings screen)
    const veil = new Container('mainMenuVeil');
    veil.width = '100%';
    veil.height = '100%';
    veil.background = '#010204cc';
    veil.isPointerBlocker = true;
    this.root.addControl(veil);
    this.host.addControl(this.root);

    // centred px panel — deterministic placement inside (LEFT/TOP +
    // *InPixels; the panel itself is the one centred element)
    this.panel = new Container('mainMenuPanel');
    this.panel.widthInPixels = 680;
    this.panel.heightInPixels = 620;
    this.panel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    this.panel.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
    this.panel.background = '#0a0d15f5';
    this.root.addControl(this.panel);

    const place = (c: Control, x: number, y: number, w: number, h: number) => {
      c.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
      c.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
      c.leftInPixels = x;
      c.topInPixels = y;
      c.widthInPixels = w;
      c.heightInPixels = h;
    };

    const title = new TextBlock('mmTitle', 'PAUSED');
    title.fontSize = 40;
    title.color = '#d7f7c2';
    title.isPointerBlocker = false;
    place(title, 0, 18, 680, 54);
    title.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    this.panel.addControl(title);

    const subtitle = new TextBlock('mmSubtitle', 'CATS OF PURFECTION — what do you want to do?');
    subtitle.fontSize = 13;
    subtitle.color = '#64748b';
    subtitle.isPointerBlocker = false;
    place(subtitle, 0, 76, 680, 18);
    subtitle.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    this.panel.addControl(subtitle);

    const BTN_X = 60;
    const BTN_W = 560;
    const BTN_H = 58;
    const y0 = 118;
    const pitch = 64;

    this.button(y0, 'RESUME', 'Return to the action (Esc)', () => this.callbacks.onResume());
    this.button(y0 + pitch, 'MAP', 'Switch map — click to cycle arena → range → training (tower) → staircase → ctf', () => this.callbacks.onMapSwitch());
    this.button(y0 + pitch * 2, 'CLASS SELECT', 'Back to character creation — pick another class', () => this.callbacks.onClassSelect());
    this.button(y0 + pitch * 3, 'KEYBINDS', 'Open the keybind editor', () => this.callbacks.onKeybinds());
    this.button(y0 + pitch * 4, 'ADMIN PANEL', 'Dev console — commands and readouts', () => this.callbacks.onAdmin());
    this.button(y0 + pitch * 5, 'RESTART', 'Restart this run with the same character', () => this.callbacks.onRestart());
    this.button(y0 + pitch * 6, 'EXIT', 'Close the game', () => this.callbacks.onExit());

    this.statusLine = new TextBlock('mmStatus', '');
    this.statusLine.fontSize = 13;
    this.statusLine.color = '#94a3b8';
    this.statusLine.isPointerBlocker = false;
    place(this.statusLine, 0, 620 - 40, 680, 20);
    this.statusLine.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    this.panel.addControl(this.statusLine);

    // Esc closes the menu (capture phase — beats every other handler)
    this.keyHandler = (e: KeyboardEvent) => {
      if (e.code !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      this.callbacks.onResume();
    };

    this.root.isVisible = false;
  }

  private button(y: number, label: string, sub: string, cb: () => void | string): void {
    const id = label.toLowerCase().replace(/\s/g, '');
    const frame = new Container(`mmBtn_${id}`);
    frame.background = '#131a26';
    frame.isPointerBlocker = true;
    const place = (c: Control, x: number, yy: number, w: number, h: number) => {
      c.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
      c.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
      c.leftInPixels = x;
      c.topInPixels = yy;
      c.widthInPixels = w;
      c.heightInPixels = h;
    };
    place(frame, 60, y, 560, 58);
    this.panel.addControl(frame);
    frame.onPointerEnterObservable.add(() => this.callbacks.sfx?.hover());
    frame.onPointerClickObservable.add(() => {
      this.callbacks.sfx?.click();
      const out = cb();
      // a callback returning a message (e.g. the MAP cycle result) shows
      // verbatim; anything else falls back to the plain "<LABEL> —" blurb
      this.statusLine.text = typeof out === 'string' && out ? out : `${label} —`;
    });

    const lbl = new TextBlock(`mmBtnLbl_${id}`, label);
    lbl.fontSize = 19;
    lbl.color = '#e2e8f0';
    lbl.isPointerBlocker = false;
    place(lbl, 28, 8, 504, 24);
    frame.addControl(lbl);

    const subLbl = new TextBlock(`mmBtnSub_${id}`, sub);
    subLbl.fontSize = 11;
    subLbl.color = '#7c8aa0';
    subLbl.isPointerBlocker = false;
    place(subLbl, 28, 33, 504, 16);
    frame.addControl(subLbl);
  }

  /** Open the menu (owns the keyboard while up). */
  open(): void {
    this.root.isVisible = true;
    window.addEventListener('keydown', this.keyHandler, true);
  }

  /** Park / restore the menu (a child screen — keybinds/admin — owns the
   *  screen while it is hidden; the menu's Esc listener is removed so it
   *  cannot fire behind that screen). */
  setRootVisible(visible: boolean): void {
    this.root.isVisible = visible;
    if (visible) {
      window.addEventListener('keydown', this.keyHandler, true);
    } else {
      window.removeEventListener('keydown', this.keyHandler, true);
    }
  }

  get isVisible(): boolean {
    return this.root.isVisible;
  }

  /** Remove everything (leaves the host ADT for the console). */
  dispose(): void {
    window.removeEventListener('keydown', this.keyHandler, true);
    this.root.dispose();
  }
}
