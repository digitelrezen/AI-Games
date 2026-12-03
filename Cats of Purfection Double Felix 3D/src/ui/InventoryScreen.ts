/**
 * Player inventory screen (opens on the `inventory` keybind, default I;
 * user spec 2026-12-03: "press I should open to something like [the
 * Destiny character screen]").
 *
 * LAYOUT (2026-12-03 rework, user spec: "5 box on each side and 3 across
 * the bottom and each of those should hold 9 things" — weapons 3 types +
 * 2 alts like nades on the left, armor on the right, more storage bottom):
 *
 *   ┌──────────────────────────────────────────────────────────────┐
 *   │   POWER 1234                       FELIX #ABCD     COP v9.7  │
 *   │  ┌ LEFT (weapons) ──────────┐  [avatar]  ┌ RIGHT (armor) ──┐ │
 *   │  │ PRIMARY  [3×3 slots]     │           │  HEAD [3×3]     │ │
 *   │  │ SPECIAL  [3×3 slots]     │  (orbit)  │  ARMS [3×3]     │ │
 *   │  │ HEAVY    [3×3 slots]     │           │ CHEST [3×3]     │ │
 *   │  │ NADES    [3×3 dimmed]    │           │  LEGS [3×3]     │ │
 *   │  │ MELEE    [3×3, 1 live]   │           │ CLOAK [3×3]     │ │
 *   │  └──────────────────────────┘           └─────────────────┘ │
 *   │   ┌ STORAGE 1 ─────────┐ ┌ STORAGE 2 ─────────┐ ┌ STORAGE 3 ┐│
 *   │   │   3×3 live slots   │ │   3×3 live slots   │ │ 3×3 live  ││
 *   │   └────────────────────┘ └────────────────────┘ └───────────┘│
 *   └──────────────────────────────────────────────────────────────┘
 *
 *   - left  = the 3 weapon roles (each box = the EQUIPPED slot in cell 0
 *     + 8 STASH slots — "each of those should hold 9 things"), then the
 *     two ALT boxes: NADES (dimmed — the Q-grenade module is task 15)
 *     and MELEE (cell 0 = the live FIST PUNCH, the rest dimmed).
 *   - right = armor boxes HEAD / ARMS / CHEST / LEGS / CLOAK, 3×3 each —
 *     dimmed placeholders; the armor module lands in a later task.
 *   - bottom = 3 STORAGE boxes (3×3 live slots = 27 bag cells): picked-up
 *     loot items (auto-applied stat mods) fill these in order; clicking
 *     one shows the item in the detail panel.
 *   - detail panel (overlays the right side when open): weapon stats
 *     (equipped/stash/picker, unchanged) + item mode + melee mode.
 *   - avatar dead-centre via PlayerController `previewFrame='center'`.
 *
 * DATA: weapon slots mutate the LIVE `profile.loadout` in place (rack
 * form, 8-slot stashes) and report through `callbacks.onChange`; loot
 * items are read from the Game's Inventory (or its localStorage key as a
 * fallback) — items stay AUTO-APPLIED (no equip slots yet).
 *
 * v8/v9 LAYOUT RULES (learned 2026-12-03 — read before adding controls):
 *   * v8's DEFAULT alignment is CENTER and the RIGHT/CENTER formulas can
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
import { CLASSES, WEAPONS, weaponsByRole, GameConfig } from '../game/GameConfig';
import { WeaponDef, WeaponRole, WEAPON_ROLES, STASH_SIZE } from '../weapons/WeaponTypes';
import type { Inventory } from '../systems/Inventory';
import { RARITY_COLORS, type ItemData } from '../loot/LootTable';

const INVENTORY_KEY = 'cop.inventory.v1';

interface InventoryCallbacks {
  /** I / Escape (and the close hint) — Game closes the screen. */
  onClose: () => void;
  /** A loadout slot changed. equippedChanged=true → re-equip weapons. */
  onChange: (equippedChanged: boolean) => void;
}

/** Armor boxes (right column, user spec 2026-12-03) — the armor module
 *  lands in a later task; the 3×3 layout is in place and dimmed. */
const ARMOR_ROWS = ['HEAD', 'ARMS', 'CHEST', 'LEGS', 'CLOAK'];

/** The two alt boxes under the weapon roles (user: "two alts like nades
 *  and something"). Nades wait on the Q-grenade module (task 15); the
 *  melee box carries the live punch. */
