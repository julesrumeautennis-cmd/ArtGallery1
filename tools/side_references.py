"""Side views and measured image landmarks for photographed reliefs.

The matrices map normalized sculpture coordinates onto the gallery's original
installation photographs. Reference 18 exposes four pencils visible head-on as
one narrow strip; reference 5 reveals the black horn's changing distance from
the wall; 1 and 7 show the pink drum and the bristle shafts from either side.
"""

from pathlib import Path
import cv2
import numpy as np
from PIL import Image


CAMERAS = {
    "04": (5, [[728.335, 32.765, -763.317, 621.952], [-109.497, -945.830, 55.545, 774.584]]),
    "17": (18, [[495.773, 19.322, -550.0, 542.85], [-27.279, -739.344, 2.238, 1225.309]]),
    "27": (21, None),
    "19": (29, [[214.099, 2.547, -185.067, 1286.029], [-21.189, -346.250, -47.284, 635.246]]),
}


def frame_coords(bounds, height, width):
    l, t, r, b = bounds
    # Normalized landmark plate used when measuring the source photographs.
    x = ((np.arange(width) + 0.5) / width * (r - l) + l) * 553 / 1365
    y = ((np.arange(height) + 0.5) / height * (b - t) + t) * 830 / 2048
    return np.meshgrid(x, y)


def source_coordinates(s, plate_x, plate_y):
    l, t, r, b = s.bounds
    px = np.asarray(plate_x) * 1365 / 553
    py = np.asarray(plate_y) * 2048 / 830
    return (px - 0.5 * (l + r)) / (b - t), (0.5 * (t + b) - py) / (b - t)


def horn_section(bounds, height, width, base_depth, base_back, alpha):
    x, y = frame_coords(bounds, height, width)
    # The black horn bows away from the mounting block before returning towards
    # the visitor. Its two camera silhouettes constrain this centreline.
    rows = [252, 265, 300, 350, 400, 450, 500, 550, 600, 650, 685, 713, 740, 751]
    centers = [326, 327, 328, 330, 333, 335, 336, 339, 343, 346, 352, 356, 360, 358]
    radii = [1, 5.5, 6.7, 8.5, 10, 12.2, 15.3, 17.9, 22, 27, 32, 34, 29, 16]
    center = np.interp(y, rows, centers)
    radius = np.interp(y, rows, radii)
    signed = (x - center) / radius
    in_horn = (y >= 252) & (x > 314) & (np.abs(signed) < 1.15) & (alpha > 0.12)
    # The y coordinates below correspond to the actual shaft centres in view 5,
    # in the (403,264)-(766,1335) crop of the installation photograph.
    zz = np.interp(
        y,
        [252, 276, 326, 385, 448, 504, 556, 608, 657, 698, 730, 751],
        [0.153, 0.145, 0.122, 0.096, 0.070, 0.061, 0.069, 0.092, 0.130, 0.171, 0.194, 0.201],
    )
    r_world = radius / (bounds[3] - bounds[1]) * 2048 / 830
    semicircle = np.sqrt(np.maximum(0.025, 1 - np.minimum(1, np.abs(signed)) ** 2))
    front = zz + semicircle * r_world
    back = np.maximum(0.002, zz - semicircle * r_world)
    depth = np.where(in_horn, front, base_depth)
    rear = np.where(in_horn, back, base_back)
    # The timber block is a prism: its broad right side is visible in view 5.
    box = (x > 215) & (x < 323) & (y > 223) & (y < 567) & (alpha > 0.28) & ~in_horn
    shade = np.clip(base_depth / 0.27, 0, 1)
    depth = np.where(box, 0.16 + 0.040 * shade, depth)
    rear = np.where(box, 0.003, rear)
    return depth, rear


# Primary frontal coordinates (horizontal centre at each end) and actual side
# coordinates in crop (266,809)-(725,1690) of 18, measured at the pencil tips.
PENCILS = (
    (374.0, 373.6, 289, 466, 0.151, 302, 300, 227, 487),
    (373.1, 372.0, 291, 527, 0.107, 322, 321, 229, 571),
    (372.1, 371.0, 293, 587, 0.064, 344, 341, 234, 669),
    (371.2, 369.9, 296, 648, 0.021, 365, 364, 239, 761),
)


def pencil_radius(t, height_px):
    endpoint = np.minimum(t, 1 - t) * height_px
    return 9.35 * np.clip(endpoint / 22.0, 0.055, 1.0)


def pencil_field(bounds, height, width, depth, back, alpha):
    x, y = frame_coords(bounds, height, width)
    # Only the nearest pencil at each source pixel contributes to the depth map.
    chosen = np.zeros_like(depth)
    rear = back.copy()
    inside = np.zeros_like(depth, bool)
    unit = (bounds[3] - bounds[1]) * 830 / 2048
    for xt, xb, yt, yb, zc, *_ in reversed(PENCILS):
        t = (y - yt) / (yb - yt)
        rr = pencil_radius(t, yb - yt)
        cx = xt + (xb - xt) * t
        q = (x - cx) / rr
        keep = (t >= 0) & (t <= 1) & (np.abs(q) < 1.18) & (alpha > 0.09)
        half = (rr / unit) * np.sqrt(np.maximum(0.04, 1 - np.minimum(1, np.abs(q)) ** 2))
        chosen[keep] = zc + half[keep]
        rear[keep] = zc - half[keep]
        inside |= keep
    return np.where(inside, chosen, depth), rear


