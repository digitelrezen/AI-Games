"""
build_castle.py v2 — Proper hardsurface workflow.
- Bevels on everything (edges catch light)
- Weighted normals for clean shading
- Angled stringers that follow the stair slope
- Data API over operators (per blender-core skill)
- Kit metrics: doors 1x2.2m min, walls 3-4m, proper proportions
"""
import bpy
import math
import json
import os
import bmesh
from mathutils import Vector, Matrix, Euler

# --- PATHS ---
BASE = os.path.dirname(os.path.abspath(__file__))
PROJECT = os.path.dirname(BASE)
TEX_DIR = os.path.join(PROJECT, "public/assets/textures")
OUT_BLEND = os.path.join(BASE, "castle_ctf.blend")
OUT_GLB = os.path.join(PROJECT, "public/assets/levels/castle_ctf.glb")
OUT_JSON = os.path.join(PROJECT, "public/assets/levels/castle_ctf.json")
os.makedirs(os.path.dirname(OUT_GLB), exist_ok=True)

# --- PROVEN STAIR CONSTANTS ---
RISE = 0.5
RUN = 0.7
N = 11
TOTAL_RISE = N * RISE   # 5.5
TOTAL_RUN = N * RUN     # 7.7
STAIR_W = 3.0
STAIR_ANGLE = math.atan2(TOTAL_RISE, TOTAL_RUN)  # ~35.5 deg

# --- ROOM ---
ROOM_W = 16
ROOM_D = 20
WALL_H = 6
WALL_T = 0.4
DOOR_W = 1.5
DOOR_H = 2.4

# --- CLEAN ---
bpy.ops.scene.new()
for obj in list(bpy.data.objects):
    bpy.data.objects.remove(obj, do_unlink=True)
for block_list in (bpy.data.meshes, bpy.data.materials, bpy.data.images):
    for block in list(block_list):
        if block.users == 0:
            block_list.remove(block)

