"""Build photographic Gaussian surfaces with calibrated relief from SHARP predictions.

Run predict_works.py first. The masks directory contains 8-bit full-resolution
silhouettes in the coordinate system of the 2048px gallery images. Install
NumPy, SciPy, Pillow and OpenCV in the export environment. For example, run

  python tools/predict_works.py originals sharp-cache
  python tools/build_splats.py originals masks sharp-cache public/models --camera-originals camera-originals

Use the ml-sharp Python environment for the first command. Gaussian coordinates
are right-handed, with the front facing +Z and the height normalized to one.
"""

import argparse
from dataclasses import dataclass
import gzip
import json
from pathlib import Path
import struct

import cv2
import numpy as np
from PIL import Image
from scipy import ndimage
from scipy.spatial.transform import Rotation
from side_references import (
    CAMERAS,
    ROCK_DISCS,
    SideReference,
    frame_coords,
    horn_mesh,
    horn_section,
    oval_wall,
    pencil_field,
    stone_field,
    stone_shafts,
    tiled_assembly,
    tiled_depth,
    timber_sides,
    layered_forms,
    rough_carrier,
    tiled_eye_support,
)


# The gallery lists H x W x D in inches. Three sources give no thickness.
# Explicit image-based thickness estimates are identified in the exported manifest.
DIMENSIONS = {
    "03": (26, 16, 8),
    "04": (None, None, None),
    "08": (62, 31, 7),
    "09": (21, 10, 7),
    "11": (16, 11, 5),
    "13": (23, 12, 15),
    "14": (40, 12, 11),
    "15": (25, 26, 5),
    "17": (20, 10, 5),
    "19": (43, 19, 6),
    "20": (41, 6, 3),
    "22": (22, 16, None),
    "23": (20, 11, None),
    "26": (36, 38, 5),
    "27": (19, 12, 9),
}
ESTIMATED_DEPTH = {"04": 0.27, "22": 0.035, "23": 0.041}


def rgb_image(path):
    return np.asarray(Image.open(path).convert("RGB"))


def smooth(data, sigma):
    return cv2.GaussianBlur(data, (0, 0), sigma, borderType=cv2.BORDER_REPLICATE)


def resize(array, width, height):
    return cv2.resize(array, (width, height), interpolation=cv2.INTER_LINEAR)


