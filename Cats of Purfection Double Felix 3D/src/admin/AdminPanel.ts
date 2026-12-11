import { Scene } from '@babylonjs/core';
import { AdvancedDynamicTexture, Container, Control, InputText, TextBlock, Rectangle, Button } from '@babylonjs/gui';
import { ActionRegistry, SectionCommand } from './ActionRegistry';

/**
 * AdminPanel (task 9) — the dev/admin console, now a proper GUI:
 *   - top: a row of SECTION TABS (Player, Movement, Weapons, Enemies,
 *     World, Audio, Network, System); clicking one shows that section's
 *     commands;
 *   - left: the active section's commands as clickable BUTTONS. No-arg
 *     commands fire on click; commands with a `usage` hint get a small
 *     input field next to the button to fill in the args;
 *   - right: LIVE READOUTS for the active section, refreshed at ~5 Hz;
 *   - bottom: the command line (same Enter-submit + focus-restore as
 *     before) kept for CLI / automation use.
 *
 * All execution goes through the shared ActionRegistry, so the GUI, the
 * typed line, and the headless `window.__cop` bridge behave identically.
 * It stays on the SAME fullscreen ADT the old console used (SettingsScreen,
 * InventoryScreen, etc. host on this one), and the public surface mirrors
 * the old DevConsole (hostTexture, toggle, setRootVisible, isVisible,
 * onToggle, print, clear) so call sites are unchanged.
 *
 * Layout is a fixed pixel box (832 x 520) centered on the 1920x1080
 * canvas; every child is placed with LEFT+TOP alignment +
 * leftInPixels/topInPixels (the v9 ground-truth idiom).
 */

// ── Design tokens: dark theme matching the game ──────────────────────────
const C = {
  panel: '#222832',       // panel background
  panelDark: '#1c2129',   // readouts panel background
  listBg: '#1e232b',      // command list / output background
  button: '#2d3540',      // button background
  buttonHover: '#3d4a5c', // button hover background
  accent: '#3b82f6',      // active tab + highlights
  text: '#e2e8f0',        // primary text
  muted: '#8892a4',       // muted text
  inputBg: '#111827',     // input background
  border: '#3d4a5c',      // subtle borders
  output: '#c3cdd8',      // command output text
};

// ── Fixed pixel layout (canvas is 1920x1080) ─────────────────────────────
const PANEL_W = 832;
const PANEL_H = 520;
const PAD = 16;
const HEADER_Y = 14;
const HEADER_H = 30;
const TAB_Y = 54;
const TAB_H = 32;
const TAB_W = 100;
const LIST_X = 16;
const LIST_W = 552;
const LIST_Y = 96;
const LIST_H = 260; // 5 rows
const OUTPUT_X = 16;
const OUTPUT_W = 552;
const OUTPUT_Y = 364;
const OUTPUT_H = 92;
const READOUT_X = 584;
const READOUT_W = 232;
const READOUT_Y = 96;
const READOUT_H = 360;
const CLI_X = 16;
const CLI_W = 800;
const CLI_Y = 464;
const CLI_H = 40;

const ROW_PITCH = 52;
const BUTTON_W = 200;
const BUTTON_H = 36;
const INPUT_X = 216;
const INPUT_W = 320;
const DESC_W = 536;
const VISIBLE_ROWS = 5;
const SCROLL_X = 540;
const SCROLL_W = 10;
const SCROLL_H = 14;

// deterministic px placement (v9 idiom, same as SettingsScreen)
const place = (c: Control, x: number, y: number, w: number, h: number) => {
  c.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  c.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  c.leftInPixels = x;
  c.topInPixels = y;
  c.widthInPixels = w;
  c.heightInPixels = h;
};

export class AdminPanel {
  private texture: AdvancedDynamicTexture;
  private root: Rectangle;
  private list: Rectangle;
  private scrollContent: Container;
  private output: TextBlock;
  private input: InputText;
  private readoutsText: TextBlock;
  private readoutSection: TextBlock;
  private registry: ActionRegistry;
  private visible = false;
  private built = false;
  private activeSection = '';
  private scrollRow = 0;
  private frame = 0;
  private tabs: { btn: Button; label: TextBlock; section: string }[] = [];
  private rows: Container[] = [];

