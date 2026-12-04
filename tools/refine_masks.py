"""Prepare alpha mattes and cropped photographic surfaces from gallery originals.

Run segment_works.swift first to produce the native-resolution Vision mattes.
Arguments: ORIGINAL_DIRECTORY VISION_DIRECTORY MASK_DIRECTORY SURFACE_DIRECTORY.
"""
import argparse
import json
from io import BytesIO
from pathlib import Path
from tempfile import NamedTemporaryFile

import cv2
import numpy as np
from PIL import Image


WORKS = (3, 4, 8, 9, 11, 13, 14, 15, 17, 19, 20, 22, 23, 26, 27)


def ellipse(radius):
    return cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * radius + 1, 2 * radius + 1))


def neutral_wall(im, window=7):
    rgb = im.astype(np.float32)
    mean = cv2.blur(rgb, (window, window))
    variance = np.maximum(cv2.blur(rgb * rgb, (window, window)) - mean * mean, 0)
    deviation = np.sqrt(variance.mean(axis=2))
    return (rgb.max(2) - rgb.min(2) < 14) & (rgb.max(2) > 129) & (deviation < 4.6)


def fabric_pieces(shape):
    cloth = np.zeros(shape,np.uint8)
    # Left tassel and the two sets of painted rectangular tabs visible behind
    # the lower rim. The points follow their photographed, oblique outer edges.
    outlines = [[(193,1158),(214,1155),(232,1190),(249,1239),(258,1260),
                 (258,1308),(252,1323),(246,1324),(251,1345),(241,1339),
                 (246,1355),(239,1352),(238,1361),(235,1360),(235,1372),
                 (239,1396),(199,1393),(198,1355),(200,1328),(193,1322),
                 (185,1302),(192,1296),(182,1278),(176,1270),(176,1238),
                 (181,1205),(184,1183)],
                [(833,1404),(980,1328),(992,1364),(996,1387),(1004,1459),
                 (970,1464),(932,1468),(933,1472),(890,1478),(886,1468),
                 (851,1473),(844,1427)],
                [(978,1334),(1085,1200),(1104,1218),(1138,1228),
                 (1142,1238),(1134,1260),(1122,1262),(1132,1268),
                 (1121,1306),(1107,1303),(1118,1313),(1107,1353),
                 (1094,1357),(1068,1349),(1100,1372),(1090,1398),
                 (1050,1382),(982,1356)]]
    for outline in outlines:
        cv2.fillPoly(cloth,[np.array(outline,np.int32)],1)
    return cloth


def expose_wall(labels,image,bounds):
    l,t,r,b = bounds
    roi = labels[t:b,l:r]
    white = neutral_wall(image[t:b,l:r],3)
    roi[:] = np.where(white,cv2.GC_BGD,cv2.GC_PR_FGD)


def preserve_thin_edges(labels,native,bounds):
    l,t,r,b = bounds
    binary = native[t:b,l:r]
    roi = labels[t:b,l:r]
    # Near-white and narrow elements have little contrast against plaster. Seed
    # their centerline before fitting local colors along the outer 2–4 pixels.
    roi[cv2.erode(binary,ellipse(2)) != 0] = cv2.GC_FGD
    roi[cv2.dilate(binary,ellipse(4)) == 0] = cv2.GC_BGD


