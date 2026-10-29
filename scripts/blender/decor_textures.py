"""Paints the BettaByte decor atlas with numpy, straight into the UV layout that build_decor.py
assigns, so nothing is baked and every texel is reproducible. Colours are sRGB in 0..1; arrays
are (rows bottom-up, columns, channels), Blender's image order.

Atlas, in glTF UVs (v down) as docs/decor-model-spec.md gives it:
  - v 0.00-0.62: blade, upper side. u runs from the base (0) to the tip (1), v 0.31 is the midrib.
  - v 0.62-0.80: blade, underside; v 0.71 is the midrib.
  - v 0.80-0.958: the rhizome, u 0.02-0.98 (its growing tip at 0.98), round it v 0.803-0.953.
  - v 0.958-1.00: u 0-0.50 petioles (rhizome end first), u 0.50-0.72 roots (tip at 0.70) and
    u 0.72-0.82 the rhizome's bud (its foot at 0.74, its point at 0.80), round them v 0.964-0.994;
    u 0.82-1 plain white for the driftwood, whose colour is its `_bark` attribute (it samples one
    texel, so it never reaches a smaller mipmap).
Outside its region every texel repeats the region's edge, so mipmaps never mix in a neighbour.
"""

import numpy as np

TOP_MID, TOP_HALF = 0.31, 0.298
UNDER_MID, UNDER_HALF = 0.71, 0.082
BLADE_U = (0.008, 0.992)
# The rhizome has most of the bottom of the atlas: its scars need texels to show.
RHIZOME_U = (0.02, 0.98)
RHIZOME_V = (0.803, 0.953)
PETIOLE_U = (0.02, 0.48)
PETIOLE_V = (0.964, 0.994)
ROOT_U = (0.52, 0.70)
ROOT_V = PETIOLE_V
BUD_U = (0.74, 0.80)
BUD_V = PETIOLE_V
WOOD_UV = (0.91, 0.98)
# The atlas's rhizome cell before it grew (u 0.52-0.93): noise is sampled in its coordinates so the
# rhizome's wrinkles and fibres keep their size in body lengths.
LEGACY_U = (0.52, 0.93)
# Rhizome UVs run in body lengths back from the growing tip, the same for every run, so a scar or
# the green of new growth is as long on a short run as on a long one.
RHIZOME_UV_LENGTH = 1.5
RHIZOME_RADIUS = 0.042  # build_decor.RHIZOME_RADIUS
TOP_END, UNDER_END, STRIP = 0.62, 0.80, 0.958
PETIOLE_END, ROOT_END, BUD_END = 0.50, 0.72, 0.82

# Upper side: dark, glossy green, a paler sunken midrib, veins a shade lighter than the blade.
TOP = np.array([0.14, 0.29, 0.12])
TOP_NEAR_RIB = np.array([0.17, 0.33, 0.14])
TOP_VEIN = np.array([0.22, 0.38, 0.16])
TOP_MIDRIB = np.array([0.40, 0.52, 0.24])
MARGIN = np.array([0.20, 0.33, 0.14])
# Underside: paler, with raised, lighter veins.
UNDER = np.array([0.30, 0.42, 0.20])
UNDER_VEIN = np.array([0.44, 0.54, 0.29])
# Petioles: green, browner where they leave the rhizome. The rhizome: olive brown, greener toward
# the growing tip, darker where old leaves fell. Roots: grey brown, pale at the tip.
PETIOLE = np.array([0.22, 0.33, 0.13])
PETIOLE_FOOT = np.array([0.25, 0.31, 0.14])  # greener than the rhizome it leaves
RHIZOME = np.array([0.28, 0.30, 0.15])  # olive, not the pink-brown of an earthworm
RHIZOME_TIP = np.array([0.27, 0.32, 0.15])
RHIZOME_SCAR = np.array([0.24, 0.21, 0.13])
RHIZOME_SHEATH = np.array([0.42, 0.36, 0.22])  # the pale rim a fallen leaf's sheath leaves
RHIZOME_OLD = np.array([0.29, 0.26, 0.14])  # olive brown, past the last leaves; lighter and it melts into the wood
# Close to the bark they grip, so they read as part of the wood, not as dark legs on it.
ROOT = np.array([0.36, 0.31, 0.22])
BUD = np.array([0.36, 0.40, 0.20])  # a sheathed shoot, paler than the rhizome
ROOT_TIP = np.array([0.44, 0.41, 0.31])