def sharp_relief(prediction, photo, mask):
    """Fuse front-facing, photo-consistent Gaussian centres in source pixel space."""
    xyz = prediction["xyz"]
    x, y, z = xyz.T
    width, height = map(int, prediction["size"])
    focal = float(prediction["focal"])
    u = (x / z * focal + width * 0.5).astype(np.float32)
    v = (y / z * focal + height * 0.5).astype(np.float32)
    fit_h = round(540 * height / max(width, height))
    fit_w = round(540 * width / max(width, height))
    safe_x = np.rint(u).astype(int).clip(0, width - 1)
    safe_y = np.rint(v).astype(int).clip(0, height - 1)
    ref = photo[safe_y, safe_x].astype(np.float32) / 255
    # SHARP predicts linear RGB. Appearance matching suppresses occluded Gaussian layers.
    guess = prediction["rgb"].astype(np.float32).clip(0, 1)
    guess = np.where(guess <= 0.0031308, 12.92 * guess, 1.055 * guess ** (1 / 2.4) - 0.055)
    color_error = np.abs(ref - guess).mean(axis=1)
    confidence = (0.05 + 0.95 * np.exp(-color_error * 12)) * prediction["alpha"].astype(
        np.float32
    ) ** 1.65
    keep = (u >= 0) & (u < width) & (v >= 0) & (v < height) & (confidence > 0.004) & (z > 0)
    uu = np.floor(u[keep] * fit_w / width).astype(int)
    vv = np.floor(v[keep] * fit_h / height).astype(int)
    cell = vv * fit_w + uu
    disp = 1 / z[keep]
    weight = confidence[keep]

    def splat(weights):
        norm = (
            np.bincount(cell, weights, minlength=fit_w * fit_h)
            .reshape(fit_h, fit_w)
            .astype(np.float32)
        )
        values = (
            np.bincount(cell, disp * weights, minlength=fit_w * fit_h)
            .reshape(fit_h, fit_w)
            .astype(np.float32)
        )
        return smooth(values, 0.82) / np.maximum(smooth(norm, 0.82), 1e-6)

    guide = splat(weight)
    dev = disp - guide[vv, uu]
    sigma = max(np.quantile(np.abs(dev), 0.65), 0.001 * np.median(disp))
    layer_weights = np.exp(-np.minimum(np.abs(dev) / (sigma * 2.2), 10))
    fused = cv2.medianBlur(splat(weight * layer_weights), 3)
    silhouette = resize(mask.astype(np.float32), fit_w, fit_h) > 140
    # Inverse depth is affine over image coordinates for a planar wall. Local
    # robust fitting also compensates for small curvature in monocular wall estimates.
    ys, xs = np.mgrid[:fit_h, :fit_w].astype(np.float32)
    xx = (xs - fit_w / 2) / fit_h
    yy = (ys - fit_h / 2) / fit_h
    dist = cv2.distanceTransform((~silhouette).astype(np.uint8), cv2.DIST_L2, 5)
    margin = max(5, fit_h * 0.016)
    sample = (dist > margin) & (dist < fit_h * 0.11) & (fused > 0)
    matrix = np.stack((np.ones_like(xx), xx, yy, xx * xx, xx * yy, yy * yy), axis=-1)
    a, b = matrix[sample], fused[sample]
    weights = np.ones_like(b)
    for _ in range(4):
        coeff = np.linalg.lstsq(a * weights[:, None], b * weights, rcond=None)[0]
        error = np.abs(a @ coeff - b)
        weights = np.minimum(1.0, (np.median(error) * 1.9 + 1e-5) / (error + 1e-5))
    inferred_wall = matrix @ coeff
    relief = fused - inferred_wall
    inside = silhouette & (cv2.distanceTransform(silhouette.astype(np.uint8), cv2.DIST_L2, 5) > 2)
    lo, hi = np.quantile(relief[inside], [0.012, 0.992])
    lo = min(0.0, lo)
    unit = np.clip((relief - lo) / max(hi - lo, 1e-5), 0, 1).astype(np.float32)
    return resize(unit, width, height)


@dataclass
class Surface:
    color: np.ndarray
    alpha: np.ndarray
    depth: np.ndarray
    back: np.ndarray
    bounds: tuple
    height: int
    width: int
    thickness: float


