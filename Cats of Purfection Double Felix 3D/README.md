# Cats of Purfection Double Felix 3D

PVE action looter shooter — **Genetically Modified Super Cats with 9 lives**.
Up to 6 players on LAN. Explicit: destructible bodies, blood, gore.

Built with **Babylon.js + TypeScript + Vite**.

> Full design: see [`architecture.md`](./architecture.md).

## Quick start

```bash
npm install
npm run dev        # dev server → http://localhost:5173 (LAN-hosted)
npm run build      # validation gate: tsc --noEmit && vite build → dist/
npm run preview    # serve the packaged build → http://localhost:4173
```

## Controls

| Input | Action |
|---|---|
| Click canvas | Lock mouse (pointer lock) |
| Mouse | Look |
| W A S D | Move |
| Shift | Sprint |
| Space | Jump |
| Ctrl | Slide (sprinting) / crouch |
| Left mouse | Fire (active role weapon) |
| 1 / 2 / 3 | Weapon roles: primary / special / heavy |
| M | Full map |
| `` ` `` | Dev console (`help` for commands) |
| Esc | Release mouse |

## Mandatory rules

1. **Build validation** — after every code change, `npm run build` must
   pass before testing.

> The former no-screenshot policy was removed 2026-12-02 (environment
> upgrade): headless validation may use browser screenshots for visual
> checks, alongside console output + `window.__game` JS evaluation.

## Current state (backbone — tasks 1–5 done)

- **Displays:** any resolution — 1080p, 1440p, **3440×1440 ultrawide**
  (21:9) all render edge-to-edge undistorted (camera derives aspect from
  the viewport); HUD/radar/text scale with the render height (1080p
  baseline × ratio, clamped 1–1.5) so ultrawide text stays readable;
  everything re-anchors on window resize
- Test arena: lit grid ground, perimeter walls, cover barriers, pillars,
  glowing cat-eye landmark, soft shadows
- First-person controller (task 2): velocity-based grounded — bunny hop,
  jump buffer/coyote, contextual Ctrl slide/crouch; `Keybinds` data module
  (hold OR toggle per binding)
- Player profile + creation screen (task 3): localStorage `cop_profile_v1`,
  class picker with live avatar re-tint, name-gated start, auto-resume on
  reload
- **Actor model + co-op squad (task 4):** player and bots share one
  `Actor` + grounded controller fed by `Keybinds` or `BotBrain`
  (`MovementSource`); squad = 3 slots, `fill()` auto-fills cat bots (any
  class combo); bots follow / engage-nearest / revive; **nine lives
  removed** — lethal damage downs the player: a titan bot re-joins 12 m
  behind and runs to revive on the spot, or the 12 s timer respawns at the
  safe spot (3 s grace); `SegmentedBody` groups the avatar into 7
  gore-ready segments (task 7 groundwork)
- **HUD map:** top-left SQUAD/HP rows + **radar panel** (player centered,
  squad + enemy blips); **M toggles the full map** (70% centered, input
  gated while open); DOWN overlay with live revive line
- **Weapons:** 3 ROLES (primary/special/heavy) swapped on 1/2/3 (rebindable);
  the creation screen picks the loadout per role (click cycles); the profile
  remembers the last kit across runs (old profiles auto-migrate to class
  defaults); weapons are data (`GameConfig.weapons` — pistol/smg/staff/
  launcher, `HitscanWeapon` viewmodels); the full combat loop is wired —
  hits resolve through the `EntityRegistry` into the `DamagePipeline`,
  kills are credited, stats roll up (dev console: `loadout`)
- Test dummies in the arena; dev console: `map | kill | dummy [n] | dclear |
  killbot | squad | respawn`; `index.html` carries a `window.__errs`
  boot-error hook
- Gore/blood/destructible-body framework mapped (scaffolds in
  `src/effects/gore/`)
- **2026-12-02 (v8 audit fixes):** pistol viewmodel now renders in front
  of the camera (was behind it — invisible), lives HUD anchored top-left
  (was dead-center), test cat stands on the floor and faces spawn (was
  floating 1.7 m and facing 51° off), no-screenshot policy removed
