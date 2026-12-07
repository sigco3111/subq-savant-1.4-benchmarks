#!/usr/bin/env python3
"""Generates the enclosure STL files from parametric dimensions (no CAD kernel needed).

    python3 generate_stl.py

Writes case_bottom.stl and case_top.stl next to this script. case.scad holds the same
dimensions as the editable CAD original; keep the two parameter blocks in sync.

The mesh is built only from axis aligned boxes, so every primitive is validated on
export: each triangle edge must be shared by exactly two triangles (closed shell) and
the signed volume must be positive (outward normals). The printed report lists the
measured mesh volume and bounding box.
"""
import math
import os
import struct

# ------------------------------------------------------------------ parameters (mm)
W, D, H = 104.0, 68.0, 24.0     # outer size
WALL = 2.4                     # wall thickness
FLOOR = 2.4                    # bottom plate
LID = 2.4                      # lid plate
LIP = 1.2                      # lid lip that centres the lid
GAP = 0.2                      # fit clearance
POST = 6.0                     # screw boss size
POST_HOLE = 2.2                # M2 thread forming screw hole (square in the STL, round in the CAD)
POST_INSET = 7.0               # boss centre distance from the outer wall
PICO_LIFT = 4.0                # Pico sits on 4 mm standoffs

# Features on the lid: x = left/right, y = front/back, origin at the case centre.
OLED_WIN = (-42.0, -18.0, -16.0, -4.0)      # 24 x 12 mm window, centre (-30, -10)
BTN = 6.2                                  # button hole size
BTN_XY = [(-36.0, -26.0), (-18.0, -26.0), (0.0, -26.0), (18.0, -26.0)]
USB_CUT = (-6.0, 6.0, 4.0, 12.0)            # back (+y) wall, in (x, z): 12 x 8 mm
RESET_CUT = (-4.0, 4.0, 2.0, 6.0)           # right (+x) wall, in (y, z)
SCREW_XY = [(sx * (W / 2 - POST_INSET), sy * (D / 2 - POST_INSET)) for sx in (-1, 1) for sy in (-1, 1)]


# ------------------------------------------------------------------ primitives
def box(x0, y0, z0, x1, y1, z1):
    """12 triangles of an axis aligned box with outward winding, validated."""
    assert x1 > x0 and y1 > y0 and z1 > z0, (x0, y0, z0, x1, y1, z1)
    p = [(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0),
         (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)]
    quads = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    tris = []
    for a, b, c, d in quads:
        tris.append((p[a], p[b], p[c]))
        tris.append((p[a], p[c], p[d]))
    validate(tris)
    return tris