def prepare(key, originals, masks, cache, sample_height, camera_originals=None):
    photo = rgb_image(originals / f"{key}.jpg")
    mask = np.asarray(Image.open(masks / f"{key}.png").convert("L"))
    yy, xx = np.where(mask > 0)
    bounds = (int(xx.min()), int(yy.min()), int(xx.max() + 1), int(yy.max() + 1))
    left, top, right, bottom = bounds
    box_height = bottom - top
    box_width = right - left
    with np.load(cache / f"{key}.npz") as pred:
        full_relief = sharp_relief(pred, photo, mask)
    width = max(2, round(sample_height * box_width / box_height))
    alpha = cv2.resize(
        mask[top:bottom, left:right].astype(np.float32) / 255,
        (width, sample_height),
        interpolation=cv2.INTER_AREA,
    )
    # Premultiplied resampling prevents a halo of wall colour around strands.
    crop_alpha = mask[top:bottom, left:right].astype(np.float32) / 255
    color = cv2.resize(
        photo[top:bottom, left:right].astype(np.float32) / 255 * crop_alpha[..., None],
        (width, sample_height),
        interpolation=cv2.INTER_AREA,
    )
    color = color / np.maximum(alpha[..., None], 1e-5)
    if camera_originals and (camera_originals / f"{key}.jpg").is_file():
        with Image.open(camera_originals / f"{key}.jpg") as full:
            fx, fy = full.width / photo.shape[1], full.height / photo.shape[0]
            region = full.crop(
                tuple(round(a * f) for a, f in zip(bounds, (fx, fy, fx, fy)))
            ).convert("RGB")
            soft = Image.fromarray(mask[top:bottom, left:right]).resize(
                region.size, Image.Resampling.BILINEAR
            )
            premult = Image.composite(region, Image.new("RGB", region.size), soft)
            observed = (
                np.asarray(premult.resize((width, sample_height), Image.Resampling.LANCZOS)).astype(
                    np.float32
                )
                / 255
            )
            alpha_hd = (
                np.asarray(soft.resize((width, sample_height), Image.Resampling.LANCZOS)).astype(
                    np.float32
                )
                / 255
            )
            color = np.clip(observed / np.maximum(alpha_hd[..., None], 1 / 255), 0, 1)
    valid = alpha > 0.45
    _, nearest = ndimage.distance_transform_edt(~valid, return_indices=True)
    color[~valid] = color[tuple(nearest[:, ~valid])]
    image_relief = resize(full_relief[top:bottom, left:right], width, sample_height)
    # Extend the measured surface across a subpixel boundary, before normals.
    image_relief[~valid] = image_relief[tuple(nearest[:, ~valid])]
    # Learned depth along a silhouette can mix with the flat wall. Bring in
    # reliable values from immediately inside that edge while retaining strands.
    dist_inside = cv2.distanceTransform(valid.astype(np.uint8), cv2.DIST_L2, 5)
    distance_to_core, core_indices = ndimage.distance_transform_edt(
        dist_inside < 3.7, return_indices=True
    )
    blend = np.clip(1 - dist_inside / 3.7, 0, 1) * np.clip(1 - distance_to_core / 7.5, 0, 1)
    image_relief = image_relief * (1 - blend) + image_relief[tuple(core_indices)] * blend
    h, _, d = DIMENSIONS[key]
    thickness = d / h if d is not None else ESTIMATED_DEPTH[key]
    texture = cv2.cvtColor(color, cv2.COLOR_RGB2GRAY)
    high = texture - smooth(texture, 1.8)
    depth = thickness * (0.072 + 0.912 * image_relief) + np.clip(high * 0.003, -0.001, 0.001)
    edge_distance = cv2.distanceTransform(valid.astype(np.uint8), cv2.DIST_L2, 5)
    # Thin appendages and threads retain a narrow section even when held far
    # off the wall. The core behind a broad face sits next to the wall.
    support = np.clip(
        0.012 + 2.1 * edge_distance / sample_height, thickness * 0.05, thickness * 0.84
    )
    back = np.maximum(0.002, depth - support)
    if key == "22":
        depth = thickness * (0.72 + 0.23 * image_relief) + 0.0014 * high
        back = np.maximum(
            0.001, depth - np.clip(edge_distance / sample_height * 1.7 + 0.008, 0.009, thickness)
        )
    if key == "04":
        depth, back = horn_section(bounds, sample_height, width, depth, back, alpha)
    if key in ("08", "14"):
        depth, back = layered_forms(key, bounds, sample_height, width, depth, back, alpha, color)
    if key == "27":
        depth, back = tiled_depth(bounds, sample_height, width, depth, back, alpha, color)
    if key == "13":
        depth, back = stone_field(bounds, sample_height, width, depth, back)
    if key == "17":
        depth, back = pencil_field(bounds, sample_height, width, depth, back, alpha)
    if key == "03":
        depth, back = shape_oval(
            photo, bounds, image_relief, color, sample_height, width, thickness
        )
    return Surface(
        color,
        alpha,
        depth.astype(np.float32),
        back.astype(np.float32),
        bounds,
        sample_height,
        width,
        thickness,
    )


