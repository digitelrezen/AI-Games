# Cats of Purfection Double Felix 3D — Architecture Log

> Living document. Update this log with every significant change.
> Last updated: 2026-12-02 (4) — **Task 2 done: movement system** — velocity-based grounded controller (bunny hop with preserved air velocity, jump buffer 0.15 s + coyote 0.1 s, contextual Ctrl: slide while running / crouch otherwise, hold OR toggle per binding) on a new data-driven `Keybinds` module. Headless-verified: walk 5.5 / sprint 9.0 / crouch 2.75 m/s, slide boost 9→13.5 decaying linearly, 3-hop chain at constant 9.0 in the air, buffered jump fires on landing. Earlier: roadmap v2 (gore task 4, portals in task 8) (§13/§15); no-screenshot policy removed; v8 fixes. **Step 1: project init, test arena, FPS controller, build validation.**

---

## 1. Project Overview

| | |
|---|---|
| **Genre** | PvE-first action looter shooter — open world with portals to maps/dungeons, PvP modes (TDM/CTF/Points), up to 6 players on LAN |
| **Theme** | Genetically Modified Super Cats with 9 lives |
| **Tone** | Violent & explicit — destructible bodies, blood, gore (see §7) |
| **Engine** | Babylon.js (WebGL) + TypeScript + Vite |
| **Project folder** | `C:\Dev\AI-GAMES\Cats of Purfection Double Felix 3D` |
| **Docs sandbox** | `C:\Dev\AI-GAMES\.cline` |

---

## 2. Hard Rules (MANDATORY — never break)

1. **Automated build validation.** After *every* code revision or file
   update, run `npm run build` (`tsc --noEmit && vite build`). A green build
   is the gate before any testing. Output lands in `dist/` (playable via
   `npm run preview` or any static server).

> **Policy change 2026-12-02:** the former rule 1 (no-screenshot policy) was
> **removed** after an environment upgrade. `ScreenshotGuard.ts` was deleted
> and tooling may now take browser screenshots for visual verification.
> Console output + `window.__game` JS evaluation remain the primary
> validation means; screenshots complement them.

---

## 3. Tech Stack

- **Babylon.js v8** (pinned) — `@babylonjs/core` (engine/scene),
  `@babylonjs/loaders` (GLTF/OBJ for future cat models), `@babylonjs/gui`
  (HUD/console), `@babylonjs/materials` (PBR/advanced materials for step 2+).
  **Why v8:** the GUI rewrite (new 2D API: Container/InputText, no
  `isThin`/`padding`/`TextInput`) shipped in v8; this codebase targets the
  v8 API. Re-evaluate v9 (further core renames) later.
- **TypeScript** (strict) — all game code
- **Vite** — dev server (`npm run dev`, LAN-hosted via `host: true`) and
  production build (`npm run build` → `dist/`)

---

## 4. Directory Structure

