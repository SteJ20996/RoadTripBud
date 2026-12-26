#!/usr/bin/env python3
"""The roads outside East Asia that are shut in winter, and the way round each of them.

  python3 -I tools/winter_ways.py <packages> <Natural Earth admin1 folder> <out folder> <folder>/near.json lines
  node tools/winter_pairs.mjs <folder>
  python3 -I tools/winter_ways.py <packages> <Natural Earth admin1 folder> <out folder> <folder>/winter.json trace

The first three arguments are those of tools/near_roads.py, whose roads (Overture Maps, © OpenStreetMap contributors, ODbL) must have been
fetched and loaded: this reads them from near_arrays beside the out folder. `lines` draws the roads of data/winter_roads.json that have no
line yet through the points given for each (`via`). `trace` looks for the quickest way between the stops whose usual road is shut, for every
set of roads that is shut on some day of the year, and writes data/winter_ways.json.
"""
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import near_roads as nr
import numpy as np
import shapely
from multiprocessing import Pool
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import dijkstra

HERE, WHAT = nr.rt.HERE, sys.argv[-1] if sys.argv[-1] in ('lines', 'trace') else nr.WHAT[0]
ROADS = f'{HERE}/data/winter_roads.json'


def near_line(line, reach):
    """The stretches that run along this line, [lon, lat] each, and not just across it."""
    zone = shapely.LineString(line).buffer(reach)
    pick = nr.inside(zone)
    keep = []
    for i in pick:
        xy = nr.XY[nr.FROM[i]:nr.FROM[i] + nr.SIZE[i]].astype('f8')
        shape = shapely.LineString(xy) if len(xy) > 1 else None
        if shape is not None and shape.length and shapely.intersection(shape, zone).length > 0.7 * shape.length:
            keep.append(i)
    return np.array(keep, int)


def draw(road):
    """The shortest way along the roads from each point to the next."""
    points = [(lon, lat) for lat, lon in road['via']]
    pick = nr.inside(shapely.LineString(points).buffer(0.25))
    ids, inv = np.unique(np.concatenate([nr.A[pick], nr.B[pick]]), return_inverse=True)
    u, v = inv[:len(pick)], inv[len(pick):]
    at = np.zeros((len(ids), 2))
    at[u], at[v] = nr.XY[nr.FROM[pick]], nr.XY[nr.FROM[pick] + nr.SIZE[pick] - 1]
    flat = [np.cos(np.radians(points[0][1])), 1]
    ends = [int(np.hypot(*((at - p) * flat).T).argmin()) for p in points]
    order = np.lexsort((nr.KM[pick], np.maximum(u, v), np.minimum(u, v)))
    lo, hi = np.minimum(u, v)[order], np.maximum(u, v)[order]
    first = np.concatenate([[True], (np.diff(lo) != 0) | (np.diff(hi) != 0)])
    best, lo, hi = order[first], lo[first], hi[first]
    graph = coo_matrix((nr.KM[pick[best]].astype('f8') + 1e-6, (lo, hi)), shape=(len(ids),) * 2).tocsr()
    line, long = [], 0
    for a, b in zip(ends, ends[1:]):
        dist, before = dijkstra(graph, directed=False, indices=a, return_predecessors=True)
        if not np.isfinite(dist[b]):
            raise SystemExit(f"{road['name']}: no road from {at[a]} to {at[b]}")
        long += dist[b]
        nodes = [b]
        while nodes[-1] != a:
            nodes.append(int(before[nodes[-1]]))
        nodes = nodes[::-1]
        for x, y in zip(nodes, nodes[1:]):
            i = pick[best[np.flatnonzero((lo == min(x, y)) & (hi == max(x, y)))[0]]]
            xy = nr.XY[nr.FROM[i]:nr.FROM[i] + nr.SIZE[i]]
            line += [tuple(map(float, p)) for p in (xy if u[np.flatnonzero(pick == i)[0]] == x else xy[::-1])]
    off = [round(float(np.hypot(*((at[e] - p) * flat)) * 111.2), 1) for e, p in zip(ends, points)]
    return line, long, off


def encode5(points):
    return nr.encode([(lon * 10, lat * 10) for lon, lat in points])