def initialize(work, im, original):
    prior = (original >= 126).astype(np.uint8)
    if work == 26:
        # The pale right cord has very little contrast across this short span.
        rope = np.array([(1165,952),(1186,952),(1185,979),(1186,1006),
                         (1167,1006),(1166,989),(1165,970)],np.int32)
        lower = np.array([(1170,1086),(1189,1086),(1189,1101),(1187,1116),
                          (1186,1133),(1168,1130),(1170,1114)],np.int32)
        cv2.fillPoly(prior,[rope,lower],1)
    native = prior.copy()
    if work == 15:
        cloth = fabric_pieces(prior.shape)
        prior |= cloth
    radius = 8 if work in (3, 4, 8, 9, 14, 20) else 12
    if work == 15:
        radius = 24
    search = cv2.dilate(prior, ellipse(radius)).astype(bool)
    inside = cv2.erode(prior, ellipse(radius)).astype(bool)
    labels = np.where(prior, cv2.GC_PR_FGD, cv2.GC_PR_BGD).astype('uint8')
    labels[~search] = cv2.GC_BGD
    labels[inside] = cv2.GC_FGD

    # These specific pale materials can otherwise be confused with the wall.
    for box in {11:[(275,415,1080,1540)],14:[(350,60,1000,260)],
                26:[(1040,880,1240,1280),(470,555,795,993)],
                27:[(275,490,400,1260)]}.get(work,[]):
        preserve_thin_edges(labels,native,box)
    if work == 4:
        expose_wall(labels,im,(493,1270,536,1461))
    if work == 9:
        expose_wall(labels,im,(437,525,502,570))
    if work == 15:
        labels[cv2.erode(native,ellipse(2)) != 0] = cv2.GC_FGD
        labels[cv2.erode(cloth,ellipse(4)) != 0] = cv2.GC_FGD
        labels[cv2.dilate(prior,ellipse(7)) == 0] = cv2.GC_BGD
        # The narrow gap beside the tassel shows a shadow falling on the wall.
        box = (213,1184,276,1275)
        l,t,r,b = box
        wedge = np.zeros((b-t,r-l),np.uint8)
        cv2.fillPoly(wedge,[np.array([(0,0),(22,12),(62,70),(57,90),
                                     (31,67),(14,32)],np.int32)],1)
        patch = im[t:b,l:r].astype(np.int16)
        labels[t:b,l:r][(wedge != 0) & (patch.max(2)-patch.min(2) < 8)] = cv2.GC_BGD
    if work == 19:
        # Openings in the pulp at the right edge reveal the gallery wall.
        for box in ((927,1194,1016,1326),(958,766,1048,880)):
            expose_wall(labels,im,box)
    if work == 22:
        top = labels[423:515,246:1113]
        patch = im[423:515,246:1113].astype(np.int16)
        neutral = (patch.mean(2)>143) & (patch.max(2)-patch.min(2)<27)
        _, areas = cv2.connectedComponents(neutral.astype('uint8'),8)
        # A few gaps are enclosed where neighboring yellow tips overlap.
        counts = np.bincount(areas.ravel())
        wall = (areas != 0) & (counts[areas] >= 24)
        around = cv2.dilate(wall.astype(np.uint8),ellipse(3)).astype(bool)
        top[around & (top == cv2.GC_FGD)] = cv2.GC_PR_FGD
        top[wall] = cv2.GC_BGD
    if work == 23:
        # The interlaced felt has dozens of tiny openings. Use the photograph's
        # locally untextured, neutral wall as background samples for each one.
        patch = labels[160:1835, 190:1088]
        wall = neutral_wall(im[160:1835, 190:1088], 5).astype(np.uint8)
        core = cv2.erode(wall, ellipse(2)).astype(bool)
        around = cv2.dilate(core.astype(np.uint8), ellipse(20)).astype(bool)
        patch[around & (patch == cv2.GC_FGD)] = cv2.GC_PR_FGD
        patch[(wall != 0) & around] = cv2.GC_PR_BGD
        patch[core] = cv2.GC_BGD
    return labels