def shape_oval(photo, bounds, image_relief, color, height, width, thickness):
    """The side visible in installation views 1 and 7 is a salmon oval drum.

    Raised bristles and the blue handle extend past this face; the two green
    handles attach to its side. Landmarks are measured on the source photograph.
    """
    left, top, right, bottom = bounds
    X = ((np.arange(width) + 0.5) / width * (right - left) + left) * 553 / photo.shape[1]
    Y = ((np.arange(height) + 0.5) / height * (bottom - top) + top) * 830 / photo.shape[0]
    x, y = np.meshgrid(X, Y)
    angle = -0.0132
    u = (x - 269.13) * np.cos(angle) + (y - 421.34) * np.sin(angle)
    v = -(x - 269.13) * np.sin(angle) + (y - 421.34) * np.cos(angle)
    radius = np.hypot(u / 153.34, v / 252.32)
    drum = radius < 1.018
    # Fine variation in the lime-green fill comes from the SHARP surface.
    grain = image_relief - smooth(image_relief, max(2.0, height * 0.035))
    depth = np.where(
        drum,
        0.162 + grain * 0.02 + 0.010 * np.exp(-(((radius - 0.975) / 0.024) ** 2)),
        0.073 + 0.014 * image_relief,
    )
    back = np.where(drum, 0.002, np.maximum(0.002, depth - 0.028))
    blue = (color[..., 2] > color[..., 0] * 1.09) & (x > 182) & (x < 225) & (y > 426) & (y < 503)
    peg = np.zeros((height, width), bool)
    for cx, cy, rx, ry in [
        (318, 224, 26, 32),
        (367, 316, 29, 31),
        (158, 342, 28, 30),
        (179, 562, 27, 33),
    ]:
        area = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 < 1
        red = (color[..., 0] > color[..., 1] * 1.14) | (color[..., 1] < 0.44)
        peg |= area & red
    peg |= blue
    # Gray wand at lower right. Its cast shadow is already outside this mask.
    tool = (
        (x > 313) & (x < 367) & (y > 570) & (y < 646) & (np.abs(x - (321 + 0.53 * (y - 579))) < 8.5)
    )
    tool &= ((color[..., 1] - color[..., 2]) < 0.18) & (color[..., 0] < 0.79)
    for mask, project in [(peg, thickness - 0.177)]:
        dist = cv2.distanceTransform(mask.astype(np.uint8), cv2.DIST_L2, 5)
        rounded = np.sqrt(np.clip(dist / (height * 0.021), 0, 1))
        depth = np.where(mask, 0.177 + project * (0.65 + 0.35 * rounded), depth)
    # The pale wand leaves the face diagonally. Only a short segment attaches to
    # the drum. Its visible tip is not the end of a rectangular extrusion.
    t = np.clip(((x - 322) * 32 + (y - 580) * 50) / (32**2 + 50**2), 0, 1)
    depth = np.where(tool, 0.168 + 0.112 * t, depth)
    back = np.where(tool, depth - 0.014, back)
    for kx, ky, tilt in [(445, 467, 0.10), (436, 525, 0.23)]:
        tube = (np.abs(y - ky) < 24) & (np.abs(x - (kx - tilt * (y - ky))) < 8)
        local = np.clip((x - kx + tilt * (y - ky)) / 8, -1, 1)
        section = 0.015 * np.sqrt(1 - local**2)
        depth = np.where(tube, 0.080 + section, depth)
        back = np.where(tube, 0.080 - section, back)
    return depth, back


