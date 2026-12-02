// Filename: WeaponTest.js
// Kitty Vs Everything — v4.33.1 (module v1.0.0)
// WEAPON TEST MODULE (developer tooling — NOT gameplay). Toggled from the
// Dev Panel (Weapon Test Rig group) or the F7 hotkey.
// While engaged it builds a STATIC TEST BENCH so weapon changes can be
// verified without fighting the game for hours:
//   • locks the ship at a fixed rig position — velocity zeroed and the
//     heading snapped onto the primary target every frame (static ship,
//     always aimed, ready to fire)
//   • force-spawns STATIC wasp targets pinned at fixed coordinates (AI
//     skipped, re-pinned every frame) — one per lane, spread vertically
//   • freezes the rest of the world: enemy AI, wave spawner, hazards,
//     enemy bullets, power-ups, life drops and the test aimbot are all
//     gated out; only player bullets, rockets, fire pools and collisions
//     stay live — the weapon under test is the only thing that moves
//   • auto-engages god mode for the rig (saved/restored on disengage) so
//     a frozen stray bullet can never end the test
//   • AUTO-FIRES the selected weapon (vulkan / stun / napalm) on an
//     arm → flight → cooldown loop (AUTO-LOOP toggle, FIRE NOW button)
//   • AUTO-SCREENSHOTS ON DETONATION: the impact frame is grabbed right
//     after render (plus a 'stunned' frame for stun and a 'pool' frame
//     for napalm) into the capture film strip (bottom-left, last 8 kept)
// External tooling (tools/harness.mjs / DevTools): window.__KVE__.run()
//   wtest on | off | toggle | fire | weapon <stun|napalm|vulkan> | export [i]
// `export [i]` returns the capture as a JPEG data URL (index into the
// capture ring; default = newest) so an external harness can save files.
// When disengaged every gate collapses to the original loop — zero
// gameplay behavior change.
export const VERSION = 'v1.0.0';
import { TAU } from '../core/utils.js';
import { bus } from '../core/EventBus.js';
import { createEnemy } from '../enemies/EnemyFactory.js';
import { fireNow } from '../player/PlayerWeapons.js';
import { stunRockets } from './StunRockets.js';
import { napalmRockets } from './NapalmRockets.js';

const TARGET_TYPE = 'wasp'; // cheap, visible, no special behavior
const SHIP_POS = { x: 0.15, y: 0.5 };                    // fraction of logical viewport
const TARGET_SPOTS = [ [0.70, 0.36], [0.78, 0.50], [0.70, 0.64] ];
const ARM_TIME = 1.0;          // s between rig-ready and the auto-fire
const COOLDOWN_TIME = 2.5;     // s between the last capture and the re-fire
const FLIGHT_TIMEOUT = 4.0;    // s — rocket self-destructs at 2.0 s (ROCKETS.life)
const CAPTURE_CAP = 8;         // captures kept in the ring
const THUMB_W = 288;           // film-strip thumbnail width (px)

export default class WeaponTest {
  constructor(game) {
    this.game = game;
    this.active = false;
    this.weapon = 'stun';      // 'vulkan' | 'stun' | 'napalm'
    this.autoLoop = true;      // re-fire after each cycle
    this.phase = 'idle';       // idle | arm | flight | cooldown
    this.phaseT = 0;
    this.targets = [];
    this.captures = [];        // { t, weapon, label, full(canvas), thumb(canvas) }
    this.captureQueue = [];    // pending grabs { delay, label } (postFrame processes)
    this._fired = null;        // rocket carriers from the last fire
    this._savedGod = false;
    this._banner = '';
    this._bannerT = 0;
    window.addEventListener('keydown', (e) => {
      if (e.repeat || e.code !== 'F7') return;
      const tag = e.target && e.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      this.toggle();
    });
  }

  /** True while the rig is engaged mid-mission (world gates key off this). */
  get frozenWorld() {
    return this.active && (this.game.state === 'playing' || this.game.state === 'bonus');
  }

  toggle() {
    const g = this.game;
    if (g.state === 'menu') {
      this._note('WEAPON TEST needs a live mission (F7 mid-combat)', 'warn');
      return;
    }
    if (this.active) this.deactivate();
    else this.activate();
    bus.emit('weaponTestChanged');
  }