# Veins: secondary veins leave the midrib at about 55 degrees and swing toward the tip as they
# near the margin, roughly every VEIN_SPACING of the blade's length.
VEIN_SPACING = 0.055
VEIN_WIDTH = 0.005
# Leaf scars: each a short crescent on one flank, mostly alternating as the leaves did, about this
# far apart (BL) but unevenly, so no rhythm can be counted along the rhizome. The newest sits
# right behind the bud, where the newest leaf grows.
SCAR_SPACING = 0.045
SCAR_FIRST = 0.015
SCAR_SIDE = 0.15  # `around` of a scar's middle on one flank; 1 - SCAR_SIDE on the other
SCAR_GAP_SAME = 0.042  # BL: least gap between scars on one flank (a radius apart)...
SCAR_GAP_ACROSS = 0.050  # ...and on opposite flanks
SCAR_WIDTH = 6.0 / 512 / (RHIZOME_U[1] - RHIZOME_U[0]) * RHIZOME_UV_LENGTH  # 6 texels (0.018 BL): any less is lost at a glance
# The rhizome's heights are scaled by how many more texels it has than it had (LEGACY_U, 31 round):
# normals come from slopes per texel.
RHIZOME_RELIEF = 2.4
NORMAL_STRENGTH = 2.2


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def mix(a, b, t):
    t = np.asarray(t)[..., None]
    return np.asarray(a) * (1.0 - t) + np.asarray(b) * t


def value_noise(x, y, cells, seed):
    """Smooth 0..1 noise that tiles over the unit square with `cells` cells."""
    rng = np.random.default_rng(seed)
    grid = rng.random((cells + 1, cells + 1))
    grid[-1, :] = grid[0, :]
    grid[:, -1] = grid[:, 0]
    gx = (x % 1.0) * cells
    gy = (y % 1.0) * cells
    ix = np.floor(gx).astype(int)
    iy = np.floor(gy).astype(int)
    fx = smoothstep(0.0, 1.0, gx - ix)
    fy = smoothstep(0.0, 1.0, gy - iy)
    a = grid[iy, ix] * (1 - fx) + grid[iy, ix + 1] * fx
    b = grid[iy + 1, ix] * (1 - fx) + grid[iy + 1, ix + 1] * fx
    return a * (1 - fy) + b * fy


def reference_half_width(s):
    """About how wide a blade is at s (blade lengths); veins are drawn in real proportions with it."""
    return 0.26 * np.maximum(np.sin(np.pi * np.clip(s, 0.0, 1.0)) ** 0.55, 0.04)


def veins(s, a):
    """Masks (0..1) of the midrib, the secondary veins and the vein along the margin at blade
    coordinates s (base 0 to tip 1) and a (margin -1 to +1)."""
    w = reference_half_width(s)
    y = np.abs(a) * w
    midrib_width = 0.011 * (1 - 0.7 * s) + 0.002
    midrib = np.exp(-((y / midrib_width) ** 2) * 1.5)
    # Where the secondary vein through this point leaves the midrib.
    swing = np.abs(a)
    start = s - w * (0.7 * swing + 1.1 * swing**2.2)
    # The two sides alternate rather than mirror.
    phase = start / VEIN_SPACING + np.where(a < 0, 0.5, 0.0)
    jitter = 0.18 * (value_noise(start * 3.0, np.sign(a) * 0.37, 8, 11) - 0.5)
    offset = (phase + jitter + 0.5) % 1.0 - 0.5
    # Measured across the vein, which runs at about 55 degrees to the midrib.
    across = np.abs(offset) * VEIN_SPACING * 0.75
    secondary = np.exp(-((across / VEIN_WIDTH) ** 2))
    secondary *= smoothstep(0.02, 0.06, start) * (1 - smoothstep(0.9, 0.98, s))
    secondary *= smoothstep(0.03, 0.12, np.abs(a)) * (1 - smoothstep(0.86, 0.96, np.abs(a)))
    marginal = np.exp(-(((np.abs(a) - 0.93) / 0.012) ** 2)) * 0.6 * (1 - smoothstep(0.9, 0.99, s))
    return midrib, secondary, marginal