class Cloud:
    """Pack SPZ v3 records in RUB camera-independent coordinates."""

    def __init__(self):
        self.streams = [[] for _ in range(5)]
        self.count = 0

    def add(self, points, first, second, scales, color, opacity):
        norm = np.cross(first, second)
        basis = np.stack((first, second, norm), axis=2)
        quats = Rotation.from_matrix(basis).as_quat()
        dominant = np.argmax(np.abs(quats), axis=1)
        quats *= np.where(quats[np.arange(len(quats)), dominant] < 0, -1.0, 1.0)[:, None]
        rem = quats[np.arange(4)[None, :] != dominant[:, None]].reshape(-1, 3)
        magnitude = np.rint(np.minimum(1, np.abs(rem) * np.sqrt(2)) * 511).astype(np.uint32)
        slots = magnitude | ((rem < 0).astype(np.uint32) << 9)
        rotation = (
            (dominant.astype(np.uint32) << 30)
            | (slots[:, 0] << 20)
            | (slots[:, 1] << 10)
            | slots[:, 2]
        )
        position = np.rint(points * 4096).astype("<i4").view("u1").reshape(-1, 3, 4)[:, :, :3]
        sh0 = np.rint(((color.clip(0, 1) - 0.5) * (0.15 / 0.28209479177387814) + 0.5) * 255)
        axes = np.rint((np.log(np.maximum(scales, 0.00005)) + 10) * 16).clip(0, 255)
        for stream, values in zip(
            self.streams,
            (
                position,
                np.rint(opacity.clip(0, 1) * 255).astype("u1"),
                sh0.astype("u1"),
                axes.astype("u1"),
                rotation.astype("<u4"),
            ),
        ):
            stream.append(values.tobytes())
        self.count += len(points)

    def write(self, path):
        tmp = path.with_suffix(".building.spz")
        with tmp.open("wb") as output:
            with gzip.GzipFile(
                fileobj=output, mode="wb", filename="", mtime=0, compresslevel=7
            ) as gz:
                gz.write(struct.pack("<III4B", 0x5053474E, 3, self.count, 0, 12, 0, 0))
                for stream in self.streams:
                    for block in stream:
                        gz.write(block)
        tmp.replace(path)


def normals(gradient_x, gradient_y):
    slope = np.hypot(gradient_x, gradient_y)
    length = np.sqrt(1 + slope * slope)
    ux = np.divide(gradient_x, slope, out=np.ones_like(slope), where=slope > 0.00001)
    uy = np.divide(gradient_y, slope, out=np.zeros_like(slope), where=slope > 0.00001)
    first = np.column_stack((ux / length, uy / length, slope / length))
    second = np.column_stack((-uy, ux, np.zeros_like(ux)))
    return first, second, length


def surface_layer(cloud, s, depth, color, mask, step, back=False):
    h, w = s.height, s.width
    y, x = np.mgrid[:h:step, :w:step]
    keep = mask[y, x] > 0.075
    y = y[keep]
    x = x[keep]
    p = np.column_stack(((x + 0.5 - w / 2) / h, (h / 2 - y - 0.5) / h, depth[y, x]))
    # Derivatives across separate parts are closed by a lateral surface below.
    dy, dx = np.gradient(depth)
    edge = cv2.distanceTransform((mask > 0.6).astype(np.uint8), cv2.DIST_L2, 5)[y, x]
    cap = np.minimum(0.50 + edge * 0.32, 1.2 if back else 3.3)
    if back:
        cap = np.minimum(cap, 0.85)
    gx = np.clip(dx[y, x] * h, -cap, cap)
    gy = np.clip(-dy[y, x] * h, -cap, cap)
    first, second, length = normals(gx, gy)
    std = step * (0.74 if back else 0.635) / h
    scales = np.column_stack((length * std, np.full(len(p), std), np.full(len(p), std * 0.24)))
    cloud.add(
        p, first, second, scales, color[y, x], np.sqrt(mask[y, x]) * (0.993 if back else 0.999)
    )


def sample_sides(
    cloud, surface, x, y, tangent_x, tangent_y, start, end, colors, spacing, widths, key, secondary
):
    h, w = surface.height, surface.width
    count = np.maximum(1, np.ceil((end - start) * h / spacing).astype(int))
    indices = np.repeat(np.arange(len(x)), count)
    if not len(indices):
        return
    base = np.repeat(np.cumsum(count) - count, count)
    phase = (np.arange(len(indices)) - base + 0.5) / count[indices]
    z = start[indices] + phase * (end - start)[indices]
    px = x[indices]
    py = y[indices]
    points = np.column_stack(((px + 0.5 - w / 2) / h, (h / 2 - py - 0.5) / h, z))
    tx = tangent_x[indices]
    ty = tangent_y[indices]
    first = np.column_stack((tx, ty, np.zeros_like(tx)))
    second = np.column_stack((np.zeros_like(tx), np.zeros_like(tx), np.ones_like(tx)))
    color = colors[indices] * (0.86 + 0.12 * phase[:, None])
    if key == "03":
        # The oblique views show the uninterrupted coral side of the oval case.
        salmon = np.stack(
            [
                surface.color[
                    np.clip(np.rint(py).astype(int), 0, h - 1),
                    np.clip(np.rint(px).astype(int), 0, w - 1),
                    i,
                ]
                for i in range(3)
            ],
            axis=-1,
        )
        is_case = (
            (end[indices] > 0.145)
            & (end[indices] < 0.191)
            & (start[indices] < 0.012)
            & (salmon[:, 0] > salmon[:, 2] * 1.15)
        )
        coral = np.array([0.876, 0.646, 0.554])[None, :] * (0.935 + 0.068 * phase[:, None])
        color[is_case] = coral[is_case]
    if secondary is not None:
        color = secondary.side_color(points, first, color)
    scales = np.column_stack(
        (
            widths[indices] * 0.70 / h,
            np.maximum((end - start)[indices] / count[indices], 0.32 / h) * 0.76,
            np.full(len(z), 0.39 / h),
        )
    )
    cloud.add(points, first, second, scales, color, np.full(len(points), 0.993))


