# Cats of Purfection Double Felix 3D — Architecture Log

> Living document. Update this log with every significant change.
> Last updated: 2026-12-02 (9) — **task 3 done: player profile + creation screen** (localStorage persistence, class picker with live avatar re-tint, name-gated start, auto-resume on reload; verified headless end-to-end — §14 v8 GUI layout rules: absolute positioning via `leftInPixels`/`topInPixels` + LEFT/TOP alignment, bare numbers = percentage ratios). (8) enemy tier ladder added per user: **Trash → Champion → Mini Boss → Boss** (goal 22; bases `EnemyBase`/`BossBase` already exist — the ladder is data on them, §6, lands in task 8); **characters keep evolving as the player progresses** (goal 16 extended) and **there is no end to the game** — endless scaling (goal 23). (7) server box provisioned (CT 124, CoP.powertrippin.arpa) + combat additions (ADS/melee/grenades/weapon economy; class roster Titan/Warlock/Hunter). (6) server model settled: LXC + Node ws server, Babylon stays. (5) roadmap v3. (4) task 2 movement done. (3) roadmap v2. (2) roadmap v1. (1) v8 fixes. **Step 1: project init, test arena, FPS controller, build validation.**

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
- **Enemy tier ladder (user, 2026-12-02): Trash → Champion → Mini Boss → Boss.**
  The bases already exist: `EnemyBase` (health/damage/death hooks) +
  `BossBase` (phase system). Trash / Champion / Mini Boss are **tiers as
  data** on `EnemyBase` (stat multipliers, attack variants, loot quality —
  maps/enemies are data, decision 4); Boss uses `BossBase`. All tiers share
  the segmented destruction model (decision 6). The ladder lands in task 8.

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
- **Server model SETTLED 2026-12-02** (user: "we can spin up a new VM
  just for it… or LXC"): a dedicated **LXC** on the PVE host runs a small
  **Node ws server** — authoritative simulation, per-player persistence
  (mail / vault / accounts / history to disk), up to 6 clients, and it
  serves the packaged `dist/`. LXC over VM: the service is a headless Node
  process — no kernel of its own needed; we have the standardized
  template-clone flow (`pct clone` of the Debian 13 template); boots in
  seconds. A VM only if the host box ever needs Windows or its own kernel.
  Provisioned at task 14 start (protocol design first, either way).
- **Babylon.js stays** (user left the engine call open — "if you like
  babylon.js"). Verdict: yes, for our goals. The client is
  browser-native (friends open a URL, no install) and Babylon is the only
  mainstream JS engine with a real 2D GUI framework — which is most of the
  "epic" layer (creation screen, chat panel, mail/vault/vendor screens,
  dev panel). Scene graph, particles and skeletal-animation hooks cover
  gore + zones; the server is renderer-agnostic Node, so no conflict.
  Only a physics module (cannon-es or homebrew) may be added for task 5
  ragdolls — a module choice, not a framework swap.
- `Vite host: true` already exposes dev/preview on the LAN (pre-server use).
- **PROVISIONED 2026-12-02:** CT **124 `cop`** — Debian 13 (template 122,
  manual subvol copy; `pct clone` can't linked-clone subvols on this PVE),
  192.168.1.25, unprivileged 1GB, agent-key SSH, Node installed. Name:
  **CoP.powertrippin.arpa** (unbound → .25, direct-IP style like truenas —
  players open the name, no HAProxy). Placeholder ws service stands in
  until task 14 replaces it with the real game server.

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
| 3 | ~~**Player profile & creation screen.**~~ **DONE 2026-12-02.** `PlayerProfile` (name, class, level/XP placeholders, lifetime history, vault/mail refs — localStorage `cop_profile_v1`; same interfaces move to the host in task 14) + `CreationScreen` GUI: name input, **class picker with live avatar preview** (pick re-tints the cat), start-run flow gated on a non-empty name; boot auto-resumes an existing profile (no creation on reload). Classes are data — starter roster **Titan, Warlock, Hunter** (more later) as stat/tint presets in `GameConfig.CLASSES`. Verified headless: full flow (type → select Warlock → start) + reload persistence. **v8 GUI layout lessons** (§14): `leftInPixels`/`topInPixels` + `LEFT`/`TOP` alignment = absolute positioning; bare numbers are percentage ratios (`ValueAndUnit`) — use `*InPixels` setters; plain `Container` does NOT stack children. | Everything after this (actors, PvP, server) needs player identity first |
| 4 | **Actor model + bots.** Player and bots are the same `Actor` (profile ref, team, health, score, visible `CatAvatar`, respawn rules) + simple AI movement; the actor root owns a **segmented body** (head/torso/arms/legs) ready for task 5. | The "see it in the world" test bed |
| 5 | **Destructible bodies + gore.** Segmented bodies: heavy hits **detach arms/legs/heads** (segments fly off as free bodies), death → ragdoll + organ chunks + blood spray + growing blood pools (§7). Shared by enemies, actors and later bosses. Physics approach (Babylon built-in vs homebrew impulse chunks) decided at task start. | The user's favorite spectacle — PvP deaths must look right before the modes task |
| 6 | **PvP modes.** Mode manager + **TDM → CTF → Team Point Control** as separate rules modules with scoreboards; bots fill teams (each bot = an actor with a class profile); kills use the destructible body. | User-requested test vehicle for movement/gore "in action" |
| 7 | **Robust dev admin panel.** Replaces `DevConsole`: action registry (systems self-register commands), sections, live readouts, headless `__cop.run()` bridge. | Dev tool for everything above and below |
| 8 | **PvE loop + leveling & history.** Finish the foundation batch wiring: **enemy tier ladder Trash → Champion → Mini Boss → Boss** (tiers as data on `EnemyBase`; Boss = `BossBase` phases — bases already exist) + spawner, player HP/lives model, damage pipeline into `Game`, grunt deaths run the destructible body, loot drops → inventory. **Plus `LevelSystem`**: XP from kills/loot/completes (scales by enemy tier), XP curve + level-up rewards in `GameConfig` — **character keeps evolving as the player progresses (goal 16)**; per-run `StatsSystem` rolls up into the profile's lifetime history; endless scaling, no end (goal 23). | The MAIN game's core loop — leveling hooks straight into it |
| 9 | **Chat system.** `ChatSystem`: message records on the EventBus (who/what/channel), GUI chat panel (recent lines + input line via keybinds), local echo for solo; **wire protocol lands with task 14** (chat rides the same connection). | "should have a chat system" — cheap to build early, protocol deferred |
| 10 | **Open world + home/starting area.** Persistent **home = starting area**: the hub zone is the player's home (portal structure, §7/decision 7) with **mail, vault and vendor stations placed in its map data**; zone manager (load/unload, position continuity); all maps as DATA + generic builder + sample importer; convert `TestArena` to data. | "starting area" + "lots of maps, easy way to add them" |
| 11 | **Player services: mail, bank/vault, vendors.** **Mail** — missed/overflow/death-dropped loot routes to a per-player mailbox, claimed at home; **vault** — deposit/withdraw, persistent per profile; **vendors** — NPC stations with `LootTable`-driven stock (buy/sell); **world consumables** — a consumable item type with on-pickup effects (health/ammo/buffs) spawable from map data. Solo = localStorage persistence; LAN = host-side storage (task 14) behind the same interfaces. | "missed loot goes to mail", "bank/vault/home", "vendors, consumables" |
| 12 | **Abilities + weapons pass (real).** `AbilityBase` implementation on the keybind system — **per-class ability sets** (Titan/Warlock/Hunter own their abilities; "abilities will most likely use the hands"), **Q = grenades** (basic now, each class its own, pickable pre-mission); the **weapons module** (decision 12): roster as data, right-mouse **ADS**, **basic melee punch**, throwables — "lots of weapons to find and acquire" (goal 21: weapons become a loot category). | Hands-based combat feel + a real weapon economy |
| 13 | **Audio pass.** MP3 auto-discovery from `src/assets/audio/`, SFX tuning, music volume/ducking. | Soundtrack is MP3 |
| 14 | **Spin up a server — friends connect.** The user's words: a player spins up a server, LAN friends connect and play (max 6). **Server = dedicated LXC running a Node ws server — settled 2026-12-02** (user offered a VM; LXC preferred; Babylon confirmed as client engine). Provision the LXC first (template clone + Node), then **protocol design**: host-authoritative (`KVE`'s ws relay as reference) — zone transitions, chat, mail/vault/account persistence, class/profile sync. | The riskiest item — last; every system above gets its network face here |

**Roadmap v3** — 2026-12-02: the user's expansion ("something epic"):
**chat**, **mail** (missed loot → mailbox), **bank/vault/home**, **vendors
+ world consumables**, **player creation screen** (name/account + class),
**starting area**, **leveling + player history**, and **spin up a server
with friends connecting**. Folded in as tasks 3, 8 (leveling/history), 9
(chat), 10 (home/starting area) and 11 (player services); the LAN task
becomes the real server story (task 14). Open question at v3: server
model — browser-host (KVE-style) vs small Node ws server (better for
persistent mail/vault/accounts); defaulting to the Node ws server.

**History:** Step 1 (done 2026-09, Cline): project init, rules, test arena,
FPS controller, visible cat avatar + pistol viewmodel, build validation.
2026-12-02 (1): v8 fixes — pistol viewmodel in front of camera (§14.1),
HUD lives top-left (§14.2), avatar grounded + facing (§14.3/14.4);
no-screenshot policy removed. 2026-12-02 (2): roadmap v1 — one task at a
time. 2026-12-02 (3): roadmap v2 — destructible/gore bodies became their own
task (4) and open-world portals folded into the map task (8); old step
2/3/4 items map to tasks 4, 7 and 11. 2026-12-02 (4): task 2 done (movement
system — Keybinds + grounded controller, headless-verified). 2026-12-02 (5):
roadmap v3 (scope additions above; decisions 9–11).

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
6. **GUI v8 layout is alignment-based — and sneaky (learned 2026-12-02,
   creation screen):**
   - `Control` HAS settable `left`/`top` (+ `leftInPixels`/`topInPixels`)
     — d.ts grep for `left|top` with a wrong indent pattern "found nothing";
     they are real. Measure order: `_preMeasure` applies the left/top
     offset, THEN `_computeAlignment` adds the alignment delta.
   - **A bare number is a PERCENTAGE ratio** in `ValueAndUnit`
     (`width = 588` → 588 × host width!). Use `*InPixels` setters or
     `'NNNpx'` strings for pixel sizes.
   - Default alignment = CENTER; explicit `LEFT`/`TOP` +
     `leftInPixels`/`topInPixels` = deterministic absolute positioning
     (the only reliable panel layout recipe).
   - A plain `Container` does NOT stack its children
     (`Container._postMeasure` is empty) — children with unset alignment
     all center over each other. `StackPanel` does stack, but its
     height accumulation silently skips any child whose height is a
     percentage (`isDimensionFullyDefined` gate) → use pixel heights
     inside stacks.
   - `_currentMeasure` is absolute screen coords; `leftInPixels` reads
     stale 0 before the first layout pass — re-read after a render.
   - Non-blocker controls (TextBlocks with `isPointerBlocker=false`)
     still win hit-testing by insertion order — a later-added text block
     overlapping a button eats its clicks.
   - Keyboard: v8 routes DOM key events to the FOCUSED canvas element
     (`scene.attachControl(...)` + `canvas.focus()`), then the ADT pumps
     `scene.onPreKeyboardObservable` → `focusedControl.processKeyboard()`.
     Headless CDP `rawKeyDown` events carry `keyCode: 0` (rejected by
     `InputText`'s printable gate) — use `type:'keyDown'` +
     `windowsVirtualKeyCode`.
   - ADT clears `focusedControl` on ANY pointer-up; re-grab focus from a
     canvas `pointerup` listener (hit-test the measured rects yourself —
     `ADT.pick()` is camera-based) unless the click hit an intentional
     target.
   - `Color3` has no `.toHex()` — build the hex string manually.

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
11. **Chat system** ("the game should have a chat system").
12. **Mail system** — missed loot goes to the player's mailbox ("if you
    miss certain loot it will go to the players mail box").
13. **Player bank/vault/home** — a persistent player space ("players
    bank/vault/home something").
14. **Vendors + world consumables** — inventory with consumables and items
    to pick up in the world ("maybe vendors"; "we are going to try and
    build something epic").
15. **Player creation screen** — name/account + picking what to play as,
    **class** ("player creation screen.. for their name / account and
    picking what they want to play as. class and so on").
16. **Leveling system + player history stats** ("leveling system and
    player history stats") — **and the character keeps evolving as the
    player progresses** ("the players charecters will update as the player
    progresses", 2026-12-02): stats, kit and presentation grow with level.
17. **Starting area** ("we will making a starting area and so on") — home
    doubles as it (goal 13, decision 10).
18. **Spin up a server** — a player runs the server, friends/LAN people
    connect and play ("the person should be able to spin of a server.. and
    then have their friends or local lan people connect and play"). Server
    name: **CoP.powertrippin.arpa** (user, 2026-12-02).
19. **Aim Down Sights (right mouse) + melee.** ADS on right click; a basic
    melee punch for now — "abilities will most likely use the hands in some
    way" (2026-12-02).
20. **Grenades on Q.** "gernades.. mapped to Q basic for now but each class
    will have its own and maybe multiple to pick from before they head out
    on a mission" (2026-12-02).
21. **Lots of weapons to find & acquire** — "not only guns we will have lots
    of weapons to find and aquire" (2026-12-02): weapons are a loot category
    (melee, ranged, throwables, ...), not a fixed gun list.
22. **Enemy tiers: Trash / Champion / Mini Boss / Boss** — "enemies should
    be Trash Champions Mini Boss and Boss. these should already be in
    there" (2026-12-02): the bases ARE in there (`EnemyBase` + `BossBase`);
    the four-tier ladder is data on them (§6).
23. **No end to the game** — "there really is no end to the game"
    (2026-12-02): endless by design — zones/content scale infinitely
    (portal structure, scaling difficulty/loot), no final ending.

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
9. **The player profile is THE persistence unit.** Name, class, level/XP,
   lifetime history, vault contents and mailbox all live in ONE profile
   record; an actor holds only a session reference to it. Solo =
   localStorage store; LAN = host-side store — behind the SAME
   profile-storage interface, so the swap is mechanical (task 14).
   Never scatter player-owned state across systems.
10. **Home IS the starting area.** The hub zone is the player's home:
    mail terminal, vault and vendor stations live in its map data
    (extends decisions 4 + 7). Every run starts at home; the portal world
    radiates out from it. No separate "lobby" concept.
11. **Player services are data + UI, not engine.** Mail/vault/vendors/
    consumables are profile records, `GameConfig`/`LootTable` data (vendor
    stock = loot tables; consumables = an item type with an on-pickup
    effect; XP curve = config) plus GUI screens over the EventBus. Nothing
    in them touches the renderer beyond ordinary entities.
12. **Weapons are data + one module.** The weapon roster (melee, ranged,
    throwables/grenades — types, stats, ADS behavior, swing/throw mechanics)
    lives in `GameConfig`/`LootTable` data; ONE weapons module owns the
    viewmodel + input + firing, and it is the ONLY place that touches the
    camera: right-mouse ADS (FOV zoom + sight behavior) belongs here, not in
    the controller. "Lots of weapons to find and acquire" = weapons are a
    loot category (goal 21). A class is a preset bundle: stats + ability
    set + starting loadout — the creation screen's pick-before-mission
    (goals 15/20) composes it.
13. **Mouse is an input source too.** `Keybinds` (decision 2) extends to
    mouse actions: right-click = ADS, left = primary, Q = grenade, ...
    Same action→binding→mode model, same persistence, so dev-panel
    rebinding covers the mouse for free.

**Safe to placeholder for now:** per-segment animation polish (the
destruction itself is the show), real cat animation rig (GLTF later),
actual SFX/music files (user drops MP3s into `src/assets/audio/`),
specific enemy/loot content, panel styling, class roster beyond the first
presets (names/flavor are the user's to set), and the full server protocol
(task 14 designs it before implementing).