```
src/
├── main.ts                  # entry: loaders → Game boot
├── game/
│   ├── Game.ts              # orchestrator: engine, scene, loop, wiring
│   └── GameConfig.ts        # all tuning constants (speeds, arena, lives)
├── maps/
│   ├── MapBase.ts           # map contract + collider registry
│   ├── collision.ts         # arcade point-vs-AABB resolver
│   └── TestArena.ts         # Step-1 arena: grid ground, walls, cover, pillars
├── entities/
│   ├── EntityBase.ts        # root node + update hook
│   ├── player/
│   │   ├── Player.ts        # controller + lives + avatar wiring
│   │   ├── PlayerController.ts  # pointer-lock FPS camera, WASD, jump, collision
│   │   ├── NineLives.ts     # 9-lives mechanic (scaffold)
│   │   └── CatAvatar.ts     # procedural GM super-cat test model
│   ├── enemies/
│   │   └── EnemyBase.ts     # health/damage/die pipeline
│   └── bosses/
│       └── BossBase.ts      # phase system (1..N)
├── weapons/
│   ├── WeaponBase.ts        # viewmodel root, cooldown, fire() contract
│   ├── WeaponSlots.ts       # 3-slot manager
│   └── TestPistol.ts        # procedural viewmodel, hitscan, tracer, impact
├── abilities/
│   └── AbilityBase.ts       # cat powers contract (pounce, dash, ...)
├── loot/
│   └── LootTable.ts         # Rarity, ItemBase, weighted LootTable
├── events/
│   └── EventBus.ts          # decoupled pub/sub + canonical event names
├── effects/
│   └── gore/
│       ├── GoreSystem.ts    # gore manager (spray/pool/guts hooks)
│       └── DestructibleBody.ts  # ragdoll/segment destruction scaffold
├── ui/
│   └── HUD.ts               # crosshair, 9-lives, weapon, hints (Babylon GUI)
└── admin/
    ├── DevConsole.ts        # ` key console (help/lives/respawn/pos/lan/gore)
    ├── DebugOverlay.ts      # FPS/draw/mesh/position readout
    └── LanHooks.ts          # LAN status + API surface (relay in step 4)
```

---

## 5. Core Systems

### 5.1 Game loop
`Game.start()` runs `engine.runRenderLoop` → `update(dt)` (player, weapons,
gore, HUD, debug) → `scene.render()`. `dt` is clamped to 100 ms to survive
tab-switch spikes.

### 5.2 Display & scaling (ultrawide-safe)
- Canvas is CSS `100% × 100%` of the window (no fixed resolution).
- `window resize` → `engine.resize()` resizes the render buffer to the
  canvas client size.
- Babylon computes camera aspect from the viewport, so 1920×1080, 2560×1440,
  **3440×1440 ultrawide**, etc. all render **without distortion
  or stretching**. No letterboxing, no FOV hacks.

### 5.3 Player & 9 lives
- `PlayerController`: FreeCamera + pointer-lock mouse look (yaw/pitch) over
  the **task-2 velocity-based grounded model** — all input flows through the
  `Keybinds` module (`input/Keybinds.ts`, action→keys+hold/toggle, persisted);
  ground = snappy set + friction decay, air = velocity preserved (bunny hop),
  jump buffer/coyote, contextual Ctrl slide/crouch with eye-height shifts.
  AABB collision against map colliders.
- `NineLives`: 9 lives; `loseLife()` → respawn + `lives:changed` event;
  last life lost → `player:died`. HUD renders 🐱/💀 row from the event.
- `CatAvatar`: procedural GM super-cat (glowing eyes, wagging tail) placed
  near spawn as the **visible test model**.

### 5.4 Weapons
`WeaponSlots` (3 slots) → active `WeaponBase`. `TestPistol`: procedural
viewmodel parented to the camera, hitscan raycast, muzzle flash, tracer,
impact spark, recoil kick, `weapon:fired` / `weapon:hit` events.

### 5.5 Events
All cross-module communication goes through `EventBus`
(`src/events/EventBus.ts`) with canonical names in `GameEvents`.

---

## 6. Entity Framework

- `EntityBase` (root TransformNode + `update(dt)`) →
  - `EnemyBase`: health, `takeDamage()`, abstract `die()` (loot + gore hooks)
  - `BossBase extends EnemyBase`: phase system — evenly spaced health
    thresholds advance `phase` (1..maxPhases), `onPhaseEnter()` swaps
    attack patterns.
- Step 2+: enemy registry/spawner in `Game`, per-map spawn tables.

## 7. Gore & Destructible Body System (design map — explicit content)

All gore is **procedural** (particles + decals), no external assets.

| Component | File | Behavior |
|---|---|---|
| `GoreSystem` | `effects/gore/GoreSystem.ts` | Manager; `spawnBloodSpray / spawnBloodPool / spawnGuts`; global on/off |
| `BloodSpray` | (step 2) | ParticleSystem burst on hit — directional, volume scales with damage |
| `BloodPool` | (step 2) | Persistent surface decal; grows with accumulated damage; capped count + recycling |
| `GutsDecal` | (step 3) | Heavy-hit splatter decal + chunk particles |
| `DestructibleBody` | `effects/gore/DestructibleBody.ts` | Body = torso + limb segments; lethal hit → ragdoll (physics), segment detach, organ chunks, blood pool |

Wiring: `weapon:hit` → `GoreSystem.spawnBloodSpray(hitPoint, dir)`;
`EnemyBase.die()` → `DestructibleBody.destroy()` + `LootTable.roll()`.
Bosses: multi-stage destruction gated by `BossBase.phase`.

## 8. Abilities (cat powers)

`AbilityBase` (cooldown contract). Planned: **CatPounce** (dash damage),
**ClawDash** (melee arc), **NightVision**, **FelineAgility** (speed/jump
boost), **LifeSteal** (convert a lost life into a burst — 9-lives synergy).

## 9. Loot Framework

`Rarity` (Common→Legendary, color-coded), `ItemBase.applyTo(player)`,
`LootTable` weighted rolls with miss chance. Drop tables per enemy/boss
land in step 3.

## 10. LAN Multiplayer (up to 6 players)

- `LanHooks` (`admin/LanHooks.ts`): status machine
  (`disconnected/connecting/hosting/joined`), peer list, `maxPlayers = 6`.
- Plan: **host-authoritative WebSocket relay** (no dedicated server) —
  host simulates, clients send inputs, receive state snapshots; client-side
  interpolation + prediction. Vite `host: true` already exposes dev/preview
  on the LAN.
- Step 4: relay implementation + input/state protocol.

## 11. Admin / Developer Tools

- **DevConsole** — toggle with `` ` ``; commands: `help`, `lives [n]`,
  `respawn`, `pos`, `clear`, `lan`, `gore`. Opening releases pointer lock
  and gates player input.
