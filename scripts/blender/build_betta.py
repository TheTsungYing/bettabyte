"""Builds the BettaByte fish model described in docs/fish-model-spec.md.

Headless:
    blender --background --factory-startup --python scripts/blender/build_betta.py -- --out assets/fish/betta.glb
Inside a running Blender, exec this file: it rebuilds the fish in its own "BettaByte" scene and
leaves every other scene alone.

Blender axes: head +X, back +Z, the fish's right side -Y (glTF export turns this into the spec's
+X / +Y / +Z). One unit is the body length; the snout is at x = +0.4, the caudal peduncle ends at
x = -0.6.
"""

import math
import sys

import bpy
import numpy as np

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
    (0.000, 0.020), (0.015, 0.040), (0.040, 0.061), (0.080, 0.085), (0.130, 0.113),
    (0.200, 0.145), (0.280, 0.172), (0.360, 0.190), (0.440, 0.198), (0.520, 0.196),
    (0.600, 0.191), (0.680, 0.183), (0.760, 0.172), (0.840, 0.158), (0.910, 0.144),
    (0.960, 0.133), (1.000, 0.124),
])
BODY_BOTTOM = smooth([
    (0.000, 0.004), (0.015, -0.018), (0.040, -0.043), (0.080, -0.075), (0.130, -0.108),
    (0.200, -0.140), (0.280, -0.165), (0.360, -0.180), (0.440, -0.183), (0.520, -0.174),
    (0.600, -0.162), (0.680, -0.150), (0.760, -0.137), (0.840, -0.124), (0.910, -0.113),
    (0.960, -0.105), (1.000, -0.098),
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


# Past u = 1 the body runs on over the caudal base, thinning to almost nothing so it melts into
# the fin plane; seen from the side, the scales end on a backward curve, as on the real fish,
# instead of a vertical cut or a rounded stump.
BODY_TAIL = 0.045


# The snout is a rounded, blunt cap rather than a cone, with its tip set high: betta mouths are
# superior, opening at the top of the snout.
NOSE = 0.04
NOSE_TIP_Z = 0.018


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
    s = math.sqrt(max(1.0 - t * t, 0.0))
    top, bottom, w = BODY_TOP(1.0), BODY_BOTTOM(1.0), BODY_HALF_WIDTH(1.0)
    mid = (top + bottom) / 2
    # Smoothstep keeps the flank tangent where the cap begins, so no crease rings the peduncle.
    thin = t * t * (3.0 - 2.0 * t)
    return mid + (top - mid) * s, mid + (bottom - mid) * s, w * (1.0 - thin) + 0.002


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


# ---------------------------------------------------------------------------------------------
# Body


# The mouth line is painted, not carved: at this mesh density a groove only renders as a smudge.
def build_body(rings=66, cap_rings=8, around=44):
    verts = [(SNOUT_X, 0.0, NOSE_TIP_Z)]
    # Denser rings at the head, where the shape changes fastest; the cap rings are spaced
    # evenly around its curve.
    us = [((i + 1) / rings) ** 1.35 for i in range(rings)]
    us += [1.0 + BODY_TAIL * math.sin(0.5 * math.pi * (k + 1) / (cap_rings + 1)) for k in range(cap_rings)]
    rings = len(us)
    for u in us:
        for k in range(around):
            verts.append(body_point(u, 2 * math.pi * k / around))
    tail = len(verts)
    top, bottom, _ = body_section(1.0)
    verts.append((body_x(1.0 + BODY_TAIL), 0.0, (top + bottom) / 2))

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
    return obj


def build_eyes(radius=0.040, u=0.115, lift=0.028, bulge=0.3, depth=0.7):
    """Eyes sit on the actual head surface and stand out `bulge` of their radius; `depth`
    flattens them side to side so they don't read as frog eyes."""
    import bmesh
    from mathutils import Matrix

    eyes = []
    surface = surface_y(u, lift)
    for side, name in ((1, "eye.L"), (-1, "eye.R")):
        center = (body_x(u), side * (surface + bulge * radius - depth * radius), lift)
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=16, v_segments=10, radius=radius)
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
        eyes.append(obj)
    return eyes


# ---------------------------------------------------------------------------------------------
# Fins: fans of rays. `ray(v)` returns (root, rim) for v in 0..1 across the fin base; each ray is
# split into `steps` segments. `_fin` is 0 at the root and 1 at the rim (see the model spec). A
# fin may be several fans in one object (the two lobes of a double tail).


def fan_fin(name, ray, rays, steps, facing=(0.0, -1.0, 0.0), origin=(0.0, 0.0, 0.0)):
    return multi_fan_fin(name, [(ray, rays)], steps, facing, origin)


def edge_detail(waves, sway, scallops, scallop, phase=0.0):
    """Static rim relief for a median fin: the membrane sways side to side in `waves` gentle
    folds that grow toward the rim, and the rim bulges into `scallops` small lobes between ray
    bundles. Returns v -> (rim length factor, sideways offset at the rim)."""

    def detail(v):
        length = 1.0 + scallop * (abs(math.sin(math.pi * scallops * v + phase)) - 0.64)
        side = sway * (
            0.75 * math.sin(2 * math.pi * waves * v + phase)
            + 0.25 * math.sin(2 * math.pi * 2.37 * waves * v + 2.0 * phase)
        )
        return length, (0.0, side, 0.0)

    return detail


def multi_fan_fin(name, fans, steps, facing=(0.0, -1.0, 0.0), origin=(0.0, 0.0, 0.0)):
    verts, weights, faces = [], [], []
    for ray, rays, *detail in fans:
        detail = detail[0] if detail else None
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
                weights.append(t)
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
    return obj


def polar(origin, angle_deg, length, y=0.0):
    a = math.radians(angle_deg)
    return (origin[0] + length * math.cos(a), y, origin[1] + length * math.sin(a))


def lerp(a, b, t):
    return a + (b - a) * t


CAUDAL_RADIUS = 0.60
CAUDAL_ROOT_U = 0.985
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
        length = CAUDAL_RADIUS * (1.0 - 0.2 * math.exp(-((w / 0.1) ** 2)))
        length *= 1.0 - 0.3 * smoothstep(0.55, 1.0, w)
        a = math.radians(angle)
        forward = (math.sin(a), 0.0, -math.cos(a)) if upper else (-math.sin(a), 0.0, math.cos(a))
        bow = CAUDAL_EDGE_BOW * math.exp(-((w / 0.15) ** 2))
        return root, polar((root[0], root[2]), angle, length), tuple(bow * f for f in forward)

    return ray


def build_caudal():
    return multi_fan_fin(
        "fin.caudal",
        [
            (caudal_lobe(True), 40, edge_detail(3.5, 0.016, 9, 0.025, 0.0)),
            (caudal_lobe(False), 40, edge_detail(3.5, 0.016, 9, 0.025, 1.3)),
        ],
        steps=16,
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


def median_fin(name, base_x0, base_x1, base_z, rim_points, rays, steps, detail):
    rim = curve(rim_points)

    def ray(v):
        x = lerp(base_x0, base_x1, v)
        rx, rz = rim(v)
        return (x, 0.0, base_z(x)), (rx, 0.0, rz)

    return multi_fan_fin(name, [(ray, rays, detail)], steps)


# Rims traced from the reference photo, front to back. Dorsal and anal are near mirror images in
# a double tail: raked leading edges, the highest (lowest) point over the rear body, and a rounded
# trailing lobe that overhangs the caudal and curls back toward the peduncle, so their back edges
# are curves rather than a last ray cutting across the tail.
DORSAL_RIM = [
    (0.02, 0.25), (-0.08, 0.37), (-0.20, 0.47), (-0.32, 0.555), (-0.45, 0.61), (-0.58, 0.64),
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
    return median_fin(
        "fin.dorsal", 0.04, body_x(MEDIAN_BASE_END_U), lambda x: BODY_TOP(body_u(x)) - 0.006,
        DORSAL_RIM, 48, 14, edge_detail(4.0, 0.014, 10, 0.02, 0.7),
    )


def build_anal():
    return median_fin(
        "fin.anal", 0.07, body_x(MEDIAN_BASE_END_U), lambda x: BODY_BOTTOM(body_u(x)) + 0.006,
        ANAL_RIM, 48, 14, edge_detail(4.5, 0.014, 11, 0.02, 2.1),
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

        fins.append(fan_fin(name, ray, rays=10, steps=14, facing=(0.0, side, 0.0)))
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

        fins.append(fan_fin(name, ray, rays=14, steps=8, facing=(0.0, side, 0.0), origin=hinge))
    return fins


# ---------------------------------------------------------------------------------------------
# Gill covers and gill membrane. The covers hinge along their front edge and swing out when the
# fish flares; the membrane (the "beard") is tucked inside the body until then.

# The rear edge bulges back above the pectoral, then sweeps down and forward almost to a point
# under the throat, where it nearly meets the front edge, so there is no corner.
GILL_FRONT_U = smooth([(0.0, 0.165), (1.0, 0.20)])
GILL_REAR_U = smooth([(0.0, 0.27), (0.4, 0.335), (0.75, 0.31), (1.0, 0.21)])
GILL_TOP_Z = 0.075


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
    return 0.0008 + 0.0055 * a * a * free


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
        verts, flare, hug = [], [], []
        for i in range(across):
            a = i / (across - 1)
            for j in range(down):
                b = j / (down - 1)
                verts.append(gill_point(a, b, side, gill_lift(a, b)))
                flare.append(smoothstep(0.0, 1.0, a))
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
    verts, flare = [], []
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
    return obj


# ---------------------------------------------------------------------------------------------
# Scene


def fresh_scene():
    scene = bpy.data.scenes.get(SCENE) or bpy.data.scenes.new(SCENE)
    for obj in list(scene_collection().objects):
        mesh = obj.data if obj.type == "MESH" else None
        bpy.data.objects.remove(obj)
        if mesh is not None and mesh.users == 0:
            bpy.data.meshes.remove(mesh)
    if bpy.context.window is not None:
        bpy.context.window.scene = scene
    return scene


def grey_materials(body_parts, fins, membranes):
    def material(name, color, alpha):
        mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
        mat.use_nodes = True
        bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
        bsdf.inputs["Base Color"].default_value = (*color, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.6
        bsdf.inputs["Alpha"].default_value = alpha
        mat.diffuse_color = (*color, alpha)
        mat.use_backface_culling = False
        if alpha < 1.0 and hasattr(mat, "surface_render_method"):
            mat.surface_render_method = "BLENDED"
        return mat

    groups = (
        (body_parts, material("clay.body", (0.30, 0.31, 0.33), 1.0)),
        (fins, material("clay.fin", (0.45, 0.46, 0.50), 0.92)),
        (membranes, material("clay.gill", (0.40, 0.16, 0.16), 1.0)),
    )
    for objects, mat in groups:
        for obj in objects:
            obj.data.materials.clear()
            obj.data.materials.append(mat)


def build():
    fresh_scene()
    body = build_body()
    head = [*build_eyes(), *build_gill_covers()]
    membrane = build_gill_membrane()
    fins = [build_caudal(), build_dorsal(), build_anal(), *build_pelvics(), *build_pectorals()]
    grey_materials([body, *head], fins, [membrane])
    return body, head, membrane, fins


def report():
    total = {"body": 0, "fins": 0}
    for obj in scene_collection().objects:
        if obj.type != "MESH":
            continue
        tris = sum(len(p.vertices) - 2 for p in obj.data.polygons)
        total["fins" if obj.name.startswith("fin.") else "body"] += tris
        print(f"{obj.name}: {tris} tris")
    print(f"body parts {total['body']} tris (limit 10000), fins {total['fins']} tris (limit 8000)")


def main(argv):
    build()
    report()
    if "--out" in argv:
        raise SystemExit("export arrives with the materials checkpoint")


if __name__ == "__main__":
    main(sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else [])
