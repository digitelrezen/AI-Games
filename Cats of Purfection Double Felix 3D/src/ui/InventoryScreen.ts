/**
 * Player inventory screen (opens on the `inventory` keybind, default I;
 * user spec 2026-12-03: "press I should open to something like [the
 * Destiny character screen]").
 *
 * LAYOUT
 * ------
 *   ┌──────────────────────────────────────────────────────────────┐
 *   │   POWER 1234                       FELIX #ABCD     COP v9.7  │
 *   │  ┌ weapon rows ─────────┐       [ 3D avatar ]  ┌ armor rows ┐│
 *   │  │ PRIMARY  [eq][s][s][s]│                      │  HEAD[ ][ ]││
 *   │  │ SPECIAL  [eq][s][s][s]│     (orbit camera)   │ TORSO[ ][ ]││
 *   │  │ HEAVY    [eq][s][s][s]│                      │  PAWS[ ][ ]││
 *   │  └───────────────────────┘                      └────────────┘│
 *   │          (clicking a slot opens the detail panel, right)      │
 *   └──────────────────────────────────────────────────────────────┘
 *
 *   - left  = the 3 weapon roles, each with the EQUIPPED slot + 4 STASH
 *     slots ("each slot has spaces for more weapons").
 *   - right = armor placeholder (3 rows × 4 cells, dimmed) — the armor
 *     inventory module lands in a later task; the layout is in place.
 *   - detail panel (overlays the right side when open): the focused
 *     weapon's stats; an EMPTY stash slot shows a picker of every
 *     weapon of that role that isn't placed elsewhere.
 *   - avatar dead-centre via PlayerController `previewFrame='center'`.
 *
 * DATA: mutates the LIVE `profile.loadout` in place (rack form) and
 * reports back through `callbacks.onChange(equippedChanged)` — Game
 * persists the profile and, when an EQUIPPED weapon changed, rebuilds
 * that role's weapon instance in place.
 *
 * v8 LAYOUT RULES (learned 2026-12-03 — read before adding controls):
 *   * v8's DEFAULT alignment is CENTER and the CENTER/RIGHT formulas can
 *     read STALE parent measures after a resize → controls fly off-
 *     screen with negative coordinates. NEVER rely on default alignment.
 *   * v8 enum values differ from v7: LEFT=0, RIGHT=1, CENTER=2 — set
 *     horizontalAlignment/verticalAlignment EXPLICITLY.
 *   * Deterministic placement = a PX-SIZED panel centered in the ADT
 *     (the proven SettingsScreen pattern) + inner controls placed with
 *     leftInPixels/topInPixels/widthInPixels/heightInPixels.
 *   * v8 Container has NO borderColor/borderWidth — framed boxes are a
 *     Rectangle (frame colour) with an inset Rectangle child (fill).
 *   * "Right-aligned" text = CENTER alignment inside a fixed-px box.
 */
import type { AdvancedDynamicTexture } from '@babylonjs/gui';
import { Control, Container, TextBlock, Rectangle } from '@babylonjs/gui';
import { Keybinds } from '../input/Keybinds';
import { keyLabel } from '../input/KeyLabels';
import { PlayerProfile } from '../systems/PlayerProfile';
import { CLASSES, WEAPONS, weaponsByRole } from '../game/GameConfig';
import { WeaponDef, WeaponRole, WEAPON_ROLES, STASH_SIZE } from '../weapons/WeaponTypes';

interface InventoryCallbacks {
  /** I / Escape (and the close hint) — Game closes the screen. */
  onClose: () => void;
  /** A loadout slot changed. equippedChanged=true → re-equip weapons. */
  onChange: (equippedChanged: boolean) => void;
}

/** Armor placeholder rows — the armor module is a later task (§13.2). */
const ARMOR_ROWS = ['HEAD', 'TORSO', 'PAWS'];

const ROLE_COLORS: Record<WeaponRole, string> = {
  primary: '#5f8fd6',
  special: '#7ec95f',
  heavy: '#c96f4a'
};

