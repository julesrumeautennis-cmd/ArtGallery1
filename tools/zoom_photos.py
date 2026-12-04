"""Prepare the locally stored, on-demand enlargements from the gallery's camera files."""
import argparse
from io import BytesIO
import json
from pathlib import Path
import re
from urllib.request import Request, urlopen

from PIL import Image, ImageCms, ImageOps

public = Path(__file__).resolve().parents[1] / "public"

def prepare(source=None):
    catalogue = json.loads((public / "catalogue.json").read_text())
    work_ids = {work["id"] for work in catalogue["works"]}
    output = public / "photos" / "zoom"
    output.mkdir(parents=True, exist_ok=True)
    for record in catalogue["photographs"]:
        ident = record["id"]
        if ident in {"30", "31"}:
            # 30 is already at the source resolution. 31 repeats photograph 01.
            continue
        url = re.sub(r"-\d+x\d+\.jpg$", ".jpg", record["url"])
        raw = (source / (ident + ".jpg")).read_bytes() if source else urlopen(
            Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=45).read()
        with Image.open(BytesIO(raw)) as im:
            icc = im.info.get("icc_profile")
            limit = 5000 if ident in work_ids else 4096
            im.draft("RGB", (limit, limit))
            picture = ImageOps.exif_transpose(im).convert("RGB")
            picture.thumbnail((limit, limit), Image.Resampling.LANCZOS)
            if icc:
                picture = ImageCms.profileToProfile(picture, ImageCms.getOpenProfile(BytesIO(icc)), ImageCms.createProfile("sRGB"))
            picture.save(output / (ident + ".webp"), quality=90, method=4)
        print(ident, picture.size, flush=True)

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, nargs="?")
    prepare(parser.parse_args().source)