# --- MATERIALS ---
def make_mat(name, tex_file=None, color=(0.5, 0.5, 0.5, 1.0), tex_scale=4.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    bsdf = next(n for n in nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Base Color'].default_value = color
    bsdf.inputs['Roughness'].default_value = 0.8
    if tex_file:
        path = os.path.join(TEX_DIR, tex_file)
        if os.path.exists(path):
            img = bpy.data.images.load(path)
            tex = nodes.new('ShaderNodeTexImage')
            tex.image = img
            tex.extension = 'REPEAT'
            # Proper UV mapping with tiling
            mapping = nodes.new('ShaderNodeMapping')
            mapping.inputs['Scale'].default_value = (tex_scale, tex_scale, tex_scale)
            texco = nodes.new('ShaderNodeTexCoord')
            links.new(texco.outputs['UV'], mapping.inputs['Vector'])
            links.new(mapping.outputs['Vector'], tex.inputs['Vector'])
            links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
    return mat

mat_brick = make_mat("Brick", "brick.jpg", (0.55, 0.42, 0.32, 1), tex_scale=3)
mat_stone = make_mat("StoneFloor", "stone_floor.jpg", (0.42, 0.4, 0.37, 1), tex_scale=6)
mat_grass = make_mat("Grass", "grass.jpg", (0.18, 0.35, 0.12, 1), tex_scale=20)
mat_dirt = make_mat("Dirt", "dirt.jpg", (0.42, 0.32, 0.2, 1), tex_scale=8)
mat_flag = make_mat("Flag", None, (1.0, 0.85, 0.1, 1))

# --- PROPER BOX (Data API + bevel + weighted normal) ---
def add_box(name, loc, size, mat, collider=False, bevel=0.03):
    """Create a box with proper bevel and weighted normal modifiers.
    Uses Data API (bmesh) not operators, per blender-core skill."""
    mesh = bpy.data.meshes.new(name)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)

    # Build cube via bmesh
    bm = bmesh.new()
    w, h, d = size[0]/2, size[1]/2, size[2]/2
    verts = [
        bm.verts.new((-w, -d, -h)), bm.verts.new((w, -d, -h)),
        bm.verts.new((w, d, -h)), bm.verts.new((-w, d, -h)),
        bm.verts.new((-w, -d, h)), bm.verts.new((w, -d, h)),
        bm.verts.new((w, d, h)), bm.verts.new((-w, d, h)),
    ]
    faces = [
        bm.faces.new((verts[0], verts[1], verts[2], verts[3])),
        bm.faces.new((verts[7], verts[6], verts[5], verts[4])),
        bm.faces.new((verts[0], verts[4], verts[5], verts[1])),
        bm.faces.new((verts[2], verts[6], verts[7], verts[3])),
        bm.faces.new((verts[0], verts[3], verts[7], verts[4])),
        bm.faces.new((verts[1], verts[5], verts[6], verts[2])),
    ]
    bm.to_mesh(mesh)
    bm.free()

    # Generate UV coords (box mapping) so textures tile properly
    if not mesh.uv_layers:
        mesh.uv_layers.new(name="UVMap")
    uv = mesh.uv_layers.active.data
    for poly in mesh.polygons:
        n = poly.normal
        for li in poly.loop_indices:
            v = mesh.vertices[mesh.loops[li].vertex_index].co
            if abs(n.x) > 0.5:
                uv[li].uv = (v.y * 0.1, v.z * 0.1)
            elif abs(n.y) > 0.5:
                uv[li].uv = (v.x * 0.1, v.z * 0.1)
            else:
                uv[li].uv = (v.x * 0.1, v.y * 0.1)

    obj.location = loc
    obj.data.materials.append(mat)

    # Smooth shading
    for poly in mesh.polygons:
        poly.use_smooth = True

    # Bevel modifier (the #1 visual fix - edges catch light)
    if bevel > 0:
        bev = obj.modifiers.new("Bevel", 'BEVEL')
        bev.width = bevel
        bev.segments = 2
        bev.limit_method = 'ANGLE'
        bev.angle_limit = math.radians(30)
        bev.use_clamp_overlap = True
        bev.harden_normals = True

    # Weighted Normal
    wn = obj.modifiers.new("WeightedNormal", 'WEIGHTED_NORMAL')
    wn.keep_sharp = True
    wn.weight = 50

    if collider:
        obj["collider"] = True

    return obj

def add_cylinder(name, loc, radius, depth, mat, collider=False, verts=24, bevel=0.02):
    mesh = bpy.data.meshes.new(name)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)

    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=verts,
                          radius1=radius, radius2=radius, depth=depth)
    bm.to_mesh(mesh)
    bm.free()

    obj.location = loc
    obj.data.materials.append(mat)
    for poly in mesh.polygons:
        poly.use_smooth = True

    if bevel > 0:
        bev = obj.modifiers.new("Bevel", 'BEVEL')
        bev.width = bevel
        bev.segments = 2
        bev.limit_method = 'ANGLE'
        bev.angle_limit = math.radians(30)

    wn = obj.modifiers.new("WeightedNormal", 'WEIGHTED_NORMAL')
    wn.keep_sharp = True

    if collider:
        obj["collider"] = True
    return obj


