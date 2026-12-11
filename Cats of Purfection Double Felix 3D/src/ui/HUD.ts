import { Scene, Vector3 } from '@babylonjs/core';
import { AdvancedDynamicTexture, Control, Ellipse, Rectangle, TextBlock } from '@babylonjs/gui';
import { EventBus, GameEvents } from '../events/EventBus';
import type { Actor } from '../entities/actors/Actor';

/** World positions the Game feeds the map each frame. */
export interface HudMapData {
  playerPos: Vector3;
  squad: { name: string; pos: Vector3 }[];
  enemies: { pos: Vector3 }[];
  safePos: Vector3;
  arenaCenter: Vector3;
  arenaSize: number;
}

/**
 * In-game HUD (Babylon GUI v8): crosshair, top-LEFT squad/HP rows and the
 * combined MINI-MAP + RADAR panel (user 2026-12-02), a DOWN overlay for the
 * death model, weapon name and control hints.
 *
 * MAP MODES (M key, edge-triggered by the Game):
 *  - RADAR (default, top-left): player at center, squad/enemies relative,
 *    out-of-range dots clamp to the rim.
 *  - FULL: the whole arena, absolute positions, centered large overlay.
 *  While FULL is open the Game gates player input (same pattern as the
 *  dev console).
 *
 * The old 9-lives row is GONE — death is down/revive/respawn (see Actor).
 *
 * BABYLON GUI v8 ALIGNMENT MODEL (verified 2026-12-02 — §14.6): anchor HUD
 * rows with the TEXT alignments; absolute placement uses leftInPixels/
 * topInPixels + LEFT/TOP control alignment. Map dots are placed with
 * leftInPixels/topInPixels inside the map panel.
 */
export class HUD {
  private texture: AdvancedDynamicTexture;
  private squadText: TextBlock;
  private hpText: TextBlock;
  private weaponText: TextBlock;
  private teamScore: TextBlock;
  /** PvE wave state row (task 11) — top center, same geometry as the PvP
   *  scoreboard (they never show together: waves = PvE, score = PvP). */
  private waveRow: TextBlock;
  /** Level/XP/skill-points row (task 11) — under the HP row, top-left. */
  private levelRow: TextBlock;
  /** Seconds left on an auto-hiding banner (wave/level moments). */
  private bannerTimer = 0;
  private getWeaponName: () => string;
  /** '' = hide the row (melee / magless weapon). */
  private getAmmo: () => string;

  // map panel (top-left)
  private mapPanel: Rectangle;
  private mapRing: Ellipse;
  private mapTitle: TextBlock;
  private playerMarker: TextBlock;
  private safeMarker: TextBlock;
  private squadDots: Ellipse[] = [];
  private enemyDots: Ellipse[] = [];

  // down overlay (center)
  private downTitle: TextBlock;
  private downSub: TextBlock;
  private downRevive: TextBlock;

  // reticle (2026-12-04): centre dot + four ticks; the ADS state tightens
  // the tick gap and cools the colour (display only — the controller owns
  // the aim state).
  private chDot: Rectangle;
  private chTop: Rectangle;
  private chBot: Rectangle;
  private chLeft: Rectangle;
  private chRight: Rectangle;
  /** "Mouse not captured" notice (2026-12-04, user: "i keep losing mouse
   *  focus.. i slide hold shift and then left click i get a file manager
   *  window opening" — the lock had been lost, the free-mouse click
   *  leaked to the desktop). Shown while in gameplay with input enabled
   *  but the pointer UN-locked, so the user re-captures instead of
   *  shooting into the OS. */
  private lockNotice: TextBlock;
  /** Control-hint life: seconds left visible before the 2 s fade starts.
   *  Reset by showHint() on every run start (Game.beginRun). */
  private hintTimer = 10;

