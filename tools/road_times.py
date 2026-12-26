#!/usr/bin/env python3
"""Work out how long each road of data/road_lines.json really takes, by following it on OpenStreetMap's roads.

  python3 -I tools/road_times.py <python packages: pyarrow requests numpy scipy shapely pyshp> <Natural Earth admin1 folder> <out folder> fetch <part>/<parts>
  python3 -I tools/road_times.py <the same three> match
  python3 -I tools/road_times.py <the same three> fetch <part>/<parts> wide
  python3 -I tools/road_times.py <the same three> match wide      then `write` alone does its last step again

Natural Earth's lines are too coarse to tell a mountain road from a straight one, and it knows neither speed limits nor
surfaces. `fetch` reads the main roads within five kilometres of those lines from the open Overture Maps data
(© OpenStreetMap contributors, Overture Maps Foundation, ODbL), by range requests, and keeps one file per row group in the out
folder, so a broken run can go on where it stopped; several parts may run side by side. `match` finds the way along each line
and writes data/road_times.json: miles and minutes for every road and corridor, in the order of road_lines.json. In empty country
the lines can be ten kilometres from their road, and elsewhere a small road can lie nearer to them than the motorway they stand for: a second
round looks further to the side for the lines that were not found or came out slow.
"""
import concurrent.futures as cf, glob, io, json, os, pickle, sys
from multiprocessing import Pool
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
ADMIN, OUT, WHAT = sys.argv[2], sys.argv[3], sys.argv[4:]
WIDE = WHAT[-1:] == ['wide']  # the second round, for the lines that lie further from their road
del sys.argv[4:]  # the next module would take it for the release to read
import east_roads_fetch as src
import numpy as np
import pyarrow.parquet as pq
import shapefile
import shapely
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import dijkstra
from scipy.spatial import cKDTree

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LINES = json.load(open(f'{HERE}/data/road_lines.json'))
WANT = ['subtype', 'class', 'subclass', 'connectors', 'road_flags', 'access_restrictions', 'speed_limits', 'road_surface', 'geometry']
NEAR = 0.2 if WIDE else 0.05  # degrees to either side of a line that are fetched
REACH = 20 if WIDE else 6  # km to either side in which its road is looked for
MILE = 1.609344


def decode(text):
    pts, i, at = [], 0, [0, 0]
    while i < len(text):
        for k in (0, 1):
            r = s = 0
            while True:
                b = ord(text[i]) - 63
                i += 1
                r |= (b & 31) << s
                s += 5
                if b < 32:
                    break
            at[k] += ~(r >> 1) if r & 1 else r >> 1
        pts.append((at[1] / 1e4, at[0] / 1e4))
    return np.array(pts)


ROADS = [(row.split(' ', 3)[:3], decode(row[row.rindex(' ') + 1:])) for row in LINES['roads']]
GAPS = json.load(open(f'{HERE}/data/gap_roads.json'))['roads']
PORTS = json.load(open(f'{HERE}/data/port_roads.json'))['roads']
CORRIDORS = [([*key.split('|'), text.split(' ')[0]], decode(text.split(' ')[1])) for key, text in LINES['corridors'].items()]
ALL = [xy for _, xy in ROADS + CORRIDORS] + [decode(r[r.rindex(' ') + 1:]) for r in PORTS + GAPS]
BASE, KEEP = f'{OUT}/..', f'{OUT}/../cells'
if WIDE:
    OUT, KEEP = f'{OUT}/../wide', f'{OUT}/../wide_cells'
    again = set(json.load(open(f'{BASE}/again.json')))
    ALL = [xy if i in again else xy[:1] for i, xy in enumerate(ALL)]


def parts(rules, value):
    """What holds for cars at all hours, as (from, to, value) along the segment."""
    out = []
    for r in rules or []:
        w = r.get('when') or {}
        if w.get('during') or w.get('using') or w.get('recognized') or w.get('vehicle') or (w.get('mode') and not {'car', 'motor_vehicle', 'vehicle'} & set(w['mode'])):
            continue
        v = value(r)
        if v:
            out.append((*(r['between'] or (0, 1)), v))
    return out


def limit(r):
    v = r['max_speed']
    return v and round(v['value'] * (MILE if v['unit'] == 'mph' else 1))


