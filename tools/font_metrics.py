#!/usr/bin/env python3
"""Centres the embedded Overpass between the top and the bottom of its line, so that the words in buttons stand in the middle.

  python3 tools/font_metrics.py        (needs fonttools and brotli)

Overpass leaves 0.88 em above its baseline and 0.38 em below. The middle of that is lower on the letter than the middle of
a capital, and lower still than the middle of a Chinese character, which stands on the same baseline: every word sat about
2 px too high in its button. The total height stays, only its split changes. It is done in the font files because Safari
does not read ascent-override. The licence (OFL 1.1, no reserved name) allows it.
"""
import pathlib
from fontTools.ttLib import TTFont

MIDDLE = 0.365  # em above the baseline: between the middle of a capital (0.35) and of a Chinese character (0.38)
for file in sorted((pathlib.Path(__file__).parent.parent / 'vendor/overpass').glob('*.woff2')):
    font = TTFont(file)
    em, hhea, os2 = font['head'].unitsPerEm, font['hhea'], font['OS/2']
    height = hhea.ascent - hhea.descent
    up = round(height / 2 + MIDDLE * em)
    hhea.ascent = os2.sTypoAscender = up
    hhea.descent = os2.sTypoDescender = up - height
    font.save(file)
    print(file.name, up / em, (up - height) / em, file.stat().st_size, 'bytes')