class SideReference:
    def __init__(self, key, s, originals, camera_originals=None):
        self.key = key
        self.surface = s
        i, data = CAMERAS.get(key, (10 if key == "13" else 1, None))
        self.camera = None if data is None else np.asarray(data)
        # Keep only the small portion of the camera negative used for this
        # object. Coordinates stay in the published 2048px reference system.
        crop = {
            "03": (1510, 250, 1875, 850),
            "04": (403, 264, 766, 1335),
            "13": (545, 675, 775, 970),
            "17": (266, 809, 725, 1690),
            "19": (1190, 386, 1430, 895),
            "27": (165, 858, 446, 1210),
        }[key]
        standard = Path(originals) / f"{i:02}.jpg"
        candidate = Path(camera_originals) / standard.name if camera_originals else standard
        with Image.open(standard) as low:
            w, h = low.size
        with Image.open(candidate if candidate.is_file() else standard) as image:
            fx, fy = image.width / w, image.height / h
            l, t, r, b = crop
            self.offset = np.array([int(l * fx), int(t * fy)])
            self.scale = np.array([fx, fy])
            self.image = np.asarray(
                image.crop((*self.offset, int(np.ceil(r * fx)), int(np.ceil(b * fy)))).convert(
                    "RGB"
                )
            )
        self.image_id = i

    def sample(self, x, y):
        # Bilinear photographic sampling from the original camera pixels.
        u = np.clip(np.asarray(x) * self.scale[0] - self.offset[0], 0, self.image.shape[1] - 1.001)
        v = np.clip(np.asarray(y) * self.scale[1] - self.offset[1], 0, self.image.shape[0] - 1.001)
        ix = u.astype(int)
        iy = v.astype(int)
        du = (u - ix)[..., None]
        dv = (v - iy)[..., None]
        top = self.image[iy, ix] * (1 - du) + self.image[iy, ix + 1] * du
        bottom = self.image[iy + 1, ix] * (1 - du) + self.image[iy + 1, ix + 1] * du
        return (top * (1 - dv) + bottom * dv) / 255

    def side_color(self, points, tangents, color):
        if self.key == "03":
            return self.oval_color(points, color)
        if self.camera is None:
            return color
        uv = points @ self.camera[:, :3].T + self.camera[:, -1]
        x, y = uv.T
        sampled = self.sample(x, y)
        # A calibrated transfer may only contribute material, never the paint on
        # the room's walls. These colour ranges enclose the relevant source media.
        if self.key == "04":
            valid = (x > 415) & (x < 710) & (y > 306) & (y < 1257) & (sampled.mean(axis=1) < 0.64)
        elif self.key == "17":
            valid = (x > 344) & (x < 670) & (y > 996) & (y < 1582) & (sampled.mean(axis=1) < 0.62)
        else:
            valid = (x > 1210) & (x < 1405) & (y > 420) & (y < 863) & (sampled.mean(axis=1) < 0.79)
        # Surfaces with normals along X are best described by the oblique view.
        # Restrict transfer to the side facing the second camera.
        confidence = valid * np.abs(tangents[:, 1]) * 0.86
        return color * (1 - confidence[:, None]) + sampled * confidence[:, None]

    def oval_color(self, points, color):
        s = self.surface
        l, t, r, b = s.bounds
        x = (points[:, 0] * (b - t) + (l + r) / 2) * 553 / 1365
        y = ((t + b) / 2 - points[:, 1] * (b - t)) * 830 / 2048
        z = points[:, 2]
        # Photographic strips across the bristle shafts in installation view 1.
        shafts = [
            (318, 224, 27, 32, 1602, 321, 1685, 352),
            (367, 316, 30, 32, 1639, 401, 1698, 433),
            (158, 342, 28, 31, 1584, 460, 1631, 492),
            (179, 562, 28, 33, 1589, 666, 1648, 694),
            (207, 465, 18, 37, 1565, 582, 1646, 610),
        ]
        for cx, cy, rx, ry, x0, y0, x1, y1 in shafts:
            q = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2
            visible = (q < 1.3) & (z > 0.172)
            if not visible.any():
                continue
            u = (1 - np.clip((z[visible] - 0.17) / 0.135, 0, 1)) * (x1 - x0) + x0
            v = (np.clip((y[visible] - cy) / ry, -0.95, 0.95) + 1) * 0.5 * (y1 - y0) + y0
            color[visible] = self.sample(u, v)
        return color

    def add_pencils(self, cloud):
        s = self.surface
        h = s.height
        for xt, xb, yt, yb, zc, st, sb, sy, ey in PENCILS:
            steps = max(12, round((yb - yt) / 524 * h))
            rings = 26
            t, angle = np.meshgrid(
                (np.arange(steps) + 0.5) / steps,
                np.arange(rings) * 2 * np.pi / rings,
                indexing="ij",
            )
            t = t.ravel()
            angle = angle.ravel()
            radius = pencil_radius(t, yb - yt)
            xc = xt + (xb - xt) * t
            px = xc + radius * np.sin(angle)
            py = yt + (yb - yt) * t
            wx, wy = source_coordinates(s, px, py)
            unit = (s.bounds[3] - s.bounds[1]) * 830 / 2048
            points = np.column_stack((wx, wy, zc + radius / unit * np.cos(angle)))
            sample_x = (
                st
                + (sb - st) * t
                + radius * 0.70 * 1.4 * np.sin(angle)
                - radius * 0.71 * 1.4 * np.cos(angle)
            )
            sample_y = sy + (ey - sy) * t
            color = self.sample(sample_x + 266, sample_y + 809)
            # Blend the primary photograph on the visible face. The oblique
            # photograph supplies real pigment for each of the four hidden rods.
            primary_visible = (py >= yt) & (py <= yb)
            for at, ab, ay, by, az, *_ in PENCILS:
                if az <= zc:
                    continue
                primary_visible &= (py > by) | (py < ay)
            col = ((wx * s.height + s.width / 2) - 0.5).astype(int).clip(0, s.width - 1)
            row = ((s.height / 2 - wy * s.height) - 0.5).astype(int).clip(0, s.height - 1)
            blend = np.clip((np.cos(angle) - 0.38) * 1.5, 0, 1) * primary_visible
            color = color * (1 - blend[:, None]) + s.color[row, col] * blend[:, None]
            first = np.column_stack((np.cos(angle), np.zeros_like(angle), -np.sin(angle)))
            second = np.column_stack((np.zeros_like(t), np.ones_like(t), np.zeros_like(t)))
            scales = np.column_stack(
                (
                    np.maximum(0.0004, 0.75 * radius / unit * 2 * np.pi / rings),
                    np.full(len(t), 0.72 / h),
                    np.full(len(t), 0.22 / h),
                )
            )
            cloud.add(points, first, second, scales, color, np.full(len(points), 0.999))


