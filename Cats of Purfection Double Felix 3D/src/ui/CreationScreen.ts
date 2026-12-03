import { Scene } from '@babylonjs/core';
import { AdvancedDynamicTexture, Container, Control, InputText, TextBlock } from '@babylonjs/gui';
import { ClassId, GameConfig, WEAPONS, defaultLoadout, weaponsByRole } from '../game/GameConfig';
import { WEAPON_ROLES, type Loadout, type WeaponRole } from '../weapons/WeaponTypes';

export interface CreationCallbacks {
  /** A class card was clicked — the game re-tints the avatar preview. */
  onClassSelected?: (classId: ClassId) => void;
  /** A skin was cycled — the game makes the avatar preview wear it live. */
  onSkinSelected?: (skinId: string | undefined) => void;
  /** The KEYBINDS button was clicked — the game opens the settings page. */
  onKeybinds?: () => void;
  /**
   * Name + class + loadout + skin confirmed — the game creates the profile
   * and starts the run (task 5: loadout; task 6: skin pack id or undefined).
   */
  onLaunch: (name: string, classId: ClassId, loadout: Loadout, skin?: string) => void;
}

/**
 * Player creation screen (task 3).
 *
 * Shown on boot when no profile exists: name entry + class picker
 * (Titan / Warlock / Hunter — the roster is data in GameConfig) over the
 * live arena, with the player's avatar standing as the 3D preview.
 *
 * Babylon GUI v8: keyboard for the focused control routes through
 * `scene.onPreKeyboardObservable` → `adt.focusedControl.processKeyboard()`;
 * we simply call `nameInput.focus()` on open. Player input is gated by the
 * game (controller.inputEnabled = false) while this screen is up.
 */
export class CreationScreen {
  private texture: AdvancedDynamicTexture;
  private panel: Container;
  private nameInput: InputText;
  private desc: TextBlock;
  private descStats: TextBlock;
  private descKit: TextBlock;
  private startBg: Container;
  private startLabel: TextBlock;
  private cards = new Map<ClassId, Container>();
  private selected: ClassId = 'hunter';
  /** The loadout being picked (task 5) — reset to class defaults on class change. */
  private loadout: Loadout;
  /** loadout label per role button */
  private loadoutLabels = new Map<WeaponRole, TextBlock>();
  /** The skin pack being picked (task 6) — cycles the registry's pack list. */
  private skinId = 'none';
  private skinOptions: { id: string; label: string }[];
  private skinBtn: Container;
  private skinLabel: TextBlock;
  private callbacks: CreationCallbacks;
  private canvas: HTMLCanvasElement;