def lines():
    data = json.load(open(ROADS, encoding='utf8'))
    for r in data['roads']:
        if 'line' in r:
            continue
        same = next((x for x in data['roads'] if x['via'] == r['via'] and 'line' in x), None)
        if same:
            r['line'], r['km'] = same['line'], same['km']
            continue
        line, long, off = draw(r)
        r['line'], r['km'] = [encode5(shapely.simplify(shapely.LineString(line), 0.001).coords)], round(long)
        print(r['name'], r['km'], 'km;', off, 'km from the points given;', len(r['line'][0]), 'characters', flush=True)
    with open(ROADS, 'w', encoding='utf8') as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
        f.write('\n')


# Other mountain roads that are shut all winter. The page takes none of them, so they need no dates, but no way round may lead over them.
ALSO = {'Sonora Pass': (38.3280, -119.6370), 'Ebbetts Pass': (38.5446, -119.8113), 'Monitor Pass': (38.6760, -119.6190), 'McKenzie Pass': (44.2600, -121.8000),
        'Cascade Lakes Highway': (43.9800, -121.7600), 'Guanella Pass': (39.5950, -105.7120), 'Cottonwood Pass': (38.8278, -106.4094), 'Kebler Pass': (38.8497, -107.0997),
        'US-14A Bighorn': (44.8050, -107.9300), 'Snowy Range WY-130': (41.3440, -106.3080), 'Cedar Breaks UT-148': (37.6400, -112.8400), 'Mirror Lake UT-150': (40.7000, -110.8900),
        'Highwood Pass': (50.5960, -114.9850), 'Stelvio': (46.5286, 10.4530), 'Umbrail': (46.5417, 10.4333), 'Gavia': (46.3436, 10.4878), 'Timmelsjoch': (46.9050, 11.0970),
        'Splügen': (46.5056, 9.3303), 'Albula': (46.5833, 9.8375), 'Gotthard pass road': (46.5560, 8.5680), 'San Bernardino pass road': (46.4960, 9.1710), 'Klausen': (46.8683, 8.8550),
        'Great St Bernard pass road': (45.8690, 7.1700), 'Little St Bernard': (45.6800, 6.8840), 'Iseran': (45.4170, 7.0310), 'Mont Cenis': (45.2600, 6.9000), 'Galibier': (45.0640, 6.4080),
        'Izoard': (44.8200, 6.7350), 'Bonette': (44.3270, 6.8070), 'Agnello': (44.6840, 6.9790), 'Lombarda': (44.2030, 7.1490), 'Croix de Fer': (45.2270, 6.2030), 'Madeleine': (45.4350, 6.3750),
        'Roselend': (45.6910, 6.6900), 'Transalpina': (45.3860, 23.6540), 'Trollstigen': (62.4530, 7.6640), 'Aurlandsfjellet': (60.9020, 7.2900), 'Valdresflye': (61.3780, 8.8130),
        'Gamle Strynefjellsvegen': (61.9900, 7.3500), 'Tende pass road': (44.1500, 7.5620)}
# How far from a place at a stop its road may end, in km, before the next place is tried.
CLOSE = 3


def prepare():
    global OVER, HIGH
    OVER = [np.unique(np.concatenate([near_line([(lon, lat) for lat, lon in decode(l)], 0.0025) for l in r['line']])) for r in GIVEN['roads']]
    HIGH = np.unique(np.concatenate([nr.inside(shapely.box(lon - 0.02, lat - 0.02, lon + 0.02, lat + 0.02)) for lat, lon in ALSO.values()]))
    near = np.array([[lon, lat] for lat, lon in ALSO.values()])
    # A stretch that passes within half a kilometre of the summit is the pass road; the tunnels below lie further off.
    keep = []
    for i in HIGH:
        line = shapely.LineString(nr.XY[nr.FROM[i]:nr.FROM[i] + nr.SIZE[i]].astype('f8')) if nr.SIZE[i] > 1 else None
        keep.append(line is not None and shapely.distance(line, shapely.points(near)).min() < 0.005)
    HIGH = HIGH[np.array(keep, bool)] if len(HIGH) else HIGH


def decode(text):
    out, i, at = [], 0, [0, 0]
    while i < len(text):
        for axis in (0, 1):
            shift = value = 0
            while True:
                c = ord(text[i]) - 63; i += 1
                value |= (c & 31) << shift; shift += 5
                if c < 32:
                    break
            at[axis] += ~(value >> 1) if value & 1 else value >> 1
        out.append((at[0] / 1e5, at[1] / 1e5))
    return out