  private player: Actor;
  private squadStats: () => [number, number];
  private mapData: () => HudMapData;
  mapMode: 'radar' | 'full' = 'radar';
  private reviveLine = '';
  /** UI scale factor: the HUD is designed on a 1080p baseline and scales
   *  with the render height (1440p → 1.33, clamped 1–1.5) so a 3440×1440
   *  ultrawide desktop looks right instead of tiny (project spec: any
   *  resolution). Game applies it on boot and every resize. */
  private scale = 1;

  /** 1080p-baseline pixel size → scaled. */
  private sx(px: number): number {
    return Math.round(px * this.scale);
  }

  /** Re-apply every scaled size (fonts, boxes, radar, offsets). */
  setScale(s: number): void {
    this.scale = Math.min(1.5, Math.max(1, s));
    this.applyScale();
  }

  private applyScale(): void {
    this.squadText.fontSize = this.sx(22);
    this.squadText.leftInPixels = this.sx(10);
    this.squadText.topInPixels = this.sx(8);
    this.hpText.fontSize = this.sx(18);
    this.hpText.leftInPixels = this.sx(10);
    this.hpText.topInPixels = this.sx(36);
    this.mapTitle.fontSize = this.sx(13);
    this.mapTitle.leftInPixels = this.sx(8);
    this.mapTitle.topInPixels = this.sx(6);
    this.mapPanel.thickness = this.sx(2);
    this.mapRing.thickness = this.sx(1.5);
    this.applyMapSize();
    for (const d of [...this.squadDots, ...this.enemyDots]) {
      d.widthInPixels = this.sx(7);
      d.heightInPixels = this.sx(7);
    }
    for (const m of [this.playerMarker, this.safeMarker]) {
      m.fontSize = this.sx(18);
      m.widthInPixels = this.sx(18);
      m.heightInPixels = this.sx(18);
    }
    this.downTitle.fontSize = this.sx(46);
    this.downTitle.topInPixels = this.sx(8);
    this.downSub.fontSize = this.sx(20);
    this.downSub.topInPixels = this.sx(58);
    this.downRevive.fontSize = this.sx(17);
    this.downRevive.topInPixels = this.sx(88);
    this.teamScore.fontSize = this.sx(24);
    this.teamScore.heightInPixels = this.sx(28);
    this.teamScore.topInPixels = this.sx(8);
    this.waveRow.fontSize = this.sx(24);
    this.waveRow.heightInPixels = this.sx(28);
    this.waveRow.topInPixels = this.sx(8);
    this.levelRow.fontSize = this.sx(14);
    this.levelRow.leftInPixels = this.sx(10);
    this.levelRow.topInPixels = this.sx(62);
    this.weaponText.fontSize = this.sx(20);
    this.weaponText.widthInPixels = this.sx(320);
    this.weaponText.heightInPixels = this.sx(28);
    const hint = this.texture.getControlByName('hint') as TextBlock;
    if (hint) hint.fontSize = this.sx(14);
    this.lockNotice.fontSize = this.sx(18);
    this.lockNotice.topInPixels = -this.sx(90);
    // reticle geometry (base 1080p values, scaled like everything else)
    const ret = [
      [this.chDot, 0, 0, 3, 3],
      [this.chTop, 0, -19, 2, 10],
      [this.chBot, 0, 19, 2, 10],
      [this.chLeft, -19, 0, 10, 2],
      [this.chRight, 19, 0, 10, 2]
    ] as [Rectangle, number, number, number, number][];
    for (const [c, dx, dy, w, h] of ret) {
      c.leftInPixels = this.sx(dx);
      c.topInPixels = this.sx(dy);
      c.widthInPixels = this.sx(w);
      c.heightInPixels = this.sx(h);
    }
  }

  /** (Re)show the control hint — Game calls it on every run start so a
   *  fresh run re-teaches the controls, then it fades out on its own. */
  showHint(): void {
    this.hintTimer = 10;
    const hint = this.texture.getControlByName('hint') as TextBlock;
    if (hint) {
      hint.isVisible = true;
      hint.color = '#ffffff88';
    }
  }

