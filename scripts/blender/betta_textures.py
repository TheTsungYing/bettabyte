"""Paints the BettaByte fish textures with numpy, straight into the UV layout that build_betta.py
assigns, so nothing is baked and every texel is reproducible. Colours are sRGB in 0..1.

Body atlas, one texture set shared by the body, eyes, gill covers and gill membrane:
  - body:       x = u / U_MAX, y in [0, BODY_V) = angle around the body, starting at the belly
  - gill cover: COVER_RECT, spanned by the cover patch's (a, b)
  - membrane:   MEMBRANE_RECT, spanned by (s, w)
  - eye:        EYE_DISC, the outward hemisphere seen face-on
Fin texture: a strip that tiles across the rays, RAYS_PER_TILE primary rays per tile. Long fins
use FIN_BAND_LONG (t = 0 at the root to 1 at the rim), pectorals FIN_BAND_PECTORAL.
"""

import math

import numpy as np

# Regions sit at least 16 px apart at 1024, and every texel between them is filled from its
# nearest region, so mipmaps never mix in a neighbour or black.
BODY_V = 0.70
COVER_RECT = (0.0, 0.74, 0.46, 0.86)
MEMBRANE_RECT = (0.54, 0.74, 1.0, 0.86)
EYE_DISC = (0.08, 0.935, 0.05)
FIN_BAND_LONG = (0.012, 0.488)
FIN_BAND_PECTORAL = (0.512, 0.988)
# More rays per tile means fewer repeats across a fin, so less sideways squeeze where the rays
# converge at the root, and gentler mipmapping there.
RAYS_PER_TILE = 16


def rect_uv(rect, a, b):
    x0, y0, x1, y1 = rect
    return (x0 + (x1 - x0) * a, y0 + (y1 - y0) * b)


def padded(lo, hi, size, pad):
    """Pixel range [lo, hi) of a 0..1 span, grown by `pad` pixels and kept inside the image."""
    return max(int(math.floor(lo * size)) - pad, 0), min(int(math.ceil(hi * size)) + pad, size)


def rect_pixels(rect, size, pad):
    """Pixel grid over a rect plus padding, and the rect's (a, b) there, clamped to 0..1."""
    x0, y0 = padded(rect[0], rect[2], size, pad)[0], padded(rect[1], rect[3], size, pad)[0]
    x1, y1 = padded(rect[0], rect[2], size, pad)[1], padded(rect[1], rect[3], size, pad)[1]
    ys, xs = np.mgrid[y0:y1, x0:x1] + 0.5
    a = np.clip((xs / size - rect[0]) / (rect[2] - rect[0]), 0.0, 1.0)
    b = np.clip((ys / size - rect[1]) / (rect[3] - rect[1]), 0.0, 1.0)
    return (slice(y0, y1), slice(x0, x1)), a, b


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def mix(a, b, t):
    t = np.asarray(t)[..., None]
    return np.asarray(a) * (1.0 - t) + np.asarray(b) * t


def hash2(i, j):
    return np.modf(np.abs(np.sin(i * 12.9898 + j * 78.233) * 43758.5453))[0]


def value_noise(x, y, seed=0.0, period=None):
    """Smooth 0..1 noise on a unit lattice; with `period`, it repeats every `period` cells in x,
    for textures that tile."""
    xi, yi = np.floor(x), np.floor(y)
    fx, fy = x - xi, y - yi
    fx, fy = fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)

    def column(dx):
        return np.mod(xi + dx, period) if period else xi + dx

    corner = [hash2(column(dx) + seed * 17.0, yi + dy - seed * 31.0) for dy in (0, 1) for dx in (0, 1)]
    bottom = corner[0] + (corner[1] - corner[0]) * fx
    top = corner[2] + (corner[3] - corner[2]) * fx
    return bottom + (top - bottom) * fy


# ---------------------------------------------------------------------------------------------
# Body skin


BLUE_LIGHT = (0.03, 0.22, 0.86)
BLUE_DARK = (0.0, 0.04, 0.22)
BLUE_GLINT = (0.12, 0.48, 1.0)
BACK = (0.03, 0.11, 0.30)
BELLY = (0.18, 0.32, 0.56)
HEAD = (0.27, 0.20, 0.14)
HEAD_DARK = (0.11, 0.08, 0.065)
HEAD_COPPER = (0.42, 0.27, 0.16)
HEAD_MARBLE = (0.46, 0.38, 0.30)
HEAD_SPECK = (0.55, 0.42, 0.24)
# The wallpaper lights the tank from above, so the fish's side reads about a quarter darker than
# in the Blender preview, and the head nearly black against the water. The head is lifted by
# this much: sRGB x1.2 brightens its mostly diffuse shading in the wallpaper by about 17%
# lightness. The body is metal and catches the environment instead.
HEAD_GAIN = 1.2
# Dark bronze: a pale iris reads as the white of a cartoon eye.
IRIS = (0.30, 0.23, 0.15)
HEAD_NET_DARK = (0.08, 0.06, 0.06)
GILL_RED = (0.30, 0.04, 0.06)
CHEEK = (0.20, 0.22, 0.30)
FLECK = (0.20, 0.40, 0.80)
MOUTH = (0.07, 0.05, 0.04)
LIP = (0.42, 0.30, 0.22)
CHAMBER = (0.36, 0.04, 0.05)
GILL_SLIT = (0.05, 0.05, 0.10)
# Matches the flank, so the thin tail cap and the fleshy fin bases continue the body.
FIN_ROOT = (0.05, 0.22, 0.66)

