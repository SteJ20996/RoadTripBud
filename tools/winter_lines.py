#!/usr/bin/env python3
"""Draw the lines of data/winter_roads.json: roads of East Asia that carry through traffic and are shut in winter.

  python3 -I tools/winter_lines.py <python packages: numpy shapely> <parts folder of tools/east_roads_fetch.py>

Each road names the points it runs through (`via`, [lat, lon]); this finds the shortest way along the roads between them
(Overture Maps transportation data, © OpenStreetMap contributors, ODbL) and writes it as `line`. A road that runs off
the straight line between two of its points for no reason needs another point.
"""
import glob, heapq, json, math, pickle, sys
sys.path[:0] = sys.argv[1].split(':')
import numpy as np
import shapely

FILE = __file__.rsplit('/tools/', 1)[0] + '/data/winter_roads.json'
ROUND = 0.25  # degrees around the points in which to look for roads
data = json.load(open(FILE, encoding='utf8'))
boxes = []
for r in data['roads']:
    lat, lon = zip(*r['via'])
    boxes.append((min(lon) - ROUND, min(lat) - ROUND, max(lon) + ROUND, max(lat) + ROUND))
found = [[] for _ in boxes]
for f in sorted(glob.glob(f'{sys.argv[2]}/*.pickle')):
    for cls, link, land, pts, cons, routes in pickle.load(open(f, 'rb')):
        x, y = pts[0]
        for i, (w, s, e, n) in enumerate(boxes):
            if w < x < e and s < y < n:
                found[i].append((pts, cons, routes))


def km(a, b):
    return math.hypot((a[0] - b[0]) * math.cos(math.radians(a[1])), a[1] - b[1]) * 111.195


def encode(points):
    out, was = [], (0, 0)
    for lon, lat in points:
        now = (round(lat * 1e5), round(lon * 1e5))
        for a, b in zip(now, was):
            v = (a - b) << 1
            v = ~v if a < b else v
            while v >= 32:
                out.append(chr((32 | v & 31) + 63))
                v >>= 5
            out.append(chr(v + 63))
        was = now
    return ''.join(out)


for r, roads in zip(data['roads'], found):
    near = {}  # junction -> [(other junction, km, points)]
    place = {}
    for pts, cons, routes in roads:
        run = np.concatenate([[0], np.cumsum(np.hypot(np.diff(pts[:, 0]) * np.cos(np.radians(pts[1:, 1])), np.diff(pts[:, 1])) * 111.195)])
        at = [(c, int(np.argmin(np.abs(run - a * run[-1])))) for c, a in sorted(cons, key=lambda c: c[1])]
        off = 1 if not r.get('ref') or any(ref.split(';')[0] == r['ref'] for _, ref in routes) else 4  # its own number first
        for (a, i), (b, j) in zip(at, at[1:]):  # two junctions a few steps apart may share a vertex
            d = (run[j] - run[i]) * off
            near.setdefault(a, []).append((b, d, pts[i:j + 1])); near.setdefault(b, []).append((a, d, pts[i:j + 1][::-1]))
            place[a], place[b] = pts[i], pts[j]
    ends = [min(place, key=lambda c: km(place[c], (lon, lat))) for lat, lon in r['via']]
    line = []
    for a, b in zip(ends, ends[1:]):
        best, before, heap = {a: 0}, {}, [(0, a)]
        while heap:
            d, u = heapq.heappop(heap)
            if u == b:
                break
            if d > best[u]:
                continue
            for v, w, pts in near[u]:
                if d + w < best.get(v, 1e9):
                    best[v] = d + w; before[v] = (u, pts); heapq.heappush(heap, (d + w, v))
        part = []
        while b != a:
            u, pts = before[b]
            part.append(pts); b = u
        line += [tuple(p) for pts in part[::-1] for p in pts]
    line = [p for i, p in enumerate(line) if not i or p != line[i - 1]]
    r['line'] = [encode(shapely.simplify(shapely.LineString(line), 0.002).coords)]
    r['km'] = round(sum(km(a, b) for a, b in zip(line, line[1:])))
    print(r['name'], r['km'], 'km; its ends are', [round(km(place[c], (lon, lat)), 1) for c, (lat, lon) in zip(ends, r['via'])], 'km from the points given;', len(r['line'][0]), 'characters')
json.dump(data, open(FILE, 'w', encoding='utf8'), ensure_ascii=False, indent=1)
open(FILE, 'a').write('\n')
