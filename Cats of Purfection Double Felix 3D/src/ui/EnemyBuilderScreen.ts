import { Container, Control, InputText, TextBlock } from '@babylonjs/gui';
import type { AdvancedDynamicTexture } from '@babylonjs/gui';
import {
  ATTACK_KINDS,
  TIERS,
  TIER_ORDER,
  type AttackKind,
  type EnemyAttack,
  type EnemyDefinition,
  type EnemySet,
  type EnemySpawnEntry,
  type EnemyTier
} from '../data/EnemyTypes';

/**
 * EnemyBuilderScreen (task 10) — the authoring tool from the roadmap:
 * "Authoring tool (dev panel section): model selection, tier assignment
 * (Trash / Champion / Mini-Boss / Boss), stats, attack behavior, per-map
 * enemy set -> WRITES OUT AN ENEMY DATA FILE (Decision 17: the builder
 * writes DATA, never code)."
 *
 * HOSTING: same one-ADT rule as SettingsScreen — the panel is a plain
 * Container on the dev console's fullscreen ADT (a second
 * CreateFullscreenUI would starve this one of pointer events).
 *
 * SAVE flow: the form compiles to an EnemyDefinition + set entry. The
 * browser cannot write into the user's repo, so saving (1) registers the
 * definition LIVE in the running store (spawnable immediately via
 * `enemy <id>`) and (2) downloads a .json file the user drops into
 * public/assets/enemies/ — on the next load the game fetches and merges it,
 * which is the persistence step.
 */
export interface EnemyBuilderCallbacks {
  /** Close button / Escape. */
  onClose: () => void;
  /** Test spawns. Returns a status line. */
  onTestSpawn: (def: EnemyDefinition, atPlayer: boolean) => string;
  /** Save. Returns { message, fileJson } — the screen downloads fileJson. */
  onSave: (def: EnemyDefinition, setEntry: EnemySpawnEntry, mapId: string) => { message: string; fileJson: string };
}

/** Local form state (numbers as strings while being edited). */
interface FormState {
  id: string;
  name: string;
  tier: EnemyTier;
  model: string;
  scale: string;
  hp: string;
  speed: string;
  aggro: string;
  wander: string;
  mapId: string;
  count: string;
  attacks: { kind: AttackKind; range: string; windup: string; cooldown: string; damage: string }[];
}

const num = (s: string, fallback = 0): number => {
  const v = parseFloat(s);
  return Number.isFinite(v) ? v : fallback;
};

/** Hard word-wrap for GUI TextBlocks (v9 has no auto wrap). */
const wrapText = (text: string, width: number): string => {
  const lines: string[] = [];
  for (const raw of text.split('\n')) {
    let line = '';
    for (const word of raw.split(' ')) {
      if (line.length + word.length + 1 > width && line) {
        lines.push(line);
        line = word;
      } else {
        line = line ? line + ' ' + word : word;
      }
    }
    lines.push(line);
  }
  return lines.join('\n');
};

export class EnemyBuilderScreen {
  private host: AdvancedDynamicTexture;
  private callbacks: EnemyBuilderCallbacks;
  private root: Container;
  private panel: Container;
  private status: TextBlock;
  private form: FormState;
  private tierButtons = new Map<EnemyTier, { box: Container; label: TextBlock }>();
  private kindCells = new Map<number, { box: Container; label: TextBlock }>();
  private inputs = new Map<string, InputText>();
  private active = false;
  private onKeyDown: (e: KeyboardEvent) => void;

