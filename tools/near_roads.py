#!/usr/bin/env python3
"""Find the quickest road between every two neighbouring stops outside East Asia, and keep those the page gets clearly wrong.

  python3 -I tools/near_roads.py <python packages: pyarrow requests numpy scipy shapely pyshp> <Natural Earth admin1 folder> <out folder> <near.json> fetch <part>/<parts>
  python3 -I tools/near_roads.py <the same four> trace
  python3 -I tools/near_roads.py <the same four> fetch <part>/<parts> wide      then `trace` again
  python3 -I tools/near_roads.py <the same four> trace more      only the pairs not in near_found.pickle; `choose` alone does the last step again

near.json comes from tools/near_pairs.mjs. Natural Earth's road map lacks many roads, so a leg can go a long way round without anybody
noticing. `fetch` reads the main roads between the neighbours from the open Overture Maps data (© OpenStreetMap contributors, Overture
Maps Foundation, ODbL), as tools/road_times.py does; several parts may run side by side, and a broken run goes on where it stopped.
The folder above the out folder must hold matched.pickle from road_times.py, which gives the pace of each country. `trace` finds the
quickest way for every pair with the speeds of road_times.py, keeps them all in near_found.pickle in the folder above, compares each
with the way the page takes, and writes data/near_roads.json: the roads for the pairs that are a tenth and ten minutes or more off.
The preset corridors keep the road they name: where the quickest way misses the places on it, the way through them is taken.
"""
import collections, concurrent.futures as cf, functools, glob, json, os, pickle, sys
from multiprocessing import Pool
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
PACKAGES, ADMIN, OUT, NEAR, WHAT = *sys.argv[1:5], sys.argv[5:]
sys.argv[1:] = [PACKAGES, ADMIN, OUT]
import road_times as rt
sys.argv[1:] = [PACKAGES, ADMIN, NEAR]
import road_lines
import numpy as np
import pyarrow.parquet as pq
import shapefile
import shapely
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components, dijkstra
from scipy.spatial import cKDTree
src, MILE = rt.src, rt.MILE

GIVEN = json.load(open(NEAR))
STOPS, PAIRS = GIVEN['stops'], GIVEN['pairs']
WANT = rt.WANT + ['routes']
# Roads no visitor is to take: the South African park service asks drivers to keep off these two (UK Foreign Office, December 2026), and
# Iceland's F roads are for four-wheel drives only (road.is); rental cars are not insured there.
KEEP_OFF = [((16, -35, 33, -22), {'R335', 'R538'}.__contains__), ((-25, 63, -13, 67), lambda ref: ref[:1] == 'F' and ref[1:2].isdigit())]
# Bridges the map still has though no car may cross: La Linda on the Rio Grande, shut since 1997.
GONE = [(-102.86, 29.42, -102.79, 29.47)]
# A road in a third country counts as this many times longer: one behind a border without checks as it is, one behind any other border double
# (a visa, the queue, the papers of the rental car), those of North America and the closed ones as in the page.
OPEN = [set('AT BE BG HR CZ DK EE FI FR DE GR HU IS IT LV LI LT LU MT NL NO PL PT RO SK SI ES SE CH MC SM VA AD'.split()), {'GB', 'IE'}]
ABROAD, NORTH_AMERICA, SHUT = 2, 5, 20
BORDER = 0.03  # degrees: the outlines are coarse, so a road this near to the country of the drive is taken for one of its own
CLOSED = {'UA', 'MM', 'VE', 'PK', 'AF', 'SY', 'IQ', 'YE', 'LY', 'SD', 'SS', 'SO', 'CN'}
UNPAVED = 2.5  # an unpaved mile counts as this many: most rental contracts forbid such roads, so they are only taken where the paved way is far longer
CELL = 0.25
BOATS = json.load(open(f'{rt.HERE}/data/road_ferries.json'))['ferries'] if os.path.exists(f'{rt.HERE}/data/road_ferries.json') else []


