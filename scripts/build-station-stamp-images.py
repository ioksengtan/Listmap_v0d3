#!/usr/bin/env python3
"""Convert external station stamp PNGs to web-ready images."""

import argparse
import re
from pathlib import Path

from PIL import Image


ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sources", metavar="SLUG.png", type=Path, nargs="+")
    sources = parser.parse_args().sources

    for source in sources:
        if source.suffix.lower() != ".png" or not re.fullmatch(r"[a-z0-9-]+", source.stem):
            parser.error(f"expected a PNG named with a station slug: {source}")

    for source in sources:
        dest = ROOT / "images" / "station-stamps" / source.stem
        with Image.open(source) as original:
            image = original.convert("RGBA" if "A" in original.getbands() or
                                     "transparency" in original.info else "RGB")
        dest.mkdir(parents=True, exist_ok=True)
        for edge, suffix, quality in [(800, "", 86), (240, "-thumb", 80)]:
            resized = image.copy()
            resized.thumbnail((edge, edge), Image.Resampling.LANCZOS)
            output = dest / f"{source.stem}{suffix}.webp"
            resized.save(output, "WEBP", quality=quality, method=6)
            print(f"{output.relative_to(ROOT)} {resized.width}×{resized.height} ({output.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
