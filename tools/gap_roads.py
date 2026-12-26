#!/usr/bin/env python3
"""Trace the roads that Natural Earth's road map lacks outside East Asia, so that a leg does not go hundreds of miles round.

  python3 -I tools/gap_roads.py <python packages: pyarrow requests numpy scipy shapely pyshp> <Natural Earth admin1 folder> <out folder> <pairs.json> [only these: seattle-olympic,oslo-bergen]

pairs.json is the output of tools/road_pairs.mjs, read for the places of the stops. Uses the same open Overture Maps data as
tools/east_roads_fetch.py (© OpenStreetMap contributors, Overture Maps Foundation, ODbL) and keeps what it fetched in the out
folder, so a broken run can go on; after a change to the pairs start with an empty one. With a list of pairs it traces only those and
keeps the others as they are. Writes data/gap_roads.json: one road between the two stops of each pair below, with its
miles, free-flow minutes and the countries it runs through. The minutes are estimates: speeds by class, less on winding roads.
"""
import concurrent.futures as cf, functools, glob, io, json, os, pickle, sys
from multiprocessing import Pool
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
ADMIN, OUT, STOPS = sys.argv[2], sys.argv[3], json.load(open(sys.argv[4]))['stops']
ONLY = {tuple(p.split('-')) for p in sys.argv[5].split(',')} if len(sys.argv) > 5 else None
del sys.argv[4:]  # the next module would take it for the release to read
import east_roads_fetch as src
import numpy as np
import pyarrow.parquet as pq
import shapefile
import shapely
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components, dijkstra

# Legs of the suggested routes that were a tenth or more too long, or crossed a break in the road map.
PAIRS = '''eswatini drakensberg, drakensberg johannesburg, kruger drakensberg, kruger eswatini, addo gardenroute, pucon puertovaras,
krakow zakopane, ceskykrumlov wachau, wachau hallstatt, matera alberobello, chitwan pokhara, kathmandu chitwan,
launceston cradlemountain, greatoceanroad grampians, siemreap phnompenh, seville ronda, ronda malaga, granada cordoba_es,
piran ljubljana, rio paraty, paraty ouropreto, riga sigulda, zadar split, salento medellin, athens nafplio, bangkok khaoyai,
milan como, lugano engadin, zermatt chamonix'''
# Preset corridors that tools/road_lines.py could not trace along the roads they name; without a road the app only has a guess. Two more
# go by a ferry or a car train, which this cannot follow: tools/road_times.py sets their hours.
PAIRS += ''', hb mv, jt lv, dv rrc, dv lv, seq dv, patagonia_cl elcalafate, seattle olympic, orlando everglades,
munich neuschwanstein, oslo bergen, hobart cradlemountain, atacama uyuni, buenosaires iguazu'''
# Found by checking the hours against published ones (data/drive_checks.json): the direct road is missing. The last two lines are neighbours with a way round
# that is a fifth or more longer than the road signs say.
PAIRS += ''', bogota medellin, kotor durmitor, launceston strahan, hanoi sapa,
windhoek swakopmund, manali rishikesh, colca puno, durmitor sarajevo, durmitor mostar,
kotor sarajevo, provence verdon, cologne luxembourg, brussels champagne, zagreb plitvice, napier taranaki, belgrade durmitor'''
PAIRS = ALL = [tuple(p.split()) for p in PAIRS.replace('\n', ' ').split(',')]
if ONLY:
    PAIRS = [p for p in ALL if p in ONLY]
# The South African park service asks drivers to keep off these two (UK Foreign Office, December 2026).
AVOID = {('addo', 'gardenroute'): 'R335', ('kruger', 'drakensberg'): 'R538', ('kruger', 'eswatini'): 'R538'}
WIDE = {('siemreap', 'phnompenh'): 1.1, ('seq', 'dv'): 1.4, ('patagonia_cl', 'elcalafate'): 1.3, ('dv', 'lv'): 0.7, ('dv', 'rrc'): 0.7,
        ('seattle', 'olympic'): 0.8, ('orlando', 'everglades'): 1.6, ('buenosaires', 'iguazu'): 2}  # degrees to either side, where the road swings far out