  /** Fired with (isOpen) so the game can gate player input. */
  onToggle?: (isOpen: boolean) => void;

  constructor(scene: Scene, canvas: HTMLCanvasElement, registry: ActionRegistry) {
    this.registry = registry;
    this.texture = AdvancedDynamicTexture.CreateFullscreenUI('adminPanel', undefined, scene);

    // Root panel — centered, rounded, subtle border.
    this.root = new Rectangle('adminRoot');
    this.root.background = C.panel;
    this.root.cornerRadius = 12;
    this.root.thickness = 1;
    this.root.color = C.border;
    this.root.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    this.root.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
    this.root.widthInPixels = PANEL_W;
    this.root.heightInPixels = PANEL_H;
    this.root.isVisible = false;
    this.texture.addControl(this.root);

    // ── Header ─────────────────────────────────────────────────────────
    const title = new TextBlock('adminTitle', 'ADMIN PANEL');
    title.fontSize = 15;
    title.color = C.text;
    title.isPointerBlocker = false;
    place(title, PAD, HEADER_Y, 400, HEADER_H);
    this.root.addControl(title);

    const hint = new TextBlock('adminHint', 'dev console  ·  ` to close');
    hint.fontSize = 11;
    hint.color = C.muted;
    hint.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
    hint.isPointerBlocker = false;
    place(hint, PAD, HEADER_Y, PANEL_W - PAD * 2, HEADER_H);
    this.root.addControl(hint);

    // ── Command list (scrollable, clipped) ─────────────────────────────
    this.list = new Rectangle('adminList');
    this.list.background = C.listBg;
    this.list.cornerRadius = 8;
    this.list.thickness = 1;
    this.list.color = C.border;
    // Render children to an off-screen texture sized to the container so
    // off-screen rows are clipped instead of bleeding over other UI.
    this.list.renderToIntermediateTexture = true;
    place(this.list, LIST_X, LIST_Y, LIST_W, LIST_H);
    this.root.addControl(this.list);

    this.scrollContent = new Container('adminListContent');
    this.scrollContent.leftInPixels = 0;
    this.scrollContent.topInPixels = 0;
    this.scrollContent.widthInPixels = LIST_W;
    this.scrollContent.heightInPixels = 0;
    this.list.addControl(this.scrollContent);

    const scrollUp = new Button('adminScrollUp');
    const upLbl = new TextBlock('adminScrollUpLbl', '↑');
    this.styleScrollButton(scrollUp, upLbl);
    this.placeScrollButton(scrollUp, SCROLL_X, (LIST_H - 2 * SCROLL_H - 4) / 2, SCROLL_W, SCROLL_H);
    this.list.addControl(scrollUp);
    scrollUp.onPointerUpObservable.add(() => this.scrollBy(-1));

    const scrollDown = new Button('adminScrollDown');
    const downLbl = new TextBlock('adminScrollDownLbl', '↓');
    this.styleScrollButton(scrollDown, downLbl);
    this.placeScrollButton(scrollDown, SCROLL_X, (LIST_H - 2 * SCROLL_H - 4) / 2 + SCROLL_H + 4, SCROLL_W, SCROLL_H);
    this.list.addControl(scrollDown);
    scrollDown.onPointerUpObservable.add(() => this.scrollBy(1));

    // Mouse wheel over the list scrolls it one row at a time.
    this.list.onWheelObservable.add((v) => {
      if (v.y > 0) this.scrollBy(1);
      else if (v.y < 0) this.scrollBy(-1);
    });

    // ── Output (command results) ───────────────────────────────────────
    const outputBox = new Rectangle('adminOutputBox');
    outputBox.background = C.listBg;
    outputBox.cornerRadius = 8;
    outputBox.thickness = 1;
    outputBox.color = C.border;
    place(outputBox, OUTPUT_X, OUTPUT_Y, OUTPUT_W, OUTPUT_H);
    this.root.addControl(outputBox);

    this.output = new TextBlock('adminOutput', '');
    this.output.fontSize = 12;
    this.output.color = C.output;
    this.output.isPointerBlocker = false;
    place(this.output, 12, 8, OUTPUT_W - 24, OUTPUT_H - 16);
    outputBox.addControl(this.output);

    // ── Readouts (right column) ────────────────────────────────────────
    const readouts = new Rectangle('adminReadouts');
    readouts.background = C.panelDark;
    readouts.cornerRadius = 8;
    readouts.thickness = 1;
    readouts.color = C.border;
    place(readouts, READOUT_X, READOUT_Y, READOUT_W, READOUT_H);
    this.root.addControl(readouts);

    const readoutHeader = new TextBlock('adminReadoutHeader', 'READOUTS');
    readoutHeader.fontSize = 11;
    readoutHeader.color = C.muted;
    readoutHeader.isPointerBlocker = false;
    place(readoutHeader, 12, 12, READOUT_W - 24, 16);
    readouts.addControl(readoutHeader);

    this.readoutSection = new TextBlock('adminReadoutSection', '');
    this.readoutSection.fontSize = 13;
    this.readoutSection.color = C.accent;
    this.readoutSection.isPointerBlocker = false;
    place(this.readoutSection, 12, 32, READOUT_W - 24, 18);
    readouts.addControl(this.readoutSection);

    this.readoutsText = new TextBlock('adminReadoutText', '');
    this.readoutsText.fontSize = 12;
    this.readoutsText.color = C.text;
    this.readoutsText.textWrapping = true;
    this.readoutsText.isPointerBlocker = false;
    place(this.readoutsText, 12, 54, READOUT_W - 24, READOUT_H - 54 - 12);
    readouts.addControl(this.readoutsText);

    // ── Command line (bottom) ──────────────────────────────────────────
    this.input = new InputText('adminInput', '');
    this.input.fontSize = 14;
    this.input.color = C.text;
    this.input.background = C.inputBg;
    this.input.placeholderText = 'type a command…  (Enter to run)';
    this.input.placeholderColor = C.muted;
    place(this.input, CLI_X, CLI_Y, CLI_W, CLI_H);
    this.root.addControl(this.input);
    // ENTER submits the line. (The old onTextChangedObservable used to
    // execute on EVERY keystroke — "bind left Q" fired five partial
    // commands; fixed 2026-12-03.)
    this.input.onKeyboardEventProcessedObservable.add((evt) => {
      if (evt.type !== 'keydown' || evt.key !== 'Enter') return;
      const text = this.input.text;
      this.input.text = '';
      this.run(text);
      // v8/v9 quirk: the RETURN path clears the ADT's focusedControl BEFORE
      // this observable fires — left alone, the input loses focus after
      // every command and users re-click it each time (found 2026-12-03).
      this.texture.focusedControl = this.input;
    });

    // live readouts ~5 Hz while open; skipped entirely when the panel is
    // hidden (a hidden panel must cost nothing per frame)
    scene.onBeforeRenderObservable.add(this.refreshReadouts);

    window.addEventListener('keydown', this.onKeyDown);
    this.print('Admin panel ready. Click a command or type below.');
  }

