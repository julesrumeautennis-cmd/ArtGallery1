"""Build the seven animal panels from the two documented photographic views.

Run with: python installation_panels.py CAMERA_ORIGINALS OUTPUT_DIRECTORY
Requires NumPy, OpenCV and Pillow. Camera-original 29 is 8688 × 5792 px.
Its calibration points below were measured on the 2048 × 1365 px derivative.
"""

import argparse
import io
import json
import struct
from pathlib import Path

import cv2
import numpy as np
from PIL import Image


# Clockwise corners on the painted back plane, starting at the top left.
# The close photograph looks along the group from the opposite direction to
# the five panels on the long wall in the installation view.
PANELS = [
    ("a", "Two violet birds", 3,
     [(50,335),(158,333),(159,449),(52,445)],
     [(872,837),(941,834),(941,891),(872,897)]),
    ("b", "Two rabbits", 7,
     [(161,334),(284,331),(285,454),(162,449)],
     [(1177,832),(1226,836),(1228,896),(1177,889)]),
    ("c", "Two armadillos", 4,
     [(287,333),(420,330),(421,460),(288,454)],
     [(951,832),(1018,830),(1018,887),(952,891)]),
    ("d", "Three birds", 6,
     [(423,329),(566,324),(567,462),(425,458)],
     [(1126,826),(1173,831),(1174,888),(1126,880)]),
    ("e", "Two deer", 2,
     [(575,326),(733,321),(734,465),(576,460)],
     [(789,839),(863,837),(863,896),(789,900)]),
    ("f", "Four spotted animals", 5,
     [(744,325),(919,318),(920,473),(745,467)],
     [(1029,829),(1094,826),(1094,883),(1029,886)]),
    ("g", "Two bears", 1,
     [(942,321),(1138,315),(1140,478),(945,475)],
     [(700,842),(778,840),(778,901),(700,905)]),
]

SOURCE = "https://andrewrafacz.com/exhibitions/juan-pablo-garza-2/"
WIDTH, HEIGHT, DEPTH = 0.270, 0.212, 0.027
TEX_W, TEX_H = 352, 280
# From the entrance these two far panels present a third, almost frontal
# angle. The blue return hides much less of the underlying silhouettes there.
ENTRANCE = {
    "b": [(3444.5,3099.5),(3536.5,3099),(3536.5,3175.5),(3446,3173.5)],
    "d": [(3342.5,3098),(3432.5,3098.5),(3430.5,3175),(3340.5,3172.5)]
}


def rectify(image, quad):
    destination = np.float32([[0, 0], [TEX_W - 1, 0],
                              [TEX_W - 1, TEX_H - 1], [0, TEX_H - 1]])
    transform = cv2.getPerspectiveTransform(np.float32(quad), destination)
    return cv2.warpPerspective(image, transform, (TEX_W, TEX_H), flags=cv2.INTER_CUBIC)


def turquoise(rgb):
    r, g, b = np.moveaxis(rgb.astype(np.float32), 2, 0)
    return (np.minimum(g, b) - r > 6) & (g > 77)


def align_detail(target, alternate):
    interior = np.zeros((TEX_H, TEX_W), np.uint8)
    interior[15:-15, 47:-60] = 255
    gray = lambda rgb: cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    try:
        score, matrix = cv2.findTransformECC(
            gray(target), gray(alternate), np.eye(2,3,dtype=np.float32),
            cv2.MOTION_AFFINE, (cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 80, 1e-6),
            inputMask=interior, gaussFiltSize=5)
        corners = np.float32([[[0,0],[TEX_W,0],[0,TEX_H],[TEX_W,TEX_H]]])
        if score > .6 and np.max(np.abs(cv2.transform(corners,matrix)-corners)) < 34:
            alternate = cv2.warpAffine(alternate, matrix, (TEX_W,TEX_H),
                                       flags=cv2.INTER_CUBIC | cv2.WARP_INVERSE_MAP,
                                       borderMode=cv2.BORDER_REPLICATE)
    except cv2.error:
        pass
    return alternate


def edge_view(photo, side):
    if side == "right":
        return photo
    if side == "left":
        return photo[:,::-1]
    if side == "bottom":
        return photo.transpose(1,0,2)
    return photo.transpose(1,0,2)[:,::-1]


