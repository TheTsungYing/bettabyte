"""Review renders of the BettaByte decor, for judging the parts (see REVIEW.md next to this file).

Headless, from the repo root (builds the parts, lays them out as given, renders the set into
BETTA_REVIEW_OUT, and with --save leaves a .blend the owner can open, looking at the plant):

    blender --background --factory-startup --python scripts/blender/review_decor.py --         <decor-layout.json> <tag> [--clay] [--save <file.blend>]

Or inside a Blender that built the parts (build_decor.py), e.g. through Blender MCP:

    import runpy
    review = runpy.run_path(r"<repo>/scripts/blender/review_decor.py", run_name="review")
    review["preview"](r"<decor-layout.json>")   # the plant and hammock as the wallpaper lays them out
    paths = review["review_set"]("d1")          # renders d1_*.png, returns the review sheets
    review["show_user"]()                       # leaves the viewport on the plant, rendered

The layout JSON comes from `node scripts/decor-layout.mjs <exported .glb> <out.json>`, which runs
the wallpaper's own layout code (src/render/decor-layout.ts) on the exported model: export, lay
out, then preview, or the stems miss their stubs.

Settings, as environment variables of the Blender process or by assigning the module's globals:

    BETTA_REVIEW_OUT  where renders go (default: <temp>/bettabyte-review)

Dev only: adds collections "decor.preview", "decor.sheet" and "decor.fish", cameras (cam.*),
lights (light.*) and a world to the BettaByteDecor scene, outside the exported "decor"
collection. Leaves are linked duplicates of the parts, so a rebuild of the parts needs a new
preview().
"""

import json
import math
import os
import tempfile

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector

OUT = os.environ.get("BETTA_REVIEW_OUT") or os.path.join(tempfile.gettempdir(), "bettabyte-review")
SCENE = "BettaByteDecor"
PARTS = "decor"
PREVIEW = "decor.preview"
SHEET = "decor.sheet"
FISH = "decor.fish"
REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

# Three.js world (+y up, camera on +z) to Blender (+z up, camera on -y): (x, y, z) -> (x, -z, y).
T2B = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))
B2T = T2B.inverted()
# Wallpaper look (src/render/tank.ts, lighting.ts at full daylight), roughly.
WATER = (0.0037, 0.0232, 0.0296)  # 0x0b2a30, linear
SAND = (0.16, 0.14, 0.10)
SLUMP_ROLL = 0.26  # src/render/fish/fish-view.ts: a fish lying on a leaf tilts onto its side,


def slump_lean(yaw):
    """...its back toward the viewer whichever way it faces (fish-view.ts: the same easing)."""
    return max(-1.0, min(1.0, 4 * math.cos(yaw)))


def scene():
    return bpy.data.scenes[SCENE]


def collection(name, hidden=False):
    col = bpy.data.collections.get(name)
    if col is None:
        col = bpy.data.collections.new(name)
    if col.name not in scene().collection.children:
        scene().collection.children.link(col)
    col.hide_render = hidden
    col.hide_viewport = hidden
    return col


def clear(col):
    for obj in list(col.objects):
        data = obj.data
        bpy.data.objects.remove(obj)
        if data is not None and data.users == 0 and isinstance(data, bpy.types.Mesh):
            bpy.data.meshes.remove(data)


def three_matrix(elements):
    """A column-major three.js Matrix4 as a mathutils Matrix."""
    return Matrix([[elements[c * 4 + r] for c in range(4)] for r in range(4)])


def to_blender(m):
    """A three.js transform of a part modelled in Blender axes, as a Blender world matrix."""
    return T2B @ m @ B2T


def point(p):
    return (T2B @ Vector((p[0], p[1], p[2], 1.0))).to_3d()


def material(name):
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.use_nodes = True
    tree = mat.node_tree
    tree.nodes.clear()
    out = tree.nodes.new("ShaderNodeOutputMaterial")
    bsdf = tree.nodes.new("ShaderNodeBsdfPrincipled")
    tree.links.new(bsdf.outputs[0], out.inputs["Surface"])
    return mat, tree, bsdf, out