ROCK_DISCS = (
    # centre and radii on the frontal plate, distance from the wall, and hue.
    (194, 242, 31, 30, 0.392),
    (291, 250, 32, 33, 0.493),
    (376, 221, 31, 32, 0.415),
    (243, 335, 35, 36, 0.635),
    (329, 310, 35, 33, 0.594),
    (349, 386, 32, 32, 0.442),
    (183, 462, 30, 31, 0.385),
    (349, 516, 34, 34, 0.501),
)


def stone_field(bounds, height, width, depth, back):
    x, y = frame_coords(bounds, height, width)
    footprint = np.zeros_like(depth, bool)
    weight = np.zeros_like(depth)
    tips = np.zeros_like(depth)
    for cx, cy, rx, ry, tip in ROCK_DISCS:
        r = np.hypot((x - cx) / rx, (y - cy) / ry)
        hit = r < 1.03
        footprint |= r < 1.07
        weight = np.maximum(weight, np.clip((1.07 - r) / 0.12, 0, 1))
        tips = np.where(
            hit, tip + 0.010 * np.clip(1 - r * r, 0, 1) + np.clip(depth - tip, -0.008, 0.008), tips
        )
    # Interpolate the rough cement carrier underneath the protruding cylindrical
    # stacks from the exposed stone around each head.
    rough = cv2.inpaint(depth.astype(np.float32), np.uint8(footprint) * 255, 5, cv2.INPAINT_NS)
    rough = np.clip(rough * 0.68 + 0.018, 0.006, 0.30)
    surface = np.where(tips > 0, rough * (1 - weight) + tips * weight, rough)
    return surface, np.minimum(back, rough * 0.55 + 0.001)


def direction_axes(first, second):
    first = first / np.maximum(np.linalg.norm(first, axis=1, keepdims=True), 1e-8)
    second = second - first * (first * second).sum(axis=1, keepdims=True)
    second = second / np.maximum(np.linalg.norm(second, axis=1, keepdims=True), 1e-8)
    return first, second


def oval_wall(cloud, s, source):
    theta, depth = np.meshgrid(
        np.arange(1130) * 2 * np.pi / 1130, (np.arange(64) + 0.5) / 64 * 0.163, indexing="ij"
    )
    theta = theta.ravel()
    depth = depth.ravel()
    angle = -0.0132
    u = 153.23 * np.cos(theta)
    v = 252.15 * np.sin(theta)
    px = 269.13 + u * np.cos(angle) - v * np.sin(angle)
    py = 421.34 + u * np.sin(angle) + v * np.cos(angle)
    x, y = source_coordinates(s, px, py)
    points = np.column_stack((x, y, depth))
    dx = -153.23 * np.sin(theta) * np.cos(angle) - 252.15 * np.cos(theta) * np.sin(angle)
    dy = -153.23 * np.sin(theta) * np.sin(angle) + 252.15 * np.cos(theta) * np.cos(angle)
    N = len(x)
    first, second = direction_axes(
        np.column_stack((dx, -dy, np.zeros(N))),
        np.column_stack((np.zeros(N), np.zeros(N), np.ones(N))),
    )
    # Sample the documented peach finish clear of the protruding green handles.
    tx = (1708 + np.clip((1 - depth / 0.163) * 57, 0, 57)).astype(int)
    ty = (439 + 31 * np.sin(theta * 2) + 17 * np.cos(theta * 3)).astype(int)
    color = source.sample(tx, ty)
    darken = (0.962 + 0.035 * np.sin(theta + 0.4))[:, None]
    scales = np.column_stack(
        (
            np.hypot(dx, dy) / 565 * 2 * np.pi / 1130 * 0.75,
            np.full(N, 0.163 / 64 * 0.76),
            np.full(N, 0.00032),
        )
    )
    cloud.add(points, first, second, scales, color * darken, np.full(N, 0.998))