def read_edge(photo, side):
    """Rectify the actual blue weave across each fold, following its outline."""
    rgb = edge_view(photo,side)
    h,w = rgb.shape[:2]
    blue = turquoise(rgb)
    limit = .76 if side in ("left","right") else .926
    profile = np.full(h,np.nan)
    swatches = np.zeros((h,64,3),np.uint8)
    for row in range(h):
        selected = np.flatnonzero(blue[row] & (np.arange(w) > limit * w))
        if selected.size < 3:
            continue
        # Ignore isolated matching pixels within the actual painted ground.
        spans = np.split(selected,np.where(np.diff(selected)>3)[0] + 1)
        run = max(spans,key=len)
        if len(run) < 2:
            continue
        lo,hi = run[0],run[-1]
        profile[row] = (hi-lo+1)/w
        swatches[row] = cv2.resize(rgb[row:row+1,lo:hi+1], (64,1))[0]
    available = np.flatnonzero(np.isfinite(profile))
    if available.size < h * .22:
        return None
    lines = np.arange(h)
    # Preserve the troughs between contiguous folds. The valleys remain
    # shallow even where only one edge pixel is visible.
    profile = np.nan_to_num(profile,nan=.005)
    profile = cv2.GaussianBlur(profile[:,None],(1,3),.7).ravel()
    good = np.flatnonzero(swatches.max(axis=(1,2)) > 0)
    for i in np.setdiff1d(lines,good):
        swatches[i] = swatches[good[np.argmin(np.abs(good-i))]]
    return profile, cv2.resize(swatches, (64,TEX_H), interpolation=cv2.INTER_AREA)


def photographed_edges(high, close, side):
    left = read_edge(high,"left")
    right = read_edge(high,"right")
    other = read_edge(close,"right")
    primary = left if side=="left" else right
    if primary is None:
        primary = other
    # In 29 the two panels around the corner face the same way as in 30.
    # Give both sides the observed blue cloth when one return is foreshortened.
    right = right if side=="right" else other
    left = left if side=="left" else primary
    top = read_edge(high,"top") or primary
    bottom = read_edge(high,"bottom") or top
    return {"left":left or primary,"right":right or primary,"top":top,"bottom":bottom}


def frame_mask(photo):
    yy,xx=np.indices((TEX_H,TEX_W))
    perimeter=(xx<TEX_W*.23)|(xx>TEX_W*.74)|(yy<TEX_H*.08)|(yy>TEX_H*.944)
    white=((np.max(photo,axis=2)-np.min(photo,axis=2)<23)&(np.min(photo,axis=2)>177))
    mask=(turquoise(photo)|white)&perimeter
    return cv2.dilate(mask.astype(np.uint8),np.ones((5,5),np.uint8))


def matched_photo(high, source):
    alternate = align_detail(high,source)
    missing = frame_mask(alternate)
    roi = np.s_[17:-18,48:-63]
    # Match this small replacement to the high-resolution installation image.
    # Each semicircular tab can hide different narrow areas in the two views.
    qlow = np.percentile(alternate[roi], (20,80), axis=(0,1))
    qhigh = np.percentile(high[roi], (20,80), axis=(0,1))
    gain = np.clip((qhigh[1]-qhigh[0]) / np.maximum(10,qlow[1]-qlow[0]), .7,1.36)
    alternate = (alternate.astype(np.float32)-qlow[0])*gain+qhigh[0]
    return alternate,missing