  constructor(host: AdvancedDynamicTexture, callbacks: EnemyBuilderCallbacks) {
    this.host = host;
    this.callbacks = callbacks;

    this.form = this.defaultForm();

    this.root = new Container('builderRoot');
    const veil = new Container('builderVeil');
    veil.width = '100%';
    veil.height = '100%';
    veil.background = '#01020499';
    veil.isPointerBlocker = true;
    this.root.addControl(veil);
    this.host.addControl(this.root);

    this.panel = new Container('builderPanel');
    this.panel.widthInPixels = 700;
    this.panel.heightInPixels = 700;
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

    const title = new TextBlock('builderTitle', 'ENEMY BUILDER');
    title.fontSize = 38;
    title.color = '#fbbf24';
    title.isPointerBlocker = false;
    place(title, 0, 12, 700, 48);
    title.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    this.panel.addControl(title);

    const sub = new TextBlock('builderSub', 'tier · stats · attacks · map set  —  writes a DATA file, never code (Decision 17)');
    sub.fontSize = 14;
    sub.color = '#94a3b8';
    sub.isPointerBlocker = false;
    place(sub, 0, 62, 700, 20);
    sub.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    this.panel.addControl(sub);

    // ── left column: the form ────────────────────────────────────────────
    const label = (id: string, text: string, x: number, y: number, w = 100) => {
      const t = new TextBlock(id, text);
      t.fontSize = 11;
      t.color = '#64748b';
      t.isPointerBlocker = false;
      place(t, x, y, w, 14);
      this.panel.addControl(t);
      return t;
    };
    const input = (id: string, value: string, x: number, y: number, w = 96, h = 28) => {
      const i = new InputText(id, value);
      i.fontSize = 14;
      i.color = '#e5e7eb';
      i.background = '#111827';
      place(i, x, y, w, h);
      this.panel.addControl(i);
      this.inputs.set(id, i);
      return i;
    };
    const button = (id: string, text: string, x: number, y: number, w: number, h: number, accent: boolean, onClick: () => void) => {
      const box = new Container(id);
      box.background = accent ? '#b45309' : '#1f2937';
      box.isPointerBlocker = true;
      place(box, x, y, w, h);
      const t = new TextBlock(`${id}Label`, text);
      t.fontSize = accent ? 16 : 13;
      t.color = accent ? '#fff7ed' : '#cbd5e1';
      t.isPointerBlocker = false;
      t.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
      t.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
      box.addControl(t);
      box.onPointerClickObservable.add(onClick);
      this.panel.addControl(box);
      return { box, label: t };
    };

    // name / tier
    label('builderLName', 'ID', 24, 100, 60);
    input('builderId', this.form.id, 24, 116, 160);
    label('builderLName2', 'NAME', 200, 100, 60);
    input('builderName', this.form.name, 200, 116, 240);

    label('builderLTier', 'TIER', 24, 158);
    for (const tier of TIER_ORDER) {
      const x = 24 + TIER_ORDER.indexOf(tier) * 108;
      const b = button('builderTier' + tier, tier.toUpperCase(), x, 174, 104, 32, tier === this.form.tier, () => {
        this.applyTier(tier);
      });
      this.tierButtons.set(tier, b);
    }

    // model / scale
    label('builderLModel', 'MODEL', 24, 222);
    input('builderModel', this.form.model, 24, 238, 160);
    label('builderLScale', 'SCALE', 200, 222);
    input('builderScale', this.form.scale, 200, 238, 80);
    label('builderLScaleHint', '1.0 = human cat', 290, 248, 150);

    // stat row
    label('builderLHp', 'HP', 24, 282);
    input('builderHp', this.form.hp, 24, 298, 96);
    label('builderLSpeed', 'SPEED m/s', 128, 282);
    input('builderSpeed', this.form.speed, 128, 298, 96);
    label('builderLAggro', 'AGGRO m', 232, 282);
    input('builderAggro', this.form.aggro, 232, 298, 96);
    label('builderLWander', 'WANDER m', 336, 282);
    input('builderWander', this.form.wander, 336, 298, 96);

    // attacks
    label('builderLAtk', 'ATTACKS  (click KIND to cycle; damage 0 disables the row)', 24, 342, 416);
    for (const [h, x, w] of [
      ['KIND', 24, 96],
      ['RANGE', 124, 88],
      ['WINDUP', 216, 88],
      ['COOLDOWN', 308, 88],
      ['DMG', 400, 40]
    ] as [string, number, number][]) {
      const t = new TextBlock('builderAH' + x, h);
      t.fontSize = 10;
      t.color = '#475569';
      t.isPointerBlocker = false;
      place(t, x, 362, w, 14);
      this.panel.addControl(t);
    }
    this.form.attacks.forEach((a, i) => {
      const y = 380 + i * 36;
      const kb = button('builderKind' + i, a.kind.toUpperCase(), 24, y, 96, 30, false, () => {
        const idx = ATTACK_KINDS.indexOf(a.kind);
        a.kind = ATTACK_KINDS[(idx + 1) % ATTACK_KINDS.length];
        this.kindCells.get(i)!.label.text = a.kind.toUpperCase();
      });
      this.kindCells.set(i, kb);
      input('builderAR' + i, a.range, 124, y, 88, 30);
      input('builderAW' + i, a.windup, 216, y, 88, 30);
      input('builderAC' + i, a.cooldown, 308, y, 88, 30);
      input('builderAD' + i, a.damage, 400, y, 40, 30);
    });

    // map set
    label('builderLMap', 'MAP', 24, 512);
    input('builderMap', this.form.mapId, 24, 528, 160);
    label('builderLCount', 'COUNT', 200, 512);
    input('builderCount', this.form.count, 200, 528, 80);
    label('builderLSpread', 'SPREAD m', 290, 512);
    input('builderSpread', '12', 290, 528, 80);

    // ── right column: preview/test/save ──────────────────────────────────
    const r = 470;
    const rw = 206;
    const rlabel = (id: string, text: string, y: number, w = rw) => {
      const t = new TextBlock(id, text);
      t.fontSize = 11;
      t.color = '#64748b';
      t.isPointerBlocker = false;
      place(t, r, y, w, 14);
      this.panel.addControl(t);
      return t;
    };

    rlabel('builderRTier', 'TIER', 100);
    this.tierBlurb = new TextBlock('builderTierBlurb', wrapText(TIERS[this.form.tier].blurb, 32));
    this.tierBlurb.fontSize = 13;
    this.tierBlurb.color = TIERS[this.form.tier].color.emissive;
    this.tierBlurb.isPointerBlocker = false;
    place(this.tierBlurb, r, 116, rw, 110);
    this.panel.addControl(this.tierBlurb);

    const testBtn = (id: string, text: string, y: number, atPlayer: boolean) => {
      button(id, text, r, y, rw, 38, false, () => {
        this.setStatus(this.callbacks.onTestSpawn(this.toDefinition(), atPlayer));
      });
    };
    testBtn('builderTestPlayer', 'TEST: SPAWN AT PLAYER', 230, true);
    testBtn('builderTestArena', 'TEST: SPAWN IN ARENA', 276, false);

    button('builderSave', 'SAVE TO DATA', r, 326, rw, 46, true, () => this.save());
    const saveSub = new TextBlock('builderSaveSub', '(downloads the .json file)');
    saveSub.fontSize = 11;
    saveSub.color = '#64748b';
    saveSub.isPointerBlocker = false;
    saveSub.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    place(saveSub, r, 374, rw, 14);
    this.panel.addControl(saveSub);

    this.status = new TextBlock('builderStatus', '');
    this.status.fontSize = 13;
    this.status.color = '#9fef9f';
    this.status.isPointerBlocker = false;
    place(this.status, r, 392, rw, 172);
    this.panel.addControl(this.status);

    const hint = new TextBlock('builderHint', 'Drop the downloaded file into\npublic/assets/enemies/\n(enemies.json) and reload to persist.\n\nEscape closes this panel.');
    hint.fontSize = 12;
    hint.color = '#64748b';
    hint.isPointerBlocker = false;
    place(hint, r, 576, rw, 96);
    this.panel.addControl(hint);

    button('builderClose', 'CLOSE', r, 648, rw, 40, false, () => this.callbacks.onClose());

    // Escape closes the page (capture phase so it never leaks to the game)
    this.onKeyDown = (e: KeyboardEvent) => {
      if (!this.active) return;
      if (e.key === 'Escape') {
        e.stopPropagation();
        e.preventDefault();
        this.callbacks.onClose();
      }
    };
    window.addEventListener('keydown', this.onKeyDown, true);
  }