/** Cell glyph per procedural viewmodel (placeholder until real art). */
const MODEL_GLYPH: Record<string, string> = {
  pistol: '◉',
  smg: '▤',
  staff: '✦',
  launcher: '⬢'
};

/**
 * Placeholder power number (real power scoring lands with the stats
 * rework): damage + reach + rate, tuned so the roster reads
 * launcher > pistol ≈ staff > smg.
 */
export function weaponPower(w: WeaponDef): number {
  return Math.round(w.damage + w.range * 0.5 + w.fireRate * 5);
}

export class InventoryScreen {
  private texture: AdvancedDynamicTexture;
  private profile: PlayerProfile;
  private keybinds: Keybinds;
  private callbacks: InventoryCallbacks;

  private veil: Rectangle;
  private root: Container;

  private namePlate!: Rectangle;
  private nameText!: TextBlock;
  private powerBox!: Rectangle;
  private powerLabel!: TextBlock;
  private powerValue!: TextBlock;
  private version!: TextBlock;
  /** Leveling/loot line under the power box (task 11). */
  private itemsText!: TextBlock;

  private leftPanel!: Container;
  private rightPanel!: Container;

  private equippedCells = new Map<WeaponRole, Rectangle>();
  private stashCells = new Map<string, Rectangle>();   // key `${role}:${i}`
  private equippedGlyphs = new Map<WeaponRole, TextBlock>();
  private stashGlyphs = new Map<string, TextBlock>();
  private equippedNames = new Map<WeaponRole, TextBlock>();
  private stashNames = new Map<string, TextBlock>();

  private detailOuter!: Rectangle;
  private detail!: Container;
  private detailPower!: TextBlock;
  private detailName!: TextBlock;
  private detailSub!: TextBlock;
  private detailRoleLbl!: TextBlock;
  private detailBars = new Map<string, Rectangle>();
  private detailBarCaps = new Map<string, Rectangle>();
  private detailValues = new Map<string, TextBlock>();
  private detailPlain = new Map<string, TextBlock>();
  private detailFlavor!: TextBlock;
  private detailActions!: Container;
  private detailVisible = false;
  private detailRoleId: WeaponRole | null = null;
  private detailSlot = -1;

  private escHint!: TextBlock;

  // transient keyboard state (capture-phase listener owns the keys)
  private lastI = false;