def reconstructed_face(high, close, entrance):
    missing = frame_mask(high)
    alternate, alt_missing = matched_photo(high, close)
    unavailable = missing.astype(bool)&alt_missing.astype(bool)
    if entrance is not None:
        third, third_missing = matched_photo(high, entrance)
        # The physical rim and its narrow cast shadow occupy the outer edge
        # of this distant view. Use only its unobstructed painted rectangle.
        yy,xx=np.indices((TEX_H,TEX_W))
        interior=(xx>.055*TEX_W)&(xx<.938*TEX_W)&(yy>.035*TEX_H)&(yy<.963*TEX_H)
        resolved = unavailable & interior & ~third_missing.astype(bool)
        alternate[resolved] = third[resolved]
        unavailable &= ~resolved
    if unavailable.any():
        # Only use a local photographed dark ground for cells occluded in
        # both views. No additions are made to the animal silhouettes.
        gray = high.mean(2)
        candidates = []
        for y in range(10,TEX_H-34,6):
            for x in range(45,TEX_W-76,6):
                crop = gray[y:y+23,x:x+28]
                peak = np.quantile(crop,.98)
                score = abs(np.median(crop)-63) + 2*max(0.,peak-106) - .07*np.std(crop)
                candidates.append((score,x,y))
        _,x,y=min(candidates)
        patch=high[y:y+23,x:x+28]
        patch=np.concatenate((patch,patch[:,::-1]),axis=1)
        patch=np.concatenate((patch,patch[::-1]),axis=0)
        ground=np.tile(patch,(TEX_H//46+1,TEX_W//56+1,1))[:TEX_H,:TEX_W]
        alternate[unavailable]=ground[unavailable]
    blend=cv2.GaussianBlur(missing.astype(np.float32),(3,3),.55)[...,None]
    return np.uint8(np.clip(high*(1-blend)+alternate*blend,0,255))


def make_glb(face, edges, filename):
    # Give each of the four folded returns its own measured texture strip.
    atlas = np.zeros((TEX_H, TEX_W+4*66, 3), np.uint8)
    atlas[:, :TEX_W] = face
    offsets = {}
    for i,(side,(_,weave)) in enumerate(edges.items()):
        start=TEX_W+66*i
        offsets[side]=start+1
        atlas[:,start:start+66]=np.pad(weave,((0,0),(1,1),(0,0)),mode="edge")
    buf = io.BytesIO()
    Image.fromarray(atlas).save(buf, format="JPEG", quality=95, subsampling=0)
    positions, normals, uvs, faces = [], [], [], []
    denom = atlas.shape[1]

    def vertex(x, y, z, u, v, normal):
        positions.append((x, y, z))
        normals.append(normal)
        uvs.append((u, v))
        return len(positions) - 1

    nx, ny = 52, 52
    luminance = cv2.GaussianBlur(cv2.cvtColor(face, cv2.COLOR_RGB2GRAY),
                                 (0, 0), 2).astype(np.float32) / 255
    for j in range(ny + 1):
        v = j / ny
        for i in range(nx + 1):
            u = i / nx
            z = .0081 + .0011 * luminance[round(v * (TEX_H - 1)), round(u * (TEX_W - 1))]
            vertex((u - .5) * WIDTH, (.5 - v) * HEIGHT, z,
                   (.5 + (TEX_W - 1) * u) / denom, v, (0, 0, 1))
    for j in range(ny):
        for i in range(nx):
            a = j * (nx + 1) + i
            faces.extend([(a, a + nx + 1, a + 1), (a + 1, a + nx + 1, a + nx + 2)])

    # The camera original resolves folded turquoise cloth on all four rims.
    # The scallop depths follow their silhouette in the photograph.
    for side,(profile,_) in edges.items():
        previous = None
        inner,outer = offsets[side],offsets[side]+63
        max_fold = max(.025,np.quantile(profile,.965))
        for i in range(201):
            v = i / 200
            p = profile[round(v * (len(profile) - 1))]
            z = float(np.clip(.0086 + .0184 * p/max_fold, .0091, DEPTH))
            sign = -1 if side in ("left","bottom") else 1
            if side in ("left","right"):
                x,y = sign*WIDTH*.5,(.5-v)*HEIGHT
                normal = (sign,0,0)
            else:
                x,y = (v-.5)*WIDTH,sign*HEIGHT*.5
                normal = (0,sign,0)
            xm,ym=x-normal[0]*.0013,y-normal[1]*.0013
            reverse = tuple(-c for c in normal)
            row = [vertex(x, y, 0, (inner+.5) / denom, v, normal),
                   vertex(x, y, z, (outer+.5) / denom, v, normal),
                   vertex(xm, ym, z-.0003, (outer-.5) / denom, v, reverse),
                   vertex(xm, ym, .0084, (inner+1.5) / denom, v, reverse)]
            if previous:
                for k in range(3):
                    faces.extend([(previous[k], row[k], previous[k + 1]),
                                  (row[k], row[k + 1], previous[k + 1])])
            previous = row
    # Rear closure is geometrical and receives an edge color since this side
    # is mounted against the wall and absent from both exhibition photographs.
    rear = [vertex(x * WIDTH / 2, y * HEIGHT / 2, 0, .012, .99, (0, 0, -1))
            for x, y in ((-1,-1),(1,-1),(1,1),(-1,1))]
    faces.extend([(rear[0], rear[2], rear[1]), (rear[0], rear[3], rear[2])])

    binary, views, accessors = bytearray(), [], []
    def block(data, target=None):
        while len(binary) % 4: binary.append(0)
        view = {"buffer": 0, "byteOffset": len(binary), "byteLength": len(data)}
        if target is not None: view["target"] = target
        views.append(view)
        binary.extend(data)
        return len(views) - 1

    def accessor(array, dtype, component, kind, target):
        a = np.asarray(array, dtype=dtype)
        index = block(a.tobytes(), target)
        item = {"bufferView": index, "componentType": component, "count": len(a), "type": kind}
        if kind == "VEC3":
            item.update(min=a.min(0).tolist(), max=a.max(0).tolist())
        accessors.append(item)
        return len(accessors) - 1

    pos = accessor(positions, "<f4", 5126, "VEC3", 34962)
    norm = accessor(normals, "<f4", 5126, "VEC3", 34962)
    uv = accessor(uvs, "<f4", 5126, "VEC2", 34962)
    idx = accessor(np.asarray(faces).ravel(), "<u2", 5123, "SCALAR", 34963)
    jpeg = block(buf.getvalue())
    while len(binary) % 4: binary.append(0)
    gltf = {
        "asset": {"version": "2.0"}, "extensionsUsed": ["KHR_materials_unlit"],
        "scene": 0, "scenes": [{"nodes": [0]}], "nodes": [{"mesh": 0}],
        "meshes": [{"primitives": [{"attributes": {"POSITION": pos, "NORMAL": norm, "TEXCOORD_0": uv},
                                    "indices": idx, "material": 0}]}],
        "materials": [{"doubleSided": True, "pbrMetallicRoughness": {
            "baseColorTexture": {"index": 0}, "metallicFactor": 0, "roughnessFactor": 1},
            "extensions": {"KHR_materials_unlit": {}}}],
        "textures": [{"source": 0, "sampler": 0}],
        "samplers": [{"magFilter": 9729, "minFilter": 9987, "wrapS": 33071, "wrapT": 33071}],
        "images": [{"bufferView": jpeg, "mimeType": "image/jpeg"}],
        "buffers": [{"byteLength": len(binary)}], "bufferViews": views, "accessors": accessors
    }
    header = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
    header += b" " * (-len(header) % 4)
    filename.write_bytes(struct.pack("<4sII", b"glTF", 2, 28 + len(header) + len(binary))
                         + struct.pack("<I4s", len(header), b"JSON") + header
                         + struct.pack("<I4s", len(binary), b"BIN\0") + binary)


def build(originals, output):
    close = np.array(Image.open(originals / "30.jpg").convert("RGB"))
    installation = np.array(Image.open(originals / "29.jpg").convert("RGB"))
    hall = np.array(Image.open(originals / "01.jpg").convert("RGB"))
    scale = np.array([installation.shape[1] / 2048, installation.shape[0] / 1365])
    hall_scale=np.array([hall.shape[1]/8688,hall.shape[0]/5792])
    output.mkdir(parents=True, exist_ok=True)
    records = []
    for letter, title, order, main_quad, opposite_quad in PANELS:
        name = "30" + letter
        alternate = rectify(close, main_quad)
        source_quad = np.float32(opposite_quad)*scale
        high = rectify(installation,source_quad)
        side = "left" if order<=5 else "right"
        third=rectify(hall,np.float32(ENTRANCE[letter])*hall_scale) if letter in ENTRANCE else None
        make_glb(reconstructed_face(high,alternate,third), photographed_edges(high,alternate,side),
                 output / (name+".glb"))
        # Put the complete actual edging in the photographic record. The
        # enlargement is expressed in the coordinate system of the two walls.
        center = source_quad.mean(axis=0)
        expanded = center + (source_quad-center) * np.array([1.056,1.09])
        photo = rectify(installation,expanded)
        Image.fromarray(photo).save(output / (name + ".webp"), lossless=True, method=6)
        native_w = .5*(np.linalg.norm(source_quad[1]-source_quad[0])+
                       np.linalg.norm(source_quad[2]-source_quad[3]))
        native_h = .5*(np.linalg.norm(source_quad[3]-source_quad[0])+
                       np.linalg.norm(source_quad[2]-source_quad[1]))
        records.append({
            "id": name, "title": title, "titleEn": title, "titleKind": "descriptive",
            "artist": "Juan Pablo Garza",
            "photo": f"/installation/{name}.webp", "model": f"/installation/{name}.glb",
            "year": None, "material": None, "dimensions": None,
            "widthM": WIDTH, "heightM": HEIGHT, "depthM": DEPTH,
            "scaleBasis": "Estimated against the neighbouring documented work in installation view 29.",
            "placement": {"exhibitionOrder": order, "wall": "22-20" if order <= 5 else "19-17",
                          "centerHeightM": .86},
            "sourceViews": [29,30,1] if third is not None else [29,30], "photoSourceView": 29,
            "nativeDetailPx": [round(native_w),round(native_h)], "source": SOURCE
        })
    target = output / "manifest.json"
    manifest = json.loads(target.read_text()) if target.exists() else {}
    manifest["panels"] = records
    target.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("originals", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    build(args.originals, args.output)
