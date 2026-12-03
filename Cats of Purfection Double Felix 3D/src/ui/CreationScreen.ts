/**
 * Character select / creation screen — Destiny 2-style layout
 * (2026-12-03 rework, user reference screenshots).
 *
 * LAYOUT
 * ------
 *   ┌────────────────────────────────────────────────────────────┐
 *   │  3D AVATAR STAGE (left ~58%)    │  NAME #TAG        v9.7   │
 *   │        (orbit camera)           │  CLAN // Felix Corps      │
 *   │                                 │  ┌─ HUNTER card ───────┐ │
 *   │                                 │  ├─ TITAN card ────────┤ │
 *   │                                 │  └─ WARLOCK card ──────┘ │
 *   │                                 │  ┌─ select panel ────────┐│
 *   │                                 │  │ name / skin / loadout ││
 *   │                                 │  │ keybinds / START      ││
 *   │                                 │  └────────────────────────┘│
 *   └────────────────────────────────────────────────────────────┘
 *
 * The avatar is framed left of canvas-centre by PlayerController's
 * `previewFrame = 'select'` orbit target shift (a fixed 328px pixel
 * offset — the stage-zone centre of this px frame — converted to world
 * units from the live fov/canvas size, so it holds at 1920×1080 and
 * 3440×1440 alike).
 *
 * v8 LAYOUT RULES (learned 2026-12-03 — read before adding controls):
 *   * v8's DEFAULT alignment is CENTER and the CENTER/RIGHT alignment
 *     formulas can read STALE parent measures (e.g. right after a
 *     hidden-tab resize) → controls fly off-screen with negative
 *     coordinates. NEVER rely on default alignment.
 *   * v8 enum values differ from v7: LEFT=0, RIGHT=1, CENTER=2 — always
 *     set horizontalAlignment/verticalAlignment EXPLICITLY.
 *   * Deterministic placement = a PX-SIZED frame centered in the ADT
 *     (the proven SettingsScreen pattern) + inner controls placed with
 *     leftInPixels/topInPixels/widthInPixels/heightInPixels.
 *   * v8 Container has NO borderColor/borderWidth — a framed box is a
 *     Rectangle (frame colour) with an inset Rectangle child (fill).
 *   * "Right-aligned" text = CENTER alignment inside a fixed-px box
 *     (there is no .right property).
 *   * InputText: Enter clears the ADT's focusedControl — re-set
 *     `texture.focusedControl` after Enter (DevConsole v8 quirk).
 */
import type { Scene } from '@babylonjs/core';
import {
  AdvancedDynamicTexture, Control, Container, TextBlock, Rectangle, InputText
} from '@babylonjs/gui';
import { CLASSES, ClassId, defaultLoadout, weaponsByRole, WEAPONS } from '../game/GameConfig';
import { Loadout, WeaponRole, WEAPON_ROLES, cloneLoadout } from '../weapons/WeaponTypes';

interface CreationCallbacks {
  /** Class card clicked — Game tints the preview avatar live. */
  onClassSelected: (classId: ClassId) => void;
  /** Skin button cycled — Game applies the pack to the preview avatar. */
  onSkinSelected: (skinId: string) => void;
  /** START confirmed (name validated) — Game creates the profile + run. */
  onLaunch: (name: string, classId: ClassId, loadout: Loadout, skin?: string) => void;
  /** KEYBINDS button — Game opens the settings page on top. */
  onKeybinds: () => void;
}

/** Skin picker entry (from AssetRegistry.pickerList). */
interface SkinEntry { id: string; label: string }

const CLASS_COLORS: Record<ClassId, string> = {
  titan: '#9aa7b8',
  warlock: '#8b5cf6',
  hunter: '#4ade80'
};
const CLASS_ACCENT: Record<ClassId, string> = {
  titan: '#38bdf8',
  warlock: '#f0abfc',
  hunter: '#facc15'
};

/** True when the loadout is exactly the given class' default rack. */
function isDefaultLoadout(l: Loadout, classId: ClassId): boolean {
  const preset = CLASSES[classId];
  const check = (role: WeaponRole, id: string, stash: (string | null)[]) =>
    id === preset.loadout[role] && stash.every((s) => s === null);
  return (
    check('primary', l.primary.equipped, l.primary.stash) &&
    check('special', l.special.equipped, l.special.stash) &&
    check('heavy', l.heavy.equipped, l.heavy.stash)
  );
}