SCALE_PITCH = (0.019, 0.017)  # along the body, around it (body lengths)
# Each region of the atlas is painted this many pixels past its edges, so texture filtering at
# a region's border never pulls in its neighbour or the empty background.
PAD = 6


class Profiles:
    """The body's cross-section profiles sampled densely, for vectorised lookups."""

    def __init__(self, geo, samples=2048):
        self.u = np.linspace(0.0, geo.U_MAX, samples)
        sections = np.array([geo.body_section(u) for u in self.u])
        self.top, self.bottom, self.width = sections.T
        a, b = self.width, (self.top - self.bottom) / 2
        self.perimeter = math.pi * (3 * (a + b) - np.sqrt((3 * a + b) * (a + 3 * b)))
        # Scale size along the body: small behind the head and toward the peduncle, largest
        # mid-flank, as on the real fish. `scale_u` is u measured in those local scale sizes.
        self.scale_size = 0.75 + 0.35 * smoothstep(0.38, 0.5, self.u) * (1 - smoothstep(0.82, 0.95, self.u))
        step = np.diff(self.u, prepend=0.0)
        self.scale_u = np.cumsum(step / self.scale_size)
        # ... and around it: smaller on the belly. `scale_phi` is phi measured the same way.
        self.phi = np.linspace(0.0, 2.5 * math.pi, samples)
        size_around = 1.0 - 0.25 * smoothstep(0.4, 0.8, np.cos(self.phi))
        self.scale_phi = np.cumsum(np.diff(self.phi, prepend=0.0) / size_around)

    def at(self, u):
        return tuple(np.interp(u, self.u, p) for p in (self.top, self.bottom, self.width, self.perimeter))

    def scale_coords(self, u, phi, perimeter):
        """(along, around) in body lengths, stretched so a fixed scale pitch there gives scales
        that vary in size over the body."""
        size = np.interp(u, self.u, self.scale_size)
        along = np.interp(u, self.u, self.scale_u)
        around = np.interp(phi, self.phi, self.scale_phi) / (2 * math.pi) * perimeter / size
        return along, around


def scales(u, arc):
    """Overlapping scales in (along, around) body lengths. Front scales lie over the ones behind,
    so each pixel shows the frontmost scale covering it. Returns (distance from that scale's
    centre, 0..1 at its rim; how far toward its free rear edge the pixel lies, as a smooth
    ramp, since a step would cut every scale in half; a per-scale random)."""
    pu, pa = SCALE_PITCH
    i0 = np.floor(u / pu)
    best_u = np.full(u.shape, np.inf)
    best_d = np.ones(u.shape)
    best_rear = np.zeros(u.shape)
    best_rand = np.zeros(u.shape)
    for di in (-1, 0, 1):
        i = i0 + di
        stagger = 0.5 * np.mod(i, 2)
        j0 = np.floor(arc / pa - stagger)
        for dj in (-1, 0, 1):
            j = j0 + dj
            # Centres wander a little, so the scales don't sit on a ruled grid; little enough
            # that neighbours still cover every point.
            cu = (i + 0.5 + 0.24 * (hash2(i, j + 3.0) - 0.5)) * pu
            ca = (j + 0.5 + stagger + 0.24 * (hash2(i + 5.0, j) - 0.5)) * pa
            d = np.hypot((u - cu) / (0.78 * pu), (arc - ca) / (0.78 * pa))
            covering = (d < 1.0) & (cu < best_u)
            best_u = np.where(covering, cu, best_u)
            best_d = np.where(covering, d, best_d)
            best_rear = np.where(covering, smoothstep(-0.2, 0.6, (u - cu) / pu), best_rear)
            best_rand = np.where(covering, hash2(i, j), best_rand)
    return best_d, best_rear, best_rand


def head_edge(geo, prof, u, z, phi):
    """Where the bronze head gives way to the blue body: just behind the gill cover's free edge
    on the flank (no dark collar between cover and scales), sweeping back to about 0.34 over
    the nape, with a little irregularity."""
    _, bottom, _, _ = prof.at(u)
    b = (geo.GILL_TOP_Z - z) / np.maximum(geo.GILL_TOP_Z - 0.82 * bottom, 1e-6)
    rear = np.interp(np.clip(b, 0.0, 1.0), *geo.GILL_REAR_TABLE) + 0.012
    edge = rear + (0.34 - rear) * smoothstep(0.0, 0.6, -b)
    return edge + 0.008 * np.sin(phi * 7.0 + 0.6)


