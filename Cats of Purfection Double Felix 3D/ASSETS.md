# Asset Sources (CC0 / free-for-commercial)

Recorded 2026-12-03. This is the standing reference for where COP pulls
content from — everything below is CC0 (no attribution required, commercial
use allowed) unless noted. User direction: **start using the FPS pack
(Shooter Asset Library); keep the rest recorded for later.**

## Source stack

| Category | Source | What you get | Status (verified 2026-12-03) |
|---|---|---|---|
| **3D Models — FPS-specific** | **Shooter Asset Library** — github.com/Touhid-HZ/shooter-asset-library | **3,309 CC0 .glb (glTF 2.0)**: 132 weapons (rifles, machine guns, pistols, shotguns, sniper, SMGs, blasters, turrets + ammo), 16 enemies, vehicles, characters, environments | **ADOPTED** — weapon GLBs live in `public/assets/weapons/`; imported natively by `SceneLoader` (no conversion) |
| PBR Textures + HDRIs | Poly Haven (polyhaven.com) | 850+ textures (1K–8K), 990+ HDRIs, 520+ models | **API DOWN that day** — `api.polyhaven.com` answered "Cannot GET" on every asset-file route (site itself 200). Retry; or grab a set from a normal browser and drop the files in |
| PBR Textures | ambientCG | 2,000+ seamless materials with full map sets (albedo, normal, roughness, metallic, AO, height) | **DEAD** — `api.ambientcg.com` now serves a `*.dogado.de` hosting cert; the domain appears lapsed. Do not chase it |
| Low-poly models | Quaternius | Hundreds of rigged/animated low-poly characters, props, weapons | recorded |
| General 3D kits | Kenney | 40k+ CC0 assets: 3D kits, UI, sprites, audio | **ADOPTED (audio)** — interface/impact/sci-fi/jingles packs feed `src/assets/audio/` (2026-12-04) |
| **SFX + Music (all-in-one)** | **Mixkit** (mixkit.co) | SFX + music, free for commercial use, no account needed | **ADOPTED (audio)** — gun/shotgun/rocket/explosion/death/UI SFX + the two music loops (2026-12-04). URL patterns below |
| Models + Audio (all-in-one) | 3D Valley | 9,581 models, 3,818 textures, 1,057 HDRIs, 2,660 SFX, 777 music — all CC0 | **API NEEDS A FREE ACCOUNT** (2026-12-04: `/api/v1/assets` → 401 "This needs a free 3D Valley account"). Parked — Mixkit covers the audio |
| CC0 Models | Grab3D | 3,045 CC0 models in GLB, FBX, BLEND, USDZ, OBJ | recorded |
| Community assets | OpenGameArt | 3D models, textures, music, SFX under CC0/CC-BY/GPL | recorded (check the license tag per item) |
| CC0 3D packs | Kitpile | CC0/CC-BY 3D assets, direct download | recorded |

PBR authoring tools (if we generate our own maps):
- **Materialize** — free, open-source; single photo → full PBR map set (diffuse, height, metallic, normal, AO).
- **Material Maker** — node-based procedural material editor; exports for Unity/Unreal/Godot, maps work in Babylon too.