const ALT_ROWS: { label: string; color: string; kind: 'nades' | 'melee' }[] = [
  { label: 'NADES', color: '#c96f4a', kind: 'nades' },
  { label: 'MELEE', color: '#d6a35f', kind: 'melee' }
];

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
  launcher: '⬢',
  mg: '▦'
};

/** Pretty labels for stat-mod keys on loot items. */
const MOD_PRETTY: Record<string, string> = {
  maxHp: 'MAX HP',
  walkSpeed: 'WALK SPD',
  sprintSpeed: 'SPRINT SPD',
  jumpVelocity: 'JUMP',
  fireRate: 'FIRE RATE',
  damage: 'DMG',
  regenRate: 'REGEN'
};

/** Placeholder power number (real power scoring lands with the stats
 * rework): damage + reach + rate, tuned so the roster reads
 * launcher > pistol ≈ staff > smg. */
export function weaponPower(w: WeaponDef): number {
  return Math.round(w.damage + w.range * 0.5 + w.fireRate * 5);
}

/** Item "power" for the detail readout: the sum of its mod magnitudes. */
export function itemPower(item: ItemData): number {
  let total = 0;
  for (const v of Object.values(item.mods)) total += Math.abs(v);
  return Math.round(total);
}

interface GridBox {
  label: TextBlock;
  cells: Rectangle[];
  texts: TextBlock[];
}

export class InventoryScreen {
  private texture: AdvancedDynamicTexture;
  private profile: PlayerProfile;
  private keybinds: Keybinds;
  private callbacks: InventoryCallbacks;
  /** The live inventory (Game-owned); null → the localStorage fallback. */
  private inventory: Inventory | null;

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

  private leftCol!: Container;
  private rightCol!: Container;
  private leftNote!: TextBlock;
  private rightNote!: TextBlock;

  // weapon rack cells (3 roles × 9: cell 0 = equipped, 1..8 = stash 0..7)
  private rackBoxes = new Map<WeaponRole, GridBox>();
  private altBoxes = new Map<string, GridBox>();   // 'nades' | 'melee'
  private armorBoxes = new Map<number, GridBox>(); // ARMOR_ROWS index
  private storageBoxes = new Map<number, GridBox>(); // 3 bottom boxes