def timber_sides(cloud, s, source):
    for sign in [-1, 1]:
        yf, zf = np.meshgrid(
            (np.arange(181) + 0.5) / 181, (np.arange(67) + 0.5) / 67, indexing="ij"
        )
        yf = yf.ravel()
        zf = zf.ravel()
        N = len(yf)
        px = (216.5 if sign < 0 else 321.0) + 0.7 * np.sin(2 * np.pi * yf)
        py = 224 + yf * 346
        x, y = source_coordinates(s, px, py)
        z = 0.003 + 0.182 * zf
        points = np.column_stack((x, y, z))
        first = np.tile([0, 1, 0], (N, 1))
        second = np.tile([0, 0, 1], (N, 1))
        # The source shows the wood grain between the face and horn. Sample this
        # uninterrupted strip along the full height of the wooden carrier.
        tx = np.rint(144 + (1 - zf) * 9 + 5 * np.sin(yf * 4)).astype(int) + 403
        ty = np.rint(296 + yf * 372).astype(int) + 264
        colors = source.sample(tx, ty)
        bad = (colors[:, 0] - colors[:, 2] < 0.08) | (colors.mean(axis=1) < 0.22)
        colors[bad] = np.array([0.45, 0.344, 0.236])
        colors *= (0.90 + 0.10 * zf)[:, None]
        scales = np.tile([0.52 / 181 * 0.70, 0.182 / 67 * 0.75, 0.00035], (N, 1))
        cloud.add(points, first, second, scales, colors, np.full(N, 0.998))


def horn_mesh(cloud, s, source):
    rows = np.array([252, 265, 300, 350, 400, 450, 500, 550, 600, 650, 677, 705, 720])
    centers = [326, 327, 328, 330, 333, 335, 336, 339, 343, 346, 351, 356, 358]
    radius = [1.2, 5, 6.3, 8.4, 10, 12.4, 15.6, 17.8, 22, 27, 30, 34, 34]
    depths = [
        0.154,
        0.15,
        0.133,
        0.111,
        0.091,
        0.071,
        0.061,
        0.069,
        0.091,
        0.127,
        0.151,
        0.176,
        0.19,
    ]
    other_x = [157, 162, 185, 214, 238, 254, 257, 249, 231, 205, 187, 164, 153]
    other_y = [260, 280, 340, 413, 486, 560, 632, 710, 790, 857, 891, 920, 938]
    other_r = [1.5, 7, 11, 16, 21, 27, 32, 39, 46, 52, 56, 59, 61]
    axis, angle = np.meshgrid(
        np.linspace(rows[0], rows[-1], 275), np.arange(90) * 2 * np.pi / 90, indexing="ij"
    )
    axis = axis.ravel()
    angle = angle.ravel()
    N = len(axis)
    rx = np.interp(axis, rows, radius)
    cx = np.interp(axis, rows, centers)
    rad = rx / 660
    wx, wy = source_coordinates(s, cx + rx * np.sin(angle), axis)
    cz = np.interp(axis, rows, depths)
    points = np.column_stack((wx, wy, cz + rad * np.cos(angle)))
    shift = 0.66 * np.sin(angle) - 0.75 * np.cos(angle)
    u = np.interp(axis, rows, other_x) + shift * np.interp(axis, rows, other_r) * 0.88 + 403
    v = np.interp(axis, rows, other_y) + 264
    colors = source.sample(u, v)
    bad = (colors.max(axis=1) - colors.min(axis=1) > 0.15) | (colors.mean(axis=1) > 0.6)
    colors[bad] = [0.295, 0.285, 0.270]
    cols = np.rint(wx * s.height + s.width / 2 - 0.5).astype(int).clip(0, s.width - 1)
    iy = np.rint(s.height / 2 - wy * s.height - 0.5).astype(int).clip(0, s.height - 1)
    blend = np.clip((np.cos(angle) - 0.45) * 1.5, 0, 1)
    colors = colors * (1 - blend[:, None]) + s.color[iy, cols] * blend[:, None]
    first = np.column_stack((np.cos(angle), np.zeros(N), -np.sin(angle)))
    # Tangent to the centreline includes the real curve out from the wall.
    slope = np.interp(axis, rows, np.gradient(depths, rows)) * 660
    first, second = direction_axes(first, np.column_stack((np.zeros(N), -np.ones(N), slope)))
    scales = np.column_stack(
        (
            np.maximum(0.0003, rad * 2 * np.pi / 90 * 0.75),
            0.70 * (rows[-1] - rows[0]) / 275 / 660 * np.sqrt(1 + slope * slope),
            np.full(N, 0.00046),
        )
    )
    cloud.add(points, first, second, scales, colors, np.full(N, 0.998))


