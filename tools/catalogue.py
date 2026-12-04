"""Build the visitor catalogue and photographic derivatives from the gallery page."""
import html
import json
import re
from io import BytesIO
from pathlib import Path
from urllib.request import Request, urlopen

from PIL import Image, ImageCms, ImageOps

ROOT = Path(__file__).resolve().parents[1] / "public"
PAGE = "https://andrewrafacz.com/exhibitions/juan-pablo-garza-2/"
# Angle around the gallery, estimated hanging height above the floor, and source views.
# The floor/wall seam and documented neighbours in views 10, 16, 21, 25 and 29 set the heights.
PLACEMENT = {
    3: (0, 1.53, [7, 1, 2]), 4: (.245, 1.80, [5, 6, 7]),
    8: (.535, 1.50, [10, 7]), 9: (.865, 1.64, [10]),
    11: (1.10, 1.36, [12, 10]), 13: (1.40, 0.98, [10]),
    14: (1.70, 1.56, [10]), 15: (2.18, 1.55, [16, 1]),
    17: (2.67, 2.00, [18, 29]), 19: (2.99, 1.41, [29]),
    20: (4.00, 1.08, [29]), 22: (4.28, 1.77, [29]),
    23: (4.82, 1.35, [24, 25, 21]), 26: (5.27, 1.54, [21]),
    27: (5.75, 1.52, [28, 21]),
}
DESCRIPTIONS = {
    3: "A pale green oval edged in pink, with brushes and metal handles projecting from its surface.",
    4: "A narrow upright form with a row of light-colored discs, a yellow element and a dark curve.",
    8: "Two speckled branches meet in a Y. Colored discs dot their surface.",
    9: "A lumpy gray form sits atop a brown stem with a brush at the tip.",
    11: "Rods and small stone-colored shapes form an open rectangular lattice.",
    13: "A vertical cluster of rounded, colorful shapes trails yellow fibers.",
    14: "A pink loop rises above a reddish structure with two padded feet.",
    15: "An irregular pink disc dotted with small objects, pieces of fabric and stems.",
    17: "An upright construction of dark slats, small pink forms and an ochre disc.",
    19: "An irregular upright silhouette with speckled surfaces, bright flecks and dangling pieces.",
    20: "A long, narrow assemblage of pale fragments tapers to a point.",
    22: "A textured blue-green rectangle framed by a dark border.",
    23: "Uneven strips of pale green felt form an open grid.",
    26: "A low, wide assemblage with a ragged outline, fibers and raised forms.",
    27: "Two pink discs stand out on a green rectangular form with a green shape projecting from the top.",
}

def work_record(seq, caption, url):
    original, rest = caption.removeprefix("Juan Pablo Garza, ").split(" (", 1)
    original_subtitle, rest = rest.split(")", 1)
    english, year, info = re.fullmatch(r"\s*(.*), (20\d\d)(.*)", rest).groups()
    title, subtitle = english.removesuffix(")").split(" (", 1)
    dimensions = re.search(r"(\d+(?: x \d+){1,2}) in\.", info)
    materials = (info[:dimensions.start()] if dimensions else info).strip(" .,")
    # The published caption for Austere celebration omits the comma between wood and stones.
    materials = materials.replace("wood stones", "wood, stones")
    angle, center, views = PLACEMENT[seq]
    return {
        "id": f"{seq:02d}", "title": title, "subtitle": subtitle, "english": english,
        "originalTitle": f"{original} ({original_subtitle.strip()})",
        "year": int(year), "materials": materials.capitalize() or None,
        "inches": [int(n) for n in dimensions[1].split(" x ")] if dimensions else None,
        "angle": angle, "center": center, "views": [f"{n:02d}" for n in views],
        "alt": DESCRIPTIONS[seq], "sourcePhoto": url,
    }

def download(url):
    return urlopen(Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=45).read()

def build(source_dir=None):
    markup = (source_dir / "exhibition.html").read_text() if source_dir else download(PAGE).decode()
    records, photos = [], []
    photo_dir = ROOT / "photos"
    (photo_dir / "thumbnails").mkdir(parents=True, exist_ok=True)
    for raw_id, body in re.findall(r'<div class="[^"]*lightbox__image"[^>]+id="(\d+)">(.*?)</figure>', markup, re.S):
        seq = int(raw_id)
        ident = f"{seq:02d}"
        srcset = re.search(r' srcset="([^"]+)"', body)[1]
        url = max((int(n), url) for url, n in re.findall(r'(https[^\s,<>"]+) (\d+)w', srcset))[1]
        caption = html.unescape(re.sub(r"<[^>]+>", "", re.search(r"<figcaption>(.*?)</figcaption>",body,re.S)[1])).strip()
        raw = (source_dir / "originals" / f"{ident}.jpg").read_bytes() if source_dir else download(url)
        with Image.open(BytesIO(raw)) as original:
            picture = ImageOps.exif_transpose(original).convert("RGB")
            icc = original.info.get("icc_profile")
            if icc:
                profile = ImageCms.getOpenProfile(BytesIO(icc))
                picture = ImageCms.profileToProfile(picture, profile, ImageCms.createProfile("sRGB"))
            picture.save(photo_dir / f"{ident}.webp", quality=93, method=5)
            picture.thumbnail((520, 520))
            picture.save(photo_dir / "thumbnails" / f"{ident}.webp", quality=84, method=5)
        photos.append({"id": ident, "url": url})
        if seq in PLACEMENT:
            records.append(work_record(seq, caption, url))
    if len(records) != 15 or len(photos) != 31:
        raise ValueError("The number of artworks or photographs on the gallery page has changed.")
    (ROOT / "catalogue.json").write_text(json.dumps({"source": PAGE, "works":records, "photographs":photos},ensure_ascii=False,indent=2) + "\n")

if __name__ == "__main__":
    import sys
    build(Path(sys.argv[1]) if len(sys.argv) > 1 else None)