  private tierBlurb: TextBlock;

  open(): void {
    this.active = true;
    this.root.isVisible = true;
  }

  dispose(): void {
    this.active = false;
    window.removeEventListener('keydown', this.onKeyDown, true);
    this.root.dispose();
  }

  private setStatus(text: string): void {
    this.status.text = text;
  }

  private defaultForm(): FormState {
    return {
      id: 'new_enemy',
      name: 'New Enemy',
      tier: 'trash',
      model: 'biped',
      scale: '1.0',
      hp: '80',
      speed: '2.5',
      aggro: '12',
      wander: '8',
      mapId: 'TestArena',
      count: '1',
      attacks: [
        { kind: 'melee', range: '1.6', windup: '0.35', cooldown: '0.9', damage: '15' },
        { kind: 'ranged', range: '16', windup: '0.6', cooldown: '1.4', damage: '0' },
        { kind: 'explosive', range: '15', windup: '1.0', cooldown: '4.0', damage: '0' }
      ]
    };
  }

  /** Tier preset fills the defaults (scale + a matching stat kit) — the
   *  author tweaks from there ("tweak these and keep adding"). */
  private applyTier(tier: EnemyTier): void {
    this.form.tier = tier;
    const presets: Record<EnemyTier, { scale: string; hp: string; speed: string; aggro: string; wander: string }> = {
      trash: { scale: '1.0', hp: '80', speed: '2.6', aggro: '12', wander: '8' },
      champion: { scale: '1.15', hp: '220', speed: '3.4', aggro: '16', wander: '10' },
      miniboss: { scale: '1.6', hp: '600', speed: '2.8', aggro: '20', wander: '12' },
      boss: { scale: '2.4', hp: '1800', speed: '2.4', aggro: '24', wander: '16' }
    };
    const p = presets[tier];
    this.form.scale = p.scale;
    this.form.hp = p.hp;
    this.form.speed = p.speed;
    this.form.aggro = p.aggro;
    this.form.wander = p.wander;

    for (const [t, b] of this.tierButtons) {
      b.box.background = t === tier ? '#b45309' : '#1f2937';
      b.label.color = t === tier ? '#fff7ed' : '#cbd5e1';
    }
    this.tierBlurb.text = wrapText(TIERS[tier].blurb, 32);
    this.tierBlurb.color = TIERS[tier].color.emissive;
  }

