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
| Click / press LMB on canvas | Lock mouse (pointer lock) |
| Mouse | Look |
| W A S D | Move |
| Shift | Sprint |
| Space | Jump |
| C | Slide (sprinting) / crouch |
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

## Current state (2026-12-17 — hotel era + input rework; architecture entries 49–50)

- **Hotel test map** (`?map=hotel` / MAP button): 8-storey staged build — 4 U-turn stair cores, central elevator shaft (ride-tested; car/suite doors pending go), 48 furnished suites, CC0 prop + texture kit
- **Input rework (12-17):** "cannot ADS and shoot at the same time" RESOLVED — triple-channel trigger (pointerdown + legacy mousedown + dup-chord detector), driver-proof ADS, shot queue through reload/cooldown, real reload/dryfire sounds
- **Diagnostics:** telemetry ON/OFF admin button + the INPUT SCOPE overlay (top-right, shows every event the game receives and what it did)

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
- **2026-12-03 → 12-05 (the playable game):** bipedal cyborg-cat avatar
  with bend/crouch/slide + first-person head cull; Esc pause menu (Resume /
  Class Select / Keybinds / Admin / Restart / Exit); admin panel + `__cop`
  command bus; data-driven enemy builder + A* pathfinding + procedural
  gait; endless PvE waves with tier scaling, leveling/XP/skill points and
  per-run history rolled into the profile; 13×9-slot inventory screen;
  melee punch (9/V); real CC0 audio (SFX bank + music, SFX-only default);
  10-gun roster with real glTF viewmodels, magazines + R reload; the
  10–70 m shooting-range sandbox (`gamemap <arena|range>` hot-swap) with
  accuracy telemetry to the LAN collector; visible pointer-lock recovery +
  recapture-shot + ADS latch across a lock drop
- **2026-12-05 (weapon slice):** `shotgun_short` joins the SPECIAL slot —
  the staged `k-weapon-shotgunshort.glb` (six pellets, fast pump, 45 m
  reach) completes the queued batch: the heavy MG / special shotgun / small
  2nd pistol were already in the roster as `mg` / `shotgun` / `compact`
