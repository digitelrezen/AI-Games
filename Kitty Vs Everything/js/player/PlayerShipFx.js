// Filename: PlayerShipFx.js
// Kitty Vs Everything — v3.80.0
// Shared cat-ship art FX: front-paw weapon pods, back-paw thruster pods,
// muzzle flashes. Used by both the main hull (PlayerShipArt) and the
// docked minis (PlayerMiniArt).
// v3.3.0: Extracted from PlayerRenderer.js (module split of oversized files).
// v3.8.0: Paws now read as real CAT PAWS — each pad is a fur base over a
//         shared drawPawPads() cluster: heart-shaped main metacarpal pad,
//         3 toe beans, and 3 curved white claw talons (front paws face
//         forward, rear paws face back and grip the thruster nozzle).
//         Pads use theme-independent pink so they read on any theme.
// v3.16.0: drawWeaponPaw reads the weapon animation state (WeaponAnim.js):
//         vulkanSpin spins the twin barrels, railCharge builds an energy
//         glow between the barrels, plasmaPulse pulses an emitter orb at
//         the muzzle. Docked (inert) minis pass anim = {} (no animation).
// v3.44.0: vulkan spin pivot fix — barrels now rotate around the center of
//         the barrel assembly (Gatling-style in-place spin) instead of the
//         paw center (which made them orbit like clock hands / weed-whacker).
// v3.46.0: PER-WEAPON PAW HARDPOINT LOOKS — drawWeaponPaw now renders a
//         distinct hardpoint per weapon: vulkan = twin rotating Gatling
//         barrels, plasma = short blue emitter pods, rail = single long
//         charge barrel with coil bands + charge glow. Barrel length is
//         per-weapon (WEAPONS[weapon].barrelLen; vulkan 15 / plasma 10 /
//         rail 22), matching PlayerHardpoints.getMuzzleTipOffsets.
// v3.72.2: PAW ART REMOVED from the weapon hardpoint (drawWeaponPaw) — the
//         front paws now show ONLY the weapon-specific barrel/pods (vulkan
//         twin Gatling / plasma emitters / rail charge barrel) on a clean
//         metal mount. The paw fur + paw pads (drawPawPads) are gone per
//         player request ("just hate the paw print/pods"). The weapon
//         barrels themselves are UNCHANGED — they still switch per weapon
//         via anim.weapon.
// v3.79.0: DOCK ARC COUPLER UPGRADE — drawDockArc moved here from
//         PlayerMiniArt.js (which now re-exports it) and upgraded from the
//         flat 3-pass sine bolt to a PROCEDURAL PULSING PLASMA ARC:
//         midpoint-displacement crackle (recursive subdivision + per-frame
//         random jitter + sine sway, endpoints pinned to the hulls), a
//         Math.sin energy pulse that breathes the core line width 1.5→3px
//         and swells the stroke alpha, and a cyan/blue canvas shadow glow
//         (shadowBlur / shadowColor) so the tether pops against deep space.
// v3.80.0 (v4.33.2): TRUE GATLING RING for the vulkan hardpoint — the v3.44.0
//         in-plane pivot still read as a windmill (two barrel LINES swinging
//         in the screen plane). drawVulkanBarrels now draws the M61-style
//         SIX-barrel cluster rotating around the FORWARD axis: every barrel
//         stays parallel to the nose while its ring position sweeps
//         (top-down projection with foreshortened depth axis + painter's
//         order so barrels pass in front of / behind each other; hexagonal
//         rest pose). Bullets/flashes still spawn at the paw-center tip
//         (PlayerHardpoints) — the cluster is centered on the paw.
export const VERSION = 'v3.80.0';
import { TAU } from '../core/utils.js';
import { hexA } from '../core/utils.js';
import { SHIP_GEOMETRY, WEAPONS } from '../core/config.js';