def groups(near):
    base = f'https://stac.overturemaps.org/{src.RELEASE}/transportation/segment/'
    get = lambda url: src.again(lambda: src.session().get(url, timeout=60).json())
    with cf.ThreadPoolExecutor(8) as pool:
        items = list(pool.map(lambda l: get(l['href']), [l for l in get(base + 'collection.json')['links'] if l['rel'] == 'item']))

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
        found = list(pool.map(look, [i for i in items if shapely.intersects(near, shapely.box(*i['bbox']))]))
    return [(f, g) for f, boxes in found for g, box in enumerate(boxes) if shapely.intersects(near, shapely.box(*box))]


def fetch(part, of):
    os.makedirs(OUT, exist_ok=True)
    near = shapely.union_all([shapely.LineString(xy).buffer(NEAR) for xy in ALL if len(xy) > 1])
    shapely.prepare(near)
    name = lambda f, g: f"{OUT}/{f['url'].rsplit('/', 1)[1][:10]}_{g}.pickle"
    todo = [x for x in groups(near)[part - 1::of] if not os.path.exists(name(*x))]
    src.say(len(todo), 'row groups to fetch')

    def table(x):
        pf = pq.ParquetFile(src.Remote(x[0]['url'], x[0]['size']), metadata=x[0]['meta'], pre_buffer=True)
        t = pf.read_row_group(x[1], columns=WANT)
        return t.take(np.flatnonzero(np.isin(np.array(t['class'].to_pylist(), object), src.CLASSES) & (np.array(t['subtype'].to_pylist(), object) == 'road')))
    with cf.ThreadPoolExecutor(6) as pool:
        ahead, left = [], iter(todo)  # only a few tables wait at a time, or they would fill the memory
        for done in range(len(todo)):
            while len(ahead) < 10 and (x := next(left, None)):
                ahead.append((x, pool.submit(table, x)))
            x, t = ahead.pop(0)
            t, rows = t.result(), []
            if len(t):
                shapes = shapely.from_wkb(t['geometry'].to_numpy(zero_copy_only=False))
                here = shapely.intersects(near, shapes)
                for row, shape in zip(t.filter(here).select([c for c in WANT if c != 'geometry']).to_pylist(), shapes[here]):
                    if not src.closed(row):
                        rows.append((row['class'], row['subclass'] == 'link', np.round(shapely.get_coordinates(shape), 5).astype('f8'), [(c['connector_id'], c['at']) for c in row['connectors'] or []],
                                     parts(row['speed_limits'], limit), parts(row['road_surface'], lambda r: r['value'])))
            pickle.dump(rows, open(name(*x) + '.part', 'wb'))
            os.replace(name(*x) + '.part', name(*x))
            if done % 50 == 0:
                src.say(done, 'of', len(todo))
    src.say('done')


# ---------------------------------------------------------------- how fast
TYPICAL = np.array([108, 88, 78, 66, 52])  # km/h on an open, straight road of each class where no limit is known
RAMP, GRAVEL = 50, 60
# km/h that bends allow. A road turning d degrees in a km has a radius of 57,300 / d metres, and the speed a car holds in a bend goes with
# the root of the radius. 1150 / root(d) is a sideways pull of 0.18 g; at 300 to 1,000 degrees it gives the 65 to 36 km/h
# that the winding roads of Japan and South Korea were found to have (tools/east_roads.py), and it leaves straight roads to their limit.
BENDS = 1150
CROSSING = 3  # seconds at each junction, but not on a motorway


def speed(E, pace=1.0):
    """km/h on each stretch, for a country whose traffic moves at `pace` times what its limits and road classes promise."""
    cls = E[:, 3].astype(int)
    v = np.where(E[:, 5] > 0, np.minimum(E[:, 5] * 0.95, 125), TYPICAL[cls])
    v = np.where(E[:, 4] > 0, np.minimum(v, RAMP), v) * pace
    # The slower of the two counts, not both: a winding road mostly has a low limit already.
    bend = BENDS / np.sqrt(np.clip(E[:, 7] / np.maximum(E[:, 2], 0.05), 20, 1500))
    v = (v ** -6 + bend ** -6) ** (-1 / 6)
    return 1 / (E[:, 6] / np.minimum(v, GRAVEL) + (1 - E[:, 6]) / v)


def hours(E, busy, pace=1.0):
    return (E[:, 2] / speed(E, pace)).sum() + busy[E[:, 3] > 0].sum() / 2 * CROSSING / 3600