- **2026-12-05 (ADS latch):** hold-RMB + click-LMB now survives a
  pointer-lock drop — if the capture dies while the RMB is physically held
  (the driver-combo drop the user's mouse produces), the controller re-latches
  ADS the moment the lock lands, and the recapture-shot fires the queued
  round, so the "right click and shoot" sequence lands as an ADS shot; the
  latch releases the instant the physical button clears (nothing sticks),
  and a plain RMB press while unlocked no longer zooms the view (ADS is
  now lock-gated). Root cause of the drop itself is outside the page
  (suspect: the mouse driver remapping the button combo — `keytest` in the
  admin panel logs each lock loss with the held buttons)
- **2026-12-05 (camera aim fix):** the v9.38 player-camera look is pinned
  with sign-flipped eulers (`rotation.set(-pitch, -yaw, 0)` + up-vector /
  reference-point pins) — v9's euler→matrix composition inverts v8's sign
  convention, so the un-flipped form rendered a mirrored world relative to
  the mouse-aimed firing ray at any turned angle (gotcha 3 in the
  architecture log is the named convention; entry 42 has the full trace).
  Aim, render and hitscan now agree at every yaw/pitch — verified by a
  probe projecting to dead screen centre and a real locked shot landing on
  the aimed range target with zero stray hits
- **2026-12-05 (driver-proof input recovery + range default):** the
  user's real telemetry showed their mouse driver corrupts the DOM
  `buttons` mask (an RMB press arrives as `buttons=2`, not 4) AND kills
  the browser's synthesized `click` after a button combo — so pointer-lock
  recovery now triggers on the raw LMB **press** (no click needed), the ADS
  latch reads per-button press-tracking (`userHeld`) the driver cannot
  corrupt instead of the mask, and the programmatic auto-retry is gone (a
  non-gesture request is refused and restarts Chrome's cooldown, shooting
  the user's own clicks in the foot). New `lockreq`/`lockres` telemetry
  shows which path recaptured the lock (`click` / `pdown` / `resume`).
  The default map is now the **shooting range** (quiet sandbox — no
  chasing waves, per the user); the pause-menu map button or `gamemap
  arena` switches to the TDM arena (a map choice saved by a previous
  session still wins over the default — switch it once if you still land
  in TDM)
- **2026-12-05 (the trapped-mouse rework):** the telemetry proved it —
  holding crouch (Ctrl) and tapping W hit the browser's **reserved
  Ctrl+W** (no page can block a reserved shortcut), which closed the tab:
  the 20:12 session shows the lone Ctrl keydown, then the session simply
  ends. How every browser FPS avoids this: **gameplay input only runs
  while the pointer is locked**, and crouch is **C** (never a modifier).
  So now: losing the lock (Esc, Alt, a driver drop, the context menu)
  kills ALL gameplay input until you click to capture again — the
  "MOUSE NOT CAPTURED — CLICK TO CAPTURE" banner shows the whole time
  (it could never show before), nothing sticks, and no key combo can
  reach a browser shortcut mid-game. **Crouch moves from Ctrl to C**
  (your saved binding migrates automatically on next load; Ctrl stays
  available in the keybind screen if you want it back — in a normal tab
  Ctrl+W will always close the tab, the only real escape hatches are
  installing the page as an app / PWA, or Chromium's keyboard lock in
  fullscreen). Right-click context-menu suppression went window-wide,
  and a half-written profile can no longer blank the page (it falls
  back to character creation)
- **2026-12-05 → 12-06 (traversal kit, grenades, reload SFX):** the
  training map grew a full traversal kit — platforms + stairs, two
  DOWN-only ziplines, an E-toggle elevator carrying the player, swing
  doors (`DoorEntity`, collider spliced live on open), wall toggles,
  grenade-shaped pickups, and a dive/prone (Z or Mouse5) with recorded
  thud SFX; thrown grenades (`Grenade.ts`: arc + bounce + fuse →
  damage/fire-zone/smoke); moving range targets at mixed heights/depths;
  the whole reload system moved into `WeaponBase` (mags per gun, R to
  reload, auto-reload on empty, phased start/end SFX, interruptible
  shotgun pump, per-shell ticks); accuracy telemetry lands range hits +
  distances in the LAN collector; admin panel grew its button-driven
  command rows/readouts; the audio pack swapped to numbered-variant
  files (missing semantic families fall back to the procedural synth by
  design)
- **2026-12-11 (the stairwell era — first LIVE deployment):** the
  staircase map became a real BUILDING — a full-height walled shell
  around the 6-level switchback tower (layout rects shared from
  `SwitchbackTower.ts`, the single source of truth both maps delegate
  to), **seven exit doors** (entrance + one per level, alternating
  sides, each opening onto a balcony with a 3-sided parapet; E to open,
  vertical floor tie-break picks the right level, colliders splice live)
  — verified in one pass and deployed to **CT 124 :3001**
  (`http://192.168.1.25:3001/?map=staircase`); same day: the fall-through
  fix (terminal velocity −24 m/s + swept-descent CCD — thin platforms no
  longer tunnel at speed), map-mesh disposal leak fix (hot-swaps no
  longer leak ghosts), the OOB ceiling raised (tall structures stay
  climbable), wave spawner excluded from the non-arena maps, and the
  map-selection system (MAP button in the pause menu cycles
  arena→range→training→staircase→ctf, persisted + `?map=` URL + `gamemap`
  console); CastleMap (courtyard + gate + interior/exterior stairs) and
  CTFMap (3-floor zigzag hotel) join the roster; version → **0.2.0**
  (architecture entries 46–48 carry the full traces)