  /** Read the live input values into the form. */
  private syncForm(): void {
    this.form.id = this.text('builderId') || 'new_enemy';
    this.form.name = this.text('builderName') || 'New Enemy';
    this.form.model = this.text('builderModel') || 'biped';
    this.form.scale = this.text('builderScale') || '1.0';
    this.form.hp = this.text('builderHp') || '80';
    this.form.speed = this.text('builderSpeed') || '2.5';
    this.form.aggro = this.text('builderAggro') || '12';
    this.form.wander = this.text('builderWander') || '8';
    this.form.mapId = this.text('builderMap') || 'TestArena';
    this.form.count = this.text('builderCount') || '1';
    this.form.attacks.forEach((a, i) => {
      a.range = this.text('builderAR' + i) || '1';
      a.windup = this.text('builderAW' + i) || '0.3';
      a.cooldown = this.text('builderAC' + i) || '1';
      a.damage = this.text('builderAD' + i) || '0';
    });
  }

  /** Compile the form to a definition (damage-0 attack rows are dropped). */
  toDefinition(): EnemyDefinition {
    this.syncForm();
    const f = this.form;
    const tier = TIERS[f.tier];
    const attacks: EnemyAttack[] = f.attacks
      .filter((a) => num(a.damage) > 0)
      .map((a) => ({
        kind: a.kind,
        range: num(a.range, 1),
        windup: num(a.windup, 0.3),
        cooldown: num(a.cooldown, 1),
        damage: num(a.damage)
      }));
    return {
      id: f.id,
      name: f.name,
      tier: f.tier,
      model: f.model,
      scale: num(f.scale, tier.scale),
      stats: {
        maxHp: Math.round(num(f.hp, 80)),
        speed: num(f.speed, 2.5),
        aggroRange: num(f.aggro, 12),
        deaggroRange: f.tier === 'boss' ? 999 : num(f.aggro, 12) * 1.8,
        wanderRadius: num(f.wander, 8)
      },
      attacks,
      description: `authored in the enemy builder (tier ${f.tier})`
    };
  }

  private save(): void {
    const def = this.toDefinition();
    const spread = num(this.text('builderSpread') ?? '12', 12);
    const entry: EnemySpawnEntry = { defId: def.id, count: Math.max(1, Math.round(num(this.form.count, 1))), spread };
    const res = this.callbacks.onSave(def, entry, this.form.mapId);
    this.downloadJson(res.fileJson);
    this.setStatus(wrapText(res.message + '\n→ file downloaded (check your downloads folder).', 34));
  }

  /** The browser's one true disk write: trigger a file download. */
  private downloadJson(json: string): void {
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'enemies.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  private text(id: string): string {
    return this.inputs.get(id)?.text ?? '';
  }
}
