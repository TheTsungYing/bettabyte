"""Builds the BettaByte decor parts described in docs/decor-model-spec.md: Anubias leaves, a
rhizome and the hammock's suction cup. The wallpaper places them from the sim's layout at run
time (src/render/decor-layout.ts), so nothing here knows where a leaf goes.

Headless:
    blender --background --factory-startup --python scripts/blender/build_decor.py -- --out assets/decor/decor.glb
Inside a running Blender, exec this file: it rebuilds the parts in its own "BettaByteDecor" scene
and leaves every other scene alone. `--clay` (or build(clay=True)) gives flat grey materials, for
judging shape alone.

Blender axes: a leaf grows along +X with its upper side +Z and its width along Y; the glTF export
turns +Z up into +Y up, giving the spec's axes. Leaves are one blade length long; the driftwood,
the rhizome laid on it and the cup are in body lengths. Every part sits at the origin, unrotated, so its
extras are in its own frame. Textures are painted by decor_textures.py, next to this file.
"""

import importlib
import math
import os
import sys

import bpy
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.dont_write_bytecode = True  # keep __pycache__ out of the repo
import build_betta as betta  # noqa: E402  (shared helpers: profiles, images, materials)
import decor_textures as tex  # noqa: E402

importlib.reload(betta)  # a live Blender keeps modules between runs
importlib.reload(tex)

SCENE = "BettaByteDecor"
DECOR = "decor"

smooth = betta.smooth


def smoothstep(a, b, x):
    return betta.smoothstep(a, b, x)


def gltf(v):
    """Blender (x, y, z) to glTF (x, z, -y), for extras the wallpaper reads."""
    x, y, z = v
    return [round(x, 6), round(z, 6), round(-y, 6)]


# ---------------------------------------------------------------------------------------------
# Leaves


# Across the blade: -1 and +1 are the margins. Denser near the margins, where the blade curls.
ACROSS = (-1.0, -0.88, -0.62, -0.3, 0.0, 0.3, 0.62, 0.88, 1.0)
K = len(ACROSS) - 1
RING = 2 * (K + 1)  # upper side margin to margin, then the underside back
BLADE_RINGS = 18
LAST_RING = 0.985  # the tip closes to a point past this
STUB_SEGMENTS = 6  # rings along the stub; fewer and its round end shows facets

# Outlines: half-width along the blade, 1 at the widest. Anubias barteri blades are ovate to
# elliptic with a rounded base and a short, blunt point; the base narrows into the petiole.
OUTLINE_BROAD = smooth([
    (0.0, 0.06), (0.03, 0.42), (0.08, 0.68), (0.16, 0.86), (0.28, 0.97), (0.40, 1.0),
    (0.52, 0.97), (0.64, 0.88), (0.76, 0.72), (0.86, 0.52), (0.93, 0.32), (0.975, 0.14), (1.0, 0.0),
])
OUTLINE_OVATE = smooth([
    (0.0, 0.06), (0.03, 0.36), (0.08, 0.60), (0.16, 0.80), (0.28, 0.94), (0.42, 1.0),
    (0.56, 0.96), (0.68, 0.86), (0.80, 0.68), (0.89, 0.46), (0.95, 0.26), (0.985, 0.10), (1.0, 0.0),
])
# The hammock leaf: ovate, but its base narrows into the stalk in a wedge; blunt, it reads as
# glued on.
OUTLINE_HAMMOCK = smooth([
    (0.0, 0.06), (0.03, 0.24), (0.08, 0.42), (0.16, 0.66), (0.28, 0.94), (0.42, 1.0),
    (0.56, 0.96), (0.68, 0.86), (0.80, 0.68), (0.89, 0.46), (0.95, 0.26), (0.985, 0.10), (1.0, 0.0),
])
OUTLINE_NARROW = smooth([
    (0.0, 0.06), (0.03, 0.30), (0.08, 0.52), (0.17, 0.76), (0.30, 0.93), (0.45, 1.0),
    (0.60, 0.96), (0.72, 0.84), (0.83, 0.64), (0.91, 0.42), (0.96, 0.22), (0.99, 0.07), (1.0, 0.0),
])

# Thickness (blade lengths): leathery, thickest along the midrib near the base.
THICK_EDGE = 0.003
THICK_BASE = 0.018
THICK_TIP = 0.006
# The midrib stands out under the blade.
RIB = 0.010
PUCKER = 0.004

# Plant leaves: the stub leaves the blade base backward and down, toward the rhizome below.
PLANT_STUB = (-0.0658, 0.0, -0.0239)  # 0.07 long, 20 degrees down: steeper reads as a broken joint
PLANT_STUB_RADIUS = 0.022
# The hammock leaf hangs below its cup: the stub rises from the blade base.
HAMMOCK_STUB = (-0.035, 0.0, 0.04)
HAMMOCK_STUB_RADIUS = 0.02


class LeafShape:
    """One leaf part: outline, how the blade bends, and its petiole stub."""

    def __init__(self, width, outline, fold=0.14, droop=0.18, arch=0.018, tip_droop=0.02,
                 waves=3.0, wave=0.007, stub=PLANT_STUB, stub_radius=PLANT_STUB_RADIUS,
                 lopsided=1.0, bend=0.0, twist=0.0, ragged=0.02, seed=0, stub_drop=0.0,
                 heel=None, heel_len=0.3, tip_from=0.6, base_fold=0.0, base_len=0.2,
                 rings=BLADE_RINGS, rib=RIB, base_keel=0.0, keel_len=0.25, droop_taper=0.0):
        self.width = width
        self.outline = outline
        # Halves rise from the sunken midrib (slope), then curl down toward the margin.
        self.fold = fold
        # Near the base the halves rise more steeply, `base_fold` more at the base fading out by
        # `base_len`: the petiole opens into a channel there, not a thin wedge out of a tube.
        self.base_fold = base_fold
        self.base_len = base_len
        # Rings along the blade: a blade that bends along its length needs more to stay smooth.
        self.rings = rings
        # How far the midrib stands out under the blade at its base.
        self.rib_depth = rib
        # ...and how much more at the base, fading out by `keel_len`: the petiole runs on under the
        # blade as its midrib instead of opening into a hollow.
        self.base_keel = base_keel
        self.keel_len = keel_len
        self.droop = droop
        # Margins curl down less toward the base by this share (none at the base's end, full at
        # the tip): curled evenly all along, a blade reads as a swollen tongue.
        self.droop_taper = droop_taper
        # Along the blade: a low arch, the tip dipping a little. Kept within 0.03 of y = 0 on the
        # midrib (spec: the fish lies 0.22 BL above the blade).
        self.arch = arch
        self.tip_droop = tip_droop
        # Or, for a blade held out level (heel set): it climbs `heel` from the petiole over its
        # first `heel_len`, runs level, and past `tip_from` its tip bends down by `tip_droop`, as a
        # real leaf's does under its own weight.
        self.heel = heel
        self.heel_len = heel_len
        self.tip_from = tip_from
        # Gentle undulation of the margin: waves along each side, amplitude at the margin.
        self.waves = waves
        self.wave = wave
        self.stub = stub
        self.stub_radius = stub_radius
        # How far (blade lengths) the stub dips just behind the blade's base before turning toward
        # its end: a stub that curls round to the blade's side must pass under the blade.
        self.stub_drop = stub_drop
        # No real leaf is a clean, mirrored oval: one half is wider, the midrib curves a little to
        # one side, the blade twists toward its tip and the outline wanders.
        self.lopsided = lopsided
        self.bend = bend
        self.twist = twist
        self.ragged = ragged
        self.seed = seed

    def half(self, s, a=1.0):
        side = self.lopsided if a >= 0 else 2.0 - self.lopsided
        k = 1.7 + 0.9 * self.seed + (0.0 if a >= 0 else 2.3)
        wander = 1 + self.ragged * (math.sin(11 * s + k) + 0.5 * math.sin(23 * s + 2 * k)) * math.sin(math.pi * s)
        return self.width / 2 * self.outline(s) * side * wander

    def profile(self, s):
        """Height of the midrib along the blade."""
        if self.heel is None:
            return self.arch * math.sin(math.pi * s) - self.tip_droop * s ** 3
        rise = 1 - (1 - min(max(s, 0.0), self.heel_len) / self.heel_len) ** 2
        fall = max(0.0, (s - self.tip_from) / (1 - self.tip_from)) ** 2
        return self.heel * rise - self.tip_droop * fall

    def midline(self, s, a):
        h = self.half(s, a)
        # The two margins undulate at their own pace.
        side = 0.0 if a < 0 else 1.7 + self.seed
        waves = self.waves * (1.0 if a < 0 else 1.18)
        wave = self.wave * abs(a) ** 3 * math.sin(2 * math.pi * waves * s + side)
        wave *= math.sin(math.pi * s) ** 0.8
        # Leathery blades are quilted a little between their side veins.
        quilt = PUCKER * abs(a) ** 0.6 * math.sin(2 * math.pi * 7 * s - 2.5 * abs(a) + self.seed)
        quilt *= math.sin(math.pi * s) * (1 - abs(a) ** 4)
        return (
            self.profile(s)
            + (self.fold + self.base_fold * max(0.0, 1 - s / self.base_len) ** 2) * abs(a) * h
            - self.droop * (1 - self.droop_taper * (1 - s)) * abs(a) ** 2.5 * h + wave + quilt
        )

    def thickness(self, s, a):
        middle = THICK_BASE + (THICK_TIP - THICK_BASE) * s
        return THICK_EDGE + (middle - THICK_EDGE) * (1 - a * a)

    def rib(self, s, a):
        keel = self.rib_depth * (1 - 0.85 * s) + self.base_keel * max(0.0, 1 - s / self.keel_len) ** 2
        return keel * max(0.0, 1 - abs(a) / 0.3)

    def ring(self, s):
        """Cross-section at s: upper side from margin to margin, then the underside back."""
        top = []
        bottom = []
        for a in ACROSS:
            y = a * self.half(s, a)
            z = self.midline(s, a)
            t = self.thickness(s, a)
            top.append((y, z + t / 2))
            bottom.append((y, z - t / 2 - self.rib(s, a)))
        # Twist about the midrib, then bend the midrib sideways.
        angle = self.twist * s**1.5
        c, n = math.cos(angle), math.sin(angle)
        centre = self.midline(s, 0.0)
        offset = self.bend * math.sin(math.pi * s)
        return [
            (s, offset + c * y - n * (z - centre), centre + n * y + c * (z - centre))
            for y, z in top + bottom[::-1]
        ]


# Blades a fish lies on: no deep fold along the midrib (a fold reads as staged on a bed), but a
# real leaf's side view instead of a plank: rising steeply from the petiole, level under the fish,
# the tip bending well down and twisting its upper side toward the viewer, the margins curving
# down, and a midrib that stands out underneath, as it does on a real Anubias seen from below.
PERCH_FLAT = dict(fold=0.06, droop=0.20, lopsided=1.09, bend=0.015, twist=0.22, ragged=0.03, seed=0,
                  heel=0.05, heel_len=0.5, tip_droop=0.20, tip_from=0.5, base_fold=0.15,
                  base_len=0.2, rings=26, rib=0.010, wave=0.007, waves=3.5, droop_taper=0.5)
# The plain perch stub runs straight along its 20-degree chord to the blade's base.
PERCH_STUB_DROP = 0.0085