# === BUILD CASTLE ===
def build_castle(cx):
    L, R = cx - ROOM_W/2, cx + ROOM_W/2
    B, F = -ROOM_D/2, ROOM_D/2

    # -- OUTER WALLS --
    # Front wall: two segments + lintel (doorway in center)
    segW = (ROOM_W - DOOR_W) / 2
    add_box(f"ow_fl_{cx}", (cx - DOOR_W/2 - segW/2, F, WALL_H/2), (segW, WALL_T, WALL_H), mat_brick, True)
    add_box(f"ow_fr_{cx}", (cx + DOOR_W/2 + segW/2, F, WALL_H/2), (segW, WALL_T, WALL_H), mat_brick, True)
    add_box(f"ow_flint_{cx}", (cx, DOOR_H + (WALL_H-DOOR_H)/2, F), (DOOR_W, WALL_T, WALL_H-DOOR_H), mat_brick, True)
    # Back wall
    add_box(f"ow_b_{cx}", (cx, B, WALL_H/2), (ROOM_W, WALL_T, WALL_H), mat_brick, True)
    # Side walls
    add_box(f"ow_l_{cx}", (L, 0, WALL_H/2), (WALL_T, ROOM_D, WALL_H), mat_brick, True)
    add_box(f"ow_r_{cx}", (R, 0, WALL_H/2), (WALL_T, ROOM_D, WALL_H), mat_brick, True)

    # -- INTERNAL WALL (divides front/back rooms, doorway in center) --
    innerD = ROOM_D - WALL_T * 2
    vSeg = (innerD - DOOR_W) / 2
    bz = B + WALL_T
    fz = F - WALL_T
    add_box(f"iw_vb_{cx}", (cx, bz + vSeg/2, WALL_H/2), (WALL_T, vSeg, WALL_H), mat_brick, True)
    add_box(f"iw_vf_{cx}", (cx, fz - vSeg/2, WALL_H/2), (WALL_T, vSeg, WALL_H), mat_brick, True)
    add_box(f"iw_vlintel_{cx}", (cx, 0, DOOR_H + (WALL_H-DOOR_H)/2), (WALL_T, DOOR_W, WALL_H-DOOR_H), mat_brick, True)

    # -- CRENELLATIONS (battlements) --
    n_cren = int(ROOM_W / 3)
    for i in range(n_cren):
        x = L + 1.5 + i * 3
        add_box(f"cr_F_{cx}_{i}", (x, F, WALL_H + 0.5), (1.5, WALL_T, 1.0), mat_brick)
        add_box(f"cr_B_{cx}_{i}", (x, B, WALL_H + 0.5), (1.5, WALL_T, 1.0), mat_brick)
    n_cren_z = int(ROOM_D / 3)
    for i in range(n_cren_z):
        z = B + 1.5 + i * 3
        add_box(f"cr_L_{cx}_{i}", (L, z, WALL_H + 0.5), (WALL_T, 1.5, 1.0), mat_brick)
        add_box(f"cr_R_{cx}_{i}", (R, z, WALL_H + 0.5), (WALL_T, 1.5, 1.0), mat_brick)

    # -- TOWERS at corners --
    for i, (tx, tz) in enumerate([(L, B), (R, B), (L, F), (R, F)]):
        add_cylinder(f"tw_{cx}_{i}", (tx, tz, 7), 1.5, 14, mat_brick, True)
        add_cylinder(f"tw_cap_{cx}_{i}", (tx, tz, 14.2), 2.0, 0.4, mat_brick)

    # -- GROUND FLOOR (y=0, with TWO holes: front for upper stair, back for basement stair) --
    # Stair positions (shared between floor holes and stair geometry)
    upZ1 = 5  # upper stair starts at z=5, goes to z=5-TOTAL_RUN=-2.7
    bZ1 = -5  # basement stair starts at z=-5, goes to z=-5+4.2=-0.8
    innerW = ROOM_W - WALL_T * 2
    # Front strip (z from hole front edge to room front)
    uHoleF = 5.3  # upper stair hole front edge
    bHoleB = -5.3  # basement stair hole back edge
    bHoleF = -0.8  # basement stair hole front edge
    uHoleB = -3.0  # upper stair hole back edge
    # Front strip: z from uHoleF to ROOM_D/2
    fD = ROOM_D/2 - uHoleF
    if fD > 0.3:
        add_box(f"gf_F_{cx}", (cx, 0.1, uHoleF + fD/2), (innerW, 0.2, fD), mat_stone)
    # Middle strip: z from bHoleF to uHoleB (between the two holes)
    mD = uHoleB - bHoleF
    if mD > 0.3:
        add_box(f"gf_M_{cx}", (cx, 0.1, (bHoleF + uHoleB)/2), (innerW, 0.2, mD), mat_stone)
    # Back strip: z from ROOM_D/2*-1 to bHoleB
    bkD = bHoleB - (-ROOM_D/2)
    if bkD > 0.3:
        add_box(f"gf_B_{cx}", (cx, 0.1, -ROOM_D/2 + bkD/2), (innerW, 0.2, bkD), mat_stone)
    # Side strips for the hole areas (left and right of each hole)
    holeW = STAIR_W + 0.6
    sideW = (innerW - holeW) / 2
    # Upper stair side strips
    uHoleD = uHoleF - uHoleB
    if sideW > 0.3:
        add_box(f"gf_UL_{cx}", (cx - innerW/2 + sideW/2, 0.1, (uHoleF+uHoleB)/2), (sideW, 0.2, uHoleD), mat_stone)
        add_box(f"gf_UR_{cx}", (cx + innerW/2 - sideW/2, 0.1, (uHoleF+uHoleB)/2), (sideW, 0.2, uHoleD), mat_stone)
    # Basement stair side strips
    bHoleD = bHoleF - bHoleB
    if sideW > 0.3:
        add_box(f"gf_BL_{cx}", (cx - innerW/2 + sideW/2, 0.1, (bHoleF+bHoleB)/2), (sideW, 0.2, bHoleD), mat_stone)
        add_box(f"gf_BR_{cx}", (cx + innerW/2 - sideW/2, 0.1, (bHoleF+bHoleB)/2), (sideW, 0.2, bHoleD), mat_stone)

    # -- UPPER FLOOR / LANDING (at top of upper stair, y=5.5) --
    upperY = TOTAL_RISE
    upStairEnd = upZ1 - TOTAL_RUN  # z=-2.7
    landD = abs(upStairEnd) - 1.0
    landW = ROOM_W - WALL_T * 2
    solidD = landD - 1.5
    if solidD > 0.5:
        add_box(f"uf_{cx}", (cx, upStairEnd - 0.75 - solidD/2, upperY - 0.15), (landW, 0.3, solidD), mat_stone)
    add_box(f"uf_rail_{cx}", (cx, upStairEnd - 0.15, upperY + 0.5), (landW, 0.15, 1.0), mat_brick, True)