  get isVisible(): boolean {
    return this.visible;
  }

  /** The fullscreen ADT — settings/inventory panels host on this one. */
  get hostTexture(): AdvancedDynamicTexture {
    return this.texture;
  }

  toggle(): void {
    this.visible = !this.visible;
    if (this.visible) {
      this.ensureBuilt();
      this.refreshReadoutsNow();
      // grab keyboard focus on open so typing works immediately (the old
      // console left it to a manual click)
      this.texture.focusedControl = this.input;
    }
    this.root.isVisible = this.visible;
    if (this.visible && document.pointerLockElement) {
      document.exitPointerLock();
    }
    this.onToggle?.(this.visible);
  }

  /**
   * Set the panel visibility directly (no flip). The settings page parks
   * the root while it owns the screen (same ADT) and restores this state
   * on close.
   */
  setRootVisible(visible: boolean): void {
    this.visible = visible;
    if (visible) this.ensureBuilt();
    this.root.isVisible = visible;
    this.onToggle?.(visible);
  }

  clear(): void {
    this.output.text = '';
  }

  print(line: string): void {
    const current = this.output.text;
    const next = current ? `${current}\n${line}` : line;
    // the output box is short — keep only the newest few exchanges
    const lines = next.split('\n');
    this.output.text = lines.slice(-5).join('\n');
  }