def sample_contours(cloud, s, key, secondary):
    inside = (s.alpha > 0.46).astype(np.uint8)
    # Add one black border to close even a silhouette touching its tight image bounds.
    contours = cv2.findContours(np.pad(inside, 1), cv2.RETR_LIST, cv2.CHAIN_APPROX_NONE)[0]
    _, inside_index = ndimage.distance_transform_edt(s.alpha < 0.76, return_indices=True)
    for contour in contours:
        path = cv2.approxPolyDP(contour, 0.50, True).reshape(-1, 2).astype(float) - 1
        if len(path) < 3:
            continue
        diff = np.roll(path, -1, axis=0) - path
        dist = np.hypot(diff[:, 0], diff[:, 1])
        idxs = dist > 0
        path = path[idxs]
        diff = diff[idxs]
        dist = dist[idxs]
        lengths = np.maximum(1, np.ceil(dist / 1.55).astype(int))
        idx = np.repeat(np.arange(len(dist)), lengths)
        phase = (
            np.arange(len(idx)) - np.repeat(np.cumsum(lengths) - lengths, lengths) + 0.5
        ) / lengths[idx]
        locations = path[idx] + diff[idx] * phase[:, None]
        x, y = locations.T
        tx = diff[idx, 0] / dist[idx]
        ty = -diff[idx, 1] / dist[idx]
        iy = np.rint(y).astype(int).clip(0, s.height - 1)
        ix = np.rint(x).astype(int).clip(0, s.width - 1)
        # Move inward for edge pigment so transparent fringes do not tint a side.
        row, col = inside_index[:, iy, ix]
        start = s.back[iy, ix]
        end = np.maximum(start + 0.001, s.depth[iy, ix])
        use = np.ones(len(x), bool)
        if key == "03":
            l, t, r, b = s.bounds
            px = (x / s.width * (r - l) + l) * 553 / 1365
            py = (y / s.height * (b - t) + t) * 830 / 2048
            radius = np.hypot((px - 269.13) / 153.34, (py - 421.34) / 252.32)
            use = ~((radius > 0.89) & (radius < 1.073))
        sample_sides(
            cloud,
            s,
            x[use],
            y[use],
            tx[use],
            ty[use],
            start[use],
            end[use],
            s.color[row, col][use],
            1.7,
            (dist[idx] / lengths[idx])[use],
            key,
            secondary,
        )