  /** Engage the rig: pin the field, spawn the dummies, arm the cycle. */
  activate() {
    const g = this.game;
    if (!g.player || g.player.dead) return;
    this.active = true;
    if (g.testAimbot && g.testAimbot.active) g.testAimbot.toggle();
    this._savedGod = !!g.godMode;
    g.godMode = true;
    this._syncGodButton();
    // Clear the field: pre-existing enemies (first wave spawns, RnM
    // pre-wave snakes) would steal rocket homing — nearestEnemy() scans
    // g.enemies, so a stray closer than the dummies pulls the salvo off
    // target — and they would clutter the captures. Bench field = the
    // rig's dummies only. (The RnM interceptor lives outside g.enemies —
    // it is pinned in place in frame() instead.)
    for (const e of g.enemies) e.alive = false;
    g.enemies.length = 0;
    g.fireZones.length = 0; // clean slate — the pool is the test subject
    this.targets = TARGET_SPOTS.map((spot, i) => this.spawnOne(i));
    this.phase = 'arm';
    this.phaseT = 0;
    this._note('WEAPON TEST: ENGAGED — static rig, auto-fire ' + this.weapon.toUpperCase() + ' (F7 to disengage)', 'good');
  }

  /** Disengage: unpin the world, restore god mode, drop the dummies. */
  deactivate() {
    if (!this.active) return;
    const g = this.game;
    this.active = false;
    this.phase = 'idle';
    g.godMode = this._savedGod;
    this._syncGodButton();
    for (const e of g.enemies) delete e.wtStatic;
    if (g.eggs && g.eggs.rnms) delete g.eggs.rnms.wtHome;
    for (const t of this.targets) {
      if (t && t.alive) { t.alive = false; t.hp = 0; }
    }
    this.targets = [];
    this.captureQueue = [];
    this._banner = '';
    this._note('WEAPON TEST: DISENGAGED — ' + this.captures.length + ' capture(s) kept', 'info');
  }

  /** Mission reset hook (Game.start / restartLevel). */
  resetMission() {
    if (this.active) this.deactivate();
    this.captures.length = 0;
  }

  /** FIRE NOW button / `wtest fire` — works engaged or idle. */
  fireNow() {
    const g = this.game;
    if (g.state === 'menu') return;
    if (!this.active) this.activate();
    if (this.phase === 'idle') {
      this.phase = 'arm';
      this.phaseT = ARM_TIME; // fires on the very next frame
    }
  }

  /** Common-section tick (Game.update, all states): state guard only. */
  update(dt) {
    const g = this.game;
    if (!this.active) return;
    if (g.state !== 'playing' && g.state !== 'bonus' || !g.player || g.player.dead) {
      this.deactivate();
    }
  }

  /**
   * Playing-block tick (runs AFTER player.update): lock the rig ship,
   * re-pin the static targets, advance the fire/capture state machine.
   * v4.33.1: the WHOLE bench is gated on `active` — the call site is
   * unconditional, so this guard is what keeps normal play untouched
   * (v4.33.0 shipped without it: the ship pinned + godMode forced on
   * every frame of every mission, and the player could not move).
   */
  frame(dt) {
    if (!this.active) return; // idle = zero gameplay effect
    const g = this.game, p = g.player;
    if (!p || p.dead) return;
    g.godMode = true; // ride out any stage-flow god reset mid-rig
    // Static ship: fixed position, zero velocity, aimed at the primary target.
    p.x = g.view.viewW * SHIP_POS.x;
    p.y = g.view.viewH * SHIP_POS.y;
    p.vx = 0;
    p.vy = 0;
    const alive = this.targets.filter(t => t.alive);
    if (alive.length) {
      const t = alive[0];
      const desired = Math.atan2(t.y - p.y, t.x - p.x);
      let diff = desired - p.angle;
      while (diff > Math.PI) diff -= TAU;
      while (diff < -Math.PI) diff += TAU;
      p.angle += diff * Math.min(1, dt * 18);
    }
    // Static targets: re-pin (defense against collision nudges).
    for (const t of this.targets) {
      if (t.alive) { t.x = t.wtHome.x; t.y = t.wtHome.y; }
    }
    // Freeze the RnM interceptor too (lives in eggs.rnms, outside g.enemies).
    const rnm = g.eggs && g.eggs.rnms;
    if (rnm && rnm.alive) {
      if (!rnm.wtHome) rnm.wtHome = { x: rnm.x, y: rnm.y };
      rnm.x = rnm.wtHome.x;
      rnm.y = rnm.wtHome.y;
    }
    for (const c of this.captureQueue) c.delay -= dt;
    if (this._bannerT > 0) this._bannerT -= dt;
    this.phaseT += dt;
    if (this.phase === 'arm') {
      if (this.phaseT >= ARM_TIME) this.fire();
    } else if (this.phase === 'flight') {
      this.checkDetonation();
    } else if (this.phase === 'cooldown') {
      if (this.phaseT >= COOLDOWN_TIME) this.resetCycle();
    }
  }