  constructor(
    scene: Scene,
    canvas: HTMLCanvasElement,
    callbacks: CreationCallbacks,
    initialLoadout?: Loadout,
    initialSkin?: string,
    skinOptions?: { id: string; label: string }[]
  ) {
    this.canvas = canvas;
    this.callbacks = callbacks;
    this.loadout = initialLoadout ? { ...initialLoadout } : defaultLoadout(this.selected);
    this.skinId = initialSkin && initialSkin !== 'none' ? initialSkin : 'none';
    this.skinOptions = skinOptions && skinOptions.length > 0 ? skinOptions : [{ id: 'none', label: 'SKIN · None (base cat)' }];
    this.texture = AdvancedDynamicTexture.CreateFullscreenUI('creationScreen', undefined, scene);

    // dim the arena behind the screen; swallows all pointer input
    const veil = new Container('creationVeil');
    veil.width = '100%';
    veil.height = '100%';
    veil.background = '#01020499';
    veil.isPointerBlocker = true;
    this.texture.addControl(veil);

    this.panel = new Container('creationPanel');
    this.panel.widthInPixels = 588;
    this.panel.heightInPixels = 652;
    this.panel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    this.panel.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
    this.panel.background = '#0a0d15f5';
    this.texture.addControl(this.panel);

    // v8 layout ground truth (traced in gui 2D/controls/control.js):
    //  - _preMeasure applies the control's left/top (ValueAndUnit) offset
    //  - THEN _computeAlignment adds the alignment delta
    // So: LEFT+TOP alignment + leftInPixels/topInPixels = deterministic
    // absolute positioning. Default alignment centers. A plain Container
    // does NOT stack its children (Container._postMeasure is empty).
    // (left/top/x/y setters DO exist in v8 — they were hidden by an
    // indentation mistake in an earlier d.ts grep. AND bare numbers are
    // PERCENTAGE ratios in ValueAndUnit — always use the *InPixels
    // setters or 'NNNpx' strings for pixel sizes.)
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

    const title = new TextBlock('creationTitle', 'CATS OF PURFECTION');
    title.fontSize = 40;
    title.color = '#fbbf24';
    title.isPointerBlocker = false;
    place(title, 0, 18, 588, 58);
    title.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    this.panel.addControl(title);

    const subtitle = new TextBlock('creationSubtitle', 'choose your cat');
    subtitle.fontSize = 16;
    subtitle.color = '#94a3b8';
    subtitle.isPointerBlocker = false;
    place(subtitle, 0, 78, 588, 22);
    subtitle.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    this.panel.addControl(subtitle);

    const nameLabel = new TextBlock('creationNameLabel', 'NAME');
    nameLabel.fontSize = 13;
    nameLabel.color = '#64748b';
    nameLabel.isPointerBlocker = false;
    place(nameLabel, 24, 110, 540, 16);
    this.panel.addControl(nameLabel);

    this.nameInput = new InputText('nameInput', '');
    this.nameInput.fontSize = 20;
    this.nameInput.color = '#ffffff';
    this.nameInput.placeholderText = 'Enter a name';
    this.nameInput.placeholderColor = '#4b5563';
    this.nameInput.background = '#111827';
    this.nameInput.onTextChangedObservable.add(() => this.refreshStartState());
    place(this.nameInput, 24, 130, 540, 42);
    this.panel.addControl(this.nameInput);

    // --- class cards (180x130, three across) ---
    let i = 0;
    for (const preset of Object.values(GameConfig.classes)) {
      const card = new Container(`classCard_${preset.id}`);
      card.background = '#151b2b';
      card.isPointerBlocker = true;
      card.onPointerClickObservable.add(() => this.select(preset.id));
      place(card, 24 + i * 186, 190, 180, 130);
      this.panel.addControl(card);
      this.cards.set(preset.id, card);
      if (card.name) this.exemptFocus.add(card.name);

      const label = new TextBlock(`classLabel_${preset.id}`, preset.displayName);
      label.fontSize = 20;
      label.color = preset.color;
      label.isPointerBlocker = false;
      place(label, 0, 12, 180, 28);
      hcenter(label);
      card.addControl(label);

      const tag = new TextBlock(`classTag_${preset.id}`, preset.tagline);
      tag.fontSize = 11;
      tag.color = '#94a3b8';
      tag.textWrapping = true;
      tag.isPointerBlocker = false;
      place(tag, 8, 48, 164, 70);
      hcenter(tag);
      card.addControl(tag);
      i++;
    }

    this.desc = new TextBlock('creationDesc', '');
    this.desc.fontSize = 13;
    this.desc.color = '#cbd5e1';
    this.desc.isPointerBlocker = false;
    place(this.desc, 24, 348, 540, 22);
    this.panel.addControl(this.desc);

    this.descStats = new TextBlock('creationDescStats', '');
    this.descStats.fontSize = 13;
    this.descStats.color = '#cbd5e1';
    this.descStats.isPointerBlocker = false;
    place(this.descStats, 24, 374, 540, 22);
    this.panel.addControl(this.descStats);

    this.descKit = new TextBlock('creationDescKit', '');
    this.descKit.fontSize = 13;
    this.descKit.color = '#cbd5e1';
    this.descKit.isPointerBlocker = false;
    place(this.descKit, 24, 400, 540, 22);
    this.panel.addControl(this.descKit);

    // --- loadout row (task 5): one button per role slot; click cycles the
    //     roster weapons for that role. The profile persists the result. ---
    const loadoutLabel = new TextBlock('creationLoadoutLabel', 'LOADOUT  (click to change)');
    loadoutLabel.fontSize = 13;
    loadoutLabel.color = '#64748b';
    loadoutLabel.isPointerBlocker = false;
    place(loadoutLabel, 24, 428, 540, 16);
    this.panel.addControl(loadoutLabel);

    let ri = 0;
    for (const role of WEAPON_ROLES) {
      const btn = new Container(`loadoutBtn_${role}`);
      btn.background = '#111827';
      btn.isPointerBlocker = true;
      if (btn.name) this.exemptFocus.add(btn.name);
      btn.onPointerClickObservable.add(() => this.cycleLoadout(role));
      place(btn, 24 + ri * 186, 448, 176, 42);
      this.panel.addControl(btn);

      const lbl = new TextBlock(`loadoutLbl_${role}`, '');
      lbl.fontSize = 13;
      lbl.color = '#e2e8f0';
      lbl.isPointerBlocker = false;
      place(lbl, 0, 0, 176, 42);
      hcenter(lbl);
      btn.addControl(lbl);
      this.loadoutLabels.set(role, lbl);
      ri++;
    }
    this.refreshLoadoutLabels();

    // --- skin row (task 6): one button cycling the asset registry's packs
    //     (decision 15 — packs are data; the picker reads the generated
    //     index, so a new pack appears here with zero code). ---
    const skinLabelRow = new TextBlock('creationSkinLabel', 'SKIN  (click to change)');
    skinLabelRow.fontSize = 13;
    skinLabelRow.color = '#64748b';
    skinLabelRow.isPointerBlocker = false;
    place(skinLabelRow, 24, 496, 540, 14);
    this.panel.addControl(skinLabelRow);

    this.skinBtn = new Container('skinBtn');
    this.skinBtn.background = '#111827';
    this.skinBtn.isPointerBlocker = true;
    if (this.skinBtn.name) this.exemptFocus.add(this.skinBtn.name);
    this.skinBtn.onPointerClickObservable.add(() => this.cycleSkin());
    place(this.skinBtn, 24, 512, 540, 30);
    this.panel.addControl(this.skinBtn);

    this.skinLabel = new TextBlock('skinLbl', '');
    this.skinLabel.fontSize = 13;
    this.skinLabel.color = '#e2e8f0';
    this.skinLabel.isPointerBlocker = false;
    place(this.skinLabel, 0, 0, 540, 30);
    hcenter(this.skinLabel);
    this.skinBtn.addControl(this.skinLabel);
    this.refreshSkinLabel();
    // if a remembered skin id is not in the current index, fall back
    if (!this.skinOptions.some((o) => o.id === this.skinId)) this.skinId = 'none';
    this.refreshSkinLabel();

    // --- keybinds button (controls pass): opens the settings page on top of
    //     the creation screen (later-created ADT renders above this one). ---
    const kbBtn = new Container('keybindsBtn');
    kbBtn.background = '#111827';
    kbBtn.isPointerBlocker = true;
    if (kbBtn.name) this.exemptFocus.add(kbBtn.name);
    kbBtn.onPointerClickObservable.add(() => this.callbacks.onKeybinds?.());
    place(kbBtn, 24, 550, 540, 26);
    this.panel.addControl(kbBtn);

    const kbLbl = new TextBlock('keybindsLbl', 'KEYBINDS  (customize your controls)');
    kbLbl.fontSize = 13;
    kbLbl.color = '#94a3b8';
    kbLbl.isPointerBlocker = false;
    place(kbLbl, 0, 0, 540, 26);
    hcenter(kbLbl);
    kbBtn.addControl(kbLbl);

    // --- start button ---
    this.startBg = new Container('creationStart');
    this.startBg.background = '#1f2937';
    this.startBg.isPointerBlocker = true;
    if (this.startBg.name) this.exemptFocus.add(this.startBg.name);
    this.startBg.onPointerClickObservable.add(() => {
      if (this.nameInput.text.trim()) this.callbacks.onLaunch(this.nameInput.text.trim(), this.selected, { ...this.loadout }, this.skinId === 'none' ? undefined : this.skinId);
    });
    place(this.startBg, 194, 586, 200, 50);
    this.panel.addControl(this.startBg);

    this.startLabel = new TextBlock('creationStartLabel', 'START MISSION');
    this.startLabel.fontSize = 20;
    this.startLabel.color = '#6b7280';
    this.startLabel.isPointerBlocker = false;
    place(this.startLabel, 0, 0, 200, 50);
    hcenter(this.startLabel);
    this.startBg.addControl(this.startLabel);

    this.select(this.selected);
  }

