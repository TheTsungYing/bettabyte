"""Builds the BettaByte fish model described in docs/fish-model-spec.md.

Headless:
    blender --background --factory-startup --python scripts/blender/build_betta.py -- --out assets/fish/betta.glb
Inside a running Blender, exec this file: it rebuilds the fish in its own "BettaByte" scene and
leaves every other scene alone.

Blender axes: head +X, back +Z, the fish's right side -Y (glTF export turns this into the spec's
+X / +Y / +Z). One unit is the body length; the snout is at x = +0.4, the caudal peduncle ends at
x = -0.6. Textures are painted by betta_textures.py, next to this file.
"""

import importlib
import math
import os
import sys
import types

import bpy
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.dont_write_bytecode = True  # keep __pycache__ out of the repo
import betta_textures as tex  # noqa: E402

importlib.reload(tex)  # a live Blender keeps modules between runs

SCENE = "BettaByte"
FISH = "betta"
SNOUT_X = 0.4

# ---------------------------------------------------------------------------------------------
# Profiles


def smooth(points):
    """Monotone cubic (Fritsch-Carlson) through (t, value) pairs: no overshoot between keys."""
    t = np.array([p[0] for p in points], dtype=float)
    v = np.array([p[1] for p in points], dtype=float)
    h = np.diff(t)
    d = np.diff(v) / h
    m = np.zeros_like(v)
    m[0], m[-1] = d[0], d[-1]
    for i in range(1, len(v) - 1):
        if d[i - 1] * d[i] > 0:
            w1 = 2 * h[i] + h[i - 1]
            w2 = h[i] + 2 * h[i - 1]
            m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i])

    def at(x):
        x = min(max(x, t[0]), t[-1])
        i = min(int(np.searchsorted(t, x, side="right")) - 1, len(h) - 1)
        s = (x - t[i]) / h[i]
        s2, s3 = s * s, s * s * s
        return (
            (2 * s3 - 3 * s2 + 1) * v[i]
            + (s3 - 2 * s2 + s) * h[i] * m[i]
            + (-2 * s3 + 3 * s2) * v[i + 1]
            + (s3 - s2) * h[i] * m[i + 1]
        )

    return at


# Body outline along u (0 = snout, 1 = end of the caudal peduncle): dorsal edge, ventral edge
# and half-width, in body lengths. Read off the owner's reference photo of a blue/red halfmoon.
# Behind the deepest point the back stays nearly level under the long dorsal base and the belly
# runs straight along the anal base into a short, deep peduncle; no waist.
BODY_TOP = smooth([
    (0.000, 0.020), (0.015, 0.040), (0.040, 0.061), (0.080, 0.088), (0.130, 0.115),
    (0.200, 0.145), (0.280, 0.172), (0.360, 0.190), (0.440, 0.198), (0.520, 0.196),
    (0.600, 0.191), (0.680, 0.183), (0.760, 0.166), (0.840, 0.150), (0.910, 0.134),
    (0.960, 0.122), (1.000, 0.112),
])
BODY_BOTTOM = smooth([
    (0.000, 0.004), (0.015, -0.018), (0.040, -0.043), (0.080, -0.083), (0.130, -0.115),
    (0.200, -0.140), (0.280, -0.165), (0.360, -0.180), (0.440, -0.183), (0.520, -0.174),
    (0.600, -0.162), (0.680, -0.150), (0.760, -0.132), (0.840, -0.118), (0.910, -0.106),
    (0.960, -0.097), (1.000, -0.090),
])
BODY_HALF_WIDTH = smooth([
    (0.000, 0.000), (0.015, 0.034), (0.040, 0.056), (0.080, 0.068), (0.130, 0.076),
    (0.200, 0.081), (0.280, 0.087), (0.360, 0.088), (0.440, 0.085), (0.520, 0.079),
    (0.600, 0.070), (0.680, 0.060), (0.760, 0.050), (0.840, 0.041), (0.910, 0.032),
    (0.960, 0.025), (1.000, 0.019),
])


def body_x(u):
    return SNOUT_X - u


def body_u(x):
    return SNOUT_X - x


# Past u = 1 the body runs on over the caudal base as a plate thinning to almost nothing, so it
# melts into the fin plane. Its end is hidden in the caudal's opaque base; a rounded end would
# show as a stump with dark rims.
BODY_TAIL = 0.07  # stays inside the caudal's opaque, fleshy base (see caudal_flesh)
U_MAX = 1.0 + BODY_TAIL


# The snout is a rounded, blunt cap rather than a cone, with its tip set high: betta mouths are
# superior, opening at the top of the snout.
NOSE = 0.036
NOSE_TIP_Z = 0.018
# The gape, painted on: from the top of the snout down and back. Side view (x, z), tip first.
MOUTH_LINE = ((SNOUT_X - 0.001, NOSE_TIP_Z), (SNOUT_X - 0.035, -0.002))


def body_section(u):
    """(top, bottom, half-width) at u, including the nose and the tail cap past the peduncle."""
    if u < NOSE:
        t = u / NOSE
        mid_end = (BODY_TOP(NOSE) + BODY_BOTTOM(NOSE)) / 2
        mid_slope = (mid_end - NOSE_TIP_Z) / NOSE

        def cap(profile, centre, centre_end, centre_slope):
            # Grows like a square root from the tip, so the snout is round, and meets the body
            # with the body's own slope, so it neither pinches into a bulb nor creases.
            h = 1e-3
            reach = profile(NOSE) - centre_end
            slope = (profile(NOSE + h) - profile(NOSE)) / h - centre_slope
            bend = 0.5 - slope * NOSE / reach
            return centre + reach * math.sqrt(t) * (1.0 + bend * (1.0 - t))

        mid = lerp(NOSE_TIP_Z, mid_end, t)
        return (
            cap(BODY_TOP, mid, mid_end, mid_slope),
            cap(BODY_BOTTOM, mid, mid_end, mid_slope),
            cap(BODY_HALF_WIDTH, 0.0, 0.0, 0.0),
        )
    if u <= 1.0:
        return BODY_TOP(u), BODY_BOTTOM(u), BODY_HALF_WIDTH(u)
    t = min((u - 1.0) / BODY_TAIL, 1.0)
    s = 1.0 - 0.35 * smoothstep(0.0, 1.0, t)
    top, bottom, w = BODY_TOP(1.0), BODY_BOTTOM(1.0), BODY_HALF_WIDTH(1.0)
    mid = (top + bottom) / 2
    # Smoothstep keeps the flank tangent where the cap begins, so no crease rings the peduncle.
    thin = smoothstep(0.0, 0.8, t)
    return mid + (top - mid) * s, mid + (bottom - mid) * s, w * (1.0 - thin) + 0.0015


