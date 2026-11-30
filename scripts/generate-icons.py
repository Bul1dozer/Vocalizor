#!/usr/bin/env python3
"""Regenerates the PWA icons in public/ from the favicon design (blue rounded square, white microphone).
Requires Pillow:  python3 scripts/generate-icons.py"""
from PIL import Image, ImageDraw
import os

BLUE = (59, 130, 246, 255)
WHITE = (255, 255, 255, 255)
OUT = os.path.join(os.path.dirname(__file__), '..', 'public')
SS = 4  # supersampling for smooth edges

def mic(draw, size, scale, ox, oy):
    """Microphone drawn on a 32x32 design grid, scaled by `scale` and offset by (ox, oy)."""
    s = lambda v: v * scale
    # capsule body: x 12..20, y 6..20 (rounded ends)
    draw.rounded_rectangle([ox + s(12), oy + s(6), ox + s(20), oy + s(20)], radius=s(4), fill=WHITE)
    # U-shaped holder: arc from x 10..22 around y 16..22
    w = s(2)
    draw.arc([ox + s(9), oy + s(10), ox + s(23), oy + s(24)], 0, 180, fill=WHITE, width=int(w))
    # stem
    draw.rectangle([ox + s(15), oy + s(23.5), ox + s(17), oy + s(27)], fill=WHITE)
    draw.rounded_rectangle([ox + s(12.5), oy + s(26.2), ox + s(19.5), oy + s(27.8)], radius=s(0.8), fill=WHITE)

def icon(px, maskable):
    big = px * SS
    img = Image.new('RGBA', (big, big), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if maskable:
        d.rectangle([0, 0, big, big], fill=BLUE)                       # full bleed; the OS applies its own mask
        scale = big / 32 * 0.62                                        # keep the glyph inside the 80% safe zone
    else:
        d.rounded_rectangle([0, 0, big - 1, big - 1], radius=int(big * 0.1875), fill=BLUE)
        scale = big / 32 * 0.8
    glyph = 32 * scale
    mic(d, big, scale, (big - glyph) / 2, (big - glyph) / 2)
    return img.resize((px, px), Image.LANCZOS)

for name, px, maskable in [('icon-192.png', 192, False), ('icon-512.png', 512, False), ('icon-maskable-512.png', 512, True), ('apple-touch-icon.png', 180, False)]:
    icon(px, maskable).save(os.path.join(OUT, name), optimize=True)
    print('wrote', name)