  /** Immediately hide the control hint (debug maps that don't need it). */
  hideHint(): void {
    this.hintTimer = 0;
    const hint = this.texture.getControlByName('hint') as TextBlock;
    if (hint) hint.isVisible = false;
  }

  /**
   * @param mapData world positions (Game provides; empty-safe before the run)
   */
  constructor(
    scene: Scene,
    canvas: HTMLCanvasElement,
    eventBus: EventBus,
    getWeaponName: () => string,
    getAmmo: () => string,
    player: Actor,
    squadStats: () => [number, number],
    mapData: () => HudMapData
  ) {
    this.getWeaponName = getWeaponName;
    this.getAmmo = getAmmo;
    this.player = player;
    this.squadStats = squadStats;
    this.mapData = mapData;

    this.texture = AdvancedDynamicTexture.CreateFullscreenUI('hud', undefined, scene);

    // ---- top-left rows -------------------------------------------------
    this.squadText = this.row('squad', 10, 8, 22, '#ffd166');
    this.hpText = this.row('hp', 10, 36, 18, '#9ef0ff');
    // leveling row (task 11): LVL / XP / skill points — the map panel moved
    // down 64 -> 82 to make room (third top-left row)
    this.levelRow = this.row('level', 10, 62, 14, '#c4b5fd');

    // ---- mini-map + radar panel (top-left, under the rows) --------------
    // v8: Container has `background`; the border is `color` + `thickness`.
    this.mapPanel = new Rectangle('mapPanel');
    this.mapPanel.background = 'rgba(8, 12, 18, 0.78)';
    this.mapPanel.color = '#3a4a5a';
    this.mapPanel.thickness = 2;
    this.mapPanel.isPointerBlocker = false;

    this.mapRing = new Ellipse('mapRing');
    this.mapRing.thickness = 1.5;
    this.mapRing.color = '#3a4a5a';
    this.mapRing.background = '';
    this.mapRing.isPointerBlocker = false;
    this.mapPanel.addControl(this.mapRing);

    this.mapTitle = this.row('mapTitle', 8, 6, 13, '#8fa3b8', this.mapPanel);
    this.applyMapSize(); // sizes panel + ring — all children must exist first
    this.texture.addControl(this.mapPanel);

    this.playerMarker = this.marker('you', '▲', '#ffffff');
    this.safeMarker = this.marker('safe', '⌂', '#4ade80');

    // dot pools
    for (let i = 0; i < 8; i++) this.squadDots.push(this.dot(`squadDot${i}`, '#22d3ee'));
    for (let i = 0; i < 10; i++) this.enemyDots.push(this.dot(`enemyDot${i}`, '#f87171'));

    // ---- center down overlay --------------------------------------------
    this.downTitle = this.centerRow('downTitle', 'DOWN', 46, '#ff5252', 8);
    this.downSub = this.centerRow('downSub', '', 20, '#ffffffcc', 58);
    this.downRevive = this.centerRow('downRevive', '', 17, '#22d3ee', 88);
    for (const c of [this.downTitle, this.downSub, this.downRevive]) {
      c.isVisible = false;
      c.isPointerBlocker = false;
      this.texture.addControl(c);
    }

    // ---- bottom rows -----------------------------------------------------
    this.weaponText = new TextBlock('weapon', '');
    this.weaponText.fontSize = 20;
    this.weaponText.color = '#9ef0ff';
    // fixed box anchored bottom-right; text right-aligned INSIDE the box
    // (no vertical text alignment — that double-offsets the box in v8)
    this.weaponText.widthInPixels = 320;
    this.weaponText.heightInPixels = 28;
    this.weaponText.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
    this.weaponText.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
    this.weaponText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
    this.weaponText.isPointerBlocker = false;
    this.texture.addControl(this.weaponText);

    // Control hint (2026-12-04 rework — the old permanent wall of
    // "|" separators read as ugly center-screen text in playtest). Now a
    // short, quiet strip that shows at the start of a run and fades out
    // on its own (the full list stays one Esc away in the KEYBINDS page).
    const hint = new TextBlock(
      'hint',
      'WASD move · RMB aim · 1/2/3 weapons · R reload · 9 melee · C crouch · Space jump · Esc menu'
    );
    hint.fontSize = 14;
    hint.color = '#ffffff88';
    hint.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    hint.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
    hint.isPointerBlocker = false;
    this.texture.addControl(hint);

    // "mouse not captured" notice — sits above the reticle, amber so it
    // reads as a warning, dead-quiet when the lock is held (update()).
    this.lockNotice = new TextBlock(
      'lockNotice',
      'MOUSE NOT CAPTURED — CLICK TO CAPTURE'
    );
    this.lockNotice.fontSize = this.sx(18);
    this.lockNotice.color = '#ffd166';
    this.lockNotice.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    this.lockNotice.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
    this.lockNotice.topInPixels = -this.sx(90); // above the reticle
    this.lockNotice.isPointerBlocker = false;
    this.lockNotice.isVisible = false;
    this.texture.addControl(this.lockNotice);

    // reticle (2026-12-04 — replaces the single "+" TextBlock; user:
    // "ADS should give you a better crosshair"): a centre dot + four
    // ticks. Hip-fire the ticks sit wide; ADS pulls them in tight and
    // cools the colour. The v8 idiom: CENTER alignment re-anchors the
    // pixel offsets from the texture CENTER, so (0,0) is dead centre and
    // ±offsets place the ticks around it.
    const tick = (name: string, dx: number, dy: number, w: number, h: number): Rectangle => {
      const c = new Rectangle(name);
      c.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
      c.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
      c.leftInPixels = dx;
      c.topInPixels = dy;
      c.widthInPixels = w;
      c.heightInPixels = h;
      c.background = '#ffffffcc';
      c.isPointerBlocker = false;
      this.texture.addControl(c);
      return c;
    };
    this.chDot = tick('chDot', 0, 0, 3, 3);
    this.chTop = tick('chTop', 0, -19, 2, 10);
    this.chBot = tick('chBot', 0, 19, 2, 10);
    this.chLeft = tick('chLeft', -19, 0, 10, 2);
    this.chRight = tick('chRight', 19, 0, 10, 2);

    // ---- events (death model + squad) ------------------------------------
    eventBus.on(GameEvents.HpChanged, (payload) => {
      const p = payload as { actor: Actor; hp: number; maxHp: number };
      if (p.actor === this.player) {
        this.hpText.text = `HP ${Math.max(0, Math.ceil(p.hp))}/${p.maxHp}`;
      }
    });
    eventBus.on(GameEvents.ActorDied, (payload) => {
      const p = payload as { actor: Actor; downed: boolean; respawnIn: number };
      if (p.actor !== this.player) return;
      if (p.downed) {
        this.reviveLine = '';
        this.downTitle.isVisible = true;
        this.downSub.isVisible = true;
        this.downRevive.isVisible = false;
      }
    });
    eventBus.on(GameEvents.ReviveStarted, (payload) => {
      const p = payload as { by: Actor; target: Actor; time: number };
      if (p.target === this.player) {
        this.reviveLine = `${p.by.name} is reviving you… ${p.time.toFixed(1)}s`;
        this.downRevive.isVisible = true;
      }
    });
    eventBus.on(GameEvents.ReviveProgress, (payload) => {
      const p = payload as { by: Actor; target: Actor; t: number };
      if (p.target === this.player) {
        this.reviveLine = `${p.by.name} is reviving you… ${p.t.toFixed(1)}s`;
        this.downRevive.isVisible = true;
      }
    });
    eventBus.on(GameEvents.ReviveComplete, (payload) => {
      const p = payload as { target: Actor };
      if (p.target === this.player) this.hideDown();
    });
    eventBus.on(GameEvents.ActorRespawned, (payload) => {
      const p = payload as { actor: Actor };
      if (p.actor === this.player) this.hideDown();
    });
    // PvP modes (task 8): banner on start/end (reuses the down overlay).
    eventBus.on(GameEvents.ModeStarted, (payload) => {
      const p = payload as { mode: string };
      this.setTeamScore(null);
      this.showBanner(p.mode.toUpperCase() === 'TDM' ? 'TEAM DEATHMATCH' : p.mode.toUpperCase(), 'first team to the score wins');
    });
    eventBus.on(GameEvents.ModeEnded, (payload) => {
      const p = payload as { mode: string; winner?: string; abandoned?: boolean };
      if (p.abandoned) this.showBanner(p.mode.toUpperCase(), 'mode stopped');
      else if (p.winner === 'draw') this.showBanner(p.mode.toUpperCase(), 'draw');
      else this.showBanner(`${(p.winner ?? '?').toUpperCase()} WINS`, p.mode);
    });
    // --- PvE waves + leveling (task 11): momentary, auto-hiding banners.
    // (The player down overlay owns the same blocks — the hide is guarded
    // in update() so a down that lands mid-banner survives.)
    eventBus.on(GameEvents.WaveStarted, (payload) => {
      const p = payload as { wave: number; total: number };
      this.showBanner(`WAVE ${p.wave}`, `${p.total} INCOMING`, 3.5);
    });
    eventBus.on(GameEvents.WaveComplete, (payload) => {
      const p = payload as { wave: number; bonusXp: number };
      this.showBanner(`WAVE ${p.wave} CLEAR`, `+${p.bonusXp} XP · next wave incoming`, 3.5);
    });
    eventBus.on(GameEvents.LevelUp, (payload) => {
      const p = payload as { level: number; skillPoints: number };
      this.showBanner(`LEVEL ${p.level}`, `${p.skillPoints} skill point${p.skillPoints === 1 ? '' : 's'} banked · your stats are up`, 3.5);
    });

    // Team scoreboard (task 8) — top center, visible while a PvP mode runs.
    // v8 quirk (verified 2026-12-03): CENTER alignment re-anchors the pixel
    // offsets from the texture CENTER, so a top row must anchor LEFT+TOP.
    // A bare leftInPixels midpoint + textHorizontalAlignment didn't center
    // the text reliably either — so the box spans the FULL texture width
    // (normalized width=1, the proven mapPanel pattern) and the text is
    // centered inside it. Top anchor stays topInPixels from the top edge.
    this.teamScore = new TextBlock('teamScore', '');
    this.teamScore.fontSize = 24;
    this.teamScore.color = '#ffd166';
    this.teamScore.width = 1; // full texture width (normalized)
    // A constrained height matters: with only width set, v8 measures the
    // box to the FULL texture height and centers the text in it (the
    // mid-screen bug). Box 780x28 + topInPixels => text on the top row.
    this.teamScore.heightInPixels = 28;
    this.teamScore.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    this.teamScore.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    this.teamScore.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    this.teamScore.leftInPixels = 0;
    this.teamScore.topInPixels = 8;
    this.teamScore.isVisible = false;
    this.teamScore.isPointerBlocker = false;
    this.texture.addControl(this.teamScore);

    // PvE wave row (task 11): same full-width box + top anchor as the
    // scoreboard (the proven §14.18 idiom — CENTER alignment re-anchors
    // pixel offsets from the texture center, so the box spans the full
    // width and the text centers inside it).
    this.waveRow = new TextBlock('waveRow', '');
    this.waveRow.fontSize = 24;
    this.waveRow.color = '#9ef0ff';
    this.waveRow.width = 1; // full texture width (normalized)
    this.waveRow.heightInPixels = 28;
    this.waveRow.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    this.waveRow.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    this.waveRow.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    this.waveRow.leftInPixels = 0;
    this.waveRow.topInPixels = 8;
    this.waveRow.isVisible = false;
    this.waveRow.isPointerBlocker = false;
    this.texture.addControl(this.waveRow);
  }