  /** Show the screen and take keyboard focus for the name field. */
  open(): void {
    this.nameInput.text = '';
    this.refreshStartState();
    this.refreshSkinLabel();
    this.nameInput.focus();
    // v8: a pointer-up anywhere on the ADT clears GUI focus. Re-grab it on
    // canvas pointer-up UNLESS the click intentionally landed on a class
    // card or the start button — our canvas listener is registered after
    // the engine's, so the ADT's own clear has already run by the time we
    // re-focus. Keeps the field typeable after any background click.
    this.canvas.addEventListener('pointerup', this.onCanvasPointerUp);
  }

  /** The fullscreen ADT this screen renders on (see SettingsScreen hosting). */
  get hostTexture(): AdvancedDynamicTexture {
    return this.texture;
  }

  /**
   * Park the panel (keep the ADT, hide the controls). The keybinds page
   * does this while it is up: two visible interactive ADTs at overlapping
   * points BOTH process a click (v8 fullscreen ADTs pick independently),
   * so a stray settings click would otherwise select a class card behind
   * the veil. Restored by Game.closeSettings via refocus().
   */
  setPanelVisible(visible: boolean): void {
    this.panel.isVisible = visible;
  }

  /** Re-grab the name field focus (used after the settings page closes). */
  refocus(): void {
    this.nameInput.focus();
  }

