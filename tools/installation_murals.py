"""Extract the paint on the gallery walls from the documented installation views.

Usage: python installation_murals.py ORIGINAL_PHOTOS OUTPUT_DIRECTORY
Requires NumPy, Pillow and OpenCV. Coordinates below were measured on reduced
views of the source photographs. Extraction itself uses the full resolution.
"""

import argparse
import json
import re
from pathlib import Path

import cv2
import numpy as np
from PIL import Image


# The paths fence off each visible painted shape, including the portion behind
# a mounted assembly. The photographic pixels supply the color and stippling.
MARKS = [
    dict(name="04-ocre", anchor="04", view=6, size=(560,840), art=(251,239,308,399),
         path="""M 305 805 L 326 805 C 333 754 360 635 369 554 C 377 481 380 382 374 325
         C 370 286 342 237 309 218 C 281 202 255 208 241 230 C 226 252 228 278 224 312
         C 219 358 210 407 225 433 C 239 462 281 453 302 435 C 319 422 326 403 329 397
         C 334 385 348 388 351 403 C 357 441 350 544 342 600 C 332 665 314 752 305 805 Z""",
         sample=(231,372,250,409), hide=(247,230,318,411)),
    dict(name="03-bleu", anchor="03", view=7, size=(460,690), art=(226,213,298,350),
         path="""M 397 234 C 372 238 348 260 329 301 C 348 274 373 257 397 273 Z""",
         xscale=1.56),
    dict(name="13-corail", anchor="13", view=10, size=(1050,700), art=(310,378,368,471),
         path="""M 220 268 C 217 252 231 243 242 245 C 254 245 263 253 260 264
         C 277 264 289 272 306 274 C 329 275 346 287 346 303
         C 344 316 337 324 321 323 C 305 322 307 304 295 295
         C 286 288 271 281 262 283 C 261 304 255 341 264 359
         C 280 389 314 403 337 405 C 354 404 369 393 384 376
         C 368 397 352 408 338 412 C 313 414 273 393 253 369
         C 234 346 225 305 220 268 Z""",
         plane=(.00066,350,1.02), sample=(232,269,247,281),
         hide=(307,380,368,415), clip=(0,0,1050,700)),
    dict(name="11-peche", anchor="11", view=10, size=(1050,700), art=(502,339,535,393),
         path="""M 402 554 L 440 549 C 439 494 436 433 443 397 C 447 376 454 358 460 350
         C 464 348 463 358 469 362 C 474 369 483 367 488 359 C 494 349 491 334 484 330
         C 473 324 462 331 455 340 C 435 364 422 410 415 451
         C 409 487 406 526 402 554 Z""",
         plane=(.00072,350,1.17)),
    dict(name="09-aqua", anchor="09", view=10, size=(1050,700), art=(563,287,598,358),
         path="""M 646 522 L 658 520 C 658 502 663 480 667 463 C 673 444 672 435 662 433
         C 650 434 636 446 636 458 C 634 471 645 475 651 467 C 654 460 653 459 655 457
         C 657 461 654 480 650 496 Z""",
         plane=(.00077,350,1.23)),
    dict(name="15-vert", anchor="15", view=16, size=(560,840), art=(176,199,392,421),
         path="""M 64 811 L 100 811 C 104 768 119 723 127 679 C 134 630 142 578 142 552
         C 143 520 127 502 103 502 C 69 501 45 526 45 551 C 44 588 65 632 71 668
         C 79 714 74 764 64 811 Z
         M 160 811 L 212 811 C 218 758 225 691 236 626 C 242 597 232 576 212 566
         C 187 555 169 562 161 584 C 154 610 164 668 162 709 Z"""),
    dict(name="17-ocre", anchor="17", view=18, size=(460,690), art=(112,289,221,543),
         path="""M 460 29 C 378 41 294 59 250 85 C 180 128 133 211 108 296
         C 85 370 80 443 89 507 C 95 554 107 580 144 587
         C 191 600 230 569 254 535 C 285 487 276 444 268 400
         C 260 344 238 285 232 230 C 222 173 236 121 269 100
         C 309 75 385 50 460 38 Z""",
         sample=(145,249,184,281), hide=(106,284,232,552)),
    dict(name="19-aqua", anchor="19", view=29, size=(1050,700), art=(629,237,689,417),
         path="""M 710 583 L 726 589 C 729 566 739 544 751 537 C 766 525 775 531 767 549
         C 760 563 756 580 755 597 L 813 613 C 811 574 793 511 765 451
         C 756 431 749 405 740 407 C 730 411 730 428 741 443 C 751 457 749 461 745 468
         C 733 486 714 535 710 583 Z""",
         plane=(-.00105,349,1.49)),
    dict(name="22-corail", anchor="22", view=29, size=(1050,700), art=(166,291,231,374),
         path="""M 99 177 C 127 179 158 183 158 204 C 157 217 148 227 165 235
         C 183 246 209 244 222 266 C 236 283 221 294 210 309
         C 198 326 177 345 158 343 C 136 342 120 328 129 306
         C 135 291 158 275 155 259 C 152 244 145 218 134 212
         C 125 205 109 207 99 209 Z""",
         plane=(.00057,349,1.06), sample=(143,300,159,326),
         hide=(162,287,232,350)),
    dict(name="23-ocre", anchor="23", view=25, size=(460,690), art=(176,164,273,340),
         path="""M 364 658 L 399 657 C 402 614 407 545 404 500
         C 402 433 384 366 366 295 C 356 246 345 208 316 186
         C 288 164 247 151 227 154 C 202 157 173 166 150 183
         C 126 199 120 229 125 263 C 127 302 144 334 172 350
         C 192 363 213 367 235 375 C 264 392 308 409 330 434
         C 350 465 359 517 361 559 C 364 600 364 633 364 658 Z""",
         sample=(281,234,321,289), hide=(166,161,280,353)),
    dict(name="23-vert", anchor="23", view=21, size=(560,840), art=(409,430,450,529),
         path="""M 401 218 C 404 248 418 269 445 271 C 473 272 503 264 525 255
         L 525 266 C 498 274 468 277 444 275 C 417 273 405 257 401 218 Z""",
         plane=(-.0008,414,1.33)),
    dict(name="27-corail", anchor="27", view=28, size=(460,690), art=(173,170,293,345),
         path="""M 0 388 C 53 390 95 407 128 438 C 147 455 160 473 177 473
         C 194 473 206 451 225 428 C 248 398 274 376 302 377
         C 336 378 360 403 371 437 C 384 477 375 515 354 540
         C 341 557 311 572 288 589 C 264 607 245 620 222 617
         C 195 614 180 579 161 545 C 141 504 120 471 99 452
         C 69 428 34 406 0 402 Z"""),
]


