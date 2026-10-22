"""Review renders of the BettaByte fish, for judging the model (see REVIEW.md next to this file).

Run inside the Blender that built the fish (build_betta.py), e.g. through Blender MCP:

    import runpy
    review = runpy.run_path(r"<repo>/scripts/blender/review_render.py", run_name="review")
    paths = review["review_set"]("r1")   # renders r1_*.png, returns the five review sheets
    review["show_user"]()                # leaves the viewport on the fish, rendered

Settings, all optional, as environment variables of the Blender process or by assigning the
module's globals after loading it:

    BETTA_REVIEW_OUT  where renders go (default: <temp>/bettabyte-review)
    BETTA_REVIEW_REF  the reference photo crop for compare(); see compare() for its format.
                      Reference photos are not part of the repo (their licence is unknown).

Dev-only: adds cameras (cam.*), lights (light.*) and a world to the BettaByte scene, outside the
"betta" collection, so they never reach the exported model.
"""

import math
import os
import tempfile

import bpy
import numpy as np
from mathutils import Vector

OUT = os.environ.get("BETTA_REVIEW_OUT") or os.path.join(tempfile.gettempdir(), "bettabyte-review")
REF = os.environ.get("BETTA_REVIEW_REF")
SCENE = "BettaByte"
FISH = "betta"


def scene():
    return bpy.data.scenes[SCENE]


def camera(name, loc, target=None, rot=None, ortho=None, lens=50):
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
    if rot is not None:
        ob.rotation_euler = [math.radians(a) for a in rot]
    else:
        d = Vector(target) - Vector(loc)
        ob.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
    return ob


def render(cam, path, w=900, h=900):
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


def aquarium_light():
    """Dark tank water behind, a soft key from above the glass, a backlight to show the fins glow.
    The wallpaper draws the fish without shadows; EEVEE's self-shadowing between crossing
    translucent sheets and onto fin roots would only mislead a review."""
    s = scene()
    for ob in bpy.data.collections[FISH].objects:
        ob.visible_shadow = False
    world = bpy.data.worlds.get("tank.world") or bpy.data.worlds.new("tank.world")
    world.use_nodes = True
    bg = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    bg.inputs[0].default_value = (0.012, 0.03, 0.04, 1)
    bg.inputs[1].default_value = 1.0
    s.world = world
    lights = {
        "light.key": ((0, -2, 3), (35, 0, -15), 3.0, (1.0, 0.97, 0.92)),
        "light.rim": ((0, 2, 2), (-60, 0, 170), 4.0, (0.85, 0.95, 1.0)),
        "light.fill": ((1, -2, -1), (110, 0, -30), 0.6, (0.7, 0.85, 1.0)),
    }
    for name, (loc, rot, energy, color) in lights.items():
        ob = bpy.data.objects.get(name)
        if ob is None:
            ob = bpy.data.objects.new(name, bpy.data.lights.new(name, "SUN"))
            s.collection.objects.link(ob)
        ob.location = loc
        ob.rotation_euler = [math.radians(a) for a in rot]
        ob.data.energy = energy
        ob.data.color = color


def views(tag):
    """Side, top, front and three-quarter views in one 2x2 sheet."""
    os.makedirs(OUT, exist_ok=True)
    cams = [
        camera("cam.side", (-0.4, -3, 0), rot=(90, 0, 0), ortho=1.8),
        camera("cam.top", (-0.4, 0, 3), rot=(0, 0, 0), ortho=1.8),
        camera("cam.front", (3, 0, 0), rot=(90, 0, 90), ortho=1.6),
        camera("cam.persp", (1.0, -1.9, 0.55), target=(-0.3, 0, -0.02), lens=50),
    ]
    tiles = [render(c, os.path.join(OUT, f"{tag}_{c.name[4:]}.png")) for c in cams]
    grid = np.concatenate(
        [np.concatenate(tiles[2:], axis=1), np.concatenate(tiles[:2], axis=1)], axis=0
    )
    save(grid, os.path.join(OUT, f"{tag}_grid.png"))
    scene().camera = cams[0]


def closeup(tag, center=(-0.6, 0.0, 0.0), size=0.7, offset=(0.35, -0.75, 0.25)):
    """A side view and a three-quarter view of one region, side by side."""
    os.makedirs(OUT, exist_ok=True)
    cx, _, cz = center
    side = camera("cam.close", (cx, -3, cz), rot=(90, 0, 0), ortho=size)
    a = render(side, os.path.join(OUT, f"{tag}_close_side.png"))
    ox, oy, oz = (o * size / 0.7 for o in offset)
    persp = camera("cam.close3q", (cx + ox, oy, cz + oz), target=center, lens=50)
    b = render(persp, os.path.join(OUT, f"{tag}_close_3q.png"))
    save(np.concatenate([a, b], axis=1), os.path.join(OUT, f"{tag}_close.png"))
    scene().camera = bpy.data.objects["cam.side"]