def area(a, b, path=(), wide=False):
    """Where the road between two stops is looked for: to either side of the straight line, and along the way the page takes now.
    `wide` reaches further out, for the pairs whose road turns out to go a long way round."""
    p, q = [(STOPS[i]['lon'], STOPS[i]['lat']) for i in (a, b)]
    d = np.hypot(p[0] - q[0], p[1] - q[1])
    near = shapely.LineString([p, q]).buffer(min(5, max(2, 0.6 * d + 0.3)) if wide else min(1, max(0.3, 0.26 * d)))
    return shapely.union(near, shapely.LineString([p, *((x, y) for y, x in path), q]).buffer(0.15)) if path else near


def roundabout(pair, found):
    return pair[5] not in ('corridor', 'drawn') and (not found or found['miles'] > 1.55 * pair[2] + 5)


def fetch(part, of, again=False):
    """One file for each row group: the stretches between crossings as arrays, with their shapes. `again` fetches what the wider areas
    of the pairs with a long way round add, once `trace` has told which those are."""
    os.makedirs(OUT, exist_ok=True)
    near, had = shapely.union_all([area(*p[:2], p[6]) for p in PAIRS]), None
    if again:
        found = pickle.load(open(f'{OUT}/../near_found.pickle', 'rb'))
        near, had = shapely.difference(shapely.union_all([area(*p[:2], p[6], True) for p in PAIRS if roundabout(p, found.get(tuple(p[:2])))]), near), near
        shapely.prepare(had)
    shapely.prepare(near)
    off = road_lines.avoided(ADMIN)
    regions = [(r.record['iso_a2'], shapely.geometry.shape(r.shape.__geo_interface__)) for r in shapefile.Reader(f'{ADMIN}/ne_10m_admin_1_states_provinces', encoding='utf-8', encodingErrors='replace').iterShapeRecords()]
    tree = shapely.STRtree([r[1] for r in regions])
    codes = np.array([r[0] for r in regions])
    name = lambda f, g: f"{OUT}/{'wide_' if again else ''}{f['url'].rsplit('/', 1)[1][:10]}_{g}.pickle"
    todo = [x for x in rt.groups(near)[part - 1::of] if not os.path.exists(name(*x))]
    src.say(len(todo), 'row groups to fetch')
    number = lambda text: int(text.replace('-', '')[:15], 16)

    def table(x):
        pf = pq.ParquetFile(src.Remote(x[0]['url'], x[0]['size']), metadata=x[0]['meta'], pre_buffer=True)
        t = pf.read_row_group(x[1], columns=WANT)
        return t.take(np.flatnonzero(np.isin(np.array(t['class'].to_pylist(), object), src.CLASSES) & (np.array(t['subtype'].to_pylist(), object) == 'road')))

    def stretches(t):
        shapes = shapely.from_wkb(t['geometry'].to_numpy(zero_copy_only=False))
        here = shapely.intersects(near, shapes)
        here &= ~shapely.intersects(off, shapes)
        if had is not None:
            here &= ~shapely.intersects(had, shapes)
        ends, out, xys = [], [], []
        for row, shape in zip(t.filter(here).select([c for c in WANT if c != 'geometry']).to_pylist(), shapes[here]):
            if src.closed(row):
                continue
            xy = np.round(shapely.get_coordinates(shape), 5).astype('f8')
            refs = [r['ref'] for r in row['routes'] or [] if r['ref'] and not r['between']]
            if refs and any(w < xy[0, 0] < e and s < xy[0, 1] < n and any(map(bad, refs)) for (w, s, e, n), bad in KEEP_OFF):
                continue
            run = np.concatenate([[0], np.cumsum(rt.km(xy))])
            if run[-1] <= 0:
                continue
            way = np.arctan2(*np.diff(xy, axis=0).T)
            turned = np.degrees(np.concatenate([[0, 0], np.cumsum(np.abs((np.diff(way) + np.pi) % (2 * np.pi) - np.pi))]))
            limits, surface = rt.parts(row['speed_limits'], rt.limit), rt.parts(row['road_surface'], lambda r: r['value'])
            joints = sorted(((number(c['connector_id']), c['at']) for c in row['connectors'] or []), key=lambda j: j[1])
            point = lambda d: [[np.interp(d, run, xy[:, 0]), np.interp(d, run, xy[:, 1])]]
            for (one, s), (two, e) in zip(joints, joints[1:]):
                if e <= s:
                    continue
                known = rt.share(limits, s, e)
                whole = sum(w for w, _ in known)
                limit = whole / sum(w / v for w, v in known) if whole > 0.5 else 0
                rough = sum(w for w, v in rt.share(surface, s, e) if v in rt.ROUGH)
                s, e = s * run[-1], e * run[-1]
                line = shapely.get_coordinates(shapely.LineString(np.vstack([point(s), xy[(run > s + 1e-9) & (run < e - 1e-9)], point(e)])).simplify(0.0004))
                ends.append((one, two))
                out.append((e - s, rt.CLS[row['class']], row['subclass'] == 'link', limit, min(rough, 1), np.diff(np.interp([s, e], run, turned))[0], *point((s + e) / 2)[0]))
                xys.append(line)
        if not out:
            return None
        out = np.array(out, 'f4')
        mid = shapely.points(out[:, 6:].astype('f8'))
        land = np.full(len(out), '--')
        i, j = tree.query(mid, predicate='intersects')
        land[i] = codes[j]
        lost = np.flatnonzero(land == '--')  # on a bridge, or where the outline is coarse
        if len(lost):
            land[lost] = codes[tree.nearest(mid[lost])]
        return np.array(ends, 'i8'), out, land, np.array([len(x) for x in xys], 'i4'), np.concatenate(xys).astype('f4')

    with cf.ThreadPoolExecutor(6) as pool:
        ahead, left = [], iter(todo)  # only a few tables wait at a time, or they would fill the memory
        for done in range(len(todo)):
            while len(ahead) < 10 and (x := next(left, None)):
                ahead.append((x, pool.submit(table, x)))
            x, t = ahead.pop(0)
            t = t.result()
            pickle.dump(stretches(t) if len(t) else None, open(name(*x) + '.part', 'wb'))
            os.replace(name(*x) + '.part', name(*x))
            if done % 100 == 0:
                src.say(done, 'of', len(todo))
    src.say('done')