  private detailOuter!: Rectangle;
  private detail!: Container;
  private detailPower!: TextBlock;
  private detailName!: TextBlock;
  private detailSub!: TextBlock;
  private detailRoleLbl!: TextBlock;
  /** Every bar/track/label of the weapon stat display — shown only in
   *  weapon mode (hidden for item/melee details). */
  private detailBarAll: Control[] = [];
  private detailBars = new Map<string, Rectangle>();
  private detailBarCaps = new Map<string, Rectangle>();
  private detailValues = new Map<string, TextBlock>();
  private detailPlain = new Map<string, TextBlock>();
  /** Mod rows for item/melee mode (fills the bar zone). */
  private detailModRows!: Container;
  private detailFlavor!: TextBlock;
  private detailActions!: Container;
  private detailVisible = false;
  private detailMode: 'weapon' | 'item' | 'melee' = 'weapon';
  private detailRoleId: WeaponRole | null = null;
  private detailSlot = -1;
  private detailItem: ItemData | null = null;
  private detailStorageBox = 0;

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
    callbacks: InventoryCallbacks,
    inventory?: Inventory
  ) {
    this.texture = texture;
    this.profile = profile;
    this.keybinds = keybinds;
    this.callbacks = callbacks;
    this.inventory = inventory ?? null;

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
    this.buildWeaponColumn();
    this.buildArmorColumn();
    this.buildStorageRow();
    this.buildDetail();

    this.escHint = new TextBlock('escHint', '');
    this.escHint.fontSize = 11;
    this.escHint.color = '#4a5568';
    this.escHint.isPointerBlocker = false;
    this.escHint.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    this.escHint.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    this.pin(this.escHint, 570, 782, 300, 24);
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

  /**
   * One inventory BOX: a framed panel with a label and a 3×3 grid of 9
   * slots (the user's "each of those should hold 9 things"). `big` = the
   * roomier bottom-row geometry. Each cell carries one centered text
   * (default: a dim dot for empty cells — callers re-fill it).
   */
  private buildGridBox(
    parent: Container, name: string,
    x: number, y: number, w: number, h: number,
    label: string, labelColor: string, big: boolean
  ): GridBox {
    const box = this.makeBox(name, x, y, w, h, '#0a101873', '#22304a');
    parent.addControl(box.outer);

    const lbl = new TextBlock(name + 'Lbl', label);
    lbl.fontSize = big ? 12 : 11;
    lbl.color = labelColor;
    lbl.isPointerBlocker = false;
    this.pin(lbl, 8, 2, w - 16, big ? 15 : 14);
    box.inner.addControl(lbl);

    const cells: Rectangle[] = [];
    const texts: TextBlock[] = [];
    // side boxes: 119×19 cells; bottom boxes: 141×51 cells
    const cellW = big ? 141 : 119;
    const cellH = big ? 51 : 19;
    const gapX = big ? 4 : 3;
    const gapY = big ? 4 : 3;
    const ox = big ? 10 : 8;
    const oy = big ? 20 : 18;
    for (let i = 0; i < 9; i++) {
      const col = i % 3;
      const row = Math.floor(i / 3);
      const cell = new Rectangle(`${name}_c${i}`);
      cell.background = '#080c14d9';
      this.pin(cell, ox + col * (cellW + gapX), oy + row * (cellH + gapY), cellW, cellH);
      box.inner.addControl(cell);
      cells.push(cell);

      const t = new TextBlock(`${name}_t${i}`, '·');
      t.fontSize = big ? 16 : 12;
      t.color = '#39435a';
      t.isPointerBlocker = false;
      t.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
      t.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
      this.pin(t, 0, 0, cellW, cellH);
      cell.addControl(t);
      texts.push(t);
    }
    return { label: lbl, cells, texts };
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

  // ============================ LEFT COLUMN (5 weapon boxes) ============================
  private buildWeaponColumn(): void {
    this.leftCol = new Container('invLeftCol');
    this.pin(this.leftCol, 30, 116, 380, 470);
    this.root.addControl(this.leftCol);

    // 3 weapon roles: cell 0 = EQUIPPED, cells 1..8 = the 8-slot stash
    for (let i = 0; i < WEAPON_ROLES.length; i++) {
      const role = WEAPON_ROLES[i];
      const box = this.buildGridBox(
        this.leftCol, `invBox_${role}`, 0, i * 92, 380, 88,
        role.toUpperCase(), ROLE_COLORS[role], false
      );
      this.rackBoxes.set(role, box);

      // equipped cell (cell 0) — brighter fill
      box.cells[0].background = '#0e1626f2';
      box.cells[0].onPointerClickObservable.add(() => this.showDetail(role, -1));
      for (let s = 0; s < STASH_SIZE; s++) {
        const cell = box.cells[1 + s];
        cell.onPointerClickObservable.add(() => this.showDetail(role, s));
      }
    }

    // 2 alt boxes (user: "two alts like nades and something")
    for (let i = 0; i < ALT_ROWS.length; i++) {
      const alt = ALT_ROWS[i];
      const box = this.buildGridBox(
        this.leftCol, `invBox_${alt.kind}`, 0, (WEAPON_ROLES.length + i) * 92, 380, 88,
        alt.label, alt.color, false
      );
      this.altBoxes.set(alt.kind, box);
      if (alt.kind === 'melee') {
        // cell 0 = the live FIST PUNCH (Game-owned, fires from 9 / V)
        box.cells[0].background = '#101a2cef';
        box.cells[0].onPointerClickObservable.add(() => this.showMeleeDetail());
      }
      // nades cells stay dimmed — the module is task 15
    }

    this.leftNote = new TextBlock('invLeftNote', 'NADES land with the Q-grenade module (task 15)');
    this.leftNote.fontSize = 10;
    this.leftNote.color = '#4a5568';
    this.leftNote.isPointerBlocker = false;
    this.pin(this.leftNote, 0, 460, 380, 12);
    this.leftCol.addControl(this.leftNote);
  }

  // ============================ RIGHT COLUMN (5 armor boxes) ============================
  private buildArmorColumn(): void {
    this.rightCol = new Container('invRightCol');
    this.pin(this.rightCol, 1030, 116, 380, 470);
    this.root.addControl(this.rightCol);

    ARMOR_ROWS.forEach((label, i) => {
      const box = this.buildGridBox(
        this.rightCol, `invArmorBox_${i}`, 0, i * 92, 380, 88,
        label, '#5a6478', false
      );
      this.armorBoxes.set(i, box);
      // all 9 cells dimmed — the armor module is a later task
    });

    this.rightNote = new TextBlock('invRightNote', 'ARMOR — module lands later (3×9 slots in place)');
    this.rightNote.fontSize = 10;
    this.rightNote.color = '#4a5568';
    this.rightNote.isPointerBlocker = false;
    this.pin(this.rightNote, 0, 460, 380, 12);
    this.rightCol.addControl(this.rightNote);
  }

  // ============================ BOTTOM ROW (3 storage boxes) ============================
  private buildStorageRow(): void {
    const boxW = 452;
    const gap = 12;
    const total = 3 * boxW + 2 * gap;
    let x = Math.round((1440 - total) / 2);
    for (let b = 0; b < 3; b++) {
      const box = this.buildGridBox(
        this.root, `invStorage_${b}`, x, 588, boxW, 188,
        `STORAGE ${b + 1}`, '#8b93a5', true
      );
      this.storageBoxes.set(b, box);
      box.cells.forEach((cell, i) => {
        const idx = b * 9 + i; // absolute slot 0..26
        cell.onPointerClickObservable.add(() => {
          const item = this.storageItems()[idx];
          if (item) this.showItemDetail(item, b);
        });
      });
      x += boxW + gap;
    }
  }

  /** The bag contents, newest-free: the live Inventory when the Game
   *  passed one, else the shared localStorage key (same shape). */
  private storageItems(): ItemData[] {
    if (this.inventory) return this.inventory.items;
    try {
      const raw = localStorage.getItem(INVENTORY_KEY);
      if (raw) {
        const items = JSON.parse(raw) as ItemData[];
        if (Array.isArray(items)) {
          return items.filter((i) => i && i.name && i.mods);
        }
      }
    } catch {
      // storage unavailable — empty bag
    }
    return [];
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
    this.detailRoleLbl.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    this.detailRoleLbl.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    this.pin(this.detailRoleLbl, 260, 0, 172, 20);
    subRow.addControl(this.detailRoleLbl);

    // ---- divider ----
    const div1 = new Rectangle('detailDiv1');
    div1.background = '#2a3a55';
    this.pin(div1, 24, 86, 432, 2);
    this.detail.addControl(div1);

    // ---- stat bars (weapon mode only) ----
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
      this.detailBarAll.push(lbl);

      const track = new Rectangle(`detailBarTrack_${s.key}`);
      track.background = 'rgba(255,255,255,0.08)';
      this.pin(track, 150, y, 220, 16);
      this.detail.addControl(track);
      this.detailBarAll.push(track);
      const fill = new Rectangle(`detailBarFill_${s.key}`);
      fill.background = 'rgba(255,255,255,0.75)';
      this.pin(fill, 0, 0, 10, 16);
      track.addControl(fill);
      this.detailBars.set(s.key, fill);
      this.detailBarAll.push(fill);

      const cap = new Rectangle(`detailBarCap_${s.key}`);
      cap.background = '#e8c14a';
      this.pin(cap, 180, 0, 6, 16);
      track.addControl(cap);
      this.detailBarCaps.set(s.key, cap);
      this.detailBarAll.push(cap);

      const val = new TextBlock(`detailBarVal_${s.key}`, '');
      val.fontSize = 15;
      val.color = '#ffffff';
      val.isPointerBlocker = false;
      val.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
      val.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
      this.pin(val, 380, y, 80, 16);
      this.detail.addControl(val);
      this.detailValues.set(s.key, val);
      this.detailBarAll.push(val);
      y += 34;
    }

    // ---- plain stats row (weapon mode only) ----
    const plainRow = new Container('detailPlainRow');
    this.pin(plainRow, 24, y + 2, 432, 22);
    this.detail.addControl(plainRow);
    this.detailBarAll.push(plainRow);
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
      this.detailBarAll.push(t);
    }

    // ---- mod rows (item / melee mode — fills the bar zone) ----
    this.detailModRows = new Container('detailModRows');
    this.pin(this.detailModRows, 24, 102, 432, 160);
    this.detail.addControl(this.detailModRows);
    this.detailModRows.isVisible = false;

    // ---- flavor text ----
    this.detailFlavor = new TextBlock('detailFlavor', '');
    this.detailFlavor.fontSize = 13;
    this.detailFlavor.color = '#9d94b5';
    this.detailFlavor.textWrapping = true;
    this.pin(this.detailFlavor, 24, 272, 432, 90);
    this.detail.addControl(this.detailFlavor);

    // ---- action zone (equip/remove buttons or the stash picker) ----
    this.detailActions = new Container('detailActions');
    this.pin(this.detailActions, 24, 560, 432, 230);
    this.detail.addControl(this.detailActions);
  }

  // ============================ DETAIL LOGIC ============================
  /** Mode switch: weapon mode shows the stat bars, item/melee show mod rows. */
  private setDetailMode(mode: 'weapon' | 'item' | 'melee'): void {
    this.detailMode = mode;
    const weapon = mode === 'weapon';
    for (const c of this.detailBarAll) c.isVisible = weapon;
    this.detailModRows.isVisible = !weapon;
  }

  /** Show the detail panel for a role slot (-1 = equipped, 0..7 = stash). */
  showDetail(role: WeaponRole, slot: number): void {
    this.detailRoleId = role;
    this.detailSlot = slot;
    this.detailItem = null;
    this.detailVisible = true;
    this.detail.isVisible = true;
    this.detailOuter.isVisible = true;
    this.setDetailMode('weapon');

    const rack = this.profile.loadout[role];
    const isEquipped = slot === -1;
    const id = isEquipped ? rack.equipped : rack.stash[slot];
    const w = id ? WEAPONS[id] : undefined;
    const slotName = isEquipped ? 'EQUIPPED' : `STASH ${slot + 1}`;

    this.detailRoleLbl.text = `${role.toUpperCase()} · ${slotName}`;
    this.detailRoleLbl.color = ROLE_COLORS[role];

    if (!w) {
      this.detailName.text = `PICK ${role.toUpperCase()}`;
      this.detailName.color = '#f2f5fa';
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
    this.detailName.color = '#f2f5fa';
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

  /** Show a loot item (storage boxes): rarity-coloured name, its stat
   *  mods as rows — items stay auto-applied, there is nothing to equip. */
  showItemDetail(item: ItemData, storageBox: number): void {
    this.detailItem = item;
    this.detailStorageBox = storageBox;
    this.detailRoleId = null;
    this.detailVisible = true;
    this.detail.isVisible = true;
    this.detailOuter.isVisible = true;
    this.setDetailMode('item');

    const color = RARITY_COLORS[item.rarity];
    this.detailName.text = item.name.toUpperCase();
    this.detailName.color = color;
    this.detailPower.text = String(itemPower(item));
    this.detailSub.text = 'loot item · auto-applied';
    this.detailRoleLbl.text = `STORAGE ${storageBox + 1}`;
    this.detailRoleLbl.color = '#8b93a5';

    this.clearModRows();
    let n = 0;
    for (const [key, value] of Object.entries(item.mods)) {
      if (n >= 6) break;
      const t = new TextBlock(`modRow_${n}`, `${MOD_PRETTY[key] ?? key.toUpperCase()}  +${value}`);
      t.fontSize = 14;
      t.color = '#cfd6e4';
      t.isPointerBlocker = false;
      this.pin(t, 0, n * 26, 432, 22);
      this.detailModRows.addControl(t);
      n++;
    }
    this.detailFlavor.text =
      'Stat modifiers apply to your character automatically (looter loadout). Picked-up items live in the storage boxes — armor and weapon items move into those boxes when the armor module lands.';

    this.clearActions();
    const hint = new TextBlock('itemHint', 'Nothing to equip — this item is already applied to your stats. (Equipment slots land with the armor module.)');
    hint.fontSize = 12;
    hint.color = '#8b93a5';
    hint.isPointerBlocker = false;
    hint.textWrapping = true;
    this.pin(hint, 0, 60, 432, 60);
    this.detailActions.addControl(hint);
  }

  /** The FIST PUNCH (melee box): Game-owned, fires from the melee bind. */
  showMeleeDetail(): void {
    this.detailItem = null;
    this.detailRoleId = null;
    this.detailVisible = true;
    this.detail.isVisible = true;
    this.detailOuter.isVisible = true;
    this.setDetailMode('melee');

    const m = GameConfig.player.melee;
    this.detailName.text = 'FIST PUNCH';
    this.detailName.color = '#d6a35f';
    this.detailPower.text = String(m.damage + m.range + Math.round(m.cooldown * 10));
    this.detailSub.text = 'melee · sniper button (9) / V';
    this.detailRoleLbl.text = 'MELEE';
    this.detailRoleLbl.color = '#d6a35f';

    this.clearModRows();
    const rows: [string, string][] = [
      ['DMG', String(m.damage)],
      ['RANGE', `${m.range} m`],
      ['COOLDOWN', `${m.cooldown} s`]
    ];
    rows.forEach(([k, v], i) => {
      const t = new TextBlock(`meleeRow_${i}`, `${k}  ${v}`);
      t.fontSize = 14;
      t.color = '#cfd6e4';
      t.isPointerBlocker = false;
      this.pin(t, 0, i * 26, 432, 22);
      this.detailModRows.addControl(t);
    });
    this.detailFlavor.text =
      'The punch is bound to 9 (your iCUE sniper side-button) and V. It winds up briefly, then fires a short cone of hits in front of you — no loadout slot, no ammo.';

    this.clearActions();
    const hint = new TextBlock('meleeHint', 'Game-owned weapon — always available, fires from the melee keybind. No equip, no remove.');
    hint.fontSize = 12;
    hint.color = '#8b93a5';
    hint.isPointerBlocker = false;
    hint.textWrapping = true;
    this.pin(hint, 0, 60, 432, 60);
    this.detailActions.addControl(hint);
  }

  hideDetail(): void {
    this.detailVisible = false;
    this.detail.isVisible = false;
    this.detailOuter.isVisible = false;
    this.detailRoleId = null;
    this.detailSlot = -1;
    this.detailItem = null;
  }

  /** v8 Container has no removeAllControls — clear one at a time. */
  private clearActions(): void {
    while (this.detailActions.children.length > 0) {
      this.detailActions.removeControl(this.detailActions.children[0]);
    }
  }

  private clearModRows(): void {
    while (this.detailModRows.children.length > 0) {
      this.detailModRows.removeControl(this.detailModRows.children[0]);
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
  /** Re-read the loadout + the storage bag into every box + the top chrome. */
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
    // points; the item count is the bag size
    const bag = this.storageItems();
    this.itemsText.text = `LVL ${this.profile.level} · ${this.profile.skillPoints} SKILLS · ${bag.length} ITEMS (auto-applied)`;

    // weapon racks: cell 0 = equipped, cells 1..8 = the 8-slot stash
    for (const role of WEAPON_ROLES) {
      const rack = this.profile.loadout[role];
      const box = this.rackBoxes.get(role)!;
      const eq = WEAPONS[rack.equipped];
      box.cells[0].background = eq ? '#0e1626f2' : '#080c14d9';
      box.texts[0].text = eq ? `${MODEL_GLYPH[eq.model] ?? ''} ${eq.displayName}`.trim() : '·';
      box.texts[0].color = eq ? '#ffffff' : '#39435a';
      box.texts[0].fontSize = 9;

      for (let s = 0; s < STASH_SIZE; s++) {
        const cell = box.cells[1 + s];
        const t = box.texts[1 + s];
        const w = rack.stash[s] ? WEAPONS[rack.stash[s]!] : undefined;
        cell.background = w ? '#101a2cef' : '#080c14a6';
        t.text = w ? `${MODEL_GLYPH[w.model] ?? ''} ${w.displayName}`.trim() : '·';
        t.color = w ? '#cfd6e4' : '#39435a';
        t.fontSize = 9;
      }
    }

    // melee box: cell 0 = the live punch, the rest stay dimmed
    const melee = this.altBoxes.get('melee')!;
    melee.cells[0].background = '#101a2cef';
    melee.texts[0].text = '✊ FIST PUNCH';
    melee.texts[0].color = '#d6a35f';
    melee.texts[0].fontSize = 9;
    for (let i = 1; i < 9; i++) {
      melee.cells[i].background = '#080c14a6';
      melee.texts[i].text = '·';
      melee.texts[i].color = '#39435a';
      melee.texts[i].fontSize = 12;
    }

    // storage boxes: the bag fills 27 slots in order (9 per box)
    this.storageBoxes.forEach((box, b) => {
      for (let i = 0; i < 9; i++) {
        const idx = b * 9 + i;
        const item = bag[idx];
        const cell = box.cells[i];
        const t = box.texts[i];
        if (item) {
          const color = RARITY_COLORS[item.rarity];
          cell.background = `${color}55`;
          t.text = item.name.toUpperCase();
          t.color = color;
          t.fontSize = 10;
        } else {
          cell.background = '#080c14a6';
          t.text = '·';
          t.color = '#39435a';
          t.fontSize = 16;
        }
      }
    });

    if (this.detailVisible) {
      if (this.detailMode === 'weapon' && this.detailRoleId) {
        this.showDetail(this.detailRoleId, this.detailSlot);
      } else if (this.detailMode === 'item' && this.detailItem) {
        this.showItemDetail(this.detailItem, this.detailStorageBox);
      } else if (this.detailMode === 'melee') {
        this.showMeleeDetail();
      }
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
    this.refresh();
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeydown, true);
    this.veil.dispose();
    this.root.dispose();
  }
}