def leaf_preview_material(clay):
    """The parts' own material plus what the wallpaper adds in its shader: a per-leaf tint (object
    colour, young leaves paler) and light shining through from behind (src/render/decor.ts)."""
    if clay:
        mat, _, bsdf, _ = material("preview.leaf.clay")
        bsdf.inputs["Base Color"].default_value = (0.40, 0.42, 0.40, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.5
        return mat
    source = bpy.data.materials["decor.leaf"]
    mat = bpy.data.materials.get("preview.leaf")
    if mat is not None:
        bpy.data.materials.remove(mat)
    mat = source.copy()
    mat.name = "preview.leaf"
    tree = mat.node_tree
    bsdf = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    out = next(n for n in tree.nodes if n.type == "OUTPUT_MATERIAL")
    image = next(n for n in tree.nodes if n.type == "TEX_IMAGE" and n.image and n.image.colorspace_settings.name == "sRGB")
    info = tree.nodes.new("ShaderNodeObjectInfo")
    tint = tree.nodes.new("ShaderNodeMix")
    tint.data_type = "RGBA"
    tint.blend_type = "MULTIPLY"
    tint.inputs["Factor"].default_value = 1.0
    tree.links.new(image.outputs["Color"], tint.inputs[6])
    tree.links.new(info.outputs["Color"], tint.inputs[7])
    tree.links.new(tint.outputs[2], bsdf.inputs["Base Color"])
    glow = tree.nodes.new("ShaderNodeMix")
    glow.data_type = "RGBA"
    glow.blend_type = "MULTIPLY"
    glow.inputs["Factor"].default_value = 1.0
    tree.links.new(tint.outputs[2], glow.inputs[6])
    glow.inputs[7].default_value = (*BACKLIGHT_TINT, 1.0)
    translucent = tree.nodes.new("ShaderNodeBsdfTranslucent")
    tree.links.new(glow.outputs[2], translucent.inputs["Color"])
    normal = next((n for n in tree.nodes if n.type == "NORMAL_MAP"), None)
    if normal is not None:
        tree.links.new(normal.outputs["Normal"], translucent.inputs["Normal"])
    add = tree.nodes.new("ShaderNodeAddShader")
    tree.links.new(bsdf.outputs[0], add.inputs[0])
    tree.links.new(translucent.outputs[0], add.inputs[1])
    tree.links.new(add.outputs[0], out.inputs["Surface"])
    return mat


# src/render/decor.ts gives petioles and the rhizome their own roughness on the shared material.
STEM_ROUGHNESS = 0.5
RHIZOME_ROUGHNESS = 0.75


def rougher(mat, name, roughness):
    """A copy of `mat` with another roughness."""
    old = bpy.data.materials.get(name)
    if old is not None:
        bpy.data.materials.remove(old)
    copy = mat.copy()
    copy.name = name
    bsdf = next(n for n in copy.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Roughness"].default_value = roughness
    return copy


# Matches the wallpaper's backlight term: transmitted light, yellower than the leaf, at this share.
BACKLIGHT_TINT = (0.35 * 0.9, 0.35 * 1.15, 0.35 * 0.45)


# Bark, linear: deep in the cracks, and on the worn ridges (src/render/decor.ts uses the same).
BARK_DARK = (0.035, 0.019, 0.010)
BARK_LIGHT = (0.18, 0.098, 0.055)


def wood_preview_material(clay):
    """Old wood: coloured by its `_bark` attribute between dark crevices and worn ridges, duller
    than the leaves. Coloured even for clay reviews: the colour is part of reading it as wood."""
    mat, tree, bsdf, _ = material("preview.wood")
    attribute = tree.nodes.new("ShaderNodeAttribute")
    attribute.attribute_name = "_bark"
    ramp = tree.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].color = (*BARK_DARK, 1)
    ramp.color_ramp.elements[1].color = (*BARK_LIGHT, 1)
    tree.links.new(attribute.outputs["Fac"], ramp.inputs["Fac"])
    tree.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.85
    return mat


def place(name, mesh, matrix, col, mat=None, color=None):
    obj = bpy.data.objects.new(name, mesh)
    col.objects.link(obj)
    obj.matrix_world = matrix
    obj.visible_shadow = False  # the wallpaper draws no shadows
    if mat is not None:
        obj.material_slots[0].link = "OBJECT"
        obj.material_slots[0].material = mat
    if color is not None:
        obj.color = (*color, 1.0)
    return obj


def floor_at(floor, x, z):
    """The layout's sand height at three.js (x, z), bilinear in its grid."""
    nx, nz = floor["nx"], floor["nz"]
    (x0, x1), (z0, z1) = floor["x"], floor["z"]
    fx = min(max((x - x0) / (x1 - x0) * (nx - 1), 0.0), nx - 1.000001)
    fz = min(max((z - z0) / (z1 - z0) * (nz - 1), 0.0), nz - 1.000001)
    i, j = int(fx), int(fz)
    u, v = fx - i, fz - j
    h = floor["heights"]
    return ((h[j * nx + i] * (1 - u) + h[j * nx + i + 1] * u) * (1 - v)
            + (h[(j + 1) * nx + i] * (1 - u) + h[(j + 1) * nx + i + 1] * u) * v)


def settled(p, weight, layout):
    """A Blender world point of the rhizome resting `weight` on the sand moved onto the layout's
    sand, as the wallpaper does (decor-layout.ts settle)."""
    if weight <= 0:
        return p
    root = layout["plant"][13]  # three.js y of the plant's origin: the sand under its root
    return p + Vector((0, 0, weight * (floor_at(layout["floor"], p.x, -p.y) - root)))


def settled_rhizome(mesh, plant, layout):
    """The rhizome part placed by `plant` and settled on the sand by its `_sand` weights, in world
    coordinates (decor-layout.ts placeRhizome)."""
    out = mesh.copy()
    weights = out.attributes.get("_sand")
    for k, v in enumerate(out.vertices):
        v.co = settled(plant @ v.co, weights.data[k].value if weights else 0.0, layout)
    out.update()
    return out


def stems_mesh(stems):
    p = stems["positions"]
    verts = [tuple(point(p[i:i + 3])) for i in range(0, len(p), 3)]
    idx = stems["indices"]
    faces = [tuple(idx[i:i + 3]) for i in range(0, len(idx), 3)]
    mesh = bpy.data.meshes.new("preview.stems")
    mesh.from_pydata(verts, [], faces)
    uv = mesh.uv_layers.new(name="UVMap")
    uvs = stems["uvs"]
    for poly in mesh.polygons:
        poly.use_smooth = True
        for loop in poly.loop_indices:
            v = mesh.loops[loop].vertex_index
            # glTF v (down) to Blender v (up).
            uv.data[loop].uv = (uvs[2 * v], 1 - uvs[2 * v + 1])
    mesh.materials.append(bpy.data.materials["decor.leaf"] if "decor.leaf" in bpy.data.materials else None)
    return mesh


def sand_mesh(floor):
    nx, nz = floor["nx"], floor["nz"]
    (x0, x1), (z0, z1) = floor["x"], floor["z"]
    verts = []
    for j in range(nz):
        for i in range(nx):
            x = x0 + (x1 - x0) * i / (nx - 1)
            z = z0 + (z1 - z0) * j / (nz - 1)
            verts.append(tuple(point((x, floor["heights"][j * nx + i], z))))
    faces = []
    for j in range(nz - 1):
        for i in range(nx - 1):
            a = j * nx + i
            faces.append((a, a + nx, a + nx + 1, a + 1))
    mesh = bpy.data.meshes.new("preview.sand")
    mesh.from_pydata(verts, [], faces)
    for poly in mesh.polygons:
        poly.use_smooth = True
    mat, tree, bsdf, _ = material("preview.sand")
    noise = tree.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 60.0
    ramp = tree.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].color = (*[c * 0.7 for c in SAND], 1)
    ramp.color_ramp.elements[1].color = (*[c * 1.25 for c in SAND], 1)
    tree.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
    tree.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.95
    mesh.materials.append(mat)
    return mesh


