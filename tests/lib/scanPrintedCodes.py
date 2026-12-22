"""Decode rendered pages from the synthetic OMEGA print test, entirely in memory."""
import json
import sys

import pymupdf
import zxingcpp
from PIL import Image


def scan(page):
    pixels = page.get_pixmap(dpi=300)
    image = Image.frombytes("RGB", (pixels.width, pixels.height), pixels.samples)
    codes = []
    for code in zxingcpp.read_barcodes(image):
        pos = code.position
        center_x = (pos.top_left.x + pos.bottom_right.x) / (2 * pixels.width)
        codes.append([str(code.format), code.text, center_x])
    return {
        "mm": [edge * 25.4 / 72 for edge in (page.rect.width, page.rect.height)],
        "codes": codes,
    }


with pymupdf.open(stream=sys.stdin.buffer.read(), filetype="pdf") as document:
    print(json.dumps([scan(page) for page in document]))