**Babylon PBR rule (the #1 cause of washed-out/dark materials):** albedo maps
load as **sRGB** (`Texture.isRGB = true` — the default), normal/roughness/
metallic/height/AO maps as **linear** (`isRGB = false`). With `PBRMaterial`
(already in devDependencies) set `albedoTexture`, `normalTexture`,
`roughnessTexture`, `metallicTexture` accordingly.

## How COP consumes assets (the pipeline, decision 15)

Assets are DATA, not code. Three drop-in seams:

1. **Weapon viewmodels** — drop a `.glb` into `public/assets/weapons/`,
   then add `modelGlb: '/assets/weapons/<file>.glb'` (plus optional
   `glbFit: { scale, rotX, rotY, rotZ, pos, muzzle }`) to the weapon's
   entry in `GameConfig.WEAPONS` (`src/game/GameConfig.ts`).
   `HitscanWeapon` clones the model into a scene-parented node, centers
   it on the viewmodel root origin and auto-scales it (longest axis ≈
   0.42 m — override with `glbFit.scale`), then applies the fit
   rotations. **Orientation is per-model**: each author picks their own
   axes — if a gun renders upside-down or sideways, add `rotX`/`rotY`
   /`rotZ` (π flips) to its `glbFit`; a missing/broken file falls back
   to the procedural art, so a bad asset never leaves the hands view
   empty. `model` stays the behavior/fallback key. (v9 pitfall baked
   into the loader: container nodes load OUT of the scene and
   `AssetContainer.dispose()` disposes them — the loader clones instead.)
2. **Avatar skin packs** — `public/assets/models/<id>/manifest.json` +
   model files; `scripts/assets-sync.mjs` indexes them at build time
   (`assetIndex.ts`) and the AssetRegistry serves them (glTF or
   procedural parts). See `duck-test` for the minimal shape.
3. **World textures/materials** — drop map sets into
   `public/assets/textures/<set>/` and reference them from
   `src/maps/TestArena.ts` (or any material code) with the sRGB/linear
   rule above.

All files here are served verbatim by Vite from `public/` — no build step
beyond the asset index (which only tracks avatar packs, not weapons).

## Adopted so far

| File | Source | Used by |
|---|---|---|
| `public/assets/weapons/k-weapon-pistol.glb` | shooter-asset-library `assets/weapons/` | WEAPONS.pistol (primary) |
| `public/assets/weapons/q-guns50-submachinegun-1.glb` | shooter-asset-library `assets/weapons/` | WEAPONS.smg (primary) — auto-fit only; add `glbFit` rotations if it renders sideways |
| `public/assets/weapons/k-weapon-machinegun.glb` | shooter-asset-library `assets/weapons/` | WEAPONS.mg (special) |
| `public/assets/weapons/k-weapon-pistolsilencer.glb` | shooter-asset-library `assets/weapons/` | staged — next pistol variant |
| `public/assets/weapons/k-weapon-shotgun.glb` | shooter-asset-library `assets/weapons/` | staged — the special shotgun (queued weapon) |
| `public/assets/weapons/k-weapon-shotgunshort.glb` | shooter-asset-library `assets/weapons/` | staged — shotgun variant |

More is one API call away:
`https://api.github.com/repos/Touhid-HZ/shooter-asset-library/contents/assets/<category>`
then download `.../raw.githubusercontent.com/Touhid-HZ/shooter-asset-library/main/assets/<category>/<file>.glb`.
Categories: `weapons` (132), `enemies` (16), `vehicles`, `characters`,
`environments` (~3,300 total).

## Audio (2026-12-04, task 16)

**The Shooter Asset Library pack has ZERO audio files** (verified: its
GitHub tree is 6,644 files, none of them audio) — so nothing could be
"pulled from the pack". All audio came from the CC0/free sources above.

### Where the files live (the consumption pipeline)

- `src/assets/audio/*.mp3|ogg` — **SFX samples**. `AudioBank`
  (`src/audio/AudioBank.ts`) auto-discovers them via a Vite `?url` glob
  (adding a file is the whole integration), fetch+decodes to
  `AudioBuffer` on demand, and plays with per-play pitch jitter.
  `AudioEngine.play(name)` is bank-first; the legacy procedural synth is
  the fallback, so a missing/undecodable file never silences an event.
- `src/assets/audio/music/*.mp3` — **music loops** (`music_main`,
  `music_menu`). `MusicPlayer` reads this subdirectory (its glob is
  non-recursive, so SFX never leak into the music picker). Tracks loop
  through a single `HTMLAudioElement`; volume follows `musicVolume`.
- `GameConfig.AUDIO` (`src/game/GameConfig.ts`) is the SEMANTIC layer:
  `sfx` maps event names → `{ files?, pitch? }` and `music` names the
  tracks. `Game` wires the bus events (weapon fired/hit/swung, entity
  died, actor died, loot picked) to those names. **Renaming a file
  never breaks the wiring — point the map at the new name.**

### Sourced files (45 total)

- **Mixkit SFX** (19 mp3 — the "preview" files ARE the full tracks,
  ~110–320 kbps; the full-file URLs 403 but `<id>-preview.mp3` works for
  every id): `https://assets.mixkit.co/active_storage/sfx/<id>/<id>-preview.mp3`
  — shoot_rifle(1662), shotgun_pump1/2(1659/1666), dryfire(1660),
  rocket(1717), explosion1/2/3(1686/1694/2800), impact1/2(2150/2655),
  hitmarker(833), death1/2(3168/1960), down1/2(2197/2208),
  pickup1/2(2003/1992), melee_hit1(2775), melee_swing(2182).
- **Mixkit music** (full files, ~3 MB / ~100 s each):
  `https://assets.mixkit.co/music/<id>/<id>.mp3` — music_main(51,
  action), music_menu(188, dark).
- **Kenney** (25 ogg from the audio packs): UI set
  (click/close/open/select/toggle/error/confirm/glitch/hover/back),
  impacts (punch heavy/medium → melee_hit2/3, footstep_concrete 1–4,
  soft/plate → flesh1/impact3), sci-fi (explosionCrunch → explosion4,
  lowFrequency_explosion → boom_low, slime → gore1, doorOpen/Close),
  jingles (NES00 → jingle1). Kenney packs download via
  `kenney.nl/download-link/<hex>` → signed URL — **browser navigation
  only** (curl gets blocked HTML).

### Autoplay policy (the gotcha that cost a debug cycle)

An `AudioContext` created OUTSIDE a user activation comes up
`suspended`; Chrome resumes it on a later gesture. `AudioEngine` fires
`onRunning` listeners (via `statechange`) and `MusicPlayer` uses that
to start a track queued while suspended. `Game.unlockAudio` only marks
the unlock complete when the context is actually `running` — the next
gesture retries everything else. (CDP-synthesized clicks count as user
activation for pointer lock but NOT reliably for WebAudio — relay tests
need two clicks, real users get it in one.)

## Pending

- Arena PBR textures (floor/walls): blocked on a live texture source —
  retry Poly Haven's API, else 3D Valley / Kenney; user can also drop a
  downloaded set into `public/assets/textures/` from their own machine.