# ---------------------------------------------------------------- following each line on the real roads
CLS = {c: i for i, c in enumerate(src.CLASSES)}
ROUGH = {'unpaved', 'gravel', 'dirt'}


def km(xy):
    a = np.radians(xy)
    p, q = a[:-1], a[1:]
    h = np.sin((q[:, 1] - p[:, 1]) / 2) ** 2 + np.cos(p[:, 1]) * np.cos(q[:, 1]) * np.sin((q[:, 0] - p[:, 0]) / 2) ** 2
    return 12742 * np.arcsin(np.sqrt(h))


def share(rules, s, e):
    """What part of the stretch from s to e, counted along the segment from 0 to 1, each value holds for."""
    return [(max(0, min(e, b) - max(s, a)) / (e - s), v) for a, b, v in rules if min(e, b) > max(s, a)]


def bounds(file):
    rows = pickle.load(open(file, 'rb'))
    if not rows:
        return file, None
    xy = np.concatenate([r[2] for r in rows])
    return file, (*xy.min(0), *xy.max(0))


def cut(joints, long):
    """From crossing to crossing, but no more than five kilometres at a time: in the outback the next one can be a hundred away."""
    for (one, s), (two, e) in zip(joints, joints[1:]):
        if e > s:
            n = int((e - s) * long / 5) + 1
            stops = [one, *((one, two, k) for k in range(1, n)), two]
            for k in range(n):
                yield stops[k], s + (e - s) * k / n, stops[k + 1], s + (e - s) * (k + 1) / n


def edges(files, area):
    """The stretches between crossings: from, to, km, class, link, speed limit (0 if unknown), part unpaved, degrees of turning, middle."""
    shapely.prepare(area)
    node, out, mid = {}, [], []
    for f in files:
        rows = pickle.load(open(f, 'rb'))
        if not rows:
            continue
        box = np.array([[*r[2].min(0), *r[2].max(0)] for r in rows])
        for i in np.flatnonzero(shapely.intersects(area, shapely.box(*box.T))):
            cls, link, xy, joints, limits, surface = rows[i]
            run = np.concatenate([[0], np.cumsum(km(xy))])
            if run[-1] <= 0:
                continue
            way = np.arctan2(*np.diff(xy, axis=0).T)
            turned = np.degrees(np.concatenate([[0, 0], np.cumsum(np.abs((np.diff(way) + np.pi) % (2 * np.pi) - np.pi))]))
            joints = sorted(joints, key=lambda j: j[1])
            for one, s, two, e in cut(joints, run[-1]):
                at = np.array([s, (s + e) / 2, e]) * run[-1]
                bend = np.diff(np.interp(at[::2], run, turned))[0]
                known = share(limits, s, e)
                whole = sum(w for w, _ in known)
                speed = whole / sum(w / v for w, v in known) if whole > 0.5 else 0  # half the way at 40 and half at 80 is 53, not 60
                rough = sum(w for w, v in share(surface, s, e) if v in ROUGH)
                out.append((node.setdefault(one, len(node)), node.setdefault(two, len(node)), at[2] - at[0], CLS[cls], link, speed, min(rough, 1), bend))
                mid.append([[np.interp(d, run, xy[:, 0]), np.interp(d, run, xy[:, 1])] for d in at])
    return np.array(out, float).reshape(-1, 8), np.array(mid, float).reshape(-1, 3, 2), len(node)


