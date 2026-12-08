"""Bake compact photographic surfels from the exhibition's calibrated SPZ v3 models.

Run with NumPy and Pillow: python tools/walk_surfaces.py
Positions stay in the full model's height-normalized, front-facing coordinate system.
"""
import gzip
import json
import struct
from pathlib import Path

import numpy as np
from PIL import Image

PUBLIC = Path(__file__).resolve().parents[1] / "public"
GRID = 144


def bake(path, width):
    raw = gzip.decompress(path.read_bytes())
    magic, version, count, degree, precision, _, _ = struct.unpack_from("<III4B", raw)
    assert (magic, version, degree) == (0x5053474E, 3, 0)
    buf = np.frombuffer(raw, dtype=np.uint8, offset=16)
    triplets = buf[:count * 9].reshape(count, 3, 3).astype(np.int32)
    xyz = (triplets[:, :, 0] + (triplets[:, :, 1] << 8) + (triplets[:, :, 2] << 16))
    xyz = ((xyz << 8) >> 8) / (2 ** precision)
    alpha = buf[count*9:count*10] / 255
    rgb = np.clip((buf[count*10:count*13].reshape(-1, 3) / 255 - 0.5) * (0.2820947918 / 0.15) + 0.5, 0, 1)
    packed = np.frombuffer(raw, dtype="<u4", offset=16 + count * 16)
    dominant = packed >> 30
    slots = (packed[:, None] >> np.array([20, 10, 0], dtype=np.uint32)) & 1023
    parts = (slots & 511) / (511 * np.sqrt(2)) * np.where(slots & 512, -1, 1)
    quat = np.empty((count, 4))
    quat[np.arange(4) != dominant[:, None]] = parts.ravel()
    quat[np.arange(count), dominant] = np.sqrt(np.maximum(0, 1 - (parts**2).sum(axis=1)))
    x, y, z, w = quat.T
    normal = np.column_stack((2*(x*z+w*y), 2*(y*z-w*x), 1-2*(x*x+y*y)))

    keep = alpha > 0.32
    xyz, rgb, normal = xyz[keep], rgb[keep], normal[keep]
    # Separate crossing faces inside a voxel: a bristle and its carrier must
    # not average into the same disk at an edge.
    axis = np.argmax(abs(normal), axis=1)
    sign = normal[np.arange(len(axis)), axis] < 0
    keys = np.column_stack((np.floor(xyz * GRID).astype(int), axis * 2 + sign))
    _, index, n = np.unique(keys, axis=0, return_inverse=True, return_counts=True)
    index = index.ravel()

    def mean(values):
        return np.column_stack([np.bincount(index, weights=v) / n for v in values.T])

    xyz, rgb, normal = mean(xyz), mean(rgb), mean(normal)
    normal /= np.maximum(1e-6, np.linalg.norm(normal, axis=1, keepdims=True))
    # Only project photographic detail where the visible front agrees with
    # the reconstruction. Side surfaces retain their own calibrated colours.
    photo = np.asarray(Image.open(PUBLIC / "surfaces" / (path.stem + ".webp")).convert("RGBA")) / 255
    uv = np.column_stack((xyz[:, 0] / width + 0.5, 0.5 - xyz[:, 1]))
    px, py = (uv * [photo.shape[1], photo.shape[0]]).astype(int).T
    source = photo[py.clip(0, photo.shape[0]-1), px.clip(0, photo.shape[1]-1)]
    cell = np.floor(uv * 100).astype(int)
    _, front_index = np.unique(cell, axis=0, return_inverse=True)
    front_index = front_index.ravel()
    front = np.full(front_index.max()+1, -np.inf)
    np.maximum.at(front, front_index, xyz[:, 2])
    weight = np.clip(1 - (front[front_index]-xyz[:, 2])*40, 0, 1)
    weight *= np.clip((abs(normal[:, 2])-0.25)*2, 0, 1) * source[:, 3]
    weight *= np.clip(1 - abs(source[:, :3]-rgb).mean(axis=1)*4, 0, 1)
    fields = [np.rint(xyz*16384).astype("<i2"), np.rint(normal*127).astype("i1"),
              np.rint(np.column_stack((rgb, weight))*255).astype("u1")]
    dest = PUBLIC / "models" / "walk" / (path.stem + ".gz")
    dest.parent.mkdir(exist_ok=True)
    payload = struct.pack("<If", len(xyz), 1.24 / GRID) + b"".join(f.tobytes() for f in fields)
    dest.write_bytes(gzip.compress(payload, compresslevel=9, mtime=0))


if __name__ == "__main__":
    for key, model in json.loads((PUBLIC / "models/manifests.json").read_text()).items():
        bake(PUBLIC / "models" / (key + ".spz"), model["width"])