def layer_collection(name):
    return scene().view_layers[0].layer_collection.children[name]


def fish_source():
    """The wallpaper's fish, imported once into a collection kept out of the view layer: the
    instances on the perches still draw it, the original at the origin does not."""
    col = collection(FISH)
    if col.objects:
        return col
    layer_collection(FISH).exclude = False
    before = set(bpy.data.objects)
    win = window()
    override = {"window": win} if win is not None else {}
    layer = scene().view_layers[0]
    previous = layer.active_layer_collection
    layer.active_layer_collection = layer.layer_collection.children[col.name]
    try:
        with bpy.context.temp_override(**override):
            bpy.ops.import_scene.gltf(filepath=os.path.join(REPO, "assets", "fish", "betta.glb"))
    finally:
        layer.active_layer_collection = previous
    for obj in set(bpy.data.objects) - before:
        for c in obj.users_collection:
            if c != col:
                c.objects.unlink(obj)
        if col not in obj.users_collection:
            col.objects.link(obj)
        obj.visible_shadow = False
    layer_collection(FISH).exclude = True
    return col


def window():
    for w in bpy.context.window_manager.windows:
        if w.scene == scene():
            return w
    return None


def world_and_lights():
    """Tank water behind; above, the wallpaper's sky/ground hemisphere and its two suns."""
    s = scene()
    world = bpy.data.worlds.get("decor.world") or bpy.data.worlds.new("decor.world")
    world.use_nodes = True
    tree = world.node_tree
    tree.nodes.clear()
    out = tree.nodes.new("ShaderNodeOutputWorld")
    coords = tree.nodes.new("ShaderNodeTexCoord")
    split = tree.nodes.new("ShaderNodeSeparateXYZ")
    tree.links.new(coords.outputs["Generated"], split.inputs[0])
    ramp = tree.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.3
    ramp.color_ramp.elements[0].color = (0.04, 0.03, 0.015, 1)  # 0x3a3020 ground, dimmed
    ramp.color_ramp.elements[1].position = 0.75
    ramp.color_ramp.elements[1].color = (0.45, 0.62, 0.70, 1)  # 0xcfefff sky through water
    remap = tree.nodes.new("ShaderNodeMapRange")
    remap.inputs["From Min"].default_value = -1.0
    remap.inputs["From Max"].default_value = 1.0
    tree.links.new(split.outputs["Z"], remap.inputs["Value"])
    tree.links.new(remap.outputs["Result"], ramp.inputs["Fac"])
    sky = tree.nodes.new("ShaderNodeBackground")
    tree.links.new(ramp.outputs["Color"], sky.inputs["Color"])
    sky.inputs["Strength"].default_value = 0.9
    water = tree.nodes.new("ShaderNodeBackground")
    water.inputs["Color"].default_value = (*WATER, 1)
    path = tree.nodes.new("ShaderNodeLightPath")
    mix = tree.nodes.new("ShaderNodeMixShader")
    tree.links.new(path.outputs["Is Camera Ray"], mix.inputs["Fac"])
    tree.links.new(sky.outputs[0], mix.inputs[1])
    tree.links.new(water.outputs[0], mix.inputs[2])
    tree.links.new(mix.outputs[0], out.inputs["Surface"])
    s.world = world
    suns = {
        # name: (three.js position, strength, colour)
        "light.top": ((0.8, 6.0, 2.5), 2.4, (1.0, 0.91, 0.79)),
        "light.rim": ((-2.0, 1.5, -3.0), 0.7, (0.21, 0.63, 1.0)),
    }
    for name, (position, strength, color) in suns.items():
        ob = bpy.data.objects.get(name)
        if ob is None:
            ob = bpy.data.objects.new(name, bpy.data.lights.new(name, "SUN"))
            s.collection.objects.link(ob)
        toward = -Vector(point(position)).normalized()
        ob.rotation_euler = toward.to_track_quat("-Z", "Y").to_euler()
        ob.location = point(position)
        ob.data.energy = strength
        ob.data.color = color
        ob.data.use_shadow = False
    set_engine()