  /** PvP scoreboard line (task 8) — null hides it (PvE). */
  setTeamScore(s: { label: string; red: number; blue: number } | null): void {
    if (!s) {
      this.teamScore.isVisible = false;
      return;
    }
    this.teamScore.isVisible = true;
    this.teamScore.text = `${s.label}   RED ${s.red} : ${s.blue} BLUE`;
  }

  /** Mode banner (reuses the down overlay's text blocks).
   *  `autoHideSec` > 0 = the banner hides itself after that long
   *  (wave/level moments; the mode banners stay up like before). */
  private showBanner(title: string, sub: string, autoHideSec = 0): void {
    this.downTitle.text = title;
    this.downSub.text = sub;
    this.downTitle.isVisible = true;
    this.downSub.isVisible = true;
    this.downRevive.isVisible = false;
    this.bannerTimer = autoHideSec;
  }

  /** PvE wave state row (task 11) — null hides it (PvP / no spawner). */
  setWaveRow(text: string | null): void {
    if (!text) {
      this.waveRow.isVisible = false;
      return;
    }
    this.waveRow.isVisible = true;
    this.waveRow.text = text;
  }

  /** Leveling row (task 11): level, current-level XP progress, and the
   *  banked (unspent) skill points. */
  setLevelRow(level: number, xp: number, xpNeed: number, skillPoints: number, visible: boolean): void {
    this.levelRow.isVisible = visible;
    if (!visible) return;
    const sk = skillPoints > 0 ? ` · ${skillPoints} skill point${skillPoints === 1 ? '' : 's'}` : '';
    this.levelRow.text = `LVL ${level} · ${Math.floor(xp)}/${Math.max(1, Math.round(xpNeed))} XP${sk}`;
  }