# --- THE STAIRCASES ---
    # UPPER STAIR (ground to upper): 11 steps, front area (z positive)
    for i in range(N):
        sy = (i + 0.5) * RISE
        sz = upZ1 - (i + 0.5) * RUN
        add_box(f"stepU_{cx}_{i}", (cx, sy, sz), (STAIR_W, RISE, RUN), mat_stone, bevel=0.01)

    # Upper stringers
    upLen = math.sqrt(TOTAL_RUN**2 + TOTAL_RISE**2)
    upMidY = TOTAL_RISE / 2
    upMidZ = (upZ1 + (upZ1 - TOTAL_RUN)) / 2
    sL = add_box(f"strLU_{cx}", (cx - STAIR_W/2 - 0.125, upMidY - 0.15, upMidZ), (0.25, 0.4, upLen), mat_brick, True)
    sL.rotation_euler = (STAIR_ANGLE, 0, 0)
    sR = add_box(f"strRU_{cx}", (cx + STAIR_W/2 + 0.125, upMidY - 0.15, upMidZ), (0.25, 0.4, upLen), mat_brick, True)
    sR.rotation_euler = (STAIR_ANGLE, 0, 0)

    # BASEMENT STAIR (basement to ground): 6 steps, back area (z negative)
    N_B = 6
    RISE_B = 0.5
    RUN_B = 0.7
    TOTAL_RISE_B = N_B * RISE_B  # 3.0
    TOTAL_RUN_B = N_B * RUN_B    # 4.2
    BASEMENT_Y = -3.0
    for i in range(N_B):
        sy = BASEMENT_Y + (i + 0.5) * RISE_B
        sz = bZ1 + (i + 0.5) * RUN_B  # goes toward center (z increasing)
        add_box(f"stepB_{cx}_{i}", (cx, sy, sz), (STAIR_W, RISE_B, RUN_B), mat_stone, bevel=0.01)

    # Basement stringers
    bAngle = math.atan2(TOTAL_RISE_B, TOTAL_RUN_B)
    bLen = math.sqrt(TOTAL_RUN_B**2 + TOTAL_RISE_B**2)
    bMidY = BASEMENT_Y + TOTAL_RISE_B / 2
    bMidZ = (bZ1 + (bZ1 + TOTAL_RUN_B)) / 2
    sBL = add_box(f"strLB_{cx}", (cx - STAIR_W/2 - 0.125, bMidY - 0.15, bMidZ), (0.25, 0.4, bLen), mat_brick, True)
    sBL.rotation_euler = (-bAngle, 0, 0)  # negative angle: going UP toward center
    sBR = add_box(f"strRB_{cx}", (cx + STAIR_W/2 + 0.125, bMidY - 0.15, bMidZ), (0.25, 0.4, bLen), mat_brick, True)
    sBR.rotation_euler = (-bAngle, 0, 0)

    # -- BASEMENT FLOOR (y = -3) --
    add_box(f"bf_{cx}", (cx, BASEMENT_Y - 0.1, bZ1 + TOTAL_RUN_B/2 - 1), (ROOM_W - WALL_T*2, 0.2, 8), mat_stone)
    # Basement hole for stair entry
    # (the basement stair enters from the ground floor hole, so we need a hole in the ground floor at bZ area)

    # -- FLAG --
    add_box(f"flag_base_{cx}", (cx - 5, 6, 0.3), (3, 3, 0.6), mat_flag, True)
    add_cylinder(f"flag_pole_{cx}", (cx - 5, 6, 3), 0.08, 6, mat_flag)

    # -- COVER BLOCKS --
    for i, (px, pz, s) in enumerate([(cx-5, 8, 2), (cx+5, -6, 2), (cx+4, 5, 1.5)]):
        add_box(f"cov_{cx}_{i}", (px, pz, 0.7), (s, s, 1.4), mat_brick, True)


