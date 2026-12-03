import { Scene } from '@babylonjs/core';
import { AdvancedDynamicTexture, Container, Control, InputText, TextBlock } from '@babylonjs/gui';
import { ActionRegistry, SectionCommand } from './ActionRegistry';

/**
 * AdminPanel (task 9) — the robust dev panel that REPLACES the old
 * DevConsole:
 *  - left column: SECTIONED command list (click a row to run it; commands
 *    with args prefill the input line instead of firing);
 *  - right column: LIVE READOUTS (~5 Hz) — telemetry polled from the
 *    ActionRegistry;
 *  - bottom: the command line (same Enter-submit + focus-restore as before).
 * All execution goes through the shared ActionRegistry, and the headless
 * `window.__cop` bridge exposes that same registry — so the GUI, the typed
 * line, and automation all behave identically.
 *
 * It stays on the SAME fullscreen ADT the old console used: SettingsScreen
 * and InventoryScreen host their panels here, and Game parks the root while
 * they own the screen. The public surface mirrors DevConsole (hostTexture,
 * toggle, setRootVisible, isVisible, onToggle, print, clear) so call sites
 * are unchanged.
 *
 * Layout follows the v9 ground truth from SettingsScreen: LEFT+TOP
 * alignment + leftInPixels/topInPixels = deterministic absolute placement.
 * The panel is a fixed pixel box (70% × 66% of the canvas, with sensible
 * minimums) and every child is placed in px inside it; the command list
 * scales its row pitch if it ever outgrows the column.
 */
export class AdminPanel {
  private texture: AdvancedDynamicTexture;
  private root: Container;
  private commandsRoot: Container;
  private output: TextBlock;
  private input: InputText;
  private readouts: TextBlock;
  private registry: ActionRegistry;
  private visible = false;
  private commandsBuilt = false;
  private frame = 0;
  private panelW = 700;
  private panelH = 500;

  /** Fired with (isOpen) so the game can gate player input. */
  onToggle?: (isOpen: boolean) => void;