def internal_sides(cloud, s, key, secondary):
    for direction in (0, 1):
        a = (slice(None, -1), slice(None)) if direction == 0 else (slice(None), slice(None, -1))
        b = (slice(1, None), slice(None)) if direction == 0 else (slice(None), slice(1, None))
        za = s.depth[a]
        zb = s.depth[b]
        visible = (s.alpha[a] > 0.48) & (s.alpha[b] > 0.48) & (np.abs(za - zb) > 3.2 / s.height)
        if key == "03":
            px, py = frame_coords(s.bounds, s.height, s.width)
            # The analytic salmon wall closes the case. Curtains are needed only
            # on the actual projections rising from its otherwise flat front.
            elevated = np.maximum(za, zb) > 0.190
            visible &= elevated & (px[a] > 126) & (px[a] < 400)
        elif key == "27":
            px, py = frame_coords(s.bounds, s.height, s.width)
            for cx, cy in ((218, 310), (329, 312)):
                eye = np.hypot((px[a] - cx) / 58, (py[a] - cy) / 70) < 1.02
                visible &= ~eye | (np.maximum(za, zb) > 0.347)
        elif key == "13":
            px, py = frame_coords(s.bounds, s.height, s.width)
            for cx, cy, rx, ry, _ in ROCK_DISCS:
                visible &= np.hypot((px[a] - cx) / rx, (py[a] - cy) / ry) > 1.12
        y, x = np.nonzero(visible)
        if not len(x):
            continue
        start = np.minimum(za[y, x], zb[y, x])
        end = np.maximum(za[y, x], zb[y, x])
        farther = zb[y, x] > za[y, x]
        ci = y + (farther if direction == 0 else 0)
        cj = x + (farther if direction == 1 else 0)
        start = np.minimum(end - 0.0005, np.maximum(start, s.back[ci, cj]))
        tx = np.full(len(x), float(direction == 0))
        ty = np.full(len(x), float(direction == 1))
        sample_sides(
            cloud,
            s,
            x + (0.5 if direction == 1 else 0),
            y + (0.5 if direction == 0 else 0),
            tx,
            ty,
            start,
            end,
            s.color[ci, cj],
            1.8,
            np.ones(len(x)),
            key,
            secondary,
        )


