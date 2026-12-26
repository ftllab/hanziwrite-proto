#!/usr/bin/env python3
"""Generate the three HanziWrite logo proposals (SVG, 512x512 viewBox).

Brush glyphs are outlined from Ma Shan Zheng (OFL) into plain paths, so the SVG
does not depend on any font. Run: python3 tools/brand/gen.py
"""
import os
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.transformPen import TransformPen
from fontTools.misc.transform import Transform

HERE = os.path.dirname(os.path.abspath(__file__))
FONT = os.environ.get("HZ_BRUSH_FONT", "/Users/macmini/.hermes/cache/scratch/fonts/MaShanZheng-Regular.ttf")
OUT = os.path.join(HERE, "proposals")
os.makedirs(OUT, exist_ok=True)

_font = TTFont(FONT)
_gs = _font.getGlyphSet()
_cmap = _font.getBestCmap()

PAPER = "#f5eddb"
INK = "#1b1f24"
RED = "#b5452f"
DOTS = ["#D32F2F", "#A85D00", "#2E6B32", "#1976D2"]


def glyph(ch, box, cx=256, cy=256, rot=0):
    """Return an SVG path string for ch fitted in a box of side `box`, centred on (cx, cy)."""
    name = _cmap[ord(ch)]
    bp = BoundsPen(_gs)
    _gs[name].draw(bp)
    x0, y0, x1, y1 = bp.bounds
    s = min(box / (x1 - x0), box / (y1 - y0))
    tx = cx - s * (x0 + x1) / 2
    ty = cy + s * (y0 + y1) / 2
    pen = SVGPathPen(_gs, ntos=lambda v: ("%.2f" % v).rstrip("0").rstrip("."))
    _gs[name].draw(TransformPen(pen, Transform(s, 0, 0, -s, tx, ty)))
    return pen.getCommands()


DEFS = """
  <filter id="paper" x="0" y="0" width="100%" height="100%">
    <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed="7" result="n"/>
    <feColorMatrix in="n" type="saturate" values="0"/>
    <feComponentTransfer><feFuncA type="linear" slope="0.05"/></feComponentTransfer>
  </filter>
  <filter id="rough" filterUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">
    <feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="2" seed="4" result="t"/>
    <feDisplacementMap in="SourceGraphic" in2="t" scale="7" xChannelSelector="R" yChannelSelector="G"/>
  </filter>
  <filter id="rough2" filterUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">
    <feTurbulence type="fractalNoise" baseFrequency="0.06" numOctaves="2" seed="9" result="t"/>
    <feDisplacementMap in="SourceGraphic" in2="t" scale="3" xChannelSelector="R" yChannelSelector="G"/>
  </filter>
"""


def tile(body, defs=""):
    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
<defs>
  <clipPath id="clip"><rect width="512" height="512" rx="112"/></clipPath>
  {DEFS}
  {defs}
</defs>
<g clip-path="url(#clip)">
  <rect width="512" height="512" fill="{PAPER}"/>
  <rect width="512" height="512" filter="url(#paper)" opacity="0.9"/>
  {body}
</g>
</svg>
"""


def enso_svg():
    # ring of radius 170 centred (256,256), gap at the bottom (100deg -> 40deg clockwise)
    import math
    r = 170
    a0, a1 = math.radians(100), math.radians(40)
    x0, y0 = 256 + r * math.cos(a0), 256 + r * math.sin(a0)
    x1, y1 = 256 + r * math.cos(a1), 256 + r * math.sin(a1)
    body = f'''
  <path d="M {x0:.1f} {y0:.1f} A {r} {r} 0 1 1 {x1:.1f} {y1:.1f}" fill="none" stroke="{INK}" stroke-width="30" stroke-linecap="round" filter="url(#rough)"/>
  <path d="{glyph('永', 178, 256, 258)}" fill="{INK}" filter="url(#rough2)"/>
'''
    return tile(body)


def grid_svg():
    body = f'''
  <rect x="70" y="70" width="372" height="372" rx="12" fill="none" stroke="{RED}" stroke-opacity="0.55" stroke-width="5"/>
  <line x1="256" y1="78" x2="256" y2="434" stroke="{RED}" stroke-opacity="0.42" stroke-width="4" stroke-dasharray="16 13"/>
  <line x1="78" y1="256" x2="434" y2="256" stroke="{RED}" stroke-opacity="0.42" stroke-width="4" stroke-dasharray="16 13"/>
  <path d="{glyph('写', 232, 256, 260)}" fill="{INK}" filter="url(#rough2)"/>
'''
    return tile(body)


def stroke_svg():
    """C — les quatre marques de ton, une par couleur."""
    sw = 34
    marks = [
        (DOTS[0], "M 108 170 L 222 170"),                       # 1er ton, plat
        (DOTS[1], "M 108 118 L 222 206"),                       # 2e ton, montant
        (DOTS[2], "M 108 150 L 165 214 L 222 150"),             # 3e ton, descendant-montant
        (DOTS[3], "M 108 118 L 222 206"),                       # 4e ton, descendant
    ]
    # 2x2 : (x,y) offsets for the four quadrants
    offs = [(0, 0), (180, 0), (0, 180), (180, 180)]
    # replace second mark (rising) and fourth (falling) with mirrored slopes
    marks[1] = (DOTS[1], "M 108 206 L 222 118")
    marks[3] = (DOTS[3], "M 108 118 L 222 206")
    body = ""
    for (col, d), (dx, dy) in zip(marks, offs):
        body += f'\n  <path d="{d}" transform="translate({dx} {dy})" fill="none" stroke="{col}" stroke-width="{sw}" stroke-linecap="round" stroke-linejoin="round" filter="url(#rough2)"/>'
    return tile(body)


if __name__ == "__main__":
    for name, fn in (("a_enso_yong", enso_svg), ("b_grid_xie", grid_svg), ("c_stroke_dots", stroke_svg)):
        p = os.path.join(OUT, name + ".svg")
        open(p, "w").write(fn())
        print(p, os.path.getsize(p))