  // ---------------------------------------------------------------- helpers

  private row(name: string, x: number, y: number, size: number, color: string, parent?: Rectangle): TextBlock {
    const t = new TextBlock(name, '');
    t.fontSize = size;
    t.color = color;
    t.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    t.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    t.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    t.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    t.leftInPixels = x;
    t.topInPixels = y;
    t.isPointerBlocker = false;
    (parent ?? this.texture).addControl(t);
    return t;
  }

  /** Centered row pinned to a fixed distance from the vertical center. */
  private centerRow(name: string, text: string, size: number, color: string, centerOffset: number): TextBlock {
    const t = new TextBlock(name, text);
    t.fontSize = size;
    t.color = color;
    t.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    t.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
    // offset pixels from the vertical center (§14.6: offset then align)
    t.topInPixels = centerOffset;
    t.isPointerBlocker = false;
    return t;
  }

  private marker(name: string, text: string, color: string): TextBlock {
    const t = new TextBlock(name, text);
    t.fontSize = 18;
    t.color = color;
    // fixed-size box so placeAt() pins the glyph, not a full-panel stretch
    t.widthInPixels = 18;
    t.heightInPixels = 18;
    t.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    t.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    t.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    t.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
    t.isPointerBlocker = false;
    this.mapPanel.addControl(t);
    return t;
  }

