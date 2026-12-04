"""Run Apple ml-sharp on the uncut exhibition photographs before masking the wall.

Use the ml-sharp Python environment and its published checkpoint. The intermediate
camera-space Gaussian centres are full precision so thin relief survives export.
"""

import argparse
import gc
from io import BytesIO
from pathlib import Path

import numpy as np
from PIL import Image, ImageCms, ImageOps
import torch
from sharp.cli.predict import predict_image
from sharp.models import PredictorParams, create_predictor
from sharp.utils.io import load_rgb


IDS = ("03", "04", "08", "09", "11", "13", "14", "15", "17", "19", "20", "22", "23", "26", "27")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("photos", type=Path)
    parser.add_argument("cache", type=Path)
    parser.add_argument("--ids", nargs="+", default=IDS)
    parser.add_argument(
        "--weights",
        type=Path,
        default=Path.home() / ".cache/torch/hub/checkpoints/sharp_2572gikvuh.pt",
    )
    parser.add_argument(
        "--device",
        default="mps"
        if torch.backends.mps.is_available()
        else ("cuda" if torch.cuda.is_available() else "cpu"),
    )
    args = parser.parse_args()
    args.cache.mkdir(exist_ok=True, parents=True)
    work = [key for key in args.ids if not (args.cache / (key + ".npz")).exists()]
    if not work:
        return
    device = torch.device(args.device)
    weights = torch.load(args.weights, weights_only=True, map_location="cpu", mmap=True)
    model = create_predictor(PredictorParams())
    model.load_state_dict(weights, assign=True)
    model.eval().to(device)
    del weights
    gc.collect()
    for key in work:
        path = args.photos / (key + ".jpg")
        if not path.is_file():
            print(f"Missing source {path}", flush=True)
            continue
        print("Reconstructing", key, flush=True)
        _, _, focal = load_rgb(path)
        with Image.open(path) as source:
            profile = source.info.get("icc_profile")
            frame = ImageOps.exif_transpose(source).convert("RGB")
            if profile:
                frame = ImageCms.profileToProfile(
                    frame, ImageCms.getOpenProfile(BytesIO(profile)), ImageCms.createProfile("sRGB")
                )
            image = np.asarray(frame)
        gaussians = predict_image(model, image, focal, device)
        target = args.cache / (key + ".npz")
        pending = target.with_suffix(".building.npz")
        np.savez(
            pending,
            xyz=gaussians.mean_vectors.detach().cpu().numpy().reshape(-1, 3),
            alpha=gaussians.opacities.detach().cpu().numpy().astype("float16").reshape(-1),
            rgb=gaussians.colors.detach().cpu().numpy().astype("float16").reshape(-1, 3),
            focal=focal,
            size=(image.shape[1], image.shape[0]),
        )
        pending.replace(target)
        del gaussians
        if device.type == "mps":
            torch.mps.empty_cache()
        print("Saved", target, flush=True)


if __name__ == "__main__":
    main()