SPEED = {'motorway': 112, 'trunk': 92, 'primary': 80, 'secondary': 68, 'tertiary': 52}  # km/h
SLOW = {'chitwan': 0.55, 'siemreap': 0.8}  # road works and poor surfaces, set against published driving times
WINDING, CROSSING = 560, 3  # degrees of turning in a km that double the time; seconds for each junction with another main road
MILE = 1.609344
INSIDE = {('buenosaires', 'iguazu'): 'AR'}  # shorter through Uruguay and Brazil, but the corridor stays in the country
# The corridors go by US-395 and CA-190, not by Trona, which is a little shorter, and by Alligator Alley, not by Miami.
VIA = {('seq', 'dv'): (-117.95, 36.07), ('orlando', 'everglades'): (-81.35, 26.155)}


@functools.cache
def area(pair):
    a, b = [(STOPS[i]['lon'], STOPS[i]['lat']) for i in pair]
    near = shapely.LineString([a, b]).buffer(WIDE.get(pair) or max(0.35, 0.28 * np.hypot(a[0] - b[0], a[1] - b[1])))
    return shapely.intersection(near, shapely.union_all([r[1] for r in REGIONS if r[0] == INSIDE[pair]])) if pair in INSIDE else near


def files(near):
    """The row groups of the road data that touch one of the areas."""
    base = f'https://stac.overturemaps.org/{src.RELEASE}/transportation/segment/'
    get = lambda url: src.again(lambda: src.session().get(url, timeout=60).json())
    with cf.ThreadPoolExecutor(8) as pool:
        items = list(pool.map(lambda l: get(l['href']), [l for l in get(base + 'collection.json')['links'] if l['rel'] == 'item']))
    items = [i for i in items if shapely.intersects(near, shapely.box(*i['bbox']))]

    def look(item):
        url = next(a['href'] for a in item['assets'].values() if a['href'].startswith('https') and a['href'].endswith('.parquet'))
        size = int(src.again(lambda: src.session().head(url, timeout=60)).headers['content-length'])
        r = src.Remote(url, size)
        r.seek(-8, 2)
        foot = int.from_bytes(r.read(8)[:4], 'little')
        r.seek(-8 - foot, 2)
        meta = pq.read_metadata(io.BytesIO(r.read(foot + 8)))
        col = {meta.row_group(0).column(i).path_in_schema: i for i in range(meta.row_group(0).num_columns)}
        boxes = [[getattr(meta.row_group(g).column(col[f'bbox.{k}']).statistics, m) for k, m in (('xmin', 'min'), ('ymin', 'min'), ('xmax', 'max'), ('ymax', 'max'))]
                 for g in range(meta.num_row_groups)]
        return {'url': url, 'size': size, 'meta': meta}, boxes
    with cf.ThreadPoolExecutor(8) as pool:
        found = list(pool.map(look, items))
    # Not in the threads: they cannot share one prepared outline.
    return [(f, g) for f, boxes in found for g, box in enumerate(boxes) if shapely.intersects(near, shapely.box(*box))]


def fetch(near):
    os.makedirs(OUT, exist_ok=True)
    name = lambda f, g: f"{OUT}/{f['url'].rsplit('/', 1)[1][:10]}_{g}.pickle"
    todo = [x for x in files(near) if not os.path.exists(name(*x))]
    src.say(len(todo), 'row groups to fetch')
    with cf.ThreadPoolExecutor(10) as pool:
        for (f, g), t in zip(todo, pool.map(lambda x: src.table(*x), todo)):
            rows = []
            if len(t):
                shapes = shapely.from_wkb(t['geometry'].to_numpy(zero_copy_only=False))
                here = shapely.intersects(near, shapes)
                for row, shape in zip(t.filter(here).select([c for c in src.WANT if c != 'geometry']).to_pylist(), shapes[here]):
                    if not src.closed(row):
                        rows.append((row['class'], row['subclass'] == 'link', np.round(shapely.get_coordinates(shape), 5), [(c['connector_id'], c['at']) for c in row['connectors'] or []],
                                     [r['ref'] for r in row['routes'] or [] if r['ref'] and not r['between']]))
            pickle.dump(rows, open(name(f, g) + '.part', 'wb'))
            os.replace(name(f, g) + '.part', name(f, g))