def set_engine():
    s = scene()
    engines = [i.identifier for i in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items]
    for engine in ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT"):
        if engine in engines:
            s.render.engine = engine
            break
    if hasattr(s, "eevee"):
        s.eevee.taa_render_samples = 32
    views = [i.identifier for i in s.view_settings.bl_rna.properties["view_transform"].enum_items]
    for view in ("ACES 2.0", "ACES 1.3", "AgX", "Filmic"):
        if view in views:
            s.view_settings.view_transform = view
            break
    s.view_settings.look = "None"
    s.view_settings.exposure = 0.14  # three's toneMappingExposure 1.1


def fish_at(col, layout, i, name=None):
    """A fish lying on perch `i` of the sim's list, as the wallpaper settles it."""
    perch = layout["perches"][i]
    p = perch["position"]
    m = (Matrix.Translation(point((p["x"], p["y"], p["z"]))) @ T2B
         @ Matrix.Rotation(perch["yaw"], 4, "Y")
         @ Matrix.Rotation(SLUMP_ROLL * slump_lean(perch["yaw"]), 4, "X")
         @ Matrix.Scale(layout["bodyLength"], 4) @ B2T)
    empty = bpy.data.objects.new(name or f"pv.fish.{i}.{perch['kind']}", None)
    empty.instance_type = "COLLECTION"
    empty.instance_collection = fish_source()
    empty.matrix_world = m
    col.objects.link(empty)
    return empty


def preview(layout_path, clay=False, fish_on=("hammock", 2)):
    """The plant, the hammock and fish on some perches, from the wallpaper's layout. `fish_on`
    names perches by kind, or by their index in the sim's list (2 is the middle plant leaf)."""
    with open(layout_path, encoding="utf-8") as f:
        layout = json.load(f)
    col = collection(PREVIEW)
    clear(col)
    parts = {o.name: o for o in bpy.data.collections[PARTS].objects}
    # The parts themselves sit at the origin, one blade length long: in the tank's middle.
    bpy.data.collections[PARTS].hide_render = True
    layer_collection(PARTS).hide_viewport = True
    leaf_mat = leaf_preview_material(clay)
    for i, leaf in enumerate(layout["leaves"]):
        tint = leaf["tint"]
        place(f"pv.{leaf['part']}.{i:02d}", parts[leaf["part"]].data,
              to_blender(three_matrix(leaf["matrix"])), col, leaf_mat, tint)
    plant = to_blender(three_matrix(layout["plant"]))
    place("pv.rhizome", settled_rhizome(parts["rhizome"].data, plant, layout), Matrix.Identity(4), col,
          rougher(leaf_mat, "preview.rhizome", RHIZOME_ROUGHNESS), (1, 1, 1))
    place("pv.driftwood", parts["driftwood"].data, plant, col, wood_preview_material(clay))
    place("pv.cup", parts["cup"].data, to_blender(three_matrix(layout["cup"])), col)
    place("pv.stems", stems_mesh(layout["stems"]), Matrix.Identity(4), col,
          rougher(leaf_mat, "preview.stems", STEM_ROUGHNESS), (1, 1, 1))
    place("pv.sand", sand_mesh(layout["floor"]), Matrix.Identity(4), col)

    for i, perch in enumerate(layout["perches"]):
        if perch["kind"] in fish_on or i in fish_on:
            fish_at(col, layout, i)

    world_and_lights()
    cam = camera_from(layout["camera"])
    scene().camera = cam
    global LAYOUT
    LAYOUT = layout
    return cam


