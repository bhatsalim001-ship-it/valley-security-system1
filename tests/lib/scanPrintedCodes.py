"""Decode rendered pages from the synthetic OMEGA print test, entirely in memory."""
import json
import sys

import pymupdf
import zxingcpp
from PIL import Image


def scan(page):
    pixels = page.get_pixmap(dpi=300)
    image = Image.frombytes("RGB", (pixels.width, pixels.height), pixels.samples)
    return {
        "mm": [edge * 25.4 / 72 for edge in (page.rect.width, page.rect.height)],
        "codes": [[str(code.format), code.text] for code in zxingcpp.read_barcodes(image)],
    }


with pymupdf.open(stream=sys.stdin.buffer.read(), filetype="pdf") as document:
    print(json.dumps([scan(page) for page in document]))