def km(xy):
    a = np.radians(xy)
    p, q = a[:-1], a[1:]
    h = np.sin((q[:, 1] - p[:, 1]) / 2) ** 2 + np.cos(p[:, 1]) * np.cos(q[:, 1]) * np.sin((q[:, 0] - p[:, 0]) / 2) ** 2
    return 12742 * np.arcsin(np.sqrt(h))


def trace(pair):
    """The quickest way from the first stop to the second: (miles, minutes, points, miles from each stop to the road)."""
    node, edges = {}, []
    for i in TREE.query(area(pair), predicate='intersects'):
        cls, link, xy, joints, refs = ROWS[i]
        if AVOID.get(pair) in refs:
            continue
        run = np.concatenate([[0], np.cumsum(km(xy))])
        if run[-1] <= 0:
            continue
        way = np.arctan2(*np.diff(xy, axis=0).T)
        turned = np.degrees(np.concatenate([[0, 0], np.cumsum(np.abs((np.diff(way) + np.pi) % (2 * np.pi) - np.pi))]))
        point = lambda d: [[np.interp(d, run, xy[:, 0]), np.interp(d, run, xy[:, 1])]]
        joints = sorted(joints, key=lambda j: j[1])
        for (one, s), (two, e) in zip(joints, joints[1:]):
            s, e = s * run[-1], e * run[-1]
            if e <= s:
                continue
            bends = np.diff(np.interp([s, e], run, turned))[0] / max(e - s, 0.05)
            minutes = (e - s) / (SPEED[cls] * (0.6 if link else 1)) * 60 * (1 if cls == 'motorway' else 1 + min(bends / WINDING, 1.4))
            edges.append((node.setdefault(one, len(node)), node.setdefault(two, len(node)), e - s, minutes, np.vstack([point(s), xy[(run > s + 1e-9) & (run < e - 1e-9)], point(e)]), cls))
    n, a, b, length = len(node), *(np.array([e[k] for e in edges]) for k in range(3))
    busy = np.bincount(np.concatenate([a, b]), minlength=n) > 2
    minutes = np.array([e[3] + (0 if e[5] == 'motorway' else (busy[e[0]] + busy[e[1]]) * CROSSING / 120) for e in edges]) / min(SLOW.get(i, 1) for i in pair)
    cost = minutes + length / MILE / 10  # a mile counts six seconds on top, as in the app
    lo, hi = np.minimum(a, b), np.maximum(a, b)
    order = np.lexsort((cost, hi, lo))
    order = order[lo[order] != hi[order]]
    best = order[np.concatenate([[True], (np.diff(lo[order]) != 0) | (np.diff(hi[order]) != 0)])]
    graph = coo_matrix((cost[best] + 1e-9, (lo[best], hi[best])), shape=(n, n)).tocsr()
    edge = {(int(lo[k]), int(hi[k])): int(k) for k in best}
    _, group = connected_components(graph, directed=False)
    at = np.zeros((n, 2))
    for e in edges:
        at[e[0]], at[e[1]] = e[4][0], e[4][-1]
    main = np.flatnonzero(group == np.bincount(group[a], length).argmax())
    doors, spur = [], []
    for i in pair:
        gap = np.hypot((at[main, 0] - STOPS[i]['lon']) * np.cos(np.radians(STOPS[i]['lat'])), at[main, 1] - STOPS[i]['lat']) * 69.1
        doors.append(int(main[gap.argmin()])); spur.append(gap.min() * 1.24)
    if pair in VIA:
        doors.insert(1, int(main[np.hypot(*(at[main] - VIA[pair]).T).argmin()]))
    path = doors[:1]
    for u, v in zip(doors, doors[1:]):
        before, way = dijkstra(graph, directed=False, indices=u, return_predecessors=True)[1], [v]
        while way[-1] != u:
            way.append(int(before[way[-1]]))
        path += way[-2::-1]
    points = [[[STOPS[pair[0]]['lon'], STOPS[pair[0]]['lat']]]]
    used = [edge[min(u, v), max(u, v)] for u, v in zip(path, path[1:])]
    for u, k in zip(path, used):
        points.append(edges[k][4] if edges[k][0] == u else edges[k][4][::-1])
    points.append([[STOPS[pair[1]]['lon'], STOPS[pair[1]]['lat']]])
    return length[used].sum() / MILE + sum(spur), minutes[used].sum() + sum(spur) * 2, np.vstack(points), spur