def skin(geo, prof, u, phi, under_cover, fin_color=None):
    """Colour, roughness, metallic, height and iridescence mask of the body surface at (u, phi),
    phi being the angle around the body measured from the belly. `fin_color`: the caudal beside
    each point, which the tail cap takes on."""
    top, bottom, width, perimeter = prof.at(u)
    angle = phi - math.pi / 2
    s, c = np.sin(angle), np.cos(angle)
    z = np.where(s >= 0, s * top, -s * bottom)
    up = s
    arc = phi / (2 * math.pi) * perimeter

    edge = head_edge(geo, prof, u, z, phi)
    to_body = smoothstep(edge - 0.012, edge + 0.012, u)
    d, rear, rand = scales(*prof.scale_coords(u, phi, perimeter))
    # Soft rims: a hard step aliases into stair-steps at this texel density.
    rim = smoothstep(0.62, 1.0, d) * (0.35 + 0.65 * rear)
    # Scales start at the head's edge and fade out gradually along the peduncle, so its outline
    # and scale net thin away into the caudal rather than stopping at a line.
    scaled = smoothstep(edge - 0.012, edge + 0.03, u) * (1.0 - smoothstep(0.86, 0.97, u))

    # Scales: a lit centre fading to a darker free edge. At wallpaper size they should read as
    # a sheen, not a pattern, so per-scale variation goes into roughness (glints) rather than
    # colour, and the turquoise flank sheen is left mostly to the renderer's iridescence.
    tone = 0.94 + 0.12 * rand
    # Dark scale edges form a net over the flank, as in the reference.
    # Where the scales fade out (behind the head, toward the tail) the flank keeps their average
    # darkness, or it shows as a pale band.
    body = mix(np.asarray(BLUE_LIGHT) * tone[..., None], BLUE_DARK, rim * 0.9 * scaled + 0.2 * (1.0 - scaled))
    # ... and each scale's centre catches the light.
    body = mix(body, BLUE_GLINT, (1.0 - smoothstep(0.0, 0.6, d)) * 0.25 * scaled)
    body = mix(body, (0.30, 0.62, 0.98), (1.0 - np.abs(up - 0.35) / 0.45).clip(0, 1) * 0.05)
    # Not so dark that the top edge outlines the body against the dorsal.
    body = mix(body, BACK, smoothstep(0.35, 0.95, up) * 0.45)
    body = mix(body, BELLY, smoothstep(-0.45, -0.95, up) * 0.6)
    # The scaled flank runs on into the fins at the peduncle: toward the tail cap the body takes
    # the colour and finish of the caudal it lies on, rays and all, so that at u = 1, where the
    # cap's own fin-textured material takes over, nothing changes.
    to_fin = smoothstep(0.90, 1.0, u)
    body = mix(body, FIN_ROOT if fin_color is None else fin_color, to_fin)

    # Dark bronze head, darker on top, coarsely blotched and marbled with wormy lighter bronze,
    # with a little copper on the cheek and gill cover, a faint net of small scales on the cover,
    # a cool sheen on the cheek and a few blue flecks on the cover, as in the reference. A
    # regular net all over reads as fabric close up and vanishes once mipmapped. Noise runs on a
    # rotated domain: lattice-aligned noise reads as rectangles.
    ru, rv = u * 1.0 + phi * 0.0375, phi * 0.1 - u * 0.375
    blotch = 0.6 * value_noise(ru * 60, rv * 60, 1.0) + 0.4 * value_noise(ru * 150, rv * 150, 2.0)
    head = mix(HEAD, HEAD_DARK, smoothstep(0.15, 0.85, up))
    copper = smoothstep(0.55, 0.75, value_noise(ru * 25, rv * 25, 8.0)) * (1 - smoothstep(0.2, 0.35, np.abs(up)))
    head = mix(head, HEAD_COPPER, copper * 0.35)
    head = head * (0.3 + 1.2 * blotch)[..., None]
    warp = value_noise(ru * 20, rv * 20, 11.0)
    vein = 1.0 - smoothstep(0.03, 0.10, np.abs(value_noise(ru * 60 + 0.8 * warp, rv * 60, 12.0) - 0.5))
    head = mix(head, HEAD_MARBLE, 0.2 * vein * (0.5 + 0.5 * blotch) * (1.0 - 0.5 * smoothstep(0.5, 0.95, up)))
    # Fine pale grain over it all, the reference's speckle.
    speck = smoothstep(0.62, 0.74, value_noise(ru * 260, rv * 260, 14.0))
    head = mix(head, HEAD_SPECK, 0.5 * speck * (0.4 + 0.6 * blotch))
    along, around = prof.scale_coords(u, phi, perimeter)
    hd, _, _ = scales(along / 0.6, around / 0.6)
    head = mix(head, HEAD_NET_DARK, smoothstep(0.6, 1.0, hd) * 0.15 * smoothstep(geo.EYE_U + 0.05, geo.EYE_U + 0.08, u))
    head = mix(head, CHEEK, smoothstep(0.1, 0.7, np.abs(c)) * smoothstep(0.08, 0.18, u) * 0.12)
    # A dusky socket round the eye, as in the reference, so the eye sits in the head rather than
    # on it.
    socket = np.hypot((u - geo.EYE_U) / 0.9, z - geo.EYE_LIFT) / geo.EYE_RADIUS
    head = head * (1.0 - 0.4 * (1.0 - smoothstep(0.9, 1.4, socket)))[..., None]
    fleck = smoothstep(0.87, 0.95, value_noise(ru * 200, rv * 200, 4.0))
    fleck = fleck * smoothstep(0.2, 0.26, u) * (1 - smoothstep(0.34, 0.38, u))
    fleck = fleck * smoothstep(-0.3, 0.0, up) * (1 - smoothstep(0.55, 0.75, up))
    head = mix(head, FLECK, fleck * 0.4)
    head = np.clip(head * HEAD_GAIN, 0.0, 1.0)
    color = mix(head, body, to_body)

    # The gape: a short dark line from the top of the snout down and back (side view), with a
    # pale lip just below it.
    (x0, z0), (x1, z1) = geo.MOUTH_LINE
    x = geo.SNOUT_X - u
    dx, dz = x1 - x0, z1 - z0
    t = np.clip(((x - x0) * dx + (z - z0) * dz) / (dx * dx + dz * dz), 0.0, 1.0)
    gap = np.hypot(x - (x0 + t * dx), z - (z0 + t * dz))
    lip = np.hypot(x - (x0 + t * dx), z - (z0 + t * dz) + 0.003)
    color = mix(color, LIP, (1.0 - smoothstep(0.0008, 0.002, lip)) * 0.5)
    color = mix(color, MOUTH, (1.0 - smoothstep(0.001, 0.0028, gap)) * 0.85)

    # Roughness and metal both follow the head/body edge: if roughness followed the scales
    # instead, the strip between them would be metal-but-rough and show as a pale collar.
    # Fine glint noise only: broad patches of it read as bruises in three-quarter view.
    glint = 0.04 * rand + 0.05 * value_noise(u * 30, arc * 30, 7.0)
    rough = 0.6 * (1 - to_body) + (0.26 + glint + 0.06 * rim) * to_body
    # Some metal on the head too, so its highlights stay bronze instead of turning grey. The
    # flank is almost all metal: a dielectric share puts white specular over the blue, which
    # reads as a pastel band along the upper flank. The scale net is in the colour instead.
    metal = 0.35 * (1 - to_body) + 0.92 * to_body
    metal = metal * (1.0 - 0.4 * smoothstep(-0.45, -0.95, up))
    rough = rough * (1 - to_fin) + 0.75 * to_fin
    metal = metal * (1 - to_fin)
    # Shingles: each scale rises toward its free rear edge, then drops to the one beneath. The
    # head gets coarse relief from its blotches.
    height = scaled * (0.6 + 0.4 * rear) * (1.0 - smoothstep(0.75, 1.0, d))
    height = height + 0.25 * (1 - to_body) * blotch
    # Where the renderer may add iridescence: the scaled flank, and the head's blue flecks.
    sheen = np.clip(scaled * to_body + fleck * 0.6 * (1 - to_body), 0, 1)

    if under_cover is not None:
        # Under the gill cover: the dark red gill chamber, seen only when the cover opens; just
        # behind its free edge, a soft shadowed slit, and below it a thin line of the red gill
        # membrane, as betta show.
        chamber, slit, membrane = under_cover
        color = mix(color, CHAMBER, chamber)
        color = mix(color, GILL_SLIT, slit * 0.4)
        color = mix(color, GILL_RED, membrane * 0.8)
        rough = rough * (1 - chamber) + 0.6 * chamber
        metal = metal * (1 - chamber) * (1 - 0.6 * slit) * (1 - membrane)
        height = height * (1 - chamber) * (1 - slit) * (1 - membrane)
        sheen = sheen * (1 - chamber) * (1 - slit) * (1 - membrane)
    return color, rough, metal, height, sheen


