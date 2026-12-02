// Filename: FireZone.js
// Kitty Vs Everything — v3.11.0
// Lingering napalm pools (FIRE_ZONE in config.js): a ground pool left by
// napalm rocket impacts that deals periodic DoT damage to every enemy
// passing through it until it burns out after `duration` seconds.
// Owned by Game (game.fireZones), updated + drawn there.
// v4.32.0: the pool is now LIVING FIRE — six dancing flame tongues (each
// on its own sin phase, heights breathing + scaling down as it burns out),
// a hot white-gold core, rising ember particles, a slow smoke wisp, and a
// looping fire-crackle SFX for the pool's lifetime (audio.fireCrackle).
// Enemies standing in the pool keep their VISIBLE BURN state refreshed
// (flame overlay + charring via EnemyStatusFx.js). The DoT numbers
// (radius / duration / tick / damage) are unchanged.
export const VERSION = 'v4.32.0';
import { FIRE_ZONE, ROCKETS } from '../core/config.js';
import { TAU, rand, dist2 } from '../core/utils.js';
import { audio } from '../core/AudioSystem.js';
import { onEnemyDeath } from './Combat.js';

export class FireZone {
  constructor(x, y, game) {
    this.x = x;
    this.y = y;
    this.game = game;
    this.radius = FIRE_ZONE.radius;
    this.life = FIRE_ZONE.duration;
    this.maxLife = FIRE_ZONE.duration;
    this.tickTimer = FIRE_ZONE.tick; // first DoT tick after one interval
    this.alive = true;
    this.t = rand(0, TAU);           // animation phase offset
  }

  update(dt) {
    this.life -= dt;
    this.t += dt;
    if (this.life <= 0) { this.alive = false; return; }
    this.tickTimer -= dt;
    if (this.tickTimer > 0) return;
    this.tickTimer = FIRE_ZONE.tick;
    for (const e of this.game.enemies) {
      if (!e.alive) continue;
      const rr = this.radius + e.radius;
      if (dist2(this.x, this.y, e.x, e.y) < rr * rr) {
        e.flash = Math.max(e.flash, 0.15);
        // v4.32.0: standing in the pool keeps the visible burn refreshed
        e.burnTime = Math.max(e.burnTime ?? 0, FIRE_ZONE.tick + 0.25);
        e.applyDamage(FIRE_ZONE.damage);
        if (!e.alive && !e.deathHandled) { e.deathHandled = true; onEnemyDeath(this.game, e); }
      }
    }
  }

  /** v4.32.0: living fire — glow, dancing tongues, hot core, embers, smoke. */
  draw(ctx) {
    const frac = Math.max(0, this.life / this.maxLife); // 1 → 0 as it burns out
    const flicker = 0.85 + 0.15 * Math.sin(this.t * 12);
    const grow = 0.55 + 0.45 * frac; // the fire shrinks as it burns out
    ctx.save();
    // Outer glow pool
    const grad = ctx.createRadialGradient(this.x, this.y, 0, this.x, this.y, this.radius);
    grad.addColorStop(0, `rgba(255, 152, 0, ${0.30 * frac * flicker})`);
    grad.addColorStop(0.6, `rgba(255, 87, 34, ${0.18 * frac * flicker})`);
    grad.addColorStop(1, 'rgba(255, 87, 34, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(this.x, this.y, this.radius, 0, TAU);
    ctx.fill();
    // Six dancing flame tongues (each on its own phase)
    for (let i = 0; i < 6; i++) {
      const a = this.t * 1.8 + i * (TAU / 6);
      const px = this.x + Math.cos(a) * this.radius * 0.42;
      const py = this.y + Math.sin(a) * this.radius * 0.42;
      const h = this.radius * (0.4 + 0.35 * Math.abs(Math.sin(this.t * 4.2 + i * 1.7))) * grow;
      const sway = Math.sin(this.t * 5 + i * 2.3) * 3;
      const w = this.radius * 0.16 * (0.7 + 0.3 * Math.sin(this.t * 6 + i));
      ctx.fillStyle = i % 3 === 0
        ? `rgba(255,213,79,${0.55 * frac * flicker})`
        : (i % 3 === 1
          ? `rgba(255,145,0,${0.5 * frac * flicker})`
          : `rgba(255,87,34,${0.45 * frac * flicker})`);
      ctx.beginPath();
      ctx.moveTo(px - w, py);
      ctx.quadraticCurveTo(px - w - 1.5 + sway, py - h * 0.5, px + sway, py - h);
      ctx.quadraticCurveTo(px + w + 1.5 + sway, py - h * 0.5, px + w, py);
      ctx.closePath();
      ctx.fill();
    }
    // Hot white-gold core
    const core = ctx.createRadialGradient(this.x, this.y, 0, this.x, this.y, this.radius * 0.3 * grow);
    core.addColorStop(0, `rgba(255,245,157,${0.5 * frac * flicker})`);
    core.addColorStop(1, 'rgba(255,152,0,0)');
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(this.x, this.y, this.radius * 0.3 * grow, 0, TAU);
    ctx.fill();
    // Rising embers + slow smoke wisp (draw-time spawn, low probability)
    if (this.game && this.game.particles) {
      if (Math.random() < 0.3 * frac) {
        this.game.particles.burst(this.x + rand(-20, 20), this.y + rand(-14, 14), {
          count: 1, color: Math.random() < 0.5 ? '#ffb74d' : '#ffd54f',
          speed: 14, life: 0.9, size: 2, vyBias: -46,
        });
      }
      if (Math.random() < 0.1) {
        this.game.particles.burst(this.x + rand(-12, 12), this.y + rand(-10, 10), {
          count: 1, color: 'rgba(97,97,97,0.55)',
          speed: 10, life: 1.4, size: 4, vyBias: -26,
        });
      }
    }
    ctx.restore();
  }
}

/** Spawn a napalm pool at (x, y). No-op when the pool cap is reached —
 *  the oldest pool burns out to make room. v4.32.0: the new pool also
 *  arms its looping fire-crackle SFX for its lifetime. */
export function spawnFireZone(game, x, y) {
  if (game.fireZones.length >= 12) game.fireZones.shift();
  game.fireZones.push(new FireZone(x, y, game));
  audio.fireCrackle(FIRE_ZONE.duration);
}