// ─── PAW PAD CLUSTER (main pad + toe beans + claws) ─────────────
// dir = -1 → toes point forward (-Y, front weapon paws)
// dir = +1 → toes point back   (+Y, rear thruster paws)
// The main pad is a heart: lobes toward the toes, tip toward the wrist.
function drawPawPads(ctx, px, py, dir) {
  const w = -dir; // wrist direction (main-pad tip points toward the wrist)
  // Main metacarpal pad (heart-shaped, theme-independent pink)
  ctx.fillStyle = '#f2a2ba';
  ctx.strokeStyle = 'rgba(96, 20, 52, 0.28)';
  ctx.lineWidth = 0.5;
  ctx.beginPath();
  ctx.moveTo(px, py - w * 0.9);
  ctx.bezierCurveTo(px - 3.0, py - w * 2.1, px - 2.5, py + w * 2.3, px, py + w * 3.2);
  ctx.bezierCurveTo(px + 2.5, py + w * 2.3, px + 3.0, py - w * 2.1, px, py - w * 0.9);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // Toe beans (3, arced on the toe side)
  const toes = [[-2.5, 2.3], [0, 3.0], [2.5, 2.3]]; // [dx, toe distance]
  ctx.fillStyle = '#f8bdd1';
  for (const [dx, td] of toes) {
    ctx.beginPath();
    ctx.arc(px + dx, py + dir * td, 1.05, 0, TAU);
    ctx.fill();
  }
  // Claws (short curved white talons extending past the toes)
  ctx.strokeStyle = 'rgba(255,255,255,0.95)';
  ctx.lineWidth = 0.9;
  ctx.lineCap = 'round';
  for (const [dx, td] of toes) {
    ctx.beginPath();
    ctx.moveTo(px + dx * 0.9, py + dir * (td - 0.6));
    ctx.quadraticCurveTo(px + dx * 1.15, py + dir * (td + 1.1), px + dx * 1.4, py + dir * (td + 2.0));
    ctx.stroke();
  }
}

// ═══════════════════════════════════════════════════════════
//  FRONT WEAPON HARDPOINT (v3.72.2: weapon barrels only — paw art removed)
// ═══════════════════════════════════════════════════════════
export function drawWeaponPaw(ctx, px, py, c, a, flash, weaponColor, anim = {}) {
  // v3.17.0: weapon animation state (WeaponAnim.js) — vulkanSpin /
  // railCharge / plasmaPulse. Docked minis now mirror the hull's anim.
  const spin = anim.vulkanSpin || 0;
  const charge = anim.railCharge || 0;
  const pulse = anim.plasmaPulse || 0;
  // v3.46.0: PER-WEAPON PAW HARDPOINT LOOKS — each weapon reads as a distinct
  // hardpoint on the front paws (vulkan = twin Gatling barrels, plasma = short
  // blue emitter pods, rail = single long charge barrel). Barrel length (local
  // -Y) from the paw to the muzzle tip is per-weapon (WEAPONS[weapon].barrelLen;
  // vulkan 15 / plasma 10 / rail 22), matching PlayerHardpoints.getMuzzleTipOffsets.
  const weapon = anim.weapon || 'vulkan';
  const BL = (WEAPONS[weapon] && WEAPONS[weapon].barrelLen) || SHIP_GEOMETRY.barrelLen;
  // ─── WEAPON-SPECIFIC BARRELS / PODS (drawn first, under the mount ring) ───
  if (weapon === 'plasma') {
    drawPlasmaPods(ctx, px, py, BL, weaponColor);
  } else if (weapon === 'rail') {
    drawRailBarrel(ctx, px, py, BL, weaponColor, charge);
  } else {
    drawVulkanBarrels(ctx, px, py, BL, spin);
  }
  // v3.72.3: TINY mount collar at the paw tip — the barrels emerge straight
  // out of the cat artwork; no big disc covering the paw.
  ctx.fillStyle = '#232a3d';
  ctx.strokeStyle = hexA(a, 0.45);
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.ellipse(px, py, 3.2, 2.8, 0, 0, TAU);
  ctx.fill();
  ctx.stroke();
  // v3.72.2: PAW ART REMOVED — the front hardpoint shows ONLY the
  // weapon-specific barrel/pods (drawn above) on the metal mount ring.
  // No paw fur / paw pads here. Barrels still switch per weapon via
  // anim.weapon (no changes to the weapon art itself).
  // ─── RAIL CHARGE GLOW (charge-up visual at the barrel tip, drawn on top) ───
  if (weapon === 'rail' && charge > 0.02) {
    const cy = py - BL;
    const cg = ctx.createRadialGradient(px, cy, 0, px, cy, 4 + 8 * charge);
    cg.addColorStop(0, hexA('#ffffff', 0.85 * charge));
    cg.addColorStop(0.5, hexA(weaponColor, 0.6 * charge));
    cg.addColorStop(1, hexA(weaponColor, 0));
    ctx.fillStyle = cg;
    ctx.beginPath();
    ctx.arc(px, cy, 4 + 8 * charge, 0, TAU);
    ctx.fill();
  }
  // ─── PLASMA PULSE (emitter glow at both pod tips, drawn on top) ───
  if (weapon === 'plasma' && pulse > 0.02) {
    const pr = 2.5 + 3.5 * pulse;
    for (const sx of [-3.2, 3.2]) {
      const my = py - BL;
      const mg = ctx.createRadialGradient(px + sx, my, 0, px + sx, my, pr * 2.2);
      mg.addColorStop(0, hexA(weaponColor, 0.9 * pulse));
      mg.addColorStop(0.5, hexA(weaponColor, 0.5 * pulse));
      mg.addColorStop(1, hexA(weaponColor, 0));
      ctx.fillStyle = mg;
      ctx.beginPath();
      ctx.arc(px + sx, my, pr * 2.2, 0, TAU);
      ctx.fill();
    }
  }
  // Muzzle flash (this hardpoint is firing) — at the barrel tips
  if (flash > 0) {
    drawMuzzleFlash(ctx, px, py - BL, Math.min(1, flash / 0.07), weaponColor);
  }
}