export class CreationScreen {
  private scene: Scene;
  private canvas: HTMLCanvasElement;
  private callbacks: CreationCallbacks;

  /** Own fullscreen ADT (one per screen; settings parks it when it opens). */
  private texture: AdvancedDynamicTexture;

  private veil: Rectangle;
  private layout: Container;

  private title!: TextBlock;
  private stageHairL!: Container;
  private stageHairR!: Container;
  private stageBanner!: Container;
  private stageBannerText!: TextBlock;
  private stageHint!: TextBlock;

  private nameDisplay!: TextBlock;
  private nameTag!: Rectangle;
  private nameTagText!: TextBlock;
  private clanText!: TextBlock;
  private classLabel!: TextBlock;
  private cards = new Map<ClassId, Container>();
  private outlines = new Map<ClassId, Container>();
  private cardLabels = new Map<ClassId, TextBlock>();
  private cardSubs = new Map<ClassId, TextBlock>();
  private cardSel = new Map<ClassId, TextBlock>();
  private cardAccents = new Map<ClassId, Rectangle>();

  private select!: Container;
  private selectTitle!: TextBlock;
  private nameInput!: InputText;
  private nameError!: TextBlock;
  private skinBtn!: Container;
  private skinLabel!: TextBlock;
  private loadoutBtns = new Map<WeaponRole, Container>();
  private loadoutLabels = new Map<WeaponRole, TextBlock>();
  private keybindsBtn!: Container;
  private keybindsLabel!: TextBlock;
  private start!: Container;
  private startLabel!: TextBlock;
  private version!: TextBlock;

  // ---- state ----
  private classId: ClassId;
  private loadout: Loadout;
  private skin: string;
  private skinList: SkinEntry[];
  private skinIndex = 0;
  private tag?: string;
  /** Name pre-fill (CLASS SELECT re-entry: the existing profile's name). */
  private existingName?: string;

  constructor(
    scene: Scene,
    canvas: HTMLCanvasElement,
    callbacks: CreationCallbacks,
    existingLoadout?: Loadout,
    existingSkin?: string,
    skinPicker: SkinEntry[] = [],
    existingTag?: string,
    existingName?: string
  ) {
    this.scene = scene;
    this.canvas = canvas;
    this.callbacks = callbacks;
    this.tag = existingTag;
    this.existingName = existingName;

    // state: fresh = hunter defaults; returning player keeps last loadout
    this.classId = 'hunter';
    this.loadout = existingLoadout ? cloneLoadout(existingLoadout) : defaultLoadout('hunter');
    if (existingLoadout) {
      for (const id of Object.keys(CLASSES) as ClassId[]) {
        if (isDefaultLoadout(this.loadout, id)) { this.classId = id; break; }
      }
    }
    this.skin = existingSkin ?? 'none';
    this.skinList = skinPicker.length > 0 ? skinPicker : [{ id: 'none', label: 'Base Cat' }];
    this.skinIndex = Math.max(0, this.skinList.findIndex((s) => s.id === this.skin));

    this.texture = AdvancedDynamicTexture.CreateFullscreenUI('creation', undefined, scene);

    // ---------- veil (full-bleed; full-size + LEFT/TOP = stable) ----------
    this.veil = new Rectangle('creationVeil');
    this.veil.background = '#05070bd9';
    this.veil.width = '100%';
    this.veil.height = '100%';
    this.veil.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    this.veil.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    this.texture.addControl(this.veil);

    // ---------- centred px layout frame (1560×860) ----------
    this.layout = new Container('creationLayout');
    this.layout.widthInPixels = 1560;
    this.layout.heightInPixels = 860;
    this.layout.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    this.layout.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
    this.layout.isPointerBlocker = true;
    this.texture.addControl(this.layout);

    this.buildStage();
    this.buildPanel();
    this.syncClass();
    this.syncLoadoutButtons();
    this.syncSkinLabel();
  }

  get hostTexture(): AdvancedDynamicTexture { return this.texture; }

