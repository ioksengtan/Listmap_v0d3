#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Compress the finalized city-storybook illustrations to web-ready WebP.

Input  : finalized PNGs under /workspace/art/<city>-storybook/ (never committed).
Output : images/storybook/<slug>/<slug>.webp        (large, 1120x1400, <= 500 KB)
         images/storybook/<slug>/<slug>-thumb.webp  (thumb, 360x450,  <=  50 KB)
         images/storybook/<slug>/CREDITS.md

Re-runnable: it overwrites the WebP + CREDITS.md each run. Change the ART source
PNG (or bump VERSION) and re-run to swap an image — storybook-cities.json keeps
the paths stable, so only the version/file needs changing to publish a new draft.

No PNG is ever written into the repo. If a future source PNG has a different
aspect ratio than 4:5, it is centre-cropped to 4:5 before resizing (recorded in
the run log and in this header) so the output always fits the fixed frame.

Usage: python3 scripts/build-storybook-images.py
"""

import hashlib
import io
import os
import sys

try:
    from PIL import Image
except ImportError:
    sys.exit("Pillow (PIL) is required: pip install Pillow")

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ART = "/workspace/art"
OUT_ROOT = os.path.join(ROOT, "images", "storybook")
EVIDENCE = "/workspace/evidence/listmap-city-storybook-20261120/image-sizes.txt"

LARGE_SIZE = (1120, 1400)   # 4:5
THUMB_SIZE = (360, 450)     # 4:5
LARGE_MAX = 500 * 1024      # hard ceiling from the brief
THUMB_MAX = 50 * 1024
LARGE_TARGET = 490 * 1024   # aim a little under the ceiling for safety margin
THUMB_TARGET = 48 * 1024

# slug -> (source PNG relative to ART, drawn date, version, lettering redraw date or None)
# v2/v4（2026-11-20）只重繪底部城市名美術字，地標與其餘畫面不變。
CITIES = [
    ("london",        "london-storybook/london-v2.png",             "2026-11-14", "v2", "2026-11-20"),
    ("taipei",        "taipei-storybook/taipei-v4.png",             "2026-11-15", "v4", "2026-11-20"),
    ("kaohsiung",     "kaohsiung-storybook/kaohsiung-v4.png",       "2026-11-15", "v4", "2026-11-20"),
    ("lisbon",        "lisbon-storybook/lisbon-v1.png",             "2026-11-15", "v1", None),
    ("mexico-city",   "mexico-city-storybook/mexico-city-v2.png",   "2026-11-15", "v2", "2026-11-20"),
    ("marrakech",     "marrakech-storybook/marrakech-v1.png",       "2026-11-20", "v1", None),
    ("buenos-aires",  "buenos-aires-storybook/buenos-aires-v1.png", "2026-11-20", "v1", None),
    # 河內 v2（2026-11-27）同日只重繪底部「內」字，地標與其餘畫面不變。
    ("hanoi",         "hanoi-storybook/hanoi-v2.png",               "2026-11-27", "v2", "2026-11-27"),
    ("reykjavik",     "reykjavik-storybook/reykjavik-v1.png",       "2026-11-27", "v1", None),
    ("sydney",        "sydney-storybook/sydney-v1.png",             "2026-12-04", "v1", None),
    ("jaipur",        "jaipur-storybook/jaipur-v1.png",             "2026-12-04", "v1", None),
    ("istanbul",      "istanbul-storybook/istanbul-v1.png",         "2026-12-01", "v1", None),
    ("havana",        "havana-storybook/havana-v1.png",             "2026-12-01", "v1", None),
    ("kyoto",         "kyoto-storybook/kyoto-v1.png",               "2026-12-18", "v1", None),
    ("cape-town",     "cape-town-storybook/cape-town-v1.png",       "2026-12-18", "v1", None),
    ("prague",        "prague-storybook/prague-v1.png",             "2026-12-25", "v1", None),
    ("vancouver",     "vancouver-storybook/vancouver-v1.png",       "2026-12-25", "v1", None),
    # 庫斯科、薩馬爾罕採用 v2（2027-01-01）：v1 底部城市名字樣不正確，改用重繪城市名的 v2。
    ("cusco",         "cusco-storybook/cusco-v2.png",               "2027-01-01", "v2", None),
    ("samarkand",     "samarkand-storybook/samarkand-v2.png",       "2027-01-01", "v2", None),
]

TARGET_RATIO = THUMB_SIZE[0] / THUMB_SIZE[1]  # 0.8 (width/height)


def crop_to_ratio(im, ratio):
    """Centre-crop im to the given width/height ratio. Returns (image, note)."""
    w, h = im.size
    cur = w / h
    if abs(cur - ratio) < 1e-3:
        return im, "原圖即 4:5，直接縮放，無裁切"
    if cur > ratio:
        # too wide -> crop width
        new_w = round(h * ratio)
        left = (w - new_w) // 2
        return im.crop((left, 0, left + new_w, h)), "原圖偏寬，置中裁切左右後縮放"
    # too tall -> crop height
    new_h = round(w / ratio)
    top = (h - new_h) // 2
    return im.crop((0, top, w, top + new_h)), "原圖偏高，置中裁切上下後縮放"


def encode(im, target, hard_max):
    """Quality search: highest quality whose byte size is <= target (fallback: <= hard_max)."""
    best = None
    for q in range(92, 39, -2):
        buf = io.BytesIO()
        im.save(buf, format="WEBP", quality=q, method=6)
        size = buf.tell()
        if best is None:
            best = (q, buf.getvalue(), size)  # keep the first as a floor
        if size <= target:
            return q, buf.getvalue(), size
        best = (q, buf.getvalue(), size)
        if size <= hard_max and q <= 60:
            # already under the ceiling and quality getting low; stop early
            return q, buf.getvalue(), size
    return best


def sha256_file(path):
    with open(path, "rb") as fh:
        return hashlib.sha256(fh.read()).hexdigest()


def write_credits(out_dir, slug, drawn, version, src_png, src_sha, crop_note, lettering):
    drawn_line = drawn
    if lettering:
        drawn_line = "{0}（底部城市名美術字 {1} 重繪，其餘畫面不變）".format(drawn, lettering)
    txt = (
        "# {slug} 城市繪本插畫 — 來源說明\n\n"
        "- 作品：城市繪本插畫《{slug}》\n"
        "- 繪製：由 OpenAI Codex 內建圖片生成工具依 Listmap 撰寫的文字指令繪製"
        "（人工智慧繪製插畫，非實地寫生）。\n"
        "- 繪製日期：{drawn_line}\n"
        "- 畫風：靈感來自 1950–1960 年代歐洲城市繪本的整體風格，未臨摹任何特定作品。\n"
        "- 地標說明：畫中地標為真實場景的想像重組，非實地寫生，比例與位置不精確。\n"
        "- 版本：{version}\n"
        "- 來源定稿檔（未納入本倉庫）：art/{src_png}\n"
        "- 來源檔 SHA256：{src_sha}\n"
        "- 裁切方式：{crop_note}。\n"
        "- 本資料夾檔案：{slug}.webp（大圖 1120×1400）、{slug}-thumb.webp（縮圖 360×450），"
        "皆由 scripts/build-storybook-images.py 壓縮產生，可重跑。\n"
    ).format(slug=slug, drawn_line=drawn_line, version=version, src_png=src_png,
             src_sha=src_sha, crop_note=crop_note)
    with open(os.path.join(out_dir, "CREDITS.md"), "w", encoding="utf-8") as fh:
        fh.write(txt)


def main():
    os.makedirs(os.path.dirname(EVIDENCE), exist_ok=True)
    report = ["# 城市繪本圖片壓縮結果（位元組）",
              "# 大圖上限 500 KB (512000 B)，縮圖上限 50 KB (51200 B)",
              ""]
    failures = []

    for slug, src_rel, drawn, version, lettering in CITIES:
        src = os.path.join(ART, src_rel)
        if not os.path.isfile(src):
            failures.append("missing source: " + src)
            continue
        src_sha = sha256_file(src)
        out_dir = os.path.join(OUT_ROOT, slug)
        os.makedirs(out_dir, exist_ok=True)

        im = Image.open(src).convert("RGB")
        cropped, crop_note = crop_to_ratio(im, TARGET_RATIO)

        large = cropped.resize(LARGE_SIZE, Image.LANCZOS)
        thumb = cropped.resize(THUMB_SIZE, Image.LANCZOS)

        lq, ldata, lsize = encode(large, LARGE_TARGET, LARGE_MAX)
        tq, tdata, tsize = encode(thumb, THUMB_TARGET, THUMB_MAX)

        large_path = os.path.join(out_dir, slug + ".webp")
        thumb_path = os.path.join(out_dir, slug + "-thumb.webp")
        with open(large_path, "wb") as fh:
            fh.write(ldata)
        with open(thumb_path, "wb") as fh:
            fh.write(tdata)

        write_credits(out_dir, slug, drawn, version, src_rel, src_sha, crop_note, lettering)

        lrel = os.path.relpath(large_path, ROOT)
        trel = os.path.relpath(thumb_path, ROOT)
        report.append("{0}: large {1} B (q{2}, {3:.1f} KB) {4}".format(
            lrel, lsize, lq, lsize / 1024, "OK" if lsize <= LARGE_MAX else "OVER"))
        report.append("{0}: thumb {1} B (q{2}, {3:.1f} KB) {4}".format(
            trel, tsize, tq, tsize / 1024, "OK" if tsize <= THUMB_MAX else "OVER"))
        if lsize > LARGE_MAX:
            failures.append(lrel + " exceeds 500 KB: " + str(lsize))
        if tsize > THUMB_MAX:
            failures.append(trel + " exceeds 50 KB: " + str(tsize))
        print("built", slug, "large", lsize, "thumb", tsize, "(", crop_note, ")")

    with open(EVIDENCE, "w", encoding="utf-8") as fh:
        fh.write("\n".join(report) + "\n")
    print("sizes written to", EVIDENCE)

    if failures:
        print("\nFAILURES:")
        for f in failures:
            print(" -", f)
        sys.exit(1)


if __name__ == "__main__":
    main()
