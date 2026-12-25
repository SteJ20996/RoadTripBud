#!/usr/bin/env python3
"""The outline of mainland China in src/core.js, which decides where Google's street map needs the GCJ-02 shift.

  python3 -I tools/china_outline.py <folder with pyshp, shapely and numpy> <folder with ne_10m_admin_1_states_provinces>

Natural Earth's 1:10m borders (public domain): true to about 2 km on land, and widened by 0.15 degrees over the sea, where
nothing but bridges, islands and quays needs it. Hong Kong, Macau, Kinmen, Matsu and Taiwan stay outside with the water
around them. Writes the encoded lines into src/core.js.
"""
import re, sys
sys.path.insert(0, sys.argv[1])
import shapefile, shapely
from shapely.geometry import Polygon, box

LAND, SEA = 0.02, 0.08  # degrees the line may be off
# Water that is not the mainland's, and islands too small for Natural Earth.
NOT_OURS = [(113.52, 22.08, 113.63, 22.22), (118.14, 24.36, 118.55, 24.55), (119.88, 25.9, 120.6, 26.45)]  # Macau, Kinmen, Matsu
ISLANDS = [(109.0, 20.85, 109.3, 21.4)]  # Weizhou and Xieyang, with the water to Beihai
# Sights on a border river or fence, where the map's border runs a little to one side of them: lat, lon, degrees around it.
ON_THE_BORDER = [(42.58163, 101.27821, 0.06), (40.4283, 124.83175, 0.04), (40.09404, 124.36725, 0.04), (53.476, 122.356, 0.04), (53.50212, 123.06579, 0.03), (48.3, 134.6, 0.04)]
# Ceke port, Hekou and Moon Island on the Yalu, Beiji and Beihong villages, Heixiazi
china, others, close = [], [], []
for item in shapefile.Reader(f'{sys.argv[2]}/ne_10m_admin_1_states_provinces', encoding='utf-8', encodingErrors='replace').iterShapeRecords():
    code, shape = item.record['adm0_a3'], shapely.make_valid(shapely.geometry.shape(item.shape.__geo_interface__))
    if code == 'CHN':
        china.append(shape)
    elif shape.bounds[0] < 140 and shape.bounds[2] > 70 and shape.bounds[1] < 56 and shape.bounds[3] > 15:
        others.append(shape)
        if code in ('HKG', 'MAC', 'TWN'):
            close.append(shape)
china, others, close = map(shapely.union_all, (china, others, close))
main = shapely.union_all([g for g in china.geoms if g.bounds[1] > 17.9])  # not the reefs of the South China Sea
strait = box(109.6, 19.9, 111.0, 20.6)  # to Hainan
wide = shapely.union_all([main.buffer(0.15), strait, *(box(*b) for b in ISLANDS)]).difference(shapely.union_all([others.buffer(0.04), *(box(*b) for b in NOT_OURS)]))
area = shapely.union_all([shapely.union_all([wide, main]).difference(others), *(shapely.Point(lon, lat).buffer(r) for lat, lon, r in ON_THE_BORDER)])
area = max(shapely.get_parts(area), key=lambda g: g.area)
near = shapely.union_all([others, main])


def simpler(ring):
    """Closely by land and near the neighbours, coarsely out at sea: cut the ring where one turns into the other."""
    ring = list(ring.coords)[:-1]
    land = list(shapely.dwithin(shapely.points(ring), near, 0.05))
    start = next((i for i in range(len(ring)) if land[i] != land[i - 1]), 0)
    ring, land, line, i = ring[start:] + ring[:start], land[start:] + land[:start], [], 0
    while i < len(ring):
        j = i
        while j < len(ring) and land[j] == land[i]:
            j += 1
        line += list(shapely.simplify(shapely.LineString(ring[i:j]), LAND if land[i] else SEA).coords) if j > i + 1 else ring[i:j]
        i = j
    return line


# the outer line, and the holes round Macau and the others where the water of the mainland's islands closes them in
rings = [simpler(area.exterior)] + [simpler(r) for r in area.interiors if Polygon(r).intersects(close)]


def encode(points):
    out, was = [], (0, 0)
    for lon, lat in points:
        now = (round(lat * 1e3), round(lon * 1e3))
        for a, b in zip(now, was):
            v = (a - b) << 1
            v = ~v if a < b else v
            while v >= 32:
                out.append(chr((32 | v & 31) + 63))
                v >>= 5
            out.append(chr(v + 63))
        was = now
    return ''.join(out)


text = ' '.join(map(encode, rings))
path = __file__.rsplit('/tools/', 1)[0] + '/src/core.js'
src = open(path, encoding='utf8').read()
new, n = re.subn(r"const MAINLAND = '.*?'\.split", lambda m: "const MAINLAND = '" + text.replace('\\', '\\\\').replace("'", "\\'") + "'.split", src)
assert n == 1
open(path, 'w', encoding='utf8').write(new)
print([len(r) for r in rings], 'points,', len(text), 'characters')