  private onCanvasPointerUp = (e: PointerEvent): void => {
    // map client px -> ADT px (covers high-DPI where the render buffer is
    // larger than the CSS canvas)
    const r = this.canvas.getBoundingClientRect();
    const size = this.texture.getSize();
    const sx = size.width / Math.max(1, r.width);
    const sy = size.height / Math.max(1, r.height);
    if (!this.hitsExempt((e.clientX - r.left) * sx, (e.clientY - r.top) * sy)) {
      this.nameInput.focus();
    }
  };

  /**
   * Does the point fall inside one of the intentional click targets?
   * (v8's ADT.pick() is camera-based and returns void — we hit-test the
   * measured rectangles directly; the fullscreen ADT maps 1:1 to the canvas
   * client rect.)
   */
  private hitsExempt(x: number, y: number): boolean {
    for (const name of this.exemptFocus) {
      const ctl = this.texture.getControlByName(name);
      const m = (ctl as unknown as { _currentMeasure?: { left: number; top: number; width: number; height: number } } | null)?._currentMeasure;
      if (m && x >= m.left && x <= m.left + m.width && y >= m.top && y <= m.top + m.height) {
        return true;
      }
    }
    return false;
  }

  /** Controls that should keep the clear (intentional click targets). */
  private exemptFocus = new Set<string>();

  dispose(): void {
    this.canvas.removeEventListener('pointerup', this.onCanvasPointerUp);
    this.texture.dispose();
  }

  get selectedClass(): ClassId {
    return this.selected;
  }

  private select(classId: ClassId): void {
    this.selected = classId;
    // Class presets define per-role defaults (decision 16) — a class change
    // on the creation screen resets the pick to the new class's kit.
    this.loadout = defaultLoadout(classId);
    this.refreshLoadoutLabels();
    const preset = GameConfig.classes[classId];
    for (const [id, card] of this.cards) {
      card.background = id === classId ? `${preset.color}55` : '#151b2b';
    }
    const s = preset.stats;
    this.desc.text = preset.description.length > 78 ? preset.description.slice(0, 77) + '…' : preset.description;
    this.descStats.text = `HP ${s.maxHp}  ·  Walk ${s.walkSpeed}  ·  Sprint ${s.sprintSpeed}  ·  Jump ${s.jumpVelocity}  ·  Dmg x${s.damage}`;
    const kit = this.loadout;
    const wname = (id: string) => WEAPONS[id]?.displayName ?? id;
    this.descKit.text = `Abilities: ${preset.abilities.join(', ')}   ·   Loadout: ${wname(kit.primary)} / ${wname(kit.special)} / ${wname(kit.heavy)}`;
    this.callbacks.onClassSelected?.(classId);
  }

  /** Cycle a role slot to the next roster weapon for that role (wraps). */
  private cycleLoadout(role: WeaponRole): void {
    const options = weaponsByRole(role);
    if (options.length < 2) return;
    const cur = this.loadout[role];
    const idx = options.findIndex((w) => w.id === cur);
    const next = options[(idx + 1) % options.length];
    this.loadout = { ...this.loadout, [role]: next.id };
    this.refreshLoadoutLabels();
    const preset = GameConfig.classes[this.selected];
    const wname = (id: string) => WEAPONS[id]?.displayName ?? id;
    const kit = this.loadout;
    this.descKit.text = `Abilities: ${preset.abilities.join(', ')}   ·   Loadout: ${wname(kit.primary)} / ${wname(kit.special)} / ${wname(kit.heavy)}`;
  }

  /** Cycle the skin button to the next pack (wraps back to None). */
  private cycleSkin(): void {
    const n = this.skinOptions.length;
    if (n < 2) return;
    const idx = this.skinOptions.findIndex((o) => o.id === this.skinId);
    this.skinId = this.skinOptions[(idx + 1) % n].id;
    this.refreshSkinLabel();
    this.callbacks.onSkinSelected?.(this.skinId === 'none' ? undefined : this.skinId);
  }

  private refreshSkinLabel(): void {
    const o = this.skinOptions.find((o) => o.id === this.skinId);
    this.skinLabel.text = o ? o.label : 'SKIN · None (base cat)';
    if (!o) this.skinId = 'none';
  }

  /** Refresh the role buttons: "PRIMARY · Pistol" (role in small caps). */
  private refreshLoadoutLabels(): void {
    for (const [role, lbl] of this.loadoutLabels) {
      const w = WEAPONS[this.loadout[role]];
      lbl.text = `${role.toUpperCase()} · ${w ? w.displayName : this.loadout[role]}`;
    }
  }

  private refreshStartState(): void {
    const ready = this.nameInput.text.trim().length > 0;
    this.startBg.background = ready ? '#1d4ed8' : '#1f2937';
    this.startLabel.color = ready ? '#ffffff' : '#6b7280';
  }
}