  /**
   * Execute one raw command line. 'help' and 'clear' are panel builtins;
   * everything else goes to the shared registry. Returns the result so the
   * headless bridge can relay it.
   */
  run(line: string): string {
    const trimmed = line.trim();
    if (!trimmed) return '';
    this.print(`> ${trimmed}`);
    const [head] = trimmed.split(/\s+/);
    if (head.toLowerCase() === 'clear') {
      this.clear();
      return '';
    }
    const result = this.registry.run(trimmed);
    if (result) this.print(result);
    return result;
  }

  /** Tabs + the active section's commands are built lazily on first open —
   *  Game registers its commands between panel construction and the first
   *  toggle, so the registry may be empty here. */
  private ensureBuilt(): void {
    if (this.built) return;
    this.built = true;
    const sections = this.registry.sectionOrder;
    if (!sections.length) return;
    this.buildTabs(sections);
    this.selectTab(sections[0]);
  }

  private buildTabs(sections: string[]): void {
    let x = PAD;
    for (const section of sections) {
      const { btn, label } = this.makeButton(`tab_${section}`, section, TAB_W, TAB_H, {
        align: Control.HORIZONTAL_ALIGNMENT_CENTER,
      });
      place(btn, x, TAB_Y, TAB_W, TAB_H);
      this.root.addControl(btn);
      this.tabs.push({ btn, label, section });
      btn.onPointerUpObservable.add(() => this.selectTab(section));
      x += TAB_W;
    }
  }

  /** Switch to a section: highlight the tab, rebuild that section's rows,
   *  reset the scroll and refresh the readouts. */
  private selectTab(section: string): void {
    if (section === this.activeSection) return;
    this.activeSection = section;
    for (const t of this.tabs) {
      const active = t.section === section;
      t.btn.background = active ? C.accent : C.button;
      t.btn.color = active ? C.accent : C.border;
      t.label.color = active ? '#ffffff' : C.muted;
    }
    this.readoutSection.text = section;
    this.scrollRow = 0;
    this.buildSectionCommands(section);
    this.refreshReadoutsNow();
  }

  private buildSectionCommands(section: string): void {
    // Remove old rows.
    for (const row of this.rows) {
      this.scrollContent.removeControl(row);
    }
    this.rows = [];

    const cmds = this.registry.commands().filter((c) => c.section === section);
    cmds.forEach((cmd, i) => {
      const row = new Container(`adminRow_${section}_${cmd.name}`);
      place(row, 0, i * ROW_PITCH, LIST_W, ROW_PITCH);
      this.scrollContent.addControl(row);
      this.rows.push(row);

      // Command button (always present).
      const { btn } = this.makeButton(`btn_${cmd.name}`, cmd.name, BUTTON_W, BUTTON_H);
      place(btn, 0, 0, BUTTON_W, BUTTON_H);
      row.addControl(btn);

      const hasUsage = !!cmd.usage;
      if (hasUsage) {
        const placeholder = (cmd.usage!.trim().split(/\s+/).slice(1) || []).join(' ');
        const input = new InputText(`${cmd.name}_input`, '');
        input.fontSize = 13;
        input.color = C.text;
        input.background = C.inputBg;
        input.placeholderText = placeholder;
        input.placeholderColor = C.muted;
        place(input, INPUT_X, 0, INPUT_W, BUTTON_H);
        row.addControl(input);

        // Enter in the arg input runs the command.
        input.onKeyboardEventProcessedObservable.add((evt) => {
          if (evt.type !== 'keydown' || evt.key !== 'Enter') return;
          const text = input.text;
          input.text = '';
          this.run(`${cmd.name} ${text}`.trim());
          this.texture.focusedControl = input;
        });

        // Click: run if args are typed, otherwise focus the input.
        btn.onPointerUpObservable.add(() => {
          const text = input.text.trim();
          if (text) {
            this.run(`${cmd.name} ${text}`);
          } else {
            this.texture.focusedControl = input;
            this.print(`fill in args for '${cmd.name}' — usage: ${cmd.usage}`);
          }
        });
      } else {
        // No-arg command: fire on click.
        btn.onPointerUpObservable.add(() => this.run(cmd.name));
      }

      // Description line under the button/input.
      const desc = new TextBlock(`${cmd.name}_desc`, cmd.desc);
      desc.fontSize = 11;
      desc.color = C.muted;
      desc.isPointerBlocker = false;
      place(desc, 0, BUTTON_H + 4, DESC_W, ROW_PITCH - BUTTON_H - 4);
      row.addControl(desc);
    });

    this.scrollContent.heightInPixels = cmds.length * ROW_PITCH;
    this.applyScroll();
  }