def blade_color(s, a, underside, u, v):
    midrib, secondary, marginal = veins(s, a)
    mottle = value_noise(u * 1.0, v * 1.0, 6, 3) - 0.5
    speckle = value_noise(u * 1.0, v * 1.0, 64, 5) - 0.5
    if underside:
        color = mix(UNDER, UNDER_VEIN, np.clip(1.2 * midrib + 0.8 * secondary + 0.4 * marginal, 0, 1))
    else:
        color = mix(TOP, TOP_NEAR_RIB, np.exp(-np.abs(a) * 4.0))
        color = mix(color, TOP_VEIN, 0.55 * secondary + 0.35 * marginal)
        color = mix(color, TOP_MIDRIB, midrib)
        color = mix(color, MARGIN, smoothstep(0.95, 1.0, np.abs(a)))
    return color * (1.0 + 0.10 * mottle + 0.05 * speckle)[..., None]


def blade_height(s, a, underside, u, v):
    midrib, secondary, marginal = veins(s, a)
    fine = value_noise(u, v, 96, 7) - 0.5
    if underside:
        return 1.0 * midrib + 0.6 * secondary + 0.3 * marginal + 0.05 * fine
    # Anubias veins sit in shallow grooves on top, the blade puckering a little between them.
    return -0.9 * midrib - 0.35 * secondary - 0.2 * marginal + 0.06 * fine


def leaf_scars():
    """Every leaf scar: how far back from the growing tip it is (BL), the flank it sits on
    (`around`: 0 faces away from the wood; SCAR_SIDE or 1 - SCAR_SIDE) and how deep it is
    (0..1). build_decor puts the petioles on the same scars."""
    rng = np.random.default_rng(17)
    # High on the flanks, where a rhizome lying on wood shows them, not at its sides' edge.
    scars, back, side = [], SCAR_FIRST, SCAR_SIDE
    while back < RHIZOME_UV_LENGTH:
        # Unevenly worn, and now and then two in a row on one flank: strict alternation reads as a
        # caterpillar's segments.
        scars.append((back, side + 0.08 * (rng.random() - 0.5), 0.25 + 0.75 * rng.random()))
        switch = rng.random() < 0.75
        if switch:
            side = 1.0 - side
        step = SCAR_SPACING * (1.0 + 1.0 * (rng.random() - 0.5)) * (1.8 if rng.random() < 0.15 else 1.0)
        # Never so close that two read as opposite leaves: across the rhizome the slant of the
        # scars (rhizome_marks) closes the gap by up to 0.018 BL.
        back += max(step, SCAR_GAP_ACROSS if switch else SCAR_GAP_SAME)
    return scars


def rhizome_marks(u, around):
    """The leaf scars (0..1): a thin line on one flank, and the pale raised lip each leaves on its
    older side."""
    back = (1.0 - np.clip((u - RHIZOME_U[0]) / (RHIZOME_U[1] - RHIZOME_U[0]), 0.0, 1.0)) * RHIZOME_UV_LENGTH
    # Scars run slantwise round the rhizome, not straight across like a worm's rings.
    back = back + 0.3 * RHIZOME_RADIUS * np.sin(2 * np.pi * around)
    scar = np.zeros_like(back)
    lip = np.zeros_like(back)
    for at, flank, depth in leaf_scars():
        off = np.abs(around - flank)
        # Short, on the flank only: seen from the side, anything wider spans the rhizome as a ring.
        reach = depth * (1.0 - smoothstep(0.06, 0.11, np.minimum(off, 1.0 - off)))
        d = (back - at) / SCAR_WIDTH
        scar = np.maximum(scar, reach * np.exp(-(d**2)))
        # Broad and low: a narrow, high lip catches raking light as a row of beads.
        lip = np.maximum(lip, reach * np.exp(-(((d - 2.6) / 1.6) ** 2)))
    return back, scar, lip


