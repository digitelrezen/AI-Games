// Filename: ParticleSystem.js
// Kitty Vs Everything — v1.0.0
// Explosion particles + jagged lightning bolts (arc element visual).
// v4.32.0: + expanding shockwave rings (ring() — the stun electric ring and
// the napalm fireball bloom) and an optional vyBias on burst() (rising
// embers / drifting smoke for the redesigned rocket trails + fire pools).
// Everything else is unchanged.
export const VERSION = 'v1.0.0';
import { TAU, rand } from './utils.js';

export default class ParticleSystem {
  constructor() { this.parts = []; this.bolts = []; this.rings = []; }
  burst(x, y, opts = {}) {
    const { count = 12, color = '#fff', speed = 200, life = 0.6, size = 3, vyBias = 0 } = opts;
    for (let i = 0; i < count; i++) {
      const a = rand(0, TAU), s = rand(speed * 0.3, speed);
      this.parts.push({
        x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s + vyBias,
        life: rand(life * 0.5, life), maxLife: life, color, size: rand(size * 0.5, size),
      });
    }
  }
  lightning(x1, y1, x2, y2, color = '#b388ff') {
    const pts = [];
    const n = 6;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const j = (i === 0 || i === n) ? 0 : rand(-14, 14);
      pts.push([x1 + (x2 - x1) * t + j, y1 + (y2 - y1) * t + j]);
    }
    this.bolts.push({ pts, color, life: 0.18 });
  }
  /** v4.32.0: expanding shockwave ring (electric ring / fireball bloom). */
  ring(x, y, opts = {}) {
    const { r = 10, vr = 400, life = 0.3, color = '#fff', width = 3 } = opts;
    this.rings.push({ x, y, r, vr, life, maxLife: life, color, width });
  }
  update(dt) {
    for (const p of this.parts) { p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.96; p.vy *= 0.96; p.life -= dt; }
    this.parts = this.parts.filter(p => p.life > 0);
    for (const b of this.bolts) b.life -= dt;
    this.bolts = this.bolts.filter(b => b.life > 0);
    for (const r of this.rings) { r.r += r.vr * dt; r.life -= dt; }
    this.rings = this.rings.filter(r => r.life > 0);
  }
  draw(ctx) {
    // Rings under the parts — the shockwave washes out behind the debris.
    for (const r of this.rings) {
      const k = Math.max(0, r.life / r.maxLife);
      ctx.globalAlpha = k;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = Math.max(0.5, r.width * (0.4 + 0.6 * k));
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.r, 0, TAU);
      ctx.stroke();
    }
    for (const p of this.parts) {
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
    }
    for (const b of this.bolts) {
      ctx.globalAlpha = Math.max(0, b.life / 0.18);
      ctx.strokeStyle = b.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(b.pts[0][0], b.pts[0][1]);
      for (const pt of b.pts) ctx.lineTo(pt[0][0], pt[0][1]);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
  clear() { this.parts = []; this.bolts = []; this.rings = []; }
}