def stone_shafts(cloud, s, source):
    # Source 10 shows the fluted gray sides and the short colored layers at the
    # tips. The sharp frontal reference supplies individual surface colours.
    for j, (cx, cy, rx, ry, tip) in enumerate(ROCK_DISCS):
        base = 0.095
        levels = max(20, round((tip - base) * s.height))
        t, angle = np.meshgrid(
            (np.arange(levels) + 0.5) / levels, np.arange(92) * 2 * np.pi / 92, indexing="ij"
        )
        t = t.ravel()
        angle = angle.ravel()
        N = len(t)
        z = base + t * (tip - base)
        ds = tip - z
        rad = np.interp(
            ds,
            [0, 0.012, 0.025, 0.034, 0.048, 0.061, 0.09, 0.16, 0.7],
            [0.93, 1.0, 0.96, 1.0, 1.02, 0.91, 0.85, 0.85, 0.80],
        )
        rad += 0.011 * np.sin(10 * angle + 3 * j) * np.minimum(1, ds * 22)
        wx, wy = source_coordinates(s, cx + rx * rad * np.cos(angle), cy + ry * rad * np.sin(angle))
        points = np.column_stack((wx, wy, z))
        count = len(t)
        first, second = direction_axes(
            np.column_stack((-rx * np.sin(angle), -ry * np.cos(angle), np.zeros(count))),
            np.tile([0, 0, 1], (count, 1)),
        )
        # Use real surrounding cement in a nonuniform, continuous circumferential
        # texture. Warm ochre and painted layers are confined to the actual head.
        col = (254 + 12 * np.sin(angle) + 5 * np.cos(t * 9 + j)).astype(float)
        row = (412 + 16 * np.sin(t * 9 + angle * 0.48 + j)).astype(float)
        xx, yy = source_coordinates(s, col, row)
        sx = np.rint(xx * s.height + s.width / 2 - 0.5).astype(int).clip(0, s.width - 1)
        sy = np.rint(s.height / 2 - yy * s.height - 0.5).astype(int).clip(0, s.height - 1)
        color = s.color[sy, sx].copy()
        bad = (color.max(axis=1) - color.min(axis=1) > 0.22) | (color.mean(axis=1) > 0.76)
        bad |= color.mean(axis=1) < 0.26
        color[bad] = [0.49, 0.416, 0.369]
        color = (
            np.array([0.47, 0.411, 0.373])
            + np.clip(color - np.median(color, axis=0), -0.16, 0.18) * 0.87
        )
        tip_uv = [
            (206, 157),
            (252, 168),
            (300, 143),
            (273, 215),
            (291, 199),
            (291, 248),
            (202, 292),
            (299, 319),
        ][j]
        surface_x, surface_y = source_coordinates(s, cx, cy)
        u = (
            552
            + tip_uv[0] * 216 / 450
            + 132 * (wx - surface_x)
            - 7.3 * (wy - surface_y)
            + 66.2 * (z - tip)
        )
        v = (
            696
            + tip_uv[1] * 259 / 530
            - 2.86 * (wx - surface_x)
            - 169.3 * (wy - surface_y)
            + 1.7 * (z - tip)
        )
        observed = source.sample(u, v)
        pigment = (
            (observed.max(axis=1) - observed.min(axis=1) < 0.21)
            & (observed.mean(axis=1) > 0.21)
            & (observed.mean(axis=1) < 0.69)
        )
        quality = pigment * np.clip((-np.cos(angle) + 0.15) * 1.7, 0, 1)
        color = color * (1 - quality[:, None]) + observed * quality[:, None]
        edge_x = cx + rx * 0.85 * np.cos(angle)
        edge_y = cy + ry * 0.85 * np.sin(angle)
        ex, ey = source_coordinates(s, edge_x, edge_y)
        sx = np.rint(ex * s.height + s.width / 2 - 0.5).astype(int).clip(0, s.width - 1)
        sy = np.rint(s.height / 2 - ey * s.height - 0.5).astype(int).clip(0, s.height - 1)
        tip_color = s.color[sy, sx]
        mix = np.clip((0.058 - ds) / 0.024, 0, 1)
        color = color * (1 - mix[:, None]) + tip_color * mix[:, None]
        color *= (0.90 + 0.06 * np.cos(angle - 1.8) + 0.04 * t)[:, None]
        scales = np.column_stack(
            (
                np.full(N, 0.72 * 2 * np.pi * rx / 575 / 92),
                np.full(N, 0.72 * (tip - base) / levels),
                np.full(N, 0.00045),
            )
        )
        cloud.add(points, first, second, scales, color, np.full(N, 0.998))


