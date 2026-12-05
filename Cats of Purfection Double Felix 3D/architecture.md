# Cats of Purfection Double Felix 3D — Architecture Log

> Living document. Update this log with every significant change.
> Last updated: 2026-12-05 (43) — the ADS latch: a pointer-lock drop while the RMB is held no longer kills the aim — the controller re-latches ADS the moment the lock lands (physical button mask is the ground truth), the recapture-shot fires the queued round from the ADS muzzle, and ADS is now gated on the lock so a free-mouse RMB press can't zoom a view you can't steer

(43) — **ADS latch across a lock loss: "right click and shoot" survives the driver capture-drop (2026-12-05).** User (verbatim): "still can not right click and shoot.. so ADS still doesnt work." Entry 38's recapture-shot fixed the SHOT but not the AIM: on the user's machine the pointer capture dies under the held RMB the moment the LMB goes down (same driver combo-intercept family as the file-manager incident), and the lock-loss path's `clearHeld()` wipes the RMB bind — the OS never re-fires `pointerdown` for a button that is already down, so after the recapture the ADS never came back; re-pressing RMB with a free mouse only re-dropped the lock: a dead "right click and shoot" loop. **The fix (three parts):** (1) `Keybinds` now tracks the physical button mask — `lastButtons` updated from pointerdown/up/**move** (moves report the real `buttons` bitmask even while the pointer is UNLOCKED — that is the only continuous ground truth after a drop) — plus an in-memory `setHeld(key, on)`; both are new OPTIONAL `MovementSource` members, so BotBrain (the bots' input) is untouched: bots never see the real mouse. (2) `PlayerController.onLockChange` loss branch: if ADS was active at the moment of the drop, `adsHeldAtLockLoss` is set (BEFORE `clearHeld()` wipes the held set). (3) Run path: a latch block re-asserts the ads binding's mouse key every frame while the physical mask still has it down — `MouseN` maps to `buttons` bit `1 << (N−1)` (RMB = DOM button 2 = `0b100` = **4**, not 2 — the bit INDEX is 2, the bit VALUE is 4; conflating the two is exactly how the first relay test mis-read this) — so the instant the lock lands, ADS re-engages on the SAME frame and entry 38's recapture-shot fires the queued round from the ADS-raised muzzle (the weapon's `aimState` sees `isAds` true, so it even uses the ADS spread); the moment the physical mask clears — even if the release was eaten by the driver and never delivered — the next pointermove/click updates the mask and the latch drops the key, so nothing sticks. **Second change: ADS is now LOCK-GATED** (`ads = inputEnabled && isLocked && isDown('ads') && !sliding`) — a plain RMB press with a free mouse no longer zooms the FOV while the view can't be steered (the old behavior felt broken on its own). The menu-open path is safe: with a screen up `inputEnabled` is false so the latch idles (flag preserved), and RESUME re-latches on the next run frame if the button is still held. **Verified (relay, 1920×1080):** unlocked + RMB held → ads FALSE (gate); locked + RMB → fov 1.05→0.88, release → restored; the user's exact combo (LMB+RMB held = `buttons` 6, lock drop, recapture) → ads re-latched on the recapture frame (fov 0.85 = ADS settled) with the queued round fired at ADS spread; RMB release → ads false, flag cleared, nothing latched; zero stray state. **What the page CANNOT fix:** the drop itself originates at the OS level (the button combo is intercepted before the browser sees it — the iCUE mouse remap is the standing suspect); entry 38's `keytest` diagnostic remains the arbiter (`lock LOST held=[2]` = the driver ate the combo — disable the iCUE mouse profile and retest). The game now at least lands the shot AND the aim whenever the capture comes back. Files: `MovementSource.ts`, `Keybinds.ts`, `PlayerController.ts`.

(42) — **The v9.38 camera sign-flip: aim, render and hitscan finally agree at any angle (2026-12-05).** Symptom chain: after the v9 upgrade the player camera's WORLD matrix drifted from the VIEW matrix as the player turned — the viewmodel (parented to the camera's world matrix) slid off the crosshair the more you yawed (the user's 12-04 "muzzle flash is way off on both hip and ads" was the visible tip of this). Root cause #1: v9's `TargetCamera.setTarget` builds orientation via `LookAtLH → invert → FromRotationMatrix → toEulerAngles`, and that quaternion→euler round-trip returns SIGN-MIRRORED eulers for compound yaw+pitch (pure single-axis rotations round-trip fine — which is why yaw-0 play looked correct for days, and why the bug only surfaced in the world-vs-view split). The first fix attempt replaced `setTarget` with a direct euler write `rotation.set(pitch, yaw, 0)` + `rotationQuaternion = null` — and it WAS verified wrong, by a false positive: the headless test read `getViewMatrix().asArray()` index-mixes (row-2 vs col-2) that happen to agree UNDER the mirror, so it reported "aligned". **Root cause #2 (the real trap, and the one gotcha 3 in the v9 gotcha list already named):** v9's euler→matrix composition uses the OPPOSITE sign convention to v8. v8's `Camera.setTarget` wrote `rotation.x = +pitch, rotation.y = +yaw` and the composed matrix's +Z axis matched the controller's `forward` (`(-sin(yaw)cos(pitch), sin(pitch), cos(yaw)cos(pitch))`). On v9.38.1 the same eulers produce a look direction that is the X/Y MIRROR of `forward` for any non-trivial angles — measured live via `cam.getDirection()` (the one API immune to matrix-layout misreads): dot(getDirection, forward) = **−0.014** at yaw 0.77/pitch −0.21 (90° off!), 0.366 at yaw 0.597/pitch −0.032, and **−0.89** at yaw 1.3/pitch −0.5 (nearly 180°). The rendered view (always exactly `world⁻¹`) therefore showed a MIRRORED world relative to the mouse-driven aim/firing ray at any turned angle. **The fix:** feed the eulers sign-FLIPPED — `rotation.set(-pitch, -yaw, 0)` + `rotationQuaternion = null` — v9's composition then outputs exactly `forward` (dot = **1.000000** across five regimes: yaw 0.77/pitch −0.21, 0.597/−0.032, −0.9/+0.35, 1.3/−0.5, 0.2/+0.1 — negative yaw and deep pitch included). The pin also forces `upVector.set(0,1,0)` and `_referencePoint.set(0,0,1)` every run frame, so the creation-preview orbit's `setTarget` tilt (baked into `upVector`) and its world-space reference point (which `TargetCamera._getViewMatrix` multiplies by the camera rotation — a stale world direction would double-rotate the look) can never leak into a run. The preview-path `setTarget` calls are untouched — the first run-frame update re-pins everything. **Verification (relay, fresh boot of the new build):** math — `getDirection() == forward` exactly, and a probe point 5 m ahead along the CONTROLLER forward transforms to view-space **(0, 0, 5)** — dead screen centre (pixel-level ground truth, the only check that cannot be fooled by matrix-layout confusion); the creation→run transition leaves `upVector (0,1,0)` / `_referencePoint (0,0,1)` and a correct pin on the first compound-angle frame; on the range, aiming at the (−14, 0, 10) station (25.4 m, yaw 0.544 — a compound angle) and firing through the real pointer-lock + LMB path registered the hits on THAT target (`torso: 2`, part destroyed, re-erect armed) with **zero** hits on any of the other 13 targets — aim, render and hitscan agree. **Relay gotchas found while hunting this (keep them):** (a) the harness tab BACKGROUNDS between `js()` calls and rAF SUSPENDS — a controller whose `update` never ticks keeps the camera at its constructor rotation (0,0,0); always `Page.bringToFront` + a sleep INSIDE one call before measuring live state; (b) `Emulation.setDeviceMetricsOverride` to 1920×1080 on a 780×437 window makes `click_at_xy` coordinates fall OUTSIDE the real window — the click never lands and pointer-lock requests silently fail; clear the override and click the true centre, or resize the window for real; (c) a seeded `cop_profile_v1` that does not match the full `PlayerProfile` shape (needs `loadout: {primary/special/heavy: {equipped, stash}}` + `classId`, NOT top-level role strings) is rejected by `ProfileStore.load()` → boot lands on the CREATION screen with all weapon slots null and the dev console still functional — seed the real shape; (d) an AK-class auto weapon fired with a SYNTHETIC pointerdown/up can dump most of the mag if the tab blurs mid-hold — the page's 90 ms release `setTimeout` gets throttled while backgrounded; trusted events don't have this problem, so a long burst in relay is a harness artifact, not a game bug. Files: `PlayerController.ts` (run-path camera block).

(41) — **Weapon slice complete: the short shotgun (2026-12-05).** The user-queued batch from the enemy-movement era was "heavy MG + special shotgun + small 2nd pistol" — but reading the roster before building, **all three were already in it**: the 12-03/12-04 between-task passes (9e11e09 "Roster to 9 weapons") landed them as `compact` (the k-weapon-pistolsilencer — "the small one"), `shotgun` (the k-weapon-shotgun — "the special shotgun") and `mg` (the k-weapon-machinegunlauncher — "machine guns are bigger", the HEAVY slot). The ONLY staged viewmodel with no definition was `k-weapon-shotgunshort.glb` — so this commit is the slice's true remainder: **`shotgun_short`** (SPECIAL role): fireRate 2.6 (faster pump than the long one's 1.8), 6 pellets × 8 damage, 45 m range (vs 70), mag 5 / 2.2 s reload, spread 0.065, ADS {fov 1.1, pos [0.10,−0.12,0.44], spread 0.85}, tracer #fbbf24. The k-weapon pack is authored barrel-along +Z, so `glbFit: {}` (no rotation — same as the long shotgun); the automatic muzzle-tip vertex-centroid refit (entry 36) then places the flash at the true short-barrel end with no per-gun tuning. `model: 'shotgun'` is reused for the PROCEDURAL FALLBACK only — no new `WeaponModel` union member, so the switch in `buildProceduralVariant` stays 9 cases and a GLB load failure degrades to the long-shotgun shape rather than an empty viewmodel. Audio: `shoot_shotgun_short` reuses the shotgun's two takes at pitch 1.18 (smaller gun = higher pitch; `SfxMapEntry` allows files+pitch together). No class-preset loadout changed (shotgun stays the default special); the creation-screen role picker and the inventory stash picker both build from `weaponsByRole`, so the new entry appears in both with zero UI code — the picker's 2-column grid grows to 2 rows for 3 specials (fits the action zone). `normalizeLoadout` migration untouched: existing profiles store `shotgun`, which is still valid; the new id simply needs picking. **Verified (relay, 1920×1080):** boot with a fresh profile, `__cop.run('loadout')` shows the special rack; setting `profile.loadout.special.equipped='shotgun_short'` + rebuild → active weapon "Short Shotgun (special)"; the GLB loads (viewmodel root's cloned meshes present, NOT the procedural boxes); fire → 6 independent rays from the repositioned muzzle, tracer color #fbbf24, `shoot_shotgun_short` sample decoded (pitch 1.18 ± jitter); mag 5→0 → auto-reload 2.2 s; ADS hold raises the root to the ads pos and tightens the reticle; swap back to `shotgun` rebuilds cleanly with the long-barrel GLB. Files: `GameConfig.ts` (WEAPONS.shotgun_short, AUDIO.shoot_shotgun_short, roster header), `README.md` (current-state catch-up), `architecture.md` (this entry).
(40) — **Shooting-range sandbox + weapon reload (2026-12-04).** User (verbatim): "we need a less annoying sand Box for testing all this.. We need High Walls.. Boxes.. Make;/import a Truck/car.. we need a Range and Target Dummys on set markers.. 10 20 30 40 50 60 and 70 meters.. we need two rows of them.. Destructable targets of some kind in this shooting gallary Testing Sandbox" + "the target dummies should be enough.. we blow them up and they respawn 2 seconds later.. like a shooting range.. make smaller targets so we can tune accuracy of the weapons" + "weapons need to reload.. Press R to Reload". **`src/maps/RangeMap.ts` (NEW):** a 120×150 m sheet (z −20..130) with 12 m perimeter walls (colliders — no accidental exits), a bright firing line at z=0, **14 stations = distances [10..70] m × two rows (x ±14)** — each with a 5×6 painted distance backboard (collider) + floor pad; a centre lane with number plates; 10 cover boxes + 3 stair stacks (0.5 m steps — future climbable terrain); **two procedural trucks** (TransformNode parent — a hidden BOX parent suppresses children through the isEnabled hierarchy — 10 box parts each, one AABB collider); a 16 m painted BACKDROP panel at the far end (the clean wall for F12 screenshots). Every node named `ra_*` so `MapBase.dispose` frees exactly this map. MapBase gained `abstract playerSpawn / getTeamSpawns / outOfBounds` (TestArena implements the historic values) — the containment net and the radar frame are now map-owned, not arena-hardcoded. **`src/entities/range/RangeTarget.ts` (NEW):** a small (~1.3 m) destructible humanoid per station — six box parts (head/torso/2 arms/2 legs), an `EnemyBase` so the EXISTING DamagePipeline routes every resolved hit through `takeDamage` (stats/gore/events all see it, zero new plumbing). House part rule, target-sized: head hit = instant kill; any other part = 2 hits to destroy; **two parts destroyed = kill** (same lost-parts semantics as `DestructibleBody.trackPartLoss` — a `lostParts` SET, the head alone kills). Death = every part node `setEnabled(false)` (NEVER disposed — the v9 TRS rule) + gore puff; **2 s later the SAME station re-erects the same entity** (parts re-enabled, health reset, `EnemyBase.resetDeath()` clears the once-guard — added for this). `isRangeTarget` gates the loot/XP hook (the pipeline's `onEnemyKilled` already returns on non-`EnemyInstance`). **Map hot-swap:** `Game.map` is now `MapBase`; boot map is persisted (`GameConfig.map {default 'arena', storageKey 'cop.map.v1'}`) so a reboot lands on the last choice; dev console **`gamemap <arena|range>`** disposes the old map, builds the new one and re-points EVERY collider consumer (player + squad bots + pvp team — their `PlayerController.collisionCheck` closures captured the OLD map's array; `setCollisionCheck` re-binds, added to the controller), rebuilds the `PathGrid` + `EnemyBuilder.setPathfinder` (new, live-read at spawn), moves the player to the map's `playerSpawn` (eye height added) facing the range, stops any live PvP mode (its pads belonged to the old map) and resets the wave spawner — **the range is QUIET** (no `spawner.start` in range mode; dummies swap to the station targets; returning to the arena resumes waves for an active run). **`MapBase.dispose` fix found by the first hot-swap:** iterating `scene.meshes` LIVE while `dispose()` removes entries skips every second mesh (the first swap leaked 43 range nodes) — now iterates copies, disposes shared materials/textures ONCE (Set-guarded), and sweeps `scene.transformNodes` (the truck parents are not in `meshes`). **Reload:** `WeaponDef` gained `magSize`/`reloadTime` (per-weapon: pistol 12/1.6, compact 16/1.8, smg 30/2.2, ak47 30/2.4, m16 30/2.4, shotgun 8/3.0, sniper 5/3.2, mg 100/5.0, launcher 1/2.5); `WeaponBase` owns the mag state (`setAmmo`, `consumeRound` — fire-rate + mag gate + auto-reload on the last round, `startReload`, `update` ticks the timer, `reloadProgress`); `HitscanWeapon.fire` consumes a round instead of hand-setting the cooldown; melee/magless = `magSize 0` and all gates pass through untouched. `Keybinds.reload` (default R, hold, edge-triggered like map/inventory — old saved configs keep the default via the `{...DEFAULT_KEYBINDS}` merge) + the HUD weapon line now appends the ammo (`"AK47   27/30"` / `"AK47   RELOADING 40%"` — one line because v9 TextBlock has no `bottomInPixels` for a second anchored row). **Accuracy telemetry:** `DamagePipeline` now notes every resolved range hit (`{e:'hit', d:<station distance m>, part, dmg}`) and every non-entity impact point (`{e:'impact', x,y,z}`) into `inputProbe` — the remote log becomes the tuning dataset (shot → distance + part, and where the misses land). **Verified (relay):** boot state byte-identical to the old arena (player 0,1.7,12); `gamemap range` → 14 targets on 14 stations, player at the firing line (0,1.7,−12) facing the range, waves off; swap arena→range→arena→range with ZERO leftover meshes in both directions (dispose fix); head shot at 10 m = instant kill → re-erected with full health 2 s later; 2 torso hits destroy the part, +2 arm hits = 2 parts lost = kill → re-erect; fire-rate gate blocks sub-interval shots; shotgun 8→0 auto-reloads (0%→50%→8/8); R on a partial mags runs the reload (12%→79%→full) and is a no-op on a full mag; `gamemap arena` restores the historic spawn and the wave loop (intermission w1); telemetry round-trip — the collector JSONL contains 6 range hits (d=10/20, part torso/head, dmg 16) + 4 impact points + 34 fire events from the test session. Files: `RangeMap.ts`, `RangeTarget.ts` (new), `MapBase.ts`, `TestArena.ts`, `EnemyBase.ts` (resetDeath), `EnemyBuilder.ts` (setPathfinder), `PlayerController.ts` (setCollisionCheck), `GameConfig.ts` (mags, map block), `Keybinds.ts` (reload), `WeaponTypes.ts`, `WeaponBase.ts`, `HitscanWeapon.ts`, `DamagePipeline.ts`, `HUD.ts`, `Game.ts`.
(39) — **Stat caps + out-of-bounds net + remote input telemetry (2026-12-04).** User (verbatim): "gravity got out of wack i can easily jump out of the map." Root cause: the inventory persists in localStorage and is NEVER cleared, so every item ever collected stacks its mods additively onto PlayerStats with NO cap — two days of waves = hundreds of items, jumpVelocity ≈ 80 → jump apex v²/2g ≈ 170 m → the player leaps clean over the 6 m perimeter wall and lands in the void; groundY=0 is an infinite floor, so once outside there is no way back (matches "end up closing the window"). Four-layer fix: **(1) Stat caps** — `GameConfig.player.statCaps` {jumpVelocity:12, walkSpeed:10, sprintSpeed:13}; `PlayerStats` takes a caps record and `stat()` clamps the effective value AFTER all mods (damage/hp/regen intentionally uncapped — more of those IS the point of leveling). jumpVelocity 12 keeps apex+eye at 3.6+1.7 = 5.3 m < 6 m wall, so no stack can ever clear the perimeter. **(2) Inventory trim** — keep only the 200 strongest items (total |mods|, sorted) on load AND on add; the file stays small and the worst items stop stacking. **(3) Containment net** — `Game.update`: player position outside the arena (|x| or |z| > size/2+2, or y < -5) → `teleportTo(respawnPoint)` + telemetry `oob` event — the void is no longer a prison, whatever the cause (old builds, a bug). **(4) Remote input telemetry** — the "mouse always loses focus" episode is only reproducible on the user's browser (the relay can fake a capture drop but not their real one) and the user cannot run the dev console — so the game now records a compact event log and POSTs it to a LAN collector: `InputProbe` passively notes pointer down/up/cancel (with the raw `buttons` bitmask — shows which buttons were ALREADY held when a click landed, i.e. the RMB+LMB combo), `pointerlockchange`/`pointerlockerror` (with the held set), window blur/focus, visibilitychange, fire attempts with the blocking gate (downed / !locked / !canfire / no-weapon), ADS transitions, `oob` teleports and recapture-shot resolutions; `configureTelemetry(url, flushMs)` POSTs every 4 s with `mode:'no-cors'` (response opaque, never read — a dead collector cannot touch gameplay; pagehide/hidden force a final flush). Collector: `cop-telemetry/receiver.py` on .8:8765 (pfSense LAN→any already allows it), one JSONL file per page session id. `tel on|off|status` console command (status shows the running build tag + flush count). Verified (relay): stat caps (jump +200 mods → 12, sprint → 13, damage 501.1 uncapped); containment net (position set to 50,1.7,50 → back at 0,1.7,12 within one frame); inventory trim (250 seeded items → 200, strongest 'Seed 249' kept, weakest 50 dropped); telemetry round-trip (boot + oob events land in the JSONL on .8). Files: `InputProbe.ts`, `GameConfig.ts`, `PlayerStats.ts`, `Actor.ts`, `Inventory.ts`, `Game.ts`, `cop-telemetry/receiver.py`.
(38) — **Recapture-shot + capture-drop diagnostics (2026-12-04).** User (verbatim): "i am holding right click... to aim down sites... so right mouse button is being held and i am clicking left click to shoot" — on AK (auto), shotgun (semi) AND MG (auto). A fresh LMB click while the capture is up fires fine in a healthy browser (relay-verified this session: locked click 0→1), so on the user's machine the click never reaches the game — the pointer CAPTURE drops under the held RMB (same family as the 2026-12-04 slide incident where the click leaked through to the desktop file manager). With the capture down, `onFireDown`'s `isLocked` gate silently eats every LMB click and the auto hold loop stops too — every weapon, matching the report. (1) **Recapture-shot:** a button-0 click that lands while `!isLocked` (and not downed/dead) sets `pendingRecaptureShot = performance.now()` — that click IS the re-capture click (the canvas `click` handler requests the lock on it). `Game.update` fires ONE queued round the frame `inputEnabled && isLocked` — the camera kept its aim, so the round flies exactly where they were looking. TTL 3 s (dropped on down/dead); each new LMB click while still unlocked refreshes the TTL, so a user re-clicking keeps the shot alive until a re-capture succeeds (a refused request is force-retried at +1.4 s by the existing `lockFailedAt` loop). (2) **Capture-log diagnostic:** `InputProbe` now passively tracks held buttons (`pointerdown` add / `pointerup`+`pointercancel` remove — a lock release cancels every held button, so `pointercancel` is the event that tells us the hand went quiet mid-ADS) and records every `pointerlockchange`/`pointerlockerror` with the held set + timestamp (ring 16); `keytest` prints them. Decision matrix for the user's next episode: `lock LOST held=[2]` (or [1,2]) = the OS/driver dropped the capture under the held button (iCUE-style combo interception — the click is eaten at the OS level, no in-game code can see it); `lock refused held=[…]` = Chrome's cooldown rejected a re-request (the game auto-retries at +1.4 s); NO lock event but clicks arrive = a different consumer ate them; nothing arrives at all = dead on the OS side. Verified (relay, pistol, fake capture): locked click fires (0→1); capture dropped under held RMB logs `lock LOST held=[2]`; LMB click while down queues (pending=true, no early fire); the shot fires the frame the capture re-lands; keytest prints the full lock ring. Test-harness note: a hidden/backgrounded relay tab suspends rAF AND heavily throttles setTimeout (a 600 ms sleep took minutes; the game's per-frame state like `ads`/`adsEdge` only advances in update frames) — `Page.bringToFront` + `document.visibilityState==='visible'` BEFORE any timed input sequence, and keep a player-alive grace only for SHORT tests (a live PvE wave will down the test player, and Actor.update's downed branch SKIPS controller.update — ads/adsEdge then go stale by design; relay read of `ads=false` on a downed test player is an artifact, not a fault). Files: `InputProbe.ts`, `Game.ts`.
(37) — **Semi-auto re-arm on the ADS edge (2026-12-04).** User (verbatim): "yes it is better in hip fire. but the gun doesnt shoot when i ads.." Root cause (relay repro, pistol): semi weapons fire only on the trigger PRESS edge (canvas `pointerdown`); holding LMB and then raising/lowering ADS with RMB produces NO new pointerdown, so the gun stays silent until the trigger is released and re-pressed (measured: LMB held + RMB 1.5 s = 0 extra shots; a fresh click fired fine — the fire path has no ADS gate, so this is the semi's by-design press-only behavior, not a lock issue). Fix: `PlayerController.adsEdge` — captured in `update()` as `input.pressed('ads')` (either direction) BEFORE `input.endFrame()` (the edge detector's `prevDown` refreshes there; after it `pressed()` is always false — capture before, read after). `Game.update` re-fires ONE round on `adsEdge` while the trigger is physically held (`fireHeld`) and the normal gates hold (locked + inputEnabled + not downed/dead); the cooldown gate (`canFire`) still paces it and AUTO weapons are excluded — their per-frame hold loop already covers the whole hold, edge or not (verified: SMG 11 sps held across the ADS transition = 11→21 shots over two 1.5 s windows, no edge burst). Verified (relay, pistol): hip press = 1, RMB raise = 2, long hold = 2, RMB lower = 3. Files: `PlayerController.ts`, `Game.ts`.
(36) — **Muzzle flash at the true barrel tip + music off by default (2026-12-04).** User complaints (verbatim): "the muzzel flash is way off on both hip and ads" / "and you and mute the music for now or give me controls to i just want sound fx". **(1) Muzzle refit rewrite** (`HitscanWeapon.repositionMuzzleToBarrelTip`): the old version took the axis-aligned bounding-box corner with the max outer-local Z — an AABB corner sits at the box CORNER, off the bore axis by half the barrel cross-section — and it forced the INNER GLB root's world matrix BEFORE the outer root's, so when the load callback fired mid-frame the inner baked in a STALE outer matrix that the later-inverted `outerInv` no longer cancelled out (measured live: stored muzzle z 0.195 vs true tip 0.275, x/y correct — ~8 cm short). Now: force the chain OUTER→INNER→MESHES first (every vertex transformed through consistent matrices), walk the ACTUAL vertex buffers, pass 1 finds the max-forward (outer-local +Z = barrel axis after the fit) vertex, pass 2 averages every vertex within EPS of that max — the centroid of the far-end rim is the bore CENTRE (correct x, y AND z), minus a 1.5 cm pull-back along the barrel axis so the flash reads as muzzle gas, not a sphere floating past the metal. **(2) One-shot post-load refit** (`muzzleRefitPending`): the `SceneLoader.LoadAssetContainer` success callback can fire mid-frame, where the camera-side parent chain's world matrices are not all consistent yet — the synchronous fit lands a few cm short; the flag re-runs the same deterministic measurement on the first `update()` frame when every matrix is fresh (no-op when the sync pass was already right). **(3) Per-shot parent-ordered forcing:** `fire()` and `muzzlePosition()` force `root.computeWorldMatrix(true)` → `muzzle` → `flash` in that order — v9.38's `computeWorldMatrix` (transformNode.pure.js:926) skips recomposition when `!_isDirty && !force && (renderId match || isSynchronized())`, and `force=true` DOES truly force (it recomposes local TRS and recursively forces the whole parent chain, line 1002) — so a shot fired on any frame the root moved (ADS lerp) gets a fresh chain, and the flash/tracer origin share the same muzzle matrix. VERIFIED live (SMG, fresh boot, real RMB-hold ADS): flash vs true-tip vertex deltaPx — hip [0,0], ADS mid-lerp [0,-1], ADS settled [-1,0]. **(4) Music off by default** (user: "i just want sound fx"): `SettingsSystem` gains `musicEnabled` (default `false`; `getBool` accessor; old saves migrate via the `??` fallback — they start SFX-only). `MusicPlayer` gates auto-start/play on it and exposes `setEnabled(on)` (off → stop, on → play current track) + `isEnabled`. Dev console: `music on|off`, `sfxvol <0..1>`, `musicvol <0..1>` + readouts (music state + track name, sfx volume). Music VOLUME stays at its saved value, so re-enabling just works. **(5) Relay gotchas found while verifying:** the profile storage key is `cop_profile_v1` (a profile present at boot → `beginRun` auto-start, skipping character select — seed it BEFORE the page's game boots); the harness tab backgrounds between calls and rAF SUSPENDS (symptom: `scene.getRenderId()` frozen, `controller.update` never called) — always `Page.bringToFront` before measuring; `controller.ads` is RECOMPUTED every frame from `input.isDown('ads')` (Keybinds `Mouse3` = right button), so a hand-set `c.ads = true` is clobbered next frame — relay ADS must dispatch an RMB `pointerdown` (button 2) to WINDOW (the Keybinds listeners live on window, not the canvas); keep a downed player test-alive with `graceTimer = 5` (native damage immunity, Actor.takeDamage early-out).
(35) — **Full-auto fire + real audio (2026-12-04).** User request (verbatim): "gun that are full auto matic.. need to fire fully automatically.. and we should get the sounds going.. i assume we can pull them from the pack". **(0) The pack has zero audio** — the Shooter Asset Library tree is 6,644 files and not one is audio; "pull from the pack" is impossible. Sources: Mixkit SFX (the `<id>-preview.mp3` files ARE the full tracks — full-file URLs 403) + Mixkit music (full ~3 MB files) + Kenney audio packs (25 ogg: UI, impacts, sci-fi, jingles); all CC0/free-for-commercial, per-file record in ASSETS.md. 45 files in `src/assets/audio/` (+ `music/` subdir). **(1) Full-auto:** `WeaponDef.auto` (smg/compact/ak47/m16/mg; pistol/shotgun/sniper/launcher semi) → `WeaponBase.isAuto`; the fire press edge (canvas `pointerdown` — never mousedown, or CDP-synthesized clicks never reach it) fires one round, and while `Game.fireHeld` (pointerdown→true, pointerup/lock-loss/screen-open/downed/dead→false) `Game.update` fires the auto weapon through its NORMAL cooldown — pacing is game-time `fireRate`, the loop self-pauses on any gate. **(2) Downed/dead input gate:** the down state outlives pointer-lock loss — without it a downed player's stray click re-captured the pointer and kept firing (a contributor to the reported focus loss). Lock request, fire handler and melee all now check `player.isDowned || player.isDead`; ACTOR FIX: respawn/revive must set `controller.downed = false` (it was left stale and blocked firing after respawn — verified in relay: downed true, full hp, 0 shots). **(3) AudioBank** (`src/audio/AudioBank.ts`): Vite `?url` glob auto-discovers `src/assets/audio/*` (non-recursive — music lives in `music/` so the two sets never leak into each other); adding a file IS the integration; decode-on-demand to `AudioBuffer`, ±5% pitch jitter, family rolls `name`→`name1..9`; `AudioEngine.play` is BANK-FIRST with the procedural synth as fallback (an event is never silent). `GameConfig.AUDIO` = the semantic layer (event → `{files,pitch}` + music names); wiring: per-weapon shoot sounds, hitmarker, enemyDeath (head shatter), pickup, lifeLost, meleeSwung (fires on swing START via the new `WeaponSwung` event) + meleeHit, impact/explosion/rocket, distance-based footsteps (walk 2.0 m / sprint 2.6 m / slide 3.2 m, pitch 0.85 sprint/slide), menu button hover/click (optional `sfx` callbacks — the screen stays audio-agnostic). **(4) Autoplay policy:** an AudioContext created outside a user activation starts SUSPENDED and queued `play()` calls reject silently — `AudioEngine.onRunning` (context `statechange`) lets `MusicPlayer` start a track queued while suspended; `Game.unlockAudio` only marks itself complete when the context is actually `running`, so the next gesture retries (music = one looping HTMLAudioElement; menu/main switch on menu open/close). **(5) Repo git trap:** the AI-Games root .gitignore blanket-ignores `*.mp3` (media policy for the other projects) and silently dropped all 21 mp3s from the first commit — the game's own .gitignore now carries scoped negations re-including `src/assets/audio/**` only (after any asset addition: `git ls-files | grep -c <ext>` + `git check-ignore -v` before pushing). **Verified (relay, fake `pointerLockElement` + synthetic PointerEvents for determinism):** SMG held 1.5 s → 11 shots (edge + 10 loop, game-time fireRate pacing), each playing `shoot_smg`; sniper held → exactly 1; downed → no fire / no re-lock / no SFX; music_main element currentTime advancing; 33/43 samples decoded. **Open (user playtest):** sonic fit of the per-role Mixkit files (chosen by category, not auditioned), menu/main music mood, the mid-slide lock drop root cause (still carried from 34).
(34) — **Pointer-lock recovery, HOLD-RMB ADS, ADS-tracked muzzle flash, fine-part sever cascade (2026-12-04).** User playtest complaints (verbatim): "i keep losing mouse focus.. i think it is while i slide hold shft and then left click i get a file manager window opening.. and sometimes i cannot get back in after going to the menu.. we need to fix how it traps and releases the mouse" / "i noticed.. i shot the thigh out.. and the calf and foot were still moving towards me even though i shot the calf out." / "aim down sights.. the muzzel flash is center bottom of screen not the end of the barrel.. you should have to hold the right click to ADS.. and when you let go it goes back to Hip Fire." **(1) Pointer lock = make it visible and recoverable** (a lost lock cannot be silently re-acquired — Chrome needs a user gesture + a ~1.25 s cooldown after a refused request): `Keybinds` — `pointercancel` → `onPointerCancel()` clears any button held when the OS cancels the press mid-lock-loss (the stuck-RMB path that left ADS latched); the saved-keybind loader migrates a legacy `ads:{mode:'toggle'}` to `mode:'hold'` and persists it (the default was already hold; users with a saved toggle were the "latch" population). `PlayerController` — `pointerlockerror` handler stamps `lockFailedAt` + a one-shot `pointerlock-failed` event; `update()` auto re-requests the lock ~1.4 s after a failed/lost capture while `inputEnabled` (retry clears Chrome's cooldown as soon as it lifts). `Game` — `openMainMenu()` captures `menuWasLocked` BEFORE `exitPointerLock` (inputEnabled false → `recentlyUnlocked` false, so the capture must read the lock state directly); `closeMainMenu(restoreLock=true)` re-requests the lock — the RESUME path runs inside the RESUME click's own user activation, so Chrome accepts it; `returnToSelect`/`restartRun`/`exitToDesktop` pass `restoreLock=false` (they need a FREE mouse). `HUD.lockNotice` ("MOUSE NOT CAPTURED — CLICK TO CAPTURE") is shown whenever `inputEnabled && !isLocked && !downed && !outOfAction` — a lost lock is now always on-screen, so a stray LMB hits the canvas (re-capture) instead of the desktop. **(2) Fine-part sever cascade** — the user's "shot the thigh out, calf+foot still walking": the GLB's lower-limb meshes are flat SIBLINGS under the leg node (`_seg_hipL`, `_seg_kneeL`, `_seg_footL` side by side; `kneePivot` is an EMPTY child the gait rotates, so the gait swings the whole leg as one rigid unit at the hip — severing only the thigh left the calf/foot riding it). `SegmentedBody.FINE_CHAIN` (hip→[knee,foot], knee→[foot], shoulder→[elbow,hand], elbow→[hand], else []); `DestructibleBody.severUnit` severs the primary, then cascades the COARSE chain if it's coarse or the FINE chain if it's fine — a thigh tear now launches calf+foot with it (a knee tear the foot), leaving only the empty pivots behind so the gait swings nothing; fine cascades fly with a lighter impulse (0.55×) than coarse (0.8×) so small pieces scatter rather than rocket. Fine parts still never count toward the (32) part-death rule. **(3) ADS-tracked muzzle flash** — the flash rendered at the frozen hip-fire spot because v9.38's `Matrix.multiplyToRef` has an identity fast-path: the flash's local matrix was identity, so after the ADS lerp moved its parent the flash's WORLD matrix stayed stale. Two-part fix: the flash now has a non-identity local transform (position (0,0,0.035) — also reads as muzzle gas ahead of the tip) and `fire()`/`muzzlePosition()` force `computeWorldMatrix(true)` on the flash and muzzle before use, so the same frame the gun raises the flash re-syncs to the raised barrel tip. **(4) Dev `chop` now takes a NAME** (`chop hipL enemy_scrapper_3` or `chopper_3`); the `enemy` pool now excludes corpses (old quirk: it could pick a dead one); unknown names fall back to the dummy pool as before. **Relay verification (fresh boots, 1280×720):** seeded legacy `ads:toggle` keybinds → boot read back `mode:'hold'` (migration fires); clean-state RMB press → `isDownAds:true`, release → `false` (hold works end-to-end, the only no-op was a downed player whose overlay intercepts input); ADS: fov 1.05→0.87, root local (0.28,−0.24,0.55)→(0.08,−0.11,0.44), muzzle cam-local (0.256,−0.361,0.745)→(0.056,−0.231,0.635), all reversed on release; fire while ADS → flash cam-local (0.056,−0.231,**0.670**) = ADS muzzle + 0.035 (NOT the hip spot — the reported bug); menu cycle: open while locked → `menuWasLocked:true`, lock released; RESUME (Esc on the menu's own capture handler — the relay's synthetic keydown has no user activation, so the re-lock request is REFUSED and the notice appears with the 1.4 s auto-retry arming: the full visible-recovery path; on a real keyboard/click Chrome grants it); `chop shoulderL enemy_scrapper_0` by NAME → that named enemy's shoulderL+elbowL+handL all severed+reparked to the scene, other arm intact; `chop hipL <enemy>` → hipL+kneeL+footL severed, leg node down to the empty pivot, enemy alive (fine parts don't count). **Relay gotchas (new):** CDP-synthetic keys/mouse do NOT fire the browser's native pointer-lock release (Esc) — verify menu-open via the `mainMenu` flag, not the lock state; Babylon `Matrix` has no usable `.translation` in this build (use `getWorldMatrix().asArray()[12..14]`); the harness `js()` layer serializes returned arrays as `{index:value}` OBJECTS (slice them in-page, return 3-element arrays or primitives); `AdvancedDynamicTexture` controls live in `.children` (the 3D `getChildren()` doesn't reach them). Files: `SegmentedBody.ts`, `DestructibleBody.ts`, `HitscanWeapon.ts`, `Keybinds.ts`, `PlayerController.ts`, `Game.ts`, `HUD.ts`.
(33) — **Playtest combat-feel pass: real muzzle, exploding heads, sever cascade, raising ADS, swinging arm, fading hint (2026-12-04).** User playtest complaints (verbatim): "Bullets do not come out of the barrel.. there is a flash under the barrel by the grip.. it looks bad" / "it is like the center body blows out and not like the arms.. shouldnt be able to blow the body out and still have arms connected" / "head just fall off in a big block.. it should explode if you shoot them in the head" / "aim down sites should give you a better cross hair be more accurate and feel like you raised the gun to look down sites" / "the mele hand is always sticking out.. and when you use it it is limp wristed.. the hand and arm are supposed to come out and swing" / "the text in the center of the screen telling me the bindings is ugly". **(1) Muzzle at the measured barrel tip:** `HitscanWeapon.repositionMuzzleToBarrelTip` now walks every CLONE mesh's 8 bbox corners through their world matrices, converts them into the OUTER viewmodel root's local frame, and places the muzzle at the corner furthest along OUTER +Z (pulled back 0.015 m along the outer root's world forward). Measuring in the INNER root's frame is WRONG: the GLB loader mirrors glTF's right-handed data, so the inner root's own +Z can point backwards — the old inner-frame version landed the muzzle at the grip (the exact reported bug). The outer frame is mirror-invariant because the fit's contract is "barrel points along the viewmodel root's +Z". `(2) Head shatter:` `GoreSystem.shatter(node, point, dir, owner, impulseScale)` — every mesh of the severed head becomes 2–3 small chunks (cap 14) on FRESH cloned materials (the originals may be shared with the living body; a fade must never touch them), launched radially (severImpulse×amount + up + side) with a short self-owning life: the debris record's new `life` field runs fly→fade (0.3 s alpha)→dispose instead of the rest/TTL/sink path, and the bounce never resets a chunk's age. The head node itself is `setEnabled(false)` (hidden, never disposed — the SegmentedBody map + reattach/reset must keep a valid reference), plus a 4× blood spray + pool. Wired in `DestructibleBody.severUnit` for `part === 'head'` (damage path) and in `onDeath`'s ragdoll loop (death path) — a head-shot kills via the (32) rule and the head EXPLODES either way. `(3) Sever cascade:` `SegmentedBody.COARSE_CASCADE` — torso → [head, armL, armR, tail] (they are SIBLINGS under the spine pivot, so a torn-out torso must take them; legs stay root-parented, a blown leg never takes the other). `DestructibleBody.severUnit` severs + launches every cascade part after the primary (each coarse loss feeds `trackPartLoss`, so a torso tear = 5 parts = instant rule death), the cascaded head goes through `shatter`. `(4) ADS = raise, not zoom:` `WeaponDef.ads {fov?, pos?, spread?}` (per-weapon; global `GameConfig.ads` fallback) + `PlayerController.adsFov` (per-weapon FOV in rad while aiming, lerp keeps `zoomRate`); `Game` wires `controller.adsFov` + `weapon.aimState = () => controller.isAds` on every equipped weapon (WeaponSwitched + loadLoadout); `HitscanWeapon` lerps the root position hip→ads each frame (the gun physically RAISES and centers) and scales spread by `ads.spread` while aiming. HUD reticle replaced the old '+': 5 Rectangles (3×3 dot + 4 ticks), `#ffffffcc` warm white / wide gap (14+5 px) at hip-fire, `#7dd3fccc` cyan / tight gap (5+5 px) while `controller.isAds` — set per frame in `hud.update` (the controller owns the state, the HUD only displays). `(5) Melee arm:` `MeleeWeapon` rewritten — an arm rig (shoulder pivot → forearm → wrist pivot → fist blocks) whose REST pose hangs the fist BELOW the bottom screen edge (clip y < −1, invisible at rest); a swing is a 3-phase anim (windup 0.22 s ease-out RISE to a cocked pose, strike 0.09 s fast-snap extension — the ray fan fires at 35 % of extension —, recover 0.18 s smoothstep back below the screen); every joint transform is object-assigned (`rotationQuaternion =`, the v9 TRS rule) and `update` re-applies the pose per frame. Same keybind/ray-fan/damage pipeline as before. `(6) Hint hygiene:` the permanent binding strip is now a short one-liner ('WASD move · RMB aim · 1/2/3 weapons · 9 melee · C crouch · Space jump · Esc menu') shown at run start (`hud.showHint()`) and auto-hidden after 10 s with a 2 s fade (`hintTimer` in `hud.update`). **Relay verification (one boot, all measured in clip space):** fist rest clip y −0.71..−1.26 (at/below the bottom edge), swing −0.59→−0.55 then back (the arm RISES into view and snaps through); ADS: isAds true, fov 1.05→0.87, root local (0.28,−0.24,0.55)→(0.08,−0.11,0.44), reticle gap −19→−10 + color flip, all reversed on release; muzzle 5 cm inside the measured barrel-tip corner on the BARREL side (0.19 m ahead of the gun center, was −0.21 m behind); hint true at boot → false after 14 s; direct 9999-dmg torso hit on a live scrapper → severed {torso,head,armL,armR,tail} = true, legs intact, 28 shatter chunks, dead; 50-dmg head hit → lost ['head'], 14 new chunks, dead. **Relay gotchas (new):** the page must be brought to the FRONT (`cdp('Page.bringToFront')`) before input events or frame counting — a hidden page suspends rAF (game loop frozen: hint never fades, no ADS lerp, no anim) and CDP key/mouse events never dispatch; the harness `js()` layer mangles payloads containing backslash-escaped quotes (a double-`JSON.stringify` seed fails with "missing ) after argument list") — ship seeded localStorage via `atob('<base64>')` instead. Files: `GameConfig.ts`, `PlayerController.ts`, `Game.ts`, `HUD.ts`, `WeaponTypes.ts`, `WeaponBase.ts`, `HitscanWeapon.ts`, `MeleeWeapon.ts`, `SegmentedBody.ts`, `GoreSystem.ts`, `DestructibleBody.ts`.
(32) — **Enemy part-death rule + two silent kill-path bugs (2026-12-04).** User (via "what's next"): enemy death tuning — spec verbatim "two of any parts = death and head shot = death". **The rule:** `GameConfig.gore.partDeath {headKills:true, partsToKill:2}`; `DestructibleBody.partDeathRule` (wired by dummies + built enemies) adds a loss counter in `trackPartLoss(part)` — called from `severUnit`: the HEAD alone kills instantly; any **2 distinct COARSE** parts (head/torso/armL/armR/legL/legR/tail) kill; fine sub-parts (shoulder/elbow/hand/hip/knee/foot) never count — they ride with their limb; post-mortem is excluded (a lying corpse is the existing purge logic's, the rule must never re-kill); the rule funnels through the existing idempotent `finalizeDeath` (`health=0` → `die()` → collapse → `EntityDied`) so exactly one death fires no matter how many paths trigger in the same frame. `Game.chop` now also targets the nearest live `enemy_` (dummies vs enemies by root-name prefix). **Two silent kill-path bugs, both found while verifying on the real fire path (relay, seeded tabs):** (1) `DamagePipeline`'s `weapon:hit` handler called `takeDamage(dmg, point, attacker)` WITHOUT the 4th `mesh` arg → `EnemyBase.takeDamage` resolved `segmentOfNode(null)` → null → `DestructibleBody.hit` early-returned → **player bullets drained total HP but NEVER any part pool** (nothing ever severed from a real shot; `BotHitscan` passed the mesh correctly — the asymmetry was the tell; the event key is `'weapon:hit'`, the GameEvents VALUE). (2) GLB viewmodel clones keep the default `isPickable=true` — `isPickable` is a MESH property, not shared geometry, so the old `container.meshes` unpick only touched the inert container originals, not the scene clones → **every hitscan ray picked the player's own barrel** (0.27 m ahead of the muzzle) and no-opped — every glTF weapon was effectively unshunnable until `applyGlb` unpicks the clone subtree recursively. **Relay-testing gotchas recorded:** `weapons.switchTo(index)` takes a NUMBER (a role string silently no-ops); `HitscanWeapon.fire(origin, direction)` needs BOTH args (a no-arg call throws on `direction.clone`); `enemy_<id>_N` has a SEPARATE `avatar.root` (scene-parented, not under `e.root`) — teleport BOTH when placing a target; a scrapper's brain re-positions it next frame, so place + fire in the SAME js() call. **Verified (fresh seeded tabs):** head sever → instant death (lost=['head'], postMortem, corpse stays, kills=1); armL alive → armR death (two parts); handL+footL sever WITHOUT counting; pure HP kill works; post-mortem re-hit never re-kills; ONE real sniper shot (95 dmg) severed the torso and killed with exactly one death; three real `weapon:hit` events (13 each) on the head mesh drained the head pool 30→0 → sever → head rule → death. Files: `GameConfig.ts`, `DestructibleBody.ts`, `EnemyBase.ts`, `TestDummy.ts`, `EnemyInstance.ts`, `Game.ts`, `HitscanWeapon.ts`, `DamagePipeline.ts`.
(31) — **9-weapon roster + the v9 TRS rotation pitfall (2026-12-04).** User directives (verbatim): "that is the auto rifle. machine guns are bigger.. ass ak 47 and m16 to primay as auto rifles" + "we will need special sniper rilfe". Roster is now NINE (all glTF except launcher, which stays procedural): PRIMARY = pistol / compact (`k-weapon-pistolsilencer`) / smg / **ak47** / **m16**; SPECIAL = **shotgun** (10-pellet cone, `pellets` on WeaponDef — per-pellet damage, independent spread per ray) + **sniper** (`k-weapon-sniper.glb`, 0.75 rps, 95 dmg, 400 m); HEAVY = **mg** (`k-weapon-machinegunlauncher.glb` — the BIG gun; the plain `k-weapon-machinegun.glb` IS an auto rifle and now feeds the M16) + launcher. Class presets: titan/warlock = pistol/shotgun/mg, hunter = smg/shotgun/mg. **The v9.38 TRS trap (cost a whole day — traced in `transformNode.pure.js`):** field writes on scene nodes (`node.rotation.y = x`, `node.position.set(...)`) NEVER get composed into the world matrix — `computeWorldMatrix` skips any node whose value-object `_isDirty` flags are clean (`_isSynchronized()`), and only the PROPERTIES' setters (`node.position = v`, `node.rotationQuaternion = q`, `node.scaling = v`) call `_markAsDirtyInternal()`. That is also exactly the API the glTF loader's `_LoadTransform` uses (`babylonNode.rotationQuaternion = rotation`), which is why authored orientations always work. Secondary trap: the WebGL pipeline's `_cacheMatrix` decides uniform uploads by `matrix.updateFlag`, and `Matrix.multiplyToRef`'s identity fast-path (`result.copyFrom(other)`) COPIES the source flag instead of bumping it — so world matrices of identity-local nodes can carry stale flags and the GPU keeps the old matrix even when the CPU matrix data changed. Consequence: **all fit transforms (centering/scale/rotX/rotY/rotZ/pos) must be applied ONCE in `applyGlb`, before the node's first render frame, via object assignment** (`root.rotationQuaternion = Quaternion.RotationYawPitchRoll(...)`); mutating these nodes after they have rendered is unreliable in v9. **Authored axes per pack (measured, not guessed):** `k-weapon-*` = barrel along +Z (no rotation); `guns50-*` = barrel along +X → `glbFit.rotY: +π/2` (Babylon is left-handed: `RotationY(+90°)` maps +X → +Z/forward; the M16 must stay rotY-free or it swings sideways). **Verification method that ended the debug spiral:** transform the mesh's ACTUAL vertex buffer through `projection × view` and measure the NDC min/max spread — a forward-facing model rasterizes as a tall narrow column (W/H ≈ 0.1–0.12); a sideways one is a wide bar (W/H ≈ 8). Vision reads of foreshortened guns at low res are unreliable (stacked rib cross-sections read as a "horizontal comb"). Relay gotcha added: a fresh tab can receive the STALE cached index.html (old build!) — check `performance.getEntriesByType('resource')` for the loaded `index-*.js` hash and set `Network.setCacheDisabled` before navigation when verifying a new build. All 9 viewmodels verified forward (SMG/AK47/M16 clip-footprint measured; the rest verified pre-fix — their k-weapon GLBs are Z-authored and the code path is identical).
(28) — **Second-row keybinds (KEY + ALT) + bendable midsection + first-person full-body cull (a1acaef).** Each control got a second, different, non-overlapping input (crouch `L-Ctrl`+`C`, sprint `L-Shift`+`Mouse4`, melee `9`+`V`); the engine ORs every bound key so either fires; saved legacy 3-key bindings one-shot-migrate to the pairs; the settings rows gained a KEY cell + ALT cell. The avatar's upper body reparents under a hip-height `spine` pivot so crouch/slide bend the midsection (0.55/1.15 rad) while the legs stay planted; `attachTo(root, spine)` routes the upper segment nodes under it and `resetSegments()` restores the ORIGINAL parent (a respawn must never flatten the bend). In first person the player's WHOLE body culls (all coarse+fine segment nodes) — only the camera-parented viewmodels (gun + melee gauntlet) remain visible, the D2 look. `closeSettings()` re-enables player input only when opened from gameplay. Full detail: decisions 19–20 below.
(29) — **Enemy movement + damage pass: killable, severable top-down, falling corpses (2026-12-03).** User spec (verbatim, from the live game): "the cats are always following me around.. they are piled ontop of me right now" (the follow-cats were UNKILLABLE wave enemies piling up) and "just the bottom blows off.. heads should come off.. and arms don't move.. they are stiff.. so we need them moving and arms and heads to come off.. and when they die they should fall.. and when on the ground i should still be able to blow them apart." **Root cause 1 — wave enemies never joined the EntityRegistry:** only the boot dummies were registered (`registry.register` existed in exactly one place since task 5); `DamagePipeline` resolves a picked mesh by walking parents to a REGISTERED node, so every shot on a wave enemy resolved to null and silently no-opped → unkillable targets the brains kept sending at the player, every wave (the relay's `registry.resolve(scrapperTorso)=null` + `getMeshes()=0` confirmed it). Fix: `EnemyInstance` registers EVERY part mesh on the entity in its ctor (the `TestDummy` pattern — without it `getMeshes()` falls back to root children) and the builder's `onInstance` handler calls `registry.register(inst)` for every spawn; `cleanupRun` unregisters built enemies torn down without a death event. **Root cause 2 — the spine era broke the enemy body pipeline:** `EnemyInstance` called `attachTo(root)` WITHOUT the spine, but `CatAvatar.rig()` had moved every upper-body mesh under the spine (a1acaef) — so the upper meshes were never snapshotted into their segment nodes (hits on head/arms/torso resolved to NO unit; only the legs, which stay root-parented, ever severed = "just the bottom blows off"), AND `buildJoints` only searched the root's children for the segment nodes, so the arm segs (now spine-parented) were never found → no shoulder/elbow pivots → the arms stood completely stiff. Fix: `attachTo(root, avatar.spine)` (player/dummy parity) + `buildJoints` looks segment nodes up in BOTH root and spine — the gait's existing shoulder/elbow sine now drives the arms. **Death = fall, not ragdoll:** `DestructibleBody.collapseOnDeath = true` on built enemies (the dummy lifecycle) — death topples the body to the ground (`root.rotation.x = -π/2`, feet at the pivot, head in front), the corpse STAYS visible (`root.setEnabled(false)` removed) and stays in the `enemies` list + registry: `EnemyBase.corpseRemains` (new base getter, overridden by dummies + instances) makes the Game's EntityDied handler keep it, and post-mortem hits drain the unit pools / sever units / spray gore without ever re-dying (`takeDamage`'s postMortem path). **Purge:** `onPurged` (Game splices list + registry, mirrors the dummy purge) fires when the corpse is fully torn apart — every unit gone, OR the torso is ripped off WHILE IT LIES THERE — or when `GameConfig.enemy.corpseDecay` (120 s) runs out. **Torso-kill gotcha (found in relay):** the old "torso broken = done" rule fired on the FIRST post-mortem hit after any torso kill (the killing blow itself severs the torso) — the corpse vanished before the player could blow the rest off the ground. Now `collapse()` snapshots `torsoGoneAtDeath` and "torso torn" only counts when the torso is NOT already gone at collapse. **Verified (relay, fresh seeded tabs, real mesh→takeDamage path):** head chain `head → seg_head → spine → root`, forearm chain `foreArmL → seg_elbowL → seg_armL → spine → root`; gait samples while chasing — shoulder `[0.136, −0.35, 0.132, 0.249]` (the arms swing), elbow flexing; head hits sever the head, shoulder hits sever armR; a torso kill → `postMortem=true, rotX=−1.57, rootEnabled=true, inList=true, registry.resolve(torso)===enemy`, `died` counter fires exactly ONCE; post-mortem leg/head shots sever hipL/hipR/head with health pinned at 0 (no re-death); head-kill + `chop torso` → `onFullyDestroyed` → purge (out of list); torso-kill corpses STAY (no instant purge) and a forced `corpseTimer=121` + one frame purges via decay; zero `__errs` across every pass. The per-part DEATH rule the user queued for tuning next — "two of any parts = death and head shot = death" — landed in entry (32) (2026-12-04), along with the two silent kill-path bugs that meant real player shots had never actually drained the part pools.
(30) — **Asset stack adoption: real glTF weapon viewmodels + the CC0 source record (2026-12-03).** User: "This FPS pack i think we should start using.. it has a lot of resources that intergrate.. and these other sites should be recorded in case we need something later" (with the full CC0 table). The "FPS pack" resolved to **Shooter Asset Library** (github.com/Touhid-HZ/shooter-asset-library — 3,309 CC0 glTF-2.0 .glb: 132 weapons, 16 enemies, vehicles, characters, environments). **Weapon viewmodels go real:** new optional `WeaponDef.modelGlb` + `glbFit {scale, rotY, pos, muzzle}`; `HitscanWeapon.buildVariant()` loads the .glb via `SceneLoader.LoadAssetContainer` (same call shape as `AssetRegistry.importGltf` — v9 signature `(rootUrl, url, scene, onSuccess, onLoadFile, onError)`, no pluginExtension), CLONES the container's `rootNodes` into a scene-parented TransformNode (v9 loads container nodes OUT of the scene — blocked entity collection — and `node.parent = sceneNode` alone never moves them in; worse, `AssetContainer.dispose()` disposes every container rootNode, so the loader must not dispose the cached container — clone is the only reliable transfer, the same pattern AssetRegistry uses for skin packs), centers the model on the viewmodel root origin (8 box corners transformed by hand — v9 `TransformNode` has NO `getBoundingInfo`/`toLocalSpace`, only `Mesh`/`AbstractMesh` do), auto-scales the longest axis to ≈0.42 m, then applies fit rotX/rotY/rotZ/pos (per-model orientation — authors pick their own axes; grip-up models need rotX: π + rotY: π); the muzzle is placed SYNCHRONOUSLY so early shots originate correctly; load failure falls back to the procedural art, so a missing/broken file never leaves the hands view empty. Roster: pistol → `k-weapon-pistol.glb`, smg → `q-guns50-submachinegun-1.glb`, mg → `k-weapon-machinegun.glb` (launcher stays procedural). Relay-verified: pistol (grip down, barrel forward, well-sized) and MG (barrel forward, rail up, well-sized) render correct at first fit; SMG is auto-fit only (orientation unverified — a one-line `glbFit` rotation if the user sees it sideways); the staged shotguns/silencer get the same treatment in the queued weapon slice. Six GLBs live in `public/assets/weapons/` (incl. staged pistol-silencer + both shotguns for the queued special-shotgun slice). **Source record:** new `ASSETS.md` at the repo root — the user's full CC0 stack (Poly Haven, ambientCG, Shooter Asset Library, Quaternius, Kenney, 3D Valley, Grab3D, OpenGameArt, Kitpile + Materialize/Material Maker + the sRGB-albedo/linear-normal PBR rule) with verified status: **ambientCG is DEAD** (api.ambientcg.com now serves a `*.dogado.de` hosting cert — domain lapsed, don't chase it) and **Poly Haven's download API was down** that day (every `api.polyhaven.com` asset-file route → "Cannot GET"; site itself 200) — arena PBR textures therefore PENDING (retry, or 3D Valley/Kenney, or user drops a set into `public/assets/textures/` from their own machine). Decision 22 below.
(27) — **The pause menu + the solo reference era: Esc menu with class re-select, no following cats, dummies = player copies, fully destructible to the fine joints — done, build green, relay-verified end to end.** User spec (2026-12-03, verbatim): "there should be a return to start screen / selection menu to pick another class. Esc should take you to a menu screen with links/buttons to Settings Keybinds Admin Panel Exit and restart — you can arrange it correctly, those are more of ideas" + "the two Purple cats do not need to follow me around… i dont want to feel like i am being followed by these cats that get in my way" + "make the target dummies a copy of the player so i can see" + "the target dummies need to be fully destructable.. even when the body lays on the ground you should still be able to shoot it and have it explode into gore. heads.. hands elbows shoulders feet knees and hips all need to separate if shot, spraying gore… some of these tweaks may need to be done later in the animation stage." **`src/ui/MainMenuScreen.ts` (NEW, the PAUSED menu):** plain Container on the dev-console ADT (one-ADT rule — a second fullscreen ADT would swallow all canvas pointer events); veil `#010204cc` + centred 680×620 panel; buttons top→bottom, most-used first: **RESUME** (close + re-enable input), **CLASS SELECT** (return to creation), **KEYBINDS** (the settings page), **ADMIN PANEL** (the dev console), **RESTART** (fresh run, same character), **EXIT** (`window.close()` — browsers may block scripted close, the user then closes by hand). While up it owns the close key in the CAPTURE phase (beats the controller's pointer-lock release) and the player controller is gated. **Esc semantics:** the `settings` key (default Esc) opens the menu only while NOT pointer-locked — the first Esc releases the lock in the controller, the second opens the menu; while the menu is up its capture listener owns Esc (RESUME), so the normal dispatch branch only ever OPENS. Direct Esc→keybinds page is gone; KEYBINDS is a menu button. **Round-trips (all relay-verified):** KEYBINDS → settings page, and its own close (the settings key) returns to the MENU (not the world) via `settingsFromMenu`; ADMIN → console, and its close (backtick) returns to the menu via `adminFromMenu`/`onToggle`; RESUME disposes the menu and restores whatever was parked (console/creation visibility flags). **CLASS SELECT re-entry:** `returnToSelect()` tears the run down (waves/enemies/dummies/drops/bots via `cleanupRun`), parks to the creation screen with the name INPUT PREFILLED (`CreationScreen` ctor gains `existingName`) and the preview orbit; on launch the EXISTING profile is UPDATED IN PLACE (`reentryProfile` — level/XP/history/skills carry over; name/class/skin/loadout become what was just picked; `runs` still increments) — verified live: Felix the hunter → Felix the titan, no duplicate profile. **No following cats:** `GameConfig.coop.autoFillBots: false` (comment quotes the user); `beginRun` fills the squad only when the per-session `squadBots` flag is on; dev command `bots <on|off>` flips it live (`Squad.clearBots()` disposes the bot slots only — the player's slot 0 is never touched). **Dummies = player copies:** `TestDummy` rewritten around a `CatAvatar` wearing the player's class tint + skin pack (spawned at `(-4+i*8, 0, -18)`, rotated to FACE the player); the skin application moved to shared `src/entities/player/skinApply.ts` (`applySkinPackTo`/`clearSkinSink`/`makeSkinSink`) which BOTH `Actor.applySkinPack` and the dummies delegate to — one implementation, no drift. `CatAvatar.partMeshList()` for the dummy's hit-surface registration. Dummy count = `GameConfig.enemy.dummy.count` (2), spawned by `beginRun` (the single spawn point — first boot AND every restart/class-select; the old buildWorld spawn was removed so a saved-profile boot doesn't double-spawn); dead dummies are excluded from the bots' aggro list. **Two-layer damage units (`SegmentedBody` rewrite):** the 7 COARSE segments (head/torso/armL/armR/legL/legR/tail — the skin-slot units, unchanged role) PLUS 12 FINE sub-parts (shoulder/elbow/hand ×L/R, hip/knee/foot ×L/R) as child TransformNodes under their limb → 19 damage units; `chop <part>` (console) and hit-routing now address any of them. **Naming rule that bit us (found in relay verification):** the part nodes carry the ENTITY prefix — `<avatarRootName>_seg_<part>` (`dummy_1_seg_armL`) — because `EnemyInstance.buildJoints` looks joints up as `${p}_seg_<part>` and `segmentOfNode`/`classify` match `_seg_` via `indexOf` (not `startsWith`); the first rewrite dropped the prefix and every enemy gait crashed (`hipPivots[1]` undefined → `update()` threw every frame → the render loop died BEFORE the menu dispatch, which masked itself as "Esc stopped working"). `classify()` also strips the entity prefix (`name.split('_').pop()`) before keyword matching — without it `dummy_1_earL` fails `startsWith('ear')` and every ear/`tailRoot`/pelvis mis-routed (ears→torso, tail→torso, the `hip` pelvis mesh→hipL). Gait pivot loops now guard short arrays (a body that lost a limb never touches an undefined pivot). **Post-mortem dummies:** on death the body COLLAPSES (rags dolls) and STAYS at ground level as a live target — `DestructibleBody.postMortem = true`; `EnemyBase.takeDamage` gained the post-mortem path (a dead post-mortem entity still drains unit pools, sprays gore and severs per hit — it just never "dies" twice). Tearing the corpse down (every unit gone) or the decay timer fires `onPurged` → the game splices it out of `enemies` + the registry. `dclear` purges every dummy (live + collapsed) and wipes the gore pools. **Fine HP (GameConfig.gore):** shoulder 20 / elbow 18 / hand 12 / hip 25 / knee 22 / foot 15 (head 30 / arm 25 / leg 25 / tail 15 coarse; torso = 60% of body HP). **Verified (relay, `index-BGJRsqYw.js`):** boot — Felix auto-launch, exactly 2 dummies (CatAvatar copies), 0 squad bots, `update()` clean; Esc → menu with all 6 buttons; RESUME closes; CLASS SELECT → creation with "Felix" prefilled → titan → launch → profile updated in place (Felix/titan) with fresh dummies; KEYBINDS → settings → Esc → back to the menu; ADMIN → console → backtick → back to the menu; RESTART → same character, fresh dummies, `runs` incremented; head-shot kill → `dead=true postMortem=true headSevered=true`, avatar collapsed to y=0 and still listed; shooting the GROUND corpse → handL pool 12→0, severed, no re-death; `chop kneeR` / `chop footR` sever the fine joints, `chop badpart` lists the 19 valid names; `dclear` → 0 dummies; `bots on` → 2 followers, `bots off` → none. Pose/ragdoll polish of the collapsed body is explicitly deferred to the animation stage (user's own note).
(26) — **Task 12 — the inventory rebuild: 13 boxes × 9 slots (5 weapon left / 5 armor right / 3 storage bottom) — done, build green, relay-verified.** User spec (2026-12-03, verbatim): "inventory screen should have 5 box on each side and 3 across the bottom and each of those should hold 9 things" + "weapons 3 types… two alts like nades and something… other side is going to be armor head arms chest legs cloke/somthing/trinket… bottom 3 not sure but more inventory space." **Layout:** the screen is now 13 framed boxes, each a **3×3 = 9-slot grid** (117 slots total): LEFT = the 3 weapon roles (PRIMARY/SPECIAL/HEAVY) where each box is cell 0 = the EQUIPPED weapon + cells 1–8 = the **8-slot stash** (each box literally "holds 9 things"), then the two ALT boxes — NADES (all 9 cells dimmed; the Q-grenade module is task 15) and MELEE (cell 0 = the live FIST PUNCH, rest dimmed). RIGHT = the 5 ARMOR boxes HEAD/ARMS/CHEST/LEGS/CLOAK — 3×3 each, dimmed placeholders; the armor module (equip slots, armor items, power scoring) is a later task. BOTTOM = 3 STORAGE boxes (3×3 live cells = 27 bag cells): picked-up loot items fill them in order (newest box-first, left-to-right, top-to-bottom), rarity-tinted, clickable → item detail. The old 3-weapon-row + HEAD/TORSO/PAWS placeholder layout is gone. **Data model:** `WeaponTypes.STASH_SIZE` 4 → **8** (`RoleLoadout {equipped, stash[8]}` — 1 equipped + 8 stashed = the 9 the box shows); `GameConfig.normalizeLoadout` unchanged in logic but migrates for free: old 4-slot stashes copy into the first 4 of 8, the rest pad null (the rack is built from `emptyRoleLoadout`, which now yields 8). `InventoryScreen` now takes the Game's live `Inventory` as an optional 5th ctor arg (passed from `openInventory`) so the storage boxes read the bag in real time, falling back to the shared `cop.inventory.v1` key. Items stay **auto-applied** (looter loadout) — no item equip slots until the armor module; the item detail shows its mods + a "already applied" hint. The detail panel gained two modes: **item** (rarity-coloured name, mod rows, power = Σ|mods|) and **melee** (FIST PUNCH dmg/range/cooldown, "Game-owned, fires from 9/V") — the weapon-mode stat bars hide in both. Weapon detail is unchanged (bars/caps, picker for empty slots across all unplaced weapons of the role, equip/remove for occupied). **Tooling note (learned the hard way):** `typescript` in the project is now **^7.0.2** (the NATIVE tsgo compiler, pulled in with the Babylon v9 upgrade 3759b00). tsgo 7.0.2 has a parser regression: a property whose type is a function type **with a return annotation** — `onChange: (x: boolean): void;` — fails with `TS1005: '=>' expected`, while the arrow form `onChange: (x: boolean) => void;` and the method form `onChange(x: boolean): void;` both compile. Write function-typed interface members in the `=>` form (that is what every pre-7 file here does). **Verified (relay, 192.168.1.8:4173, fresh Felix/hunter):** screen opens via `openInventory` (I) — all 13 boxes present with 9 cells each, labels PRIMARY/SPECIAL/HEAVY/NADES/MELEE + HEAD/ARMS/CHEST/LEGS/CLOAK + STORAGE 1–3; top chrome "Felix #0001", POWER 616, "LVL 1 · 0 SKILLS · 0 ITEMS (auto-applied)", "ESC / I to close"; clicking the equipped PRIMARY cell → SMG detail (power 143, DMG 13 bar 29 px, RANGE 150, 11 rps, flavor); empty SPECIAL stash → "PICK SPECIAL" with zero cards (special has one weapon, the equipped MG — correct); PRIMARY stash 1 → picker listing the unplaced PISTOL only → picking it fills the cell "◉ Pistol", `profile.loadout.primary.stash[0]='pistol'`, profile saved; occupied slot shows EQUIP/REMOVE → **EQUIP swaps** (equipped smg↔pistol), rack cells re-render, POWER 616→628, `WeaponManager.slots` rebuilt to `["pistol","mg","launcher"]`, `cop_profile_v1` persists `{eq:'pistol', stash:['smg',null×7]}`; melee cell 0 → FIST PUNCH detail (DMG 30 / RANGE 2 m / COOLDOWN 0.8 s); `inventory.add(Feline Relic r2)` → STORAGE 1 cell 0 fills rarity-blue "FELINE RELIC", items line "1 ITEMS", click → item detail (power 14, MAX HP +10 | DMG +4 | FIRE RATE +0.4, auto-applied hint); I-key dispatch closes (instance disposed, `inventoryScreen=null`, input re-enabled); zero `__errs` throughout. **Open items per the user's "not sure":** the 2nd alt name (currently the MELEE box — the live punch), the 5th armor slot name (currently CLOAK), and what specifically populates the 3 bottom boxes (currently the general loot bag).
(25) — **Task 11 — the PvE co-op loop: endless wave spawner + leveling & history — done, build green, relay-verified.** Roadmap item: "PvE co-op loop + leveling & history" (goal 23 — endless, no end; goal 16 — per-run stats rolling into the persistent profile). **`src/systems/EnemySpawner.ts` (NEW):** the wave state machine `idle → intermission → active → intermission → … forever` driving the existing `EnemyBuilder` (no new enemy classes). Each wave is a COMPOSITION decided at wave start: `count = startCount + (wave−1)*countPerWave` capped at `maxCount` (3,2,18 → waves 1..5 = 3/5/7/9/11/13/15/16…); trash always, champion from `tierUnlock.champion` (2), miniboss from 4, one guaranteed boss every `bossEvery` (5th) wave; remaining slots split by tier weight 60/30/10 renormalized over unlocked tiers (rounding remainder tops up with trash — deterministic per wave number). Every definition is CLONED with wave-scaled stats: `HP × (1 + hpGrowth*(wave−1))` (8%) and attack damage likewise — **speed never scales** (creeping speed breaks pathfinding + chase feel). Spawns are staggered (0.6 s apart) around a 16–24 m ring at the player's live position, clamped to the arena; each enemy's aggro/deaggro range is lifted to at least cover its actual spawn distance (+2/+8 m) — a trash spawned 20 m out must engage, not wait at home. **The store's definitions are never mutated** (builder-authored data stays intact — clones only). `jumpTo(n)` (console `wave n`, 1.5 s intermission) and `skipIntermission()` (`wavestart`) for testing. Game ticks it ONLY while no PvP mode runs (`!modeManager.active`) — a TDM match is never fed by the wave spawner. **`src/systems/LevelSystem.ts` (NEW):** thin adapter over the profile's `level`/`xp`/`skillPoints` fields (the profile is the persistence unit — LevelSystem holds no state of its own across runs). OPEN LINEAR curve (no max level, goal 23): level n→n+1 costs `xpBase + (n−1)*xpStep` = 100/150/200/250/…; `addXp` runs the level-up loop, banks `skillPointsPerLevel` (1) on the profile, fires the `LevelUp` bus event + `onLevelUp` hook → Game re-applies stat modifiers. Level-up rewards (per level): +5 maxHp, +0.05 walk, +0.07 sprint, +0.5% damage — additive modifiers on the PlayerStats modifier layer. **Stat-layer order is Game-owned** (`refreshPlayerMods`): `clearModifiers → applyLevelMods → inventory.applyModsOnly (NEW — items WITHOUT the clear) → re-derive maxHp → clamp hp` — called at run start (after `applyProfile`'s class-preset reset), every level-up, and on inventory change; level mods first, item mods on top. **XP sources:** kills by tier (trash 15 / champion 40 / miniboss 90 / boss 200 — `onEnemyKilled`, **killer-credit only**: `entity.lastAttacker === player` — a squad bot's kill is a team win but solo has one profile, so no XP/loot on bot kills; test dummies drop nothing), wave completion `waveBonus × wave` (25×n — paid by the spawner hook regardless of who killed), loot pickup (5). **`src/loot/` (NEW, carried from the 0.2.0-era table):** tier-based miss chance on kill (trash 50% / champion 30% / miniboss 10% / **boss always drops**); visible rarity-orb pickup at the kill point (`LootDrop`, bob/spin, `pickupRadius` 1.8 m, collected on proximity → `loot:picked`); the item lands in the Inventory (auto-applied), +5 XP, `history.lootCollected++`. **Profile history (goal 16):** `bestRun` = deepest wave reached (the wave number IS the score in an endless game — updated on every player-credited kill and every wave completion), `longestStreak` per run, kills/deaths/loot roll up LIVE during the run (there is no run-over screen in an endless loop — the profile IS the scoreboard); the localStorage write (`cop_profile_v1`) is throttled to 1.5 s while dirty. **`PlayerProfile`** gained `skillPoints` (migration `?? 0` for stored profiles). **HUD:** new `waveRow` (top 8 px: "WAVE n IN Ns" / "WAVE n — n LEFT", hidden in PvP/when idle) + `levelRow` (top 62 px: "LVL n · xp/need · n skill point(s)", hidden pre-run); map panel shifted 64→82 px to make room; wave/level banners auto-hide after 3.5 s (guarded by `!isOutOfAction` so a downed mid-banner survives). **`InventoryScreen`** gained a "LVL n · n SKILLS · n ITEMS (auto-applied)" line under the power box (reads the profile + the inventory's shared localStorage key — the screen never held an Inventory reference). **Console:** `wave [n]` / `wavestart` / `loot` (drop an orb at your feet) + `wave`/`level` readouts. Legacy 0.2.0 `spawner` config block removed (replaced by `waves`). **GameConfig:** `waves {autoStart, startCount 3, countPerWave 2, maxCount 18, hpGrowth 0.08, spawnInterval 0.6, spawnRingMin/Max 16/24, intermission 6, firstWaveDelay 5, tierUnlock {champion 2, miniboss 4, boss 5}, bossEvery 5}`; `leveling {xpBase 100, xpStep 50, skillPointsPerLevel 1, levelUp {maxHp 5, walkSpeed 0.05, sprintSpeed 0.07, damage 0.005}, xp {kill {15/40/90/200}, waveBonus 25, loot 5}}`; `loot.pickupRadius 1.8`. **Verified (relay, manual `update` drive — the rAF-suspension artifact is known, see entry 24):** wave 1 — staggered ring spawns of 3, HUD row live; kill credit — 3 player-killed scrappers = 45 XP + wave bonus 25 → **level-up at the 100 threshold** (level 2, 1 skill point, curve stepped to 150, maxHp 100→105 with hp clamped, profile synced, HUD line "LVL 2 · 0/150 XP · 1 skill point"); +150 → level 3, 2 SP, maxHp 110; **scaling exact** — wave 4: scrapper hp 87 (70×1.24), blitzhound 248 (200×1.24), aggro lifted 12→19.9 to cover the spawn distance; wave 5: the_overclock present, hp 2112 (1600×1.32), attacks 39.6/52.8/92.4 (30/40/70×1.32); loot — `loot` command → orb collected on proximity: 1 item, stats.pickups 1, history.lootCollected 1, +5 XP; persistence — after 2 s the throttled save lands in `cop_profile_v1` (level 3, xp 5, skillPoints 2, loot 1); zero `__errs` across ~500 driven frames of full enemy combat. Relay artifact noted for the record: one capture showed a spawner `mine` count that no code path can produce — the tab had reloaded mid-probe (`__game` undefined once, auto-relaunch from the now-persisted profile); every code mutation of the spawner's sets is accounted for in the source (add/clear only), so this is the flaky relay, not the spawner.
(24) — **Key-9 fix — the punch lands: MeleeWeapon 3D cone + owner-occlusion skip + passive input diagnostics — done, build green, relay-verified end to end.** User report: "number 9 top row doesnt do anything when i press it.. that is how we test the sniper button" (his iCUE sniper side-button remaps to top-row 9, which is the standing `melee` keybind `Digit9`/`KeyV` from the `c6abb66` rebind). The keybind existed but NOTHING was wired to it — this is the action behind it. **`src/weapons/MeleeWeapon.ts` (NEW):** Game-owned weapon (deliberately NOT a loadout slot — never fires on LMB, fires only from the `melee` keybind edge). `attachToCamera` parents a procedural plated-fist viewmodel (bottom-centre-left, all parts `isPickable=false`). `tryAttack(owner, origin, forward)` arms a `windup` (0.22 s telegraph — the fist kicks forward with an ease-out) then `strike()`. **The strike = a ray CONE, not a flat fan (the actual bug the user felt):** each of 6 rays is (a) pitched `pitchDeg` (18°) BELOW the view direction — a flat eye-height fan passes OVER a 1.5 m head under a 1.7 m eye and degenerates entirely when looking down — and (b) yawed across the 80° arc via `Quaternion.RotationAxis` basis rotations (v9: `applyRotationQuaternionInPlace`, v8's `applyQuaternion` is gone). **SIGN TRAP (found by live probe, cost a whole debug cycle):** `+angle` around `right = Cross(Up, f)` DIPS the ray; the first cut used `-pitch` and sprayed the cone UP over the target — every swing "fired" and hit nothing (or the floor). **`excludeMesh` occluder filter (the second half of the fix):** the player's own arms (avatar) and their own gun/fist viewmodels (parented to the CAMERA, not the avatar root) sit inside the punch cone and stop every ray before it reaches the enemy behind — self-hits are pipeline no-ops, but the OCCLUSION still kills the punch. `strike()` passes a v9 `pickWithRay(ray, predicate)` (predicate TRUE = eligible) that rejects meshes whose parent chain reaches the player's avatar root OR the camera; walls/enemies still occlude normally. `Actor`/`Player` is NOT an `EntityBase` (the registry only maps entities — `resolve(playerMesh)` is null), hence the parent-walk self-test. **Per-ENEMY dedupe:** hits are de-duped on the top of the picked mesh's parent chain (= the entity root), so a swing clipping two of the same enemy's segments is ONE punch (one `WeaponHit`, one 30 dmg), while two adjacent enemies each take their own hit. Each hit emits the SAME `WeaponHit` event the guns emit → DamagePipeline handles segment HP/gore/kill credit/stats identically; `onStrike(n)` scales camera recoil. **GameConfig.player.melee** `{damage 30, range 2.0, arcDeg 80, rays 6, pitchDeg 18, windup 0.22, cooldown 0.8, recoil 0.008}`; Game wiring: ctor builds it after `WeaponSlots`, `excludeMesh` wired to the parent-walk test, `kb.pressed('melee')` edge → `tryAttack(player, camera.position, controller.forward)` gated on all screens, `melee.update(dt)` + `dispose()`. **Input diagnostics (for the iCUE remap itself):** `src/input/InputProbe.ts` (NEW) — passive window keydown/keyup/pointerdown recorder (ring buffers, `code`/`key`/`location`/`isTrusted`; never preventDefaults, never drives state — Keybinds stays the sole input authority) surfaced as System readouts `last key`/`last button` + a **`keytest`** command dumping the recent log. `Keybinds.candidateCodes(e)` — every key event matches its REAL `e.code` PLUS codes derived from `e.key` (Digit0-9/KeyA-Z/F1-F12): a driver remap that delivers the right `key` but a mangled/empty `code` now fires the bind; a genuine top-row 9 yields exactly `['Digit9']` so ordinary keyboards are byte-for-byte unaffected (numpad 9 aliases Digit9 — harmless for hold binds). **Verified (relay, isolated + full input path):** isolated dummy 60 hp, 1.5 m ahead aimed at the torso — keydown Digit9 → real `Game.update` frames → keyup: **dummy 60→30 (exactly one 30-dmg hit through the arms/viewmodels), second swing after the 0.8 s cooldown kills it (stats kills 1 / dmg 60, kill credit to Felix), holding 9 for 2 s adds nothing (edge-triggered, no machine-gun)**; `keytest` confirms the dispatched event lands as `code=Digit9 key="9"`. Earlier broken variants documented here because they each masqueraded as "does nothing": flat eye-height fan (passes over shorter humanoids), `-pitch` sign (cone sprays up over the target), and the un-skipped camera-parented SMG viewmodel (every ray dies on the player's own gun). Relay caveat: the headless relay tab suspends rAF when backgrounded (drive `__game["update"](dt)` manually, or `Page.bringToFront` + verify `onBeforeRenderObservable` frame count first); the user's real laptop has a visible screen so the loop runs normally.
(23) — **Task 10 — the enemy builder: data-driven enemies (A* pathfinding, procedural gait, tier system, dev-panel authoring) — done, build green, browser-verified.** Roadmap item: "Enemy builder — model selection, tier assignment, stats, attack behavior, per-map enemy sets; writes out enemy DATA (Decision 17: the builder writes data, never code)." **Platform pivot (forced by v9.38 core, not a defect):** core ships NO `NavMesh` class (Navigation = `INavigationEngine` + the RecastJS plugin only, which needs an external Recast WASM lib + `setWorkerURL`) and NO AnimationRetargeting → shipped a custom **A\* grid** (`src/pathfinding/PathGrid.ts`): 1 m cells over the 80 m arena (6400 cells, plan <1 ms), blocked cells built from the SAME `ColliderBox` list the player collides against (paths stay honest), 8-direction octile cost, binary heap (lockstep `heap[]`/`fHeap[]` + `openIdx` Int32Array), nearest-free fallback for blocked endpoints. `IPathfinder { findPath(start, goal): Vector3[] | null; readonly dimensions: string }` is the documented swap seam a real navmesh plugs into later. **Locomotion = procedural gait** (sine-driven joint swings on the CatAvatar segment joints, `gaitTime` + `moving` intensity in `EnemyInstance`) — no retargeting in v9; the body IS the player's CatAvatar/SegmentedBody/DestructibleBody pipeline, so every enemy gets identical gore/ragdoll (limbs sever and fly off, death rags dolls). **Data layer:** `src/data/EnemyTypes.ts` (`EnemyTier` trash/champion/miniboss/boss with per-tier scale + tint; `EnemyDefinition {id, name, tier, model, scale, stats{maxHp, speed, aggroRange, deaggroRange, wanderRadius}, attacks[], description?}`; `EnemyAttack {kind, range, windup, cooldown, damage}` with kinds melee/ranged/charge/explosive; `EnemySpawnEntry {defId, count, spread}` — no mapId; `EnemySet {mapId, name, entries}`); `src/data/EnemyData.ts` (4 built-in defaults: **scrapper** trash hp70/speed2.6/aggro12/melee14, **blitzhound** champion hp200/speed3.6/aggro16/melee24+charge40, **furnace_warden** miniboss hp550/ranged+explosive, **the_overclock** boss hp1600/aggro24/all three; `EnemyDataStore` Map-backed merge — files override same-id defaults; `loadEnemyData()` fetches `/assets/enemies/*.json`); `public/assets/enemies/enemies.json` = the 4 definitions + a TestArena set (served by the preview, curl 200/3421 B). **Runtime:** `EnemyInstance` (thin `EnemyBase`+`Combatant` adapter — base is the existing health/`takeDamage`/`notifyDeath`/`EntityDied` pipeline, NOT forked) + `EnemyBrain` (idle/wander → chase → windup → cooldown state machine: aggro check, 0.5 s re-plan chase, telegraphed attacks gated on delivery range, deaggro — bosses set 999 and never give up; **player-priority targeting**: the player is ALWAYS the target when in aggro range even if a closer squad bot is in range — found live when a hound aggro'd a bot 2 m away and got kited to death; bots can intercept but the player is who it hunts) + stuck detection (no progress 0.8 s → re-plan with jittered goal). `EnemyBuilder` (store + `spawn`/`spawnSet`/`clear`/`purgeDead`; pushes live instances into `Game.enemies` via `onInstance` so the EntityDied subscription auto-cleans corpses; `disposedOnce` guard prevents double-dispose). **Game.ts wiring:** ctor builds `PathGrid(arena 80 m, 1 m, map.getColliders())` + `EnemyBuilder(..., () => this.getCombatants(), () => this.player, push)` + `loadFromDataFile()`; per-frame enemy update loop; `builderScreen` added to all 4 input gates (weapon swap / settings / inventory / inputEnabled); new commands **`enemy <id> [n]`** (spawn around you), **`enemies`** (list the store), **`eclear`** (force-kill live + purge corpses); **`dclear` now touches only `dummy_`-prefixed entries** (built enemies are no longer test dummies); new `enemybuilder` command opens the screen; Enemies readout (alive · defs · grid dimensions); dispose covers both. **Authoring screen (`src/ui/EnemyBuilderScreen.ts`):** plain Container on the dev console's ADT (the one-ADT rule) with the exact SettingsScreen park/restore (consoleWasOpen / focusedControl=null / canvas blur+refocus); form = id/name + 4 tier buttons (blurb updates per tier) + model/scale + HP/speed/aggro/wander + up to 3 attack rows (click KIND to cycle melee→ranged→charge→explosive; per-row range/windup/cooldown/damage — damage 0 disables a row) + map/count/spread; right column = tier blurb, TEST spawn (at player / in arena), orange **SAVE TO DATA**, status, hint. **SAVE = the browser's one true disk write:** the callback (a) registers the definition LIVE in the running store (spawnable immediately via `enemy <id>`) and (b) triggers a `.json` download of the full merged data file — the user drops it into `public/assets/enemies/` and the next boot fetches + merges it (same-id override / new-id add). No repo writes from the browser, per Decision 17. **v9 GUI gotchas found here:** `getControls`/`getControlsByType` gone (use `executeOnAllControls` on the ADT — and v9 Containers expose NO child-enumeration at all); `Control` has no `y`/`background`/`onClick`/`placeholder`; `width='100%'` on a TextBlock placed with `widthInPixels` OVERWRITES the pixel width with 100% of the PARENT (the 700 px panel) → right-column text ran off-screen — fixed by keeping pixel placement + a hard `wrapText()` (v9 TextBlock has no auto-wrap). **Verified (relay, 1920×920):** store merge — `enemies` lists all 4 defs from the fetched file; combat — scrapper aggro 12 m, melee DPS, player 100→40→0, corpse auto-removed by EntityDied; boss close + kill loop; **A\* routing — a hound at (−30,−30) chasing a player at (25,25) detoured cleanly around the central barrier cluster (14 s trace), and a scrapper on a 12 m line blocked by the (0,−14) barrier curved right to route around it**; wander (hound roaming its home circle at ≤16 m, never engaging); player-priority re-target (hound now closes 12 m in ~4 s straight at the player, old behavior kited by a bot); **builder screen renders pixel-perfect** (title, all form rows, tier blurb wrapped, TEST/SAVE/sub-label/hint/CLOSE — vision-verified, no clipping or overlap) and the SAVE path end-to-end (live store 4→5 defs, TestArena set gained `new_enemy×2` alongside its existing entries, file JSON contains the new def, saved def immediately spawnable); gait — feet spread mid-stride in a live chase screenshot. Build gate: `npm run build` green (1.45 s). Relay-only caveat: GUI button CLICKS can't be synthetic-driven (CDP pointer events don't reach v9 controls) — the click handlers are the same `onPointerClickObservable` idiom the admin panel rows and settings page use, and the callback they call was exercised directly; the user's real clicks are the final proof.
(22) — **Task 9 — robust dev admin panel: ActionRegistry + sectioned AdminPanel + live readouts + headless `__cop` bridge — done, build green, browser-verified.** Roadmap item: "Robust dev admin panel. Replaces DevConsole: action registry (systems self-register commands), sections, live readouts, headless `__cop.run()` bridge." **`src/admin/ActionRegistry.ts` (new):** the single command bus. `registerCommand(section, {name, desc, usage?, run})` + `registerReadout(section, {name, get})`; section insertion order drives panel layout and `help()`; `run(line)` parses/dispatches (built-in `help` generated from the registry; `clear` is a no-op at registry level so the headless path never errors); readouts are try/caught per-entry so one broken getter can never take the whole column down. **`src/admin/AdminPanel.ts` (new, replaces `DevConsole` — that file is deleted):** keeps the old public surface (`hostTexture`, `toggle`, `setRootVisible`, `isVisible`, `onToggle`, `print`, `clear`) so SettingsScreen/InventoryScreen hosting and Game’s park/restore logic are untouched. Layout (v9 px idiom from SettingsScreen: LEFT+TOP + leftInPixels/topInPixels): 70%×66% panel box (560×400 floor that YIELDS to the canvas cap — a 780×380 window gets a 560×364 panel, never clipping off-screen; 1920×920 gets 1344×607; 3440×1440 gets 2408×950); left column = sectioned command list (rows are Containers + `onPointerClickObservable` — the v9 click idiom; no-arg commands fire on click, arg commands prefill the input line and focus it); row pitch auto-scales to the column (min 12 px); right column = live readouts refreshed ~5 Hz via `onBeforeRenderObservable`, skipped entirely while hidden; bottom = command line (Enter-submit + focusedControl re-assert ported from the old console’s v8/v9 quirk fix; the panel now also auto-grabs focus on open). **Game.ts:** the old 22 flat `registerCommand` calls became sectioned registrations (Player: respawn/kill/pos + pos/speed/hp/state readouts; Movement: binds/bind/bindmode/bindreset + sprint/ads latch readouts; Weapons: loadout/inv/skin/assets + weapon readout; Enemies: dummy/dclear/killbot/squad/chop + dummies/bots readouts; World: map/mode/gore + mode/gore readouts; Network: lan + lan readout; System: fps readout). `help`/`clear` are panel builtins. New field `actionRegistry` (NOT `registry` — that name is taken by the pre-existing EntityRegistry). Constructor wires the **headless bridge**: `window.__cop = { run, readouts, help }` driving the SAME registry, so automation and GUI behave identically; `window.__game` (main.ts) stays for older probes. `PlayerController` gained a `speed` getter (velocity.length) for the readout. HUD hint now says "9 melee · ` admin panel". **Bug found + fixed live:** the legacy `chop` command lowercased the segment arg, so `chop armL` failed against the camelCase SEGMENT_NAMES (“arml” ∉ list) — now a case-insensitive lookup; `chop armL` and `chop arml` both verified working. **Verified (relay):** `__cop.help()` = all 7 sections grouped; `__cop.readouts()` = all 12 readouts with live values (pos/speed/hp/state/sprint/ads/weapon/dummies/bots/mode/gore/lan/fps); `__cop.run` exercised: dummy/chop/dclear/kill-flow/mode tdm→pve/gore off→on/bind left A (conflict check correctly refused `bind left W` while forward owns W); Backquote opens the panel (pointer lock released); all 22 command rows + 7 headers built in order; readout column live; `binds` command → settings parks the panel → Esc close restores it. Screenshot-checked at 1920×920: panel fully visible, title/input unclipped, columns separated, all sections present. Build gate green (tsc + vite, three passes). **v9 GUI gotchas (new):** `Control` has no `y`/`background`/`onClick`/`pointerOverCursor`/`pointerOverObservable` in v9 types — place with `leftInPixels/topInPixels`, click with `Container` + `onPointerClickObservable` (TextBlock is not a click target); ADT control enumeration is `executeOnAllControls(cb)` (`getControls()` is gone); `InputText` has no `placeholder`.
(21) — **Melee rebind: Digit9 (iCUE sniper side-button) + KeyV fallback — done, build green, browser-verified.** User (2026-12-03): "ok i have 3 buttons on that side two upper that are side by side. 4 is in the back and 3 is in the front.. then i have a sniper button. but i have it bound to 9 in the icue software. so bind mele to 9 for me." — that layout also answers the open numbering question from entry 20: the BACK/upper side button is his "4" = our Mouse4 (already bound to sprint — no change needed); the FRONT one is his "3" = our Mouse5; the SNIPER button is the third, remapped to keyboard 9 in iCUE, so it arrives as an ordinary `Digit9` KeyboardEvent the existing keyboard path handles. **Changes:** `DEFAULT_KEYBINDS.melee` = `{ keys: ['Digit9', 'KeyV'], mode: 'hold' }` (Digit9 primary — the iCUE sniper button; KeyV stays as the plain-keyboard fallback). Constructor migration mirroring the sprint one: a saved melee binding that is EXACTLY the old default (`['KeyV']`, hold) is upgraded to the new default and persisted; customized bindings keep the user's keys. `Digit9` already labels as "9" via `KeyLabels` — no label work. **Verified (relay):** fresh profile boots with the new default (live binding `["Digit9","KeyV"]` hold); seeding the saved old default at document start (CDP `Page.addScriptToEvaluateOnNewDocument` — the relay kills game tabs on `location.reload()`) upgrades it on boot: BOTH the stored value and the live binding become `["Digit9","KeyV"]`; sprint binding untouched (still toggle). The melee ACTION (swing/hit/damage) still lands with the weapons module (task 15).
(20) — **First-person fixes: head cull, muzzle fire origin, sprint toggle, melee key, Hex Staff → Machine Gun — done, build green, browser-verified.** User reports (2026-12-03, with screenshots): "my head is in front of the camera.. so i cannot see my gun" (back of own head dead-centre in the view), "the bullets come out of my face it looks like and not the gun", "and sprint should be a toggle i should just tap it and it is on.. and then tap it or stop moving to turn if off", "and no staffs or swords for now.. make sure a mele key is bound.. and we have hand guns.. auto rifles.. rocket launchers. machine guns.. type weapons. common stuff". **Head cull (`Actor.applyViewMode`, called at construction + every frame, cached):** the player's OWN head segment (original parts AND any skin replacement — both live under the head TransformNode) is hidden while `controller.preview` is false; creation/inventory/admin preview shows the full head, bots always render fully. Without it the camera (at the eye point, inside the biped's head, y 1.3–2.0) rendered the player's own head over the view. **Fire origin (`WeaponBase.muzzlePosition()` default = viewmodel root; `HitscanWeapon` override = its muzzle TransformNode; `Game.onMouseDown` uses it):** the hitscan ray AND the tracer now start at the muzzle (world space), not the camera — what you see is what hits. **Sprint TOGGLE (user spec, verbatim above):** `Keybinds` default sprint mode is now `toggle` (tap Shift or Mouse4 to latch, tap again to release); `MovementSource.setToggled?()` + `Keybinds.setToggled()` let the controller release the latch — `PlayerController.releaseSprintOnStop` auto-releases a latched sprint ONLY on the move-stop edge (`wasMoving` true → no input); tapping while standing still latches ON and stays on (tap again to off). Constructor migration: a saved sprint binding that is EXACTLY the old default (same keys, old hold mode) is upgraded to toggle; a customized binding keeps the user's chosen mode. **Melee (`Keybinds.melee = [KeyV] hold` + settings row + HUD hint):** the key is bound and rebindable now; the action itself lands with the weapons module (task 15). Settings page grew 14 → 15 rows (33 px pitch from y 114, panel 700 tall, reset at 618, status at 626 — verified no overlap). **Weapon roster (user: common guns only, no staffs/swords):** the Hex Staff is OUT — replaced by a Machine Gun (`WEAPONS.mg`: 12 rps, dmg 9, range 170, spread 0.012, new `model: 'mg'` procedural viewmodel) in the SPECIAL slot for all four classes; the roster is now pistol / smg / mg / launcher (handgun / rifle / machine gun / rocket). Pre-rack profiles storing 'staff' migrate to the class default (mg) via the existing normalizer. **Verified live (relay 1920×920, Felix/hunter):** FPS view — machine-gun viewmodel bottom-right, centre CLEAR of head geometry, crosshair + full HUD (SQUAD/HP/RADAR); sprint: tap-while-still latches and STAYS on, W = 9.0 m/s (vs 5.5 walk), W release → auto-off, tap-on/tap-off, Shift path identical; ADS 1.05 → 0.4725 → 1.05; key 2 → Machine Gun; MG tracer starts at the muzzle. **Relay gotchas (new, v9):** (a) v9 GUI `Control.left`/`.top` return "20px"-style STRINGS — parse (px/%) before summing a layout walk; (b) the relay's trusted canvas clicks reach the canvas but v9 GUI does not always process them as control clicks (a real user mouse works — the user's own launches/START clicks prove the code path) — drive GUI buttons by calling the screen's method directly (e.g. `creation.launch()`) or click the layout-computed position; (c) the settings key is deliberately gated `!isLocked` (first Esc exits pointer lock, second opens settings) — exit the lock before testing; (d) synthetic key taps must span at least one frame between down and up or edge-triggered actions (weapon switch, settings) never see the transition. 
(19) — **Bipedal cyborg-cat rework (quadruped → upright humanoid) + mouse controls (RMB ADS, Mouse 4/Shift sprint) — done, build green, browser-verified.** User (2026-12-03, with concept-art refs): "...you have to re do it so it is a Cyborg Humanoid Cat that is on two legs with human like arm and hands legs feet.. so the weapons obviously match and line up. and make mouse 4 sprint please." + clarify answer: "Left mouse shoots.. Right Mouse Aim down sites.. Mouse 4 is sprint.. it can also be shift."
**Avatar (`src/entities/player/CatAvatar.ts` full rewrite):** upright bipedal — root at the FLOOR, eyes at y 1.7 (exactly the FPS eye height), ear tips ~2.0 m, human arms (shoulder/upperArm/foreArm/hand/thumb/fingers) and legs (thigh/knee/shin/foot) on L/R sides, segmented tail; every part name ends in L/R so side detection is unambiguous. The cat head identity from the concept art is kept (big ears, amber slit eyes, whiskers, cyan forehead sensor, mechanical neck) on a plated humanoid body (pauldrons, chest core, boots).
**Segment/gore layer:** `SegmentName` = head|torso|armL|armR|legL|legR|tail (replaces quadruped legFL/FR/BL/BR). `DestructibleBody.initSegmentHp` uses legL/legR + armL/armR (new `gore.armHp: 25`). `SegmentedBody` maps nodes by L/R suffix + arm/leg/head keyword sets, with a legacy fallback (TestDummy keeps its 4 stub legs, grouped two-per-side: leg0/2→legL, leg1/3→legR). Skin slots (`AssetTypes.SkinSlot`, shadow-cat manifest v2, `scripts/assets-sync.mjs` SLOTS) all moved to the bipedal set. NOTE: assets-sync REGENERATES `src/assets/assetIndex.ts` on every build — a failing manifest drops the pack from the index and exits 1 (silent for the vite part when piped).
**Mouse controls (`Keybinds`/`KeyLabels`):** mouse buttons are first-class binds via window-level pointerdown/up/cancel (works under pointer lock). `mouseCodeForButton` maps DOM e.button 0-5 → Mouse1..Mouse6 following the PHYSICAL button number (0=LMB→Mouse1, 1=MMB→Mouse2, 2=RMB→Mouse3, 3=side 1/browser-back→Mouse4, 4=side 2→Mouse5, 5→Mouse6) — the user's "mouse 4" is side button 1. Defaults: `ads = [Mouse3]` (RMB, hold), `sprint = [ShiftLeft, ShiftRight, Mouse4]`. Gotcha found live: a first draft mapped e.button 4→Mouse4 and skipped 3 — wrong: the DOM's first side button is e.button 3. CDP `Input.dispatchMouseEvent button=back` presses are dropped while the pointer is locked (test-rig artifact; real mice emit trusted pointerdowns), so the mapping was verified with a synthetic `new PointerEvent('pointerdown', {button:3})` → sprint engaged, same speed as Shift.
**ADS (`PlayerController` + `GameConfig.player.ads` {fovScale 0.45, speedScale 0.45, zoomRate 14}):** while the ads bind is held — and not sliding, not in preview — `camera.fov` lerps toward `baseFov × 0.45` and movement speed scales ×0.45 (crouch still multiplies in). `applySettings` now stores `baseFov` and only overrides the live fov when not aiming. HUD hint line updated ("Shift / Mouse 4 sprint | RMB aim") and the crosshair tightens/cools while ADS. `Game` suppresses the canvas contextmenu (RMB is a game button). Verified live at 1920×880: RMB press → fov 1.05→0.4725 exact, isAds true, speed ratio 0.45 exact; release → smooth return. Preview framing solver re-tuned for the taller biped (TOP 1.35→2.0, AIM 0.9→0.65, MARGIN 0.25→0.2); the select-frame 328 px stage shift is unchanged (correct for the fixed-px 1560 creation frame; looks large only in abnormally small windows). Verified: 1920×880 @ fov 1.05 → biped fully in frame, ~60% of frame height, left-of-centre as designed, no clipping.
**Settings page (`SettingsScreen`):** 14 rows (new Aim-ADS row), 35 px pitch, panel 690 tall; capture now accepts MOUSE BUTTONS (capture-phase window pointerdown → `mouseCodeForButton`, conflict check via `findOwner`); `KeyLabels` gained the Mouse1..Mouse6 labels + friendly-name mappings. Verified live: ADS row captures MMB then RMB via trusted clicks; no row overlaps the reset button/status line.
**Build gate:** `npm run build` green (assets-sync 2 packs, tsc, vite). Unverified-by-rig only: side-button press under CDP pointer lock (see above). (18) — **Babylon.js v9 upgrade (8.0.0 → 9.38.1) + FOV-adaptive avatar preview framing — done, build green, browser-verified at 1920×1080 and 3440×1440.** User: "damn i thought we were using v9" / "we want current stuff, this tech moves too fast to build on the old stuff". **Upgrade:** `@babylonjs/core|gui|loaders|materials` `^9.38.1` (resolves 9.38.1). tsc --noEmit + vite build passed FIRST TRY — zero code changes (v9's breaking changes don't touch our API surface: 3 packages, ~44 imports, no custom decorators, no NodeMaterial authoring). v9 brings the roadmap-relevant features: clustered lighting, textured area lights, **particle flow maps/attractors** (gore upgrade — pairs with the `babylon-npe` MCP now installed), **large-world rendering / floating origin** (open world), **animation retargeting** (enemy builder), SDF text + outline renderer (HUD/stylized cats), improved NavMesh (enemy pathfinding). **Framing fix (`PlayerController` preview block):** the creation/inventory preview camera used a fixed 3.0 m radius, so the cat's on-screen size tracked the user's FOV setting (0.6–1.6 rad) — narrow FOV = cat ~2× bigger and cropped (the user's "they were large"). Replaced with a per-frame bisection solver: horizontal radius solved so the model's vertical span (ear tips 1.35 m .. feet, +0.25 m margin) fills a fixed **80% of the half-FOV** — identical framing at any FOV and any resolution (the select shift stays a pixel computation). Verified: 1920×1080 @ fov 1.05 → r=1.29 m, whole cat ~60-65% screen height, no clipping, no panel overlap; 3440×1440 @ 1.05 → whole cat; 3440×1440 @ 0.6 (narrow) → r=3.4 m, whole cat ~70-75% frame height, zero clipping. Tunable: the 0.8 fill factor is one constant.
(17) — **select + inventory UI rework (user's Destiny-2 layout references, between roadmap tasks) — done, browser-verified.** User: "we are copying the layout mainly but selection screen should be like this and player Inventory screen when they Press I should open to something like this and then each slot has spaces for more weapons" (3 screenshots: Destiny 2 character select, Destiny 2 character screen, weapon detail). **Creation screen (`src/ui/CreationScreen.ts` full rewrite):** 1560×860 centered frame — left 905 px STAGE (title, class banner, hair-color placeholder boxes, orbiting 3D avatar) + right 595 px column (nameplate, three 70 px class cards with gold selected accent, SELECT CHARACTER panel: name `InputText`, SKIN button → `AssetRegistry.pickerList` popup, three loadout-role buttons showing the EQUIPPED weapon per role (click cycles the roster), KEYBINDS, full-width START). **Inventory screen (`src/ui/InventoryScreen.ts`, NEW — opens on I, closes on I/Esc):** Destiny character screen — 1440×810 centered frame: nameplate + POWER box (sum of the three equipped weapons' `power`), LEFT weapon rack (PRIMARY/SPECIAL/HEAVY rows: one 54 px equipped cell + four 30 px stash cells each), RIGHT armor rack (HEAD/TORSO/PAWS × 4 dimmed placeholders — the armor module is a later task), center 3D avatar, and a 480 px detail overlay (weapon name/power/stat bars/flavor + EQUIP action). Click an EMPTY cell → role picker (roster via `weaponsByRole`); click a FILLED cell → detail panel; EQUIP swaps with the currently equipped weapon, which drops into the clicked stash slot. **Data model (`WeaponTypes.ts`):** `Loadout` is now the RACK form — each role is a `RoleLoadout { equipped: string; stash: (string|null)[] }` (`STASH_SIZE = 4`). `GameConfig.normalizeLoadout()` is the single migration path (pre-rack per-role strings → empty racks, whole-loadout de-dupe with first-occurrence-wins, unknown/missing → class default) and runs in `PlayerProfile.load()` at boot, so old saved profiles survive; `defaultLoadout()` returns the rack form. **Preview framing (`PlayerController.previewFrame`):** `'select'` shifts the avatar toward the stage (a fixed 328 px canvas-center→stage-center offset converted to world units from the live fov + canvas size — resolution independent; `Cross(Up, forward)` is screen-right, field-proven by the A/D fix) and `'center'` keeps it canvas-centered for the inventory. **`Game.openInventory()/closeInventory()`:** exits pointer lock first, parks the console root, detaches the viewmodels, sets `preview=true` + frame, hosts the screen on the dev console's ADT (the §14.19 one-interactive-ADT rule). Close disposes the screen, restores the viewmodel and console. Update-loop gating: the I edge only OPENS while no panel owns the screen; while open, the screen's capture-phase window listener owns I/Esc and closes IMMEDIATELY (no arming timer — the inventory is always opened un-locked) with `stopPropagation` so the settings Esc branch never sees it. `Keybinds` gained the `inventory` action (default KeyI, hold); the settings page lists it as a row. Verified headless at 1920×1080 (zero `__errs`): full flow — wipe → select screen (every element coordinate-measured; loadout buttons label the equipped weapons; hair boxes below the title) → name typed via CDP key events → START → profile `{Felix, hunter, smg/staff/launcher racks}` → I → inventory (nameplate `Felix #0001`, power 672) → empty stash cell → picker → SMG → cell → detail (power 143) → EQUIP (swap — SMG equipped, pistol stashed, power 660, persisted) → I → closed (viewmodel re-attached, input restored) → screenshot-verified first-person SMG viewmodel + inventory composition matching the references; settings Esc toggle regression clean. New pitfall: §14.22 (v8 GUI default alignment is CENTER — explicit LEFT/TOP + `leftInPixels`/`topInPixels` for everything). **Next:** slide camera ("back of my head", user-deferred), then Task 8 step 2 (CTF). (16) — **controls pass (user-requested, between roadmap tasks): A/D inversion fixed + keybinds settings page — done and browser-verified end to end.** The inversion was `PlayerController.rightFlat()` = `Cross(forward, Up)` — in Babylon's LEFT-handed system that is screen-LEFT; it is now `Cross(Up, forward)` (verified: A −5.57 / D +5.57 / W +5.57 / S −5.57 per 60 frames, zero drift). New `src/ui/SettingsScreen.ts` = the keybinds page: one row per action with key cell + HOLD/TOGGLE mode cell, click-to-capture (Esc cancels), in-use conflicts named ("FORWARD USES W — ESC TO CANCEL"), RESET TO DEFAULTS, auto-persist through the shared `Keybinds` instance (`cop.keybinds.v1`). Three entry points: the creation-screen **KEYBINDS** button, the settings key (default Esc, not while pointer-locked), and dev console `binds` (plus `bind <action> <key>`, `bindmode <action> <hold|toggle>`, `bindreset`). **Hosting rule (pitfall §14.19):** the page is a Container on the dev console's ADT — never a second `CreateFullscreenUI` (two fullscreen ADTs pick independently; the creation panel is parked while the page is up and restored on close). While open: pointer lock released, player input gated, capture-phase window listener owns the keyboard (stopPropagation), console root parked, ADT focus dropped. `KeyLabels.ts` gives human key names + friendly-name parsing for the console. DevConsole: ENTER-submit via `onKeyboardEventProcessedObservable` (the old `onTextChangedObservable` execute-per-keystroke made multi-word commands impossible), and the Enter handler re-focuses the input — v8's `InputText.processKey(RETURN)` clears `focusedControl` first (§14.20). Verified headless at 1600×900: creation→page→rebind→persist→conflict→cancel→close→restore, launch→in-game Esc→rebind→close→input restored→movement check, and console `binds`/`bind`/`bindmode`/`bindreset` typed with real keyCodes — zero `__errs` (techniques §14.21). **Next (user, deferred): the slide camera** — "when sliding it is strange i just see the back of my head". Task 8 (PvP modes) step 1/3 remains as committed — mode architecture + TDM live; CTF (step 2) and TPC (step 3) are the next roadmap commits. **Task 8 detail (commit ad7e2cd):** abstract `GameMode` (abstract `id`/`displayName`/`scoreLabel`, score tally + target/time-limit end handling, `onKill`/`onActorDied` hooks) and `ModeManager` (mode lifecycle — `setMode('tdm'|'ctf'|'tpc'|'pve')`, `GameConfig.pvp.respawnDelay` respawns at team spawns, `ModeStarted`/`ScoreUpdated`/`ModeEnded` on the EventBus). TDM is fully playable: `TestArena` gained team spawns + emissive spawn pads (red (−34,34) / blue (34,−34)); `Combatant` is the new shared interface (`root`/`isDead`/`takeDamage`) that BOTH `Actor` and `EnemyBase` implement — bot targeting types to it, no special-casing. `Actor` carries `team`/`pvp`/`teamSpawn`: in PvP a lethal hit is a real death (existing ragdoll + gore via `DestructibleBody`, then respawn at the team pad after 5 s); in PvE the old down/revive model is untouched. Each team is a `Squad`: the player's red squad (existing) + a bot-only blue `pvpTeam` parked at the blue pad and inactive during PvE (`setActive` toggles it; separate bot name pools per team so radar/dev names never collide). `BotBrain`'s follow step branches: PvE follows the player; PvP advances the team toward the live ENEMY centroid with the bot's formation offset, and aims there. `Game` wires a mode-aware enemy provider (PvE → test dummies, PvP → the enemy team's actors) and dev console `mode <tdm|ctf|tpc|pve>` — PvP→PvE parks blue, restores dummies, restores down/revive. HUD: an amber `KILLS  RED n : n  BLUE` row at top-center while a mode runs (v8 top-row anchor pitfall §14.18) and the DOWN overlay reused as the mode banner ("TEAM DEATHMATCH — first team to 20", hidden after `ModeEnded`). CTF/TPC are declared placeholders in `ModeManager` (`ctf`/`tpc` answer with their step description): step 2 = flag entity + carry/return/capture, step 3 = point holds + per-second accrual (`GameConfig.pvp.ctf/tpc` tuning already in). Preview-verified (1920×1080, headless): TDM 75 s — both teams engaged, score 6:12, player killed → ragdoll → respawn at the red pad with 5 s grace, blue bots advanced to within the red half; PvP→PvE — blue parked/hidden, red back to PvE, dummies restored; PvE down/revive path still intact (down 12 s, revive/respawn 100/100); zero `__errs` in every phase. (14) — **task 7 done: destructible bodies + gore — fully procedural, verified in preview.** `SegmentedBody` now tracks per-segment HP (`GameConfig.gore`: head 30 / legs 25 / tail 15 / torso 60% of body HP); a hit on a broken segment **severs** it — the segment flies off via `GoreSystem.launchDebris` (ballistic, 3 bounces, spin, sink after TTL). `DestructibleBody` orchestrates: every landed hit → `spawnBloodSpray` (point-emitter ParticleSystem, additive soft-dot DynamicTexture, volume scales with damage); death → **full ragdoll** (every segment flies off) + `spawnBloodPool` (ground decal, 0.7 s grow-in, fade after `poolLife`, capped `poolMax`) + `spawnGuts`; player down ≠ death → dramatic burst, **body stays whole**; revive/respawn → `reattach()` (segments return, HP reset). All actors (player + squad bots) and the new segmented `TestDummy` (head/torso/4 legs/tail boxes) wire through `takeDamage(..., point, mesh)` — `BotHitscan`'s ray filter now accepts body-part meshes and passes the picked mesh so the hit resolves to a segment. `SettingsSystem.gore` (default ON) gates all new spawns; dev console `gore <on|off>` (settings) + `chop <segment>` (force a sever on a dummy); `dclear` → `GoreSystem.clearAll()`. Pitfall: §14.17. Preview-verified: head chop (head flies off + pool grows in), kill ragdoll (6–7 boxes scattered around the pool, one still airborne), down (severed: [] for the 12 s timer), respawn (body whole, 100/100), zero `__errs` end to end. (13) — **task 5 done: weapon roles + loadout + the combat loop actually works.** The three `WeaponSlots` are now ROLES (primary/special/heavy, decision 16); weapons are DATA in the new `GameConfig.weapons` roster (pistol/smg/staff/launcher — 4 defs, 4 procedural viewmodels in `HitscanWeapon`); 1/2/3 (rebindable `Keybinds.weapon1/2/3`) swaps roles — viewmodel re-parents on `WeaponSwitched`; the **creation screen gained a loadout row** (one button per role, click cycles that role's roster) and `PlayerProfile.loadout` owns the LAST loadout across runs (class preset seeds fresh profiles; old saved profiles auto-migrate to the class default). `TestPistol` deleted (its data moved to the roster). **Combat wiring fixed along the way — three latent 0.2.0 gaps found by headless verification:** the `DamagePipeline` was defined but **never constructed** (player shots dealt zero damage, ever); `TestDummy`'s box was never parented to its root (every dummy body rendered at the world origin, so rays missed it); killing-blow damage never tallied in `StatsSystem`. Now: `Game` builds registry+stats+pipeline (BEFORE `buildWorld` — the boot dummies register into it), `EnemyBase` optionally carries the bus and emits `EntityDamaged`/`EntityDied`, kill credit rides the weapon's owner (`WeaponBase.attachOwner`), deaths clean the enemy list + registry. Verified headless: old-profile migration, all 3 role weapons fire and kill, `damageDealt 160`, both kills credited to the player, creation flow (default → cycled → persisted loadout) at 1920×1080,   launcher viewmodel visible on camera. New pitfalls: §14.8–14.11. (12) — **3440×1440 (21:9) verified and now explicitly supported.** The render pipeline needed no help — canvas fills the window, `engine.resize()` on the window resize event, camera derives aspect (2.389) from the viewport: zero stretching at any resolution. The GUI did: HUD sizes are now a **1080p baseline × render-height ratio, clamped 1–1.5** (`HUD.setScale`, applied by `Game.applyUiScale()` on boot and every resize — 1440p → 1.33). Verified at 3440×1440: engine/ADT 3440×1440, radar 213 px, fonts ×1.33, crosshair dead-center, radar ring a true circle, resize back to 1920×1080 reverts to baseline. The creation panel and dev console stay 1080p-sized (centered, readable — scaling them is a cosmetic follow-up). (11) — **task 4 done: actor model + co-op squad + death/revive + HUD map.** Player and bots are the same `Actor` (decision 3): shared `PlayerController` fed by `Keybinds` (human) or `BotBrain` (AI) through the `MovementSource` interface. Squad = 3 slots, `fill()` auto-fills empty slots with cat bots (any class combo — decision 14). Death model (nine lives REMOVED): lethal damage **DOWNS** the player (input off, avatar falls) — return paths: a `reviveClass` bot (titan placeholder) **rejoins 12 m behind the downed ally along the squad's travel direction and runs to them** (user: "they just spawn back a ways and have to run to you"), then channels `reviveTime` 4 s in `reviveRange` 2 m → revive on the spot; or the `downDuration` 12 s timer → safe-spot respawn + `respawnGrace` 3 s. Bots die and respawn after `botRespawnDelay` 5 s. `SegmentedBody` groups the avatar into 7 gore-ready segments (task 7 groundwork). HUD: **top-left SQUAD/HP rows + combined radar panel** (M toggles the 70%-centered full map, input gated while open); DOWN overlay with live revive line. Dev console: `map | kill | dummy [n] | dclear | killbot | squad | respawn`. New v8 GUI findings: §14.7 (fill/border/hidden renamed; TextBlocks stretch to the parent; control+text alignment double-offsets). New structural decision 18 (rejoin rule). (10) — **roadmap v4: co-op + authoring scope (user).** New: **3-player PvE co-op — any class combo (three Titans fine) — and fully solo-playable** (cat bot allies fill the squad; goal 24 / decision 14); **user self-serve asset import pipeline** for skins/armor/models/textures (goal 25 / decision 15); **weapon slots become roles — primary/special/heavy — swapped on 1/2/3 (keybindable) with a pre-mission loadout pick** from inventory or last loadout (goal 26 / decision 16); **F = super ability, B = timed form change, plus a skill tree** (goals 27–28); **enemy builder** — author/tweak enemies per map as data (goal 29 / decision 17). Task table renumbered 4–17 (inserts: 5 weapons/loadout, 6 asset pipeline, 10 enemy builder; old 5–14 shift to 7–17; old task 12's weapons half moved to 5, abilities half stays at 15). (9) task 3 done: player profile + creation screen (localStorage persistence, class picker with live avatar re-tint, name-gated start, auto-resume on reload; verified headless end-to-end — §14.6 v8 GUI layout rules: absolute positioning via `leftInPixels`/`topInPixels` + LEFT/TOP alignment, bare numbers = percentage ratios). (8) enemy tier ladder added per user: **Trash → Champion → Mini Boss → Boss** (goal 22; bases `EnemyBase`/`BossBase` already exist — the ladder is data on them, §6, lands in task 11); **characters keep evolving as the player progresses** (goal 16 extended) and **there is no end to the game** — endless scaling (goal 23). (7) server box provisioned (CT 124, CoP.powertrippin.arpa) + combat additions (ADS/melee/grenades/weapon economy; class roster Titan/Warlock/Hunter). (6) server model settled: LXC + Node ws server, Babylon stays. (5) roadmap v3. (4) task 2 movement done. (3) roadmap v2. (2) roadmap v1. (1) v8 fixes. **Step 1: project init, test arena, FPS controller, build validation.**

---

## 1. Project Overview

| | |
|---|---|
| **Genre** | PvE-first action looter shooter — open world with portals to maps/dungeons, **3-player co-op PvE (solo-playable — bots fill the squad)**, PvP modes (TDM/CTF/Points) up to 6 players on LAN |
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

- **Babylon.js v9** (pinned `^9.38.1` → 9.38.1, upgraded 2026-12-03) —
  `@babylonjs/core` (engine/scene), `@babylonjs/loaders` (GLTF/OBJ for
  future cat models), `@babylonjs/gui` (HUD/console), `@babylonjs/materials`
  (PBR/advanced materials). The v8 GUI 2D API (Container/InputText) carried
  into v9 with a zero-change upgrade (log entry 18); v9 adds clustered
  lighting, particle flow maps/attractors, floating-origin large-world
  rendering, animation retargeting, SDF text, the outline renderer and
  NavMesh improvements. §14 below is v8-era; entries 23–24 cover the v9
  deltas.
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
│   ├── WeaponTypes.ts       # WeaponDef/WeaponRole/Loadout data types
│   ├── WeaponSlots.ts       # 3 role slots: primary / special / heavy
│   └── HitscanWeapon.ts     # data-driven hitscan (viewmodel/muzzle/tracer/impact from WeaponDef)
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
├── admin/
│   ├── DevConsole.ts        # ` key console (help/lives/respawn/pos/lan/gore)
│   ├── DebugOverlay.ts      # FPS/draw/mesh/position readout
│   └── LanHooks.ts          # LAN status + API surface (relay in step 4)
└── assets/                  # (task 6) user-authored content — decision 15
    ├── audio/               #   MP3 soundtrack (auto-discovered)
    ├── models/              #   glTF models (skins, armor, enemies, props)
    ├── textures/            #   texture sets referenced by model manifests
    └── manifests/           #   auto-generated asset registry (data, no code)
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
`WeaponSlots` = 3 ROLES (primary / special / heavy) → active
`HitscanWeapon`. Weapons are DATA: `GameConfig.weapons` roster
(`WeaponDef` — rate/damage/range/spread/viewmodel kind); the class
builds its three viewmodels from the profile's loadout. The active
viewmodel is parented to the camera (positive z, §14.1), re-parents on
`WeaponSwitched` (1/2/3). Fire = hitscan raycast: muzzle flash, tracer,
impact spark, recoil kick, `WeaponFired`/`WeaponHit` events; the hit
carries the picked MESH (the `EntityRegistry` resolves it — §14.9).
Bots use `BotHitscan` (same data, no viewmodel).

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
  the segmented destruction model (decision 6). The ladder lands in task 11;
  enemy definitions are authored in the **enemy builder** (task 10) — data,
  never code (decision 17).

## 7. Gore & Destructible Body System (design map — explicit content)

All gore is **procedural** (particles + decals), no external assets.

| Component | File | Behavior (implemented — task 7) |
|---|---|---|
| `GoreSystem` | `effects/gore/GoreSystem.ts` | Manager; `spawnBloodSpray / spawnBloodPool / spawnGuts / launchDebris / clearAll`; gated by `SettingsSystem.gore` (existing effects finish); pools + debris capped |
| `BloodSpray` | in `GoreSystem` | Point-emitter ParticleSystem per hit — soft-dot DynamicTexture, additive blend, volume scales with damage, auto-disposes |
| `BloodPool` | in `GoreSystem` | Ground decal disc (DynamicTexture); 0.7 s scale-in, fades after `poolLife`, capped at `poolMax` |
| `Guts` | in `GoreSystem` | Chunk-particle burst for kills / heavy hits |
| `Debris` | in `GoreSystem` | Ballistic flight of severed segments — gravity, 3 bounces, spin, sink after `debrisTtl` |
| `SegmentedBody` | `effects/gore/SegmentedBody.ts` | 7 segments (head/torso/4 legs/tail); per-segment HP (`GameConfig.gore`); `hit()` → damage → **sever**; `reattachAll()` / `resetSegments()` |
| `DestructibleBody` | `effects/gore/DestructibleBody.ts` | Orchestrator: hit → spray + segment damage (severs on break); death → ragdoll all + pool + guts; **down → burst, body stays whole**; revive/respawn → reattach + HP reset |

Wiring (as built): `Actor/EnemyBase.takeDamage(amount, attacker, point, mesh)`
→ `DestructibleBody.hit()` → the segment of the picked mesh; `EnemyBase.die()`
→ `onDeath()` (+ the loot hook arrives with task 11); player `die()` →
`onDown()`; `BotHitscan`'s ray filter accepts body-part meshes and passes the
picked mesh through. Bosses: multi-stage destruction gated by `BossBase.phase`
(task 11+).

## 8. Abilities (cat powers)

`AbilityBase` (cooldown contract). Planned: **CatPounce** (dash damage),
**ClawDash** (melee arc), **NightVision**, **FelineAgility** (speed/jump
boost), **LifeSteal** (convert a lost life into a burst — 9-lives synergy).

Task 15 (v4) adds the user's shape: **F = super ability** (per class —
specifics the user's to decide), **B = form change** (enter a new form for
a duration — TBD), Q = per-class grenades, new attacks; the **skill tree**
spends task-11 skill points on stat/ability nodes (goal 28).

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
  Provisioned at task 17 start (protocol design first, either way).
- **Babylon.js stays** (user left the engine call open — "if you like
  babylon.js"). Verdict: yes, for our goals. The client is
  browser-native (friends open a URL, no install) and Babylon is the only
  mainstream JS engine with a real 2D GUI framework — which is most of the
  "epic" layer (creation screen, chat panel, mail/vault/vendor screens,
  dev panel). Scene graph, particles and skeletal-animation hooks cover
  gore + zones; the server is renderer-agnostic Node, so no conflict.
  Only a physics module (cannon-es or homebrew) may be added for task 7
  ragdolls — a module choice, not a framework swap.
- `Vite host: true` already exposes dev/preview on the LAN (pre-server use).
- **PROVISIONED 2026-12-02:** CT **124 `cop`** — Debian 13 (template 122,
  manual subvol copy; `pct clone` can't linked-clone subvols on this PVE),
  192.168.1.25, unprivileged 1GB, agent-key SSH, Node installed. Name:
  **CoP.powertrippin.arpa** (unbound → .25, direct-IP style like truenas —
  players open the name, no HAProxy). Placeholder ws service stands in
  until task 17 replaces it with the real game server.

## 11. Admin / Developer Tools

- **DevConsole** — toggle with `` ` ``; commands: `help`, `lives [n]`,
  `respawn`, `pos`, `clear`, `lan`, `gore <on|off>`, `chop <segment>`.
  Opening releases pointer lock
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
| 3 | ~~**Player profile & creation screen.**~~ **DONE 2026-12-02.** `PlayerProfile` (name, class, level/XP placeholders, lifetime history, vault/mail refs — localStorage `cop_profile_v1`; same interfaces move to the host in task 17) + `CreationScreen` GUI: name input, **class picker with live avatar preview** (pick re-tints the cat), start-run flow gated on a non-empty name; boot auto-resumes an existing profile (no creation on reload). Classes are data — starter roster **Titan, Warlock, Hunter** (more later) as stat/tint presets in `GameConfig.CLASSES`. Verified headless: full flow (type → select Warlock → start) + reload persistence. **v8 GUI layout lessons** (§14): `leftInPixels`/`topInPixels` + `LEFT`/`TOP` alignment = absolute positioning; bare numbers are percentage ratios (`ValueAndUnit`) — use `*InPixels` setters; plain `Container` does NOT stack children. | Everything after this (actors, PvP, server) needs player identity first |
| 4 | ~~**Actor model + co-op squad.**~~ **DONE 2026-12-02.** `MovementSource` input abstraction (Keybinds ≡ BotBrain → one grounded controller, decision 3); `Actor` (controller + CatAvatar + PlayerStats + name tag + down/dead states); `Squad` (3 slots, `fill()` auto-fills bots, smoothed travel direction + rejoin point — decision 18); `BotBrain` (revive → engage → follow; `reviveClass` = titan placeholder; bots die and respawn, never down); `BotHitscan` (no viewmodel); `SegmentedBody` (7 segments, task 7 groundwork); Player extends Actor — **nine lives removed**: down → titan revive on the spot OR 12 s safe-spot respawn + grace. HUD: top-left squad/HP + **radar panel, M = full map** (input gated); DOWN overlay with live revive line. Verified headless: auto-fill 3/3, bot respawn, titan run+channel revive, down timer, radar/full map placement. | PvE co-op is the main game's session shape — everything after builds on it |
| 5 | ~~**Weapon roles + loadout pick.**~~ **DONE 2026-12-02.** `WeaponSlots` = 3 roles (primary/special/heavy); roster data in `GameConfig.weapons` (4 defs); `HitscanWeapon` (data-driven, 4 procedural viewmodels) replaces `TestPistol`; 1/2/3 rebindable swap with viewmodel re-parent; creation-screen loadout row (cycle per role); `PlayerProfile.loadout` remembers the last kit, class presets seed defaults, old profiles auto-migrate. **Plus the combat-loop wiring it exposed as broken** (pipeline never constructed, dummy box unparented, kill-blow stats — §14.8–14.9): `Game` now owns `EntityRegistry`+`StatsSystem`+`DamagePipeline`, `EnemyBase` emits damage/death events, kill credit via weapon owner. The inventory-based re-pick screen still lands at home in task 13 (pitfalls §14.8–14.11). | User-requested (v4); small — rides on existing `WeaponSlots` + `Keybinds` |
| 6 | ~~**Asset import pipeline (user self-serve).**~~ **DONE 2026-12-03.** `AssetRegistry` (glTF via core `SceneLoader` + loaders `GLTFFileLoader`, per-URL container cache, clone per actor, `fitInto` auto-scale/center onto the slot box; procedural parts generated per material spec); `public/assets/models/<pack>/manifest.json` → `scripts/assets-sync.mjs` validates (license + slot refs) → generates `src/assets/assetIndex.ts` (runs in `npm run build`); `CatAvatar` part registry + slots mirroring SegmentedBody segments (hide/show via `setEnabled`); `Actor.applySkinPack` parents skins under the SEGMENT (task 7 `detach()` safe); creation-screen SKIN row with live preview; `PlayerProfile.skin` persists; dev console `assets` / `skin <id>` / `skin none`. Sample packs: `shadow-cat` (procedural dark cat + red eyes), `duck-test` (CC0 glb — pipeline test asset). **Preview framing**: camera sways at fixed radius while the avatar is shifted sideways (`controller.previewOffset()` applied in the actor's re-pin) — the centered panel covers anything at screen center, and the look target IS the player position (engine-matrix verified: cat at screen x 0.187, panel edge 0.347). **Fresh-matrix rule** (§14.13): cached world matrices went stale and sent the first glTF head 12m off. Verified headless 1080p: full cycle base→duck→shadow→none, glb head seated on the neck (world 0,1.05,12.6), start-run with skin, zero `__errs`. | Unblocks the user's parallel content work; every later task wants real skins |
| 7 | ~~**Destructible bodies + gore.**~~ **DONE 2026-12-03.** All procedural (§7, as built): `SegmentedBody` per-segment HP (`GameConfig.gore` tuning); `DestructibleBody` orchestration — every hit sprays blood and damages the segment of the picked mesh, **severing on break** (segment flies off as ballistic debris — homebrew impulse flight: gravity, 3 bounces, spin, sink; no physics engine); death → full ragdoll + blood pool + guts; **player down ≠ death** — dramatic burst, body stays whole, revive/respawn reattach (HP reset); shared by enemies (segmented `TestDummy`: head/torso/4 legs/tail), actors (player + squad bots) and later bosses; `BotHitscan` ray filter accepts part meshes; `SettingsSystem.gore` gates new spawns; dev console `gore <on|off>` + `chop <segment>`; `dclear` → `GoreSystem.clearAll()`. Pitfall §14.17. Preview-verified: head chop, kill ragdoll, down (severed: []), respawn (whole, 100/100), zero `__errs`. | The user's favorite spectacle — PvP deaths must look right before the modes task |
| 8 | **PvP modes.** Mode manager + **TDM → CTF → Team Point Control** as separate rules modules with scoreboards; bots fill teams (each bot = an actor with a class profile); kills use the destructible body. **2026-12-03: step 1/3 DONE — mode architecture + full TDM** (above, note 15). Steps 2 (CTF: flag entity + carry/return/capture) and 3 (TPC: point holds + per-second accrual) are declared placeholders in `ModeManager` and land as their own commits. | User-requested test vehicle for movement/gore "in action" |
| 9 | **Robust dev admin panel.** Replaces `DevConsole`: action registry (systems self-register commands), sections, live readouts, headless `__cop.run()` bridge. | Dev tool for everything above and below |
| 10 | **Enemy builder + tier content.** Authoring tool (a dev-panel section): pick a model (from imported assets), assign a **tier (Trash / Champion / Mini Boss / Boss)**, stats, attack behaviors, per-map enemy sets → **writes enemy data files** (decision 17 — the builder writes DATA, never code). | User: "we will be tweaking them and adding more and more for different maps" |
| 11 | **PvE co-op loop + leveling & history.** The **3-player co-op session** (solo = bots fill the squad, goal 24): tier ladder on `EnemyBase`/`BossBase` + spawner, player HP/lives, damage pipeline into `Game`, grunt deaths run the destructible body, loot drops → inventory/mail. **Plus `LevelSystem`**: XP from kills/loot/completes (scales by enemy tier), XP curve + **skill points** + level-up rewards in `GameConfig` — **character keeps evolving as the player progresses (goal 16)**; per-run `StatsSystem` rolls up into the profile's lifetime history; endless scaling, no end (goal 23). | The MAIN game's core loop — leveling + skill points feed task 15 |
| 12 | **Chat system.** `ChatSystem`: message records on the EventBus (who/what/channel), GUI chat panel (recent lines + input line via keybinds), local echo for solo; **wire protocol lands with task 17** (chat rides the same connection). | "should have a chat system" — cheap to build early, protocol deferred |
| 13 | **Open world + home + loadout screen.** Persistent **home = starting area**: the hub zone is the player's home (portal structure, §7/decision 7) with **mail, vault and vendor stations placed in its map data**; zone manager (load/unload, position continuity); all maps as DATA + generic builder + sample importer; convert `TestArena` to data. **Plus the pre-mission loadout screen** (task 5's picker, inventory-based, at home): pick weapons per role + consumables before entering a portal. | "starting area" + "lots of maps" + the pick-before-mission moment, fully inventory-based |
| 14 | **Player services: mail, bank/vault, vendors.** **Mail** — missed/overflow/death-dropped loot routes to a per-player mailbox, claimed at home; **vault** — deposit/withdraw, persistent per profile; **vendors** — NPC stations with `LootTable`-driven stock (buy/sell); **world consumables** — a consumable item type with on-pickup effects (health/ammo/buffs) spawable from map data. Solo = localStorage persistence; LAN = host-side storage (task 17) behind the same interfaces. | "missed loot goes to mail", "bank/vault/home", "vendors, consumables" |
| 15 | **Combat + abilities pass (the real one).** **F = super ability** (per class; specifics the user's to decide — goal 27), **B = form change** (enter a new form that lasts a duration — goal 27), Q = grenades (per class, pickable pre-mission), new attacks; **per-class kits** on the keybind system; the **skill tree screen** (spend task-11 skill points on stat/ability nodes — goal 28); and the real **weapons module** (decision 12): roster as data, right-mouse **ADS**, **basic melee punch**, throwables — "lots of weapons to find and acquire" (goal 21: weapons are a loot category). | Combat feel + the hands the user described — after the loop it plays in exists |
| 16 | **Audio pass.** MP3 auto-discovery from `src/assets/audio/`, SFX tuning, music volume/ducking. ✅ (2026-12-04, entry 35: AudioBank glob + bank-first AudioEngine + semantic map + 45 CC0 files + looping music; tuning = data edits in GameConfig.AUDIO) | Soundtrack is MP3 |
| 17 | **Spin up a server — friends connect (co-op first).** **The primary multiplayer is a 3-player co-op PvE session** (host-authoritative; solo = same loop with local bots); the 6-player PvP testbed modes come after on the same wire; **profile/mail/vault/account persistence**, class/profile sync; **protocol design FIRST** (`KVE`'s ws relay as reference). Server = dedicated LXC (CT 124, CoP.powertrippin.arpa) running a Node ws server — settled 2026-12-02, box provisioned. | The riskiest item — last; every system above gets its network face here |

**Roadmap v3** — 2026-12-02: the user's expansion ("something epic"):
**chat**, **mail** (missed loot → mailbox), **bank/vault/home**, **vendors
+ world consumables**, **player creation screen** (name/account + class),
**starting area**, **leveling + player history**, and **spin up a server
with friends connecting**. Folded in as tasks 3, 11 (leveling/history), 12
(chat), 13 (home/starting area) and 14 (player services); the LAN task
becomes the real server story (task 17). Open question at v3: server
model — browser-host (KVE-style) vs small Node ws server (better for
persistent mail/vault/accounts); defaulting to the Node ws server.

**Roadmap v4** — 2026-12-02: the user's co-op + authoring expansion:
**3-player PvE co-op, any class combo, solo-playable** (bots fill the
squad — goal 24 / decision 14); **asset import pipeline the user
self-serves** (skins/armor/models/textures — goal 25 / decision 15);
**weapon roles primary/special/heavy + 1/2/3 + loadout pick** (goal 26 /
decision 16); **F super + B timed form + skill tree** (goals 27–28);
**enemy builder** (goal 29 / decision 17). Table renumbered 4–17: inserts
at 5 (weapons/loadout — old task 12's weapons half), 6 (asset pipeline)
and 10 (enemy builder); old 5–14 shifted to 7–17 (old 12's abilities half
stays at 15, now joined by F/B/skill tree); the server task (17) is
co-op-first — the 3-player PvE session is the primary multiplayer.

**History:** Step 1 (done 2026-09, Cline): project init, rules, test arena,
FPS controller, visible cat avatar + pistol viewmodel, build validation.
2026-12-02 (1): v8 fixes — pistol viewmodel in front of camera (§14.1),
HUD lives top-left (§14.2), avatar grounded + facing (§14.3/14.4);
no-screenshot policy removed. 2026-12-02 (2): roadmap v1 — one task at a
time. 2026-12-02 (3): roadmap v2 — destructible/gore bodies became their own
task (4) and open-world portals folded into the map task (8); old step
2/3/4 items map to tasks 4, 7 and 11. 2026-12-02 (4): task 2 done (movement
system — Keybinds + grounded controller, headless-verified). 2026-12-02 (5):
roadmap v3 (scope additions above; decisions 9–11). 2026-12-02 (6):
roadmap v4 (co-op/authoring additions; decisions 14–17). 2026-12-02 (7):
task 4 done — actor model, co-op squad (auto-fill bots), down/revive/
respawn death model (nine lives removed), top-left radar + M full map,
rejoin rule (decision 18), v8 GUI renames (§14.7), index.html __errs
hook. 2026-12-02 (8): 3440×1440 ultrawide verified + HUD UI scale
(1080p baseline × render-height ratio, clamped 1–1.5; re-applied on
window resize — (12)). 2026-12-02 (9): task 5 done — weapon roles
(primary/special/heavy) + creation-screen loadout pick + the combat-loop
wiring fixes it exposed (§14.8–14.11). 2026-12-03 (10): task 6 done —
asset import pipeline (manifest → assetIndex → AssetRegistry), glTF +
procedural skin packs on the creation screen with live preview,
shadow-cat + duck-test sample packs, fresh-matrix rule (§14.13), v8
loader/GUI renames (§14.12/14.14–14.16). 2026-12-03 (14): task 7 done —
destructible bodies + gore, all procedural: per-segment HP, sever/ragdoll/
debris physics, blood spray/pools/guts, player-down stays whole + reattach
on respawn, segmented TestDummy, settings gate, dev commands gore/chop
(§7, §14.17). 2026-12-03 (15): task 8 step 1/3 done — PvP mode
architecture (`src/modes/` GameMode + ModeManager, `Combatant` shared
interface, team spawns + pads, bot PvP advance, PvP real-death vs PvE
down/revive, top-center scoreboard, dev `mode` command) with **TDM
live**; CTF (step 2) and TPC (step 3) declared as placeholders —
§14.18 v8 top-row anchor pitfall. 2026-12-03 (16): controls pass
(user-requested, between roadmap tasks) — A/D inversion fixed
(`rightFlat()` = `Cross(Up, forward)`, left-handed system) + new keybinds
settings page (`src/ui/SettingsScreen.ts` hosted on the dev console's ADT,
`src/input/KeyLabels.ts`, creation-screen KEYBINDS button, settings key,
dev `binds`/`bind`/`bindmode`/`bindreset`); DevConsole ENTER-submit +
post-Enter focus restore. New pitfalls: §14.19 (one interactive fullscreen
ADT at a time — host panels, park siblings), §14.20 (v8 RETURN clears
focusedControl), §14.21 (headless input techniques). Slide-camera fix
("back of my head") deferred by the user to a follow-up.
2026-12-03 (17): select + inventory UI rework from the user's Destiny-2
layout references (between roadmap tasks) — `CreationScreen.ts` rewritten
(1560×860 frame: stage left, name/cards/select panel right), NEW
`src/ui/InventoryScreen.ts` (Destiny character screen: weapon racks with
4-stash slots per role, armor placeholders, power box, detail overlay;
I/Esc), `Loadout` restructured to the rack form
(`RoleLoadout {equipped, stash[4]}` + `normalizeLoadout()` migration in
`PlayerProfile.load()`), `PlayerController.previewFrame` (select/center
avatar framing), `Game.openInventory()/closeInventory()` (ADT hosting,
viewmodel/console parking, immediate Esc close), `Keybinds.inventory`
(KeyI) + settings-page row. Verified headless end to end (creation →
profile → inventory → stash → equip → close → viewmodel, settings
regression) — zero `__errs`. New pitfall: §14.22 (v8 default alignment
CENTER). Slide camera still deferred; Task 8 step 2 (CTF) is next.

## 14. Babylon v8 Pitfalls (learned the hard way — 2026-12-02 audit + task 6/7)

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
   points from the entity at the target.) v9.38's euler→matrix composition
   follows the `+Z → (sin θ, 0, cos θ)` side — so a run-path camera look
   must be fed `rotation.set(-pitch, -yaw, 0)` to come out as `forward`
   (the player-camera pin; entry 42). The ONLY safe verification of camera
   orientation is `cam.getDirection()` or an on-screen projection of a
   known world point — `asArray()` index-mixes (row-2 vs col-2) agree under
   a mirror and will false-positive.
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
7. **GUI v8 property renames + TextBlock stretch (task 4):** the v5–v7
   properties `fill`, `border` and `hidden` are GONE — a Container's
   background is `background` (color string), its border is the control's
   `color` + `thickness`, and hiding is `isVisible` (INVERTED sense).
   A TextBlock with NO explicit `widthInPixels`/`heightInPixels` STRETCHES
   to the parent panel (a 160×160 panel hosted a 156×156 "dot" box), so
   placed glyphs land wherever the default text alignment says — pin map
   markers with fixed-size boxes. Setting `horizontalAlignment` AND
   `textHorizontalAlignment` together (same for vertical) DOUBLE-APPLIES
   the offset — a bottom-right weapon label flew off the screen; anchor
   with the control alignment + a fixed box, and use the text alignment
   only INSIDE the box. The index.html now carries a `window.__errs`
   boot-error hook — boot failures that die silently show up there
   (caught the HUD constructor-order bug this way).
8. **Combat wiring lived in a class nobody constructed (task 5 audit).**
   `DamagePipeline` was fully written but never `new`-ed in `Game` — player
   shots resolved a pick and emitted `WeaponHit` into a bus nobody
   listened on, so player damage was silently 0 for the whole 0.2.0 cycle.
   Two siblings of the same bug: `TestDummy`'s red box was never
   `parent = this.root` (every dummy body rendered at the world origin
   while the name tag sat at the spawn point — pick rays legitimately
   missed); and `EntityBase.takeDamage` only emitted `EntityDamaged` when
   the target SURVIVED, so the killing blow's damage vanished from
   `StatsSystem` (135 instead of 160). Rule: new systems must be
   CONSTRUCTED in `Game` the same commit they are written, and hit events
   are emitted BEFORE the alive check.
9. **`EntityRegistry` is keyed by MESH INSTANCE, not name (task 5).**
   `Map<Mesh|TransformNode, EntityBase>` — a `WeaponHit` that carries
   `hit.pickedMesh.name` (a string) can never resolve. Always pass the
   picked `Mesh` object (`hit.pickedMesh ?? null`); the registry walks the
   parent chain, so a child hit resolves to the owning entity.
10. **Constructor order: combat glue BEFORE `buildWorld()` (task 5).**
   `buildWorld` spawns the two boot dummies, which `registry.register()`.
   Building registry/stats/pipeline/EventDied-cleanup after it throws
   `Cannot read properties of undefined (reading 'register')`. Any new
   system needed at world-build time belongs above that line.
11. **Headless GUI tests need a ≥1080p window (task 5).** The default
   headless tab is ~780×380: a 1080p-sized panel (619 px tall) centers
   with `top = -119`, so its bottom controls (start button at panel-y
   540) sit below the visible ADT and synthetic pointer events at their
   measured coords land off-canvas — the GUI never sees them (no
   `pointerdown` on the control OR its parent). Resize the tab to
   1920×1080 first (`Emulation.setDeviceMetricsOverride` + `resize`
   event) for any click test on 1080p-baselined panels. Not a game bug —
   at real resolutions (≥1080p, the game's support floor) the panel fits.
12. **`SceneLoader` plugin keys are DOT-prefixed (task 6).** Passing a
   bare `pluginExtension: 'glb'` matches no registered plugin (keys are
   `'.gltf'`/`'.glb'`) and silently falls back to the default `.babylon`
   plugin → "importScene has failed JSON parse" on binary bytes. Pass NO
   pluginExtension — `SceneLoader` derives the dotted extension from the
   URL and finds the glTF 2.0 loader.
13. **Cached world matrices can be stale relative to moved ancestors
   (task 6 — the expensive one).** `getWorldMatrix()`/
   `computeWorldMatrix(true)` returned a segment matrix with world z -12
   while the real position was z +12 (parent moved after the cache was
   built); every matrix math downstream doubled the offset (a glTF head
   spawned 12m behind the player, "working" per all API readbacks).
   For any measurement that must be correct (slot fitting, picking
   validation, skin placement), build the world matrix FRESH by walking
   the parent chain (`src/math/MatrixUtil.freshWorldMatrix`). The scene
   re-derives correctly on its own render pass — this only bites
   read-before-render code.
14. **GUI Button lost `getBoundingClientRect()` and `.click()` (task 6).**
   v8 buttons must be driven by measured layout (walk `x`/`y` up the
   parent chain for absolute coords, then synthetic pointer events at
   those coords) or by the keyboard path. Also: `Control.width`/`height`
   can READ back as `'540px'` strings — parse, don't divide.
15. **`Vector3` instance math pruned (task 6):** no
   `crossFromVectors`/`distanceTo` — use static `Vector3.Cross(a, b)` +
   `a.subtract(b).length()`. (Statics keep the `Name` casing.)
16. **Headless: a BACKGROUND tab rAF-throttles to ~1–4 render calls/s
   (task 6).** Measured-rect clicks then land on stale frames — the first
   click hit the START button instead of the skin button because the
   panel had not re-laid-out on the throttled frame. Call
   `cdp('Page.bringToFront')` before any measure/click sequence
   (alongside the §14.11 viewport override).
17. **Gore API drift + TS narrowing (task 7).** `TransformNode.scaling`
   (NOT `scale`); `ParticleSystem.particleTexture` (NOT `texture`);
   `isStarted()` (NOT `isInactive`); `BLENDMODE_*` are statics on
   `baseParticleSystem`; `createPointEmitter(dir1, dir2)` returns the
   emitter. TS: a `find(e => e.x)` predicate does NOT narrow `e.x` for the
   result — guard explicitly; a `string` needs an `as` cast into a union
   when calling a union-typed API. Dev console commands are
   `registerCommand(name, (args) => string)` callbacks — there is no
   switch statement, `args` is a plain array.
18. **Top-row anchors: `CENTER` alignment re-anchors from the texture
   CENTER, not the top edge (task 8 — verified 2026-12-03).** On a
   fullscreen ADT a control set to `horizontalAlignment=CENTER`
   (with any `verticalAlignment`) + `topInPixels` lands at the texture's
   **vertical middle**, not the top edge — both CENTER+TOP and
   CENTER+CENTER render mid-screen (the old top-left rows use
   LEFT+TOP and are unaffected). A second trap: a `TextBlock` given a
   normalized `width` but **no** `heightInPixels` measures its box to the
   FULL texture height and centers its text inside that box — so even a
   correctly TOP-anchored box draws its text at mid-height. The reliable
   top-center row (used by the team scoreboard): `HORIZONTAL_ALIGNMENT_LEFT`
   + `VERTICAL_ALIGNMENT_TOP`, `width = 1` (full texture width, normalized —
   the proven `mapPanel` pattern), `heightInPixels` **constrained** (e.g.
   28 × UI scale), `topInPixels` from the top edge, and
   `textHorizontalAlignment = CENTER` to center the text inside the
   full-width box. `applyScale()` re-scales fontSize/height/top on resize.
19. **One interactive fullscreen ADT at a time — panels must be HOSTED,
   not spawned (controls pass, verified 2026-12-03).** Every
   `CreateFullscreenUI` builds its own `Layer`, and each fullscreen ADT
   registers its OWN observer on `scene.onPrePointerObservable` — they all
   run `_doPicking` on every pointer event INDEPENDENTLY. Consequences
   (all observed headless): (a) a second ADT opened while a first is
   active gets starved or races it — clicks land on whichever ADT's pick
   wins, the other panel looks alive but is dead; (b) two VISIBLE
   interactive ADTs at overlapping points BOTH process the same click —
   a settings click would also fire a class-card selection on the creation
   ADT behind the veil. The rule: interactive panels live as plain
   `Container`s on an EXISTING ADT (the game hosts the keybinds page on
   the dev console's ADT), and every OTHER visible interactive surface is
   parked (`root.isVisible = false`, remembered and restored on close)
   while the panel is up. Never `dispose()` the host ADT from a hosted
   panel — it owns siblings (the console input).
20. **`InputText.processKey(RETURN)` clears the ADT's `focusedControl`
   (controls pass, found 2026-12-03).** The observable fires AFTER the focus is
   dropped (`processKey` → `super.processKeyboard`), so a console that
   submits on Enter loses its input focus after every command — users
   would have to re-click the input line each time. Fix: in the
   Enter-submit handler, re-assign `texture.focusedControl = input` after
   executing. Any future GUI form with Enter-submit needs the same.
21. **Headless verification techniques (controls pass — keep these, they save
   hours).** (a) Synthetic `new KeyboardEvent(...)` has `keyCode = 0`
   (constructor-insettable props don't include it) and Babylon's
   device-input layer keys on `evt.keyCode` — set it with
   `Object.defineProperty(ev, 'keyCode', { value: 88 })` or NOTHING
   reaches the GUI. (b) Edge-triggered input (`Keybinds.pressed`) needs
   the keydown and keyup on DIFFERENT frames — dispatch keydown in one
   eval, keyup in the next (the rAF render runs between tool calls);
   same-tick down+up loses the edge. (c) A control freshly added to an
   ADT only becomes pickable after ONE render frame (layout/measure
   pass) — open a panel, wait, then click. (d) ADT child listing in
   minified v8: `container._children` (NOT `getControls()` — absent);
   `scene._inputManager` (private) is the input pipeline; ADT keyboard
   pumps `focusedControl.processKeyboard` from
   `scene.onPreKeyboardObservable`. (e) The harness viewport starts tiny
   (780×380) — `Emulation.setDeviceMetricsOverride` to 1600×900 BEFORE
   clicking 1080p-designed panels.
22. **v8's default GUI alignment is CENTER, not top-left** (select/inventory
   rework — cost an evening). A control with only `left`/`top` set and no
   explicit `horizontalAlignment`/`verticalAlignment` anchors to the
   PARENT's CENTER: `'left'='58%'` does NOT put the box's left edge at 58%
   — it centers the box there. Enum values (runtime-verified): HORIZONTAL
   LEFT=0 / RIGHT=1 / CENTER=2; VERTICAL TOP=0 / BOTTOM=1 / CENTER=2.
   The house pattern for every pixel-placed control:
   `horizontalAlignment = LEFT` + `verticalAlignment = TOP` +
   `leftInPixels`/`topInPixels` (SettingsScreen style). Children of a
   sized parent are positioned RELATIVE to that parent's origin (a box
   inset inside another box uses small offsets, not layout coordinates).
   `ValueAndUnit` parsing: `'4%'` → ratio 0.04; bare `4` or `'4px'` →
   pixels; a bare `0.58` → 0.58 PIXELS (not a ratio).
   Verification trap: after a tab reload/navigation the harness
   `deviceMetricsOverride` is dropped and `tmp/shot.png` can be a
   pre-reload frame — re-apply the override + dispatch `resize`, wait,
   then trust the screenshot; cross-check against live `_currentMeasure`
   readings before believing pixels.

23. **v9 removed v8 convenience methods (compile-safe, but probe before using)** — `Engine.getVersion()` → static `Engine.Version`; `Engine.getCanvas()`, `Mesh.getAbsoluteTransform()`, `Mesh.getTotalBoundingInfo()` are gone (use `getWorldMatrix()`/`getAbsoluteMatrix()` + `getBoundingInfo()` — still a METHOD — mapped over the 8 bbox corners). Our src never used them so the 8→9 upgrade was clean, but new code or browser probes written against v8 habits hit `is not a function` at runtime: check the live object's methods first.
24. **GUI `InputText` silently drops characters whose keyCode falls outside the legacy ranges** (the `processKey` gate accepts letters as 65–90, digits 48–59, …). Real keyboards always send legacy keyCodes — players unaffected — but SYNTHETIC input (CDP `Input.dispatchKeyEvent`) must send `windowsVirtualKeyCode` = the UPPERCASE ASCII code ('x' → 88, not 120) or the char is processed (the observable fires) yet never appended: observed "Felix" → "Feli". Send the full CDP set (`key`+`code`+`text`+`windowsVirtualKeyCode`); the v9 input system attaches key listeners to the canvas, and the GUI still routes typed chars through `texture.focusedControl` (set via `control.focus()`).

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
    name: **CoP.powertrippin.arpa** (user, 2026-12-02). **v4:** the
    primary session on that server is the **3-player co-op PvE run**
    (goal 24); the 6-player PvP testbed modes ride the same wire.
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
24. **3-player PvE co-op — any class combo — solo-playable** — "it is
    3 player co-op for the pve. and any combo of classes is fine.. so
    all 3 titans that is ok.. or any mix combo.. and it should all be
    able to be played single player not requiring a team. but co-op is
    an option" (2026-12-02, v4): a PvE session holds 3 player slots with
    no class-composition rules; solo players auto-fill the squad with cat
    bot allies (decision 14) so the whole game works alone.
25. **User self-serve asset import** — "we will need an easy way to import
    new skins aka: armor and other assets... we will make custom stuff or
    use open source libraries for the textures and some models.. but i
    think i can do a lot of it" (2026-12-02, v4): drop-in glTF + folder
    conventions → auto-registered data manifest (decision 15); the user is
    the primary content author — the pipeline must stay simple enough to
    use without an engineer.
26. **Weapon roles: primary / special / heavy** — "Players have primary,
    special weapon, and a heavy weapon. Buttons 1 2 and 3 to swap or
    custom keybind in the keybinding section... Players pick for their
    current load out at the start from their inventory can swap to new
    stuff in players inventory or current last load out" (2026-12-02, v4):
    the three slots are ROLES; loadout is profile-owned (last loadout +
    inventory pick, decision 16).
27. **F = super ability, B = form change** — "some (yet to decide) Super
    Ability by pressing F and some other ability to enter a new form
    (yet to be determined) that lasts for a certain duration by pressing
    B. new attacks and abilities" (2026-12-02, v4): per-class, bound via
    keybinds, specifics the user's to design — the framework (cooldown,
    duration, form swap) is what we build.
28. **Skill tree** — "skill tree" (2026-12-02, v4): points from leveling
    (goal 16) spent on stat/ability nodes; the tree is data (decision 8).
29. **Enemy builder** — "Enemy Builder. not sure how the models work. but
    we will be tweaking them and adding more and more for different
    maps" (2026-12-02, v4): an authoring tool (dev-panel section) that
    composes enemy definitions — model from imported assets + tier +
    stats + behaviors + per-map sets — and writes them as DATA
    (decision 17).

**Structural decisions — lock these in early, retrofitting is expensive:**

1. **Movement = velocity-based grounded controller.** Preserve horizontal
   velocity while airborne (that IS bunny hop); jump buffer + coyote time;
   slide/crouch modify velocity + collision box + eye height. No camera
   hacks — bots, PvP and polish all build on this controller.
2. **Keybinds are data.** One config maps action → key(s) with a
   hold/toggle mode; movement, abilities and UI all read from it. Never
   scatter per-feature key listeners.
3. **Player ≡ bot: one `Actor` type** (team, health, score, visible
   avatar, respawn rules). All three PvP modes — **and the 3-player co-op
   squad (decision 14)** — and later LAN must build on it. Player-specific
   code inside mode logic = guaranteed rewrite.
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
   lifetime history, **loadout (per weapon role),** vault contents and
   mailbox all live in ONE profile record; an actor holds only a session
   reference to it. Solo = localStorage store; LAN = host-side store —
   behind the SAME profile-storage interface, so the swap is mechanical
   (task 17). Never scatter player-owned state across systems.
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
    (goals 15/20) composes it. **v4:** the three slots are ROLES —
    primary / special / heavy — swapped on 1/2/3 (decision 16); the
    loadout itself is profile-owned (decision 9).
13. **Mouse is an input source too.** `Keybinds` (decision 2) extends to
    mouse actions: right-click = ADS, left = primary, Q = grenade, 1/2/3 =
    weapon role swap, F = super, B = form change, ...
    Same action→binding→mode model, same persistence, so dev-panel
    rebinding covers the mouse for free.
14. **Co-op squad = 3 slots, any class combo; solo = bots fill the squad.**
    A PvE session holds exactly 3 player slots with NO class-composition
    rules (three Titans as valid as any mix); a solo player auto-gets 2
    cat bot allies (decision 3's `Actor`) so every PvE feature — loot
    sharing, squad wipes, boss enrage — is fully testable single-player.
    Co-op is an option, never a requirement (goal 24).
15. **Assets are data, user-authored.** Skins/armor, models and textures
    come from the user (custom work or open-source libraries — license
    recorded per asset in the manifest); importing = drop files into
    `src/assets/<kind>/` by convention → auto-registered data manifest.
    ZERO code per asset (extends decision 4). glTF is the model format
    (`@babylonjs/loaders` is already in the stack).
16. **Weapon slots are roles: primary / special / heavy.** The three
    `WeaponSlots` are ROLES, not generic pockets; swap on 1/2/3 (keybind
    data, decisions 2/13). The loadout — which weapon fills each role —
    is profile-owned: last loadout is remembered, and the pre-mission
    screen (home, task 13) allows picking from the inventory (extends
    decisions 9 + 12). Landed in task 5 (2026-12-02): roster data +
    `HitscanWeapon` + creation-screen picker + profile migration.
17. **Enemy authoring = builder writes data.** The enemy builder
    (dev-panel section, task 10) composes enemy definitions — model ref
    (from imported assets), tier, stats, behaviors, per-map sets — and
    saves them as data files the spawner loads. No per-enemy code
    (extends decisions 4 + 15).
18. **Rejoin rule: no teleport-to-ally.** When a reviver (or a co-op
    player joining mid-run, task 17) comes back for a downed ally, they
    spawn `coop.rejoinDistance` (12 m) BEHIND the ally along the squad's
    smoothed travel direction and have to run to them (user 2026-12-02:
    "they just spawn back a ways and have to run to you"). The squad
    tracks a smoothed travel vector from the player's movement so the
    the "behind" axis follows the way the run is going; standing still
    falls back to a small offset. Revive is then a timed channel within
    `reviveRange`.
19. **Second-row keybinds: KEY + ALT (2026-12-03).** Every control has a
    primary KEY and an optional ALT — a second, DIFFERENT, non-overlapping
    input (user: "i have to use C to crouch so i can take screenshots..
    but i like to use ctrl to crouch when playing" / "for all controls..
    it is nice to have a 2nd row" / "they still cannot overlap.. just a
    2nd different input"). The engine needs no change: `isDown` already
    ORs every bound key (`keys.some`), so either input triggers the
    action. The row is exactly two slots (a 3+-key legacy binding shows
    the first two plus "…"). Defaults trimmed to pairs: crouch
    `L-Ctrl` + `C`, sprint `L-Shift` + `Mouse4`; melee was already
    `9` + `V`. A one-shot migration normalizes any saved binding whose
    keys all sit inside the LEGACY union (old 3-key defaults or the
    intermediate states shipped between releases) to the new pair; a
    genuinely customized binding keeps the user's keys. Settings screen:
    each action row has a KEY cell + ALT cell (each capture-able;
    pressing the cell's own bound key or the mode key clears/conflicts
    per the existing `findOwner` rules); the HUD hint line now reads
    "Ctrl/C crouch/slide". While the settings page is up the page owns
    the keyboard (capture-phase stop-propagation), so rebind presses
    never leak to the input system. `closeSettings()` re-enables player
    input only when it was opened from gameplay (not from the creation
    screen, whose input gate belongs to the launch flow).
20. **Bendable midsection + first-person full-body cull (2026-12-03).**
    The player's avatar gained a `spine` TransformNode at hip height
    (`CatAvatar.spine`); every upper-body part mesh (torso/head/arms +
    the tail root) reparents under it (`rig()`), legs stay on the root —
    so crouch (0.55 rad) / slide (1.15 rad) lean the upper body forward
    about the hips while the legs stay planted (user: "can we make our
    mid section flexible so we can bend over?"). `SegmentedBody.attachTo`
    takes the optional spine and parents the upper COARSE segment nodes
    under it (fine nodes follow their coarse limb), remembering each
    node's parent so `resetSegments()` (reattach on respawn/revive)
    RESTORES the spine hierarchy instead of flattening it to the root.
    The first-person cull went from head-ONLY to the WHOLE body
    (every coarse + fine segment node disabled for the player in FPS;
    preview/bots render fully): the dropped crouch/slide eye used to
    sit inside the torso/arms, which rendered as the two giant "WRONG"
    slabs in the user's annotated screenshot. What IS visible in FPS is
    exactly the camera-parented viewmodels (gun + melee hand) — the D2
    look (weapon + gauntlets, nothing else).
21. **Enemy movement + damage = full dummy parity (2026-12-03).** Wave
    enemies are killable and destructible end to end. Two long-standing
    gaps closed: (a) built enemies now JOIN THE EntityRegistry on every
    spawn (`EnemyInstance` registers its part meshes in the ctor; the
    builder's `onInstance` calls `registry.register`) — before, only boot
    dummies registered, so every shot on a wave enemy resolved to null
    and no-opped (the unkillable "follow cats" piled on the player every
    wave); (b) the spine era (decision 20) moved the upper-body meshes
    under `CatAvatar.spine`, which silently un-routed them from the
    segment nodes for bodies attached WITHOUT a spine — enemies now get
    `attachTo(root, spine)` and `buildJoints` searches root AND spine,
    so heads/arms sever and the arm pivots swing in the gait. Death is a
    COLLAPSE (topple to the ground, stay visible + registered,
    `corpseRemains`) with post-mortem hits still severing units (no
    re-death), purged when fully torn apart (torso torn while lying, or
    every unit gone — a torso torn off by the KILLING BLOW doesn't count,
    `torsoGoneAtDeath` snapshot) or when `enemy.corpseDecay` (120 s)
    expires. The user's queued follow-up on top of this: the per-part
    DEATH rule ("two of any part = death, headshot = death", tunable) —
    unit pools already give per-part destruction, the death condition
    still is total HP.

22. **The CC0 asset stack is the content supply line (2026-12-03).**
    Standing source record: `ASSETS.md` (repo root) — the user's curated
    CC0 table + live-verified source status (2026-12-03: ambientCG dead,
    Poly Haven API down, Shooter Asset Library live and ADOPTED).
    Adoption order: FPS pack first (weapon GLBs are in), avatar packs
    second (the existing `public/assets/models/` pipeline), world PBR
    third (blocked on a live texture source). Weapons consume raw
    `public/assets/weapons/*.glb` via `WeaponDef.modelGlb` — no manifest,
    no build index; the procedural art remains the automatic fallback
    (a broken asset degrades, never breaks, the viewmodel). Texture
    sets go in `public/assets/textures/<set>/` with the sRGB/linear rule
    from ASSETS.md. Everything CC0 = no attribution burden, and the user self-serves anything we can't fetch (their browser/machine is
the fallback source channel).

23. **Full-auto fire + real audio (2026-12-04, task 16).** Weapons gain
    `auto?: boolean` in `GameConfig` (SMG/compact/AK/M16/MG are
    full-auto; pistol/shotgun/sniper/launcher stay semi). Fire input
    splits in two: the press edge always fires one round (`pointerdown`
    — **pointer events, not mousedown**, or CDP-synthesized clicks
    never reach the handler), and while the trigger stays held
    (`fireHeld`, cleared on `pointerup`, unlock, or the player going
    down/dead) `Game.update` drives the auto weapon per frame through
    its normal cooldown — so pacing is game-time `fireRate`, and the
    loop self-pauses on any gate. **Downed/dead players cannot fire,
    re-lock, or melee**: the controller's lock request, the fire handler
    and the melee gate all check `player.isDowned || player.isDead`
    (the down state outlives the lock loss — without the gate a downed
    player re-captured the pointer and shot while "out of action").
    Audio is bank-first: `AudioBank` (Vite `?url` glob over
    `src/assets/audio/`) plays decoded `AudioBuffer`s with pitch jitter
    and family rolls (`name1..9`); `AudioEngine` falls back to the
    procedural synth so an event is never silent. `GameConfig.AUDIO` is
    the semantic map (event → files/pitch + track names); the pack
    itself has zero audio, so sources are Mixkit (SFX previews + music;
    see ASSETS.md) and Kenney packs. Music: `MusicPlayer` (one
    `HTMLAudioElement`, loops) with menu/main tracks switched on menu
    open/close. Autoplay: `AudioEngine.onRunning` (context
    `statechange`) restarts tracks queued while the context was
    suspended; `Game.unlockAudio` only completes when the context is
    actually `running`, so the next gesture retries everything.

**Safe to placeholder for now:** per-segment animation polish (the
destruction itself is the show), real cat animation rig (GLTF later),
specific enemy/loot content, panel styling, class roster beyond the first
presets (names/flavor are the user's to set), the F/B ability specifics
(goal 27 — framework first, the user designs the powers), and the full
server protocol (task 17 designs it before implementing).