  /** px placement: explicit LEFT/TOP so the alignment delta is 0. */
  private pin(c: Control, x: number, y: number, w = 0, h = 0): void {
    c.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    c.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    c.leftInPixels = x;
    c.topInPixels = y;
    if (w > 0) c.widthInPixels = w;
    if (h > 0) c.heightInPixels = h;
  }

  /**
   * Framed box: outer Rectangle = frame colour, inner Rectangle (2px
   * inset) = fill. Children go on the INNER rectangle. (v8 Container has
   * no borderColor/borderWidth.)
   */
  private makeBox(name: string, x: number, y: number, w: number, h: number, fill: string, frame?: string): { outer: Rectangle; inner: Rectangle } {
    const outer = new Rectangle(name);
    outer.background = frame ?? fill;
    this.pin(outer, x, y, w, h);
    const inner = new Rectangle(name + 'Inner');
    inner.background = fill;
    // child of `outer` — inset is relative to the OUTER box
    this.pin(inner, 2, 2, w - 4, h - 4);
    outer.addControl(inner);
    return { outer, inner };
  }

  // ============================== STAGE (left 905px) ==============================
  private buildStage(): void {
    const stage = new Container('creationStage');
    this.pin(stage, 0, 0, 905, 860);
    this.layout.addControl(stage);

    this.title = new TextBlock('creationTitle', 'CATS OF PURFECTION');
    this.title.fontSize = 44;
    this.title.color = '#f2f5fa';
    this.title.isPointerBlocker = false;
    this.pin(this.title, 36, 20, 800, 60);
    stage.addControl(this.title);

    // hair markers flanking the stage centre (452px)
    this.stageHairL = this.makeHair('stageHairL', 336, 150);
    this.stageHairR = this.makeHair('stageHairR', 468, 150);
    stage.addControl(this.stageHairL);
    stage.addControl(this.stageHairR);

    // class banner over the avatar
    const b = this.makeBox('stageBanner', 172, 64, 560, 40, '#0a10188c', '#2a3a55');
    this.stageBanner = b.inner;
    stage.addControl(b.outer);
    this.stageBannerText = new TextBlock('stageBannerText', '');
    this.stageBannerText.fontSize = 15;
    this.stageBannerText.color = '#e8ecf4';
    this.stageBannerText.isPointerBlocker = false;
    this.stageBannerText.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    this.stageBannerText.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    this.stageBannerText.leftInPixels = 0;
    this.stageBannerText.topInPixels = 10;
    this.stageBanner.addControl(this.stageBannerText);

    this.stageHint = new TextBlock(
      'stageHint', 'orbit: drag mouse   ·   zoom: wheel   ·   right-click: pan'
    );
    this.stageHint.fontSize = 12;
    this.stageHint.color = '#4a5568';
    this.stageHint.isPointerBlocker = false;
    this.stageHint.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    this.stageHint.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    this.pin(this.stageHint, 152, 822, 600, 24);
    stage.addControl(this.stageHint);
  }

  private makeHair(name: string, x: number, y = 150): Container {
    const b = this.makeBox(name, x, y, 100, 52, '#080e18bf', '#2a3a55');
    const t = new TextBlock(name + 'T', 'HAIR');
    t.fontSize = 14;
    t.color = '#8fb0dd';
    t.isPointerBlocker = false;
    t.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    t.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    t.leftInPixels = 0;
    t.topInPixels = 18;
    b.inner.addControl(t);
    return b.outer;
  }