def smoothstep(a, b, x):
    t = min(max((x - a) / (b - a), 0.0), 1.0)
    return t * t * (3.0 - 2.0 * t)


def ridge(u):
    """How much the back narrows to a ridge; none on the broad, rounded forehead."""
    return 0.18 * smoothstep(0.12, 0.32, u)


def body_point(u, angle):
    """Surface point at u; angle 0 is the right flank, pi/2 the dorsal ridge."""
    s, c = math.sin(angle), math.cos(angle)
    top, bottom, w = body_section(u)
    z = s * top if s >= 0 else -s * bottom
    # Compressed sides with the widest point a little below the middle.
    flank = math.copysign(abs(c) ** 0.8, c)
    y = -flank * w * (1.0 - ridge(u) * s)
    return (body_x(u), y, z)


def surface_y(u, z):
    """Half-width of the body surface at u and height z (the inverse of body_point)."""
    top, bottom, w = body_section(u)
    s = z / top if z >= 0 else -z / bottom
    s = min(max(s, -1.0), 1.0)
    return math.sqrt(1.0 - s * s) ** 0.8 * w * (1.0 - ridge(u) * s)


# ---------------------------------------------------------------------------------------------
# Mesh helpers


def scene_collection():
    """Everything exported lives here; other objects in the scene (cameras, references) stay."""
    scene = bpy.data.scenes[SCENE]
    fish = bpy.data.collections.get(FISH)
    if fish is None:
        fish = bpy.data.collections.new(FISH)
    if fish.name not in scene.collection.children:
        scene.collection.children.link(fish)
    return fish


def add_mesh(name, verts, faces, attributes=None, origin=(0.0, 0.0, 0.0)):
    mesh = bpy.data.meshes.new(name)
    ox, oy, oz = origin
    mesh.from_pydata([(x - ox, y - oy, z - oz) for x, y, z in verts], [], faces)
    mesh.validate()
    for attr_name, values in (attributes or {}).items():
        attr = mesh.attributes.new(attr_name, "FLOAT", "POINT")
        attr.data.foreach_set("value", values)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = origin
    scene_collection().objects.link(obj)
    return obj


def recalc_outward(obj):
    import bmesh

    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()


def shade_smooth(obj):
    for poly in obj.data.polygons:
        poly.use_smooth = True


def assign_uvs(obj, uvs_for_face):
    """Fills a UV map face by face; `uvs_for_face` gets a face's vertex indices and returns one
    UV per corner (a face can need UVs its vertices don't share, e.g. across a seam)."""
    mesh = obj.data
    layer = mesh.uv_layers.new(name="UVMap")
    for poly in mesh.polygons:
        corners = list(poly.loop_indices)
        for loop, uv in zip(corners, uvs_for_face([mesh.loops[c].vertex_index for c in corners])):
            layer.data[loop].uv = uv


def per_vertex(uvs):
    return lambda ids: [uvs[i] for i in ids]


# ---------------------------------------------------------------------------------------------
# Body


# The mouth line is painted, not carved: at this mesh density a groove only renders as a smudge.
def build_body(rings=66, cap_rings=8, around=44):
    verts = [(SNOUT_X, 0.0, NOSE_TIP_Z)]
    coords = [(0.0, None)]  # (u, angle around from the belly) per vertex; None at the two poles
    # Denser rings at the head, where the shape changes fastest; the cap rings are spaced
    # evenly around its curve. Each ring starts at the belly, so the texture seam runs along
    # the underside.
    us = [((i + 1) / rings) ** 1.35 for i in range(rings)]
    us += [1.0 + BODY_TAIL * math.sin(0.5 * math.pi * (k + 1) / (cap_rings + 1)) for k in range(cap_rings)]
    rings = len(us)
    for u in us:
        for k in range(around):
            phi = 2 * math.pi * k / around
            verts.append(body_point(u, phi - math.pi / 2))
            coords.append((u, phi))
    tail = len(verts)
    top, bottom, _ = body_section(1.0)
    verts.append((body_x(U_MAX), 0.0, (top + bottom) / 2))
    coords.append((U_MAX, None))

    faces = []
    for k in range(around):
        faces.append((0, 1 + (k + 1) % around, 1 + k))
    for r in range(rings - 1):
        a, b = 1 + r * around, 1 + (r + 1) * around
        for k in range(around):
            k2 = (k + 1) % around
            faces.append((a + k, a + k2, b + k2, b + k))
    last = 1 + (rings - 1) * around
    for k in range(around):
        faces.append((last + k, last + (k + 1) % around, tail))

    obj = add_mesh("body", verts, faces)
    recalc_outward(obj)
    shade_smooth(obj)
    # On the thin tail cap, turn the normals to face sideways like the fin it lies on, so it
    # lights like fin flesh rather than as the rounded end of a tube. Per face corner: the
    # vertices on the cap's top and bottom edges are shared by both sides, and a single normal
    # there would shade the edges as dark lines.
    mesh = obj.data
    normals = [None] * len(mesh.loops)
    for poly in mesh.polygons:
        side = np.array((0.0, math.copysign(1.0, poly.center.y), 0.0))
        for li in poly.loop_indices:
            vi = mesh.loops[li].vertex_index
            flat = smoothstep(0.97, 1.03, coords[vi][0])
            n = np.array(mesh.vertices[vi].normal) * (1.0 - flat) + side * flat
            normals[li] = tuple(n / np.linalg.norm(n))
    mesh.normals_split_custom_set(normals)

    # The tail cap (u >= 1) lies over the caudal's root and shows the fin texture itself, at the
    # caudal's own UVs, so its rays match the fin's one to one; the body atlas has too few texels
    # across the crowded rays there.
    cap = [i for i, (u, _) in enumerate(coords) if u >= 1.0 - 1e-9]
    s, t = caudal_uv([verts[i][0] for i in cap], [verts[i][2] for i in cap])
    cap_uv = {i: (float(a), float(b)) for i, a, b in zip(cap, s, t)}
    for poly in mesh.polygons:
        poly.material_index = int(all(v in cap_uv for v in poly.vertices))

    def face_uvs(ids):
        if all(i in cap_uv for i in ids):
            return [cap_uv[i] for i in ids]
        phis = [coords[i][1] for i in ids if coords[i][1] is not None]
        if max(phis) - min(phis) > math.pi:  # the face straddles the belly seam
            phis = [p + 2 * math.pi if p < math.pi else p for p in phis]
        pole = sum(phis) / len(phis)
        uvs, rest = [], iter(phis)
        for i in ids:
            phi = pole if coords[i][1] is None else next(rest)
            uvs.append((coords[i][0] / U_MAX, tex.BODY_V * phi / (2 * math.pi)))
        return uvs

    assign_uvs(obj, face_uvs)
    return obj