LEAVES = {
    "leaf.a": LeafShape(0.60, OUTLINE_BROAD, lopsided=1.09, bend=0.035, twist=0.16, ragged=0.03,
                        seed=0),
    # The leaves a fish lies on: leaf.a's outline, held out nearly flat (a strong fold, curled
    # margins and a twist read as staged on a level bed), on its plain stub or on one turned to
    # one side.
    # For leaves pointing right (+X in the tank); leaf.perch.left for those pointing left: the
    # opposite twist turns their tips' upper sides to the viewer too.
    "leaf.perch": LeafShape(0.60, OUTLINE_BROAD, stub_drop=PERCH_STUB_DROP, **PERCH_FLAT),
    # The three differ in how far their tips bend down: leaf.perch as PERCH_FLAT, .left less,
    # .droop (pointing left too) more.
    "leaf.perch.left": LeafShape(0.60, OUTLINE_BROAD, stub_drop=PERCH_STUB_DROP,
                                 **{**PERCH_FLAT, "twist": -0.22, "tip_droop": 0.16}),
    "leaf.perch.droop": LeafShape(0.60, OUTLINE_BROAD, stub_drop=PERCH_STUB_DROP,
                                  **{**PERCH_FLAT, "twist": -0.22, "tip_droop": 0.28}),
    "leaf.b": LeafShape(0.54, OUTLINE_OVATE, waves=3.5, lopsided=0.91, bend=-0.045, twist=-0.2,
                        ragged=0.03, seed=1),
    "leaf.c": LeafShape(0.46, OUTLINE_NARROW, waves=4.0, wave=0.006, lopsided=1.1, bend=0.05,
                        twist=0.24, ragged=0.03, seed=2),
    # A young leaf: still folded along the midrib, flatter along its length.
    "leaf.d": LeafShape(0.48, OUTLINE_NARROW, fold=0.55, droop=0.05, arch=0.010,
                        tip_droop=0.01, wave=0.004, stub_radius=0.02, lopsided=1.04, bend=0.02,
                        twist=0.22, seed=3),
    # A fish bed too: level under the fish, its base lifting toward the cup it hangs from, its
    # tip bending down.
    "leaf.hammock": LeafShape(0.54, OUTLINE_HAMMOCK, waves=3.5, stub=HAMMOCK_STUB,
                              stub_radius=HAMMOCK_STUB_RADIUS, lopsided=1.05, fold=0.06,
                              droop=0.14, bend=0.015, twist=0.04, seed=4, heel=-0.015,
                              heel_len=0.45, tip_droop=0.18, tip_from=0.45, base_fold=0.25,
                              base_len=0.2, rings=26),
}

# Atlas regions in Blender UVs (v up); the spec gives them in glTF UVs (v down), v_b = 1 - v.
U_BLADE = (0.008, 0.992)
V_TOP_MID, V_TOP_HALF = 1 - 0.31, 0.298
V_UNDER_MID, V_UNDER_HALF = 1 - 0.71, 0.082
PETIOLE_U = tex.PETIOLE_U
RHIZOME_U = tex.RHIZOME_U
ROOT_U = tex.ROOT_U


def blade_uv(s, a, underside):
    u = U_BLADE[0] + (U_BLADE[1] - U_BLADE[0]) * s
    if underside:
        return (u, V_UNDER_MID + a * V_UNDER_HALF)
    return (u, V_TOP_MID + a * V_TOP_HALF)


def stem_uv(t, around, u_range=PETIOLE_U, v_range=tex.PETIOLE_V):
    """A tube's atlas point: `t` along `u_range`, `around` along `v_range` (glTF v, as
    decor_textures paints them, so `around` here is `around` there)."""
    return (u_range[0] + (u_range[1] - u_range[0]) * t, 1 - (v_range[0] + (v_range[1] - v_range[0]) * around))


def bezier(p, t):
    s = 1 - t
    return tuple(s**3 * a + 3 * s * s * t * b + 3 * s * t * t * c + t**3 * d for a, b, c, d in zip(*p))


def bezier_tangent(p, t):
    s = 1 - t
    d = tuple(
        3 * s * s * (b - a) + 6 * s * t * (c - b) + 3 * t * t * (d_ - c) for a, b, c, d_ in zip(*p)
    )
    n = math.sqrt(sum(x * x for x in d)) or 1.0
    return tuple(x / n for x in d)


def normalize(v):
    n = math.sqrt(sum(x * x for x in v)) or 1.0
    return tuple(x / n for x in v)


