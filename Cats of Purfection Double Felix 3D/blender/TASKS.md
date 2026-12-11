# CTF Castle Map — Blender Build Plan

## Goal
Build the castle CTF map in Blender via Python API (bpy), export as GLB + JSON manifest, load in the game. User opens .blend to visually verify.

## Tasks

- [ ] 1. Install Blender on .8 (apt or tarball)
- [ ] 2. Write `blender/build_castle.py` — bpy script that creates:
  - [ ] 2a. Ground terrain (360×480, grass texture, gentle hills via displacement)
  - [ ] 2b. Castle exterior: 60×80m, 8m walls, brick texture
  - [ ] 2c. Crenellations on all 4 outer walls
  - [ ] 2d. 4 corner towers (cylindrical, 12m)
  - [ ] 2e. Gate: 5m opening in front wall with lintel
  - [ ] 2f. Internal walls dividing 4 rooms (30×40 each) with 4m doorways
  - [ ] 2g. Ground floor (stone texture) with HOLE where basement stairs go
  - [ ] 2h. Upper floor (stone texture) with HOLE where stairs pass through
  - [ ] 2i. Basement (rock texture, y=-3) with tunnel exit through back wall
  - [ ] 2j. Roof walkway (3m ring at y=9) with rails
  - [ ] 2k. Stair 1: Ground→Upper (11 steps, x=cx-15, z 5→-7, y 0→4)
  - [ ] 2l. Stair 2: Ground→Basement (11 steps, x=cx+15, z 5→-5, y 0→-3)
  - [ ] 2m. Stair 3: Upper→Roof (11 steps, x=cx-15, z -10→-30, y 4→9)
  - [ ] 2n. Flag platform (front-left room, NOT in doorway)
  - [ ] 2o. Cover blocks scattered in rooms
  - [ ] 2p. Mirror for second castle (x → -x)
  - [ ] 2q. Hallways connecting castles to open area
  - [ ] 2r. Open area (100×80m, flat, between castles)
  - [ ] 2s. Lighting (hemispheric + point lights)
- [ ] 3. Apply textures: brick (walls), stone_floor (floors), grass (terrain), rock (basement), dirt (paths)
- [ ] 4. Set custom properties on objects: `collider=true/false`, `level=ground/upper/basement/roof`
- [ ] 5. Export: `castle_ctf.glb` + `scene.json` (manifest with collider boxes, stair zones, spawn points)
- [ ] 6. Download CC0 assets:
  - [ ] 6a. Tevy.dev oak stair GLB → `public/assets/models/stairs/`
  - [ ] 6b. Gobkit character GLBs → `public/assets/models/characters/`
  - [ ] 6c. Ragdoll.js → `src/entities/ragdoll/` (or npm package)
  - [ ] 6d. Castle props (cannons, barrels, banners) from Sketchfab CC0
- [ ] 7. Update Game.ts to load GLB + manifest instead of code-generated geometry
- [ ] 8. Integrate ragdoll physics on all actor entities
- [ ] 9. Build, test, iterate based on user's visual feedback from Blender

## Key Constraints
- Stairs: invisible ramp system (height function), visual steps only
- 4 levels: Basement(-3), Ground(0), Upper(4), Roof(9)
- Flag NOT in doorway
- Floors have holes where stairs pass through
- Brick textured walls, natural floor textures
- 6x castle size for outdoor terrain (360×480)
- No bots on this map
- User opens .blend file to visually verify — that's the feedback loop
- **NO BLOCKY GEOMETRY** — use real 3D models from CC0 assets
- **Ragdoll physics** on all characters (Ragdoll.js)
- **Asset sources**:
  - Stairs: tevy.dev CC0 oak stair models
  - Characters: Gobkit CC0 minions
  - Ragdoll: Ragdoll.js (bjs-ragdoll)
  - Additional: Sketchfab CC0 for castle props (cannons, barrels, banners)

## Files
- `blender/build_castle.py` — the bpy script
- `blender/castle_ctf.blend` — source file (user opens this)
- `public/assets/levels/castle_ctf.glb` — exported geometry
- `public/assets/levels/castle_ctf.json` — manifest (colliders, stairs, spawns)
- `public/assets/textures/` — brick, dirt, grass, rock, stone_floor
- `src/maps/CTFMap.ts` — updated to load GLB + manifest