  /** Move the scroll offset by one row and reposition/visibility the rows. */
  private scrollBy(delta: number): void {
    const maxRow = Math.max(0, this.rows.length - VISIBLE_ROWS);
    const next = Math.max(0, Math.min(maxRow, this.scrollRow + delta));
    if (next === this.scrollRow) return;
    this.scrollRow = next;
    this.applyScroll();
  }

  private applyScroll(): void {
    const maxRow = Math.max(0, this.rows.length - VISIBLE_ROWS);
    this.scrollRow = Math.max(0, Math.min(maxRow, this.scrollRow));
    this.scrollContent.topInPixels = -this.scrollRow * ROW_PITCH;
    for (let i = 0; i < this.rows.length; i++) {
      const row = this.rows[i];
      row.topInPixels = i * ROW_PITCH;
      row.isVisible = i >= this.scrollRow && i < this.scrollRow + VISIBLE_ROWS;
    }
  }

  /** Build a styled button with a TextBlock label. Returns the button and
   *  its label (so callers can restyle on state changes). */
  private makeButton(
    name: string,
    label: string,
    w: number,
    h: number,
    opts?: { align?: number; bg?: string },
  ): { btn: Button; label: TextBlock } {
    const btn = new Button(name);
    btn.background = opts?.bg ?? C.button;
    btn.cornerRadius = 6;
    btn.thickness = 1;
    btn.color = C.border;
    const lbl = new TextBlock(`${name}_lbl`, label);
    lbl.fontSize = 13;
    lbl.color = C.text;
    lbl.textHorizontalAlignment = opts?.align ?? Control.HORIZONTAL_ALIGNMENT_LEFT;
    lbl.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
    lbl.isPointerBlocker = false;
    place(lbl, 12, 0, w - 24, h);
    btn.addControl(lbl);
    // hover: lighten the fill (the default alpha animation is not what we
    // want for this dark theme)
    btn.pointerEnterAnimation = () => {
      btn.background = C.buttonHover;
    };
    btn.pointerOutAnimation = () => {
      btn.background = opts?.bg ?? C.button;
    };
    return { btn, label: lbl };
  }

  private styleScrollButton(btn: Button, label: TextBlock): void {
    btn.background = C.button;
    btn.cornerRadius = 4;
    btn.thickness = 1;
    btn.color = C.border;
    label.fontSize = 10;
    label.color = C.muted;
    label.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    label.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
    label.isPointerBlocker = false;
    place(label, 1, 0, SCROLL_W - 2, SCROLL_H);
    btn.addControl(label);
  }

  private placeScrollButton(btn: Button, x: number, y: number, w: number, h: number): void {
    btn.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    btn.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    btn.leftInPixels = x;
    btn.topInPixels = y;
    btn.widthInPixels = w;
    btn.heightInPixels = h;
  }

  private refreshReadoutsNow(): void {
    if (!this.activeSection) return;
    this.readoutsText.text = this.readoutLinesFor(this.activeSection).join('\n');
  }

  /** The readout lines for a single section (parsed from the registry's
   *  grouped output). */
  private readoutLinesFor(section: string): string[] {
    const lines = this.registry.readoutLines();
    const out: string[] = [];
    let inSection = false;
    for (const line of lines) {
      if (line.startsWith('── ') && line.endsWith(' ──')) {
        inSection = line.slice(3, -3) === section.toUpperCase();
        continue;
      }
      if (inSection) out.push(line);
    }
    return out;
  }

  private refreshReadouts = (): void => {
    if (!this.visible) return;
    this.frame++;
    if (this.frame % 12 !== 0) return;
    this.refreshReadoutsNow();
  };

  private onKeyDown = (e: KeyboardEvent) => {
    if (e.code === 'Backquote') {
      e.preventDefault();
      this.toggle();
    }
  };

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    this.texture.dispose();
  }
}
