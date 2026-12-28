#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Compress the finalized manhole-cover illustrations to web-ready WebP.

Input  : JPEGs under /workspace/listmap-content/packages/manhole-covers/cities/
         (original AI-generated artwork; never committed to this repo).
Output : images/manhole-covers/<slug>/<slug>.webp        (large, 1024x1024, <= 500 KB)
         images/manhole-covers/<slug>/<slug>-thumb.webp  (thumb,  360x360,  <=  50 KB)
         images/manhole-covers/<slug>/CREDITS.md

Re-runnable: it overwrites the WebP + CREDITS.md each run. The covers are 1:1
squares; a non-square source is centre-cropped to a square before resizing.
No JPEG/PNG is ever written into the repo.

Usage: python3 scripts/build-manhole-images.py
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
SRC = "/workspace/listmap-content/packages/manhole-covers/cities"
OUT_ROOT = os.path.join(ROOT, "images", "manhole-covers")

LARGE_SIZE = (1024, 1024)
THUMB_SIZE = (360, 360)
LARGE_MAX = 500 * 1024
THUMB_MAX = 50 * 1024
LARGE_TARGET = 490 * 1024
THUMB_TARGET = 48 * 1024

# slug -> (source JPEG, finish label, drawn date, version)
COVERS = [
    ("chiyoda",   "chiyoda-iron-gray.jpg",   "素面鐵灰", "2026-12-05", "v1"),
    ("yokohama",  "yokohama-color.jpg",      "彩色平塗", "2026-12-05", "v1"),
    ("kyoto",     "kyoto-rust.jpg",          "鏽褐素面", "2026-12-05", "v1"),
    ("osaka",     "osaka-color.jpg",         "彩色平塗", "2026-12-05", "v1"),
    ("sapporo",   "sapporo-iron-gray.jpg",   "素面鐵灰", "2026-12-05", "v1"),
    ("hiroshima", "hiroshima-color.jpg",     "彩色平塗", "2026-12-05", "v1"),
    ("kagoshima", "kagoshima-rust.jpg",      "鏽褐素面", "2026-12-05", "v1"),
    ("minato",    "minato-color.jpg",        "彩色平塗", "2026-12-07", "v1"),
    ("sumida",    "sumida-rust.jpg",         "鏽褐素面", "2026-12-07", "v1"),
    ("shibuya",   "shibuya-iron-gray.jpg",   "素面鐵灰", "2026-12-07", "v1"),
    ("taito",     "taito-color.jpg",         "彩色平塗", "2026-12-07", "v1"),
    ("beppu",     "beppu-rust.jpg",          "鏽褐素面", "2026-12-07", "v1"),
    ("nagasaki",  "nagasaki-iron-gray.jpg",  "素面鐵灰", "2026-12-07", "v1"),
    ("kitakyushu", "kitakyushu-color.jpg",   "彩色平塗", "2026-12-07", "v1"),
    ("kumamoto",  "kumamoto-rust.jpg",       "鏽褐素面", "2026-12-14", "v1"),
    ("sendai",    "sendai-iron-gray.jpg",    "素面鐵灰", "2026-12-14", "v1"),
    ("nara",      "nara-color.jpg",          "彩色平塗", "2026-12-14", "v1"),
    ("kanazawa",  "kanazawa-rust.jpg",       "鏽褐素面", "2026-12-14", "v1"),
    ("hakodate",  "hakodate-color.jpg",      "彩色平塗", "2026-12-14", "v1"),
    ("takayama",  "takayama-iron-gray.jpg",  "素面鐵灰", "2026-12-14", "v1"),
    ("shirakawa", "shirakawa-rust.jpg",      "鏽褐素面", "2026-12-14", "v1"),
    ("pingxi",    "pingxi-color.jpg",        "彩色平塗", "2026-12-14", "v1"),
    ("yuchi",     "yuchi-iron-gray.jpg",     "素面鐵灰", "2026-12-14", "v1"),
    ("lugang",    "lugang-rust.jpg",         "鏽褐素面", "2026-12-14", "v1"),
    ("aomori",    "aomori-iron-gray.jpg",    "素面鐵灰", "2026-12-21", "v1"),
    ("nikko",     "nikko-rust.jpg",          "鏽褐素面", "2026-12-21", "v1"),
    ("matsumoto", "matsumoto-color.jpg",     "彩色平塗", "2026-12-21", "v1"),
    ("nagoya",    "nagoya-color.jpg",        "彩色平塗", "2026-12-21", "v1"),
    ("kobe",      "kobe-iron-gray.jpg",      "素面鐵灰", "2026-12-21", "v1"),
    ("matsuyama", "matsuyama-rust.jpg",      "鏽褐素面", "2026-12-21", "v1"),
    ("naha",      "naha-color.jpg",          "彩色平塗", "2026-12-21", "v1"),
    ("ruifang",   "ruifang-color.jpg",       "彩色平塗", "2026-12-21", "v1"),
    ("chishang",  "chishang-iron-gray.jpg",  "素面鐵灰", "2026-12-21", "v1"),
    ("hengchun",  "hengchun-rust.jpg",       "鏽褐素面", "2026-12-21", "v1"),
    ("morioka",   "morioka-iron-gray.jpg",   "素面鐵灰", "2026-12-28", "v1"),
    ("mito",      "mito-rust.jpg",           "鏽褐素面", "2026-12-28", "v1"),
    ("shizuoka",  "shizuoka-color.jpg",      "彩色平塗", "2026-12-28", "v1"),
    ("toyama",    "toyama-iron-gray.jpg",    "素面鐵灰", "2026-12-28", "v1"),
    ("okayama",   "okayama-rust.jpg",        "鏽褐素面", "2026-12-28", "v1"),
    ("kochi",     "kochi-color.jpg",         "彩色平塗", "2026-12-28", "v1"),
    ("miyazaki",  "miyazaki-color.jpg",      "彩色平塗", "2026-12-28", "v1"),
    ("jiaoxi",    "jiaoxi-color.jpg",        "彩色平塗", "2026-12-28", "v1"),
    ("meinong",   "meinong-rust.jpg",        "鏽褐素面", "2026-12-28", "v1"),
    ("magong",    "magong-iron-gray.jpg",    "素面鐵灰", "2026-12-28", "v1"),
]