# ---------------------------------------------------------------- the quickest way between two stops
ARRAYS = ('A', 'B', 'KM', 'MIN', 'FAST', 'ROUGH', 'LAND', 'CODES', 'FROM', 'SIZE', 'XY', 'KEYS', 'STARTS')


def load():
    """Every stretch as one set of arrays on disk, sorted by the quarter degree its middle lies in, so that all workers share them."""
    codes, parts = {}, [[] for _ in range(5)]
    for f in sorted(glob.glob(OUT + '/*.pickle')):  # tens of millions of stretches: everything is kept as small as it goes
        r = pickle.load(open(f, 'rb'))
        if r:
            for w, s, e, n in GONE:
                r[1][(w < r[1][:, 6]) & (r[1][:, 6] < e) & (s < r[1][:, 7]) & (r[1][:, 7] < n), 0] = 9e4  # too long to be worth it
            names, land = np.unique(r[2], return_inverse=True)
            for part, x in zip(parts, (r[0], r[1], np.array([codes.setdefault(str(c), len(codes)) for c in names], 'u1')[land], r[3], r[4])):
                part.append(x)
    joined = []
    while parts:
        joined.append(np.concatenate(parts.pop(0)))
    ends, out, LAND, SIZE, XY = joined
    CODES = np.array(list(codes))
    src.say(len(out), 'stretches')
    FROM = np.cumsum(SIZE, dtype='i8') - SIZE
    pace = rt.tell()[6]
    src.say('pace of', len(pace), 'countries')
    node = np.unique(ends.ravel(), return_inverse=True)[1].reshape(-1, 2).astype('i4')
    del ends, joined
    busy = np.bincount(node.ravel()) > 2
    E = np.zeros((len(out), 8), 'f4')
    E[:, 2:] = out[:, :6]
    KM, ROUGH, FAST = out[:, 0], out[:, 4], out[:, 1] == rt.CLS['motorway']
    MIN = KM / rt.speed(E, np.array([pace.get(c, rt.DAY) for c in CODES], 'f4')[LAND]) * 60 + (out[:, 1] > 0) * busy[node].sum(1) * rt.CROSSING / 120
    del E
    A, B = node[:, 0], node[:, 1]
    key = (np.floor(out[:, 7] / CELL).astype('i8') + 1000) * 10000 + np.floor(out[:, 6] / CELL).astype('i8') + 5000
    order = np.argsort(key, kind='stable')
    A, B, KM, MIN, FAST, ROUGH, LAND, FROM, SIZE, key = (x[order] for x in (A, B, KM, MIN, FAST, ROUGH, LAND, FROM, SIZE, key))
    KEYS, STARTS = np.unique(key, return_index=True)
    STARTS = np.append(STARTS, len(key))
    os.makedirs(f'{OUT}/../near_arrays', exist_ok=True)
    for name in ARRAYS:
        np.save(f'{OUT}/../near_arrays/{name}.npy', locals()[name])
    src.say(len(KEYS), 'cells')