  private dot(name: string, color: string): Ellipse {
    const e = new Ellipse(name);
    e.widthInPixels = 7;
    e.heightInPixels = 7;
    e.background = color;
    e.color = '';
    e.thickness = 0;
    e.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    e.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    e.isPointerBlocker = false;
    e.isVisible = false;
    this.mapPanel.addControl(e);
    return e;
  }

  /** Switch the panel between the corner radar and the full map. */
  toggleMap(): void {
    this.mapMode = this.mapMode === 'radar' ? 'full' : 'radar';
    this.applyMapSize();
  }

  get mapOpen(): boolean {
    return this.mapMode === 'full';
  }

  private applyMapSize(): void {
    if (this.mapMode === 'radar') {
      // top-left corner (under the two rows), fixed size — 1080p baseline
      this.mapPanel.widthInPixels = this.sx(160);
      this.mapPanel.heightInPixels = this.sx(160);
      this.mapPanel.leftInPixels = this.sx(10);
      this.mapPanel.topInPixels = this.sx(82);
      this.mapPanel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
      this.mapPanel.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
      this.mapTitle.text = 'RADAR';
      this.mapRing.isVisible = true;
    } else {
      // bare numbers are PERCENTAGE ratios in v8 (0.7 = 70%) — centered
      this.mapPanel.width = 0.7;
      this.mapPanel.height = 0.7;
      this.mapPanel.leftInPixels = 0;
      this.mapPanel.topInPixels = 0;
      this.mapPanel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
      this.mapPanel.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
      this.mapTitle.text = 'MAP  (M to close)';
      this.mapRing.isVisible = false;
    }
  }