  /** Fire the selected weapon through the normal weapon path. */
  fire() {
    const g = this.game, p = g.player;
    this.phaseT = 0;
    this._fired = null;
    if (this.weapon === 'stun') {
      stunRockets.launch(g, p);
      this._fired = g.bullets.filter(b => b.rocketKind === 'stun');
    } else if (this.weapon === 'napalm') {
      napalmRockets.launch(g, p);
      this._fired = g.bullets.filter(b => b.rocketKind === 'napalm');
    } else {
      p.weapon = 'vulkan';
      fireNow(p);
    }
    this.phase = 'flight';
    this._detonated = false;
    this.captureQueue = []; // captures are armed at DETONATION (see detonated())
    this._flash('FIRED ' + this.weapon.toUpperCase() + ' — capturing detonation');
    this._note('weapon test: fired ' + this.weapon, 'info');
  }

  /** Rocket weapons: the impact lands when the last carrier is gone. */
  checkDetonation() {
    const g = this.game;
    if (this.weapon === 'vulkan') {
      const hit = this.targets.some(t => !t.alive || t.hp < t.maxHp);
      if (hit || this.phaseT >= 2.5) this.detonated();
      return;
    }
    if (this._fired && this._fired.length) {
      const live = this._fired.filter(b => b.alive);
      if (live.length === 0) this.detonated();
      else if (this.phaseT >= FLIGHT_TIMEOUT) this.detonated();
    } else if (this.phaseT >= 0.8) {
      // Launch produced no carriers (cooldown/lockout) — retry.
      this.fire();
    }
  }

  /** All carriers are gone → arm the captures RELATIVE TO THE DETONATION.
   *  delay 0 is processed in the next postFrame — the frame the FX was
   *  just drawn (one frame after the carriers died), so the impact FX
   *  (arcs / firebloom / pool birth) is in the capture. */
  detonated() {
    if (this._detonated) return;
    this._detonated = true;
    this.captureQueue = [{ delay: 0, label: 'impact' }];
    if (this.weapon === 'stun') this.captureQueue.push({ delay: 0.4, label: 'stunned' });
    if (this.weapon === 'napalm') this.captureQueue.push({ delay: 0.8, label: 'pool' });
    this._flash('DETONATION — CAPTURE');
  }

  /**
   * Called from Game.loop right AFTER render() — grabs the frame that was
   * just drawn (the 2D canvas buffer is intact at this point), so the
   * detonation FX (arcs / firebloom / pool) is in the capture.
   */
  postFrame() {
    if (!this.active || !this.captureQueue.length) return;
    const due = this.captureQueue.filter(c => c.delay <= 0);
    if (!due.length) return;
    this.captureQueue = this.captureQueue.filter(c => c.delay > 0);
    for (const c of due) this.capture(c.label);
    if (!this.captureQueue.length && this.phase === 'flight') {
      this.phase = 'cooldown';
      this.phaseT = 0;
    }
  }

  /** Grab the just-rendered frame into the capture ring + film strip. */
  capture(label) {
    const g = this.game;
    const scale = Math.min(1, 1280 / (g.view.viewW * g.view.q));
    const w = Math.max(2, Math.round(g.view.viewW * g.view.q * scale));
    const h = Math.max(2, Math.round(g.view.viewH * g.view.q * scale));
    const full = document.createElement('canvas');
    full.width = w;
    full.height = h;
    full.getContext('2d').drawImage(g.canvas, 0, 0);
    const th = Math.max(2, Math.round(THUMB_W * h / w));
    const thumb = document.createElement('canvas');
    thumb.width = THUMB_W;
    thumb.height = th;
    thumb.getContext('2d').drawImage(full, 0, 0, THUMB_W, th);
    const cap = { t: g.time, weapon: this.weapon, label, full, thumb };
    this.captures.push(cap);
    if (this.captures.length > CAPTURE_CAP) this.captures.shift();
    this._flash('CAPTURED ' + this.weapon.toUpperCase() + ' ' + label.toUpperCase() + ' (' + this.captures.length + ')');
    bus.emit('banner', { text: 'WEAPON TEST — ' + label.toUpperCase() + ' CAPTURED', tone: 'good', duration: 1.6 });
    if (g.msglog) g.msglog.log('WEAPON TEST: captured ' + this.weapon + ' ' + label, 'info', g.time);
    bus.emit('weaponTestCapture', cap);
  }