def tiled_depth(bounds, height, width, raw, back, alpha, color):
    x, y = frame_coords(bounds, height, width)
    detail = np.clip(raw - cv2.GaussianBlur(raw, (0, 0), height * 0.018), -0.009, 0.009)
    face = (x > 145) & (x < 409) & (y > 239) & (y < 502) & (alpha > 0.10)
    depth = np.where(face, 0.204 + detail * 0.35, raw)
    rear = np.where(face, 0.002, back)
    front = (x > 186) & (x < 356) & (y > 280) & (y < 457) & face
    depth = np.where(front, 0.30 + detail * 0.45, depth)
    rear = np.where(front, 0.201, rear)
    for cx, cy, ang in [(218, 310, 0.28), (329, 312, -0.27)]:
        u = (x - cx) * np.cos(ang) + (y - cy) * np.sin(ang)
        v = -(x - cx) * np.sin(ang) + (y - cy) * np.cos(ang)
        r = np.hypot(u / 46.5, v / 61)
        orange = (color[..., 0] - color[..., 2] > 0.19) & (color[..., 0] > color[..., 1] * 1.1)
        board = (r < 1.13) & ((r < 0.83) | orange) & face
        depth = np.where(
            board, 0.322 + 0.015 * np.clip(1 - r, 0, 1) + u / 46 * 0.007 + detail * 0.22, depth
        )
        rear = np.where(board, 0.303, rear)
        stone = np.hypot((x - cx) / 29, (y - (cy - 11)) / 21)
        light = (
            (color[..., 0] - color[..., 1] < 0.17)
            & (color[..., 0] - color[..., 2] < 0.25)
            & (color.mean(axis=-1) > 0.48)
        )
        hit = board & (stone < 1.1) & light
        depth = np.where(
            hit,
            0.336 + 0.055 * np.sqrt(np.maximum(0.03, 1 - np.minimum(1, stone) ** 2)) + 0.9 * detail,
            depth,
        )
        rear = np.where(hit, 0.326, rear)
    for cx, cy, rx, ry, z, radius in [
        (380, 224, 69, 24, 0.105, 0.101),
        (336, 196, 30, 21, 0.129, 0.064),
        (394, 188, 32, 18, 0.105, 0.061),
    ]:
        r = np.hypot((x - cx) / rx, (y - cy) / ry)
        use = (r < 1.14) & (y < 249) & (alpha > 0.06)
        depth = np.where(
            use, z + radius * np.sqrt(np.maximum(0.03, 1 - np.minimum(1, r) ** 2)), depth
        )
        rear = np.where(use, np.maximum(0.002, z - radius * 0.77), rear)
    bead = (y >= 501) & (y <= 535) & (x > 144) & (x < 409) & (alpha > 0.06)
    for cx, rx in [
        (160, 16),
        (190, 16),
        (225, 17),
        (260, 17),
        (296, 16),
        (332, 16),
        (367, 16),
        (394, 14),
    ]:
        r = np.hypot((x - cx) / rx, (y - 516) / 17)
        use = bead & (r < 1.17)
        depth = np.where(
            use, 0.108 + 0.076 * np.sqrt(np.maximum(0.04, 1 - np.minimum(1, r) ** 2)), depth
        )
        rear = np.where(use, 0.051, rear)
    heel = (y > 534) & (alpha > 0.08)
    depth = np.where(heel, np.clip(raw * 0.64, 0.015, 0.203), depth)
    rear = np.where(heel, np.minimum(depth - 0.001, back * 0.58), rear)
    # The installation view shows the tall piece on the left in profile.
    hook = (x < 146) & (y > 220) & (y < 502) & (alpha > 0.06)
    depth = np.where(hook, 0.145 + 0.243 * np.exp(-(((y - 248) / 21) ** 2)), depth)
    rear = np.where(hook, np.maximum(0.02, depth - 0.098), rear)
    return depth, rear