def curve_mask(path, scale, width, height):
    tokens = re.findall(r"[MLCZ]|-?\d+(?:\.\d+)?", path)
    cursor, shapes, points = 0, [], []
    while cursor < len(tokens):
        op = tokens[cursor]
        cursor += 1
        if op == "Z":
            shapes.append(np.int32(np.round(np.array(points) * scale)))
            points = []
        elif op in ("M", "L"):
            points.append(np.float32(tokens[cursor:cursor + 2]))
            cursor += 2
        elif op == "C":
            p0 = points[-1]
            p1, p2, p3 = np.float32(tokens[cursor:cursor + 6]).reshape(3, 2)
            cursor += 6
            for t in np.linspace(.04, 1, 25):
                s = 1 - t
                points.append(s**3*p0 + 3*s*s*t*p1 + 3*s*t*t*p2 + t**3*p3)
    mask = np.zeros((height,width), np.uint8)
    cv2.fillPoly(mask, shapes, 255, lineType=cv2.LINE_AA)
    return mask


def wall_colors(rgb, mask, spec, scale):
    # Local affine illumination fit. Sample a ring outside the paint and
    # reject contaminated pixels from floor, adjoining walls and objects.
    margin = max(5, int(16 * scale))
    k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (margin * 2 + 1,) * 2)
    outer = cv2.dilate(mask, k)
    k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (max(3, round(6 * scale)) | 1,) * 2)
    ring = (outer > 100) & (cv2.dilate(mask, k) < 10)
    h, w = mask.shape
    ay, ax = np.ogrid[:h, :w]
    if "hide" in spec:
        x0,y0,x1,y1 = np.array(spec["hide"]) * scale
        ring &= ~((ax >= x0) & (ax <= x1) & (ay >= y0) & (ay <= y1))
    ys, xs = np.nonzero(ring)
    samples = rgb[ys,xs]
    safe = (samples.min(axis=1) > 160) & (np.ptp(samples, axis=1) < 22)
    xs,ys,samples = xs[safe],ys[safe],samples[safe]
    A = np.column_stack((np.ones(len(xs)), xs / w, ys / h))
    keep = np.ones(len(xs), dtype=bool)
    for _ in range(4):
        coeff = np.linalg.lstsq(A[keep], samples[keep], rcond=None)[0]
        error = np.max(np.abs(samples - A @ coeff), axis=1)
        keep = error < max(3., np.quantile(error, .74))
    return (coeff[0] + (ax / w)[...,None] * coeff[1] + (ay / h)[...,None] * coeff[2]).astype(np.float32)