def compare(tag, ref=None, px_per_body_length=255, tilt_deg=-11.31, center=(-0.38, 0.016)):
    """The reference photo beside a render from the same angle, for judging proportions and
    colour. `ref` (or REF) is a crop of the photo with the fish mirrored so its head points
    right, scaled so snout to peduncle is `px_per_body_length` pixels; `tilt_deg` and `center`
    line the camera up with the photographed fish. The defaults fit the crop used while making
    the current model (407 x 358 px). Returns the sheet's path, or None without a reference."""
    ref = ref or REF
    if not ref or not os.path.exists(ref):
        print("compare: no reference crop (set BETTA_REVIEW_REF); skipped")
        return None
    os.makedirs(OUT, exist_ok=True)
    img = bpy.data.images.load(ref, check_existing=False)
    w, h = img.size
    a = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(a)
    bpy.data.images.remove(img)
    a = np.repeat(np.repeat(a.reshape(h, w, 4), 2, axis=0), 2, axis=1)
    cx, cz = center
    cam = camera("cam.compare", (cx, -3, cz), rot=(90, tilt_deg, 0), ortho=w / px_per_body_length)
    side = render(cam, os.path.join(OUT, f"{tag}_compare_render.png"), 2 * w, 2 * h)
    path = os.path.join(OUT, f"{tag}_compare.png")
    save(np.concatenate([a, side], axis=1), path)
    return path


def small(tag):
    """The fish at wallpaper size (about 300 px long) over tank water, side and three-quarter."""
    os.makedirs(OUT, exist_ok=True)
    a = render(camera("cam.small", (-0.4, -3, 0), rot=(90, 0, 0), ortho=1.9),
               os.path.join(OUT, f"{tag}_small_a.png"), 320, 240)
    b = render(camera("cam.small3q", (1.0, -1.9, 0.55), target=(-0.3, 0, -0.02), lens=50),
               os.path.join(OUT, f"{tag}_small_b.png"), 320, 240)
    save(np.concatenate([a, b], axis=1), os.path.join(OUT, f"{tag}_small.png"))


def flare_preview(tag, angle=35.0):
    """Swings the gill covers open about their hinges and pushes the membrane out, renders a
    front three-quarter close-up, then puts everything back. A rough look ahead at the flare,
    which the wallpaper will animate in code."""
    os.makedirs(OUT, exist_ok=True)
    covers = [bpy.data.objects["gill.L"], bpy.data.objects["gill.R"]]
    membrane = bpy.data.objects["gill.membrane"]
    saved = [(o, o.rotation_euler.copy(), o.scale.copy(), o.location.copy()) for o in covers + [membrane]]
    try:
        for o in covers:
            side = 1 if o.name.endswith(".L") else -1
            o.rotation_euler[2] = math.radians(-side * angle)
        membrane.scale = (1.15, 2.2, 1.0)
        membrane.location.z -= 0.02
        center = (0.17, 0.0, -0.03)
        a = render(camera("cam.flare", (0.75, -0.55, 0.12), target=center, lens=50),
                   os.path.join(OUT, f"{tag}_flare_3q.png"))
        b = render(camera("cam.flare2", (1.0, 0.0, -0.05), target=center, lens=50),
                   os.path.join(OUT, f"{tag}_flare_front.png"))
        save(np.concatenate([a, b], axis=1), os.path.join(OUT, f"{tag}_flare.png"))
    finally:
        for o, rot, scl, loc in saved:
            o.rotation_euler, o.scale, o.location = rot, scl, loc
        scene().camera = bpy.data.objects["cam.side"]


def review_set(tag):
    """Everything a review round looks at; returns the paths of the sheets that exist."""
    aquarium_light()
    views(tag)
    compare(tag)
    small(tag)
    closeup(f"{tag}_head", center=(0.22, 0.0, -0.01), size=0.4, offset=(0.5, -0.7, 0.2))
    closeup(f"{tag}_tail", center=(-0.62, 0.0, 0.0), size=0.5)
    scene().camera = bpy.data.objects["cam.side"]
    sheets = [os.path.join(OUT, f"{tag}{s}.png") for s in ("_grid", "_compare", "_small", "_head_close", "_tail_close")]
    return [p for p in sheets if os.path.exists(p)]


def show_user():
    """Leaves the owner's viewport on the finished fish: rendered shading, tank lights on, dev
    cameras hidden, looking at the fish's right side from a little in front. Without this the
    viewport may sit in solid shading or behind hidden lights, and the fish looks wrong."""
    from mathutils import Quaternion

    s = scene()
    win = bpy.context.window_manager.windows[0]
    win.scene = s
    layer = s.view_layers[0]
    for ob in s.objects:
        prefix = ob.name.split(".")[0]
        if prefix in ("cam", "ref"):
            ob.hide_set(True, view_layer=layer)
        elif prefix == "light":
            ob.hide_set(False, view_layer=layer)
    for area in win.screen.areas:
        if area.type == "VIEW_3D":
            sp = area.spaces.active
            sp.shading.type = "RENDERED"
            r3d = sp.region_3d
            r3d.view_perspective = "PERSP"
            r3d.view_location = (-0.38, 0.0, 0.0)
            r3d.view_rotation = Quaternion((0, 0, 1), math.radians(20)) @ Quaternion((1, 0, 0), math.radians(82))
            r3d.view_distance = 2.4
            area.tag_redraw()