def tiled_assembly(cloud, s, source):
    def sample(x, y):
        u = (0.122 + x / 437 * (0.324 - 0.122)) * 1365
        v = (0.422 + y / 530 * (0.585 - 0.422)) * 2048
        return source.sample(u, v)

    for l, r, t, b, near, far in [
        (146.5, 407.5, 240, 501, 0.003, 0.203),
        (186.5, 356.3, 279, 456.3, 0.203, 0.300),
    ]:
        for vertical in (True, False):
            size = (b - t if vertical else r - l) / 452
            for far_edge in (True, False):
                steps = int(np.ceil(size * s.height))
                rows = int(np.ceil((far - near) * s.height))
                n = (np.arange(steps) + 0.5) / steps
                v0 = (np.arange(rows) + 0.5) / rows
                a, v = np.meshgrid(n, v0, indexing="ij")
                a = a.ravel()
                v = v.ravel()
                N = len(a)
                if vertical:
                    px = np.full(N, r if far_edge else l)
                    py = t + (b - t) * a
                    tx = 101.3 + (1 - v) * 2.3
                    ty = 163 + a * 132
                else:
                    px = l + (r - l) * a
                    py = np.full(N, b if far_edge else t)
                    tx = 148 + np.mod(a * 75, 58)
                    ty = 277 + v * 6
                x, y = source_coordinates(s, px, py)
                z = near + (far - near) * v
                points = np.column_stack((x, y, z))
                color = sample(tx, ty)
                # Small squares wrap the built-up centre, visible on its left.
                if near > 0.1:
                    color = sample(148 + v * 9, 189 + a * 80)
                good = (color[..., 1] > color[..., 2] * 1.10) & (
                    color[..., 0] - color[..., 2] > 0.05
                )
                color[~good] = [0.62, 0.64, 0.44]
                color *= (0.95 + 0.05 * v)[:, None]
                first = np.tile([0, 1, 0] if vertical else [1, 0, 0], (N, 1))
                second = np.tile([0, 0, 1], (N, 1))
                scales = np.tile([size / steps * 0.76, (far - near) / rows * 0.76, 0.00032], (N, 1))
                cloud.add(points, first, second, scales, color, np.full(N, 0.999))
    # The hook's white profile is visible only obliquely. Recover its actual
    # silhouette in that side image and map it into its measured vertical plane.
    poly = np.array(
        [
            (110, 304),
            (105, 297),
            (105, 178),
            (109, 155),
            (117, 144),
            (127, 140),
            (133, 140),
            (138, 151),
            (142, 170),
            (137, 171),
            (131, 163),
            (127, 162),
            (123, 170),
            (121, 186),
            (122, 300),
            (119, 305),
        ],
        np.int32,
    )
    step = 0.48
    qx, qy = np.meshgrid(np.arange(104, 143.5, step), np.arange(139, 305.5, step))
    mask = np.zeros(qx.shape, np.uint8)
    polygon = np.round((poly - [104, 139]) / step).astype(np.int32)
    cv2.fillPoly(mask, [polygon], 1)
    sel = mask.astype(bool)
    qx = qx[sel]
    qy = qy[sel]
    N = len(qx)
    py = (qy - 146) / 0.60 + 239
    z = np.clip((qx - 96) / 110, 0.002, 0.452)
    px = 141.1 - np.clip(z - 0.14, 0, 0.3) * 35
    wx, wy = source_coordinates(s, px, py)
    color = sample(qx, qy)
    bad = (color.mean(axis=1) < 0.56) | (color.max(axis=1) - color.min(axis=1) > 0.19)
    color[bad] = [0.83, 0.79, 0.69]
    for off in [-0.008, 0.008]:
        pos = np.column_stack((wx + off, wy, z))
        first = np.tile([0, 1, 0], (N, 1))
        second = np.tile([0, 0, 1], (N, 1))
        scales = np.tile([0.00155, 0.00321, 0.00135], (N, 1))
        cloud.add(pos, first, second, scales, color, np.full(N, 0.998))

    for j, (a, b) in enumerate(zip(poly, np.roll(poly, -1, axis=0))):
        steps = max(2, int(np.ceil(np.hypot(*(b - a)) / 0.44)))
        rr, xx = np.meshgrid(
            (np.arange(steps) + 0.5) / steps, np.linspace(-0.008, 0.008, 11), indexing="ij"
        )
        rr = rr.ravel()
        xx = xx.ravel()
        qx = a[0] + (b[0] - a[0]) * rr
        qy = a[1] + (b[1] - a[1]) * rr
        py = (qy - 146) / 0.60 + 239
        z = np.clip((qx - 96) / 110, 0.002, 0.452)
        px = 141.1 - np.clip(z - 0.14, 0, 0.3) * 35
        wx, wy = source_coordinates(s, px, py)
        pos = np.column_stack((wx + xx, wy, z))
        N = len(pos)
        tx = (b[0] - a[0]) / 110
        ty = -(b[1] - a[1]) / (0.60 * 452)
        first, second = direction_axes(np.tile([0, ty, tx], (N, 1)), np.tile([1, 0, 0], (N, 1)))
        color = (
            np.tile([0.813, 0.780, 0.689], (N, 1))
            * (0.96 + 0.027 * np.sin(rr * 7 + j) + 0.013 * np.sin(rr * 29 + 0.4 * j))[:, None]
        )
        scales = np.tile([np.hypot(tx, ty) / steps * 0.75, 0.00125, 0.00038], (N, 1))
        cloud.add(pos, first, second, scales, color, np.full(N, 0.997))


def layered_forms(key, bounds, height, width, raw, back, alpha, color):
    x, y = frame_coords(bounds, height, width)
    detail = raw - cv2.GaussianBlur(raw, (0, 0), height * 0.017)
    if key == "08":
        # From the side in photograph 1 one can distinguish the two backing
        # strips, the upper curved strip, and the cast faces attached to it.
        rust = np.clip((color[..., 0] - color[..., 1] - 0.030) * 9, 0, 1)
        dark = np.clip((0.34 - color.mean(axis=-1)) * 5, 0, 1)
        depth = 0.020 + 0.024 * rust + 0.009 * dark + 0.102 * raw + 0.31 * detail
        rear = np.maximum(0.001, depth - (0.015 + 0.021 * rust + 0.011 * dark))
        for cx, cy, rx, ry in [
            (165, 138, 21, 20),
            (255, 137, 22, 25),
            (290, 203, 23, 24),
            (371, 227, 28, 29),
            (315, 320, 25, 29),
            (283, 423, 22, 29),
            (280, 536, 23, 28),
            (201, 608, 23, 23),
            (163, 676, 23, 24),
            (291, 649, 24, 30),
        ]:
            radius = np.hypot((x - cx) / rx, (y - cy) / ry)
            local = radius < 1.06
            raised = (
                0.048
                + 0.062 * np.sqrt(np.maximum(0.08, 1 - np.minimum(1, radius) ** 2))
                + 0.3 * detail
            )
            depth = np.where(local, np.maximum(depth, raised), depth)
        tips = ((y < 162) & (x > 353)) | ((x > 425) & (y < 303))
        depth = np.where(tips, raw, depth)
        return depth, rear
    # The wide front of the porous housing is open around a separate stone-
    # studded object, apparent in both the individual and installation views.
    box = (x > 184) & (x < 360) & (y > 298) & (y < 609) & (alpha > 0.18)
    opening = (x > 212) & (x < 329) & (y > 317) & (y < 435)
    front = box & ~opening
    depth = np.where(front, 0.175 + 0.072 * np.clip(raw / 0.275, 0, 1) + 0.85 * detail, raw)
    rear = np.where(front, 0.004, back)
    return depth, rear