def share():
    globals().update({name: np.load(f'{OUT}/../near_arrays/{name}.npy', mmap_mode='r') for name in ARRAYS})


def inside(shape):
    w, s, e, n = np.floor(np.array(shape.bounds) / CELL).astype(int)
    x, y = [g.ravel() for g in np.meshgrid(np.arange(w, e + 1), np.arange(s, n + 1))]
    here = shapely.intersects(shape, shapely.box(x * CELL, y * CELL, (x + 1) * CELL, (y + 1) * CELL))
    key = (y[here] + 1000) * 10000 + x[here] + 5000
    k = np.searchsorted(KEYS, key)
    k = k[(k < len(KEYS)) & (KEYS[np.minimum(k, len(KEYS) - 1)] == key)]
    return np.concatenate([np.arange(STARTS[i], STARTS[i + 1]) for i in k]) if len(k) else np.zeros(0, int)


@functools.cache
def outlines():
    """The countries of the stops as one shape each."""
    parts = {}
    for r in shapefile.Reader(f'{ADMIN}/ne_10m_admin_1_states_provinces', encoding='utf-8', encodingErrors='replace').iterShapeRecords():
        parts.setdefault(r.record['iso_a2'], []).append(r.shape.__geo_interface__)
    shapes = {c: shapely.union_all([shapely.geometry.shape(x) for x in parts.get(c, [])]) for c in {s['c'] for s in STOPS.values()}}
    for shape in shapes.values():
        shapely.prepare(shape)
    return shapes


def abroad(code, home):
    if code in home or any(code in group and home & group for group in OPEN):
        return 1
    return np.inf if code in ('RU', 'BY', 'KP', 'IR') else SHUT if code in CLOSED else NORTH_AMERICA if code in ('US', 'CA', 'MX') else ABROAD


BARRED = np.zeros(0, int)  # stretches no way may use: tools/winter_ways.py puts the roads here that are shut in winter
ON_THE_WAY = 20  # miles: the places a corridor names are towns, and its motorway may pass well outside them (the A1 and Siena)


def through(pair):
    """A corridor's own road: from each place it names to the next."""
    a, b, by = *pair[:2], pair[7]
    stops = [a, *(f'{a} {b} {i}' for i in range(len(by))), b]
    for i, (lat, lon) in zip(stops[1:-1], by):
        STOPS[i] = {'lat': lat, 'lon': lon, 'c': STOPS[a]['c'], 'by': STOPS[b]['c']}
    parts = [way([x, y, 0, 0, 0, '', pair[6]]) for x, y in zip(stops, stops[1:])]
    if None in parts:
        return None
    return {**{k: sum(p[k] for p in parts) for k in ('cost', 'miles', 'minutes', 'rough', 'fast')}, **{k: [x for p in parts for x in p[k]] for k in ('boats', 'lands')},
            'off': [parts[0]['off'][0], parts[-1]['off'][1]], 'by': [p['off'][1] for p in parts[:-1]], 'line': np.vstack([p['line'] for p in parts])}