def legacy_u(back):
    """The atlas u a point `back` BL from the tip had in the old, smaller rhizome cell."""
    return LEGACY_U[0] + (LEGACY_U[1] - LEGACY_U[0]) * (1.0 - back / RHIZOME_UV_LENGTH)


def rhizome_wrinkles(x, around):
    """Wrinkles running along the rhizome (-0.5..0.5): about 0.1 BL long, a tenth of the way round
    across; any longer and the skin looks like pinched clay. `x` is legacy_u."""
    return value_noise(x * 3.2, around, 10, 23) - 0.5


def rhizome_streaks(x, around):
    """Fine streaks along the rhizome (-0.5..0.5): about 4 texels across, 20-40 long."""
    return value_noise(x * 2.1, around, 19, 31) - 0.5


def rhizome_fibres(x, around):
    """Fine fibres along the rhizome (-0.5..0.5), its corky grain."""
    return value_noise(x * 3.0, around, 8, 29) - 0.5


def rhizome_color(u, around):
    back, scar, lip = rhizome_marks(u, around)
    x = legacy_u(back)
    mottle = value_noise(x * 3.0, around, 4, 19) - 0.5
    # Green only between the newest leaves; brown soon after.
    rhizome = mix(RHIZOME, RHIZOME_TIP, 1.0 - smoothstep(0.03, 0.25, back))
    rhizome = mix(rhizome, RHIZOME_OLD, smoothstep(0.25, 0.8, back))
    # A pale lip and a thin darker line, never a dark ring.
    rhizome = mix(rhizome, RHIZOME_SHEATH, 0.3 * lip)
    rhizome = mix(rhizome, RHIZOME_SCAR, 0.5 * scar)
    # Paler corky patches here and there: the skin is weathered, not evenly dyed.
    patches = np.maximum(0.0, value_noise(x * 2.0, around, 6, 37) - 0.5)
    rhizome = rhizome * (1.0 + 0.3 * mottle + 0.6 * patches + 0.08 * rhizome_wrinkles(x, around)
                         + 0.10 * rhizome_fibres(x, around) * smoothstep(0.1, 0.5, back)
                         + 0.3 * rhizome_streaks(x, around))[..., None]
    # Toward the bud (which has a cell of its own, bud_color): sheathed like a petiole's foot.
    return mix(rhizome, PETIOLE_FOOT, 1.0 - smoothstep(0.0, 0.06, back))


def rhizome_height(u, around):
    back, scar, lip = rhizome_marks(u, around)
    x = legacy_u(back)
    # New growth is smooth; the fibres of the corky skin come with age.
    fibres = 0.6 * rhizome_fibres(x, around) * smoothstep(0.1, 0.5, back)
    return RHIZOME_RELIEF * (-0.25 * scar + 0.25 * lip + 0.5 * rhizome_wrinkles(x, around) + fibres)


def petiole_color(u, around):
    t = np.clip((u - PETIOLE_U[0]) / (PETIOLE_U[1] - PETIOLE_U[0]), 0.0, 1.0)
    streak = value_noise(u * 1.0, around * 0.25, 24, 13) - 0.5
    return mix(PETIOLE_FOOT, PETIOLE, smoothstep(0.0, 0.35, t)) * (1.0 + 0.12 * streak)[..., None]


def petiole_height(u, around):
    return 0.15 * np.sin(around * 2 * np.pi * 3)


def root_color(u, around):
    t = np.clip((u - ROOT_U[0]) / (ROOT_U[1] - ROOT_U[0]), 0.0, 1.0)
    streak = value_noise(u * 1.0, around * 0.25, 24, 13) - 0.5
    # Pale only right at the tip: more and they read as snapped-off white twigs.
    return mix(ROOT, ROOT_TIP, smoothstep(0.9, 1.0, t)) * (1.0 + 0.1 * streak)[..., None]