def refine(work, image, original):
    labels = initialize(work, image, original)
    x, y, w, h = cv2.boundingRect((labels != cv2.GC_BGD).astype('uint8'))
    x0, y0 = max(x-8, 0), max(y-8, 0)
    x1, y1 = min(x+w+8, image.shape[1]), min(y+h+8, image.shape[0])
    crop = image[y0:y1,x0:x1].copy()
    lab = labels[y0:y1,x0:x1].copy()
    cv2.setRNGSeed(172)
    cv2.grabCut(crop, lab, None, np.zeros((1,65),np.float64), np.zeros((1,65),np.float64), 3, cv2.GC_INIT_WITH_MASK)
    binary = lab & 1
    count, components, stats, _ = cv2.connectedComponentsWithStats(binary, 8)
    if count > 1:
        binary = np.isin(components, np.flatnonzero((stats[:,cv2.CC_STAT_AREA] >= 28) & (np.arange(count) != 0))).astype('uint8')

    # Recover fractional coverage in a thin band. The foreground and background
    # colors come from opposite edges of the matte in the same source photograph.
    size = (9,9)
    weighted = crop.astype(np.float32)
    fg = cv2.erode(binary, ellipse(2)).astype(np.float32)
    bg = cv2.erode(1-binary, ellipse(2)).astype(np.float32)
    def average(weights):
        return cv2.blur(weighted * weights[:,:,None], size) / np.maximum(cv2.blur(weights,size), 1e-5)[:,:,None]
    foreground, background = average(fg), average(bg)
    delta = foreground - background
    norm = (delta*delta).sum(axis=2)
    alpha = np.clip(((weighted-background)*delta).sum(axis=2) / np.maximum(norm,1), 0,1)
    valid = (cv2.blur(fg,size) > .015) & (cv2.blur(bg,size) > .015) & (norm > 280)
    smooth = cv2.GaussianBlur(binary.astype(np.float32), (3,3), .56)
    edge = (fg+bg < .5) & valid
    smooth[edge] = .08*smooth[edge]+.92*alpha[edge]
    matte = np.zeros(image.shape[:2],np.uint8)
    smooth[smooth < .022] = 0
    smooth[smooth > .978] = 1
    matte[y0:y1,x0:x1] = np.rint(255*smooth).astype('uint8')
    # Remove the wall contribution from antialiased edge pixels before putting
    # the work in a different scene. Opaque pixels retain the source RGB.
    edge &= (smooth > 0) & (smooth < 1)
    rgb = image.copy()
    corrected = (weighted[edge]-(1-smooth[edge,None])*background[edge])/np.maximum(smooth[edge,None], .035)
    rgb[y0:y1,x0:x1][edge] = np.clip(corrected,0,255).astype(np.uint8)
    return matte, rgb


def replace_bytes(path, data):
    # Preview clients may request a texture while the generator is rerunning.
    with NamedTemporaryFile(dir=path.parent, delete=False) as temporary:
        temporary.write(data)
        temporary_name = temporary.name
    Path(temporary_name).replace(path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for directory_argument in ("originals", "vision", "masks", "surfaces"):
        parser.add_argument(directory_argument, type=Path)
    parser.add_argument("--works", type=int, nargs="+", choices=WORKS, default=WORKS)
    args = parser.parse_args()
    for directory in (args.masks, args.surfaces):
        directory.mkdir(exist_ok=True, parents=True)
    manifest = args.surfaces / "bounds.json"
    bounds = json.loads(manifest.read_text()) if manifest.exists() else {}
    cv2.setNumThreads(2)
    for number in args.works:
        stem = f"{number:02}"
        original = cv2.imread(str(args.originals / f"{stem}.jpg"))
        rough = cv2.imread(str(args.vision / f"{stem}.png"), cv2.IMREAD_GRAYSCALE)
        if original is None or rough is None or original.shape[:2] != rough.shape:
            raise ValueError(f"Missing or mismatched input dimensions for work {stem}")
        mask, bgr = refine(number, original, rough)
        alpha = Image.fromarray(mask)
        bbox = alpha.getbbox()
        if not bbox:
            raise ValueError(f"The mask for work {stem} is empty")
        picture = Image.fromarray(cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB))
        picture.putalpha(alpha)

        encoded_mask = BytesIO()
        alpha.save(encoded_mask, format="PNG")
        encoded_texture = BytesIO()
        picture.crop(bbox).save(encoded_texture, format="WEBP", quality=93, method=6, exact=True)
        replace_bytes(args.masks / f"{stem}.png", encoded_mask.getvalue())
        replace_bytes(args.surfaces / f"{stem}.webp", encoded_texture.getvalue())
        bounds[stem] = bbox
        replace_bytes(manifest, (json.dumps(bounds, indent=2, sort_keys=True) + "\n").encode())
        print(stem, bbox, flush=True)


if __name__ == "__main__":
    main()