def around(job):
    """The ways of one pair: for every set of roads that is shut together the quickest one left, each once."""
    (a, b, *rest), usual = job['pair'], set(job['over'])
    found, everything = [], sorted(set(i for s in GIVEN['sets'] for i in s))
    for shut in [*GIVEN['sets'], everything]:
        shut = set(shut)
        if not shut & usual or any(w and w['shut'] <= shut and not w['over'] & shut for w in found):
            continue  # open that day, or a way found with fewer roads shut is still open, and so still the quickest
        nr.BARRED = np.unique(np.concatenate([HIGH, *(OVER[i] for i in shut)]))
        places = [[None] + ([p for p in GIVEN['at'][i]['at']] if i in GIVEN['at'] and any(NAMES.index(n) in shut for n in GIVEN['at'][i]['roads']) else []) for i in (a, b)]
        best = None
        for x in places[0][1:] or [None]:  # a stop that lies on a shut road is left out, for the places a car does get to
            for y in places[1][1:] or [None]:
                was = {i: nr.STOPS[i] for i in (a, b)}
                for i, p in ((a, x), (b, y)):
                    if p:
                        nr.STOPS[i] = {**was[i], 'lat': p[1], 'lon': p[2]}
                w = nr.way([a, b, *rest], True)
                nr.STOPS.update(was)
                if w and (not x or w['off'][0] < CLOSE) and (not y or w['off'][1] < CLOSE):
                    best = {**w, 'at': {i: p[0] for i, p in ((a, x), (b, y)) if p}}
                    break
            if best:
                break
        if best:
            km = nr.KM[best['edges']]
            best.update(shut=shut, over={i for i, o in enumerate(OVER) if km[np.isin(best['edges'], o)].sum() > 1})
        found.append(best)
    return found


def trace():
    global GIVEN, NAMES
    GIVEN = json.load(open(nr.NEAR))
    NAMES = [r['name'] for r in GIVEN['roads']]
    prepare()
    print([(n[:12], len(o)) for n, o in zip(NAMES, OVER)], len(HIGH), 'on other passes', flush=True)
    nr.outlines()
    out, none = [], []
    jobs = sorted(GIVEN['shut'], key=lambda j: -j['pair'][2])
    with Pool(4, nr.share, maxtasksperchild=30) as pool:
        for done, (job, found) in enumerate(zip(jobs, pool.imap(around, jobs, chunksize=1))):
            a, b = job['pair'][:2]
            if None in found:
                none.append(f'{a}|{b}')
            seen = set()
            for w in filter(None, found):
                line = shapely.get_coordinates(shapely.LineString(w['line']).simplify(0.004))
                row = f"{a} {b} {w['miles']:.1f} {w['minutes']:.0f} - - {nr.encode(line)}"
                if row in seen:
                    continue
                seen.add(row)
                out.append({'row': row, 'lands': nr.tidy(w['lands']), 'fast': chr(48 + round(50 * min(1, w['fast'] / w['miles']))), 'instead': [NAMES[i] for i in job['over']],
                            **({'over': [NAMES[i] for i in sorted(w['over'])]} if w['over'] else {}), **({'boat': ', '.join(w['boats'])} if w['boats'] else {}), **({'at': w['at']} if w['at'] else {})})
            if done % 20 == 0:
                print(done, 'of', len(jobs), flush=True)
    # Ways in East Asia are part of a road that is in the page already, cut where the shut stretch ends; they were put in by hand and stay.
    out += [w for w in json.load(open(f'{HERE}/data/winter_ways.json', encoding='utf8'))['ways'] if w.get('timed')]
    out.sort(key=lambda w: w['row'].split(' ', 2)[:2])
    json.dump({'checked': '2026-12-26', 'source': f'Overture Maps {nr.src.RELEASE}, © OpenStreetMap contributors (ODbL)', 'none': sorted(none), 'ways': out}, open(f'{HERE}/data/winter_ways.json', 'w', encoding='utf8'), ensure_ascii=False, indent=1)
    print(len(jobs), 'pairs,', len(out), 'ways,', len(none), 'without a way on some days', none)


if __name__ == '__main__':
    nr.share()
    if WHAT == 'lines':
        lines()
    else:
        trace()