  /** End of a cycle: heal/respawn the dummies, burn the pools off. */
  resetCycle() {
    const g = this.game;
    g.fireZones.length = 0;
    for (let i = 0; i < this.targets.length; i++) {
      const t = this.targets[i];
      if (!t || !t.alive) { this.targets[i] = this.spawnOne(i); continue; }
      t.hp = t.maxHp;
      t.stunTimer = 0;
      t.burnTime = 0;
      t.x = t.wtHome.x;
      t.y = t.wtHome.y;
    }
    if (this.autoLoop) {
      this.phase = 'arm';
      this.phaseT = 0;
      this._flash('READY — RE-FIRING');
    } else {
      this.phase = 'idle';
      this._flash('CYCLE COMPLETE — FIRE NOW to repeat');
    }
  }

  /** Spawn one static dummy at TARGET_SPOTS[i]. */
  spawnOne(i) {
    const g = this.game;
    const [fx, fy] = TARGET_SPOTS[i];
    const e = createEnemy({
      type: TARGET_TYPE, tier: 'mob',
      x: g.view.viewW * fx, y: g.view.viewH * fy, game: g,
    });
    e.wtStatic = true;
    e.wtHome = { x: g.view.viewW * fx, y: g.view.viewH * fy };
    g.enemies.push(e);
    return e;
  }

  // ─── READOUT (banner + capture film strip, above the HUD) ───

  _flash(text) {
    this._banner = text;
    this._bannerT = 1.4;
  }

  _note(msg, tone = 'info') {
    const g = this.game;
    if (g.msglog) g.msglog.log(msg, tone, g.time);
    bus.emit('banner', { text: msg, tone, duration: 1.8 });
  }

  _syncGodButton() {
    const b = document.getElementById('dev-god');
    if (!b) return;
    b.textContent = this.game.godMode ? 'GOD: ON' : 'GOD MODE';
    b.classList.toggle('active', this.game.godMode);
  }

  draw(ctx) {
    if (!this.active) return;
    const g = this.game, W = g.view.viewW, H = g.view.viewH;
    ctx.save();
    // Status banner (top center, under the HUD strip).
    const label = 'WEAPON TEST — ' + this.weapon.toUpperCase() + ' — ' +
      this.phase.toUpperCase() + (this._bannerT > 0 ? ' · ' + this._banner : '');
    ctx.font = '12px monospace';
    ctx.textBaseline = 'middle';
    const tw = ctx.measureText(label).width + 20;
    ctx.fillStyle = 'rgba(8, 12, 24, 0.78)';
    ctx.fillRect(W / 2 - tw / 2, 32, tw, 20);
    ctx.strokeStyle = 'rgba(120, 200, 255, 0.55)';
    ctx.lineWidth = 1;
    ctx.strokeRect(W / 2 - tw / 2 + 0.5, 32.5, tw - 1, 19);
    ctx.fillStyle = '#9fe0ff';
    ctx.fillText(label, W / 2 - tw / 2 + 10, 42);
    // Capture film strip (bottom-left, newest right-most).
    const shown = this.captures.slice(-4);
    let x = 8;
    for (const cap of shown) {
      const y = H - 8 - cap.thumb.height;
      ctx.drawImage(cap.thumb, x, y);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.5)';
      ctx.strokeRect(x + 0.5, y + 0.5, cap.thumb.width - 1, cap.thumb.height - 1);
      ctx.font = '10px monospace';
      ctx.fillStyle = '#ffd54f';
      ctx.fillText(cap.weapon.toUpperCase() + ' ' + cap.label.toUpperCase(), x + 4, y - 6);
      x += cap.thumb.width + 10;
    }
    if (this.captures.length > shown.length) {
      ctx.font = '10px monospace';
      ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.fillText('+' + (this.captures.length - shown.length) + ' older', x + 4, H - 8 - 6);
    }
    ctx.restore();
  }
}