  // ============================== RIGHT COLUMN (x905, w655) ==============================
  private buildPanel(): void {
    const panel = new Container('creationPanel');
    this.pin(panel, 905, 0, 655, 860);
    this.layout.addControl(panel);

    // version tag — top-right of the column (centered in a fixed box)
    this.version = new TextBlock('creationVersion', 'COP · v9.7.0.7 · preview');
    this.version.fontSize = 11;
    this.version.color = '#4a5568';
    this.version.isPointerBlocker = false;
    this.version.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    this.version.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    this.pin(this.version, 655 - 210, 12, 198, 18);
    panel.addControl(this.version);

    // name plate: big name (left) + tag badge (right, fixed box, centered)
    this.nameDisplay = new TextBlock('creationNameDisplay', 'FELIX');
    this.nameDisplay.fontSize = 34;
    this.nameDisplay.color = '#f2f5fa';
    this.nameDisplay.isPointerBlocker = false;
    this.pin(this.nameDisplay, 30, 110, 420, 44);
    panel.addControl(this.nameDisplay);

    this.nameTag = new Rectangle('creationNameTag');
    this.nameTag.background = '#39c2ff';
    this.pin(this.nameTag, 595 - 130, 116, 110, 28);
    panel.addControl(this.nameTag);
    this.nameTagText = new TextBlock('creationNameTagText', '#0001');
    this.nameTagText.fontSize = 14;
    this.nameTagText.color = '#06121c';
    this.nameTagText.isPointerBlocker = false;
    this.nameTagText.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    this.nameTagText.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    this.nameTagText.leftInPixels = 0;
    this.nameTagText.topInPixels = 6;
    this.nameTag.addControl(this.nameTagText);

    this.clanText = new TextBlock('creationClan', 'CLAN // Felix Corps');
    this.clanText.fontSize = 15;
    this.clanText.color = '#8b93a5';
    this.clanText.isPointerBlocker = false;
    this.pin(this.clanText, 30, 204, 595, 20);
    panel.addControl(this.clanText);

    this.classLabel = new TextBlock('creationClassLabel', 'CLASS');
    this.classLabel.fontSize = 13;
    this.classLabel.color = '#5a6478';
    this.classLabel.isPointerBlocker = false;
    this.pin(this.classLabel, 30, 238, 595, 18);
    panel.addControl(this.classLabel);

    // class cards — Destiny-style stacked cards with a select outline
    const order: ClassId[] = ['hunter', 'titan', 'warlock'];
    order.forEach((id, i) => {
      const x = 30, y = 270 + i * 84, w = 595, h = 76;

      const outline = new Rectangle(`classOutline_${id}`);
      outline.background = 'rgba(255,255,255,0.08)';
      this.pin(outline, x, y, w, h);
      panel.addControl(outline);

      const card = new Rectangle(`classCard_${id}`);
      card.background = '#101826ee';
      this.pin(card, 3, 3, w - 6, h - 6);
      outline.addControl(card);

      const accent = new Rectangle(`classAccent_${id}`);
      accent.background = CLASS_ACCENT[id];
      this.pin(accent, 0, 0, 5, h - 6);
      card.addControl(accent);

      const label = new TextBlock(`classLabel_${id}`, CLASSES[id].displayName);
      label.fontSize = 24;
      label.color = '#f2f5fa';
      label.isPointerBlocker = false;
      this.pin(label, 30, 10, 300, 32);
      card.addControl(label);

      const sub = new TextBlock(`classSub_${id}`, CLASSES[id].tagline);
      sub.fontSize = 12;
      sub.color = '#8b93a5';
      sub.isPointerBlocker = false;
      this.pin(sub, 30, 44, 400, 18);
      card.addControl(sub);

      const sel = new TextBlock(`classSel_${id}`, '');
      sel.fontSize = 13;
      sel.color = CLASS_ACCENT[id];
      sel.isPointerBlocker = false;
      sel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
      sel.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
      this.pin(sel, w - 150, 28, 120, 18);
      card.addControl(sel);

      card.onPointerClickObservable.add(() => { this.selectClass(id);
      });

      this.cards.set(id, card);
      this.outlines.set(id, outline);
      this.cardLabels.set(id, label);
      this.cardSubs.set(id, sub);
      this.cardSel.set(id, sel);
      this.cardAccents.set(id, accent);
    });

    // ---------- select panel ----------
    const s = this.makeBox('creationSelect', 30, 540, 595, 300, '#0a1018bf', '#2a3a55');
    this.select = s.inner;
    panel.addControl(s.outer);

    this.selectTitle = new TextBlock('creationSelectTitle', 'SELECT CHARACTER');
    this.selectTitle.fontSize = 15;
    this.selectTitle.color = '#8b93a5';
    this.selectTitle.isPointerBlocker = false;
    this.pin(this.selectTitle, 20, 14, 400, 20);
    this.select.addControl(this.selectTitle);

    // name entry (InputText — canvas focus routes keys to the focused
    // control; Enter commits)
    this.nameInput = new InputText('nameInput', this.existingName ?? '');
    this.nameInput.fontSize = 20;
    this.nameInput.color = '#f2f5fa';
    this.nameInput.background = '#0d1420';
    this.nameInput.focusedBackground = '#12203a';
    this.nameInput.placeholderText = 'enter a name…';
    this.nameInput.placeholderColor = '#3a4557';
    this.pin(this.nameInput, 20, 44, 430, 36);
    this.select.addControl(this.nameInput);
    this.nameInput.onKeyboardEventProcessedObservable.add((evt) => {
      if (evt.type !== 'keydown' || evt.key !== 'Enter') return;
      // v8 quirk: processKey(RETURN) clears focusedControl — re-set it
      // (DevConsole pattern) or the input loses focus after every Enter.
      this.texture.focusedControl = this.nameInput;
      this.launch();
    });

    this.nameError = new TextBlock('nameError', '');
    this.nameError.fontSize = 11;
    this.nameError.color = '#ff5a5a';
    this.nameError.isPointerBlocker = false;
    this.pin(this.nameError, 20, 82, 430, 16);
    this.select.addControl(this.nameError);

    // skin cycler (top-right of the name row)
    const sk = this.makeBox('skinBtn', 458, 44, 117, 36, '#141e30', '#3a5070');
    this.skinBtn = sk.outer;
    this.select.addControl(sk.outer);
    this.skinLabel = new TextBlock('skinLabel', '');
    this.skinLabel.fontSize = 12;
    this.skinLabel.color = '#b8c2d4';
    this.skinLabel.isPointerBlocker = false;
    this.skinLabel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    this.skinLabel.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    this.skinLabel.leftInPixels = 0;
    this.skinLabel.topInPixels = 10;
    sk.inner.addControl(this.skinLabel);
    this.skinBtn.onPointerClickObservable.add(() => { this.cycleSkin();
    });

    // loadout quick-swap row: one button per role (cycles that role's
    // roster weapons into the equipped slot)
    WEAPON_ROLES.forEach((role, i) => {
      const b = this.makeBox(`loadoutBtn_${role}`, 20 + i * 187, 108, 181, 48, '#101826ee', '#2a3a55');
      this.loadoutBtns.set(role, b.outer);
      this.select.addControl(b.outer);
      const lbl = new TextBlock(`loadoutLbl_${role}`, '');
      lbl.fontSize = 13;
      lbl.color = '#dfe6f2';
      lbl.isPointerBlocker = false;
      lbl.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
      lbl.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
      lbl.leftInPixels = 0;
      lbl.topInPixels = 16;
      b.inner.addControl(lbl);
      this.loadoutLabels.set(role, lbl);
      b.outer.onPointerClickObservable.add(() => { this.cycleEquipped(role);
      });
    });

    // keybinds + start
    const kb = this.makeBox('keybindsBtn', 20, 170, 272, 44, '#141e30', '#3a5070');
    this.keybindsBtn = kb.outer;
    this.select.addControl(kb.outer);
    this.keybindsLabel = new TextBlock('keybindsLabel', 'KEYBINDS');
    this.keybindsLabel.fontSize = 15;
    this.keybindsLabel.color = '#dfe6f2';
    this.keybindsLabel.isPointerBlocker = false;
    this.keybindsLabel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    this.keybindsLabel.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    this.keybindsLabel.leftInPixels = 0;
    this.keybindsLabel.topInPixels = 13;
    kb.inner.addControl(this.keybindsLabel);
    this.keybindsBtn.onPointerClickObservable.add(() => { this.callbacks.onKeybinds();
    });

    const st = this.makeBox('creationStart', 20, 228, 555, 46, '#39c2ff', '#39c2ff');
    this.start = st.outer;
    this.select.addControl(st.outer);
    this.startLabel = new TextBlock('creationStartLabel', 'START');
    this.startLabel.fontSize = 20;
    this.startLabel.color = '#06121c';
    this.startLabel.isPointerBlocker = false;
    this.startLabel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    this.startLabel.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    this.startLabel.leftInPixels = 0;
    this.startLabel.topInPixels = 12;
    st.inner.addControl(this.startLabel);
    this.start.onPointerClickObservable.add(() => { this.launch();
    });
  }