def bud_color(u, around):
    """The bud: coloured on from the rhizome's foot (PETIOLE_FOOT) to a paler sheathed point, with
    the pale rim of its sheath slanting half way round, not a dark ring round its neck. The cell's
    margin keeps the foot's colour."""
    t = np.clip((u - BUD_U[0]) / (BUD_U[1] - BUD_U[0]), 0.0, 1.0)
    streak = value_noise(u * 1.0, around * 0.25, 24, 13) - 0.5
    bud = mix(PETIOLE_FOOT, BUD, smoothstep(0.3, 1.0, t)) * (1.0 + 0.08 * streak)[..., None]
    # A rim from the foot up the bud by about a radius on one side, faint on the other half.
    rim_at = 0.08 + 0.55 * (0.5 + 0.5 * np.sin(2 * np.pi * around))
    half = smoothstep(-0.2, 0.3, np.sin(2 * np.pi * around))
    texel = 1.0 / ((BUD_U[1] - BUD_U[0]) * 512)
    rim = half * np.exp(-(((t - rim_at) / (1.5 * texel)) ** 2))
    return mix(bud, RHIZOME_SHEATH, 0.6 * rim)


def leaf_atlas(size=512):
    """The colour (RGB) and normal (tangent space, +Y up the image) atlases, bottom-up rows."""
    rows, cols = np.mgrid[0:size, 0:size] + 0.5
    u = cols / size
    v = 1.0 - rows / size  # glTF v of each row (row 0 is the bottom of the image)
    s = np.clip((u - BLADE_U[0]) / (BLADE_U[1] - BLADE_U[0]), 0.0, 1.0)
    a_top = np.clip((v - TOP_MID) / TOP_HALF, -1.0, 1.0)
    a_under = np.clip((v - UNDER_MID) / UNDER_HALF, -1.0, 1.0)
    around_rhizome = np.clip((v - RHIZOME_V[0]) / (RHIZOME_V[1] - RHIZOME_V[0]), 0.0, 1.0)
    around_stem = np.clip((v - PETIOLE_V[0]) / (PETIOLE_V[1] - PETIOLE_V[0]), 0.0, 1.0)
    u_rhizome = np.clip(u, RHIZOME_U[0], RHIZOME_U[1])

    regions = {
        "top": v < TOP_END,
        "under": (v >= TOP_END) & (v < UNDER_END),
        "rhizome": (v >= UNDER_END) & (v < STRIP),
        "petiole": (v >= STRIP) & (u < PETIOLE_END),
        "root": (v >= STRIP) & (u >= PETIOLE_END) & (u < ROOT_END),
        "bud": (v >= STRIP) & (u >= ROOT_END) & (u < BUD_END),
        "wood": (v >= STRIP) & (u >= BUD_END),
    }
    color = np.zeros((size, size, 3))
    height = np.zeros((size, size))
    r = regions
    color[r["top"]] = blade_color(s, a_top, False, u, v)[r["top"]]
    height[r["top"]] = blade_height(s, a_top, False, u, v)[r["top"]]
    color[r["under"]] = blade_color(s, a_under, True, u, v)[r["under"]]
    height[r["under"]] = blade_height(s, a_under, True, u, v)[r["under"]]
    color[r["rhizome"]] = rhizome_color(u_rhizome, around_rhizome)[r["rhizome"]]
    height[r["rhizome"]] = rhizome_height(u_rhizome, around_rhizome)[r["rhizome"]]
    color[r["petiole"]] = petiole_color(u, around_stem)[r["petiole"]]
    height[r["petiole"]] = petiole_height(u, around_stem)[r["petiole"]]
    color[r["root"]] = root_color(u, around_stem)[r["root"]]
    color[r["bud"]] = bud_color(u, around_stem)[r["bud"]]
    color[r["wood"]] = 1.0

    # Slopes in texels: along u is +x; rows run bottom-up, so along the rows is +y (Blender v).
    dy, dx = np.gradient(height)
    for region in regions.values():
        # No slope across a region's edge.
        dy[region & ~(np.roll(region, 1, axis=0) & np.roll(region, -1, axis=0))] = 0.0
        dx[region & ~(np.roll(region, 1, axis=1) & np.roll(region, -1, axis=1))] = 0.0
    n = np.stack([-NORMAL_STRENGTH * dx, -NORMAL_STRENGTH * dy, np.ones_like(dx)], axis=-1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    return np.clip(color, 0.0, 1.0), n * 0.5 + 0.5