- **DebugOverlay** — top-right: FPS, draw calls, mesh count, player pos,
  lives (4 Hz refresh).
- **LanHooks** — LAN status surface (see §10).
- `window.__game` — headless validation handle (state readback via JS
  evaluation; screenshots allowed for visual verification).

## 12. Build & Validation Workflow

```
npm install        # once
npm run dev        # dev server (LAN-hosted, port 5173)
npm run build      # VALIDATION GATE: tsc --noEmit && vite build → dist/
npm run preview    # serve the packaged build (port 4173)
```

- **Every code change → `npm run build` must pass** before testing.
- Headless validation: load the preview URL, read console messages,
  evaluate `window.__game` (mesh count, FPS, camera position, render size
  after resize to 3440×1440), and capture browser screenshots for visual
  checks (policy updated 2026-12-02).

## 13. Roadmap — agreed 2026-12-02, worked ONE TASK AT A TIME

Working agreement with the user: **no big-bang drops; placeholders are OK
where a system is immature, but every task must respect the structural
decisions in §15** — that's what keeps the backbone from fighting itself.
Each task is an independent commit; the list below is visible while working
on earlier items, so later shape is always known.

| # | Task | Why this order |
|---|------|----------------|
| 1 | **Bank the foundation batch.** The 2026-12-02 batch is on disk uncommitted (`systems/` stats/settings/inventory/pipeline/registry, `audio/` SFX synth + MP3 player, `GameFlow`, `LootDrop`, edits to `EntityBase`/`EventBus`/`GameConfig`/`LootTable`/`tsconfig`). Make it compile, build green, commit. No behavior change — `Game.ts` doesn't reference it yet. | Clean tree before new work |
| 2 | ~~**Movement system.**~~ **DONE 2026-12-02.** Velocity-based grounded controller: bunny hop (air velocity preserved, `airAcceleration` 0), custom jumps (jump buffer 0.15 s + coyote 0.1 s), contextual Ctrl (slide while running / crouch otherwise) with **hold OR toggle per binding** in the new `Keybinds` module. Verified headless (see header note). | Most load-bearing system; bots, PvP and all polish ride on it |
| 3 | **Actor model + bots.** Player and bots are the same `Actor` (team, health, score, visible `CatAvatar`, respawn rules) + simple AI movement; the actor root owns a **segmented body** (head/torso/arms/legs) ready for task 4. | The "see it in the world" test bed |
| 4 | **Destructible bodies + gore.** Segmented bodies: heavy hits **detach arms/legs/heads** (segments fly off as free bodies), death → ragdoll + organ chunks + blood spray + growing blood pools (§7). Shared by enemies, actors and later bosses. Physics approach (Babylon built-in vs homebrew impulse chunks) decided at task start. | The user's favorite spectacle — PvP deaths must look right before the modes task |
| 5 | **PvP modes.** Mode manager + **TDM → CTF → Team Point Control** as separate rules modules with scoreboards; bots fill teams; kills use the destructible body. | User-requested test vehicle for movement/gore "in action" |
| 6 | **Robust dev admin panel.** Replaces `DevConsole`: action registry (systems self-register commands), sections, live readouts, headless `__cop.run()` bridge. | Dev tool for everything above and below |
| 7 | **PvE loop.** Finish the foundation batch: `EnemyBase` damage events, `GruntEnemy` + spawner, player HP/lives model, damage pipeline wired into `Game`, grunt deaths run the destructible body, loot drops → inventory. | The MAIN game's core loop (PvE is the focus) |
| 8 | **Open world + portals + map importer.** Persistent hub world with **portal entities** → zones/dungeons; zone manager (load/unload, position continuity); all maps as DATA (bounds, colliders, spawns, objectives, portals, loot tables) + generic builder + sample importer; convert `TestArena` to data. | "Lots of maps, easy way to add them" + the portal structure the world needs |
| 9 | **Abilities (real).** `AbilityBase` implementation: CatPounce, ClawDash, FelineAgility, ... on the keybind system. | "There should already be an abilities module" |
| 10 | **Audio pass.** MP3 auto-discovery from `src/assets/audio/`, SFX tuning, music volume/ducking. | Soundtrack is MP3 |
| 11 | **LAN 6p.** Protocol design FIRST (host-authoritative relay, `KVE`'s ws relay as reference) — **including host-authoritative zone membership/transitions** — then implementation + net HUD. | Riskiest item — last |

**History:** Step 1 (done 2026-09, Cline): project init, rules, test arena,
FPS controller, visible cat avatar + pistol viewmodel, build validation.
2026-12-02 (1): v8 fixes — pistol viewmodel in front of camera (§14.1),
HUD lives top-left (§14.2), avatar grounded + facing (§14.3/14.4);
no-screenshot policy removed. 2026-12-02 (2): roadmap v1 — one task at a
time. 2026-12-02 (3): roadmap v2 — destructible/gore bodies became their own
task (4) and open-world portals folded into the map task (8); old step
2/3/4 items map to tasks 4, 7 and 11.

## 14. Babylon v8 Pitfalls (learned the hard way — 2026-12-02 headless audit)

1. **The camera looks down its LOCAL +Z axis** (left-handed convention).
   Anything parented to the camera must use **positive z to be in front**.
   The pistol viewmodel was at z=-0.55 → behind the camera → never rendered
   during all of step 1.
2. **TextBlock text placement moved to `textHorizontalAlignment` /
   `textVerticalAlignment`** — both default to CENTER/CENTER (the old
   implicit top-left is gone). The control's own `horizontalAlignment` /
   `verticalAlignment` only positions the control's BOX, and for a
   100%×100% control on a fullscreen ADT that is a no-op — setting it
   alone has no visible effect. The entire HUD (lives, weapon, hint, debug
   readout) rendered dead-center over the crosshair until every row was
   anchored with the *text* alignments.
3. **`rotation.y` mirrors `setTarget`'s forward convention.**
   `rotation.y = θ` maps local +Z to `(sin θ, 0, cos θ)`, while the camera's
   `setTarget`/`forward` uses `(-sin yaw, 0, cos yaw)`. Never copy an angle
   between the two representations; verify against engine readback.
   (Facing an entity: `rotation.y = Math.atan2(dir.x, dir.z)` where dir
   points from the entity at the target.)
4. **Absolute transforms are cached.** `getAbsolutePosition()` after a
   parent transform change returns STALE values until the scene renders —
   call `scene.render()` between the change and the read when validating.
5. **GUI v8 API shape:** `AdvancedDynamicTexture._rootContainer.children`
   (no `adt.children`), controls expose `widthInPixels`/`heightInPixels`,
   package layout is `@babylonjs/gui/2D/...`.

## 15. Design Goals & Structural Decisions (agreed 2026-12-02)

**Goals** (user — the checklist every task design is checked against;
additions land here the moment they're stated):

1. **PvE-focused looter shooter** (GM super cats, 9 lives) — the main game.
2. **PvP modes: Team Death Match, Capture the Flag, Team Point Control** —
   doubles as the test bed for movement/physics/animation "in action in
   the world" (bots + local player).
3. **Movement:** bunny hop, custom jumps, slide (Ctrl while running),
   crouch (Ctrl) — with **hold vs toggle selectable per binding** in
   keybinds.
4. **Gore: destructible body parts** — arms, legs and heads blow off;
   blood spray, pools, chunks. Explicit and a core presentation pillar
   ("i like gore").
5. **Open world with portals** — a hub world with portals into new
   maps/dungeons; zone hopping is part of the game loop.
6. **Lots of maps** — easy way to add maps/loot/etc. later; an importer
   to help.
7. **Abilities module** (scaffold exists: `abilities/AbilityBase.ts`).
8. **Robust dev/testing admin panel** ("for sure").
9. **MP3 soundtrack.**
10. **Backbone first** — all systems in place before content/design/polish
    ("before we really go ham").

**Structural decisions — lock these in early, retrofitting is expensive:**

1. **Movement = velocity-based grounded controller.** Preserve horizontal
   velocity while airborne (that IS bunny hop); jump buffer + coyote time;
   slide/crouch modify velocity + collision box + eye height. No camera
   hacks — bots, PvP and polish all build on this controller.
2. **Keybinds are data.** One config maps action → key(s) with a
   hold/toggle mode; movement, abilities and UI all read from it. Never
   scatter per-feature key listeners.
3. **Player ≡ bot: one `Actor` type** (team, health, score, visible
   avatar, respawn rules). All three PvP modes — and later LAN — must
   build on it. Player-specific code inside mode logic = guaranteed
   rewrite.
4. **Maps are data, not code.** A map/zone = data (bounds, colliders,
   spawns, objectives, **portals**, loot tables) + one generic builder.
   A hand-coded class per map kills the "easy to add maps" goal.
5. **Modes are rules modules.** A mode owns rules/scoring/objectives and
   talks to the rest through the event bus — never a fork of the game
   core. PvE and PvP share one codebase.
6. **Bodies are segmented & destructible.** Every body (cat, grunt, boss,
   player) = head/torso/arms/legs segments parented under the actor root;
   damage detaches segments into free bodies, death → ragdoll + chunks +
   blood. One shared destruction model — never per-skin gore code.
7. **World = hub + zones.** A persistent open-world hub holds portal
   entities; each portal references a zone (map data) to transition into.
   A zone manager handles load/unload + position continuity; portals live
   in map data (extends decision 4). Over LAN, zone membership and
   transitions are host-authoritative.
8. (standing discipline) cross-module comms only via `EventBus` +
   canonical names; tuning numbers only in `GameConfig`.

**Safe to placeholder for now:** per-segment animation polish (the
destruction itself is the show), real cat animation rig (GLTF later),
actual SFX/music files (user drops MP3s into `src/assets/audio/`),
specific enemy/loot content, panel styling.