# Eye size and place, side view: about mid-depth of the head and a little over a third of the
# way back from snout to gill edge, as in the reference. The skin painter darkens a socket here.
EYE_RADIUS = 0.058
EYE_U = 0.145
EYE_LIFT = -0.004


def build_eyes(radius=EYE_RADIUS, u=EYE_U, lift=EYE_LIFT, bulge=0.12, depth=0.7):
    """Eyes sit on the actual head surface and stand out `bulge` of their radius; `depth`
    flattens them side to side so they don't read as frog eyes. Enough segments that the rim
    stays round in silhouette."""
    import bmesh
    from mathutils import Matrix

    eyes = []
    surface = surface_y(u, lift)
    for side, name in ((1, "eye.L"), (-1, "eye.R")):
        center = (body_x(u), side * (surface + bulge * radius - depth * radius), lift)
        bm = bmesh.new()
        # Many segments around the axis: the eye's outline against the head is one of its rings.
        bmesh.ops.create_uvsphere(bm, u_segments=40, v_segments=16, radius=radius)
        # Only the outer half and a little more: the rest is buried in the head. The rotation
        # below turns local -Z toward +Y, so the outer pole is -Z on the left eye, +Z on the right.
        buried = [v for v in bm.verts if -side * v.co.z < -0.17 * radius]
        bmesh.ops.delete(bm, geom=buried, context="VERTS")
        bm.verts.index_update()
        # The eye is painted as a disc seen down its axis.
        cx, cy, disc = tex.EYE_DISC
        uvs = [(cx + v.co.x / radius * disc, cy + v.co.y / radius * disc) for v in bm.verts]
        # Poles face out to the sides, so iris, pupil and cornea follow the sphere's rings.
        # Everything is baked into the vertices: the deform shader reads raw positions.
        bmesh.ops.transform(
            bm,
            matrix=Matrix.Translation(center)
            @ Matrix.Diagonal((0.9, depth, 1.0, 1.0))
            @ Matrix.Rotation(math.radians(90.0), 4, "X"),
            verts=bm.verts,
        )
        mesh = bpy.data.meshes.new(name)
        bm.to_mesh(mesh)
        bm.free()
        obj = bpy.data.objects.new(name, mesh)
        scene_collection().objects.link(obj)
        shade_smooth(obj)
        assign_uvs(obj, per_vertex(uvs))
        eyes.append(obj)
    return eyes


# ---------------------------------------------------------------------------------------------
# Fins: fans of rays. `ray(v)` returns (root, rim) for v in 0..1 across the fin base; each ray is
# split into `steps` segments. `_fin` is 0 at the root and 1 at the rim (see the model spec). A
# fin may be several fans in one object (the two lobes of a double tail). The texture strip is
# laid along the rays: `painted` primary rays across each fan, in one of the fin texture's bands.


def fan_fin(name, ray, rays, steps, facing=(0.0, -1.0, 0.0), origin=(0.0, 0.0, 0.0),
            painted=8, band=tex.FIN_BAND_LONG, red_at=None):
    return multi_fan_fin(name, [(ray, rays, None, red_at)], steps, facing, origin, painted, band)


def edge_detail(waves, sway, scallops, scallop, phase=0.0, pleats=0):
    """Static rim relief for a median fin: the membrane sways side to side in `waves` gentle
    folds and finer `pleats` along the ray bundles, both growing toward the rim, and the rim
    bulges into `scallops` small lobes between ray bundles. Returns v -> (rim length factor,
    sideways offset at the rim)."""

    def detail(v):
        # Scallops vary in depth along the rim, so it doesn't read as an even trim.
        depth = scallop * (1.0 + 0.5 * math.sin(2 * math.pi * 1.3 * v + 2.0 * phase))
        length = 1.0 + depth * (abs(math.sin(math.pi * scallops * v + phase)) - 0.64)
        side = sway * (
            0.75 * math.sin(2 * math.pi * waves * v + phase)
            + 0.25 * math.sin(2 * math.pi * 2.37 * waves * v + 2.0 * phase)
        )
        side += 0.006 * math.sin(2 * math.pi * pleats * v + phase)
        return length, (0.0, side, 0.0)

    return detail


def texture_t(t, red_at=None, flesh_at=None):
    """Maps a fin's own root-to-rim t onto the texture's, so that its opaque fleshy base ends at
    `flesh_at` and its red begins at `red_at` along the rays (never, if red_at >= 1), while root
    and rim stay put. The blue just inside the red keeps its texture proportions; stretching it
    would draw the red's lead along the rays out into hairlines."""
    if red_at is None and flesh_at is None:
        return t
    f = tex.FIN_FLESH if flesh_at is None else flesh_at
    r = tex.FIN_RED_FROM if red_at is None else red_at
    m = max(f + 0.1, min(r, 1.0) - 0.23)
    if r >= 1.0:
        # Carry on along the blue part of the texture as if the red began at r, past the rim.
        rim = 0.45 + (tex.FIN_RED_FROM - 0.45) * (1.0 - m) / (r - m)
        return float(np.interp(t, (0.0, f, m, 1.0), (0.0, tex.FIN_FLESH, 0.45, rim)))
    r = max(r, m + 0.05)
    return float(np.interp(t, (0.0, f, m, r, 1.0), (0.0, tex.FIN_FLESH, 0.45, tex.FIN_RED_FROM, 1.0)))


def wavy(red_at, cycles, phase):
    """A slow wave in where the red begins, so the rim doesn't read as an even ring; gentler on
    thin rims, which a full-size wave would break up."""

    def at(v):
        r = red_at(v)
        return r + max(0.4 * (1.0 - r), 0.0) * math.sin(2 * math.pi * cycles * v + phase)

    return at