def cross(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def dot(a, b):
    return sum(x * y for x, y in zip(a, b))


def stub_rings(shape, blade_base_ring):
    """Rings from the stub's end (a circle) to the blade's base (its flat cross-section), along a
    curve that leaves the blade straight back and arrives at the end along the end-to-base line,
    the direction the wallpaper's stems come in. Rotation-minimizing, so the stub never twists."""
    end = shape.stub
    length = math.sqrt(dot(end, end))
    chord = normalize(tuple(-x for x in end))
    path = (end, tuple(e + c * length / 3 for e, c in zip(end, chord)), (-length / 3, 0.0, -shape.stub_drop),
            (0.0, 0.0, 0.0))
    # Frames from the blade end (tangent +X, side +Y, up +Z) back toward the stub's end.
    frames = {}
    up = (0.0, 0.0, 1.0)
    for k in range(STUB_SEGMENTS, -1, -1):
        t = k / STUB_SEGMENTS
        tangent = bezier_tangent(path, t)
        up = normalize(tuple(u - tangent[i] * dot(up, tangent) for i, u in enumerate(up)))
        frames[k] = (bezier(path, t), tangent, cross(up, tangent), up)
    delta = 0.12
    rings = []
    for k in range(STUB_SEGMENTS):
        t = k / STUB_SEGMENTS
        centre, _, side, up = frames[k]
        blend = smoothstep(0.35, 1.0, t)
        ring = []
        for j in range(RING):
            if j <= K:
                a = ACROSS[j]
                angle = math.pi / 2 - (math.pi / 2 - delta) * a
            else:
                a = ACROSS[RING - 1 - j]
                angle = -math.pi / 2 + (math.pi / 2 - delta) * a
            circle = tuple(
                centre[i] + shape.stub_radius * (math.cos(angle) * side[i] + math.sin(angle) * up[i])
                for i in range(3)
            )
            flat = blade_base_ring[j]
            ring.append(tuple(circle[i] + (flat[i] - circle[i]) * blend for i in range(3)))
        rings.append(ring)
    return rings


def build_leaf(name, shape):
    """A closed, slightly thick blade with its petiole stub, as one loft: the stub's end cap, the
    stub, the blade's rings, then the tip. UVs per face corner (upper side, underside, rim and
    stub take different parts of the atlas); `_sway` is 0 at the blade base and on the stub, 1 at
    the tip."""
    steps = [LAST_RING * (1 - math.cos(math.pi * i / (shape.rings - 1))) / 2 for i in range(shape.rings)]
    blade = [shape.ring(s) for s in steps]
    stub = stub_rings(shape, blade[0])
    rings = stub + blade
    ring_s = [0.0] * len(stub) + steps
    is_stub = [True] * len(stub) + [False] * len(blade)

    verts = []
    sway = []
    for ring, s in zip(rings, ring_s):
        verts.extend(ring)
        sway.extend([s] * RING)
    cap = len(verts)
    verts.append(shape.stub)
    sway.append(0.0)
    # The end cap's own copy of the stub's end ring: sharing it, smooth shading bends the tube's
    # last ring toward the cap, and it shows as a collar where the stem joins.
    cap_ring = len(verts)
    verts.extend(rings[0])
    sway.extend([0.0] * RING)
    tip = len(verts)
    verts.append((1.0, 0.0, shape.midline(1.0, 0.0)))
    sway.append(1.0)

    def at(i, j):
        return i * RING + j % RING

    def side_of(j):
        """(a, underside) of ring index j."""
        if j <= K:
            return ACROSS[j], False
        return ACROSS[RING - 1 - j], True

    faces = []
    uvs = []
    for i in range(len(rings) - 1):
        stub_face = is_stub[i]
        t0 = i / STUB_SEGMENTS
        t1 = (i + 1) / STUB_SEGMENTS
        for j in range(RING):
            j1 = (j + 1) % RING
            faces.append((at(i, j), at(i + 1, j), at(i + 1, j1), at(i, j1)))
            if stub_face:
                # The stub's end (t = 0) meets the wallpaper's stem; its colour runs into the blade's.
                around0, around1 = j / RING, (j + 1) / RING
                uvs.append([
                    stem_uv(0.85 + 0.15 * t0, around0), stem_uv(0.85 + 0.15 * t1, around0),
                    stem_uv(0.85 + 0.15 * t1, around1), stem_uv(0.85 + 0.15 * t0, around1),
                ])
                continue
            a0, under0 = side_of(j)
            a1, under1 = side_of(j1)
            rim = under0 != under1
            u0 = blade_uv(ring_s[i], a0, under0 and not rim)
            u1 = blade_uv(ring_s[i], a1, under1 and not rim)
            v0 = blade_uv(ring_s[i + 1], a0, under0 and not rim)
            v1 = blade_uv(ring_s[i + 1], a1, under1 and not rim)
            uvs.append([u0, v0, v1, u1])
    last = len(rings) - 1
    for j in range(RING):
        j1 = (j + 1) % RING
        a0, under0 = side_of(j)
        a1, under1 = side_of(j1)
        rim = under0 != under1
        faces.append((at(last, j), tip, at(last, j1)))
        uvs.append([
            blade_uv(ring_s[last], a0, under0 and not rim),
            blade_uv(1.0, 0.0, under0 and not rim),
            blade_uv(ring_s[last], a1, under1 and not rim),
        ])
        faces.append((cap, cap_ring + j, cap_ring + j1))
        uvs.append([stem_uv(0.85, 0.5), stem_uv(0.85, j / RING), stem_uv(0.85, (j + 1) / RING)])

    obj = add_mesh(name, verts, faces, uvs, {"_sway": sway})
    obj["width"] = shape.width
    obj["petiole_end"] = gltf(shape.stub)
    obj["petiole_radius"] = shape.stub_radius
    return obj


# ---------------------------------------------------------------------------------------------
# Driftwood and rhizome
#
# The plant grows on a small piece of driftwood standing on the sand, as Anubias usually does in a
# betta tank: the rhizome creeps up the wood, roots gripping it, so leaves high up need only short
# petioles. Both parts are in body lengths, the origin on the sand under the plant's root; they
# are laid out here in three.js axes (x, up, toward the glass) and turned into Blender's at the
# end. The wood stays inside the plant's obstacle (src/sim/decor.ts: centre about 0.84 BL up and
# 0.1 BL back, radii 0.6, 0.85, 0.45), except where it lies on the sand, below any fish.


def three(p):
    """three.js axes (x, up, toward the glass) to Blender's."""
    x, y, z = p
    return (x, -z, y)


def add(a, b, k=1.0):
    return tuple(x + k * y for x, y in zip(a, b))


def scale(a, k):
    return tuple(x * k for x in a)


def hash1(i):
    x = math.sin(i * 12.9898 + 78.233) * 43758.5453
    return x - math.floor(x)


# Spines (points along the middle) and their radii. A gnarled stump: the trunk leans back so the
# leaves can grow in front of it; arms reach forward under the leaves fish lie on, so their
# petioles stay short (their bases are fixed by the sim, ahead of the obstacle).
WOOD = {
    # The centrepiece: a big log lying on the sand at the back-left, rising across the tank to the
    # upper right and snapped off there.
    "log": (
        [(-2.53, 0.06, -0.6), (-1.88, 0.08, -0.5), (-1.12, 0.07, -0.38), (-0.74, 0.65, -0.36),
         (-0.45, 1.3, -0.45), (-0.25, 1.95, -0.6), (0.15, 2.5, -0.6), (0.65, 2.9, -0.55),
         (1.05, 3.15, -0.5)],
        [0.16, 0.19, 0.2, 0.3, 0.33, 0.29, 0.23, 0.17, 0.13],
    ),
    # A long branch up to the left, broken off.
    "fork": (
        [(-0.61, 1.49, -0.5), (-1.2, 1.95, -0.75), (-1.75, 2.45, -0.65), (-2.05, 2.8, -0.55)],
        [0.2, 0.17, 0.13, 0.1],
    ),
    # A shorter one reaching back.
    "fork.back": (
        [(-0.45, 1.3, -0.42), (0.07, 1.49, -0.7), (0.59, 1.69, -0.85)],
        [0.2, 0.14, 0.1],
    ),
    # Stumps of branches long gone, toward the leaves fish lie on.
    "knob.middle": (
        [(-0.6, 0.8, -0.38), (-0.3, 0.8, -0.13), (-0.08, 0.8, 0.04), (0.0, 0.8, 0.12)],
        [0.14, 0.11, 0.08, 0.06],
    ),
    # Its end turns up: level, it would sit in the way of the top perch leaf's petiole, which
    # comes up from the spur below into the leaf's plain stub.
    "knob.high": (
        [(-0.38, 1.3, -0.41), (-0.05, 1.32, -0.15), (0.2, 1.41, 0.05), (0.3, 1.53, 0.15)],
        [0.13, 0.1, 0.08, 0.06],
    ),
    # A burl swelling out of the log.
    "burl": (
        [(-0.65, 0.98, -0.42), (-0.78, 1.01, -0.25)],
        [0.26, 0.21],
    ),
    # Roots of the old tree on the sand, low enough that no fish swims there.
    "root.front": (
        [(-0.8, 0.11, -0.45), (-0.5, 0.07, -0.1), (-0.2, 0.05, 0.2), (-0.05, 0.04, 0.4)],
        [0.14, 0.1, 0.07, 0.05],
    ),
    "root.right": (
        [(-1.03, 0.1, -0.48), (-0.25, 0.06, -0.3), (0.59, 0.04, -0.15), (1.24, 0.03, -0.05)],
        [0.15, 0.11, 0.08, 0.05],
    ),
    "root.back": (
        [(-1.88, 0.08, -0.55), (-2.14, 0.04, -0.9), (-2.53, 0.02, -1.05)],
        [0.14, 0.09, 0.05],
    ),
    # A spur snapped off the middle knob's end, reaching up and back to the right under the top
    # perch leaf: the rhizome creeps onto it, so that leaf's petiole comes up from behind and
    # below into its plain stub, clear of the high knob.
    "knob.middle.spur": (
        [(-0.03, 0.80, 0.08), (0.18, 0.94, 0.02), (0.36, 1.03, -0.03)],
        [0.06, 0.05, 0.04],
    ),
}
WOOD_SIDES = 14
WOOD_STEPS = 6  # rings per spine segment

RHIZOME_RADIUS = tex.RHIZOME_RADIUS
RHIZOME_SIDES = 10
RHIZOME_EASE = 3  # passes easing the line between pushes off the bark
RHIZOME_STEP = 0.03  # BL between rings: under a node's width, or nodes and kinks fall between them
# Where the rhizome creeps: along which piece of wood, from and to (0-1 along it), the side of the
# wood it sets out on, and the run it branched off (its first point is on that run), if any. One
# plant, branching, rather than separate pieces each with two ends.
RHIZOMES = (
    ("log", 0.36, 0.62, (0.3, 0.3, 1.0), None),  # its tip runs on past the knob that branches off it
    ("fork", 0.08, 0.7, (-0.2, 0.5, 1.0), None),
    ("knob.middle", 0.15, 0.8, (0.0, 1.0, 0.3), 0),  # on onto the spur off its end (RHIZOME_ONTO_WOOD)
    ("knob.high", 0.15, 0.65, (0.0, 1.0, 0.3), 0),  # its tip stays on the wood
    ("root.front", 0.25, 1.0, (0.0, 1.0, 0.0), None),  # on past the root's broken end, onto the sand
)
# Runs that creep on past the end of their wood and out over the sand, through these (x, z) in
# BL. The sand is flat here (y = 0); the wallpaper settles what lies on it onto its own sand
# (the `_sand` weights). This one's newest scar ends up below and beside the lowest perch leaf's
# base, whose petiole then comes up into its plain stub instead of hooking round.
# Runs that creep on from their wood onto another piece of it: (that piece, from and to (0-1
# along it), the side of it they keep to).
RHIZOME_ONTO_WOOD = {"knob.middle": ("knob.middle.spur", 0.1, 1.0, (0.0, 1.0, 0.3))}
RHIZOME_ONTO_SAND = {"root.front": ((0.13, 0.45), (0.22, 0.44), (0.3, 0.44))}
# ...after creeping round to this side of the wood (three.js axes) from this share along it on.
RHIZOME_DOWN_FLANK = {"root.front": ((0.0, 0.3, 1.0), 0.55)}
# Radii: on the sand its middle line rides this high, so it lies a little sunk in it (resting on
# top, it would float wherever the sand dips).
RHIZOME_ON_SAND = 0.5
# ...and, laid, its underside sinks this share of the way into the sand: resting on top, it floats
# wherever the sand dips.
RHIZOME_SAND_SINK = 0.3
RHIZOME_SAND_EASE = 0.07  # BL: how gradually it goes over from lying on the wood to lying on the sand
# ...but its bud rides level with its foot, rising this much (rad): sunk with its narrowing
# underside, the cone dips into the sand like a burrowing head.
RHIZOME_SAND_BUD_RISE = math.radians(3)
# Radii before the bud over which a run lying on the sand is smooth (RHIZOME_SMOOTH on wood): its
# whole stretch on the sand is young, and smooth all along it reads as a worm.
RHIZOME_SAND_SMOOTH = 2.5
# ...and its leaf scars sit this far round its upper side (tan of the angle from straight up),
# not on its half-buried flanks.
RHIZOME_SAND_SIDE = 0.7
RHIZOME_SUNK = 0.4  # radii: the middle line never comes closer to the bark than this
RHIZOME_LIFT = 0.8  # the middle line rides this many radii off the bark, so it sinks in a little
RHIZOME_TURN = 0.25  # rad: the side it keeps to drifts round the wood this far either way
RHIZOME_WOBBLE = 0.2  # radii: it kinks this far to one side or the other at every leaf scar
RHIZOME_TIP = 0.15  # share of a run that narrows and lifts off toward the growing tip
RHIZOME_TIP_RADIUS = 0.65
# Radii before the bud: the growing end narrows over the last RHIZOME_NARROW, rounds out over the
# last RHIZOME_ROUND, and is smooth (no swells, no nodes) over the last RHIZOME_SMOOTH, so it
# never thickens again toward the bud: that reads as a head.
RHIZOME_NARROW = 5.0
RHIZOME_ROUND = 3.0
RHIZOME_SMOOTH = 6.0
RHIZOME_TIP_RISE = math.radians(6)  # any steeper and the tip rears up like a caterpillar's head
RHIZOME_BUD = 1.6  # radii: the bud's cone past the tip, sharp like a sheathed shoot
# Radii back from the bud's point: scars nearer it put their petiole here, at the bud's foot, the
# nearest place thick enough to hide a petiole's sheath; the bud's point never shows bare past it.
RHIZOME_BUD_BASE = 2.0
SHEATH_RING = 0.6  # radii: a petiole's sheath at its start (PETIOLE_BOOT in decor-layout.ts)
JUNCTION_CLEAR = 2.0  # radii round where a branch leaves: no petiole starts there
SHEATH_BURY = 0.3  # radii further back along the rhizome a petiole starts
SHEATH_DEPTH = 0.7  # radii: a petiole's start sits this far in from the skin
RHIZOME_NODE = 0.05  # a deep leaf scar swells the rhizome by this share on its side; shallow ones far less
RHIZOME_BUD_STEPS = 5  # rings along the bud; fewer and it shows facets
RHIZOME_CUT = 0.5  # the old end's cut slants this many radii across it (about 27 degrees)
RHIZOME_FLAT = 0.18  # the cross-section is this much flatter toward and away from the wood
STUMP_AGE = 0.45  # BL back from the tip: older scars may keep a stump
STUMP_SHARE = 0.3  # of those, this many do
STUMP_LENGTH = 0.35  # radii out of the skin
ROOT_RADIUS = 0.008  # thin and many reads as roots; thicker reads as dead twigs
ROOT_SIDES = 3  # thin enough that three sides pass for round
ROOT_RELAX = 4  # passes lifting stretches of root that sink into the bark
ROOT_POINTS = 12  # fewer, and the straight stretches between them bridge the bark like stilts
ROOT_NODE_SHARE = 0.6  # of the old leaf scars, this many grow roots...
ROOT_SECOND = 0.4  # ...and of those, this many two
# Share of a run at its growing end with no roots yet, per run (RHIZOMES' order): the run onto
# the spur roots only on the knob behind it, as thin as the spur is its roots would bend round it
# in sharp corners.
ROOT_BARE = (0.25, 0.25, 0.42, 0.25, 0.25)
ROOT_LIFT = 2.3  # root radii off the bark; any lower and the ridges of the bark break them into beads
ROOT_SHORTEST = 0.12  # BL; shorter roots are left out...
ROOT_OFF = 4  # root radii: with its middle further off the bark than this a root shows as wire...
ROOT_OFF_SHARE = 0.05  # ...and roots with more of their length than this so are left out, as are
ROOT_UNDER_SHARE = 0.06  # roots with more than this share running under the bark
ROOT_FIT_FROM = 0.02  # BL: the start, still under the rhizome, does not count
SAND_ROOT_BARE = 0.25  # BL before the bud with no roots yet, on a run lying on the sand
SAND_ROOT_TILT = (math.radians(20), math.radians(30))  # off straight down, least and most
SAND_ROOT_APART = math.radians(25)  # least angle between neighbouring roots on the sand
ROOT_HANG = 0.0  # share of the roots on the run lying on the sand that hang into it (they read as legs)


def catmull(points, steps):
    """A smooth curve through the points, `steps` samples per segment."""
    pts = [points[0], *points, points[-1]]
    out = []
    for i in range(1, len(pts) - 2):
        p0, p1, p2, p3 = pts[i - 1:i + 3]
        for k in range(steps):
            t = k / steps
            t2, t3 = t * t, t * t * t
            out.append(tuple(
                0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (3 * b - a - 3 * c + d) * t3)
                for a, b, c, d in zip(p0, p1, p2, p3)
            ))
    out.append(tuple(points[-1]))
    return out


def lengths(points):
    """Arc length at each point as a share of the whole, and the whole length."""
    acc = [0.0]
    for a, b in zip(points, points[1:]):
        acc.append(acc[-1] + math.dist(a, b))
    return [x / acc[-1] for x in acc], acc[-1]