LAYOUT = None


def camera_from(spec, name="cam.wallpaper"):
    ob = bpy.data.objects.get(name)
    if ob is None:
        ob = bpy.data.objects.new(name, bpy.data.cameras.new(name))
        scene().collection.objects.link(ob)
    ob.matrix_world = T2B @ three_matrix(spec["matrix"])
    ob.data.type = "PERSP"
    ob.data.sensor_fit = "VERTICAL"
    ob.data.angle_y = math.radians(spec["fovDeg"])
    ob.data.clip_start = 0.1
    ob.data.clip_end = 30
    return ob


def camera(name, loc, target, lens=50, ortho=None):
    ob = bpy.data.objects.get(name)
    if ob is None:
        ob = bpy.data.objects.new(name, bpy.data.cameras.new(name))
        scene().collection.objects.link(ob)
    ob.location = loc
    if ortho:
        ob.data.type = "ORTHO"
        ob.data.ortho_scale = ortho
    else:
        ob.data.type = "PERSP"
        ob.data.lens = lens
    ob.data.sensor_fit = "AUTO"
    d = Vector(target) - Vector(loc)
    ob.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
    return ob


def render(cam, path, w, h):
    s = scene()
    s.camera = cam
    s.render.resolution_x, s.render.resolution_y = w, h
    s.render.resolution_percentage = 100
    s.render.filepath = path
    bpy.ops.render.render(write_still=True)
    img = bpy.data.images.load(path, check_existing=False)
    px = np.array(img.pixels[:], dtype=np.float32).reshape(h, w, 4)
    bpy.data.images.remove(img)
    return px


def save(px, path):
    h, w = px.shape[:2]
    img = bpy.data.images.new(os.path.basename(path), w, h, alpha=True)
    img.pixels[:] = px.ravel()
    img.filepath_raw = path
    img.file_format = "PNG"
    img.save()
    bpy.data.images.remove(img)


def projected(cam, p, w, h):
    """Pixel (column, row from the bottom) of a three.js world point in a w x h render."""
    from bpy_extras.object_utils import world_to_camera_view

    v = world_to_camera_view(scene(), cam, point(p))
    return int(v.x * w), int(v.y * h)