def rough_carrier(cloud, s):
    for right in [False, True]:
        f, v = np.meshgrid((np.arange(155) + 0.5) / 155, (np.arange(85) + 0.5) / 85, indexing="ij")
        f = f.ravel()
        v = v.ravel()
        N = len(v)
        py = 299 + 306 * f
        px = (186.0 if not right else 358.1) + 1.0 * np.sin(33 * f) + 0.47 * np.cos(85 * f + 7 * v)
        x, y = source_coordinates(s, px, py)
        z = 0.006 + v * (0.207 + 0.002 * np.sin(64 * f))
        points = np.column_stack((x, y, z))
        u = 217 + 16 * np.sin(6.25 * v + f * 4) + 7 * np.cos(8 * f - v * 3)
        vv = 459 + 98 * f + 12 * np.sin(v * 4)
        xx, yy = source_coordinates(s, u, vv)
        cx = np.rint(xx * s.height + s.width / 2 - 0.5).astype(int).clip(0, s.width - 1)
        cy = np.rint(s.height / 2 - yy * s.height - 0.5).astype(int).clip(0, s.height - 1)
        color = s.color[cy, cx] * (0.91 + 0.08 * v)[:, None]
        first = np.tile([0, 1, 0], (N, 1))
        second = np.tile([0, 0, 1], (N, 1))
        cloud.add(
            points,
            first,
            second,
            np.tile([0.00198, 0.00184, 0.00037], (N, 1)),
            color,
            np.full(N, 0.997),
        )


def tiled_eye_support(cloud, s):
    # The centers of the projecting ovals hide patches of the checkerboard.
    # Use the original paint from neighbouring squares for the revealed sliver.
    x, y = frame_coords(s.bounds, s.height, s.width)
    covered = np.zeros_like(s.alpha, bool)
    for cx, cy, ang in [(218, 310, 0.28), (329, 312, -0.27)]:
        u = (x - cx) * np.cos(ang) + (y - cy) * np.sin(ang)
        v = -(x - cx) * np.sin(ang) + (y - cy) * np.cos(ang)
        covered |= np.hypot(u / 46.5, v / 61) < 1.09
        t, zf = np.meshgrid(
            np.arange(210) * 2 * np.pi / 210, (np.arange(17) + 0.5) / 17, indexing="ij"
        )
        t = t.ravel()
        zf = zf.ravel()
        N = len(t)
        u = 46.1 * np.cos(t)
        v = 60.2 * np.sin(t)
        px = cx + u * np.cos(ang) - v * np.sin(ang)
        py = cy + u * np.sin(ang) + v * np.cos(ang)
        xx, yy = source_coordinates(s, px, py)
        z = 0.299 + zf * (0.025 + 0.007 * u / 46)
        points = np.column_stack((xx, yy, z))
        du = -46.1 * np.sin(t)
        dv = 60.2 * np.cos(t)
        dx = du * np.cos(ang) - dv * np.sin(ang)
        dy = du * np.sin(ang) + dv * np.cos(ang)
        first, second = direction_axes(
            np.column_stack((dx, -dy, np.zeros(N))), np.tile([0, 0, 1], (N, 1))
        )
        base = np.array([0.725, 0.506, 0.327])
        colors = (
            base[None, :]
            * (0.945 + 0.040 * np.sin(t + 0.8) + 0.015 * np.cos(t * 9 + zf * 11))[:, None]
        )
        scales = np.column_stack(
            (
                np.hypot(dx, dy) * 2 * np.pi / 210 / 452 * 0.72,
                np.full(N, 0.00125),
                np.full(N, 0.00034),
            )
        )
        cloud.add(points, first, second, scales, colors, np.full(N, 0.999))
    # Pigments near the board are sampled in the same horizontal column farther
    # down the carrier. This inset face is visible just outside either eye.
    z = np.where((x > 186) & (x < 356) & (y > 280), 0.30, 0.204)
    yy, xx = np.nonzero(covered & (s.alpha > 0.14))
    N = len(xx)
    if N:
        sample_y = 392 + np.mod(y[yy, xx] - 240, 54)
        wx, wy = source_coordinates(s, x[yy, xx], sample_y)
        ix = np.rint(wx * s.height + s.width / 2 - 0.5).astype(int).clip(0, s.width - 1)
        iy = np.rint(s.height / 2 - wy * s.height - 0.5).astype(int).clip(0, s.height - 1)
        points = np.column_stack(
            ((xx + 0.5 - s.width / 2) / s.height, (s.height / 2 - yy - 0.5) / s.height, z[yy, xx])
        )
        colors = s.color[iy, ix]
        cloud.add(
            points,
            np.tile([1, 0, 0], (N, 1)),
            np.tile([0, 1, 0], (N, 1)),
            np.tile([0.64 / s.height, 0.64 / s.height, 0.00035], (N, 1)),
            colors,
            np.full(N, 0.997),
        )