def square(im):
    w, h = im.size
    if w == h:
        return im, "原圖即 1:1，直接縮放，無裁切"
    s = min(w, h)
    left, top = (w - s) // 2, (h - s) // 2
    return im.crop((left, top, left + s, top + s)), "原圖不是正方形，置中裁切後縮放"


def encode(im, target, hard_max):
    best = None
    for q in range(92, 30, -2):
        buf = io.BytesIO()
        im.save(buf, "WEBP", quality=q, method=6)
        data = buf.getvalue()
        best = data
        if len(data) <= target:
            return data, q
    if len(best) > hard_max:
        sys.exit("cannot fit under %d bytes" % hard_max)
    return best, 30


def main():
    for slug, name, finish, drawn, version in COVERS:
        path = os.path.join(SRC, name)
        if not os.path.exists(path):
            sys.exit("missing source: " + path)
        raw = open(path, "rb").read()
        sha = hashlib.sha256(raw).hexdigest()
        im = Image.open(io.BytesIO(raw)).convert("RGB")
        im, crop_note = square(im)
        out = os.path.join(OUT_ROOT, slug)
        os.makedirs(out, exist_ok=True)
        large, ql = encode(im.resize(LARGE_SIZE, Image.LANCZOS), LARGE_TARGET, LARGE_MAX)
        thumb, qt = encode(im.resize(THUMB_SIZE, Image.LANCZOS), THUMB_TARGET, THUMB_MAX)
        open(os.path.join(out, slug + ".webp"), "wb").write(large)
        open(os.path.join(out, slug + "-thumb.webp"), "wb").write(thumb)
        credits = (
            "# %s 人孔蓋 — 來源說明\n\n"
            "- 作品：原創人孔蓋圖樣《%s》（%s）\n"
            "- 製作：由人工智慧依 Listmap 撰寫的文字指令生成（人工智慧生成的原創圖樣，不是實地拍攝）。\n"
            "- 生成日期：%s\n"
            "- 版本：%s\n"
            "- 聲明：圖樣為原創設計，不是任何真實人孔蓋的描摹，生成時沒有使用任何真實人孔蓋照片當參考；"
            "圖中沒有市徽、官方標誌或任何文字。\n"
            "- 來源檔（未納入本倉庫）：listmap-content/packages/manhole-covers/cities/%s\n"
            "- 來源檔 SHA256：%s\n"
            "- 裁切方式：%s。\n"
            "- 本資料夾檔案：%s.webp（大圖 1024×1024）、%s-thumb.webp（縮圖 360×360），"
            "皆由 scripts/build-manhole-images.py 壓縮產生，可重跑。\n"
        ) % (slug, slug, finish, drawn, version, name, sha, crop_note, slug, slug)
        open(os.path.join(out, "CREDITS.md"), "w", encoding="utf-8").write(credits)
        print("%-10s large %6.1f KB (q%d)  thumb %5.1f KB (q%d)" % (slug, len(large) / 1024, ql, len(thumb) / 1024, qt))


if __name__ == "__main__":
    main()