  // ============================== STATE ==============================
  private selectClass(id: ClassId): void {
    if (id === this.classId) return;
    // a DEFAULT loadout follows the class (fresh character); a customized
    // one is the player's and is kept (the role weapons are the same
    // roster, so nothing breaks either way)
    if (isDefaultLoadout(this.loadout, this.classId)) {
      this.loadout = defaultLoadout(id);
    }
    this.classId = id;
    this.syncClass();
    this.syncLoadoutButtons(); // reseeded loadout -> refresh the button labels
    this.callbacks.onClassSelected(id);
  }

  private syncClass(): void {
    for (const id of Object.keys(CLASSES) as ClassId[]) {
      const sel = this.classId === id;
      const outline = this.outlines.get(id)!;
      outline.background = sel ? CLASS_ACCENT[id] : 'rgba(255,255,255,0.08)';
      const label = this.cardLabels.get(id)!;
      label.color = sel ? CLASS_ACCENT[id] : '#f2f5fa';
      this.cardSel.get(id)!.text = sel ? '✓ SELECTED' : '';
      this.cardAccents.get(id)!.background = sel ? CLASS_ACCENT[id] : '#2a3a55';
    }
    const cls = CLASSES[this.classId];
    this.stageBannerText.text =
      `${cls.displayName.toUpperCase()}  ◆  ${cls.stats.maxHp} HP  ·  ${cls.stats.sprintSpeed.toFixed(1)} m/s sprint`;
    this.stageHairL.background = CLASS_ACCENT[this.classId];
    this.stageHairR.background = CLASS_ACCENT[this.classId];
    this.nameDisplay.text = this.nameInput.text || 'FELIX';
    this.nameTagText.text = this.tag ?? '#0001';
    this.nameTag.isVisible = this.tag !== undefined || this.nameInput.text !== '';
  }

