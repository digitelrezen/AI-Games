// Filename: EnemyStatusFx.js
// Kitty Vs Everything — v4.32.0
// VISIBLE WEAPON STATUS (the stun + napalm weapon redesign) — the status
// effects were previously invisible (a stunned enemy just froze; a burned
// enemy took DoT with no indication). Every enemy with stunTimer/burnTime
// > 0 gets a drawn overlay:
//   • STUN — electric crackle: 3 jittering mini-bolts orbiting the hull +
//     a floating zap icon above it (bobs for the full stun duration).
//   • BURN — a charring ember aura around the hull + 3 small flame licks
//     licking up over the sprite; intensity scales with burnTime.
// Called from Game.render's enemy loop (one extra pass — 19 or fewer
// entities, negligible cost). Host-side only: the LAN mirror does not sync
// status timers, so the mirror world simply has no overlays (the host —
// the player who fired the rockets — always sees them).
export const VERSION = 'v4.32.0';
import { TAU, clamp } from '../core/utils.js';
import { ROCKETS } from '../core/config.js';

export function drawEnemyStatus(e, ctx) {
  if (e.stunTimer > 0) drawStun(e, ctx);
  if (e.burnTime > 0) drawBurn(e, ctx);
}

/** STUN — crackling sparks around the hull + a floating zap icon. */
function drawStun(e, ctx) {
  const now = performance.now() * 0.001;
  ctx.save();
  ctx.translate(e.x, e.y);
  ctx.shadowColor = '#8ef0ff';
  ctx.shadowBlur = 7;
  // Crackle — 3 jittered mini-bolts orbiting the hull
  ctx.strokeStyle = 'rgba(179,255,245,0.85)';
  ctx.lineWidth = 1.4;
  ctx.lineCap = 'round';
  for (let i = 0; i < 3; i++) {
    const a = now * 9 + i * (TAU / 3);
    let px = Math.cos(a) * e.radius * 0.8;
    let py = Math.sin(a) * e.radius * 0.8;
    ctx.beginPath();
    ctx.moveTo(px, py);
    for (let k = 0; k < 3; k++) {
      px += Math.cos(a + Math.PI / 2) * 3 + (Math.random() - 0.5) * 5;
      py += Math.sin(a + Math.PI / 2) * 3 + (Math.random() - 0.5) * 5;
      ctx.lineTo(px, py);
    }
    ctx.stroke();
  }
  // Floating zap icon above the hull (bobs for the stun's full duration)
  ctx.translate(0, -e.radius - 12 + Math.sin(now * 8) * 2);
  ctx.fillStyle = '#eaffff';
  ctx.shadowBlur = 9;
  ctx.beginPath();
  ctx.moveTo(1.5, -6);
  ctx.lineTo(-2.5, 0.5);
  ctx.lineTo(-0.5, 0.5);
  ctx.lineTo(-1.5, 6);
  ctx.lineTo(2.5, -1);
  ctx.lineTo(0.5, -1);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/** BURN — charring ember aura + flame licks over the sprite. */
function drawBurn(e, ctx) {
  const frac = clamp((e.burnTime ?? 0) / ROCKETS.napalmBurn, 0, 1);
  const now = performance.now() * 0.001;
  ctx.save();
  ctx.translate(e.x, e.y);
  // Charring aura — dark ember glow around the hull
  const aura = ctx.createRadialGradient(0, 0, e.radius * 0.4, 0, 0, e.radius * 1.35);
  aura.addColorStop(0, `rgba(120,30,5,${0.35 * frac})`);
  aura.addColorStop(1, 'rgba(120,30,5,0)');
  ctx.fillStyle = aura;
  ctx.beginPath();
  ctx.arc(0, 0, e.radius * 1.35, 0, TAU);
  ctx.fill();
  // Flame licks — 3 teardrops licking up over the hull (own phase each)
  const spots = [
    [-e.radius * 0.5, 2],
    [0, -e.radius * 0.3],
    [e.radius * 0.5, 2],
  ];
  for (let i = 0; i < spots.length; i++) {
    const [ox, oy] = spots[i];
    const h = (7 + 5 * Math.abs(Math.sin(now * 11 + i * 1.9))) * (0.4 + 0.6 * frac);
    const sway = Math.sin(now * 7 + i * 2.6) * 2;
    ctx.fillStyle = i === 1
      ? `rgba(255,213,79,${0.75 * frac})`
      : `rgba(255,120,20,${0.7 * frac})`;
    ctx.beginPath();
    ctx.moveTo(ox - 3, oy);
    ctx.quadraticCurveTo(ox - 4 + sway, oy - h * 0.5, ox + sway, oy - h);
    ctx.quadraticCurveTo(ox + 4 + sway, oy - h * 0.5, ox + 3, oy);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}
