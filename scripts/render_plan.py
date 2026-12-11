#!/usr/bin/env python3
"""Render a reviewed PDF drawing boundary to a transparent PNG for the viewer."""
import argparse
import json
from math import isfinite
from pathlib import Path

import pymupdf as pdf


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('pdf', type=Path)
    p.add_argument('png', type=Path)
    p.add_argument('--page', type=int, default=1, help='1-based PDF page')
    boundary = p.add_mutually_exclusive_group(required=True)
    boundary.add_argument('--axis-layer', action='append', help='Exact OCG name for needed axis lines or tags; repeat as needed')
    boundary.add_argument('--clip', nargs=4, type=float, metavar=('LEFT', 'TOP', 'RIGHT', 'BOTTOM'), help='Reviewed unrotated PDF crop in points')
    p.add_argument('--size', type=int, default=3000, help='Longest edge in pixels (default: 3000)')
    a = p.parse_args()
    if a.png.suffix.lower() != '.png' or not 1 <= a.size <= 6000 or a.pdf.resolve() == a.png.resolve():
        p.error('Choose an output .png and a size from 1 to 6000')
    with pdf.open(a.pdf) as doc:
        if not 1 <= a.page <= len(doc):
            p.error('Page does not exist')
        page = doc[a.page - 1]
        if a.axis_layer:
            marks = {name: [] for name in a.axis_layer}
            for path in page.get_drawings():
                if path['layer'] in marks:
                    r = path['rect']
                    # Allow for half the stroke width and rounding at the pixels along the border.
                    bleed = (path.get('width') or 0) / 2 + 2
                    marks[path['layer']].append((r.x0 - bleed, r.y0 - bleed, r.x1 + bleed, r.y1 + bleed))
            missing = [name for name, items in marks.items() if not items]
            if missing:
                p.error('No visible axis paths on: ' + ', '.join(missing) + '; use a reviewed --clip if marks are not vector paths')
            boxes = [r for items in marks.values() for r in items]
            raw = pdf.Rect(min(r[0] for r in boxes), min(r[1] for r in boxes), max(r[2] for r in boxes), max(r[3] for r in boxes))
        else:
            raw = pdf.Rect(a.clip)
        if not all(isfinite(x) for x in raw) or raw.is_empty:
            p.error('Crop must be a non-empty rectangle')
        clip = (raw * page.rotation_matrix) & page.rect
        if clip.is_empty:
            p.error('Crop is outside the page')
        scale = a.size / max(clip.width, clip.height)
        pix = page.get_pixmap(matrix=pdf.Matrix(scale, scale), clip=clip, colorspace=pdf.csRGB, alpha=True, annots=False)
        alpha = pix.samples[3::4]
        if min(alpha) != 0 or max(alpha) == 0:
            p.error('PNG needs both drawing content and transparent paper; check the crop and remove any opaque paper fill in the source')
        a.png.parent.mkdir(parents=True, exist_ok=True)
        pix.save(a.png)
        print(json.dumps({'file': str(a.png), 'page': a.page, 'clip': list(clip * page.derotation_matrix), 'size': [pix.width, pix.height]}, ensure_ascii=True))


if __name__ == '__main__':
    main()