// ─── v4.33.2: VULKAN — true Gatling ring (M61-style six barrels) ───
// The cluster rotates around the FORWARD axis (the nose direction), not in
// the screen plane: every barrel STAYS PARALLEL to the nose while its
// position sweeps the ring. The old twin-barrel art swung the two barrel
// LINES around the assembly center — a clock-hand / windmill look in top-
// down view. Here the ring lies in the plane perpendicular to the nose:
//   x_i = R·cos(θ),  z_i = R·sin(θ),  θ = spin + i·(TAU/6)
// Top-down orthographic projection with a slight camera tilt: the ring's
// depth axis (ship "up") is foreshortened by K — z+ (near the camera,
// which sits ABOVE the ship) projects toward the nose (-Y on screen), z−
// toward the tail. Because base and tip share the same z-offset each
// barrel projects to a straight line parallel to the nose axis. Painter's
// order (sorted by z, far → near) swaps barrels in front of / behind
// each other as the ring rotates. Rest pose (spin = 0) is a hexagon.
function mixHex(a, b, t) {
  const c = [1, 3, 5].map(i =>
    Math.round(parseInt(a.slice(i, i + 2), 16) +
      (parseInt(b.slice(i, i + 2), 16) - parseInt(a.slice(i, i + 2), 16)) * t));
  return '#' + c.map(v => v.toString(16).padStart(2, '0')).join('');
}
function drawVulkanBarrels(ctx, px, py, BL, spin) {
  const N = 6;                  // M61 Vulcan: six-barrel cluster
  const R = BL * 0.24;          // ring radius (scales with barrel length)
  const K = 0.45;               // foreshorten factor for the ring's depth axis
  const BW = 2.4;               // barrel stroke width
  const cx = px, cy = py - 1.5; // ring center (barrel-base plane, local y=-1.5)
  const ringLen = BL - 1.5;     // barrel base(-1.5) → tip(-BL)
  // Guide ellipse — the path the barrel bases trace (faint, under the
  // barrels: it lies in the base plane, so it correctly tucks under each
  // barrel at its base point).
  ctx.strokeStyle = hexA('#5a6a8c', 0.30);
  ctx.lineWidth = 0.7;
  ctx.beginPath(); ctx.ellipse(cx, cy, R, R * K, 0, 0, TAU); ctx.stroke();
  // Painter items: the six barrels (far → near; camera above ⇒ z+ nearest)
  const items = [];
  for (let i = 0; i < N; i++) {
    const th = spin + i * TAU / N;
    items.push({ z: R * Math.sin(th), x: R * Math.cos(th) });
  }
  items.sort((a, b) => a.z - b.z);
  for (const it of items) {
    const sx = cx + it.x;
    const sy = cy - it.z * K;    // base & tip share the z-offset ⇒ parallel to the nose
    const t = 0.5 + it.z / (2 * R); // 0 = far (tail side), 1 = near (nose side)
    const w = BW * (1 + (t - 0.5) * 0.22); // subtle perspective swell
    // Barrel body (near reads as brighter metal, far darker)
    ctx.strokeStyle = mixHex('#2e3549', '#424c6e', t);
    ctx.lineWidth = w;
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx, sy - ringLen); ctx.stroke();
    // Barrel highlight (lighter core for a 3D metal read)
    ctx.strokeStyle = hexA('#8fa0c4', 0.30 + 0.45 * t);
    ctx.lineWidth = w * 0.38;
    ctx.beginPath(); ctx.moveTo(sx, sy - 0.7); ctx.lineTo(sx, sy - ringLen + 1.2); ctx.stroke();
    // Muzzle ring (at the barrel tip)
    ctx.fillStyle = '#9fb0cc';
    ctx.beginPath(); ctx.arc(sx, sy - ringLen, 1.1, 0, TAU); ctx.fill();
  }
}