def restore_occluded(delta, mask, spec, scale):
    if "hide" not in spec:
        return delta
    x0,y0,x1,y1 = np.rint(np.array(spec["hide"]) * scale).astype(int)
    l,t,r,b = np.rint(np.array(spec["sample"]) * scale).astype(int)
    patch = delta[t:b,l:r].copy()
    patch -= cv2.GaussianBlur(patch, (0,0), max(3, 8 * scale))
    patch = np.concatenate((patch, patch[:,::-1]), axis=1)
    patch = np.concatenate((patch, patch[::-1]), axis=0)
    # Extrapolate low frequencies from the same painted form around the
    # sculpture, then reinstate pigment texture from an unobstructed patch.
    # Use a downsampled neighborhood for the broad luminance field.
    pad = round(70 * scale)
    dh, dw = mask.shape
    l0,t0,r0,b0 = max(0,x0-pad),max(0,y0-pad),min(dw,x1+pad),min(dh,y1+pad)
    roi = delta[t0:b0,l0:r0]
    clear = (mask[t0:b0,l0:r0] / 255).astype(np.float32)
    clear[y0-t0:y1-t0,x0-l0:x1-l0] = 0
    small = (max(12, round(roi.shape[1] / (scale * 4))),
             max(12, round(roi.shape[0] / (scale * 4))))
    weight = cv2.resize(clear,small,interpolation=cv2.INTER_AREA)
    values = cv2.resize(roi * clear[...,None],small,interpolation=cv2.INTER_AREA)
    weight = cv2.GaussianBlur(weight,(0,0),6)
    values = cv2.GaussianBlur(values,(0,0),6)
    smooth = cv2.resize(values / np.maximum(.00001, weight[...,None]),
                        (roi.shape[1],roi.shape[0]))
    gap_w, gap_h = r0-l0, b0-t0
    tile = np.tile(patch, (gap_h // patch.shape[0] + 1, gap_w // patch.shape[1] + 1, 1))
    fill = smooth + tile[:gap_h,:gap_w]
    blend = np.zeros((gap_h,gap_w),np.float32)
    blend[y0-t0:y1-t0,x0-l0:x1-l0] = 1
    delta[t0:b0,l0:r0] = roi * (1-blend[...,None]) + fill * blend[...,None]
    return delta


def rectification(spec, scale):
    # Horizontals converge on oblique installation photographs while the
    # photographer has kept the verticals parallel. Undo both effects around
    # the adjacent artwork and express offsets in that artwork's height.
    l,t,r,b = np.array(spec["art"], dtype=float)
    ax, ay = (l + r) / 2, (t + b) / 2
    slope, horizon, k = spec.get("plane", (0., ay, spec.get("xscale", 1.)))
    def transform(xy):
        x, y = np.asarray(xy, dtype=float).T
        depth = 1. - slope * (x - ax)
        return np.column_stack(((x - ax) * k / depth, (y - horizon) / depth - (ay - horizon)))
    return transform, b - t


def extract(originals, output, spec):
    file = originals / f"{spec['view']:02}.jpg"
    image = np.array(Image.open(file).convert("RGB"))
    ih, iw = image.shape[:2]
    ref_w, ref_h = spec["size"]
    scale = iw / ref_w
    mask = curve_mask(spec["path"], scale, iw, ih)
    bg = wall_colors(image.astype(np.float32), mask, spec, scale)
    delta = restore_occluded(image.astype(np.float32) - bg, mask, spec, scale)
    strength = np.max(np.abs(delta), axis=2)
    # Premultiplication against a neutral wall carries actual photographic
    # variations in pigment without including the lighting of the source wall.
    opacity = np.clip(.07 + strength / 115, .07, .88)
    color = np.uint8(np.clip(np.float32([242,242,241]) + delta / opacity[...,None], 0, 255))
    matte = (mask / 255) * np.clip((strength - 1) / 4, 0, 1)
    alpha = np.uint8(np.clip(255 * opacity * matte, 0, 255))
    rgba = np.dstack((color, alpha))
    x,y,w,h = cv2.boundingRect(mask)
    quad = np.float32([[x,y],[x+w,y],[x+w,y+h],[x,y+h]])
    transform, art_height = rectification(spec, scale)
    plane = transform(quad / scale)
    minimum, maximum = plane.min(0), plane.max(0)
    raster_scale = min(scale, 1000 / max(maximum - minimum))
    size = np.ceil((maximum - minimum) * raster_scale + 4).astype(int)
    projected = np.float32((plane - minimum) * raster_scale + 2)
    matrix = cv2.getPerspectiveTransform(quad, projected)
    rgba = cv2.warpPerspective(rgba, matrix, tuple(size), flags=cv2.INTER_LINEAR)
    filename = "mur-" + spec["name"] + ".webp"
    Image.fromarray(rgba).save(output / filename, format="WEBP", quality=86, method=6, alpha_quality=99)
    center = (maximum + minimum) / 2 / art_height
    dims = size / raster_scale / art_height
    return {"texture": "/installation/" + filename, "anchor": spec["anchor"],
            "width": round(dims[0],4), "height": round(dims[1],4),
            "x": round(center[0],4), "y": round(-center[1],4), "sourceView": spec["view"]}


def build(originals, output):
    target = output / "manifest.json"
    manifest = json.loads(target.read_text()) if target.exists() else {}
    records = []
    for spec in MARKS:
        records.append(extract(originals, output, spec))
    manifest["murals"] = records
    target.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("originals", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    build(args.originals, args.output)