def follow(line, E, M, tree, n):
    """The way along one line, as rows of `edges`, with the km from each end of the line to the road, how far off it runs, and the km
    it had to go along the line itself, because there is no road in the data (in empty country the lines can be five kilometres out)."""
    scale = np.array([np.cos(np.radians(line[:, 1].mean())), 1]) * 111.2
    shape = shapely.LineString(line * scale)
    pick = tree.query(shapely.LineString(line).buffer(NEAR * 1.2), predicate='intersects')
    if len(pick) < 1:
        return None
    off = shapely.distance(shape, shapely.points(M[pick, 1] * scale))
    pick, off = pick[off < REACH], off[off < REACH]
    if not len(pick):
        return None
    e = E[pick]
    # The quicker road, with some leave for the one the line stands for: of two side by side people take the motorway.
    cost = e[:, 2] / speed(e) * 60 * (1 + (0.02 if WIDE else 0.1) * np.minimum(off / (REACH / 6), 3) ** 2) + e[:, 2] / MILE / 10
    ids, inv = np.unique(e[:, :2].astype(int), return_inverse=True)
    inv = inv.reshape(-1, 2)
    at = np.zeros((len(ids), 2))
    at[inv[:, 0]], at[inv[:, 1]] = M[pick, 0], M[pick, 2]
    doors, k = [], len(ids)
    for end in (line[0], line[-1]):
        gap = np.hypot(*((at - end) * scale).T)
        for r in (2.5, 6, 14):
            near = np.flatnonzero(gap < r)
            if len(near):
                break
        else:
            return None
        doors.append((near, gap[near]))
    # Across a gap in the data it may follow the line itself, at a price no real way costs. k and k + 1 are the ends, from k + 2 on the line.
    run = np.concatenate([[0], np.cumsum(km(line))])
    spots = np.linspace(0, run[-1], max(2, int(run[-1] / 3) + 1))
    on = np.column_stack([np.interp(spots, run, line[:, 0]), np.interp(spots, run, line[:, 1])])
    gap, near = cKDTree(at * scale).query(on * scale, k=min(3, k), distance_upper_bound=6)
    gap, near = gap.reshape(len(on), -1), near.reshape(len(on), -1)
    a, b = np.nonzero(np.isfinite(gap))
    step = np.arange(len(on) - 1) + k + 2
    parts_ = [(inv[:, 0], inv[:, 1], cost, pick), (np.full(len(doors[0][0]), k), doors[0][0], doors[0][1] * 3 + 1e-6, -1), (np.full(len(doors[1][0]), k + 1), doors[1][0], doors[1][1] * 3 + 1e-6, -1),
              (step, step + 1, np.diff(spots) * 8, -2), (a + k + 2, near[a, b], gap[a, b] * 8 + 2, -2)]
    u, v, w = (np.concatenate([p[i] for p in parts_]) for i in range(3))
    tag = np.concatenate([np.broadcast_to(p[3], len(p[0])) for p in parts_])
    size = k + 2 + len(on)
    place = np.vstack([at, line[[0, -1]], on])
    lo, hi = np.minimum(u, v), np.maximum(u, v)
    order = np.lexsort((w, hi, lo))
    order = order[lo[order] != hi[order]]
    best = order[np.concatenate([[True], (np.diff(lo[order]) != 0) | (np.diff(hi[order]) != 0)])]
    graph = coo_matrix((w[best] + 1e-9, (lo[best], hi[best])), shape=(size, size)).tocsr()
    dist, before = dijkstra(graph, directed=False, indices=k, return_predecessors=True)
    if not np.isfinite(dist[k + 1]):
        return None
    way = [k + 1]
    while way[-1] != k:
        way.append(int(before[way[-1]]))
    edge = {(int(lo[j]), int(hi[j])): int(tag[j]) for j in best}
    steps = [(edge[min(a, b), max(a, b)], a, b) for a, b in zip(way, way[1:])]
    bridged = sum(float(np.hypot(*((place[a] - place[b]) * scale))) for j, a, b in steps if j == -2)
    used = np.array([j for j, _, _ in steps if j >= 0], int)[::-1]
    if not len(used):
        return None
    gaps = [dict(zip(d[0].tolist(), d[1].tolist())).get(x, 0.0) for d, x in zip(doors, (way[-2], way[1]))]
    away = dict(zip(pick.tolist(), off.tolist()))
    busy = np.bincount(E[:, :2].astype(int).ravel(), minlength=n) > 2
    return E[used], busy[E[used, :2].astype(int)].sum(1), gaps, float(np.average([away[j] for j in used.tolist()], weights=E[used, 2])), bridged


def cell(job):
    lines, files, keep = job
    if os.path.exists(keep):
        E, M, n = pickle.load(open(keep, 'rb'))
    else:
        E, M, n = edges(files, shapely.union_all([shapely.LineString(xy).buffer(NEAR * 1.2) for _, xy in lines]))
        pickle.dump((E, M, n), open(keep, 'wb'))
    if not len(E):
        return [(i, None) for i, _ in lines]
    tree = shapely.STRtree(shapely.points(M[:, 1]))
    return [(i, follow(xy, E, M, tree, n)) for i, xy in lines]