def signed_volume(tris):
    v = 0.0
    for a, b, c in tris:
        v += (a[0] * (b[1] * c[2] - b[2] * c[1])
              - a[1] * (b[0] * c[2] - b[2] * c[0])
              + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6.0
    return v


def validate(tris):
    """Closed shell + outward normals for one primitive."""
    edges = {}
    for tri in tris:
        for i in range(3):
            a, b = tri[i], tri[(i + 1) % 3]
            edges[(a, b)] = edges.get((a, b), 0) + 1
    for (a, b), n in edges.items():
        assert n == 1, 'edge used twice in the same direction'
        assert edges.get((b, a)) == 1, 'open edge %r' % (a,)
    assert signed_volume(tris) > 0, 'inward facing primitive'


def wall(axis, fixed, thick, u0, u1, v0, v1, holes=()):
    """A wall along `axis` with rectangular holes; (u, v) = (x, z) or (y, z)."""
    tris = []

    def emit(a0, a1, b0, b1):
        if a1 - a0 <= 1e-6 or b1 - b0 <= 1e-6:
            return
        if axis == 'x':
            tris.extend(box(a0, fixed, b0, a1, fixed + thick, b1))
        else:
            tris.extend(box(fixed, a0, b0, fixed + thick, a1, b1))

    cursor = u0
    for hu0, hu1, hv0, hv1 in sorted(holes):
        emit(cursor, hu0, v0, v1)
        emit(hu0, hu1, v0, hv0)
        emit(hu0, hu1, hv1, v1)
        cursor = hu1
    emit(cursor, u1, v0, v1)
    return tris


def plate(z0, z1, x0, y0, x1, y1, holes=()):
    """Horizontal plate with rectangular holes."""
    tris = []
    xs = sorted({x0, x1, *[h[0] for h in holes], *[h[1] for h in holes]})
    ys = sorted({y0, y1, *[h[2] for h in holes], *[h[3] for h in holes]})

    def inside_hole(ax0, ax1, ay0, ay1):
        return any(h[0] <= ax0 + 1e-6 and h[1] >= ax1 - 1e-6 and h[2] <= ay0 + 1e-6 and h[3] >= ay1 - 1e-6 for h in holes)

    for i in range(len(xs) - 1):
        for j in range(len(ys) - 1):
            a0, a1, b0, b1 = xs[i], xs[i + 1], ys[j], ys[j + 1]
            if inside_hole(a0, a1, b0, b1):
                continue
            tris.extend(box(a0, b0, z0, a1, b1, z1))
    return tris


def boss_with_hole(cx, cy, z0, z1, size=POST, hole=POST_HOLE):
    """Square boss with a square through hole (no booleans needed)."""
    s, r = size / 2, hole / 2
    tris = []
    tris.extend(box(cx - s, cy - s, z0, cx + s, cy - r, z1))
    tris.extend(box(cx - s, cy + r, z0, cx + s, cy + s, z1))
    tris.extend(box(cx - s, cy - r, z0, cx - r, cy + r, z1))
    tris.extend(box(cx + r, cy - r, z0, cx + r + (s - r), cy + r, z1))
    return tris


def stl_bytes(tris, name):
    out = [b'%-80s' % name.encode()[:79], struct.pack('<I', len(tris))]
    for a, b, c in tris:
        u = [b[i] - a[i] for i in range(3)]
        v = [c[i] - a[i] for i in range(3)]
        n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
        ln = math.sqrt(sum(c * c for c in n)) or 1.0
        n = [c / ln for c in n]
        out.append(struct.pack('<12fH', *n, *a, *b, *c, 0))
    return b''.join(out)


def bbox(tris):
    pts = [p for tri in tris for p in tri]
    return ([round(min(p[i] for p in pts), 2) for i in range(3)],
            [round(max(p[i] for p in pts), 2) for i in range(3)])


# ------------------------------------------------------------------ parts
def bottom():
    hw, hd = W / 2, D / 2
    zw, zh = FLOOR, H - LID - GAP
    tris = box(-hw, -hd, 0, hw, hd, FLOOR)
    tris += wall('x', -hd, WALL, -hw, hw, zw, zh)                        # front
    tris += wall('x', hd - WALL, WALL, -hw, hw, zw, zh, [USB_CUT])       # back, USB cutout
    tris += wall('z', -hw, WALL, -hd + WALL, hd - WALL, zw, zh)          # left
    tris += wall('z', hw - WALL, WALL, -hd + WALL, hd - WALL, zw, zh, [RESET_CUT])  # right
    for cx, cy in SCREW_XY:
        tris += boss_with_hole(cx, cy, FLOOR, zh)
    for sx in (-1, 1):  # Pico standoffs (51 x 21 mm board)
        for sy in (14.0, 27.0):
            tris += box(sx * 20 - 2, sy - 2, FLOOR, sx * 20 + 2, sy + 2, FLOOR + PICO_LIFT)
    return tris


def top():
    hw, hd = W / 2, D / 2
    z0 = H - LID
    holes = [OLED_WIN]
    holes += [(x - BTN / 2, x + BTN / 2, y - BTN / 2, y + BTN / 2) for x, y in BTN_XY]
    holes += [(cx - POST_HOLE / 2, cx + POST_HOLE / 2, cy - POST_HOLE / 2, cy + POST_HOLE / 2) for cx, cy in SCREW_XY]
    tris = plate(z0, H, -hw, -hd, hw, hd, holes)
    # centring lip, with clearance so the lid drops into the tray
    lx, ly = hw - WALL - GAP, hd - WALL - GAP
    tris += box(-lx, -ly, z0 - LIP, lx, -ly + LIP, z0)
    tris += box(-lx, ly - LIP, z0 - LIP, lx, ly, z0)
    tris += box(-lx, -ly + LIP, z0 - LIP, -lx + LIP, ly - LIP, z0)
    tris += box(lx - LIP, -ly + LIP, z0 - LIP, lx, ly - LIP, z0)
    return tris


def main():
    here = os.path.dirname(os.path.abspath(__file__))
    for name, tris in (('case_bottom', bottom()), ('case_top', top())):
        lo, hi = bbox(tris)
        vol = signed_volume(tris)
        with open(os.path.join(here, name + '.stl'), 'wb') as fh:
            fh.write(stl_bytes(tris, name))
        print('%s.stl  triangles=%d  volume=%.1f mm3  bbox=%s..%s' % (name, len(tris), vol, lo, hi))


if __name__ == '__main__':
    main()
