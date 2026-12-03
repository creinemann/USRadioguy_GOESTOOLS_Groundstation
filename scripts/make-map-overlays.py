#!/usr/bin/env python3
"""
make-map-overlays.py - draw the Lab's "Map lines" overlays for GOES full-disk images.

Writes one SVG per satellite: country and state/province borders and coastlines
(Natural Earth 1:50m, the same files goesproc uses), projected exactly the way
goesproc's map handler places them on a full-disk image, so the Lab can lay the
lines over any product that was saved without a map (GeoColor, GeoFusion, ...).

goesproc (map_drawer.cc) uses PROJ "geos" with sweep x and h = 35786023 m, and
puts a point at column = COFF + x * 0.000499, line = LOFF - y * 0.000499 on the
5424-pixel full disk (COFF = LOFF = 2712). GOES-19 is drawn at 75.2 W and GOES-18
at 137.0 W: checked against coastlines and islands in real USRG GeoColor images
(3 Dec 2026). goesproc agrees from goestools commit ac9fa0d on; before that it moved
GOES-19 to 75.0 W (a correction meant only for GOES-16), so its own map lines sat
about 0.2 degrees west of the coastlines.

Usage: make-map-overlays.py NE_DIR OUT_DIR
"""
import json, math, os, sys

A, F = 6378137.0, 1 / 298.257222101            # PROJ's default ellipsoid (GRS80)
ES = F * (2 - F)
H = 35786023.0
RG1 = H / A; RG = 1 + RG1
RP2 = 1 - ES; RP = math.sqrt(RP2); RPI2 = 1 / RP2
SIZE, OFF, K = 5424, 2712, 0.000499
SCALE = 2                                         # SVG units per pixel (half-pixel precision)

def fwd(lon, lat, lon0):
    lam = math.radians(lon - lon0); phi = math.radians(lat)
    phic = math.atan(RP2 * math.tan(phi))
    r = RP / math.hypot(RP * math.cos(phic), math.sin(phic))
    vx = r * math.cos(lam) * math.cos(phic); vy = r * math.sin(lam) * math.cos(phic); vz = r * math.sin(phic)
    if (RG - vx) * vx - vy * vy - vz * vz * RPI2 < 0: return None      # far side of the Earth
    tmp = RG - vx
    x = RG1 * math.atan(vy / math.hypot(vz, tmp)) * A
    y = RG1 * math.atan(vz / tmp) * A
    return (round((OFF + x * K) * SCALE), round((OFF - y * K) * SCALE))

def rings(geom):
    t, c = geom['type'], geom['coordinates']
    if t == 'Polygon': return c
    if t == 'MultiPolygon': return [r for p in c for r in p]
    if t == 'LineString': return [c]
    if t == 'MultiLineString': return c
    return []

def paths(files, lon0):
    out = []
    for f in files:
        for feat in json.load(open(f))['features']:
            for ring in rings(feat['geometry']):
                seg = []
                for lon, lat, *_ in ring:
                    p = fwd(lon, lat, lon0)
                    if p is None:
                        if len(seg) > 1: out.append(seg)
                        seg = []; continue
                    if not seg or p != seg[-1]: seg.append(p)
                if len(seg) > 1: out.append(seg)
    return out

def svg(segs):
    d = []
    for s in segs:
        x0, y0 = s[0]; cmd = ['M%d %d' % (x0, y0)]
        for x, y in s[1:]:
            cmd.append('l%d %d' % (x - x0, y - y0)); x0, y0 = x, y
        d.append(''.join(cmd))
    n = SIZE * SCALE
    return ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %d %d" preserveAspectRatio="none">'
            '<path fill="none" stroke="#fff" stroke-opacity=".75" stroke-width="1.1" vector-effect="non-scaling-stroke" '
            'stroke-linejoin="round" d="%s"/></svg>\n') % (n, n, ''.join(d))

if __name__ == '__main__':
    ne, out = sys.argv[1], sys.argv[2]
    files = [os.path.join(ne, 'ne_50m_admin_0_countries_lakes.json'), os.path.join(ne, 'ne_50m_admin_1_states_provinces_lakes.json')]
    for name, lon0 in (('goes-east', -75.2), ('goes-west', -137.0)):
        p = os.path.join(out, name + '.svg')
        open(p, 'w').write(svg(paths(files, lon0)))
        print(p, os.path.getsize(p) // 1024, 'KB')
