// Filename: StunRockets.js
// Kitty Vs Everything — v3.70.0 (module v1.0.0)
// MODULAR WEAPON ARCHITECTURE (Phase 3) — the STUN ROCKETS (Q/H) extracted
// from js/combat/Rockets.js (v3.11.0 real flying rockets).
//
// v4.32.0 WEAPON REDESIGN — the stun rocket is now an ELECTRIC TESA DART:
//   - Payload: twin homing darts from the front-paw hardpoints (0 dmg —
//     the impact is pure status, no direct damage) — numbers unchanged.
//   - Flight: snappy homing (ROCKETS.turnRate 3.4 rad/s, the v3.11.0
//     zig-zag weave is retired) with an electric spark trail and
//     crackling arc ticks behind the dart (Bullet.drawStunDart art).
//   - Impact: the 200px shield-strip/stun field (stunTimer 1.0 s,
//     fire suppression 3.0 s — unchanged) now LOOKS electric: a lightning
//     arc jumps from the blast core to EVERY affected enemy, an expanding
//     electric ring washes out, a bright core flash + spark burst, and the
//     dedicated audio.stunZap() arc-discharge SFX replaces the old pure
//     sine beep. Stunned enemies carry a visible stun state (spark
//     crackle + floating zap icon — EnemyStatusFx.js) for the full 1.0 s.
//   - Self-destruct at ROCKETS.life (2 s) — the impact IS the explosion.
//
// State ownership: none — the carrier bullets carry the flight state
// (velocity, t clock, life) and the cooldown lives on the Player
// (stunCooldown, gated in PlayerWeapons.handleActionKeys). The
// module-level singleton (stunRockets) serves every player, coop included.
export const VERSION = 'v1.0.0';
import { ROCKETS } from '../core/config.js';
import { TAU, clamp, angleTo, dist2, rand } from '../core/utils.js';
import { bus } from '../core/EventBus.js';
import { audio } from '../core/AudioSystem.js';
import BaseRocket from './BaseRocket.js';

export default class StunRockets extends BaseRocket {
  get kind() { return 'stun'; }

  /** Deploy the twin dart salvo from the front-paw hardpoints. */
  launch(game, player) {
    this._deploySalvo(game, player, {
      color: ROCKETS.stunColor,
      damage: 0,
      weapon: 'stun',
    });
  }

  /**
   * v4.32.0: snappy dart homing + electric trail (the v3.11.0 zig-zag weave
   * and grey smoke are gone); detonate on contact.
   */
  steer(game, b, dt) {
    const target = this.nearestEnemy(game, b.x, b.y);
    const cur = Math.atan2(b.vy, b.vx);
    const desired = target
      ? angleTo(b.x, b.y, target.x, target.y)
      : cur;
    let delta = desired - cur;
    while (delta > Math.PI) delta -= TAU;
    while (delta < -Math.PI) delta += TAU;
    delta = clamp(delta, -ROCKETS.turnRate * dt, ROCKETS.turnRate * dt);
    const spd = Math.hypot(b.vx, b.vy);
    const a = cur + delta;
    b.vx = Math.cos(a) * spd;
    b.vy = Math.sin(a) * spd;

    // Impact on a target → detonate (AoE only, no direct damage).
    if (target) {
      const rr = b.radius + target.radius;
      if (dist2(b.x, b.y, target.x, target.y) < rr * rr) this.detonate(game, b, target.x, target.y);
      if (!b.alive) return;
    }

    // Electric spark trail (replaces the grey smoke)
    const a2 = Math.atan2(b.vy, b.vx);
    const tx = b.x - Math.cos(a2) * 9, ty = b.y - Math.sin(a2) * 9;
    if (Math.random() < 0.55) {
      game.particles.burst(tx, ty, {
        count: 1, color: Math.random() < 0.5 ? '#8ef0ff' : '#eaffff',
        speed: 26, life: 0.3, size: 2,
      });
    }
    // Occasional crackle tick — a short arc behind the dart
    if (Math.random() < 0.14) {
      game.particles.lightning(tx, ty, tx - Math.cos(a2) * rand(12, 24), ty - Math.sin(a2) * rand(12, 24), '#8ef0ff');
    }
  }

  /**
   * v4.32.0: the status field is unchanged (shield strip + 1.0 s stun +
   * 3.0 s fire suppress, 0 damage); the FX are the full electric burst —
   * arcs to every affected enemy, expanding electric ring, core flash,
   * spark burst, and the arc-discharge SFX.
   */
  detonate(game, b, x, y) {
    b.alive = false;
    let stunned = 0;
    let stripped = 0;
    const arcs = [];
    for (const e of game.enemies) {
      if (!e.alive) continue;
      const rr = ROCKETS.stunRadius + e.radius;
      if (dist2(x, y, e.x, e.y) < rr * rr) {
        e.flash = 0.3;
        if (e.shield > 0) { e.shield = 0; stripped++; }
        if (!e.special) {
          e.stunTimer = Math.max(e.stunTimer, ROCKETS.stunDuration);
          e.shootTimer = Math.max(e.shootTimer, ROCKETS.stunSuppress);
          stunned++;
        }
        arcs.push(e);
      }
    }
    // Lightning arcs jumping from the blast core to every affected enemy
    for (const e of arcs) game.particles.lightning(x, y, e.x, e.y, '#b3fff5');
    // Expanding electric ring + bright core flash + spark burst
    game.particles.ring(x, y, { r: 14, vr: 950, life: 0.3, color: '#80d8ff', width: 3 });
    game.particles.burst(x, y, { count: 10, color: '#eaffff', speed: 560, life: 0.25, size: 2 });
    game.particles.burst(x, y, { count: 34, color: ROCKETS.stunColor, speed: 420, life: 0.4, size: 2.5 });
    game.shake = Math.max(game.shake, 4);
    audio.stunZap();
    const msg = [];
    if (stunned > 0) msg.push('STUN x' + stunned);
    if (stripped > 0) msg.push('SHIELD STRIP x' + stripped);
    if (msg.length > 0) bus.emit('dmg', { x, y: y - 20, text: msg.join(' | '), color: ROCKETS.stunColor });
  }
}

/** Module-level singleton — stateless, serves every player (coop included). */
export const stunRockets = new StunRockets();