def match():
    """Writes matched.pickle: for every line the stretches it runs over, before any speed is set."""
    lines, cells = ALL, {}
    for i, xy in enumerate(lines):
        if len(xy) > 1:
            x, y = xy.mean(0)
            cells.setdefault((x // 6, y // 5), []).append((i, xy))
    os.makedirs(KEEP, exist_ok=True)
    with Pool(4) as pool:
        box = {f: b for f, b in pool.imap_unordered(bounds, sorted(glob.glob(OUT + '/*.pickle')), 40) if b}
        src.say(len(box), 'files,', len(cells), 'cells')
        names, tree = list(box), shapely.STRtree(shapely.box(*np.array(list(box.values())).T))
        jobs = [(ls, [names[j] for j in np.unique(np.concatenate([tree.query(shapely.LineString(xy).buffer(NEAR), predicate='intersects') for _, xy in ls]))], f'{KEEP}/{int(c[0])}_{int(c[1])}.pickle') for c, ls in cells.items()]
        jobs.sort(key=lambda j: -len(j[1]))
        out = [None] * len(lines)
        for k, found in enumerate(pool.imap_unordered(cell, jobs)):
            for i, x in found:
                out[i] = x
            if k % 40 == 0:
                src.say(k, 'of', len(jobs))
    pickle.dump(out, open(f"{BASE}/matched{'_wide' * WIDE}.pickle", 'wb'))
    src.say('followed', sum(x is not None for x in out), 'of', len(lines))


# Corridors that go by a ferry or a car train, which no road shows: miles and hours put together from what is published.
SET = {
    # Hurricane Ridge road 45 minutes (nps.gov/olym), at the Port Townsend ferry 30 to 45 minutes ahead and 30 on board (wsdot.wa.gov), the rest by car
    'olympic|northcascades': (155, 4.9),
    # 110 km in 2 h 15 to Taesch with the car train (holidaystoswitzerland.com, bls.ch: 15 minutes, every half an hour), 12 minutes on the shuttle (zermatt.ch)
    'interlaken|zermatt': (72, 2.75),
}
DAY = 0.95  # the published speeds are those of the emptiest hour of the day


def tell():
    """The country of every line, the miles and minutes along it, and the pace of each country."""
    through = json.load(open(f'{HERE}/data/road_countries.json'))
    scores = json.load(open(f'{HERE}/data/road_speeds.json'))['scores']
    found = pickle.load(open(f'{BASE}/matched.pickle', 'rb'))
    wide = pickle.load(open(f'{BASE}/matched_wide.pickle', 'rb')) if os.path.exists(f'{BASE}/matched_wide.pickle') else [None] * len(found)
    regions = [(r.record['iso_a2'], shapely.geometry.shape(r.shape.__geo_interface__)) for r in shapefile.Reader(f'{ADMIN}/ne_10m_admin_1_states_provinces', encoding='utf-8', encodingErrors='replace').iterShapeRecords()]
    tree = shapely.STRtree([r[1] for r in regions])
    middle = lambda xy: regions[int(tree.nearest(shapely.LineString(xy).interpolate(0.5, normalized=True)))][0]
    most = lambda text: max((float(x[2:] or 1), x[:2]) for x in text.split(' '))[1]
    rows = [r.split(' ', 5) for r in LINES['roads']]
    lines = [xy for _, xy in ROADS + CORRIDORS] + [decode(r[r.rindex(' ') + 1:]) for r in PORTS + GAPS]  # ALL lacks some in the second round
    land = [r[4] if r[4] != '-' else most(c) if c else '-' for r, c in zip(rows, through['roads'].split(','))]
    land = [k if k != '-' else middle(xy) for k, xy in zip(land + ['-'] * len(CORRIDORS) + [r.split(' ', 5)[4] for r in PORTS] + ['-'] * len(GAPS), lines)]
    global ENDS
    ENDS = np.array([km(xy[[0, -1]])[0] / MILE if len(xy) > 1 else 0 for xy in lines])
    names = [who for who, _ in ROADS + CORRIDORS] + [r.split(' ', 3)[:3] for r in PORTS + GAPS]
    miles = np.array([float(n[2]) for n in names])
    long = lambda f: f[0][:, 2].sum() / MILE + f[4] / MILE * 1.1 if f else np.nan
    # A match counts where it is about as long as the line, stays by it, and finds most of the road in the data.
    fits = lambda f, m, most: f is not None and f[3] < most and f[4] / MILE < 0.35 * m + 0.5 and 0.85 * m - 3 < long(f) < 1.5 * m + 3
    good = np.array([fits(f, m, 3) for f, m in zip(found, miles)])
    time = lambda f: hours(*f[:2]) + f[4] / 55
    drawn = [float(r[3]) / 60 for r in rows] + [np.inf] * (len(CORRIDORS) + len(PORTS) + len(GAPS))
    # Much slower than drawn can mean that the line lay beside a small road, with its motorway further off.
    json.dump([i for i, (f, g, m, d) in enumerate(zip(found, good, miles, drawn)) if 3 < m < 1000 and (not g or m > 15 and long(f) > 1.28 * m or m > 12 and time(f) > 1.2 * d)], open(f'{BASE}/again.json', 'w'))
    for i, (f, w, m) in enumerate(zip(found, wide, miles)):
        if fits(w, m, 10) and (not good[i] or time(w) < time(f)):
            found[i], good[i] = w, True
    real = np.array([long(f) for f in found])
    main = {}
    for k, f, g in zip(land, found, good):
        if g:
            big = f[0][:, 3] <= 2
            main.setdefault(k, []).append((f[0][big, 2].sum(), hours(f[0][big], f[1][big])))
    # Where cars between the large cities are slower than the roads promise, everything is. Faster proves nothing: those drives keep to motorways.
    model = {k: sum(d for d, _ in v) / max(sum(h for _, h in v), 1e-9) for k, v in main.items()}
    pace = {k: float(np.clip(scores.get(k, 999) / v if v else 1, 0.6, 1)) * DAY for k, v in model.items()}
    return names, miles, real, good, land, found, pace, model, scores


def write():
    names, miles, real, good, land, found, pace, _, _ = tell()
    h = np.array([hours(f[0], f[1], pace.get(k, DAY)) + f[4] / (55 * pace.get(k, DAY)) if g else np.nan for f, k, g in zip(found, land, good)])
    # A stop away from the road adds the way to it; junctions lie on it.
    for i, (n, f) in enumerate(zip(names, found)):
        if good[i]:
            off = sum(g for who, g in zip(n[:2], f[2]) if not who.isdigit() and not (who[:2] == 'pj' and who[2:].isdigit()) and g > 0.5) * 1.24
            real[i] += off / MILE
            h[i] += off / 40
            real[i] = max(real[i], ENDS[i] + 0.05)  # the ends of a line and of the way found can be a street apart
    # The rest go as fast, and wind as much, as the roads of their country that were followed.
    mph, wind = {}, {}
    for k in set(land):
        i = [i for i, x in enumerate(land) if x == k and good[i]]
        mph[k], wind[k] = (real[i].sum() / h[i].sum(), real[i].sum() / miles[i].sum()) if real[i].sum() > 50 else (45 * pace.get(k, DAY), 1.05)
    text = [f'{real[i]:.1f} {h[i] * 60:.0f}' if good[i] else f'{miles[i] * wind[land[i]]:.1f} {miles[i] * wind[land[i]] / mph[land[i]] * 60:.0f}' for i in range(len(names))]
    a, b, c = np.cumsum([len(ROADS), len(CORRIDORS), len(PORTS)])
    share = real[good].sum() / (real[good].sum() + miles[~good].sum())
    json.dump({'checked': '2026-12-26', 'source': f'Overture Maps {src.RELEASE}, © OpenStreetMap contributors (ODbL)', 'followed': round(float(share), 3),
               'mph': {k: round(v) for k, v in sorted(mph.items())}, 'set': {k: f'{d} {round(x * 60)}' for k, (d, x) in SET.items()},
               'corridors': dict(zip(LINES['corridors'], text[a:b])), 'ports': text[b:c], 'gaps': text[c:], 'roads': text[:a]}, open(f'{HERE}/data/road_times.json', 'w'), ensure_ascii=False, indent=0)
    src.say(f'{good.sum()} of {len(names)} followed, {share:.1%} of the miles')


if __name__ == '__main__':
    if WHAT[0] == 'fetch':
        fetch(*(int(n) for n in WHAT[1].split('/')))
    elif WHAT[0] == 'match':
        match()
        write()
    elif WHAT[0] == 'write':
        write()