def bake(key, s, secondary=None):
    cloud = Cloud()
    if key == "27":
        tiled_assembly(cloud, s, secondary)
        tiled_eye_support(cloud, s)
        px, py = frame_coords(s.bounds, s.height, s.width)
        s.alpha = s.alpha.copy()
        s.alpha[(px < 145.3) & (py < 502) & (py > 220)] = 0
    if key == "14":
        rough_carrier(cloud, s)
    if key == "03":
        oval_wall(cloud, s, secondary)
    if key == "04":
        timber_sides(cloud, s, secondary)
        horn_mesh(cloud, s, secondary)
        x, y = frame_coords(s.bounds, s.height, s.width)
        dark = s.color.mean(axis=-1) < 0.53
        horn = (x > 312) & (y > 250) & (y < 711) & dark
        # Keep the front of the opening with its different little objects.
        cap = (y > 675) & (s.color[..., 0] - s.color[..., 2] > 0.060)
        s.alpha = s.alpha.copy()
        s.alpha[horn & ~cap] = 0
    if key == "13":
        stone_shafts(cloud, s, secondary)
        # Separate front caps from their cement carrier. A single height field
        # would place a curtain of front-photo pixels between both surfaces.
        px, py = frame_coords(s.bounds, s.height, s.width)
        footprint = np.zeros_like(s.alpha, bool)
        for cx, cy, rx, ry, tip in ROCK_DISCS:
            r = np.hypot((px - cx) / rx, (py - cy) / ry)
            cap = np.clip((1.035 - r) * 11, 0, 1) * s.alpha
            cap_z = np.full_like(s.depth, tip) + 0.005 * np.maximum(0, 1 - r * r)
            # The tiny cast forms on the end faces stand slightly proud.
            local = cv2.cvtColor(s.color, cv2.COLOR_RGB2GRAY)
            cap_z += 0.004 * np.clip((0.47 - local) * 3, 0, 1) * np.maximum(0, 1 - r * r)
            surface_layer(cloud, s, cap_z, s.color, cap, 1)
            footprint |= r < 1.18
        rough_z = cv2.inpaint(
            s.depth.astype(np.float32), np.uint8(footprint) * 255, 5, cv2.INPAINT_NS
        )
        carrier = (
            cv2.inpaint(
                np.uint8(s.color.clip(0, 1) * 255), np.uint8(footprint) * 255, 7, cv2.INPAINT_TELEA
            ).astype(np.float32)
            / 255
        )
        s = Surface(
            carrier,
            s.alpha,
            np.clip(rough_z, 0.004, 0.30),
            s.back,
            s.bounds,
            s.height,
            s.width,
            s.thickness,
        )
    if key == "17" and secondary is not None:
        x, y = frame_coords(s.bounds, s.height, s.width)
        # The four pencils have separate backs and staggered lengths in view 18.
        pencil = (x > 361) & (x < 386) & (y > 288) & (y < 650)
        s.alpha = s.alpha.copy()
        s.alpha[pencil] = 0
        secondary.add_pencils(cloud)
    surface_layer(cloud, s, s.depth, s.color, s.alpha, 1)
    # A restrained unseen reverse closes raised objects for grazing angles.
    rear_color = smooth(s.color, 2.0) * 0.78
    rear = s.back.copy()
    # Smooth a hidden reverse to the wall, avoiding unsupported needles at the
    # silhouette from single-view depth noise. Tangent normals remain bounded.
    if key not in ("03", "04", "17"):
        rear = np.minimum(s.depth - 0.001, smooth(rear, max(1, s.height * 0.009)))
    rear_mask = s.alpha
    if key == "03":
        px, py = frame_coords(s.bounds, s.height, s.width)
        radius = np.hypot((px - 269.13) / 153.34, (py - 421.34) / 252.32)
        rear = np.where(radius < 1.02, 0.002, rear)
        rear_mask = s.alpha.copy()
        rear_mask[(radius > 0.98) & (radius < 1.10)] = 0
    surface_layer(cloud, s, rear, rear_color, rear_mask, 2, True)
    if key == "03":
        high = (s.depth > 0.207) & (s.alpha > 0.45)
        radius = max(2, round(s.height / 110))
        patch = (
            cv2.inpaint(
                np.uint8(s.color.clip(0, 1) * 255), np.uint8(high) * 255, radius, cv2.INPAINT_TELEA
            )
            / 255
        )
        surface_layer(cloud, s, np.full_like(s.depth, 0.162), patch, high.astype(np.float32), 1)
    sample_contours(cloud, s, key, secondary)
    internal_sides(cloud, s, key, secondary)
    return cloud


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("originals", type=Path)
    parser.add_argument("masks", type=Path)
    parser.add_argument("predictions", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--ids", nargs="+", default=list(DIMENSIONS))
    parser.add_argument("--camera-originals", type=Path)
    parser.add_argument("--sample-height", type=int, default=390)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    path = args.output / "manifests.json"
    records = json.loads(path.read_text()) if path.exists() else {}
    for key in args.ids:
        s = prepare(
            key,
            args.originals,
            args.masks,
            args.predictions,
            args.sample_height,
            args.camera_originals,
        )
        secondary = (
            SideReference(key, s, args.originals, args.camera_originals)
            if key in set(CAMERAS) | {"03", "13"}
            else None
        )
        depth_for_export = s.depth.copy()
        cloud = bake(key, s, secondary)
        target = args.output / (key + ".spz")
        cloud.write(target)
        depth_dir = args.output / "depth"
        depth_dir.mkdir(exist_ok=True)
        # Keep edge texels extended. The exact silhouette is provided by the paired cutout.
        depth = np.uint8(np.rint((depth_for_export / s.thickness).clip(0, 1) * 255))
        field = Image.fromarray(depth)
        longest = max(field.size)
        field.resize(
            tuple(round(n * 432 / longest) for n in field.size), Image.Resampling.BILINEAR
        ).save(depth_dir / (key + ".png"))
        records[key] = {
            "width": (s.bounds[2] - s.bounds[0]) / (s.bounds[3] - s.bounds[1]),
            "height": 1,
            "depth": round(s.thickness, 6),
            "depthEstimated": DIMENSIONS[key][2] is None,
            "splatCount": cloud.count,
            "sourceBounds": s.bounds,
        }
        path.write_text(json.dumps(records, ensure_ascii=False, sort_keys=True, indent=2) + "\n")
        print(key, cloud.count, "Gaussians,", target.stat().st_size, "bytes.", flush=True)


if __name__ == "__main__":
    main()