def frames(points):
    """Rotation-minimizing (tangent, side, up) along a polyline, in three.js axes."""
    n = len(points)
    tangents = [normalize(add(points[min(i + 1, n - 1)], points[max(i - 1, 0)], -1)) for i in range(n)]
    up = (0.0, 0.0, 1.0) if abs(tangents[0][2]) < 0.8 else (0.0, 1.0, 0.0)
    out = []
    for tangent in tangents:
        up = normalize(add(up, tangent, -dot(up, tangent)))
        out.append((tangent, cross(up, tangent), up))
    return out


def sweep(points, radius, sides, uv, ragged_end=0.0, seed=0, ups=None, caps=(-0.5, 0.3), cap_uv=None,
          cut=None):
    """A closed tube along points (three.js axes): `radius(t, angle)` shapes its cross-section,
    `uv(t, around)` places it in the atlas. `ups`, one per point, fixes which way round is
    `around` 0.75 (else the frame is carried along untwisted); `caps` are how far the end caps
    stand out (radii), None for no cap; `cap_uv` gives the start cap one atlas point of its own.
    `cut` (radii) slants the start: the first ring moves along the tube by that share of the
    radius times cos(angle). The start cap's faces follow the tube's, `sides` of them. Returns
    Blender verts, faces and per-face UVs."""
    ts, _ = lengths(points)
    fr = frames(points)
    if ups is not None:
        fr = []
        for i, up in enumerate(ups):
            tangent = normalize(add(points[min(i + 1, len(points) - 1)], points[max(i - 1, 0)], -1))
            side = normalize(cross(up, tangent))
            fr.append((tangent, side, cross(tangent, side)))
    n = len(points)
    verts, faces, uvs = [], [], []
    for i, (p, (tangent, side, up)) in enumerate(zip(points, fr)):
        for k in range(sides):
            # Same turning sense as a leaf's rings, so faces wind outward.
            angle = -2 * math.pi * k / sides
            d = add(scale(side, math.cos(angle)), up, math.sin(angle))
            q = add(p, d, radius(ts[i], angle))
            if i == n - 1 and ragged_end:
                q = add(q, tangent, ragged_end * (hash1(seed * 31 + k) - 0.7))
            if i == 0 and cut is not None:
                q = add(q, tangent, cut * radius(0.0, angle) * math.cos(angle))
            verts.append(three(q))
    for i in range(n - 1):
        for k in range(sides):
            k1 = (k + 1) % sides
            faces.append((i * sides + k, (i + 1) * sides + k, (i + 1) * sides + k1, i * sides + k1))
            uvs.append([uv(ts[i], k / sides), uv(ts[i + 1], k / sides), uv(ts[i + 1], (k + 1) / sides),
                        uv(ts[i], (k + 1) / sides)])
    for end, offset in enumerate(caps):
        if offset is None:
            continue
        i = (n - 1) * end
        ring = i * sides
        centre = len(verts)
        verts.append(three(add(points[i], fr[i][0], offset * radius(float(end), 0.0))))
        for k in range(sides):
            k1 = (k + 1) % sides
            faces.append((centre, ring + k, ring + k1) if end == 0 else
                         (ring + k, centre, ring + k1))
            uvs.append([(cap_uv if end == 0 else None) or uv(float(end), 0.5)] * 3)
    return verts, faces, uvs


def merge_into(mesh, part):
    verts, faces, uvs = mesh
    v, f, u = part
    offset = len(verts)
    verts.extend(v)
    faces.extend(tuple(i + offset for i in face) for face in f)
    uvs.extend(u)


def wood_curves():
    """Each piece of wood: its smooth spine and the base radius along it."""
    curves = {}
    for name, (spine, radii) in WOOD.items():
        points = catmull(spine, WOOD_STEPS)
        ts, _ = lengths(points)
        keys, _ = lengths(spine)
        curves[name] = (points, [float(np.interp(t, keys, radii)) for t in ts])
    return curves


WOOD_TRIANGLES = 14000
WOOD_RESOLUTION = 0.02
# Weathering, as shares of the local radius: grooves running along the grain, and broad lumps.
GROOVES = 0.35
LUMPS = 0.07
CRACKS = 0.4
# Where wood UVs point: a white, flat patch of the atlas; the bark colour is the `_bark` attribute.
WOOD_UV = (tex.WOOD_UV[0], 1 - tex.WOOD_UV[1])
BARK_SMOOTH = 2  # passes easing `_bark` across neighbouring vertices once the wood is thinned


def skeleton():
    """Every piece of wood as one graph (three.js axes): points, edges, radii; branches join the
    nearest point already in it."""
    points, edges, radii = [], [], []
    for spine, rs in wood_curves().values():
        previous = None
        if points:
            # A branch grows out of the nearest point already there, not from a point of its own
            # beside it: the skin cannot build a hull where two edges leave a node side by side.
            first = np.array(spine[0])
            previous = int(np.argmin([np.linalg.norm(np.array(p) - first) for p in points]))
            spine, rs = spine[1:], rs[1:]
        for p, r in zip(spine, rs):
            points.append(p)
            radii.append(r)
            if previous is not None:
                edges.append((previous, len(points) - 1))
            previous = len(points) - 1
    return points, edges, radii


def noise_at(p, scale, seed):
    from mathutils import Vector, noise

    return noise.noise(Vector(p) * scale + Vector((seed * 7.1, seed * 3.3, seed * 5.7)))


def build_driftwood():
    """One gnarled piece of wood: a skin grown over the skeleton (so forks merge like real wood),
    smoothed, carved along the grain, then thinned to WOOD_TRIANGLES. `_bark` (0 dark crevice to
    1 sun-bleached ridge) colours it."""
    points, edges, radii = skeleton()
    collection = scene_collection()
    # Metaballs, closely spaced along every piece: their fields add up into one smooth body, and
    # forks merge with a little swelling, as wood does where a branch grew.
    blob = bpy.data.metaballs.new("driftwood.blob")
    blob.resolution = blob.render_resolution = WOOD_RESOLUTION
    blob.threshold = 0.6
    rough = bpy.data.objects.new("driftwood.blob", blob)
    collection.objects.link(rough)
    for spine, rs in wood_curves().values():
        keys, length = lengths(spine)
        along = 0.0
        while along <= length:
            t = along / length
            r = float(np.interp(t, keys, rs))
            ball = blob.elements.new(type="BALL")
            ball.co = three(tuple(float(np.interp(t, keys, [p[k] for p in spine])) for k in range(3)))
            # A chain of balls 0.3 radii apart has a surface at 0.7 of their radius.
            ball.radius = r / 0.696
            ball.stiffness = 2.0
            along += 0.3 * r
    depsgraph = bpy.context.evaluated_depsgraph_get()
    skinned = bpy.data.meshes.new_from_object(rough.evaluated_get(depsgraph))
    bpy.data.objects.remove(rough)
    bpy.data.metaballs.remove(blob)

    # Carve: every vertex moves along its normal by noise sampled in a frame stretched along its
    # piece of wood, so the grooves run with the grain.
    n = len(skinned.vertices)
    co = np.empty(n * 3)
    skinned.vertices.foreach_get("co", co)
    co = co.reshape(n, 3)
    normals = np.empty(n * 3)
    skinned.vertices.foreach_get("normal", normals)
    normals = normals.reshape(n, 3)
    a = np.array([three(points[i]) for i, _ in edges])
    b = np.array([three(points[j]) for _, j in edges])
    ra = np.array([radii[i] for i, _ in edges])
    rb = np.array([radii[j] for _, j in edges])
    seg = b - a
    length2 = np.maximum((seg * seg).sum(1), 1e-12)
    bark = np.zeros(n)
    # Snapped ends: where a piece stops, its round cap is cut flat and splintered.
    ends = []
    for spine, rs in wood_curves().values():
        tip = np.array(three(spine[-1]))
        direction = tip - np.array(three(spine[-2]))
        ends.append((tip, direction / np.linalg.norm(direction), rs[-1]))
    for k in range(n):
        p = co[k]
        for tip, direction, r_end in ends:
            beyond = float((p - tip) @ direction)
            if beyond > -0.2 * r_end and np.linalg.norm(p - tip) < 1.6 * r_end:
                side = (p - tip) - direction * beyond
                splinter = 0.45 * r_end * abs(noise_at(tuple(side * 25.0), 1.0, 5)) ** 0.7
                co[k] = tip + side + direction * (-0.2 * r_end + splinter)
                p = co[k]
        t = np.clip(((p - a) * seg).sum(1) / length2, 0, 1)
        closest = a + seg * t[:, None]
        d = np.linalg.norm(p - closest, axis=1)
        e = int(np.argmin(d))
        tangent = seg[e] / math.sqrt(length2[e])
        r = ra[e] + (rb[e] - ra[e]) * t[e]
        along = float(p @ tangent)
        across = p - tangent * along
        # Fibres: sharp ridges close together across the grain, long along it; now and then a
        # deep crack where the wood split as it dried.
        grain = tuple(across * 36.0 + tangent * along * 1.6)
        groove = abs(noise_at(grain, 1.0, 1))
        crack = max(0.0, abs(noise_at(tuple(across * 14.0 + tangent * along * 1.2), 1.0, 6)) - 0.72) / 0.28
        lump = noise_at(p, 7.0, 2) + 0.4 * noise_at(p, 17.0, 3)
        shift = max(r, 0.03) * (-GROOVES * (1 - groove) ** 6 - CRACKS * crack + LUMPS * lump)
        co[k] += normals[k] * shift
        bark[k] = min(max(0.55 + 2.2 * shift / max(r, 1e-6), 0.0), 1.0)
    skinned.vertices.foreach_set("co", co.ravel())
    attr = skinned.attributes.new("_bark", "FLOAT", "POINT")
    attr.data.foreach_set("value", bark)
    skinned.update()

    carved = bpy.data.objects.new("driftwood.carved", skinned)
    collection.objects.link(carved)
    tris = sum(len(p.vertices) - 2 for p in skinned.polygons)
    thin = carved.modifiers.new("thin", "DECIMATE")
    thin.ratio = min(1.0, WOOD_TRIANGLES / max(tris, 1))
    depsgraph = bpy.context.evaluated_depsgraph_get()
    final = bpy.data.meshes.new_from_object(carved.evaluated_get(depsgraph))
    bpy.data.objects.remove(carved)
    bpy.data.meshes.remove(skinned)

    final.name = "driftwood"
    # Thinned, the light and dark of the grooves fall on single vertices: speckled, the wood reads as
    # sponge or cork, not waterlogged old wood.
    smooth_attribute(final, "_bark", BARK_SMOOTH)
    layer = final.uv_layers.new(name="UVMap")
    layer.data.foreach_set("uv", [c for _ in range(len(final.loops)) for c in WOOD_UV])
    for poly in final.polygons:
        poly.use_smooth = True
    obj = bpy.data.objects.new("driftwood", final)
    collection.objects.link(obj)
    recalc_outward(obj)
    # Where the wood is (three.js axes, body lengths), for the wallpaper's tests.
    curves = wood_curves()
    obj["spines"] = [[[round(x, 5) for x in p] for p in pts] for pts, _ in curves.values()]
    obj["radii"] = [[round(r, 5) for r in rs] for _, rs in curves.values()]
    return obj