def multi_fan_fin(name, fans, steps, facing=(0.0, -1.0, 0.0), origin=(0.0, 0.0, 0.0),
                  painted=8, band=tex.FIN_BAND_LONG):
    """`fans`: (ray, rays, detail, red_at, flesh_at) each, the last three optional. `red_at(v)`
    says how far along each ray the red rim begins, so fins (and parts of fins) can differ, as in
    the reference: a thin red edge on the dorsal, a broad one on the anal and pelvics.
    `flesh_at(v)` likewise moves the end of the opaque fleshy base."""
    verts, weights, uvs, faces = [], [], [], []
    for ray, rays, *extra in fans:
        detail = extra[0] if extra else None
        red_at = extra[1] if len(extra) > 1 else None
        flesh_at = extra[2] if len(extra) > 2 else None
        start = len(verts)
        for i in range(rays):
            v = i / (rays - 1)
            # A ray may also return a bow: how far its midpoint bulges off the straight line.
            root, rim, *bow = ray(v)
            bow = bow[0] if bow else (0.0, 0.0, 0.0)
            sway = (0.0, 0.0, 0.0)
            if detail:
                length, sway = detail(v)
                rim = tuple(root[a] + (rim[a] - root[a]) * length for a in range(3))
            for j in range(steps + 1):
                t = j / steps
                arc = 4.0 * t * (1.0 - t)
                # Folds stay out of the fin base, which is held by the body.
                fold = t * t
                verts.append(tuple(
                    root[a] + (rim[a] - root[a]) * t + bow[a] * arc + sway[a] * fold
                    for a in range(3)
                ))
                flesh = flesh_at(v) if flesh_at else tex.FIN_FLESH
                # The opaque base is flesh, carried by the body: it must bend with the peduncle
                # rather than lag it like membrane, or the body's tail cap shows through.
                held = 0.8 * flesh
                weights.append(max(t - held, 0.0) / (1.0 - held))
                tt = texture_t(t, red_at(v) if red_at else None, flesh)
                uvs.append((v * painted / tex.RAYS_PER_TILE, band[0] + (band[1] - band[0]) * tt))
        fan_faces = []
        for i in range(rays - 1):
            for j in range(steps):
                a = start + i * (steps + 1) + j
                b = start + (i + 1) * (steps + 1) + j
                fan_faces.append((a, b, b + 1, a + 1))
        # One consistent front side per fin (the fish's right for median fins, outward for
        # paired ones), so lighting and baking agree. Checked per fan: the two caudal lobes sweep
        # in opposite directions, and their sum would cancel out.
        normal = np.zeros(3)
        for f in fan_faces:
            p0, p1, p2 = (np.array(verts[k]) for k in f[:3])
            normal += np.cross(p1 - p0, p2 - p0)
        if normal.dot(facing) < 0:
            fan_faces = [tuple(reversed(f)) for f in fan_faces]
        faces += fan_faces
    obj = add_mesh(name, verts, faces, {"_fin": weights}, origin)
    shade_smooth(obj)
    assign_uvs(obj, per_vertex(uvs))
    return obj


def polar(origin, angle_deg, length, y=0.0):
    a = math.radians(angle_deg)
    return (origin[0] + length * math.cos(a), y, origin[1] + length * math.sin(a))


def lerp(a, b, t):
    return a + (b - a) * t


CAUDAL_RADIUS = 0.60
# Ahead of the dorsal and anal base ends (MEDIAN_BASE_END_U), so their last rays and the caudal's
# first rays overlap at the peduncle instead of leaving a gap the background shows through.
CAUDAL_ROOT_U = 0.95
# The outermost rays lean back a little from vertical; a dead-vertical leading edge reads as
# ruled, even on a halfmoon.
CAUDAL_SPREAD = (97.0, 263.0)
# Double tail: two rounded lobes, each reaching a little past the midline so they overlap there
# and leave a V between their inner edges.
CAUDAL_LOBE_OVERLAP = 5.0
# The outermost rays bow forward slightly, so the D's straight edge is drawn, not ruled.
CAUDAL_EDGE_BOW = 0.035


def caudal_lobe(upper):
    outer = CAUDAL_SPREAD[0] if upper else CAUDAL_SPREAD[1]
    inner = 180.0 + (CAUDAL_LOBE_OVERLAP if upper else -CAUDAL_LOBE_OVERLAP)
    top = BODY_TOP(CAUDAL_ROOT_U) - 0.006
    bottom = BODY_BOTTOM(CAUDAL_ROOT_U) + 0.006
    spread = CAUDAL_SPREAD[1] - CAUDAL_SPREAD[0]

    def ray(w):
        # w runs from the outer edge (0) to the inner edge (1) of the lobe.
        angle = lerp(outer, inner, w)
        # Roots run down the end of the peduncle, so the fin wraps it instead of meeting it edge-on.
        root = (body_x(CAUDAL_ROOT_U), 0.0, lerp(top, bottom, (angle - CAUDAL_SPREAD[0]) / spread))
        # Rounded corners where the D meets the dorsal and anal tips, rounded lobe ends inside.
        length = CAUDAL_RADIUS * (1.0 - 0.3 * math.exp(-((w / 0.15) ** 2)))
        length *= 1.0 - 0.3 * smoothstep(0.55, 1.0, w)
        a = math.radians(angle)
        forward = (math.sin(a), 0.0, -math.cos(a)) if upper else (-math.sin(a), 0.0, math.cos(a))
        bow = CAUDAL_EDGE_BOW * math.exp(-((w / 0.15) ** 2))
        return root, polar((root[0], root[2]), angle, length), tuple(bow * f for f in forward)

    return ray


def caudal_flesh(w):
    # The inner rays are the shortest, yet the body's thin tail cap lies over their roots: their
    # opaque base runs further out, enough to cover the cap's end. Every ray's base is at least
    # long enough that the part of it held to the body (see multi_fan_fin) reaches past the cap,
    # so the cap's painted rays can't slide over the fin's when the tail bends.
    return max(lerp(tex.FIN_FLESH, 0.30, smoothstep(0.5, 1.0, w)), 0.26)


CAUDAL_PAINTED = 18  # primary rays painted across each lobe


def caudal_uv(x, z, samples=160):
    """Fin texture UVs of the caudal at side-view points (x, z) near its root, where the rays are
    still straight (bows and rim folds act further out). The body's tail cap lies over the
    caudal's root and is painted with the fin beneath it, so the scales run out into the rays
    instead of ending in a plain patch. Points ahead of the root get the root."""
    x, z = np.asarray(x, dtype=float), np.asarray(z, dtype=float)
    # The lobes overlap at the midline; above the horizontal ray each point takes the upper
    # lobe, below it the lower, or neighbouring texels jump between lobes there.
    midline = (BODY_TOP(CAUDAL_ROOT_U) + BODY_BOTTOM(CAUDAL_ROOT_U)) / 2
    ws, ts = np.zeros(x.shape), np.zeros(x.shape)
    for upper in (True, False):
        mine = (z >= midline) if upper else (z < midline)
        best = np.full(x.shape, np.inf)
        ray = caudal_lobe(upper)
        for w in np.linspace(0.0, 1.0, samples):
            root, rim, _ = ray(w)
            dx, dz = rim[0] - root[0], rim[2] - root[2]
            length = math.hypot(dx, dz)
            px, pz = x - root[0], z - root[2]
            along = (px * dx + pz * dz) / length
            perp = np.where(along > 0.0, np.abs(px * dz - pz * dx) / length, np.inf)
            take = mine & (perp < best)
            best = np.where(take, perp, best)
            ws = np.where(take, w, ws)
            ts = np.where(take, along / length, ts)
    tt = np.vectorize(lambda t, w: texture_t(t, None, caudal_flesh(w)))(np.clip(ts, 0.0, 1.0), ws)
    band = tex.FIN_BAND_LONG
    return ws * CAUDAL_PAINTED / tex.RAYS_PER_TILE, band[0] + (band[1] - band[0]) * tt