# --- RUN ---
print("Building terrain...")
add_box("terrain", (0, -15, -0.25), (40, 40, 0.5), mat_grass)
add_box("open", (0, 0, -0.1), (20, 80, 0.3), mat_dirt)

print("Building left castle...")
build_castle(-12)
print("Building right castle...")
build_castle(12)

print("Lights...")
bpy.ops.object.light_add(type='SUN', location=(30, 20, 50))
sun = bpy.context.active_object
sun.data.energy = 4
sun.rotation_euler = (math.radians(45), math.radians(15), 0)
for i, pos in enumerate([(-12, 0, 8), (12, 0, 8), (0, 0, 8)]):
    bpy.ops.object.light_add(type='POINT', location=pos)
    bpy.context.active_object.data.energy = 300

# --- EXPORT ---
bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND)
print(f"Saved: {OUT_BLEND}")

bpy.ops.object.select_all(action='SELECT')
bpy.ops.export_scene.gltf(filepath=OUT_GLB, export_format='GLB', use_selection=False)
print(f"Exported: {OUT_GLB}")

manifest = {
    "map": "ctf", "size": [40, 40],
    "playerSpawn": [-12, 0, 8],
    "teamSpawns": {"red": [-12, 0, 8], "blue": [12, 0, 8]},
    "levels": {"basement": -3.0, "ground": 0, "upper": TOTAL_RISE, "roof": 9.0},
    "stairs": [
        {"id": "upper", "castle": -12, "x": -12, "z1": 5, "z2": 5-TOTAL_RUN, "y1": 0, "y2": TOTAL_RISE, "n": N},
        {"id": "upper", "castle": 12, "x": 12, "z1": 5, "z2": 5-TOTAL_RUN, "y1": 0, "y2": TOTAL_RISE, "n": N},
        {"id": "basement", "castle": -12, "x": -12, "z1": -5, "z2": -5+4.2, "y1": -3, "y2": 0, "n": 6},
        {"id": "basement", "castle": 12, "x": 12, "z1": -5, "z2": -5+4.2, "y1": -3, "y2": 0, "n": 6},
    ],
    "colliders": [],
}
for obj in bpy.data.objects:
    if obj.get("collider"):
        manifest["colliders"].append({
            "name": obj.name,
            "center": list(obj.location),
            "rotation": list(obj.rotation_euler),
            "half": [d/2 for d in obj.dimensions],
        })
with open(OUT_JSON, 'w') as f:
    json.dump(manifest, f, indent=2)
print(f"Exported: {OUT_JSON}")
print(f"\nDone. {len(bpy.data.objects)} objects.")