def smooth_attribute(mesh, name, passes):
    """A point attribute eased halfway toward the mean of each vertex's neighbours, `passes` times."""
    attr = mesh.attributes[name]
    n = len(mesh.vertices)
    values = np.empty(n)
    attr.data.foreach_get("value", values)
    edges = np.empty(len(mesh.edges) * 2, dtype=np.int64)
    mesh.edges.foreach_get("vertices", edges)
    a, b = edges[0::2], edges[1::2]
    count = np.zeros(n)
    np.add.at(count, a, 1)
    np.add.at(count, b, 1)
    for _ in range(passes):
        total = np.zeros(n)
        np.add.at(total, a, values[b])
        np.add.at(total, b, values[a])
        values = 0.5 * values + 0.5 * total / np.maximum(count, 1)
    attr.data.foreach_set("value", values)


class Bark:
    """The finished driftwood's surface, for laying the rhizome and its roots on (three.js axes)."""

    def __init__(self, wood):
        from mathutils.bvhtree import BVHTree

        mesh = wood.data
        self.tree = BVHTree.FromPolygons([v.co.copy() for v in mesh.vertices],
                                         [tuple(p.vertices) for p in mesh.polygons])

    def nearest(self, p):
        """The nearest point of the bark, its outward normal, and how far p stands out of it
        (negative inside the wood)."""
        from mathutils import Vector

        loc, normal, _, _ = self.tree.find_nearest(Vector(three(p)))
        loc, normal = (loc.x, loc.z, -loc.y), (normal.x, normal.z, -normal.y)
        return loc, normal, dot(add(p, loc, -1), normal)

    def lay(self, points, lift, fixed=1, passes=4):
        """Points pulled onto the bark, `lift` out of it, and smoothed so they bridge the grooves
        rather than dip into each one; the first `fixed` stay where they are."""
        pts = list(points)
        for _ in range(passes):
            pts = pts[:fixed] + [add(loc, n, lift) for loc, n, _ in map(self.nearest, pts[fixed:])]
            pts = smoothed(pts, max(fixed, 1))
        return self.clear(pts, 0.75 * lift, fixed)

    def clear(self, points, lift, fixed=0):
        """Points pushed out wherever they are closer to the bark than `lift`."""
        out = list(points[:fixed])
        for p in points[fixed:]:
            _, n, d = self.nearest(p)
            out.append(add(p, n, lift - d) if d < lift else p)
        return out

    def outward(self, p):
        loc, n, d = self.nearest(p)
        return normalize(add(p, loc, -1)) if d > 1e-5 else n


class Ground:
    """The bark, and the sand about the wood's foot, for a run that creeps from one onto the
    other: a plane lying low enough that the rhizome's middle line, laid RHIZOME_LIFT off it,
    rides RHIZOME_ON_SAND radii above the sand."""

    level = (RHIZOME_ON_SAND - RHIZOME_LIFT) * RHIZOME_RADIUS

    def __init__(self, bark):
        self.bark = bark

    def nearest(self, p):
        loc, n, d = self.bark.nearest(p)
        above = p[1] - self.level
        if above < d:
            return (p[0], self.level, p[2]), (0.0, 1.0, 0.0), above
        return loc, n, d

    lay = Bark.lay
    clear = Bark.clear
    outward = Bark.outward

    def on_sand(self, points):
        """How much each point rests on the sand rather than the bark (0-1), eased along the run so
        the wallpaper's settling bends it rather than kinks it."""
        raw = [1 - smoothstep(-RHIZOME_RADIUS, RHIZOME_RADIUS, (p[1] - self.level) - self.bark.nearest(p)[2])
               for p in points]
        # Eased over RHIZOME_SAND_EASE along the run: where the sand lies lower than under the root,
        # a quicker change drops the run off the wood in a kink.
        ts, length = lengths(points)
        alongs = [t * length for t in ts]
        weights = []
        for a in alongs:
            near = [math.exp(-0.5 * ((b - a) / RHIZOME_SAND_EASE) ** 2) for b in alongs]
            weights.append(sum(n * w for n, w in zip(near, raw)) / sum(near))
        # Wholly on the sand at the tip, wholly on the wood where it never left it.
        return [0.0 if w < 0.01 else 1.0 if w > 0.99 or a >= alongs[-1] - 1e-9 else w
                for a, w in zip(alongs, weights)]


def smoothed(points, fixed=1, passes=2):
    """Points eased toward their neighbours; the first `fixed` and the last stay."""
    pts = list(points)
    for _ in range(passes):
        middle = [scale(add(add(a, b), c, 2.0), 0.25)
                  for a, c, b in zip(pts[fixed - 1:-2], pts[fixed:-1], pts[fixed + 1:])]
        pts = pts[:fixed] + middle + pts[-1:]
    return pts


def resampled(points, step):
    """The polyline through evenly spaced points about `step` apart, ends kept."""
    _, length = lengths(points)
    n = max(2, round(length / step) + 1)
    return [at_along(points, length * k / (n - 1))[0] for k in range(n)]


def turned(v, axis, angle):
    """v (at right angles to the unit axis) turned about it."""
    return add(scale(v, math.cos(angle)), cross(axis, v), math.sin(angle))


def rhizome_paths(bark):
    """Each run's middle line, laid on the bark (or the sand past the wood, a Ground), and which way
    is out of the wood at each point."""
    curves = wood_curves()
    runs = []
    for i, (name, start, end, toward, parent) in enumerate(RHIZOMES):
        points, rs = curves[name]
        ts, length = lengths(points)
        guess = []
        for p, t, r, (tangent, _, _) in zip(points, ts, rs, frames(points)):
            if not start <= t <= end:
                continue
            along = t * length
            # A run going on onto the sand creeps down the wood's flank toward its end first: from
            # the top it would drop off the end like a snake off a branch.
            if name in RHIZOME_DOWN_FLANK:
                side, share = RHIZOME_DOWN_FLANK[name]
                f = smoothstep(share, 1.0, t)
                toward = normalize(add(scale(normalize(RHIZOMES[i][3]), 1 - f), scale(normalize(side), f)))
            # The side it keeps to drifts slowly round the wood.
            off = turned(normalize(add(toward, tangent, -dot(toward, tangent))), tangent,
                         RHIZOME_TURN * math.sin(2.3 * along + 1.7 * i))
            guess.append(add(p, off, r))
        if name in RHIZOME_ONTO_WOOD:
            onto, on_from, on_to, on_side = RHIZOME_ONTO_WOOD[name]
            on_points, on_rs = curves[onto]
            on_ts, _ = lengths(on_points)
            for p, t, r, (tangent, _, _) in zip(on_points, on_ts, on_rs, frames(on_points)):
                if on_from <= t <= on_to:
                    guess.append(add(p, normalize(add(on_side, tangent, -dot(on_side, tangent))), r))
        guess += [(x, bark.level + RHIZOME_LIFT * RHIZOME_RADIUS, z) for x, z in RHIZOME_ONTO_SAND.get(name, ())]
        fixed = 0
        if parent is not None:
            # A branch: it sets out from the run it grew from.
            main = runs[parent][0]
            guess.insert(0, min(main, key=lambda q: math.dist(q, guess[0])))
            fixed = 1
        path = resampled(bark.lay(catmull(guess, 2), RHIZOME_LIFT * RHIZOME_RADIUS, fixed), RHIZOME_STEP)
        outs = [bark.outward(p) for p in path]
        if parent is not None:
            outs[0] = outs[1]
        for _ in range(3):
            outs = [normalize(add(add(a, b), c))
                    for a, b, c in zip([outs[0], *outs[:-1]], outs, [*outs[1:], outs[-1]])]
        runs.append((path, outs))
    return runs


def rest_on_sand(points, weights, length, bud_from, underside):
    """A run's points eased, as much as each rests on the sand, to the height at which its
    underside (`underside(along)`, its radius toward the ground) sinks RHIZOME_SAND_SINK of the way
    into it (y = 0 here) wherever it narrows, up to the bud's foot; the bud runs on from there
    level, rising RHIZOME_SAND_BUD_RISE, its point clear of the sand."""
    ts, _ = lengths(points)
    foot = (1 - RHIZOME_SAND_SINK) * underside(bud_from)
    out = []
    for p, t, w in zip(points, ts, weights):
        along = t * length
        if along <= bud_from:
            y = (1 - RHIZOME_SAND_SINK) * underside(along)
        else:
            y = foot + math.tan(RHIZOME_SAND_BUD_RISE) * (along - bud_from)
        out.append((p[0], p[1] + w * (y - p[1]), p[2]))
    return out


def grow_tip(path, outs):
    """The growing end: its last RHIZOME_TIP lifts off the bark, curving up to RHIZOME_TIP_RISE,
    and the bud's cone carries on past it. Returns the path, its outward directions and where the
    bud begins (BL along)."""
    ts, length = lengths(path)
    zone = RHIZOME_TIP * length
    tip = []
    for p, t, out in zip(path, ts, outs):
        s = max(0.0, t * length - (length - zone))
        tip.append(add(p, out, math.tan(RHIZOME_TIP_RISE) * s * s / (2 * zone)))
    heading = normalize(add(normalize(add(path[-1], path[-2], -1)), outs[-1], math.tan(RHIZOME_TIP_RISE)))
    steps = RHIZOME_BUD_STEPS
    bud = RHIZOME_BUD * RHIZOME_RADIUS
    tip += [add(tip[-1], heading, bud * k / steps) for k in range(1, steps + 1)]
    return tip, outs + [outs[-1]] * steps, lengths(tip)[1] - bud


# Each run's tip sits this far (BL) along the atlas's scars from the atlas's tip, so the runs'
# newest scars fall at different places in the one sequence of scars. Little enough that each tip
# keeps most of the atlas's green new growth.
RUN_SCAR_SHIFT = (0.0, 0.03, 0.03, 0.09, 0.045)


def run_nodes(length, run):
    """Every leaf scar of a run where it sits on the rhizome: (index, back from the run's tip,
    along at its flank, `around` it sits at, `around` in the atlas, depth). Odd runs wear the atlas
    mirrored round, so no two runs show the same scars at their tips."""
    nodes = []
    shift = RUN_SCAR_SHIFT[run % len(RUN_SCAR_SHIFT)]
    for n, (back, flank, depth) in enumerate(tex.leaf_scars()):
        if back < shift:
            continue
        along = length - (back - shift) + 0.3 * RHIZOME_RADIUS * math.sin(2 * math.pi * flank)
        nodes.append((n, back - shift, along, flank if run % 2 == 0 else 1 - flank, flank, depth))
    return nodes