  constructor(scene: Scene, canvas: HTMLCanvasElement, registry: ActionRegistry) {
    this.registry = registry;
    this.texture = AdvancedDynamicTexture.CreateFullscreenUI('adminPanel', undefined, scene);

    // deterministic px box: 70% x 66% of the canvas, floored for usability
    // but the floor YIELDS to the cap — a tiny window (the relay rig is
    // 780x380) must never get a panel taller/wider than itself.
    const dim = (size: number, frac: number, floor: number) => {
      const target = Math.round(size * frac);
      const cap = size - 16;
      const d = target < floor ? (cap >= floor ? floor : cap) : target;
      return Math.min(d, cap);
    };
    this.panelW = dim(canvas.clientWidth, 0.7, 560);
    this.panelH = dim(canvas.clientHeight, 0.66, 400);

    // v9 placement idiom (same as SettingsScreen/CreationScreen)
    const place = (c: Control, x: number, y: number, w: number, h: number) => {
      c.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
      c.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
      c.leftInPixels = x;
      c.topInPixels = y;
      c.widthInPixels = w;
      c.heightInPixels = h;
    };

    this.root = new Container('adminRoot');
    this.root.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    this.root.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
    this.root.background = '#0a0d15f5';
    this.root.leftInPixels = 0;
    this.root.topInPixels = 0;
    this.root.widthInPixels = this.panelW;
    this.root.heightInPixels = this.panelH;
    this.root.isVisible = false;
    this.texture.addControl(this.root);

    const W = this.panelW;
    const H = this.panelH;
    const leftW = Math.round(W * 0.56);

    const title = new TextBlock('adminTitle', 'ADMIN PANEL   ·   ` closes   ·   click a command, or type below');
    title.fontSize = 15;
    title.color = '#7fd4ff';
    title.isPointerBlocker = false;
    place(title, 16, 10, W - 32, 28);
    this.root.addControl(title);

    // ── left: command list (top) + command output (bottom) ──────────────
    this.commandsRoot = new Container('adminCommands');
    place(this.commandsRoot, 16, 44, leftW, H - 44 - 178);
    this.root.addControl(this.commandsRoot);

    this.output = new TextBlock('adminOutput', '');
    this.output.fontSize = 13;
    this.output.color = '#9fef9f';
    this.output.isPointerBlocker = false;
    place(this.output, 16, H - 178, leftW, 130);
    this.root.addControl(this.output);

    // ── right: live readouts ────────────────────────────────────────────
    this.readouts = new TextBlock('adminReadoutText', '(readouts update while the panel is open)');
    this.readouts.fontSize = 13;
    this.readouts.color = '#ffd27f';
    this.readouts.isPointerBlocker = false;
    place(this.readouts, 16 + leftW, 44, W - 32 - leftW, H - 90);
    this.root.addControl(this.readouts);

    // ── bottom: command line ────────────────────────────────────────────
    this.input = new InputText('adminInput', '');
    this.input.fontSize = 16;
    this.input.color = '#ffffff';
    place(this.input, 16, H - 46, W - 32, 46);
    this.input.background = '#111827';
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
    this.print('Admin panel ready. Type "help" or click a command.');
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
      this.ensureCommandsBuilt();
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
    if (visible) this.ensureCommandsBuilt();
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
    this.output.text = lines.slice(-7).join('\n');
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

  /** Command rows are built lazily on first open — Game registers its
   *  commands between panel construction and the first toggle. */
  private ensureCommandsBuilt(): void {
    if (this.commandsBuilt) return;
    this.commandsBuilt = true;
    const cmds = this.registry.commands();
    if (!cmds.length) return;

    interface Item {
      kind: 'header' | 'row';
      text: string;
      h: number;
      cmd?: SectionCommand;
    }
    const items: Item[] = [];
    let lastSection = '';
    for (const c of cmds) {
      if (c.section !== lastSection) {
        lastSection = c.section;
        items.push({ kind: 'header', text: `── ${c.section.toUpperCase()} ──`, h: 34 });
      }
      items.push({ kind: 'row', text: c.usage ?? c.name, h: 26, cmd: c });
    }
    // scale the pitch if the list outgrows the column (12 px breathing room)
    const natural = items.reduce((s, i) => s + i.h, 0);
    const avail = this.commandsRoot.heightInPixels - 12;
    const scale = Math.min(1, avail / natural);

    const place = (c: Control, x: number, y: number, w: number, h: number) => {
      c.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
      c.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
      c.leftInPixels = x;
      c.topInPixels = y;
      c.widthInPixels = w;
      c.heightInPixels = h;
    };

    let y = 0;
    for (const it of items) {
      const h = Math.max(12, it.h * scale);
      if (it.kind === 'header') {
        const head = new TextBlock(`adminHead_${it.text}`, it.text);
        head.fontSize = 13;
        head.color = '#7fd4ff';
        head.isPointerBlocker = false;
        place(head, 0, y, this.commandsRoot.widthInPixels, h);
        this.commandsRoot.addControl(head);
      } else {
        // click rows are Containers (v9 idiom from SettingsScreen): the
        // container blocks the pointer and gets the click observable; a
        // plain TextBlock has no click surface in v9 types.
        const cell = new Container(`adminRow_${it.cmd!.name}`);
        cell.background = '#11182766';
        cell.isPointerBlocker = true;
        cell.onPointerClickObservable.add(() => this.clickCommand(it.cmd!));
        place(cell, 4, y, this.commandsRoot.widthInPixels - 8, h);
        this.commandsRoot.addControl(cell);

        const lbl = new TextBlock(`adminRowLbl_${it.cmd!.name}`, `   ${it.text}`);
        lbl.fontSize = 13;
        lbl.color = '#c8f7c8';
        lbl.isPointerBlocker = false;
        place(lbl, 0, 0, cell.widthInPixels, cell.heightInPixels);
        cell.addControl(lbl);
      }
      y += h;
    }
  }

  /** Row click: no-arg commands fire immediately; commands with args
   *  prefill the input line and focus it for the user to complete. */
  private clickCommand(cmd: SectionCommand): void {
    const tokens = (cmd.usage ?? cmd.name).trim().split(/\s+/);
    if (tokens.length > 1) {
      this.input.text = cmd.name + ' ';
      this.texture.focusedControl = this.input;
      this.print(`fill in args for '${cmd.name}' — usage: ${cmd.usage}`);
    } else {
      this.run(cmd.name);
    }
  }

  private refreshReadoutsNow(): void {
    this.readouts.text = this.registry.readoutLines().join('\n');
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