def lands(xy, regions):
    """Miles in each country, in driving order; one country alone is named without them."""
    out = []
    for p, q, d in zip(xy[:-1], xy[1:], km(xy) / MILE):
        spot = shapely.points((p + q) / 2)
        code = min(regions, key=lambda r: shapely.distance(r[1], spot))[0]
        if out and out[-1][0] == code:
            out[-1][1] += d
        else:
            out.append([code, d])
    return out[0][0] if len(out) == 1 else ' '.join(f'{c}{d:.1f}' for c, d in out)


def encode(points):
    out, last = [], [0, 0]
    for lon, lat in points:
        for axis, value in enumerate((round(float(lat) * 1e4), round(float(lon) * 1e4))):
            d, last[axis] = value - last[axis], value
            d = ~(d << 1) if d < 0 else d << 1
            while d >= 0x20:
                out.append(chr((0x20 | (d & 0x1f)) + 63)); d >>= 5
            out.append(chr(d + 63))
    return ''.join(out)


REGIONS = [(r.record['iso_a2'], shapely.geometry.shape(r.shape.__geo_interface__)) for r in shapefile.Reader(f'{ADMIN}/ne_10m_admin_1_states_provinces', encoding='utf-8', encodingErrors='replace').iterShapeRecords()]
if __name__ == '__main__':
    near = shapely.union_all([area(p) for p in PAIRS])
    shapely.prepare(near)
    fetch(near)
    ROWS = [r for f in sorted(glob.glob(OUT + '/*.pickle')) for r in pickle.load(open(f, 'rb'))]
    TREE = shapely.STRtree(shapely.box(*np.array([[*r[2].min(0), *r[2].max(0)] for r in ROWS]).T))
    src.say(len(ROWS), 'roads')
    roads, codes = [], []
    with Pool(4) as pool:
        for pair, (miles, minutes, points, spur) in zip(PAIRS, pool.imap(trace, PAIRS)):
            line = shapely.get_coordinates(shapely.LineString(points).simplify(0.002))
            roads.append(f'{pair[0]} {pair[1]} {miles:.1f} {minutes:.0f} - - {encode(line)}')
            codes.append(lands(line, [r for r in REGIONS if shapely.intersects(r[1], area(pair))]))
            src.say(*pair, f'{miles:.0f} mi, {miles * MILE:.0f} km, {minutes / 60:.1f} h, stops off the road by', *(f'{s:.1f}' for s in spur), 'mi,', codes[-1])
    if ONLY:
        old = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '../data/gap_roads.json')))
        known = {**{tuple(r.split(' ', 2)[:2]): (r, c) for r, c in zip(old['roads'], old['lands'])}, **{p: x for p, x in zip(PAIRS, zip(roads, codes))}}
        roads, codes = zip(*(known[p] for p in ALL if p in known))
    text = json.dumps({'checked': '2026-12-26', 'source': f'Overture Maps {src.RELEASE}, © OpenStreetMap contributors (ODbL)', 'lands': codes, 'roads': roads}, ensure_ascii=False, indent=0)
    open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '../data/gap_roads.json'), 'w').write(text + '\n')