def rhizome_radius(along, length, bud_from, angle, seed, branch, nodes=()):
    """Radius of a run `along` (BL) from its old end at `angle` round it (0 faces away from the
    wood): a little flattened against the wood, swelling only slowly (quick swells read as a slug
    crawling), full thickness to its cut old end (any narrowing there reads as a tail), narrowing
    over the growing end into the bud's cone."""
    swell = 1 + 0.05 * math.sin(5.3 * along + seed) + 0.03 * math.sin(12.1 * along + 2.7 * seed)
    # A node at every leaf scar, swelling on the scar's side: the rhizome grows leaf by leaf.
    # Sharp on its older side, fading toward the tip: a collar where the leaf was, not a bead.
    knobs = 0.0
    # Each as deep as its scar, and flat again well before the next: an even row of bulges reads
    # as a caterpillar's segments.
    for _, _, node, around, _, depth in nodes:
        near = (along - node) / RHIZOME_RADIUS
        if -1 < near < 2:
            collar = math.exp(-((near / 0.3) ** 2)) if near < 0 else math.exp(-near / 0.45)
            knobs += (RHIZOME_NODE * (0.1 + 0.9 * depth * depth) * collar
                      * max(0.0, math.cos(angle + 2 * math.pi * around)) ** 2)
    smooth = RHIZOME_SAND_SMOOTH if RHIZOMES[seed % len(RHIZOMES)][0] in RHIZOME_ONTO_SAND else RHIZOME_SMOOTH
    lumps = (swell + knobs - 1) * (1 - smoothstep(bud_from - 1.5 * smooth * RHIZOME_RADIUS,
                                                  bud_from - smooth * RHIZOME_RADIUS, along))
    # Round again over the bud: flattened, it reads as a snake's head.
    flat = 1 - RHIZOME_FLAT * math.cos(2 * angle) * (
        1 - smoothstep(bud_from - RHIZOME_ROUND * RHIZOME_RADIUS, bud_from, along))
    tip = 1 - (1 - RHIZOME_TIP_RADIUS) * smoothstep(bud_from - RHIZOME_NARROW * RHIZOME_RADIUS, bud_from, along)
    if along > bud_from:
        f = min((along - bud_from) / max(length - bud_from, 1e-9), 1.0)
        tip *= max(1 - f, 0.04)
    if branch:
        # Its first ring sits inside the run it grew from.
        tip *= 0.7 + 0.3 * smoothstep(0.0, 0.15, along)
    return RHIZOME_RADIUS * (1 + lumps) * flat * tip


def at_along(points, along):
    """The point `along` (BL) a polyline, its segment and how far into that segment (0-1)."""
    acc = 0.0
    for i, (a, b) in enumerate(zip(points, points[1:])):
        step = math.dist(a, b)
        if acc + step >= along:
            f = (along - acc) / max(step, 1e-9)
            return add(a, add(b, a, -1), f), i, f
        acc += step
    return points[-1], len(points) - 2, 1.0


def zigzag(points, outs, length, bud_from, nodes, fixed, run):
    """The path bent a little toward each leaf scar's flank, as a rhizome grows leaf by leaf, by
    an uneven amount and easing from one to the next (straight lines between sharp corners read
    as a crumpled tube); straight over the bud. The first `fixed` points stay."""
    kinks = sorted((back, (-1 if around < 0.5 else 1) * (0.6 + 0.4 * hash1(31 * run + j)))
                   for j, (_, back, _, around, _, _) in enumerate(nodes))
    ts, _ = lengths(points)
    out = list(points[:fixed])
    for k in range(fixed, len(points)):
        back = (1 - ts[k]) * length
        side = 0.0
        for (a, sa), (b, sb) in zip(kinks, kinks[1:]):
            if a <= back <= b:
                f = 0.5 - 0.5 * math.cos(math.pi * (back - a) / max(b - a, 1e-9))
                side = (1 - f) * sa + f * sb
                break
        # Straight over the bud and its foot, where the newest petiole's sheath wraps it.
        side *= smoothstep(length - bud_from, length - bud_from + 3 * RHIZOME_RADIUS, back)
        tangent = normalize(add(points[min(k + 1, len(points) - 1)], points[max(k - 1, 0)], -1))
        out.append(add(points[k], normalize(cross(tangent, outs[k])), RHIZOME_WOBBLE * RHIZOME_RADIUS * side))
    return out


def with_rings(points, outs, nodes, bud_from):
    """The path with rings added just behind and just ahead of every node (not in the bud), where
    none is near: the node's sharp older edge and its quick fall to flat would fall between rings."""
    ts, total = lengths(points)
    alongs = [t * total for t in ts]
    wanted = sorted(node + k * RHIZOME_RADIUS for _, _, node, *_ in nodes for k in (-0.15, 0.3)
                    if 0 < node + k * RHIZOME_RADIUS < bud_from)
    new_points, new_outs = [points[0]], [outs[0]]
    w = 0
    for k in range(1, len(points)):
        while w < len(wanted) and wanted[w] < alongs[k]:
            a = wanted[w]
            w += 1
            if min(a - alongs[k - 1], alongs[k] - a) < 0.25 * RHIZOME_STEP:
                continue
            f = (a - alongs[k - 1]) / (alongs[k] - alongs[k - 1])
            new_points.append(add(points[k - 1], add(points[k], points[k - 1], -1), f))
            new_outs.append(normalize(add(outs[k - 1], add(outs[k], outs[k - 1], -1), f)))
        new_points.append(points[k])
        new_outs.append(outs[k])
    return new_points, new_outs


def leaf_scars(path, outs, ups, length, bud_from, branch, run, junctions=(), sand=None):
    """Where petioles start: on the leaf scars the atlas paints (decor_textures.leaf_scars), half
    a radius out from the middle line on the scar's flank, so the petiole's sheath starts inside
    the skin, leaving outward and toward the growing tip. Each is [x, y, z, leave x, y, z, share of
    the run along]. A few old scars instead keep the stump of a petiole long gone, and no leaf:
    those come back as (where, which way) stumps."""
    scars, stumps = [], []
    nodes = run_nodes(length, run)
    foot = length - RHIZOME_BUD_BASE * RHIZOME_RADIUS
    footed = False
    for n, back, _, flank, atlas, _ in nodes:
        # Scars are slanted (decor_textures.rhizome_marks); this is where one crosses `around`.
        around = atlas - 0.125 if atlas < 0.5 else atlas + 0.125
        along = length - back + 0.3 * RHIZOME_RADIUS * math.sin(2 * math.pi * around)
        # The newest leaf grows from the bud's foot, its sheath wrapping the bud: no bare head.
        if along > foot:
            if footed:
                continue
            along, footed = foot, True
        elif footed and along > foot - tex.SCAR_GAP_SAME:
            continue
        if along < (0.12 if branch else 0.08):  # clear of the slanted cut at the old end
            continue
        centre, i, f = at_along(path, along)
        if not branch and any(math.dist(centre, j) < JUNCTION_CLEAR * RHIZOME_RADIUS for j in junctions):
            continue
        out = normalize(add(outs[i], add(outs[i + 1], outs[i], -1), f))
        up = normalize(add(ups[i], add(ups[i + 1], ups[i], -1), f))
        tangent = normalize(add(path[i + 1], path[i], -1))
        # around 0 is out of the wood, 0.25 and 0.75 are -up and +up (see sweep).
        # Well round on the flank, so the petiole leaves from the side, not straight off the top.
        # The newest from right on the flank, where the flattened rhizome is widest: its sheath
        # wraps the bud's narrowing foot without showing its rim.
        side = 3.0 if along == foot else 1.2
        if sand is not None:
            # Lying on the sand, its flanks are half buried: leaves grow from its upper side.
            side += (RHIZOME_SAND_SIDE - side) * (sand[i] + (sand[i + 1] - sand[i]) * f)
        rim = normalize(add(out, up, -side if flank < 0.5 else side))
        # Out from the middle only as far as the petiole's sheath (PETIOLE_BOOT in decor-layout.ts)
        # stays under the skin the way it leaves (`rim`, about 0.14 of the way round from the top);
        # where the rhizome is thinner than the sheath, back past the middle.
        rim_around = math.atan(side) / (2 * math.pi)
        rim_around = rim_around if flank < 0.5 else 1 - rim_around
        skin = rhizome_radius(along, length, bud_from, -2 * math.pi * rim_around, run, branch, nodes)
        if along > bud_from * (1 - RHIZOME_TIP):
            # The sheath reaches over the narrowing tip both ways: the thinnest there counts.
            skin = min(skin, *(rhizome_radius(along + k * 0.6 * RHIZOME_RADIUS, length, bud_from,
                                              -2 * math.pi * rim_around, run, branch, nodes) for k in (-1, 1)))
        at = add(centre, rim, skin - SHEATH_DEPTH * RHIZOME_RADIUS)
        if back > STUMP_AGE and hash1(97 * run + 13 * n + 5) < STUMP_SHARE:
            # Lying along the rhizome, as a dead leaf base does, not standing off it like a peg.
            stumps.append((at, normalize(add(rim, tangent, 2.0))))
            continue
        # Along the rhizome before away from it, the leaf's base half clasping it; starting a little
        # further back, under the skin, so the open end of the petiole's tube never shows (further
        # in toward the middle would push it out of the far side where the rhizome is thin).
        leave = normalize(add(rim, tangent, 1.0))
        at = add(at, tangent, -SHEATH_BURY * RHIZOME_RADIUS)
        # Where the rhizome bends or narrows the sheath's rim can still break the skin: draw the
        # start in until it does not.
        for _ in range(4):
            poke = sheath_poke(at, leave, path, outs, ups, length, bud_from, run, branch, nodes)
            if poke <= -0.02 * RHIZOME_RADIUS:
                break
            at = add(at, rim, -(poke + 0.03 * RHIZOME_RADIUS))
        scars.append([round(x, 5) for x in (*at, *leave, along / length)])
    return scars, stumps


def sheath_poke(at, leave, path, outs, ups, length, bud_from, run, branch, nodes):
    """How far (BL) the rim of a petiole's sheath (PETIOLE_BOOT round `at`, square to `leave`)
    stands out of the rhizome at its worst, from the rhizome's own radius; negative inside."""
    a = normalize(cross(leave, ups[0]))
    if math.sqrt(dot(a, a)) < 1e-6:
        a = normalize(cross(leave, outs[0]))
    b = cross(leave, a)
    ts, _ = lengths(path)
    worst = -1.0
    for k in range(16):
        th = 2 * math.pi * k / 16
        q = add(at, add(scale(a, math.cos(th)), b, math.sin(th)), SHEATH_RING * RHIZOME_RADIUS)
        # The middle line's nearest point, how far along, and which way round q lies from it.
        best = None
        for i in range(len(path) - 1):
            seg = add(path[i + 1], path[i], -1)
            f = min(max(dot(add(q, path[i], -1), seg) / max(dot(seg, seg), 1e-12), 0.0), 1.0)
            c = add(path[i], seg, f)
            d = math.dist(q, c)
            if best is None or d < best[0]:
                best = (d, i, f, c)
        d, i, f, c = best
        rad = add(q, c, -1)
        out = normalize(add(outs[i], add(outs[i + 1], outs[i], -1), f))
        up = normalize(add(ups[i], add(ups[i + 1], ups[i], -1), f))
        angle = math.atan2(dot(rad, up), dot(rad, out))
        along = (ts[i] + (ts[i + 1] - ts[i]) * f) * length
        worst = max(worst, d - rhizome_radius(along, length, bud_from, angle, run, branch, nodes))
    return worst


def stump(at, direction, seed):
    """The ragged stump an old petiole left: a short, thin stub out of the scar, the rhizome's old
    brown."""
    points = [add(at, direction, -0.3 * RHIZOME_RADIUS), add(at, direction, STUMP_LENGTH * RHIZOME_RADIUS)]

    def radius(t, angle):
        return RHIZOME_RADIUS * (0.55 - 0.25 * t)

    return sweep(points, radius, 5, lambda t, a: stem_uv(0.02, a, RHIZOME_U, tex.RHIZOME_V),
                 ragged_end=0.3 * RHIZOME_RADIUS, seed=seed, caps=(None, 0.2))