  private onKeydown = (e: KeyboardEvent): void => {
    if (e.code === 'KeyI') {
      if (!this.lastI) this.callbacks.onClose();
      this.lastI = true;
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (e.code === 'Escape') {
      // The inventory is always opened UN-locked (openInventory exits the
      // pointer lock first), so Esc here is unambiguously "close".
      // stopPropagation keeps the settings key (default Esc) from also
      // firing in the bubble phase (SettingsScreen pattern).
      this.callbacks.onClose();
      e.preventDefault();
      e.stopPropagation();
    }
  };

  constructor(
    texture: AdvancedDynamicTexture,
    profile: PlayerProfile,
    keybinds: Keybinds,
    callbacks: InventoryCallbacks
  ) {
    this.texture = texture;
    this.profile = profile;
    this.keybinds = keybinds;
    this.callbacks = callbacks;

    // ---------- veil ----------
    this.veil = new Rectangle('invVeil');
    this.veil.background = '#03050999';
    this.veil.width = '100%';
    this.veil.height = '100%';
    this.veil.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    this.veil.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    texture.addControl(this.veil);

    // ---------- centred px layout frame (1440×810) ----------
    this.root = new Container('invLayout');
    this.root.widthInPixels = 1440;
    this.root.heightInPixels = 810;
    this.root.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    this.root.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
    this.root.isPointerBlocker = true;
    texture.addControl(this.root);

    this.buildTopChrome();
    this.buildWeaponRack();
    this.buildArmorPlaceholder();
    this.buildDetail();

    this.escHint = new TextBlock('escHint', '');
    this.escHint.fontSize = 11;
    this.escHint.color = '#4a5568';
    this.escHint.isPointerBlocker = false;
    this.escHint.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    this.escHint.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    this.pin(this.escHint, 570, 778, 300, 24);
    this.root.addControl(this.escHint);

    this.refresh();

    window.addEventListener('keydown', this.onKeydown, true);
  }

  /** px placement: explicit LEFT/TOP so the alignment delta is 0. */
  private pin(c: Control, x: number, y: number, w = 0, h = 0): void {
    c.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    c.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    c.leftInPixels = x;
    c.topInPixels = y;
    if (w > 0) c.widthInPixels = w;
    if (h > 0) c.heightInPixels = h;
  }

  /** Framed box (v8 Container has no border props). Children → inner. */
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

  // ============================ TOP CHROME ============================
  private buildTopChrome(): void {
    // name plate — centred at the top
    const np = this.makeBox('invNamePlate', 460, 10, 520, 38, '#0a1018b3', '#2a3a55');
    this.namePlate = np.outer;
    this.root.addControl(np.outer);
    this.nameText = new TextBlock('invName', '');
    this.nameText.fontSize = 18;
    this.nameText.color = '#f2f5fa';
    this.nameText.isPointerBlocker = false;
    this.nameText.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    this.nameText.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    this.nameText.leftInPixels = 0;
    this.nameText.topInPixels = 9;
    np.inner.addControl(this.nameText);

    // power readout — top right
    const pb = this.makeBox('invPowerBox', 1200, 8, 232, 62, '#0a1018b3', '#2a3a55');
    this.powerBox = pb.outer;
    this.root.addControl(pb.outer);
    this.powerLabel = new TextBlock('invPowerLabel', 'POWER');
    this.powerLabel.fontSize = 12;
    this.powerLabel.color = '#8b93a5';
    this.powerLabel.isPointerBlocker = false;
    this.pin(this.powerLabel, 14, 8, 100, 16);
    pb.inner.addControl(this.powerLabel);
    this.powerValue = new TextBlock('invPowerValue', '');
    this.powerValue.fontSize = 30;
    this.powerValue.color = '#ffffff';
    this.powerValue.isPointerBlocker = false;
    this.powerValue.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    this.powerValue.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    this.pin(this.powerValue, 26, 24, 200, 34);
    pb.inner.addControl(this.powerValue);

    // leveling/loot line under the power box (task 11): LVL / SKILLS /
    // ITEMS — items are read from the inventory's own localStorage key
    // (the screen never held an Inventory reference; the key is shared)
    this.itemsText = new TextBlock('invItems', '');
    this.itemsText.fontSize = 12;
    this.itemsText.color = '#c4b5fd';
    this.itemsText.isPointerBlocker = false;
    this.itemsText.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    this.itemsText.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    this.pin(this.itemsText, 1216, 78, 200, 16);
    this.root.addControl(this.itemsText);

    // version tag under the power box
    this.version = new TextBlock('invVersion', 'COP · v9.7.0.7 · preview');
    this.version.fontSize = 11;
    this.version.color = '#4a5568';
    this.version.isPointerBlocker = false;
    this.version.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    this.version.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    this.pin(this.version, 1216, 96, 200, 16);
    this.root.addControl(this.version);
  }

  // ============================ WEAPON RACK (LEFT) ============================
  private buildWeaponRack(): void {
    this.leftPanel = new Container('invLeftPanel');
    this.pin(this.leftPanel, 40, 140, 420, 560);
    this.root.addControl(this.leftPanel);

    for (let i = 0; i < WEAPON_ROLES.length; i++) {
      const role = WEAPON_ROLES[i];
      const row = new Container(`invRow_${role}`);
      row.background = '#0a101873';
      this.pin(row, 16, 40 + i * 86, 388, 80);
      this.leftPanel.addControl(row);

      const lbl = new TextBlock(`invRowLbl_${role}`, role.toUpperCase());
      lbl.fontSize = 13;
      lbl.color = ROLE_COLORS[role];
      lbl.isPointerBlocker = false;
      this.pin(lbl, 0, 0, 140, 16);
      row.addControl(lbl);

      // equipped cell (wider)
      const eq = new Rectangle(`invEq_${role}`);
      eq.background = '#0e1626f2';
      this.pin(eq, 4, 4, 54, 72);
      row.addControl(eq);
      this.equippedCells.set(role, eq);
      const eqGlyph = new TextBlock(`invEqGlyph_${role}`, '');
      eqGlyph.fontSize = 20;
      eqGlyph.color = '#ffffff';
      eqGlyph.isPointerBlocker = false;
      eqGlyph.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
      eqGlyph.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
      this.pin(eqGlyph, 0, 8, 54, 24);
      eq.addControl(eqGlyph);
      this.equippedGlyphs.set(role, eqGlyph);
      const eqName = new TextBlock(`invEqName_${role}`, '');
      eqName.fontSize = 9;
      eqName.color = '#cfd6e4';
      eqName.isPointerBlocker = false;
      eqName.textWrapping = true;
      this.pin(eqName, 2, 36, 50, 32);
      eq.addControl(eqName);
      this.equippedNames.set(role, eqName);

      eq.onPointerClickObservable.add(() => this.showDetail(role, -1));

      // 4 stash cells
      for (let s = 0; s < STASH_SIZE; s++) {
        const cell = new Rectangle(`invSt_${role}_${s}`);
        cell.background = '#080c14d9';
        this.pin(cell, 62 + s * 33, 4, 30, 72);
        row.addControl(cell);
        const key = `${role}:${s}`;
        this.stashCells.set(key, cell);
        const glyph = new TextBlock(`invStGlyph_${role}_${s}`, '');
        glyph.fontSize = 13;
        glyph.color = '#e8ecf4';
        glyph.isPointerBlocker = false;
        glyph.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
        glyph.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
        this.pin(glyph, 0, 8, 30, 18);
        cell.addControl(glyph);
        this.stashGlyphs.set(key, glyph);
        const nm = new TextBlock(`invStName_${role}_${s}`, '');
        nm.fontSize = 8;
        nm.color = '#9aa3b5';
        nm.isPointerBlocker = false;
        nm.textWrapping = true;
        this.pin(nm, 0, 32, 30, 34);
        cell.addControl(nm);
        this.stashNames.set(key, nm);

        cell.onPointerClickObservable.add(() => this.showDetail(role, s));
      }
    }
  }

  // ============================ ARMOR PLACEHOLDER (RIGHT) ============================
  private buildArmorPlaceholder(): void {
    this.rightPanel = new Container('invRightPanel');
    this.pin(this.rightPanel, 980, 140, 420, 560);
    this.root.addControl(this.rightPanel);

    const coming = new TextBlock('invArmorSoon', 'ARMOR — module lands in a later task');
    coming.fontSize = 11;
    coming.color = '#4a5568';
    coming.isPointerBlocker = false;
    this.pin(coming, 16, 8, 388, 16);
    this.rightPanel.addControl(coming);

    ARMOR_ROWS.forEach((label, i) => {
      const row = new Container(`invArmorRow_${i}`);
      row.background = '#0a101859';
      this.pin(row, 16, 40 + i * 86, 388, 80);
      this.rightPanel.addControl(row);

      const lbl = new TextBlock(`invArmorLbl_${i}`, label);
      lbl.fontSize = 13;
      lbl.color = '#5a6478';
      lbl.isPointerBlocker = false;
      this.pin(lbl, 0, 0, 140, 16);
      row.addControl(lbl);

      for (let s = 0; s < STASH_SIZE; s++) {
        const cell = new Rectangle(`invArmor_${i}_${s}`);
        cell.background = '#080c148c';
        this.pin(cell, 62 + s * 33, 4, 30, 72);
        row.addControl(cell);
        const dash = new TextBlock(`invArmorD_${i}_${s}`, '·');
        dash.fontSize = 16;
        dash.color = '#39435a';
        dash.isPointerBlocker = false;
        dash.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
        dash.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
        this.pin(dash, 0, 26, 30, 20);
        cell.addControl(dash);
      }
    });
  }

  // ============================ DETAIL PANEL ============================
  private buildDetail(): void {
    const d = this.makeBox('invDetail', 760, 8, 480, 794, '#080c14f5', '#3a5070');
    this.detailOuter = d.outer;
    this.detail = d.inner;
    this.root.addControl(d.outer);
    d.outer.isVisible = false;
    this.detail.isVisible = false;

    // ---- name + power ----
    this.detailName = new TextBlock('detailName', '');
    this.detailName.fontSize = 26;
    this.detailName.color = '#f2f5fa';
    this.detailName.isPointerBlocker = false;
    this.pin(this.detailName, 24, 16, 330, 36);
    this.detail.addControl(this.detailName);

    const powerRow = new Container('detailPowerRow');
    this.pin(powerRow, 24, 18, 432, 34);
    this.detail.addControl(powerRow);
    const powerLbl = new TextBlock('detailPowerLbl', 'POWER');
    powerLbl.fontSize = 12;
    powerLbl.color = '#8b93a5';
    powerLbl.isPointerBlocker = false;
    this.pin(powerLbl, 0, 8, 160, 16);
    powerRow.addControl(powerLbl);
    const powerVal = new TextBlock('detailPowerVal', '');
    powerVal.fontSize = 24;
    powerVal.color = '#ffffff';
    powerVal.isPointerBlocker = false;
    powerVal.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    powerVal.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    this.pin(powerVal, 196, 0, 236, 34);
    powerRow.addControl(powerVal);
    this.detailPower = powerVal;

    // ---- role / slot row ----
    const subRow = new Container('detailSubRow');
    this.pin(subRow, 24, 58, 432, 20);
    this.detail.addControl(subRow);
    this.detailSub = new TextBlock('detailSub', '');
    this.detailSub.fontSize = 14;
    this.detailSub.color = '#8b93a5';
    this.detailSub.isPointerBlocker = false;
    this.pin(this.detailSub, 0, 0, 260, 20);
    subRow.addControl(this.detailSub);
    this.detailRoleLbl = new TextBlock('detailRole', '');
    this.detailRoleLbl.fontSize = 12;
    this.detailRoleLbl.color = '#cbd5e1';
    this.detailRoleLbl.isPointerBlocker = false;
    this.detailRoleLbl.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    this.detailRoleLbl.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    this.pin(this.detailRoleLbl, 260, 0, 172, 20);
    subRow.addControl(this.detailRoleLbl);

    // ---- divider ----
    const div1 = new Rectangle('detailDiv1');
    div1.background = '#2a3a55';
    this.pin(div1, 24, 86, 432, 2);
    this.detail.addControl(div1);

    // ---- stat bars ----
    let y = 102;
    const statDefs: { key: string; label: string }[] = [
      { key: 'damage', label: 'DMG' },
      { key: 'range', label: 'RANGE' },
      { key: 'rate', label: 'RATE' },
      { key: 'stability', label: 'STABILITY' }
    ];
    for (const s of statDefs) {
      const lbl = new TextBlock(`detailStat_${s.key}`, s.label);
      lbl.fontSize = 13;
      lbl.color = '#8b93a5';
      lbl.isPointerBlocker = false;
      this.pin(lbl, 24, y + 3, 120, 16);
      this.detail.addControl(lbl);

      const track = new Rectangle(`detailBarTrack_${s.key}`);
      track.background = 'rgba(255,255,255,0.08)';
      this.pin(track, 150, y, 220, 16);
      this.detail.addControl(track);
      const fill = new Rectangle(`detailBarFill_${s.key}`);
      fill.background = 'rgba(255,255,255,0.75)';
      this.pin(fill, 0, 0, 10, 16);
      track.addControl(fill);
      this.detailBars.set(s.key, fill);

      const cap = new Rectangle(`detailBarCap_${s.key}`);
      cap.background = '#e8c14a';
      this.pin(cap, 180, 0, 6, 16);
      track.addControl(cap);
      this.detailBarCaps.set(s.key, cap);

      const val = new TextBlock(`detailBarVal_${s.key}`, '');
      val.fontSize = 15;
      val.color = '#ffffff';
      val.isPointerBlocker = false;
      val.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
      val.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
      this.pin(val, 380, y, 80, 16);
      this.detail.addControl(val);
      this.detailValues.set(s.key, val);
      y += 34;
    }

    // ---- plain stats row ----
    const plainRow = new Container('detailPlainRow');
    this.pin(plainRow, 24, y + 2, 432, 22);
    this.detail.addControl(plainRow);
    for (const key of ['fireRate', 'rangeM']) {
      const t = new TextBlock(`detailPlain_${key}`, '');
      t.fontSize = 13;
      t.color = '#cfd6e4';
      t.isPointerBlocker = false;
      t.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
      t.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
      this.pin(t, key === 'fireRate' ? 0 : 230, 0, 200, 22);
      plainRow.addControl(t);
      this.detailPlain.set(key, t);
    }

    // ---- flavor text ----
    this.detailFlavor = new TextBlock('detailFlavor', '');
    this.detailFlavor.fontSize = 13;
    this.detailFlavor.color = '#9d94b5';
    this.detailFlavor.textWrapping = true;
    this.pin(this.detailFlavor, 24, y + 34, 432, 90);
    this.detail.addControl(this.detailFlavor);

    // ---- action zone (equip/remove buttons or the stash picker) ----
    this.detailActions = new Container('detailActions');
    this.pin(this.detailActions, 24, 560, 432, 230);
    this.detail.addControl(this.detailActions);
  }

  // ============================ DETAIL LOGIC ============================
  /** Show the detail panel for a role slot (-1 = equipped, 0..3 = stash). */
  showDetail(role: WeaponRole, slot: number): void {
    this.detailRoleId = role;
    this.detailSlot = slot;
    this.detailVisible = true;
    this.detail.isVisible = true;
    this.detailOuter.isVisible = true;

    const rack = this.profile.loadout[role];
    const isEquipped = slot === -1;
    const id = isEquipped ? rack.equipped : rack.stash[slot];
    const w = id ? WEAPONS[id] : undefined;
    const slotName = isEquipped ? 'EQUIPPED' : `STASH ${slot + 1}`;

    this.detailRoleLbl.text = `${role.toUpperCase()} · ${slotName}`;
    this.detailRoleLbl.color = ROLE_COLORS[role];

    if (!w) {
      this.detailName.text = `PICK ${role.toUpperCase()}`;
      this.detailPower.text = '';
      this.detailSub.text = '— empty slot —';
      this.detailBars.forEach((fill) => (fill.widthInPixels = 0));
      this.detailBarCaps.forEach((cap) => (cap.isVisible = false));
      this.detailPlain.get('fireRate')!.text = '';
      this.detailPlain.get('rangeM')!.text = '';
      this.detailFlavor.text =
        'Empty slot. Choose a weapon from below — it moves here. Weapons already placed in another slot are not listed.';
      this.buildPicker(role);
      return;
    }

    this.detailName.text = w.displayName;
    this.detailPower.text = String(weaponPower(w));
    this.detailSub.text = `weapon · ${w.model}`;

    const spread = w.spread ?? 0.002;
    const bars: Record<string, { n: number; v: number }> = {
      damage: { n: w.damage, v: Math.min(1, w.damage / 100) },
      range: { n: w.range, v: Math.min(1, w.range / 250) },
      rate: { n: w.fireRate, v: Math.min(1, w.fireRate / 12) },
      stability: { n: Math.round((1 - spread / 0.012) * 100), v: Math.min(1, Math.max(0, 1 - spread / 0.012)) }
    };
    for (const [k, b] of Object.entries(bars)) {
      const fill = this.detailBars.get(k);
      const cap = this.detailBarCaps.get(k);
      const val = this.detailValues.get(k);
      const px = Math.round(220 * b.v);
      if (fill) fill.widthInPixels = px;
      if (cap) { cap.isVisible = true; cap.leftInPixels = px - 3; }
      if (val) val.text = String(b.n);
    }
    this.detailPlain.get('fireRate')!.text = `${w.fireRate} rps`;
    this.detailPlain.get('rangeM')!.text = `${w.range} m`;
    this.detailFlavor.text = w.description;

    this.buildActions(role, slot);
  }

  hideDetail(): void {
    this.detailVisible = false;
    this.detail.isVisible = false;
    this.detailOuter.isVisible = false;
    this.detailRoleId = null;
    this.detailSlot = -1;
  }

  /** v8 Container has no removeAllControls — clear one at a time. */
  private clearActions(): void {
    while (this.detailActions.children.length > 0) {
      this.detailActions.removeControl(this.detailActions.children[0]);
    }
  }

  /** Equip / remove actions for an OCCUPIED slot (incl. the equipped one). */
  private buildActions(role: WeaponRole, slot: number): void {
    this.clearActions();
    const rack = this.profile.loadout[role];
    const id = slot === -1 ? rack.equipped : rack.stash[slot];
    if (!id) { this.buildPicker(role); return; }

    if (slot === -1) {
      const hint = new TextBlock('actHint', 'This is the live weapon for its role — switch to it with the weapon keys in game.');
      hint.fontSize = 12;
      hint.color = '#8b93a5';
      hint.isPointerBlocker = false;
      hint.textWrapping = true;
      this.pin(hint, 0, 0, 432, 36);
      this.detailActions.addControl(hint);
      return;
    }

    const eq = this.makeActionButton(`actEquip_${role}`, 'EQUIP', 0, 60, 200, 48, '#39c2ff', '#06121c');
    eq.onPointerClickObservable.add(() => {
      const cur = rack.equipped;
      rack.equipped = id;
      rack.stash[slot] = cur;
      this.refresh();
      this.showDetail(role, slot);
      this.callbacks.onChange(true);
    });
    this.detailActions.addControl(eq);

    const rm = this.makeActionButton(`actRemove_${role}`, 'REMOVE', 216, 60, 200, 48, '#141e30', '#ff8080');
    rm.onPointerClickObservable.add(() => {
      rack.stash[slot] = null;
      this.refresh();
      this.hideDetail();
      this.callbacks.onChange(false);
    });
    this.detailActions.addControl(rm);
  }

  /** Weapon picker for an EMPTY stash slot: every unplaced weapon of the role. */
  private buildPicker(role: WeaponRole): void {
    this.clearActions();
    const used = new Set<string>();
    for (const r of WEAPON_ROLES) {
      const rack = this.profile.loadout[r];
      used.add(rack.equipped);
      rack.stash.forEach((id) => { if (id) used.add(id); });
    }

    const hint = new TextBlock('pickHint', 'Available for this role:');
    hint.fontSize = 12;
    hint.color = '#8b93a5';
    hint.isPointerBlocker = false;
    this.pin(hint, 0, 0, 432, 20);
    this.detailActions.addControl(hint);

    let n = 0;
    for (const w of weaponsByRole(role)) {
      if (used.has(w.id)) continue;
      const x = (n % 2) * 220;
      const y = 28 + Math.floor(n / 2) * 62;
      n++;
      const card = new Rectangle(`pick_${w.id}`);
      card.background = '#101826f2';
      this.pin(card, x, y, 212, 54);
      this.detailActions.addControl(card);
      const nm = new TextBlock(`pickNm_${w.id}`, w.displayName);
      nm.fontSize = 13;
      nm.color = '#f2f5fa';
      nm.isPointerBlocker = false;
      this.pin(nm, 10, 8, 192, 18);
      card.addControl(nm);
      const pw = new TextBlock(`pickPw_${w.id}`, `PWR ${weaponPower(w)}`);
      pw.fontSize = 11;
      pw.color = '#8b93a5';
      pw.isPointerBlocker = false;
      this.pin(pw, 10, 28, 192, 16);
      card.addControl(pw);

      card.onPointerClickObservable.add(() => {
        const rack = this.profile.loadout[role];
        rack.stash[this.detailSlot] = w.id;
        this.refresh();
        this.showDetail(role, this.detailSlot);
        this.callbacks.onChange(false);
      });
    }
    if (n === 0) {
      const none = new TextBlock('pickNone', 'Every weapon of this role is already placed.');
      none.fontSize = 12;
      none.color = '#5a6478';
      none.isPointerBlocker = false;
      this.pin(none, 0, 28, 432, 20);
      this.detailActions.addControl(none);
    }
  }

  private makeActionButton(
    name: string, label: string,
    x: number, y: number, w: number, h: number,
    bg: string, fg: string
  ): Rectangle {
    const b = this.makeBox(name, x, y, w, h, bg, bg);
    const t = new TextBlock(name + 'T', label);
    t.fontSize = 18;
    t.color = fg;
    t.isPointerBlocker = false;
    t.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    t.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    t.leftInPixels = 0;
    t.topInPixels = h / 2 - 10;
    b.inner.addControl(t);
    return b.outer;
  }

  // ============================ REFRESH / UPDATE ============================
  /** Re-read the loadout into every cell + the top chrome. */
  refresh(): void {
    this.nameText.text =
      `${this.profile.name || 'FELIX'}${this.profile.name ? ' #0001' : ''}`;
    const cls = CLASSES[this.profile.classId];
    let total = cls.stats.maxHp;
    for (const role of WEAPON_ROLES) {
      const w = WEAPONS[this.profile.loadout[role].equipped];
      if (w) total += weaponPower(w);
    }
    this.powerValue.text = String(total);

    // leveling/loot line (task 11): the profile owns level + banked skill
    // points; the item count comes from the inventory's shared key
    let itemCount = 0;
    try {
      const raw = localStorage.getItem('cop.inventory.v1');
      if (raw) {
        const items = JSON.parse(raw) as unknown[];
        if (Array.isArray(items)) itemCount = items.length;
      }
    } catch {
      itemCount = 0;
    }
    this.itemsText.text = `LVL ${this.profile.level} · ${this.profile.skillPoints} SKILLS · ${itemCount} ITEMS (auto-applied)`;

    for (const role of WEAPON_ROLES) {
      const rack = this.profile.loadout[role];
      const eq = WEAPONS[rack.equipped];
      this.equippedGlyphs.get(role)!.text = eq ? MODEL_GLYPH[eq.model] ?? '' : '';
      this.equippedNames.get(role)!.text = eq ? eq.displayName : '';
      (this.equippedCells.get(role) as Rectangle).background =
        eq ? '#0e1626f2' : '#080c14d9';

      for (let s = 0; s < STASH_SIZE; s++) {
        const key = `${role}:${s}`;
        const w = rack.stash[s] ? WEAPONS[rack.stash[s]!] : undefined;
        this.stashGlyphs.get(key)!.text = w ? MODEL_GLYPH[w.model] ?? '' : '';
        this.stashNames.get(key)!.text = w ? w.displayName : '';
        (this.stashCells.get(key) as Rectangle).background =
          w ? '#101a2cef' : '#080c14a6';
      }
    }
    if (this.detailVisible && this.detailRoleId) {
      const role = this.detailRoleId;
      const slot = this.detailSlot;
      this.showDetail(role, slot);
    }
  }

  /** Per-frame: keep the hint label in sync with the live keybinds. */
  update(_dt: number): void {
    this.lastI = false;
    const bind = this.keybinds.getBinding('inventory');
    const key = bind && bind.keys.length > 0 ? keyLabel(bind.keys[0]) : 'I';
    this.escHint.text = `ESC / ${key} to close`;
  }

  open(): void {
    this.root.isVisible = true;
    this.veil.isVisible = true;
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeydown, true);
    this.veil.dispose();
    this.root.dispose();
  }
}