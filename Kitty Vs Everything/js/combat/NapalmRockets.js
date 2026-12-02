// Filename: NapalmRockets.js
// Kitty Vs Everything — v3.70.0 (module v1.0.0)
// MODULAR WEAPON ARCHITECTURE (Phase 3) — the NAPALM ROCKETS (E/J) extracted
// from js/combat/Rockets.js (v3.11.0 real flying rockets).
//
// v4.32.0 WEAPON REDESIGN — the napalm rocket is now an INCENDIARY FIREBOMB:
//   - Payload: twin straight-flying firebombs from the front-paw hardpoints
//     (ROCKETS.napalmChip 12 chip damage on a direct hit — unchanged).
//   - Flight: straight run with a real flame trail (layered flame puffs +
//     rising embers) + the Bullet.drawNapalmBomb art (rust shell, glowing
//     fuse, flickering plume). An enemy clipped in flight takes chip
//     damage, VISIBLE BURN for ROCKETS.napalmBurn (flame overlay + char,
//     EnemyStatusFx.js) and ignites a FireZone pool at its spot
//     (ROCKETS.igniteChance 0.75) before the full detonation.
//   - Impact: the 200px AoE damage burst (ROCKETS.napalmDamage 60,
//     mini-scaled — unchanged) is now a FIREBLOOM: expanding fireball
//     rings, a core flash, ember storm, the dedicated audio.napalmBlast()
//     (whoosh + low thump) and one lingering LIVING fire pool (FireZone.js
//     v4.32.0: dancing flame tongues, embers, smoke, looping crackle) that
//     keeps enemies visibly burning while they stand in it.
//   - Self-destruct at ROCKETS.life (2 s) — the impact IS the explosion.
//
// State ownership: none — the carrier bullets carry the flight state
// (velocity, t clock, life) and the cooldown lives on the Player
// (napalmCooldown, gated in PlayerWeapons.handleActionKeys). The
// module-level singleton (napalmRockets) serves every player, coop included.
export const VERSION = 'v1.0.0';
import { ROCKETS, MINI_SHIP } from '../core/config.js';
import { dist2 } from '../core/utils.js';
import { bus } from '../core/EventBus.js';
import { audio } from '../core/AudioSystem.js';
import { applyWeaponHit, onEnemyDeath } from './Combat.js';
import { spawnFireZone } from './FireZone.js';
import BaseRocket from './BaseRocket.js';

export default class NapalmRockets extends BaseRocket {
  get kind() { return 'napalm'; }

  /** Deploy the twin firebomb salvo from the front-paw hardpoints. */
  launch(game, player) {
    this._deploySalvo(game, player, {
      color: ROCKETS.napalmColor,
      damage: ROCKETS.napalmChip,
      weapon: 'napalm',
    });
  }

  /** v4.32.0: straight flight with a layered flame trail; ignite on clip. */
  steer(game, b, dt) {
    const target = this.nearestEnemy(game, b.x, b.y);
    if (target) {
      const rr = b.radius + target.radius + 4;
      if (dist2(b.x, b.y, target.x, target.y) < rr * rr) {
        // Direct hit: chip damage + a pool at the enemy's spot, then the
        // full AoE detonation.
        applyWeaponHit(game, target, b);
        // v4.32.0: a clipped enemy is VISIBLE burning (flame + char).
        target.burnTime = Math.max(target.burnTime ?? 0, ROCKETS.napalmBurn);
        if (Math.random() < ROCKETS.igniteChance) spawnFireZone(game, target.x, target.y);
        this.detonate(game, b, target.x, target.y);
        return;
      }
    }
    // Flame trail (layered puffs + rising embers — replaces the v3.11.0 dots)
    const a = Math.atan2(b.vy, b.vx);
    const tx = b.x - Math.cos(a) * 9, ty = b.y - Math.sin(a) * 9;
    if (Math.random() < 0.85) {
      game.particles.burst(tx, ty, {
        count: 1,
        color: Math.random() < 0.4 ? '#ffd54f' : (Math.random() < 0.5 ? '#ff9800' : '#ff5722'),
        speed: 24, life: 0.35, size: 3, vyBias: -30,
      });
    }
    if (Math.random() < 0.2) {
      game.particles.burst(tx, ty, {
        count: 1, color: '#ffb74d', speed: 16, life: 0.55, size: 1.5, vyBias: -46,
      });
    }
  }

  /** v4.32.0: AoE damage (mini-scaled) + firebloom FX + one living pool. */
  detonate(game, b, x, y) {
    b.alive = false;
    const dmg = Math.round(ROCKETS.napalmDamage * (1 + game.player.minis.length * MINI_SHIP.damageBonusPerMini));
    let burned = 0;
    for (const e of game.enemies) {
      if (!e.alive) continue;
      const rr = ROCKETS.napalmRadius + e.radius;
      if (dist2(x, y, e.x, e.y) < rr * rr) {
        e.flash = 0.3;
        // v4.32.0: scorched enemies carry the visible burn state
        e.burnTime = Math.max(e.burnTime ?? 0, ROCKETS.napalmBurn);
        e.applyDamage(dmg);
        game.particles.burst(e.x, e.y, { count: 10, color: ROCKETS.napalmColor, speed: 160, life: 0.45, size: 4 });
        burned++;
        if (!e.alive && !e.deathHandled) { e.deathHandled = true; onEnemyDeath(game, e, b.owner); }
      }
    }
    spawnFireZone(game, x, y);
    // Firebloom: double expanding fireball rings + core flash + ember storm
    game.particles.ring(x, y, { r: 14, vr: 460, life: 0.28, color: '#ff9800', width: 9 });
    game.particles.ring(x, y, { r: 5, vr: 240, life: 0.4, color: '#ffd54f', width: 4 });
    game.particles.burst(x, y, { count: 14, color: '#ffd54f', speed: 520, life: 0.3, size: 3 });
    game.particles.burst(x, y, { count: 28, color: ROCKETS.napalmColor, speed: 220, life: 0.55, size: 5 });
    game.particles.burst(x, y, { count: 10, color: '#ffb74d', speed: 90, life: 0.9, size: 2, vyBias: -50 });
    game.shake = Math.max(game.shake, 6);
    audio.napalmBlast();
    if (burned > 0) bus.emit('dmg', { x, y: y - 20, text: 'NAPALM x' + burned + ' | ' + burned * dmg + ' DMG', color: ROCKETS.napalmColor });
  }
}

/** Module-level singleton — stateless, serves every player (coop included). */
export const napalmRockets = new NapalmRockets();