// ─── v3.46.0: PLASMA — short blue emitter pods (twin) ───
function drawPlasmaPods(ctx, px, py, BL, weaponColor) {
  const SP = 3.2;   // half-spacing between the twin pods
  const PW = 4.6;   // pod width
  for (const sx of [-SP, SP]) {
    const cx = px + sx;
    const topY = py - BL;
    // Pod body (rounded top) — plain rect + arc (no global roundRect helper)
    ctx.fillStyle = '#1c2540';
    ctx.beginPath();
    ctx.moveTo(cx - PW / 2, py);
    ctx.lineTo(cx - PW / 2, topY + PW / 2);
    ctx.arc(cx, topY + PW / 2, PW / 2, Math.PI, 0);
    ctx.lineTo(cx + PW / 2, py);
    ctx.closePath();
    ctx.fill();
    // Glowing emitter core (blue) at the pod mouth
    ctx.fillStyle = hexA(weaponColor, 0.9);
    ctx.beginPath();
    ctx.arc(cx, topY + PW / 2, PW * 0.34, 0, TAU);
    ctx.fill();
    // Core highlight
    ctx.fillStyle = hexA('#ffffff', 0.75);
    ctx.beginPath();
    ctx.arc(cx, topY + PW / 2, PW * 0.15, 0, TAU);
    ctx.fill();
  }
}

// ─── v3.46.0: RAIL — single long charge barrel with coil bands ───
function drawRailBarrel(ctx, px, py, BL, weaponColor, charge) {
  const BW = 4.0;   // barrel width
  // Barrel body (dark metal, single central barrel)
  ctx.strokeStyle = '#39415c';
  ctx.lineWidth = BW;
  ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(px, py - 1.5); ctx.lineTo(px, py - BL); ctx.stroke();
  // Barrel highlight (lighter core)
  ctx.strokeStyle = '#5a6a8c';
  ctx.lineWidth = BW * 0.38;
  ctx.beginPath(); ctx.moveTo(px, py - 2.2); ctx.lineTo(px, py - BL + 1.2); ctx.stroke();
  // Muzzle ring (at the barrel tip)
  ctx.fillStyle = '#9fb0cc';
  ctx.beginPath(); ctx.arc(px, py - BL, 2.0, 0, TAU); ctx.fill();
  // Charge coil bands (rail-specific; brighten as the cannon charges)
  ctx.strokeStyle = hexA(weaponColor, 0.3 + 0.5 * charge);
  ctx.lineWidth = 1.2;
  for (let i = 1; i <= 3; i++) {
    const by = py - BL * (i / 4);
    ctx.beginPath();
    ctx.moveTo(px - BW / 2 - 0.8, by);
    ctx.lineTo(px + BW / 2 + 0.8, by);
    ctx.stroke();
  }
}