def gill_masks(geo, prof, u, z):
    """How much of (u, z) lies under the gill cover, and on the gill slit just behind it."""
    _, bottom, _, _ = prof.at(u)
    low = 0.82 * bottom
    b = (geo.GILL_TOP_Z - z) / np.maximum(geo.GILL_TOP_Z - low, 1e-6)
    inside_b = (b >= 0.0) & (b <= 1.0)
    bc = np.clip(b, 0.0, 1.0)
    front = np.interp(bc, *geo.GILL_FRONT_TABLE)
    rear = np.interp(bc, *geo.GILL_REAR_TABLE)
    a = (u - front) / np.maximum(rear - front, 1e-6)
    # Well inside the cover on every side: at its hinged front and top edges the cover lies a
    # hair off the head, and any red there shows through the gap as a line.
    chamber = (
        inside_b
        * smoothstep(0.12, 0.3, a) * (1.0 - smoothstep(0.88, 0.96, a))
        * smoothstep(0.08, 0.2, bc) * (1.0 - smoothstep(0.88, 0.97, bc))
    )
    behind = inside_b * smoothstep(rear - 0.002, rear + 0.002, u) * (1.0 - smoothstep(rear + 0.004, rear + 0.009, u))
    slit = behind * smoothstep(0.05, 0.2, bc) * (1.0 - smoothstep(0.55, 0.8, bc))
    membrane = behind * smoothstep(0.55, 0.8, bc)
    return chamber, slit, membrane