def build_caudal():
    # The red rim widens from the upper lobe to the lower, as in the reference; w runs outer ->
    # inner edge of each lobe.
    return multi_fan_fin(
        "fin.caudal",
        [
            (caudal_lobe(True), 40, edge_detail(3.5, 0.016, 9, 0.025, 0.0, pleats=7),
             wavy(lambda w: lerp(0.97, 0.91, w), 1.5, 0.3), caudal_flesh),
            (caudal_lobe(False), 40, edge_detail(3.5, 0.016, 9, 0.025, 1.3, pleats=7),
             wavy(lambda w: lerp(0.78, 0.86, w), 2.0, 1.9), caudal_flesh),
        ],
        steps=16,
        painted=CAUDAL_PAINTED,
    )


def curve(points, samples=400):
    """Catmull-Rom through (x, z) points, reparameterised by arc length: v in 0..1 -> (x, z)."""
    p = [points[0], *points, points[-1]]
    dense = []
    for i in range(1, len(p) - 2):
        p0, p1, p2, p3 = p[i - 1], p[i], p[i + 1], p[i + 2]
        for k in range(samples // (len(points) - 1)):
            t = k / (samples // (len(points) - 1))
            t2, t3 = t * t, t * t * t
            dense.append(tuple(
                0.5 * (2 * p1[a] + (p2[a] - p0[a]) * t + (2 * p0[a] - 5 * p1[a] + 4 * p2[a] - p3[a]) * t2
                       + (3 * p1[a] - p0[a] - 3 * p2[a] + p3[a]) * t3)
                for a in range(2)
            ))
    dense.append(tuple(points[-1]))
    lengths = [0.0]
    for a, b in zip(dense, dense[1:]):
        lengths.append(lengths[-1] + math.dist(a, b))

    def at(v):
        target = v * lengths[-1]
        i = min(int(np.searchsorted(lengths, target, side="right")) - 1, len(dense) - 2)
        seg = lengths[i + 1] - lengths[i]
        t = 0.0 if seg == 0 else (target - lengths[i]) / seg
        return tuple(dense[i][a] + (dense[i + 1][a] - dense[i][a]) * t for a in range(2))

    return at


def median_fin(name, base_x0, base_x1, base_z, rim_points, rays, steps, detail, painted, red_at):
    rim = curve(rim_points)

    def ray(v):
        x = lerp(base_x0, base_x1, v)
        rx, rz = rim(v)
        return (x, 0.0, base_z(x)), (rx, 0.0, rz)

    return multi_fan_fin(name, [(ray, rays, detail, red_at)], steps, painted=painted)


def trailing_lobe_red(red_at):
    """Red begins at `red_at` along the rays, but not at all on the trailing lobe that lies over
    the caudal: red over translucent blue reads as violet."""
    return lambda v: lerp(red_at, 1.2, smoothstep(0.78, 0.88, v))


# Rims traced from the reference photo, front to back. Dorsal and anal are near mirror images in
# a double tail: raked leading edges, the highest (lowest) point over the rear body, and a rounded
# trailing lobe that overhangs the caudal and curls back toward the peduncle, so their back edges
# are curves rather than a last ray cutting across the tail. The dorsal starts about mid-back.
DORSAL_RIM = [
    (-0.06, 0.23), (-0.13, 0.36), (-0.22, 0.47), (-0.32, 0.555), (-0.45, 0.61), (-0.58, 0.64),
    (-0.70, 0.625), (-0.78, 0.575), (-0.81, 0.48), (-0.77, 0.37), (-0.69, 0.26),
]
# The leading edge starts well behind the pelvic fins, leaving the open window between them that
# a betta shows side-on.
ANAL_RIM = [
    (0.02, -0.24), (-0.06, -0.35), (-0.15, -0.46), (-0.26, -0.56), (-0.38, -0.635),
    (-0.50, -0.68), (-0.62, -0.705), (-0.72, -0.715), (-0.79, -0.67), (-0.80, -0.56),
    (-0.75, -0.42), (-0.67, -0.29),
]
MEDIAN_BASE_END_U = 0.96


def build_dorsal():
    # Mostly blue with a thin red edge, as in the reference.
    return median_fin(
        "fin.dorsal", -0.06, body_x(MEDIAN_BASE_END_U), lambda x: BODY_TOP(body_u(x)) - 0.006,
        DORSAL_RIM, 40, 14, edge_detail(4.0, 0.014, 10, 0.02, 0.7, pleats=8), painted=24,
        red_at=wavy(trailing_lobe_red(0.95), 2.5, 0.8),
    )


def build_anal():
    # A broad red band, as in the reference.
    return median_fin(
        "fin.anal", 0.07, body_x(MEDIAN_BASE_END_U), lambda x: BODY_BOTTOM(body_u(x)) + 0.006,
        ANAL_RIM, 48, 14, edge_detail(4.5, 0.014, 11, 0.02, 2.1, pleats=10), painted=26,
        red_at=wavy(trailing_lobe_red(0.74), 2.0, 2.4),
    )


def build_pelvics():
    """Sickles: the leading ray is longest and the trailing edge curves back up to the base."""
    fins = []
    for side, name in ((1, "fin.pelvic.L"), (-1, "fin.pelvic.R")):

        def ray(v, side=side):
            x = lerp(0.15, 0.115, v)
            root = (x, side * 0.022, BODY_BOTTOM(body_u(x)) + 0.012)
            angle = lerp(252.0, 228.0, v)
            rim = polar((root[0], root[2]), angle, lerp(0.16, 0.38, (1.0 - v) ** 1.3))
            a = math.radians(angle)
            bow = 0.03 * (1.0 - 0.5 * v)
            # About 15 degrees of splay each side, so from the front they open in a V.
            return root, (rim[0], side * 0.10, rim[2]), (bow * math.sin(a), 0.0, -bow * math.cos(a))

        # Mostly red, as in the reference.
        fins.append(fan_fin(
            name, ray, rays=10, steps=14, facing=(0.0, side, 0.0), painted=4, red_at=lambda v: 0.45
        ))
    return fins


def build_pectorals():
    """Small rounded paddles just behind the gill cover, below mid-flank, held out from the body."""
    fins = []
    u, z = 0.34, -0.07
    # Short outer rays and a bowed leading ray make an oval paddle, not a slice of pie.
    reach = smooth([(0.0, 0.05), (0.25, 0.10), (0.55, 0.12), (0.8, 0.10), (1.0, 0.05)])
    for side, name in ((1, "fin.pectoral.L"), (-1, "fin.pectoral.R")):
        hinge = (body_x(u), side * (surface_y(u, z) - 0.004), z)

        def ray(v, side=side, hinge=hinge):
            root = (hinge[0], hinge[1], hinge[2] + lerp(0.012, -0.012, v))
            angle = lerp(165.0, 250.0, v)
            rim = polar((root[0], root[2]), angle, reach(v))
            a = math.radians(angle)
            bow = 0.012 * (1.0 - smoothstep(0.0, 0.4, v))
            return root, (rim[0], hinge[1] + side * 0.07, rim[2]), (-bow * math.sin(a), 0.0, bow * math.cos(a))

        fins.append(fan_fin(
            name, ray, rays=14, steps=8, facing=(0.0, side, 0.0), origin=hinge,
            painted=10, band=tex.FIN_BAND_PECTORAL,
        ))
    return fins


# ---------------------------------------------------------------------------------------------
# Gill covers and gill membrane. The covers hinge along their front edge and swing out when the
# fish flares; the membrane (the "beard") is tucked inside the body until then.

# The rear edge bulges back above the pectoral, then sweeps down and forward almost to a point
# under the throat, where it nearly meets the front edge, so there is no corner.
GILL_FRONT_U = smooth([(0.0, 0.185), (1.0, 0.208)])  # just clear of the eye's rear edge
GILL_REAR_U = smooth([(0.0, 0.27), (0.4, 0.335), (0.75, 0.31), (1.0, 0.21)])
GILL_TOP_Z = 0.075
# The same edges as lookup tables, for the texture painter.
_GILL_B = np.linspace(0.0, 1.0, 65)
GILL_FRONT_TABLE = (_GILL_B, np.array([GILL_FRONT_U(b) for b in _GILL_B]))
GILL_REAR_TABLE = (_GILL_B, np.array([GILL_REAR_U(b) for b in _GILL_B]))


def surface_normal(u, z, side):
    """Outward direction of the body surface at (u, z) on one side, in the y-z plane."""
    top, bottom, w = body_section(u)
    mid, h = (top + bottom) / 2, (top - bottom) / 2
    ny, nz = side * surface_y(u, z) / (w * w), (z - mid) / (h * h)
    n = math.hypot(ny, nz) or 1.0
    return ny / n, nz / n


def body_normal(u, z, side):
    """The body mesh's own surface normal at (u, z) on one side, from body_point's gradient."""
    top, bottom, _ = body_section(u)
    s = min(max(z / top if z >= 0 else -z / bottom, -1.0), 1.0)
    angle = math.asin(s) if side < 0 else math.pi - math.asin(s)
    h = 1e-4
    du = np.subtract(body_point(u + h, angle), body_point(u - h, angle))
    da = np.subtract(body_point(u, angle + h), body_point(u, angle - h))
    n = np.cross(du, da)
    out = np.array((0.0, side * surface_y(u, z), z - (top + bottom) / 2))
    if n.dot(out) < 0:
        n = -n
    return n / np.linalg.norm(n)


def gill_uz(a, b):
    u = lerp(GILL_FRONT_U(b), GILL_REAR_U(b), a)
    return u, lerp(GILL_TOP_Z, 0.82 * BODY_BOTTOM(u), b)


def gill_point(a, b, side, lift):
    """Point on the gill-cover patch: a runs front edge -> rear edge, b top -> throat."""
    u, z = gill_uz(a, b)
    ny, nz = surface_normal(u, z, side)
    return (body_x(u), side * surface_y(u, z) + ny * lift, z + nz * lift)


def gill_lift(a, b):
    """How far the cover stands off the head. Only the free rear edge lifts, fading out toward
    the throat; elsewhere the cover lies a hair above the surface, so its front and top edges
    vanish into the head. (A closed shell shows those edges as a rim, and sinking them in leaves
    a crease where the surfaces cross; either reads as a stuck-on plate.)"""
    free = smoothstep(0.0, 0.5, a) * smoothstep(0.0, 0.3, b) * (1.0 - smoothstep(0.75, 1.0, b))
    return 0.0008 + 0.003 * a * a * free


def gltf_vector(v):
    """Blender (Z up) to glTF (Y up), as the exporter converts positions."""
    x, y, z = v
    return [x, z, -y]


def build_gill_covers(across=12, down=24, lip=0.005):
    """A single sheet over the head plus a lip folded in under its free rear and lower edges.
    It has no inside, so it needs double-sided rendering once it swings open.

    For the flare the code gets: the origin (on the front edge), "hinge_axis" (the front edge's
    direction in glTF axes, in the node's extras), and `_flare`, 0 along the hinge to 1 at the
    free edge, so the cover can bend open from the hinge rather than swing out like a door."""
    covers = []
    for side, name in ((1, "gill.L"), (-1, "gill.R")):
        verts, flare, hug, uvs = [], [], [], []
        for i in range(across):
            a = i / (across - 1)
            for j in range(down):
                b = j / (down - 1)
                verts.append(gill_point(a, b, side, gill_lift(a, b)))
                flare.append(smoothstep(0.0, 1.0, a))
                uvs.append(tex.rect_uv(tex.COVER_RECT, a, b))
                # Away from the free edge the cover takes the head's own normals, so it lights
                # exactly like the surface it lies on and no outline shows.
                weight = (1.0 - smoothstep(0.6, 1.0, a)) * (1.0 - smoothstep(0.85, 1.0, b))
                hug.append((body_normal(*gill_uz(a, b), side), weight))
        faces = []
        for i in range(across - 1):
            for j in range(down - 1):
                k = i * down + j
                faces.append((k, k + 1, k + down + 1, k + down))
        # Free edge: down the rear (a = 1), then forward along the bottom (b = 1). Each lip face
        # runs the shared edge opposite to the sheet face beside it, so they agree on which way
        # is out.
        edge = [((across - 1) * down + j, 1.0, j / (down - 1)) for j in range(down)]
        edge += [(i * down + down - 1, i / (across - 1), 1.0) for i in range(across - 2, -1, -1)]
        start = len(verts)
        for _, a, b in edge:
            verts.append(gill_point(a, b, side, gill_lift(a, b) - lip))
            flare.append(1.0)
            hug.append((None, 0.0))
            uvs.append(tex.rect_uv(tex.COVER_RECT, a, b))
        for k in range(len(edge) - 1):
            p, q = edge[k][0], edge[k + 1][0]
            faces.append((p, q, start + k + 1, start + k))
        # Point every face away from the head.
        p0, p1, p2 = (np.array(verts[k]) for k in faces[0][:3])
        if np.cross(p1 - p0, p2 - p0)[1] * side < 0:
            faces = [tuple(reversed(f)) for f in faces]
        hinge = gill_point(0.0, 0.4, side, 0.0)
        obj = add_mesh(name, verts, faces, {"_flare": flare}, origin=hinge)
        shade_smooth(obj)
        normals = []
        for vert, (body_n, weight) in zip(obj.data.vertices, hug):
            n = np.array(vert.normal)
            if body_n is not None:
                n = n * (1.0 - weight) + body_n * weight
            normals.append(tuple(n / np.linalg.norm(n)))
        obj.data.normals_split_custom_set_from_vertices(normals)
        assign_uvs(obj, per_vertex(uvs))
        axis = np.subtract(gill_point(0.0, 1.0, side, 0.0), gill_point(0.0, 0.0, side, 0.0))
        obj["hinge_axis"] = gltf_vector(axis / np.linalg.norm(axis))
        covers.append(obj)
    return covers


def build_gill_membrane(along=64, across=5, folds=8):
    """One ruffled strip from the top of one gill opening, under the throat, to the other side.
    It runs from under the covers to a free edge a little past them, widest under the throat
    where the beard mostly shows, and stays wholly inside the body surface until the fish
    flares. Faces point outward, and `_flare` is 0 where it is attached and 1 at the free edge,
    so the code can push it out along its normals."""
    verts, flare, uvs = [], [], []
    for i in range(along):
        s = i / (along - 1)
        side = -1 if s < 0.5 else 1
        b = min(2 * s, 2 * (1 - s))
        for j in range(across):
            w = j / (across - 1)
            u = GILL_REAR_U(b) - lerp(lerp(0.035, 0.075, b), -0.015, w)
            z = lerp(GILL_TOP_Z, BODY_BOTTOM(u), b)
            ny, nz = surface_normal(u, z, side)
            # Deep enough that the ruffle never reaches the faceted body surface.
            lift = -0.009 + 0.005 * w * w * math.sin(2 * math.pi * folds * s)
            verts.append((body_x(u), side * surface_y(u, z) + ny * lift, z + nz * lift))
            flare.append(w)
            uvs.append(tex.rect_uv(tex.MEMBRANE_RECT, s, w))
    faces = []
    for i in range(along - 1):
        for j in range(across - 1):
            k = i * across + j
            faces.append((k, k + across, k + across + 1, k + 1))
    outward = 0.0
    for f in faces:
        p0, p1, p2 = (np.array(verts[k]) for k in f[:3])
        top, bottom, _ = body_section(body_u(p0[0]))
        outward += np.cross(p1 - p0, p2 - p0).dot((0.0, p0[1], p0[2] - (top + bottom) / 2))
    if outward < 0:
        faces = [tuple(reversed(f)) for f in faces]
    throat = (body_x(0.25), 0.0, BODY_BOTTOM(0.25))
    obj = add_mesh("gill.membrane", verts, faces, {"_flare": flare}, origin=throat)
    shade_smooth(obj)
    assign_uvs(obj, per_vertex(uvs))
    return obj


# ---------------------------------------------------------------------------------------------
# Scene


def fresh_scene():
    scene = bpy.data.scenes.get(SCENE)
    if scene is None and bpy.app.background:
        # Headless there is no window to switch scenes with, and operators such as the exporter
        # run on the context's scene: build in that one, cleared of the startup file's cube,
        # camera and light (it is never saved), or the cube hides the fish in review renders.
        scene = bpy.context.scene
        scene.name = SCENE
        for obj in list(scene.objects):
            bpy.data.objects.remove(obj)
    scene = scene or bpy.data.scenes.new(SCENE)
    for obj in list(scene_collection().objects):
        mesh = obj.data if obj.type == "MESH" else None
        bpy.data.objects.remove(obj)
        if mesh is not None and mesh.users == 0:
            bpy.data.meshes.remove(mesh)
    if bpy.context.window is not None:
        bpy.context.window.scene = scene
    return scene


def fresh_material(name):
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.use_nodes = True
    mat.use_backface_culling = False
    return mat, mat.node_tree, next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")


def assign(objects, mat):
    for obj in objects:
        # Clearing the slots resets every face's slot index; the body's tail cap needs its own.
        slots = [p.material_index for p in obj.data.polygons]
        obj.data.materials.clear()
        obj.data.materials.append(mat)
        obj.data.polygons.foreach_set("material_index", slots)


def clay_materials(body_parts, fins):
    """Flat grey, for judging shape alone."""
    for name, color, alpha, objects in (
        ("clay.body", (0.30, 0.31, 0.33), 1.0, body_parts),
        ("clay.fin", (0.45, 0.46, 0.50), 0.92, fins),
    ):
        mat, _, bsdf = fresh_material(name)
        bsdf.inputs["Base Color"].default_value = (*color, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.6
        bsdf.inputs["Alpha"].default_value = alpha
        if alpha < 1.0:
            mat.surface_render_method = "BLENDED"
        assign(objects, mat)
    body_parts[0].data.materials.append(bpy.data.materials["clay.body"])  # the tail cap's slot


def image(name, pixels, color_space):
    """A packed image from a (rows bottom-up, columns, channels) array."""
    rows, cols, channels = pixels.shape
    old = bpy.data.images.get(name)
    if old is not None:
        bpy.data.images.remove(old)
    img = bpy.data.images.new(name, cols, rows, alpha=channels == 4)
    # Colour space first: changing it afterwards regenerates a generated image, wiping it.
    img.colorspace_settings.name = color_space
    rgba = pixels if channels == 4 else np.concatenate([pixels, np.ones((rows, cols, 1))], axis=-1)
    img.pixels.foreach_set(rgba.astype(np.float32).ravel())
    img.update()
    img.file_format = "PNG"
    img.pack()
    return img


def texture_node(tree, img, x, y, extension="REPEAT"):
    node = tree.nodes.new("ShaderNodeTexImage")
    node.image = img
    node.location = (x, y)
    # The exporter writes this as the glTF sampler's wrap mode.
    node.extension = extension
    return node


# Half the default specular on the fins: the full white sheen over a thin, rough membrane
# veils the blue milky and lifts the gaps in the red. Exported as KHR_materials_specular.
FIN_SPECULAR = 0.25


def halved(pixels):
    """Half the size, each pixel the mean of the four it covers."""
    rows, cols, channels = pixels.shape
    return pixels.reshape(rows // 2, 2, cols // 2, 2, channels).mean(axis=(1, 3))


def halved_normals(pixels):
    """Like `halved`, with the averaged normals brought back to unit length."""
    n = halved(pixels) * 2.0 - 1.0
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    return n * 0.5 + 0.5


def painted_materials(body_parts, fins, size=1024):
    """Metallic-roughness materials the glTF exporter maps one to one: the body atlas (colour,
    normal, roughness in G and metallic in B) for everything but the fins and the body's tail
    cap, and one translucent ray texture, alpha-blended for all fins and opaque on the cap."""
    geo = types.SimpleNamespace(**globals())
    fin = tex.fin_texture(size)
    color, normal, orm = tex.body_atlas(geo, size, fin)
    # Roughness, metal and the scales' relief carry no detail the fish shows at wallpaper size
    # (about 200 px long): at half the colour's size they save some 8 MB of GPU memory. Painted
    # at full size and reduced, so the atlas regions stay where the colour map has them.
    normal, orm = halved_normals(normal), halved(orm)
    mat, tree, bsdf = fresh_material("betta.body")
    # An atlas: clamped, so the belly seam never samples the far edge of the image.
    base = texture_node(tree, image("betta.body.color", color, "sRGB"), -700, 300, "EXTEND")
    tree.links.new(base.outputs["Color"], bsdf.inputs["Base Color"])
    surface = texture_node(tree, image("betta.body.orm", orm, "Non-Color"), -700, 0, "EXTEND")
    split = tree.nodes.new("ShaderNodeSeparateColor")
    split.location = (-400, 0)
    tree.links.new(surface.outputs["Color"], split.inputs["Color"])
    tree.links.new(split.outputs["Green"], bsdf.inputs["Roughness"])
    tree.links.new(split.outputs["Blue"], bsdf.inputs["Metallic"])
    bumps = texture_node(tree, image("betta.body.normal", normal, "Non-Color"), -700, -300, "EXTEND")
    normal_map = tree.nodes.new("ShaderNodeNormalMap")
    normal_map.location = (-400, -300)
    tree.links.new(bumps.outputs["Color"], normal_map.inputs["Color"])
    tree.links.new(normal_map.outputs["Normal"], bsdf.inputs["Normal"])
    assign(body_parts, mat)

    fin_image = image("betta.fin.color", fin, "sRGB")
    # The body's tail cap (material slot 1, see build_body): the fin texture at the caudal's UVs,
    # opaque, finished like the fins.
    mat, tree, bsdf = fresh_material("betta.fin.root")
    rays = texture_node(tree, fin_image, -500, 200)
    tree.links.new(rays.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.75
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Specular IOR Level"].default_value = FIN_SPECULAR
    body_parts[0].data.materials.append(mat)

    mat, tree, bsdf = fresh_material("betta.fin")
    rays = texture_node(tree, fin_image, -500, 200)
    tree.links.new(rays.outputs["Color"], bsdf.inputs["Base Color"])
    tree.links.new(rays.outputs["Alpha"], bsdf.inputs["Alpha"])
    # Rough enough that a broad white highlight doesn't wash the blue out to pastel.
    bsdf.inputs["Roughness"].default_value = 0.75
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Specular IOR Level"].default_value = FIN_SPECULAR
    mat.surface_render_method = "BLENDED"
    assign(fins, mat)


def build(clay=False):
    fresh_scene()
    body = build_body()
    head = [*build_eyes(), *build_gill_covers(), build_gill_membrane()]
    fins = [build_caudal(), build_dorsal(), build_anal(), *build_pelvics(), *build_pectorals()]
    if clay:
        clay_materials([body, *head], fins)
    else:
        painted_materials([body, *head], fins)
    return body, head, fins


def report():
    total = {"body": 0, "fins": 0}
    for obj in scene_collection().objects:
        if obj.type != "MESH":
            continue
        tris = sum(len(p.vertices) - 2 for p in obj.data.polygons)
        total["fins" if obj.name.startswith("fin.") else "body"] += tris
        print(f"{obj.name}: {tris} tris")
    print(f"body parts {total['body']} tris (limit 10000), fins {total['fins']} tris (limit 8000)")


def export(path):
    """Writes the fish alone as .glb, with its custom POINT attributes (`_fin`, `_flare`) and
    object extras (`hinge_axis`); the scene's dev cameras, lights and reference stay out.
    Returns the file size in bytes."""
    scene = bpy.data.scenes[SCENE]
    # The exporter works on the context's scene and view layer. Overriding those alone, from a
    # timer with no window, crashed Blender 5.2 in depsgraph evaluation; borrow a window that
    # shows the scene instead. Headless, fresh_scene built the fish in the context's scene.
    override = {}
    if bpy.context.scene != scene:
        window = next((w for w in bpy.context.window_manager.windows if w.scene == scene), None)
        if window is None:
            raise RuntimeError(f"no window shows the {SCENE} scene")
        override = {"window": window}
    with bpy.context.temp_override(**override):
        layer = bpy.context.view_layer
    fish = set(scene_collection().objects)
    options = dict(
        filepath=os.path.abspath(path),
        export_format="GLB",
        use_selection=True,
        export_attributes=True,
        export_extras=True,
        export_normals=True,
        # The wallpaper's deform shader bends normals but not tangents; three.js derives the
        # tangent frame per pixel instead.
        export_tangents=False,
        export_texcoords=True,
        export_materials="EXPORT",
        export_yup=True,
        export_cameras=False,
        export_lights=False,
        export_animations=False,
    )
    # Option names move between Blender versions. A silently dropped `export_attributes` would
    # lose the fin weights, so a missing one is an error.
    known = bpy.ops.export_scene.gltf.get_rna_type().properties.keys()
    missing = [k for k in options if k not in known]
    if missing:
        raise RuntimeError(f"this glTF exporter has no {missing}")
    selected = {o for o in scene.objects if o.select_get(view_layer=layer)}
    for o in scene.objects:
        o.select_set(o in fish, view_layer=layer)
    try:
        with bpy.context.temp_override(**override):
            bpy.ops.export_scene.gltf(**options)
    finally:
        for o in scene.objects:
            o.select_set(o in selected, view_layer=layer)
    return os.path.getsize(options["filepath"])


def main(argv):
    build()
    report()
    if "--out" in argv:
        path = argv[argv.index("--out") + 1]
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        print(f"{path}: {export(path) / 1e6:.2f} MB (limit 4 MB)")


if __name__ == "__main__":
    main(sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else [])