// ═══════════════════════════════════════════════════════════
//  MUZZLE FLASH (radial glow + sparks in the weapon's color)
// ═══════════════════════════════════════════════════════════
export function drawMuzzleFlash(ctx, mx, my, k, color) {
  const r = 7 * (0.6 + 0.4 * k);
  const g = ctx.createRadialGradient(mx, my, 0, mx, my, r);
  g.addColorStop(0, 'rgba(255,255,255,0.95)');
  g.addColorStop(0.35, hexA(color, 0.85 * k));
  g.addColorStop(1, hexA(color, 0));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(mx, my, r, 0, TAU);
  ctx.fill();
  // Sparks
  ctx.strokeStyle = `rgba(255,255,255,${0.8 * k})`;
  ctx.lineWidth = 1;
  ctx.lineCap = 'round';
  for (let i = 0; i < 4; i++) {
    const ang = i * TAU / 4 + TAU / 8;
    ctx.beginPath();
    ctx.moveTo(mx + Math.cos(ang) * 2, my + Math.sin(ang) * 2);
    ctx.lineTo(mx + Math.cos(ang) * (4 + 3 * k), my + Math.sin(ang) * (4 + 3 * k));
    ctx.stroke();
  }
}

// ═══════════════════════════════════════════════════════════
//  BACK PAW (thruster rocket pod: nozzle + ember + flame)
// ═══════════════════════════════════════════════════════════
export function drawThrusterPaw(ctx, fx, fy, flicker, flameFlicker, boostGlow, c, a) {
  const thrustOn = flameFlicker > 0;
  // Rocket flame (from the nozzle)
  if (thrustOn) {
    const flameLen = (10 + 8 * flameFlicker) * boostGlow;
    const flameW = 3.5 * (boostGlow > 1 ? 1.25 : 1);
    const base = fy + 5.5;
    const fg = ctx.createLinearGradient(0, base, 0, base + flameLen);
    fg.addColorStop(0, 'rgba(255, 255, 220, 0.95)');
    fg.addColorStop(0.3, 'rgba(255, 180, 50, 0.85)');
    fg.addColorStop(0.7, 'rgba(255, 90, 10, 0.55)');
    fg.addColorStop(1, 'rgba(255, 30, 0, 0)');
    ctx.fillStyle = fg;
    ctx.beginPath();
    ctx.moveTo(fx - flameW, base);
    ctx.lineTo(fx, base + flameLen);
    ctx.lineTo(fx + flameW, base);
    ctx.closePath();
    ctx.fill();
    // Hot core
    ctx.fillStyle = `rgba(255, 255, 255, ${0.55 * flameFlicker})`;
    ctx.beginPath();
    ctx.moveTo(fx - flameW * 0.4, base);
    ctx.lineTo(fx, base + flameLen * 0.55);
    ctx.lineTo(fx + flameW * 0.4, base);
    ctx.closePath();
    ctx.fill();
    // Boost halo
    if (boostGlow > 1) {
      const bg = ctx.createRadialGradient(fx, base + 4, 0, fx, base + 4, 12);
      bg.addColorStop(0, 'rgba(255,190,60,0.5)');
      bg.addColorStop(1, 'rgba(255,90,0,0)');
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.arc(fx, base + 4, 12, 0, TAU);
      ctx.fill();
    }
  }
  // Nozzle (dark)
  ctx.fillStyle = '#39415c';
  ctx.beginPath();
  ctx.ellipse(fx, fy + 4, 4.5, 3.5, 0, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#121623';
  ctx.beginPath();
  ctx.ellipse(fx, fy + 4.8, 3, 2.4, 0, 0, TAU);
  ctx.fill();
  // Idle ember glow (engine always hot)
  const eg = ctx.createRadialGradient(fx, fy + 5, 0, fx, fy + 5, 6 * flicker);
  eg.addColorStop(0, `rgba(255, 200, 70, ${0.5 * flicker})`);
  eg.addColorStop(1, 'rgba(255, 80, 0, 0)');
  ctx.fillStyle = eg;
  ctx.beginPath();
  ctx.ellipse(fx, fy + 5, 5 * flicker, 6 * flicker, 0, 0, TAU);
  ctx.fill();
  // v3.72.3: TINY mount collar at the paw tip (no big disc over the paw art)
  ctx.fillStyle = '#232a3d';
  ctx.strokeStyle = 'rgba(0,0,0,0.3)';
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.arc(fx, fy, 3.2, 0, TAU);
  ctx.fill();
  ctx.stroke();
  // Paw fur (theme color, cradles the pads — overlaps the nozzle lip)
  ctx.fillStyle = c;
  ctx.beginPath();
  ctx.ellipse(fx, fy - 0.3, 5.5, 4.7, 0, 0, TAU);
  ctx.fill();
  // Cat paw: main pad + toe beans + claws (toes back, +Y — gripping the nozzle)
  drawPawPads(ctx, fx, fy, 1);
}

// ═══════════════════════════════════════════════════════════
//  THRUSTER FLAME (v3.47.0: simplified rear thruster — no paw art)
//  The rear legs + short tail sit close together on the centerline; the
//  harsh paw-pad pods read poorly at that spacing, so the main hull now
//  draws a clean rocket flame + small nozzle instead of the full paw pod.
//  The flame only shows while thrusting (flameFlicker > 0); a faint idle
//  ember keeps the engine reading as hot at rest.
// ═══════════════════════════════════════════════════════════
export function drawThrusterFlame(ctx, fx, fy, flicker, flameFlicker, boostGlow) {
  const thrustOn = flameFlicker > 0;
  // Rocket flame (from the nozzle, pointing back +Y)
  if (thrustOn) {
    const flameLen = (10 + 8 * flameFlicker) * boostGlow;
    const flameW = 3.5 * (boostGlow > 1 ? 1.25 : 1);
    const base = fy + 4;
    const fg = ctx.createLinearGradient(0, base, 0, base + flameLen);
    fg.addColorStop(0, 'rgba(255, 255, 220, 0.95)');
    fg.addColorStop(0.3, 'rgba(255, 180, 50, 0.85)');
    fg.addColorStop(0.7, 'rgba(255, 90, 10, 0.55)');
    fg.addColorStop(1, 'rgba(255, 30, 0, 0)');
    ctx.fillStyle = fg;
    ctx.beginPath();
    ctx.moveTo(fx - flameW, base);
    ctx.lineTo(fx, base + flameLen);
    ctx.lineTo(fx + flameW, base);
    ctx.closePath();
    ctx.fill();
    // Hot core
    ctx.fillStyle = `rgba(255, 255, 255, ${0.55 * flameFlicker})`;
    ctx.beginPath();
    ctx.moveTo(fx - flameW * 0.4, base);
    ctx.lineTo(fx, base + flameLen * 0.55);
    ctx.lineTo(fx + flameW * 0.4, base);
    ctx.closePath();
    ctx.fill();
    // Boost halo
    if (boostGlow > 1) {
      const bg = ctx.createRadialGradient(fx, base + 4, 0, fx, base + 4, 12);
      bg.addColorStop(0, 'rgba(255,190,60,0.5)');
      bg.addColorStop(1, 'rgba(255,90,0,0)');
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.arc(fx, base + 4, 12, 0, TAU);
      ctx.fill();
    }
  }
  // Nozzle (small dark ellipse — anchors the flame, no paw / mount ring)
  ctx.fillStyle = '#39415c';
  ctx.beginPath();
  ctx.ellipse(fx, fy + 3.5, 3.5, 2.8, 0, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#121623';
  ctx.beginPath();
  ctx.ellipse(fx, fy + 4, 2.2, 1.8, 0, 0, TAU);
  ctx.fill();
  // Idle ember glow (engine always hot)
  const eg = ctx.createRadialGradient(fx, fy + 4, 0, fx, fy + 4, 5 * flicker);
  eg.addColorStop(0, `rgba(255, 200, 70, ${0.45 * flicker})`);
  eg.addColorStop(1, 'rgba(255, 80, 0, 0)');
  ctx.fillStyle = eg;
  ctx.beginPath();
  ctx.ellipse(fx, fy + 4, 4 * flicker, 5 * flicker, 0, 0, TAU);
  ctx.fill();
}
/**
 * v3.79.0: DOCK ARC COUPLER — procedural pulsing plasma arc from the docked
 * mini to the main hull (moved here from PlayerMiniArt.js, which re-exports
 * it). Pure art, no game state: driven by the game clock (mini.game.time).
 * Drawn BEHIND the ships (PlayerRenderer) so it reads as a tether, not a
 * projectile.
 *
 *  • Midpoint-displacement crackle: the straight mini→hull vector is
 *    recursively subdivided (3 levels → 8 segments) and every inserted
 *    midpoint is displaced along its sub-segment normal by a per-frame
 *    random jitter (± amplitude, halved per level) plus a slow sine sway —
 *    the bolt re-crackles every frame like real electricity. Endpoints stay
 *    pinned to the two hulls (the "latch" points).
 *  • Energy pulse: Math.sin(t) drives the draw — the white-hot core line
 *    width breathes 1.5→3px while stroke alpha and the cyan shadowBlur
 *    swell together, so the tether reads as an active energy draw. A
 *    per-side phase (mini.side) keeps the L/R arcs out of sync.
 *  • Glow: layered strokes (wide cyan halo → mid plasma → white-hot core)
 *    with ctx.shadowBlur / shadowColor in cyan/blue so the connection pops
 *    against deep space.
 */
export function drawDockArc(ctx, mini, player) {
  const t = (mini.game && mini.game.time) || 0;
  const x0 = mini.x, y0 = mini.y;
  const x1 = player.x, y1 = player.y;
  const len = Math.hypot(x1 - x0, y1 - y0) || 1;
  // ── Energy pulse (Math.sin) — width 1.5→3px, alpha + glow swell ──
  const pulse = 0.5 + 0.5 * Math.sin(t * 7 + (mini.side || 0) * 1.3);
  // ── Midpoint-displacement crackle (endpoints pinned to the hulls) ──
  let pts = [{ x: x0, y: y0 }, { x: x1, y: y1 }];
  let amp = len * 0.2;
  for (let level = 0; level < 3; level++) {
    const next = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const sx = b.x - a.x, sy = b.y - a.y;
      const sl = Math.hypot(sx, sy) || 1;
      const snx = -sy / sl, sny = sx / sl; // sub-segment unit normal
      const off = (Math.random() * 2 - 1) * amp
        + Math.sin(t * 13 + i * 2.1 + level) * amp * 0.3;
      next.push(a, { x: (a.x + b.x) / 2 + snx * off, y: (a.y + b.y) / 2 + sny * off });
    }
    next.push(pts[pts.length - 1]);
    pts = next;
    amp *= 0.5;
  }
  const trace = () => {
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  };
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // Cyan/blue canvas shadow glow so the tether pops against deep space
  ctx.shadowColor = 'rgba(0, 229, 255, 0.9)';
  // 1) Wide cyan halo (outer glow)
  ctx.shadowBlur = 10 + 10 * pulse;
  ctx.strokeStyle = `rgba(0, 170, 255, ${0.16 + 0.16 * pulse})`;
  ctx.lineWidth = 5 + 3 * pulse;
  trace(); ctx.stroke();
  // 2) Mid plasma (cyan)
  ctx.shadowBlur = 6 + 6 * pulse;
  ctx.strokeStyle = `rgba(0, 229, 255, ${0.45 + 0.35 * pulse})`;
  ctx.lineWidth = 2.5 + 1.5 * pulse;
  trace(); ctx.stroke();
  // 3) White-hot core — pulses 1.5→3px
  ctx.shadowBlur = 3 + 3 * pulse;
  ctx.strokeStyle = `rgba(255, 255, 255, ${0.7 + 0.3 * pulse})`;
  ctx.lineWidth = 1.5 + 1.5 * pulse;
  trace(); ctx.stroke();
  // Coupling nodes at each end (the "latch" points)
  ctx.shadowBlur = 8;
  ctx.fillStyle = `rgba(180, 240, 255, ${0.75 + 0.25 * pulse})`;
  const nr = 1.8 + 0.9 * pulse;
  ctx.beginPath(); ctx.arc(x0, y0, nr, 0, TAU); ctx.fill();
  ctx.beginPath(); ctx.arc(x1, y1, nr, 0, TAU); ctx.fill();
  ctx.restore();
}