def wood_middle_near(p):
    """The point of the wood's middle lines nearest p."""
    return min((q for points, _ in wood_curves().values() for q in points), key=lambda q: math.dist(q, p))


def root_path(bark, anchor, out, tangent, seed, hang, turn):
    """A root from the rhizome's middle line: most wrap round the wood (the `turn`, +1 or -1, way)
    and down it, clinging to the bark; some hang free in the water."""
    pts = [anchor]
    if hang:
        side = normalize(cross(tangent, out))
        for m in range(1, ROOT_POINTS):
            f = m / (ROOT_POINTS - 1)
            # Out of the bark, then drooping and wavering, never a straight spike.
            p = add(add(anchor, out, 0.1 * math.sin(0.5 * math.pi * f)), (0.0, -1.0, 0.0), 0.5 * f * f)
            pts.append(add(p, side, turn * 0.05 * math.sin(5 * f + seed) * f))
        return bark.clear(pts, 1.5 * ROOT_RADIUS, fixed=1)
    centre = wood_middle_near(anchor)
    reach = math.dist(centre, anchor)
    first = normalize(add(anchor, centre, -1))
    side = normalize(cross(tangent, first))
    # Down and back along the wood, only a little way round it: roots wrapping round the wood
    # side by side read as a centipede's legs.
    spin = turn * (0.15 + 0.35 * hash1(seed + 1))
    # Long and short mixed: roots all of a length line up like a comb's teeth.
    drop = 0.1 + 0.5 * hash1(seed + 2)
    for m in range(1, ROOT_POINTS):
        f = m / (ROOT_POINTS - 1)
        around = add(scale(first, math.cos(spin * f)), side, math.sin(spin * f))
        p = add(add(centre, around, reach), tangent, -drop * f)
        # Only a little toward the sand: on a sloping branch they would splay out below it like legs.
        pts.append(add(p, (0.0, -1.0, 0.0), 0.05 * f))
    # Smoothing lets a root bridge the bark's hollows, where it shows as a spike against the water;
    # a thin root clings to every hollow, so it ends pressed onto the bark point by point.
    lift = ROOT_LIFT * ROOT_RADIUS
    pts = bark.lay(pts, lift, fixed=1, passes=3)
    pts = pts[:1] + [add(loc, n, lift) for loc, n, _ in map(bark.nearest, pts[1:])]
    # Pressed point by point, a stretch between two points can still cut through a bump or round a
    # thin branch: lift both ends of any stretch whose middle sinks.
    for _ in range(ROOT_RELAX):
        for k in range(1, len(pts) - 1):
            _, n, d = bark.nearest(scale(add(pts[k], pts[k + 1]), 0.5))
            if d < 0.5 * lift:
                pts[k] = add(pts[k], n, lift - d)
                pts[k + 1] = add(pts[k + 1], n, lift - d)
    # Lifting leaves corners; ease them, without letting the root sink back.
    return bark.clear(smoothed(pts, 1, 1), 0.8 * lift, 1)


def sand_root(centre, direction):
    """A root from a node lying on the sand: from just inside the rhizome's skin low on its flank,
    on along `direction` (nearly straight down) into the sand, bending a little; out of the sand
    it shows only as a short stub where it leaves the rhizome, never as a leg."""
    across = normalize((direction[0], 0.0, direction[2]))
    start = add(add(centre, across, 0.8 * RHIZOME_RADIUS), (0.0, -1.0, 0.0), 0.3 * RHIZOME_RADIUS)
    side = normalize(cross(direction, (0.0, 1.0, 0.0)))
    return [add(add(start, direction, 0.07 * m / (ROOT_POINTS - 1)), side,
                0.004 * math.sin(math.pi * m / (ROOT_POINTS - 1)))
            for m in range(ROOT_POINTS)]


def sand_root_direction(flank, tangent, seed, taken):
    """Which way a root on the sand leaves the rhizome's underside: SAND_ROOT_TILT off straight down
    toward `flank`, swept along the run by a little, and at least SAND_ROOT_APART from the roots
    already `taken` near it (turned round the vertical until it is)."""
    tilt = SAND_ROOT_TILT[0] + (SAND_ROOT_TILT[1] - SAND_ROOT_TILT[0]) * hash1(seed + 2)
    across = add(flank, tangent, 0.6 * (hash1(seed + 3) - 0.5))
    across = normalize((across[0], 0.0, across[2]))
    for k in range(12):
        sweep_to = turned(across, (0.0, 1.0, 0.0), k * math.radians(30))
        d = normalize(add(scale((0.0, -1.0, 0.0), math.cos(tilt)), sweep_to, math.sin(tilt)))
        if all(math.acos(max(-1.0, min(1.0, dot(d, t)))) >= SAND_ROOT_APART for t in taken):
            return d
    return d


def root_fit(bark, pts):
    """Shares of a root's length, from ROOT_FIT_FROM past where it leaves the rhizome, that stand
    more than ROOT_OFF root radii off the bark, and that run with their middle under it."""
    off = under = total = 0
    walked = 0.0
    for p, q in zip(pts, pts[1:]):
        step = math.dist(p, q)
        k = max(2, int(step / 0.005))
        for j in range(k):
            if walked + step * j / k < ROOT_FIT_FROM:
                continue
            d = bark.nearest(add(p, add(q, p, -1), j / k))[2]
            total += 1
            off += d > ROOT_OFF * ROOT_RADIUS
            under += d < 0
        walked += step
    return off / max(total, 1), under / max(total, 1)


def root_radius(t, angle):
    # A little thicker where it leaves the rhizome.
    return ROOT_RADIUS * (1 + 0.3 * (1 - smoothstep(0.0, 0.2, t))) * (1 - 0.6 * smoothstep(0.6, 1.0, t))


def build_rhizome(wood):
    """The rhizome creeping over the driftwood, laid on its bark, with the roots that grip it; where
    it creeps on onto the sand, the roots there dig into it."""
    bark = Ground(Bark(wood))
    mesh = ([], [], [])
    # Per vertex, how much it rests on the sand (Ground.on_sand): the wallpaper settles it onto
    # its own sand by that much.
    sand = []
    sharp = set()
    paths, scars, sands = [], [], []
    runs = rhizome_paths(bark)
    # Where branches leave a run: a petiole there would start inside the branch's own end.
    junctions = [path[0] for (path, _), (*_, parent) in zip(runs, RHIZOMES) if parent is not None]
    for i, ((path, outs), (name, *_, parent)) in enumerate(zip(runs, RHIZOMES)):
        branch = parent is not None
        points, outs, bud_from = grow_tip(path, outs)
        # Resampling cuts chords across the bark's bumps and the bud may run on into the wood:
        # nothing sits more than half sunk in it.
        points = bark.clear(points, RHIZOME_SUNK * RHIZOME_RADIUS, fixed=1 if branch else 0)
        _, length = lengths(points)
        nodes = run_nodes(length, i)
        points = zigzag(points, outs, length, bud_from, nodes, 1 if branch else 0, i)
        # Pushing each ring off the bark on its own jolts the line from ring to ring: ease it and
        # push again, a few times, so it bends rather than crumples.
        for _ in range(RHIZOME_EASE):
            points = bark.clear(smoothed(points, 1, 2), RHIZOME_SUNK * RHIZOME_RADIUS, fixed=1)
        # The last push leaves a corner wherever one ring sat in a crack: ease once more, letting
        # the line sink a little further rather than kink.
        points = bark.clear(smoothed(points, 1, 2), 0.5 * RHIZOME_SUNK * RHIZOME_RADIUS, fixed=1)
        # A ring just behind each node, or its sharp older edge falls between rings.
        points, outs = with_rings(points, outs, nodes, bud_from)
        # The bud's foot twice over, a hair apart: the bud takes its own cell of the atlas from there.
        base = len(points) - RHIZOME_BUD_STEPS - 1
        points.insert(base + 1, add(points[base], normalize(add(points[base + 1], points[base], -1)), 1e-4))
        outs.insert(base + 1, outs[base])
        weights = bark.on_sand(points)
        points = rest_on_sand(points, weights, lengths(points)[1], bud_from,
                              lambda a, n=lengths(points)[1], b=bud_from, i=i, branch=branch, nodes=nodes:
                              rhizome_radius(a, n, b, math.pi, i, branch, nodes))
        ts, length = lengths(points)
        bud_t = ts[base + 1]
        if length + RUN_SCAR_SHIFT[i % len(RUN_SCAR_SHIFT)] > tex.RHIZOME_UV_LENGTH:
            raise RuntimeError(f"rhizome on {name}: {length:.2f} BL is past RHIZOME_UV_LENGTH")
        # Which way round the flanks are: the scars, and the petioles on them, sit on the flanks.
        tangents = [tangent for tangent, _, _ in frames(points)]
        ups = [normalize(cross(tangent, out)) for tangent, out in zip(tangents, outs)]

        def radius(t, angle, length=length, bud_from=bud_from, i=i, branch=branch, nodes=nodes):
            return rhizome_radius(t * length, length, bud_from, angle, i, branch, nodes)

        def uv(t, around, length=length, mirrored=i % 2 == 1, shift=RUN_SCAR_SHIFT[i % len(RUN_SCAR_SHIFT)],
               bud_t=bud_t):
            if t >= bud_t - 1e-9:
                return stem_uv((t - bud_t) / max(1 - bud_t, 1e-9), around, tex.BUD_U, tex.BUD_V)
            # Odd runs wear the atlas mirrored round, and each starts further along it (run_nodes).
            return stem_uv(1 - ((1 - t) * length + shift) / tex.RHIZOME_UV_LENGTH,
                           1 - around if mirrored else around, RHIZOME_U, tex.RHIZOME_V)

        # The old end is cut square, pale inside like a fresh cut; a branch's sits inside the run
        # it grew from.
        first_face = len(mesh[1])
        merge_into(mesh, sweep(points, radius, RHIZOME_SIDES, uv, ups=ups,
                               caps=(None if branch else 0.0, 0.3), cap_uv=stem_uv(0.875, 0.5, ROOT_U),
                               cut=None if branch else RHIZOME_CUT))
        sand += [w for w in weights for _ in range(RHIZOME_SIDES)] + ([] if branch else weights[:1]) + weights[-1:]

        def weight_at(p, points=points, weights=weights):
            return weights[min(range(len(points)), key=lambda k: math.dist(points[k], p))]

        if not branch:
            # Flat-shaded, so smooth normals do not round the cut into a dome.
            cap = first_face + (len(points) - 1) * RHIZOME_SIDES
            sharp.update(range(cap, cap + RHIZOME_SIDES))
        paths.append([[round(x, 5) for x in p] for p in points])
        sands.append([round(w, 3) for w in weights])
        run_scars, stumps = leaf_scars(points, outs, ups, length, bud_from, branch, i, junctions, weights)
        scars.append(run_scars)
        for n, (at, direction) in enumerate(stumps):
            part = stump(at, direction, 40 * i + n)
            merge_into(mesh, part)
            sand += [weight_at(at)] * len(part[0])
        # Roots grow from the nodes, as a rhizome's do: from some of the older leaf scars, under
        # the rhizome on the side away from the scar, wrapping that way round the wood.
        hang = ROOT_HANG if name == "root.front" else 0.0
        sand_roots = []
        for n, _, node, around, _, _ in nodes:
            seed = i * 100 + n
            at, k, _ = at_along(points, node)
            # Lying on the sand, it roots right behind its tip.
            bare = SAND_ROOT_BARE if weight_at(at) > 0.5 else bud_from * ROOT_BARE[i]
            if (node < (0.12 if branch else 0.03) or node > bud_from - bare
                    or hash1(seed + 17) > ROOT_NODE_SHARE):
                continue
            flank = scale(ups[k], -1 if around < 0.5 else 1)
            tangent = normalize(add(points[k + 1], points[k], -1))
            turn = -1 if dot(cross(tangent, outs[k]), flank) > 0 else 1
            for extra in range(1 + (hash1(seed + 19) < ROOT_SECOND)):
                anchor = add(add(at, outs[k], -0.6 * RHIZOME_RADIUS), flank, -0.3 * RHIZOME_RADIUS)
                anchor = add(anchor, tangent, 0.02 * extra)
                if weight_at(at) > 0.5:
                    direction = sand_root_direction(scale(flank, -1), tangent, seed + 7 * extra,
                                                    [d for q, d in sand_roots if math.dist(q, at) < 0.1])
                    sand_roots.append((at, direction))
                    part = sweep(sand_root(add(at, tangent, 0.02 * extra), direction), root_radius,
                                 ROOT_SIDES, lambda t, a: stem_uv(t, a, ROOT_U), caps=(None, 0.3))
                    merge_into(mesh, part)
                    sand += [1.0] * len(part[0])
                    continue
                pts = root_path(bark.bark, anchor, outs[k], tangent, seed + 7 * extra,
                                hash1(7 * seed + 5) < hang, turn)
                # A stub of a root, all pale tip, reads as a staple.
                # ...and one standing off the bark reads as a staple or a paper clip.
                off, under = root_fit(bark.bark, pts)
                if lengths(pts)[1] < ROOT_SHORTEST or off > ROOT_OFF_SHARE or under > ROOT_UNDER_SHARE:
                    continue
                part = sweep(pts, root_radius, ROOT_SIDES, lambda t, a: stem_uv(t, a, ROOT_U), caps=(None, 0.3))
                merge_into(mesh, part)
                sand += [weight_at(at)] * len(part[0])
    if len(sand) != len(mesh[0]):
        raise RuntimeError(f"rhizome: {len(sand)} sand weights for {len(mesh[0])} vertices")
    obj = add_mesh("rhizome", *mesh, attributes={"_sand": sand}, sharp=sharp)
    # The rhizome's middle lines (three.js axes, body lengths), how much each of their points
    # rests on the sand, and the leaf scars petioles start on.
    obj["paths"] = paths
    obj["sand"] = sands
    obj["scars"] = scars
    obj["radius"] = RHIZOME_RADIUS
    return obj


