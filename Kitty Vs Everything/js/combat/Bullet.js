// Filename: Bullet.js
// Kitty Vs Everything — v3.11.0
// Projectiles for both sides; supports pierce (rail), tracking (vulkan),
// shield-melt (plasma), and homing (aim-bot / super-weapon).
// v3.1.0: Replaced element with weapon type + per-weapon properties.
// v3.7.0: isNapalmRocket flag (E/J napalm rockets — visual carrier; the
//         damage is dealt as an instant AoE in fireNapalmRockets).
// v3.11.0: rocketKind ('stun' | 'napalm') + t clock — real flying rockets
//          (steered/detonated by the rocket modules).
// v4.32.0: WEAPON REDESIGN ART — the two rocket kinds no longer share the
//          generic rocket body: the stun rocket is now a TESA DART
//          (drawStunDart: slim cyan bolt with a white-hot core, jittering
//          electric whiskers and a crackling tail arc) and the napalm
//          rocket is now an INCENDIARY FIREBOMB (drawNapalmBomb: rust
//          shell with a glowing fuse, layered flame plume, embers).
export const VERSION = 'v4.32.0';
import Entity from '../core/Entity.js';
import { TAU, rand } from '../core/utils.js';
export default class Bullet extends Entity {
  constructor(opts) {
    super({ x: opts.x, y: opts.y, radius: opts.radius || 5, hp: 1, color: opts.color });
    this.vx = opts.vx;
    this.vy = opts.vy;
    this.damage = opts.damage ?? 10; // v3.11.0: ?? so 0-damage stun rockets stay 0
    this.weapon = opts.weapon || null;
    this.owner = opts.owner || null; // v3.20.0: the Player who fired this (score credit)
    this.friendly = opts.friendly !== false;
    this.life = opts.life || 2;
    this.pierce = opts.pierce || 0;
    this.homing = false;
    this.tracking = opts.tracking || 0;
    this.shieldMelt = opts.shieldMelt || 0;
    this.isStunRocket = false;      // legacy (v3.7.0) — superseded by rocketKind
    this.isNapalmRocket = false;    // legacy (v3.7.0) — superseded by rocketKind
    this.rocketKind = opts.rocketKind || null; // v3.11.0: 'stun' | 'napalm'
    this.t = 0;                     // v3.11.0: per-bullet clock (rocket visuals)
  }
  update(dt) {
    this.t += dt; // v3.11.0: rocket visual clock
    super.update(dt);
    this.life -= dt;
    if (this.life <= 0) this.alive = false;
  }
  draw(ctx) {
    // v3.11.0: rockets get full art; v4.32.0: per-kind art (dart / firebomb).
    if (this.rocketKind === 'stun' || this.rocketKind === 'napalm') {
      this.drawRocket(ctx);
      return;
    }
    ctx.save();
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = this.color;
    ctx.shadowColor = this.color;
    ctx.shadowBlur = this.pierce > 10 ? 14 : 8;
    ctx.beginPath();
    ctx.arc(this.x, this.y, this.radius, 0, TAU);
    ctx.fill();
    // Piercing beam trail
    if (this.pierce > 10) {
      const speed = Math.hypot(this.vx, this.vy);
      if (speed > 0) {
        const trailLen = Math.min(30, speed * 0.02);
        const tx = -this.vx / speed * trailLen;
        const ty = -this.vy / speed * trailLen;
        ctx.strokeStyle = this.color;
        ctx.lineWidth = this.radius * 1.5;
        ctx.lineCap = 'round';
        ctx.globalAlpha = 0.4;
        ctx.beginPath();
        ctx.moveTo(this.x, this.y);
        ctx.lineTo(this.x + tx, this.y + ty);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /**
   * v4.32.0: rocket art dispatch — the stun dart and the napalm firebomb
   * each have their own fully procedural draw (nose = -Y in local space).
   */
  drawRocket(ctx) {
    const a = Math.atan2(this.vy, this.vx);
    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.rotate(a + Math.PI / 2); // nose = -Y in local space
    ctx.globalAlpha = Math.min(1, this.life * 2);
    if (this.rocketKind === 'stun') this.drawStunDart(ctx);
    else this.drawNapalmBomb(ctx);
    ctx.restore();
  }

  /**
   * v4.32.0: TESA DART — slim electric bolt: cyan shell, white-hot core,
   * jittering whisker arcs along the body (regenerated every frame) and a
   * crackling tail discharge.
   */
  drawStunDart(ctx) {
    const flick = 0.65 + 0.35 * Math.sin(this.t * 42);
    // Electric aura
    ctx.shadowColor = '#8ef0ff';
    ctx.shadowBlur = 12 * flick;
    // Tail discharge — short jagged arc behind the dart
    ctx.strokeStyle = `rgba(142,240,255,${0.7 * flick})`;
    ctx.lineWidth = 1.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, 8);
    let py = 8;
    for (let k = 0; k < 3; k++) {
      py += 3 + Math.random() * 2;
      ctx.lineTo((Math.random() - 0.5) * 6, py);
    }
    ctx.stroke();
    // Slim bolt body
    ctx.shadowBlur = 9 * flick;
    ctx.fillStyle = '#0e7490';
    ctx.beginPath();
    ctx.moveTo(0, -11);
    ctx.lineTo(3.4, -3);
    ctx.lineTo(2.8, 8);
    ctx.lineTo(-2.8, 8);
    ctx.lineTo(-3.4, -3);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(179,255,245,0.9)';
    ctx.lineWidth = 1;
    ctx.stroke();
    // White-hot core
    ctx.shadowBlur = 10;
    ctx.fillStyle = '#eaffff';
    ctx.beginPath();
    ctx.arc(0, -2, 2.1, 0, TAU);
    ctx.fill();
    // Jittering whisker arcs (regenerated each frame — the crackle)
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(179,255,245,0.55)';
    ctx.lineWidth = 0.8;
    for (let i = 0; i < 3; i++) {
      let wx = (Math.random() < 0.5 ? -1 : 1) * (1.5 + Math.random() * 1.5);
      let wy = -8 + i * 5.5;
      ctx.beginPath();
      ctx.moveTo(wx, wy);
      for (let k = 0; k < 3; k++) {
        wx += (Math.random() - 0.5) * 5;
        wy += 2 + Math.random() * 2;
        ctx.lineTo(wx, wy);
      }
      ctx.stroke();
    }
  }

  /**
   * v4.32.0: INCENDIARY FIREBOMB — rust bomb shell with a glowing fuse and
   * a layered flame plume behind it (outer red → orange → yellow core,
   * each layer flickering on its own phase) plus a couple of embers.
   */
  drawNapalmBomb(ctx) {
    // Flame plume (three flickering teardrop layers behind the shell)
    const layers = [
      { c: `rgba(255,61,0,0.5)`, w: 4.6, h: 13 },
      { c: `rgba(255,145,0,0.65)`, w: 3.4, h: 9 },
      { c: `rgba(255,213,79,0.8)`, w: 2.1, h: 5.5 },
    ];
    layers.forEach((L, i) => {
      const fl = 0.6 + 0.4 * Math.sin(this.t * 22 + i * 1.7);
      const h = L.h * fl;
      ctx.fillStyle = L.c;
      ctx.beginPath();
      ctx.moveTo(-L.w, 5);
      ctx.quadraticCurveTo(-L.w - 1.5, 5 + h * 0.55, 0, 5 + h);
      ctx.quadraticCurveTo(L.w + 1.5, 5 + h * 0.55, L.w, 5);
      ctx.closePath();
      ctx.fill();
    });
    // Heat glow around the shell
    ctx.shadowColor = '#ff9100';
    ctx.shadowBlur = 13;
    // Rust bomb shell
    ctx.fillStyle = '#8d2c0b';
    ctx.beginPath();
    ctx.arc(0, 0, 5.4, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,178,122,0.85)';
    ctx.lineWidth = 1;
    ctx.stroke();
    // Shell highlight
    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(255,214,170,0.5)';
    ctx.beginPath();
    ctx.arc(-1.6, -1.8, 1.7, 0, TAU);
    ctx.fill();
    // Glowing fuse tip (flickering)
    const fuse = 0.5 + 0.5 * Math.sin(this.t * 30);
    ctx.shadowColor = '#ffd54f';
    ctx.shadowBlur = 8 * fuse;
    ctx.fillStyle = `rgba(255,245,157,${0.55 + 0.45 * fuse})`;
    ctx.beginPath();
    ctx.arc(0, -5.4, 1.3, 0, TAU);
    ctx.fill();
    // Embers
    ctx.shadowBlur = 0;
    ctx.fillStyle = `rgba(255,171,64,${0.4 + 0.4 * Math.sin(this.t * 17)})`;
    ctx.beginPath(); ctx.arc(rand(-6, 6), 7 + rand(0, 4), 1, 0, TAU); ctx.fill();
    ctx.fillStyle = `rgba(255,109,0,${0.4 + 0.4 * Math.cos(this.t * 19)})`;
    ctx.beginPath(); ctx.arc(rand(-5, 5), 9 + rand(0, 4), 0.8, 0, TAU); ctx.fill();
  }
}