  private syncLoadoutButtons(): void {
    for (const role of WEAPON_ROLES) {
      const w = WEAPONS[this.loadout[role].equipped];
      this.loadoutLabels.get(role)!.text = w
        ? `${role.toUpperCase()}  ${w.displayName}`
        : role.toUpperCase();
    }
  }

  /** Cycle the EQUIPPED weapon of a role through its roster. */
  private cycleEquipped(role: WeaponRole): void {
    const roster = weaponsByRole(role);
    if (roster.length < 2) return;
    const rack = this.loadout[role];
    let i = roster.findIndex((w) => w.id === rack.equipped);
    i = (i + 1) % roster.length;
    rack.equipped = roster[i].id;
    this.syncLoadoutButtons();
  }

  private cycleSkin(): void {
    this.skinIndex = (this.skinIndex + 1) % this.skinList.length;
    this.skin = this.skinList[this.skinIndex].id;
    this.syncSkinLabel();
    this.callbacks.onSkinSelected(this.skin);
  }

  private syncSkinLabel(): void {
    const s = this.skinList[this.skinIndex];
    this.skinLabel.text = s ? s.label : 'SKIN · None (base cat)';
  }

  /** START button / Enter: validate the name and launch. */
  private launch(): void {
    const name = this.nameInput.text.trim();
    if (!name) {
      this.nameError.text = 'enter a name first';
      return;
    }
    if (name.length > 16) {
      this.nameError.text = 'max 16 characters';
      return;
    }
    this.nameError.text = '';
    this.callbacks.onLaunch(name, this.classId, cloneLoadout(this.loadout), this.skin);
  }

  // ============================== LIFECYCLE ==============================
  /** Focus the name field (called on open + when returning from settings). */
  focusName(): void {
    this.texture.focusedControl = this.nameInput;
  }

  /** Re-route canvas focus to the GUI (v8 keyboard routing). */
  refocus(): void {
    this.canvas.focus();
    this.focusName();
  }

  /** Park/restore the interactive panel (settings page opens on top). */
  setPanelVisible(v: boolean): void {
    this.layout.isVisible = v;
    this.veil.isVisible = v;
  }

  open(): void {
    this.setPanelVisible(true);
    this.refocus();
  }

  dispose(): void {
    this.texture.dispose();
  }
}