# ---------------------------------------------------------------------------------------------
# Suction cup


# Profile (x, r) in body lengths, from the middle of the face pressed to the glass, round the
# rim, over the dome to the knob the hammock's stem hangs from. Revolved about X.
CUP_PROFILE = (
    (0.0, 0.085), (-0.006, 0.086), (-0.012, 0.080), (-0.020, 0.065), (-0.026, 0.045),
    (-0.030, 0.028), (-0.034, 0.022), (-0.052, 0.022), (-0.058, 0.016),
)
CUP_SIDES = 20
CUP_STEM_ANCHOR = (-0.045, 0.0, -0.02)
CUP_STEM_RADIUS = 0.02


def build_cup():
    verts = [(0.0, 0.0, 0.0)]
    for x, r in CUP_PROFILE:
        for k in range(CUP_SIDES):
            angle = 2 * math.pi * k / CUP_SIDES
            verts.append((x, r * math.cos(angle), r * math.sin(angle)))
    knob = len(verts)
    verts.append((-0.060, 0.0, 0.0))
    faces = []
    for k in range(CUP_SIDES):
        k1 = (k + 1) % CUP_SIDES
        faces.append((0, 1 + k1, 1 + k))
    for i in range(len(CUP_PROFILE) - 1):
        for k in range(CUP_SIDES):
            k1 = (k + 1) % CUP_SIDES
            a, b = 1 + i * CUP_SIDES, 1 + (i + 1) * CUP_SIDES
            faces.append((a + k, a + k1, b + k1, b + k))
    last = 1 + (len(CUP_PROFILE) - 1) * CUP_SIDES
    for k in range(CUP_SIDES):
        k1 = (k + 1) % CUP_SIDES
        faces.append((last + k, last + k1, knob))
    obj = add_mesh("cup", verts, faces)
    obj["stem_anchor"] = gltf(CUP_STEM_ANCHOR)
    obj["stem_radius"] = CUP_STEM_RADIUS
    return obj


# ---------------------------------------------------------------------------------------------
# Scene, materials, export


def scene_collection():
    """Everything exported lives here; other objects in the scene (cameras, previews) stay."""
    scene = bpy.data.scenes[SCENE]
    decor = bpy.data.collections.get(DECOR)
    if decor is None:
        decor = bpy.data.collections.new(DECOR)
    if decor.name not in scene.collection.children:
        scene.collection.children.link(decor)
    return decor


def add_mesh(name, verts, faces, uvs=None, attributes=None, sharp=()):
    """A mesh object in the decor collection; faces listed in `sharp` are flat-shaded."""
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    if len(mesh.polygons) != len(faces):
        raise RuntimeError(f"{name}: {len(faces) - len(mesh.polygons)} faces were dropped")
    if uvs is not None:
        layer = mesh.uv_layers.new(name="UVMap")
        for poly, face_uvs in zip(mesh.polygons, uvs):
            for loop, uv in zip(poly.loop_indices, face_uvs):
                layer.data[loop].uv = uv
    for attr_name, values in (attributes or {}).items():
        attr = mesh.attributes.new(attr_name, "FLOAT", "POINT")
        attr.data.foreach_set("value", values)
    for poly in mesh.polygons:
        poly.use_smooth = poly.index not in sharp
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    scene_collection().objects.link(obj)
    # A safety net over the winding above: flipping keeps each corner's UV.
    recalc_outward(obj)
    return obj


def recalc_outward(obj):
    import bmesh

    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()


def fresh_scene():
    scene = bpy.data.scenes.get(SCENE)
    if scene is None and bpy.app.background:
        # Headless, operators such as the exporter run on the context's scene: build in that
        # one, cleared of the startup file's cube, camera and light.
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


def assign(objects, mat):
    for obj in objects:
        obj.data.materials.clear()
        obj.data.materials.append(mat)


def clay_materials(plant, cup):
    """Flat grey, for judging shape alone."""
    mat, _, bsdf = betta.fresh_material("clay.leaf")
    bsdf.inputs["Base Color"].default_value = (0.40, 0.42, 0.40, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.5
    assign(plant, mat)
    cup_materials(cup, "clay.cup")


def cup_materials(cup, name="decor.cup"):
    mat, _, bsdf = betta.fresh_material(name)
    bsdf.inputs["Base Color"].default_value = (0.62, 0.70, 0.68, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.3
    bsdf.inputs["Alpha"].default_value = 0.55
    mat.surface_render_method = "BLENDED"
    assign([cup], mat)


LEAF_ROUGHNESS = 0.35


def painted_materials(plant, cup, size=512):
    """One material for every leaf and the rhizome: colour and normal atlases (decor_textures),
    roughness and metallic as plain values. The cup is clear plastic without textures."""
    color, normal = tex.leaf_atlas(size)
    mat, tree, bsdf = betta.fresh_material("decor.leaf")
    # A live Blender keeps the material between builds: drop the last build's texture nodes.
    for node in [n for n in tree.nodes if n.type in ("TEX_IMAGE", "NORMAL_MAP")]:
        tree.nodes.remove(node)
    base = betta.texture_node(tree, betta.image("decor.leaf.color", color, "sRGB"), -700, 300, "EXTEND")
    tree.links.new(base.outputs["Color"], bsdf.inputs["Base Color"])
    bumps = betta.texture_node(tree, betta.image("decor.leaf.normal", normal, "Non-Color"), -700, -100, "EXTEND")
    normal_map = tree.nodes.new("ShaderNodeNormalMap")
    normal_map.location = (-400, -100)
    tree.links.new(bumps.outputs["Color"], normal_map.inputs["Color"])
    tree.links.new(normal_map.outputs["Normal"], bsdf.inputs["Normal"])
    bsdf.inputs["Roughness"].default_value = LEAF_ROUGHNESS
    bsdf.inputs["Metallic"].default_value = 0.0
    # Closed blades: only their outsides ever show.
    mat.use_backface_culling = True
    assign(plant, mat)
    cup_materials(cup)


def build(clay=False):
    fresh_scene()
    leaves = [build_leaf(name, shape) for name, shape in LEAVES.items()]
    wood = build_driftwood()
    rhizome = build_rhizome(wood)
    cup = build_cup()
    if clay:
        clay_materials([*leaves, rhizome, wood], cup)
    else:
        painted_materials([*leaves, rhizome, wood], cup)
    return leaves, rhizome, wood, cup


def report():
    for obj in scene_collection().objects:
        if obj.type != "MESH":
            continue
        tris = sum(len(p.vertices) - 2 for p in obj.data.polygons)
        extras = {k: str(v.to_list() if hasattr(v, "to_list") else v)[:80] for k, v in obj.items()}
        print(f"{obj.name}: {tris} tris {extras}")


def export(path):
    """Writes the parts alone as .glb, with `_sway` and the extras; previews stay out. Returns
    the file size in bytes. See build_betta.export for why the window is borrowed."""
    scene = bpy.data.scenes[SCENE]
    override = {}
    if bpy.context.scene != scene:
        window = next((w for w in bpy.context.window_manager.windows if w.scene == scene), None)
        if window is None:
            raise RuntimeError(f"no window shows the {SCENE} scene")
        override = {"window": window}
    with bpy.context.temp_override(**override):
        layer = bpy.context.view_layer
    parts = set(scene_collection().objects)
    options = dict(
        filepath=os.path.abspath(path),
        export_format="GLB",
        use_selection=True,
        export_attributes=True,
        export_extras=True,
        export_normals=True,
        export_tangents=False,
        export_texcoords=True,
        export_materials="EXPORT",
        export_yup=True,
        export_cameras=False,
        export_lights=False,
        export_animations=False,
    )
    known = bpy.ops.export_scene.gltf.get_rna_type().properties.keys()
    missing = [k for k in options if k not in known]
    if missing:
        raise RuntimeError(f"this glTF exporter has no {missing}")
    selected = {o for o in scene.objects if o.select_get(view_layer=layer)}
    for o in scene.objects:
        o.select_set(o in parts, view_layer=layer)
    try:
        with bpy.context.temp_override(**override):
            bpy.ops.export_scene.gltf(**options)
    finally:
        for o in scene.objects:
            o.select_set(o in selected, view_layer=layer)
    return os.path.getsize(options["filepath"])


def main(argv):
    build(clay="--clay" in argv)
    report()
    if "--out" in argv:
        path = argv[argv.index("--out") + 1]
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        print(f"{path}: {export(path) / 1e6:.2f} MB (limit 1.5 MB)")


if __name__ == "__main__":
    main(sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else [])