def dilate(image, painted, steps=64):
    """Fills unpainted texels from their painted neighbours, growing outward step by step."""
    image, painted = image.copy(), painted.copy()
    for _ in range(steps):
        if painted.all():
            break
        total = np.zeros_like(image)
        count = np.zeros(painted.shape)
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            shifted = np.roll(painted, (dy, dx), axis=(0, 1))
            # No wrap-around: a texel only borrows from neighbours inside the image.
            if dy == 1:
                shifted[0, :] = False
            if dy == -1:
                shifted[-1, :] = False
            if dx == 1:
                shifted[:, 0] = False
            if dx == -1:
                shifted[:, -1] = False
            total += np.where(shifted[..., None], np.roll(image, (dy, dx), axis=(0, 1)), 0.0)
            count += shifted
        grow = ~painted & (count > 0)
        image[grow] = total[grow] / count[grow][..., None]
        painted = painted | grow
    return image


def normal_map(height, du, dv, strength):
    """Tangent-space normals from a height field; du, dv are body lengths per pixel."""
    gy, gx = np.gradient(height)
    n = np.stack([-gx / du * strength, -gy / dv * strength, np.ones_like(height)], axis=-1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    return n * 0.5 + 0.5


def sample(image, s, t):
    """Bilinear lookup in an image (rows bottom-up) at UVs (s, t); s wraps, t clamps."""
    h, w = image.shape[:2]
    x = np.mod(s * w - 0.5, w)
    y = np.clip(t * h - 0.5, 0.0, h - 1.0)
    x0, y0 = np.floor(x).astype(int), np.floor(y).astype(int)
    x1, y1 = (x0 + 1) % w, np.minimum(y0 + 1, h - 1)
    fx, fy = (x - x0)[..., None], (y - y0)[..., None]
    low = image[y0, x0] * (1 - fx) + image[y0, x1] * fx
    high = image[y1, x0] * (1 - fx) + image[y1, x1] * fx
    return low * (1 - fy) + high * fy


def body_atlas(geo, size=1024, fin=None):
    """Returns (colour RGBA, normal RGB, ORM RGB) arrays shaped (size, size, n), rows bottom-up.
    `fin` is the fin texture, which the tail cap copies from the caudal beneath it.

    The ORM's R channel is not occlusion (the materials don't use any): it marks where the
    renderer may add iridescence, 1 on the scaled flank and 0 on head, eyes and gill parts."""
    prof = Profiles(geo)
    color = np.zeros((size, size, 3))
    orm = np.zeros((size, size, 3))
    height = np.zeros((size, size))
    painted = np.zeros((size, size), dtype=bool)

    def paint(region, col, rough, metal, sheen=0.0, h=0.0):
        color[region] = col
        orm[region][..., 0], orm[region][..., 1], orm[region][..., 2] = sheen, rough, metal
        height[region] = h
        painted[region] = True

    # Body. The padding above wraps on round the body, matching the rows at the bottom.
    rows = int(round(BODY_V * size))
    ys, xs = np.mgrid[0 : rows + PAD, 0:size] + 0.5
    u = xs / size * geo.U_MAX
    phi = ys / rows * 2 * math.pi
    top, bottom, _, _ = prof.at(u)
    s = np.sin(phi - math.pi / 2)
    z = np.where(s >= 0, s * top, -s * bottom)
    fin_color = None
    if fin is not None:
        fin_color = np.broadcast_to(np.asarray(FIN_ROOT, dtype=float), u.shape + (3,)).copy()
        near = u > 0.9
        fin_color[near] = sample(fin[..., :3], *geo.caudal_uv(geo.SNOUT_X - u[near], z[near]))
    col, rough, metal, h, sheen = skin(geo, prof, u, phi, gill_masks(geo, prof, u, z), fin_color)
    paint((slice(0, rows + PAD), slice(0, size)), col, rough, metal, sheen, h)

    # Gill covers: the same skin as the body beneath them, evaluated at the same spots, so the
    # cover's texture continues the body's across its edges.
    region, a, b = rect_pixels(COVER_RECT, size, PAD)
    front = np.interp(b, *geo.GILL_FRONT_TABLE)
    rear = np.interp(b, *geo.GILL_REAR_TABLE)
    u = front + (rear - front) * a
    top, bottom, _, _ = prof.at(u)
    z = geo.GILL_TOP_Z + (0.82 * bottom - geo.GILL_TOP_Z) * b
    s = np.clip(np.where(z >= 0, z / top, -z / bottom), -1.0, 1.0)
    phi = np.arcsin(s) + math.pi / 2
    col, rough, metal, h, sheen = skin(geo, prof, u, phi, None)
    # A darker rim along the free edge, where the cover thins over the chamber.
    col = mix(col, HEAD_DARK, smoothstep(0.7, 1.0, a) * 0.45)
    # Darker toward its top, where it catches the light most and would be the head's brightest
    # patch; faded out at the hinged top and front edges, where it must match the head beneath.
    shade = 0.30 * (1.0 - smoothstep(0.1, 0.7, b)) * smoothstep(0.0, 0.18, b) * smoothstep(0.0, 0.25, a)
    col = col * (1.0 - shade)[..., None]
    paint(region, col, rough, metal, sheen, h)

    # Gill membrane: deep red, nearly black at the ruffled free edge.
    region, s_, w = rect_pixels(MEMBRANE_RECT, size, PAD)
    streak = 0.5 + 0.5 * np.sin(s_ * 2 * math.pi * 40)
    col = mix((0.48, 0.05, 0.07), (0.10, 0.02, 0.03), smoothstep(0.4, 1.0, w))
    paint(region, col * (0.85 + 0.15 * streak[..., None]), 0.5, 0.0)

    # Eye: a large black pupil, a narrow dusky iris with a faint blue inner ring; glassy, with
    # one soft glint rather than pinpoints. Outside the iris it is the dark skin of the socket,
    # so the eyeball's outline sinks into the head instead of showing as a lid.
    cx, cy, r = EYE_DISC
    region, a, b = rect_pixels((cx - r, cy - r, cx + r, cy + r), size, PAD)
    rr = np.hypot(a - 0.5, b - 0.5) * 2
    col = mix(np.asarray(HEAD_DARK) * 0.8, HEAD_DARK, smoothstep(0.85, 1.0, rr))
    # Mostly dark, as the reference eye is: a wide pupil and a narrow, dusky iris.
    col = mix(col, (0.09, 0.09, 0.11), 1.0 - smoothstep(0.86, 0.92, rr))
    # The iris ring wide enough to read even where the eye's curve foreshortens it.
    col = mix(col, IRIS, 0.75 * smoothstep(0.54, 0.58, rr) * (1.0 - smoothstep(0.78, 0.84, rr)))
    col = mix(col, (0.10, 0.18, 0.32), (1.0 - smoothstep(0.56, 0.60, rr)) * 0.2)
    col = mix(col, (0.012, 0.012, 0.016), 1.0 - smoothstep(0.52, 0.56, rr))
    glass = 1.0 - smoothstep(0.9, 0.96, rr)
    paint(region, col, 0.22 * glass + 0.45 * (1 - glass), 0.0)

    du = geo.U_MAX / size
    dv = float(np.max(prof.perimeter)) / rows
    # A light blur first, so scale edges don't render as stitched seams.
    padded_h = np.pad(height, 1, mode="edge")
    height = sum(padded_h[1 + dy : 1 + dy + size, 1 + dx : 1 + dx + size] for dy in (-1, 0, 1) for dx in (-1, 0, 1)) / 9
    normal = normal_map(height, du, dv, strength=0.0003)
    color = dilate(color, painted)
    orm = dilate(orm, painted)
    alpha = np.ones((size, size, 1))
    return np.clip(np.concatenate([color, alpha], axis=-1), 0, 1), normal, np.clip(orm, 0, 1)


# ---------------------------------------------------------------------------------------------
# Fins


# Fin membrane colours from root to rim. The blue part and the red part are separate ramps:
# where they meet, red runs further in along each ray than between them, so the change is a
# streaky interleave of pure blue and pure red, as in the reference, and never a blend that
# passes through purple.
# The fleshy fin base stays opaque and plain out to FIN_FLESH, far enough to cover the thin tail
# cap of the body, which then can't show as an outline against translucent membrane.
FIN_FLESH = 0.12
# Royal blue near the body turning azure toward the rim, as in the reference: a royal blue all
# the way out reads violet.
FIN_BLUE = [
    (0.00, FIN_ROOT),
    (FIN_FLESH, FIN_ROOT),
    (0.30, (0.03, 0.27, 0.82)),
    (0.42, (0.03, 0.46, 0.97)),
    (0.52, (0.03, 0.58, 1.00)),
    (0.62, (0.05, 0.48, 1.00)),
    (1.00, (0.06, 0.40, 1.00)),
]
# Crimson-brick, as in the reference, not coral. Its hue stays well clear of purple.
FIN_RED = [
    (0.00, (0.66, 0.08, 0.10)),
    (0.85, (0.66, 0.08, 0.10)),
    (1.00, (0.46, 0.05, 0.07)),
]
FIN_RED_RAY = (0.78, 0.26, 0.24)
FIN_MAROON = (0.26, 0.02, 0.03)  # the gaps between rays in the red
# Where the two meet, blue turns turquoise and red starts scarlet: their average is then a dull
# grey, not violet, so neither the antialiased border nor mipmaps of it turn purple.
FIN_TURQUOISE = (0.20, 0.70, 0.76)
FIN_SCARLET = (0.72, 0.14, 0.07)
# In texture t. Each fin maps its own geometric t onto this (see build_betta's `red_at`).
FIN_RED_FROM = 0.68


def gradient(stops, t):
    ts = [p[0] for p in stops]
    return np.stack([np.interp(t, ts, [p[1][k] for p in stops]) for k in range(3)], axis=-1)


def ray_field(x, t, branch=True, widen=1.0):
    """Distance-based intensity of fin rays across one tile: RAYS_PER_TILE primary rays, each
    forking twice toward the rim as betta rays do. x in 0..1 across the tile, t 0..1 root->rim;
    `widen` broadens every ray (for soft masks that follow the rays)."""
    best = np.zeros(x.shape)
    pitch = 4.0 / RAYS_PER_TILE  # widths and spreads were tuned at 4 rays per tile
    for k in range(RAYS_PER_TILE):
        jitter = 0.012 * pitch * math.sin(k * 2.7 + 0.4)
        # Each ray a little different in strength and gently wavy, not ruled spokes.
        strength = 0.5 + 0.5 * float(hash2(k, 11.0))
        centre = (k + 0.5) / RAYS_PER_TILE + jitter + 0.008 * pitch * np.sin(6 * t + k)
        paths = [np.full(x.shape, centre)]
        if branch:
            # Forks open early and wide enough to stay apart in the mipmaps, in the blue too.
            split1 = 0.22 + 0.05 * math.sin(k * 1.9)
            spread1 = 0.06 * pitch * smoothstep(split1, split1 + 0.35, t)
            paths = [centre - spread1, centre + spread1]
            split2 = 0.45 + 0.04 * math.cos(k * 2.3)
            spread2 = 0.03 * pitch * smoothstep(split2, split2 + 0.35, t)
            paths = [p + o for p in paths for o in (-spread2, spread2)]
        width = 0.007 * pitch * widen * (1.0 - 0.45 * t)
        for p in paths:
            d = np.abs(np.mod(x - p + 0.5, 1.0) - 0.5)
            best = np.maximum(best, strength * np.exp(-((d / width) ** 2)))
    return best


def band_rows(band, size, pad):
    """Rows of a fin band plus padding, and t (0 root .. 1 rim) there, clamped."""
    lo, hi = padded(band[0], band[1], size, pad)
    t = ((np.arange(lo, hi) + 0.5) / size - band[0]) / (band[1] - band[0])
    return slice(lo, hi), np.clip(t, 0.0, 1.0)


def tip_lengths(x):
    """How far each forked ray tip runs past the membrane: short and uneven. Long spikes melt
    into a haze once the texture is mipmapped down."""
    k = np.floor(x * RAYS_PER_TILE * 2)
    return 0.004 + 0.008 * hash2(k, 7.0)


def fin_texture(size=1024):
    """RGBA, rows bottom-up: long fins in the lower half, pectorals in the upper half. The
    gutters are filled too: below the root with the opaque root colour, elsewhere with the
    nearest colour at zero alpha, so filtering never pulls in black."""
    tex = np.zeros((size, size, 4))
    painted = np.zeros((size, size), dtype=bool)
    x = (np.arange(size) + 0.5) / size

    rows, t = band_rows(FIN_BAND_LONG, size, 3)
    xx, tt = np.meshgrid(x, t)
    # Where red takes over: a slow wave across the rays plus an uneven wander between ray
    # bundles, both repeating with the tile, with red running in further along each ray as
    # flames of uneven length (squared), so the border is ray-aligned streaks rather than an
    # even ring, random blobs, teeth or a regular trim.
    wave = (
        0.5 * np.sin(2 * math.pi * 3 * xx + 1.1)
        + 0.3 * np.sin(2 * math.pi * 7 * xx + 2.3)
        + 0.2 * np.sin(2 * math.pi * 13 * xx)
    )
    wander = value_noise(xx * RAYS_PER_TILE * 4, np.full_like(xx, 0.5), 21.0, period=RAYS_PER_TILE * 4) - 0.5
    red_from = FIN_RED_FROM + 0.035 * wave + 0.05 * wander - 0.18 * ray_field(xx, tt, widen=2.0) ** 2
    streak = value_noise(xx * RAYS_PER_TILE * 8, tt * 1.2, 6.0, period=RAYS_PER_TILE * 8)
    blue = gradient(FIN_BLUE, tt)
    # Turquoise appears as faint streaks through the outer blue, and as a thin fringe against
    # the red, where it keeps the blend with scarlet a neutral grey rather than violet.
    blue = mix(blue, FIN_TURQUOISE, 0.08 * streak * smoothstep(0.35, 0.6, tt))
    blue = mix(blue, FIN_TURQUOISE, smoothstep(red_from - 0.045, red_from - 0.015, tt))
    red_ramp = mix(FIN_SCARLET, gradient(FIN_RED, tt), smoothstep(red_from, red_from + 0.04, tt))
    # Feathered, so the flame tips fade in.
    red = smoothstep(red_from - 0.035, red_from + 0.035, tt)
    membrane = mix(blue, red_ramp, red)
    # Broad, bright ray bundles with dark gaps in the blue, as in the reference, with hairlines
    # through them; narrower rays in the red. Hairline rays alone over a dark membrane shimmer in
    # motion and average to dark in the mipmaps.
    ray = ray_field(xx, tt, widen=6.5) * (1.0 - red) + ray_field(xx, tt, widen=3.4) * red
    hair = ray_field(xx, tt, widen=1.4)
    strands = np.clip(ray * (1.15 - 0.15 * red) + 0.45 * hair * (1.0 - red), 0.0, 1.0)
    # Silky striations between the rays, in two sizes, clearly visible as in the reference
    # fins, in the red too; none on the flesh.
    flesh = 1.0 - smoothstep(FIN_FLESH, FIN_FLESH + 0.12, tt)
    fine = value_noise(xx * RAYS_PER_TILE * 13, tt * 4.0, 9.0, period=RAYS_PER_TILE * 13)
    silk = (0.55 * streak - 0.275) + (0.24 * fine - 0.12)
    membrane = membrane * (1.0 + (1.0 - flesh) * (1.0 - 0.2 * red) * silk)[..., None]
    # Rays stand out from a slightly darker membrane, over the fleshy base too, so they visibly
    # run out of the body: lighter azure in the blue, orange-red in the red. In the red the
    # gaps between rays go maroon, which gives it depth rather than a flat coral.
    lift = strands * (0.8 + 0.2 * (1.0 - flesh)) * (1.0 - 0.15 * red) * smoothstep(0.0, 0.08, tt)
    dark = (0.42 * (1.0 - red) + 0.45 * red) * (1.0 - 0.5 * flesh)
    between = membrane * (1.0 - dark)[..., None]
    between = mix(between, FIN_MAROON, 0.45 * red * (1.0 - ray_field(xx, tt, widen=5.7)))
    # Rays: pale azure, a little deeper toward the rim.
    ray_light = mix((0.40, 0.84, 1.0), (0.42, 0.66, 1.0), smoothstep(0.52, 0.66, tt))
    ray_color = mix(mix(np.clip(membrane * 1.30, 0, 1), ray_light, 0.40), FIN_RED_RAY, red)
    color = mix(between, ray_color, lift)
    # Opaque flesh at the base, a fairly dense membrane (thin membrane shows ghost outlines and
    # crossed rays where fins overlap) with denser rays, and an opaque red rim, so red never
    # tints a blue fin behind it violet.
    alpha = np.interp(
        tt, [0.0, FIN_FLESH, FIN_FLESH + 0.1, 0.5, 0.85, 0.95, 1.0], [1.0, 1.0, 0.88, 0.72, 0.88, 0.95, 0.85]
    )
    alpha = alpha + (0.9 - alpha) * ray * (1.0 - flesh)
    # The red is all but opaque: red over a blue fin behind it reads mauve. Overlaps then depend
    # on draw order, so the renderer must draw the fins in a fixed order (see the model spec).
    alpha = np.maximum(alpha, 0.97 * smoothstep(0.3, 0.7, red))
    # Ray tips run a little past the membrane, which ends in shallow notches between them.
    tips = ray_field(xx, np.ones_like(tt))
    cut = 1.0 - tip_lengths(xx) * (1.0 - tips)
    alpha = alpha * (1.0 - smoothstep(cut - 0.006, cut, tt))
    tex[rows, :, :3] = color
    tex[rows, :, 3] = alpha
    painted[rows] = True
    # Below the root: the root itself, opaque.
    tex[: rows.start, :] = tex[rows.start]
    painted[: rows.start] = True

    # Pectorals: a thin, pale azure membrane with paler rays and a slightly denser rim. Clear
    # enough to see the flank through, dense enough that the paddling shows at wallpaper size:
    # a truly glassy pectoral, about 20 px long over a blue body, cannot be seen at all.
    rows, t = band_rows(FIN_BAND_PECTORAL, size, 3)
    xx, tt = np.meshgrid(x, t)
    ray = ray_field(xx, tt, branch=False, widen=3.5)
    rim = smoothstep(0.82, 1.0, tt)
    membrane = mix((0.26, 0.52, 0.95), (0.50, 0.74, 1.0), rim)
    tex[rows, :, :3] = mix(membrane, (0.66, 0.86, 1.0), ray)
    alpha = np.interp(tt, [0.0, 0.12, 1.0], [0.55, 0.32, 0.26]) + 0.22 * rim
    tex[rows, :, 3] = alpha + (0.8 - alpha) * ray
    painted[rows] = True

    tex[..., :3] = dilate(tex[..., :3], painted)
    return np.clip(tex, 0, 1)