  private hideDown(): void {
    this.downTitle.isVisible = false;
    this.downSub.isVisible = false;
    this.downRevive.isVisible = false;
    this.reviveLine = '';
  }

  /** Place a panel child at absolute panel pixels. */
  private placeAt(c: { leftInPixels: number; topInPixels: number }, x: number, y: number): void {
    c.leftInPixels = Math.round(x);
    c.topInPixels = Math.round(y);
  }

  update(dt: number): void {
    const [alive, total] = this.squadStats();
    this.squadText.text = `SQUAD ${alive}/${total}`;
    if (!this.player.isOutOfAction) this.hpText.text = `HP ${Math.max(0, Math.ceil(this.player.hp))}/${this.player.maxHp}`;

    // "mouse not captured" notice (2026-12-04): in gameplay, input
    // enabled, pointer UN-locked (lock lost / re-capture refused) — the
    // user's clicks would leak to the desktop, so make the state LOUD
    // instead. Suppressed while downed (the down overlay owns the screen)
    // and while GUI screens hold the mouse — that half is lockRequestable
    // (2026-12-05: inputEnabled is FALSE exactly when the lock is down,
    // so it can no longer gate this; lockRequestable is true only when
    // the game actually WANTS the mouse back).
    {
      const c = this.player.controller;
      const wantNotice = !!(c && c.lockRequestable && !c.isLocked) &&
        !this.player.isDowned && !this.player.isOutOfAction;
      this.lockNotice.isVisible = wantNotice;
    }

    // auto-hiding banner (task 11): wave/level announcements clear after a
    // few seconds — but NOT when the player went down meanwhile, because
    // the down overlay owns those blocks then (it re-writes them live).
    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0 && !this.player.isOutOfAction) {
        this.downTitle.isVisible = false;
        this.downSub.isVisible = false;
      }
    }

    // reticle (2026-12-04): hip-fire = wide ticks + warm white; ADS = tight
    // ticks + cool cyan (the "look down sights" read; display only — the
    // controller owns the aim state).
    const ads = this.player.controller?.isAds ?? false;
    const gap = this.sx(ads ? 5 : 14);
    const half = this.sx(5);
    const dot = this.sx(ads ? 2 : 3);
    const tickW = this.sx(2);
    const tickL = this.sx(10);
    const col = ads ? '#7dd3fccc' : '#ffffffcc';
    const place = (c: Rectangle, dx: number, dy: number, w: number, h: number): void => {
      c.leftInPixels = dx;
      c.topInPixels = dy;
      c.widthInPixels = w;
      c.heightInPixels = h;
      c.background = col;
    };
    place(this.chDot, 0, 0, dot, dot);
    place(this.chTop, 0, -(gap + half), tickW, tickL);
    place(this.chBot, 0, gap + half, tickW, tickL);
    place(this.chLeft, -(gap + half), 0, tickL, tickW);
    place(this.chRight, gap + half, 0, tickL, tickW);

    // control hint — visible for the first seconds of a run, then fades
    // out on its own (2 s) instead of sitting on screen forever.
    if (this.hintTimer > 0) {
      this.hintTimer -= dt;
      const hint = this.texture.getControlByName('hint') as TextBlock;
      if (hint) {
        if (this.hintTimer <= 0) {
          hint.isVisible = false;
        } else {
          hint.isVisible = true;
          const a = this.hintTimer < 2 ? Math.max(0, this.hintTimer / 2) : 1;
          hint.color = '#ffffff' + Math.round(0x88 * a).toString(16).padStart(2, '0');
        }
      }
    }

    // live down overlay lines
    if (this.player.isDowned) {
      this.downTitle.isVisible = true;
      this.downSub.isVisible = true;
      this.downSub.text = `respawn at safe spot in ${Math.max(0, Math.ceil(this.player.respawnIn))}s`;
      if (this.reviveLine) {
        this.downRevive.isVisible = true;
        this.downRevive.text = this.reviveLine;
      }
    }

    this.updateMap();
    // weapon + ammo on one line (2026-12-04 reload): "AK47  28/30" or
    // "AK47  RELOADING 45%" — one line because Babylon v8 TextBlock has no
    // bottomInPixels, so a second bottom-anchored row can't offset.
    const ammo = this.getAmmo();
    this.weaponText.text = ammo ? `${this.getWeaponName()}   ${ammo}` : this.getWeaponName();
  }

  /** Refresh the map/radar dots from world positions. */
  private updateMap(): void {
    const d = this.mapData();
    const panel = this.mapPanel;
    // _currentMeasure is the post-layout box (absolute px) — read it, not
    // the (possibly ratio) width/height inputs (§14.6).
    const boxW = panel._currentMeasure?.width ?? panel.widthInPixels;
    const boxH = panel._currentMeasure?.height ?? panel.heightInPixels;
    const cx = boxW / 2;
    const cy = boxH / 2;

    const radar = this.mapMode === 'radar';
    const scale = radar ? 4 : boxW / Math.max(1, d.arenaSize); // px per meter
    const origin = radar ? d.playerPos : d.arenaCenter;
    const rim = Math.min(boxW, boxH) / 2 - 10;

    const project = (p: Vector3): [number, number] => {
      let dx = (p.x - origin.x) * scale;
      let dy = -(p.z - origin.z) * scale; // world +z = up on the map
      if (radar) {
        const r = Math.sqrt(dx * dx + dy * dy);
        if (r > rim) {
          dx = (dx / r) * rim;
          dy = (dy / r) * rim;
        }
      }
      return [cx + dx, cy + dy];
    };

    // player marker (radar mode pins it to the panel center)
    const [px, py] = radar ? [cx, cy] : project(d.playerPos);
    this.placeAt(this.playerMarker, px - this.sx(9), py - this.sx(9));

    // safe spot
    const [sx, sy] = project(d.safePos);
    this.placeAt(this.safeMarker, sx - this.sx(9), sy - this.sx(9));

    // squad dots
    for (let i = 0; i < this.squadDots.length; i++) {
      const dot = this.squadDots[i];
      const s = d.squad[i];
      if (s && s.name !== this.player.name) {
        const [x, y] = project(s.pos);
        this.placeAt(dot, x - this.sx(3), y - this.sx(3));
        dot.isVisible = true;
      } else {
        dot.isVisible = false;
      }
    }
    // enemy dots
    for (let i = 0; i < this.enemyDots.length; i++) {
      const dot = this.enemyDots[i];
      const e = d.enemies[i];
      if (e) {
        const [x, y] = project(e.pos);
        this.placeAt(dot, x - this.sx(3), y - this.sx(3));
        dot.isVisible = true;
      } else {
        dot.isVisible = false;
      }
    }
  }

  dispose(): void {
    this.texture.dispose();
  }
}