def crop(px, centre, size):
    h, w = px.shape[:2]
    cx, cy = centre
    cw, ch = size
    x0 = min(max(cx - cw // 2, 0), w - cw)
    y0 = min(max(cy - ch // 2, 0), h - ch)
    return px[y0:y0 + ch, x0:x0 + cw]


def wallpaper(tag):
    """The wallpaper's own view at 1920 x 1080: the whole frame halved, and full-size crops of
    the plant and the hammock (what a viewer sees on the desktop)."""
    cam = bpy.data.objects["cam.wallpaper"]
    w, h = 1920, 1080
    px = render(cam, os.path.join(OUT, f"{tag}_wallpaper_full.png"), w, h)
    save(px[::2, ::2], os.path.join(OUT, f"{tag}_wallpaper.png"))
    plant = LAYOUT["obstacles"][1]["center"]
    save(crop(px, projected(cam, (plant["x"], plant["y"] + 0.05, plant["z"]), w, h), (640, 480)),
         os.path.join(OUT, f"{tag}_plant.png"))
    hammock = next(p for p in LAYOUT["perches"] if p["kind"] == "hammock")["position"]
    save(crop(px, projected(cam, (hammock["x"] - 0.05, hammock["y"], hammock["z"]), w, h), (480, 360)),
         os.path.join(OUT, f"{tag}_hammock.png"))


def zoom(tag):
    """The plant through the wallpaper's own eye, zoomed in: same viewpoint, narrower view."""
    eye = bpy.data.objects["cam.wallpaper"].matrix_world.translation
    c = LAYOUT["obstacles"][1]["center"]
    target = point((c["x"], c["y"] + 0.05, c["z"]))
    cam = camera("cam.wallpaper.plant", eye, target)
    cam.data.sensor_fit = "VERTICAL"
    cam.data.angle_y = 2 * math.atan(0.42 / (target - eye).length)
    render(cam, os.path.join(OUT, f"{tag}_zoom.png"), 960, 720)


def clump(tag):
    """The plant close up from four sides, three-quarter from above."""
    c = LAYOUT["obstacles"][1]["center"]
    target = point((c["x"], c["y"] - 0.02, c["z"]))
    tiles = []
    for i, (dx, dy, dz) in enumerate(((0.55, -1.0, 0.45), (-0.9, -0.75, 0.4), (1.1, 0.2, 0.3), (0.05, -0.35, 1.2))):
        cam = camera(f"cam.clump{i}", target + Vector((dx, dy, dz)), target, lens=45)
        tiles.append(render(cam, os.path.join(OUT, f"{tag}_clump{i}.png"), 640, 480))
    grid = np.concatenate([np.concatenate(tiles[2:], axis=1), np.concatenate(tiles[:2], axis=1)], axis=0)
    save(grid, os.path.join(OUT, f"{tag}_clump.png"))


def low(tag):
    """The plant from the front with the eye a little below the middle perch leaf, as an owner
    looking up at the clump sees it: how the blades a fish lies on fold and curl."""
    bl = LAYOUT["bodyLength"]
    spots = sorted((p["position"] for p in LAYOUT["perches"] if p["kind"] == "plant"),
                   key=lambda p: p["y"])
    leaf = spots[len(spots) // 2]
    # The blade lies 0.22 BL under the spot (LEAF_CLEARANCE); the eye a little lower still.
    target = point((leaf["x"], leaf["y"] - 0.22 * bl, leaf["z"]))
    cam = camera("cam.low", target + Vector((0.1, -1.0, -0.06)), target, lens=40)
    render(cam, os.path.join(OUT, f"{tag}_low.png"), 960, 720)
    # The same view in plain grey, like Blender's solid view: shape alone, no texture or gloss.
    grey = bpy.data.materials.get("preview.grey") or bpy.data.materials.new("preview.grey")
    grey.use_nodes = True
    bsdf = next(n for n in grey.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = (0.5, 0.5, 0.5, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.6
    bsdf.inputs["Metallic"].default_value = 0.0
    saved = []
    for ob in bpy.data.collections[PREVIEW].objects:
        if ob.type == "MESH":
            saved.append((ob, [slot.material for slot in ob.material_slots], ob.color[:]))
            for slot in ob.material_slots:
                slot.material = grey
    try:
        render(cam, os.path.join(OUT, f"{tag}_low_clay.png"), 960, 720)
    finally:
        for ob, mats, colour in saved:
            for slot, mat in zip(ob.material_slots, mats):
                slot.material = mat
            ob.color = colour


def perch_views(tag):
    """The one fish on each plant perch and on the hammock in turn, close up, three-quarter from
    the front and a little above: whether it reads as lying on the blade."""
    col = bpy.data.collections[PREVIEW]
    # The tank has one fish: hide the preview's own while each view places its own.
    shown = [o for o in col.objects if o.name.startswith("pv.fish.")]
    for o in shown:
        o.hide_render = True
    tiles = []
    try:
        for i, perch in enumerate(LAYOUT["perches"]):
            if perch["kind"] not in ("plant", "hammock"):
                continue
            fish = fish_at(col, LAYOUT, i, f"pv.fishview.{i}")
            try:
                p = perch["position"]
                target = point((p["x"], p["y"] - 0.04, p["z"]))
                # From the open water: the hammock hangs on the right glass.
                side = -0.4 if perch["kind"] == "hammock" else 0.4
                cam = camera(f"cam.perch{i}", target + Vector((side, -0.75, 0.3)), target, lens=45)
                tiles.append(render(cam, os.path.join(OUT, f"{tag}_perch{i}.png"), 640, 480))
            finally:
                bpy.data.objects.remove(fish)
    finally:
        for o in shown:
            o.hide_render = False
    while len(tiles) < 4:
        tiles.append(np.zeros_like(tiles[0]))
    # Pixel rows run bottom-up: the first two views come out on top.
    grid = np.concatenate([np.concatenate(tiles[2:4], axis=1), np.concatenate(tiles[:2], axis=1)], axis=0)
    save(grid, os.path.join(OUT, f"{tag}_perch.png"))


def sheet(tag):
    """Every leaf part side by side, from above and from a low three-quarter, plus the rhizome
    and the cup."""
    col = collection(SHEET)
    clear(col)
    parts = {o.name: o for o in bpy.data.collections[PARTS].objects}
    names = ["leaf.a", "leaf.perch", "leaf.perch.left", "leaf.perch.droop", "leaf.b", "leaf.c",
             "leaf.d", "leaf.hammock"]
    origin = Vector((0.0, 20.0, 0.0))  # away from the tank
    for i, name in enumerate(names):
        place(f"sh.{name}", parts[name].data, Matrix.Translation(origin + Vector((0, i * 0.55, 0))), col)
    # With the wallpaper's roughness for the rhizome, as in the tank views (preview()).
    place("sh.rhizome", parts["rhizome"].data, Matrix.Translation(origin + Vector((0, -0.9, 0))), col,
          bpy.data.materials.get("preview.rhizome"))
    # Three times body-length scale, its dome toward the low camera.
    place("sh.cup", parts["cup"].data,
          Matrix.Translation(origin + Vector((1.25, -0.9, 0.15))) @ Matrix.Rotation(math.radians(-120), 4, "Z")
          @ Matrix.Scale(3, 4), col)
    centre = origin + Vector((0.5, 1.55, 0))
    top = camera("cam.sheet.top", centre + Vector((0, 0, 4)), centre, ortho=5.3)
    a = render(top, os.path.join(OUT, f"{tag}_sheet_top.png"), 720, 720)
    low = camera("cam.sheet.low", centre + Vector((2.6, -2.2, 1.3)), centre, lens=40)
    b = render(low, os.path.join(OUT, f"{tag}_sheet_low.png"), 720, 720)
    save(np.concatenate([a, b], axis=1), os.path.join(OUT, f"{tag}_sheet.png"))


def clearest(path, offset):
    """`offset` turned about the vertical, as little as will do, so that as much of the rhizome
    about the middle of `path` as can be is in plain sight, not behind a leaf: the same distance
    and height, only from a little further round."""
    depsgraph = bpy.context.evaluated_depsgraph_get()
    middle = len(path) // 2
    samples = path[max(middle - 4, 0):middle + 5:2]
    best, best_seen = offset, -1
    for degrees in (0, 20, -20, 40, -40, 60, -60, 90, -90, 120, -120):
        turned = Matrix.Rotation(math.radians(degrees), 3, "Z") @ offset
        eye = path[middle] + turned
        # Not from right against (or inside) the wood: the near clip would cut it open.
        if any(scene().ray_cast(depsgraph, eye, Vector(d), distance=0.08)[0]
               for d in ((1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1))):
            continue
        seen = 0
        for p in samples:
            hit, _, _, _, obj, _ = scene().ray_cast(depsgraph, eye, (p - eye).normalized(), distance=(p - eye).length)
            seen += hit and obj.name == "pv.rhizome"
        if seen > best_seen:
            best, best_seen = turned, seen
        if seen == len(samples):
            break
    return best


def rhizome_paths():
    """The rhizome's middle lines in Blender world, settled on the sand like its mesh."""
    part = bpy.data.collections[PARTS].objects["rhizome"]
    plant = to_blender(three_matrix(LAYOUT["plant"]))
    # The part's own extras: three.js axes, before the plant's placement.
    return [[settled(plant @ Vector((p[0], -p[2], p[1])), w, LAYOUT) for p, w in zip(path, weights)]
            for path, weights in zip(part["paths"], part["sand"])]


def on_sand(tag):
    """Where the rhizome creeps off the wood onto the sand, close up: from the front a little
    above, and low from the side, in colour and in grey."""
    part = bpy.data.collections[PARTS].objects["rhizome"]
    run = max(range(len(part["sand"])), key=lambda r: max(part["sand"][r]))
    path, weights = rhizome_paths()[run], list(part["sand"][run])
    # Where it leaves the wood: halfway onto the sand.
    k = min(range(len(weights)), key=lambda i: abs(weights[i] - 0.5))
    middle = path[k] + (path[-1] - path[k]) * 0.4
    tiles = []
    # From the front a little above, at the wood's end; then from the front, the eye nearly down
    # on the sand, so its underside shows against the sand behind it.
    for i, (target, offset) in enumerate(((path[k], Vector((0.04, -0.3, 0.14))),
                                          (middle, Vector((0.06, -0.34, 0.015))))):
        cam = camera(f"cam.onsand{i}", target + offset, target, lens=50)
        cam.data.clip_start = 0.01
        tiles.append(render(cam, os.path.join(OUT, f"{tag}_onsand{i}.png"), 640, 480))
    save(np.concatenate(tiles, axis=1), os.path.join(OUT, f"{tag}_onsand.png"))


def rhizome_close(tag):
    """The rhizome where it creeps over the wood, close up: the longest three runs from the front
    a little above, and the longest from above, each turned round as little as keeps leaves out of
    the way."""
    paths = rhizome_paths()
    paths.sort(key=lambda path: -sum((b - a).length for a, b in zip(path, path[1:])))
    views = [(paths[0], Vector((0.05, -0.32, 0.12))), (paths[1], Vector((-0.08, -0.3, 0.1))),
             (paths[2], Vector((0.1, -0.28, 0.14))), (paths[0], Vector((0.02, -0.12, 0.34)))]
    tiles = []
    for i, (path, offset) in enumerate(views):
        target = path[len(path) // 2]
        cam = camera(f"cam.rhizome{i}", target + clearest(path, offset), target, lens=50)
        cam.data.clip_start = 0.01
        tiles.append(render(cam, os.path.join(OUT, f"{tag}_rhizome{i}.png"), 640, 480))
    grid = np.concatenate([np.concatenate(tiles[2:], axis=1), np.concatenate(tiles[:2], axis=1)], axis=0)
    save(grid, os.path.join(OUT, f"{tag}_rhizome.png"))


def backlight(tag):
    """Leaves against the light: a front view of the clump with the rim sun moved behind it and
    strengthened, to judge how the backlight term reads."""
    rim = bpy.data.objects["light.rim"]
    saved = (rim.rotation_euler.copy(), rim.data.energy)
    try:
        c = LAYOUT["obstacles"][1]["center"]
        target = point((c["x"], c["y"] + 0.05, c["z"]))
        toward = Vector((0.2, 1.0, -0.35)).normalized()  # light travelling from behind toward the camera side
        rim.rotation_euler = toward.to_track_quat("-Z", "Y").to_euler()
        rim.data.energy = 3.0
        cam = camera("cam.backlit", target + Vector((0.15, -0.9, 0.12)), target, lens=40)
        render(cam, os.path.join(OUT, f"{tag}_backlight.png"), 720, 540)
    finally:
        rim.rotation_euler, rim.data.energy = saved
    return os.path.join(OUT, f"{tag}_backlight.png")


def review_set(tag, with_backlight=False):
    """Everything a review round looks at; returns the paths of the sheets."""
    os.makedirs(OUT, exist_ok=True)
    wallpaper(tag)
    zoom(tag)
    clump(tag)
    low(tag)
    perch_views(tag)
    sheet(tag)
    rhizome_close(tag)
    on_sand(tag)
    sheets = [f"{tag}_wallpaper", f"{tag}_plant", f"{tag}_zoom", f"{tag}_hammock", f"{tag}_clump",
              f"{tag}_low", f"{tag}_low_clay", f"{tag}_perch", f"{tag}_sheet", f"{tag}_rhizome",
              f"{tag}_onsand"]
    if with_backlight:
        backlight(tag)
        sheets.append(f"{tag}_backlight")
    scene().camera = bpy.data.objects["cam.wallpaper"]
    return [os.path.join(OUT, f"{s}.png") for s in sheets]


def show_user():
    """Leaves the owner's viewport on the plant: rendered shading, from the front a little above,
    dev cameras hidden."""
    s = scene()
    win = bpy.context.window_manager.windows[0]
    win.scene = s
    layer = s.view_layers[0]
    for ob in s.objects:
        prefix = ob.name.split(".")[0]
        if prefix == "cam":
            ob.hide_set(True, view_layer=layer)
    for area in win.screen.areas:
        if area.type == "VIEW_3D":
            aim(area.spaces.active)
            area.tag_redraw()


def aim(space):
    """Points a 3D viewport at the plant: rendered, from the front a little above."""
    c = LAYOUT["obstacles"][1]["center"] if LAYOUT else {"x": -0.8, "y": -0.7, "z": -0.4}
    space.shading.type = "RENDERED"
    r3d = space.region_3d
    r3d.view_perspective = "PERSP"
    r3d.view_location = point((c["x"], c["y"], c["z"]))
    r3d.view_rotation = Quaternion((0, 0, 1), math.radians(15)) @ Quaternion((1, 0, 0), math.radians(72))
    r3d.view_distance = 1.3


def save_for_owner(path):
    """Saves the scene as a .blend the owner can open on the plant, textures packed: headless runs
    have no window for show_user()."""
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == "VIEW_3D":
                aim(area.spaces.active)
    for img in bpy.data.images:
        if img.source in {"FILE", "GENERATED"} and img.has_data and not img.packed_file:
            img.pack()
    bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(path), compress=True)


if __name__ == "__main__":
    import runpy
    import sys

    args = sys.argv[sys.argv.index("--") + 1 :]
    clay = "--clay" in args
    runpy.run_path(os.path.join(REPO, "scripts/blender/build_decor.py"), run_name="build")["build"](clay=clay)
    preview(args[0], clay=clay, fish_on=())
    print("SHEETS", review_set(args[1], with_backlight=not clay))
    if "--save" in args:
        save_for_owner(args[args.index("--save") + 1])