def trace(pair):
    """The quickest way, looked for further out as well when it goes a long way round."""
    first = way(pair)
    if len(pair) > 7 and first:
        x, y = first['line'].T
        if any(np.hypot((x - lon) * np.cos(np.radians(lat)), y - lat).min() * 69 > ON_THE_WAY for lat, lon in pair[7]):
            return through(pair)
    if not roundabout(pair, first):
        return first
    second = way(pair, True)
    return second if second and (not first or second['cost'] < first['cost'] - 1) else first


def way(pair, wide=False):
    """Miles, minutes, unpaved miles, miles of motorway, km from each stop to the road, miles in each country in driving order, and the line."""
    a, b = pair[:2]
    pins = np.array([(STOPS[i]['lon'], STOPS[i]['lat']) for i in (a, b)])
    home = {STOPS[i].get(k, STOPS[i]['c']) for i in (a, b) for k in ('c', 'by')}
    factor = np.array([abroad(str(c), home) for c in CODES])
    pick = inside(area(a, b, pair[6], wide))
    pick = pick[np.isfinite(factor[LAND[pick]]) & (A[pick] != B[pick]) & ~np.isin(pick, BARRED)]
    if len(pick) < 5:
        return None
    ids, inv = np.unique(np.concatenate([A[pick], B[pick]]), return_inverse=True)
    u, v = inv[:len(pick)], inv[len(pick):]
    k = len(ids)
    at = np.zeros((k, 2))
    at[u], at[v] = XY[FROM[pick]], XY[FROM[pick] + SIZE[pick] - 1]
    times = factor[LAND[pick]].astype('f4')
    far = np.flatnonzero(times > 1)
    middle = shapely.points(np.asarray(XY[FROM[pick[far]] + SIZE[pick[far]] // 2], 'f8'))
    times[far[np.any([shapely.dwithin(outlines()[c], middle, BORDER) for c in home], axis=0)]] = 1
    cost = MIN[pick] * (1 + (UNPAVED - 1) * ROUGH[pick]) * times + KM[pick] / MILE / 10
    # Some roads end at the same point under different numbers (the highway to Milford Sound in Te Anau): they are joined there.
    order = np.lexsort((at[:, 1], at[:, 0]))
    same = np.flatnonzero((np.diff(at[order], axis=0) == 0).all(1))
    one, two = order[same], order[same + 1]
    # A short car ferry that carries the highway on is a road too: from the main road nearest to one quay to the one nearest to the other.
    w, s, e, n = at[:, 0].min(), at[:, 1].min(), at[:, 0].max(), at[:, 1].max()
    boats = [x for x in BOATS if all(w < q[0] < e and s < q[1] < n for q in (x['a'], x['b']))]
    flat = np.array([np.cos(np.radians((s + n) / 2)), 1]) * 111.2
    gap, quay = cKDTree(at * flat).query(np.array([q for x in boats for q in (x['a'], x['b'])]).reshape(-1, 2) * flat)
    near = (gap.reshape(-1, 2) < 1.5).all(1)
    boats, quay = [x for x, y in zip(boats, near) if y], quay.reshape(-1, 2)[near]
    one, two = np.append(one, quay[:, 0]), np.append(two, quay[:, 1])
    free = np.concatenate([np.zeros(len(same)), [x['min'] for x in boats]])
    _, group = connected_components(coo_matrix((np.ones(len(u) + len(one)), (np.append(u, one), np.append(v, two))), shape=(k, k)), directed=False)
    gaps = [np.hypot(*((at - p) * [np.cos(np.radians(p[1])), 1]).T) * 111.2 for p in pins]
    both = np.intersect1d(*(np.unique(group[g < 40]) for g in gaps))
    if not len(both):
        return None
    main = group == both[np.bincount(group[u], KM[pick], minlength=group.max() + 1)[both].argmax()]
    doors = []
    for g in gaps:
        near = np.flatnonzero(main & (g < g[main].min() + 1.5))
        doors.append((near, g[near]))
    U = np.concatenate([u, one, np.full(len(doors[0][0]), k), np.full(len(doors[1][0]), k + 1)])
    V = np.concatenate([v, two, doors[0][0], doors[1][0]])
    W = np.concatenate([cost, free, doors[0][1] * 3, doors[1][1] * 3]) + 1e-6
    lo, hi = np.minimum(U, V), np.maximum(U, V)
    order = np.lexsort((W, hi, lo))
    best = order[np.concatenate([[True], (np.diff(lo[order]) != 0) | (np.diff(hi[order]) != 0)])]
    dist, before = dijkstra(coo_matrix((W[best], (lo[best], hi[best])), shape=(k + 2, k + 2)).tocsr(), directed=False, indices=k, return_predecessors=True)
    if not np.isfinite(dist[k + 1]):
        return None
    nodes = [k + 1]
    while nodes[-1] != k:
        nodes.append(int(before[nodes[-1]]))
    nodes = np.array(nodes[::-1])
    key, wanted = lo[best].astype('i8') * (k + 2) + hi[best], np.minimum(nodes[1:-2], nodes[2:-1]).astype('i8') * (k + 2) + np.maximum(nodes[1:-2], nodes[2:-1])
    used, starts = best[np.searchsorted(key, wanted)], nodes[1:-2]  # best is in the order of the keys
    line, aboard = [pins[:1]], []
    for i, start in zip(used, starts):
        if i < len(pick):
            xy = XY[FROM[pick[i]]:FROM[pick[i]] + SIZE[pick[i]]]
            line.append(xy if start == u[i] else xy[::-1])
        elif i >= len(pick) + len(same):  # the rest are only joints
            aboard.append(boats[i - len(pick) - len(same)])
    e = pick[used[used < len(pick)]]
    off = [g[i] for g, i in zip(gaps, (nodes[1], nodes[-2]))]
    more = sum(g for g in off if g > 0.5) * 1.24
    codes = CODES[LAND[e]]
    middle = shapely.points(np.asarray(XY[FROM[e] + SIZE[e] // 2], 'f8'))
    for c in home:  # roads beside the border: see BORDER
        codes[~np.isin(codes, list(home)) & shapely.dwithin(outlines()[c], middle, BORDER)] = c
    lands = []
    for c, d in zip(codes, KM[e] / MILE):
        if lands and lands[-1][0] == c:
            lands[-1][1] += float(d)
        else:
            lands.append([str(c), float(d)])
    return {'cost': float(dist[k + 1]), 'miles': float(KM[e].sum() + more + sum(x['km'] for x in aboard)) / MILE, 'minutes': float(MIN[e].sum() + more / 40 * 60 + sum(x['min'] for x in aboard)), 'boats': [x['name'] for x in aboard], 'rough': float((KM[e] * ROUGH[e]).sum()) / MILE, 'fast': float((KM[e] * FAST[e]).sum()) / MILE, 'off': [round(float(g), 1) for g in off],
            'lands': lands, 'edges': e, 'line': np.vstack([*line, pins[1:]])}


def traces(more=False):
    with Pool(1) as pool:  # on its own, so that its memory is free again
        pool.apply(load)
    had = pickle.load(open(f'{OUT}/../near_found.pickle', 'rb')) if more else {}
    todo = sorted((i for i in range(len(PAIRS)) if tuple(PAIRS[i][:2]) not in had), key=lambda i: -PAIRS[i][2])
    outlines()  # before the workers start, so that they share them
    with Pool(4, share, maxtasksperchild=80) as pool:
        out = [had.get(tuple(p[:2])) for p in PAIRS]
        for done, (i, r) in enumerate(zip(todo, pool.imap(trace, [PAIRS[i] for i in todo], chunksize=1))):
            out[i] = r
            if done % 250 == 0:
                src.say(done, 'of', len(todo))
    pickle.dump({tuple(p[:2]): r for p, r in zip(PAIRS, out)}, open(f'{OUT}/../near_found.pickle', 'wb'))
    src.say('found', sum(r is not None for r in out), 'of', len(out))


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


def tidy(lands):
    """Miles in each country in driving order. Under a mile across a border is the outline being coarse, unless it is where the drive starts or ends."""
    out = []
    for i, (code, d) in enumerate(lands):
        if out and d < 1 and 0 < i < len(lands) - 1:
            out[-1][1] += d
        elif out and out[-1][0] == code:
            out[-1][1] += d
        else:
            out.append([code, d])
    return out[0][0] if len(out) == 1 else ' '.join(f'{c}{d:.1f}' for c, d in out)


# Two corridors go by a ferry or a car train, which no road shows; tools/road_times.py sets their hours.
BY_HAND = {tuple(sorted(k.split('|'))) for k in rt.SET}


def choose():
    """The pairs whose way on the page is wrong: a tenth and ten minutes or more slower than need be, or quicker than any road allows, or a
    guess. Those that take a car ferry come along even when they are right, because the page can only name the ferry of a road from here."""
    found = pickle.load(open(f'{OUT}/../near_found.pickle', 'rb'))
    roads, lands, boats, fast, count = [], [], {}, '', collections.Counter()
    part = lambda r: chr(48 + round(50 * min(1, r['fast'] / r['miles']))) if r else '0'  # how much of it is motorway, in fiftieths, for the tolls
    for a, b, _, miles, minutes, kind, *_ in PAIRS:
        r = found.get((a, b))
        if not r or tuple(sorted((a, b))) in BY_HAND:
            count[kind if r else 'no way found'] += 1
            continue
        gap = minutes - r['minutes']
        # The places a corridor names were set by hand, some miles off the road: they may shorten its drive but not lengthen it.
        wrong = '' if kind == 'corridor' and gap < 0 else 'a guess' if kind == 'none' else 'too slow' if gap >= 10 and minutes > 1.1 * r['minutes'] else 'too quick' if gap <= -10 and minutes < r['minutes'] / 1.1 else ''
        if not wrong and r['boats']:
            wrong = 'right, by a ferry nobody named'
        count[(wrong or 'right') + (', a corridor' if kind == 'corridor' else '')] += 1
        if wrong:
            line = shapely.get_coordinates(shapely.LineString(r['line']).simplify(0.004))
            roads.append(f"{a} {b} {r['miles']:.1f} {r['minutes']:.0f} - - {encode(line)}")
            lands.append(tidy(r['lands']))
            fast += part(r)
            if r['boats']:
                boats[len(roads) - 1] = ', '.join(r['boats'])
    gaps = [tuple(row.split(' ', 2)[:2]) for row in json.load(open(f'{rt.HERE}/data/gap_roads.json'))['roads']]
    json.dump({'checked': '2026-12-26', 'source': f'Overture Maps {src.RELEASE}, © OpenStreetMap contributors (ODbL)', 'pairs': len(PAIRS), 'lands': lands, 'boats': boats, 'fast': fast, 'gaps': ''.join(part(found.get((a, b)) or found.get((b, a))) for a, b in gaps), 'roads': roads}, open(f'{rt.HERE}/data/near_roads.json', 'w'), ensure_ascii=False, indent=0)
    src.say(dict(count))


if __name__ == '__main__':
    if WHAT[0] == 'fetch':
        fetch(*(int(n) for n in WHAT[1].split('/')), len(WHAT) > 2)
    else:
        if WHAT[0] == 'trace':
            traces(len(WHAT) > 1)
        choose()
