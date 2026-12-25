#!/usr/bin/env python3
"""Trace the roads between stops in China, Japan, Korea and Taiwan from OpenStreetMap roads.

  python3 -I tools/east_roads_fetch.py <python packages> <admin1 folder> <parts folder>
  node tools/road_pairs.mjs <folder>
  python3 -I tools/east_roads.py <python packages: numpy scipy shapely> <parts folder> <folder>/east.json <out.json> [JP,KR,TW,CN]

Natural Earth's 1:10m road map, which tools/road_lines.py uses for the rest of the world, misses many roads here
(the Seto bridges, the Xueshan tunnel, most of eastern Hokkaido), so neighbours came out two to five times too far
apart. This one works on the real junctions of the Overture Maps transportation data (© OpenStreetMap contributors,
ODbL), and gives each stretch a driving time: free-flow speeds by country and class, less on winding roads, plus a few
seconds for each crossing. Writes rows like those of road_lines.json, with the country and the road number filled in.
"""
import json, glob, pickle, sys, time
sys.path[:0] = sys.argv[1].split(':')
import numpy as np
import shapely
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components, dijkstra

PARTS, PAIRS, OUT = sys.argv[2], json.load(open(sys.argv[3])), sys.argv[4]
STOPS = PAIRS['stops']
# Japan's expressways by name, for the stretches (two in five) that OpenStreetMap has in no numbered route. The numbers are the
# ministry's, https://www.mlit.go.jp/road/sign/numbering/list/index.html, read on 2026-12-25. Where a name has more than one
# number, the first whose test (latitude, longitude) holds: they change at Kiyotake, Matsuyama, Kochi, Honbetsu, Okaya and so on.
NAMED = [(name, nr) for nr, names in {
    'E1': '東名高速道路 名神高速道路', 'E1A': '新東名高速道路 新名神高速道路 伊勢湾岸自動車道', 'E2': '山陽自動車道', 'E2A': '中国自動車道 関門自動車道', 'E3': '九州自動車道',
    'E3A': '南九州自動車道', 'E4': '東北自動車道', 'E4A': '八戸自動車道 青森自動車道', 'E5': '道央自動車道', 'E5A': '札樽自動車道', 'E6': '常磐自動車道 仙台東部道路 仙台北部道路',
    'E7': '日本海東北自動車道', 'E8': '北陸自動車道', 'E9': '京都縦貫自動車道 山陰自動車道', 'E10': '宮崎自動車道', 'E11': '高松自動車道', 'E13': '東北中央自動車道',
    'E14': '京葉道路 館山自動車道 富津館山道路', 'E16': '横浜横須賀道路', 'E17': '関越自動車道', 'E18': '上信越自動車道', 'E19': '長野自動車道', 'E23': '東名阪自動車道 伊勢自動車道',
    'E24': '京奈和自動車道', 'E25': '名阪国道 西名阪自動車道', 'E26': '近畿自動車道', 'E27': '舞鶴若狭自動車道 Maizuru-Wakasa', 'E28': '神戸淡路鳴門自動車道', 'E29': '播磨自動車道 鳥取自動車道',
    'E30': '瀬戸中央自動車道', 'E31': '広島呉道路', 'E34': '大分自動車道 長崎自動車道 ながさき出島道路', 'E35': '西九州自動車道', 'E41': '東海北陸自動車道 能越自動車道', 'E42': '紀勢自動車道',
    'E45': '三陸沿岸道路 Sanriku', 'E46': '釜石自動車道', 'E48': '仙台南部道路 山形自動車道', 'E49': '磐越自動車道', 'E50': '北関東自動車道 東水戸道路 常陸那珂有料道路', 'E51': '東関東自動車道',
    'E52': '中部横断自動車道', 'E54': '尾道自動車道 松江自動車道', 'E55': '高知東部自動車道 阿南安芸自動車道', 'E58': '沖縄自動車道 那覇空港自動車道', 'E61': '十勝オホーツク自動車道', 'E65': '新空港自動車道', 'E67': '中部縦貫自動車道',
    'E68': '東富士五湖道路', 'E69': '三遠南信自動車道', 'E70': '伊豆縦貫自動車道', 'E72': '北近畿豊岡自動車道', 'E73': '岡山自動車道 米子自動車道 Yonago', 'E74': '広島自動車道 浜田自動車道',
    'E75': '東広島呉自動車道', 'E76': '西瀬戸自動車道 瀬戸内しまなみ海道 尾道福山自動車道 今治小松自動車道', 'E77': '九州中央自動車道', 'E81': '日光宇都宮道路', 'E82': '千葉東金道路', 'E83': '第三京浜道路',
    'E84': '西湘バイパス 新湘南バイパス', 'E85': '小田原厚木道路', 'E88': '京滋バイパス', 'E89': '第二京阪道路', 'E91': '南阪奈道路 南阪奈有料道路', 'E92': '第二阪奈', 'E93': '第二神明道路', 'E95': '播但連絡道路',
    'E96': '長崎バイパス', 'C2': '名古屋第二環状自動車道', 'C3': '東京外環自動車道 東海環状自動車道', 'C4': '首都圏中央連絡自動車道', 'CA': '東京湾アクアライン'}.items() for name in names.split()] + [
    ('東九州自動車道', (('E78', lambda lat, lon: lat < 31.86), ('E10', lambda *_: True))),
    ('松山自動車道', (('E56', lambda lat, lon: lon < 132.81), ('E11', lambda *_: True))),
    ('四国縦貫自動車道', (('E56', lambda lat, lon: lon < 132.81), ('E11', lambda lat, lon: lon < 133.55), ('E32', lambda *_: True))),
    ('高知自動車道', (('E56', lambda lat, lon: lon < 133.565 and lat < 33.62), ('E32', lambda *_: True))),
    ('徳島自動車道', (('E11', lambda lat, lon: lat > 34.11 and lon > 134.53), ('E32', lambda *_: True))),
    ('道東自動車道', (('E61', lambda lat, lon: lat > 43.08 and lon < 143.62), ('E38', lambda *_: True))),
    ('Doto Expressway', (('E38', lambda *_: True),)),
    ('阪和自動車道', (('E42', lambda lat, lon: lat < 34.26), ('E26', lambda *_: True))),
    ('秋田自動車道', (('E7', lambda lat, lon: lat > 39.67), ('E46', lambda *_: True))),
    ('中央自動車道', (('E19', lambda lat, lon: lon < 138.05 and lat < 36.08), ('E68', lambda lat, lon: lat < 35.598 and 138.75 < lon < 138.94), ('E20', lambda *_: True)))]
CLASSES = ('motorway', 'trunk', 'primary', 'secondary', 'tertiary')
LANDS = ('CN', 'HK', 'MO', 'JP', 'KR', 'TW')
GROUPS = [g for g in (('JP',), ('KR',), ('TW',), ('CN', 'HK', 'MO')) if len(sys.argv) < 6 or g[0] in sys.argv[5].split(',')]
# km/h on an open, straight stretch, in the order of CLASSES; checked against known drives (README)
SPEED = {'CN': (100, 72, 64, 54, 42), 'HK': (75, 60, 45, 40, 35), 'MO': (60, 50, 40, 35, 30),
         'JP': (84, 56, 50, 46, 38), 'KR': (95, 76, 62, 54, 42), 'TW': (92, 68, 60, 50, 38)}
WINDING = 560      # degrees of turning in a km that double the time (Puli to Dayuling 1.9 h, Shimanto to Ashizuri 2 h)
CROSSING = 5       # seconds for each junction with another main road, motorways apart
SMALL_NEAR = 0.4   # degrees: tertiary roads count only this near to a stop
LIKED = 0.1        # a road many ways use may cost this much less, so that near-equal ways share one line
LONGER = (1.05, 5)  # but no way is more than this times, plus this many miles, longer than the quickest one
# Open for only a few hours a day, so no way leads over it: 台8 through the Taroko gorge, let through five times a day since the
# earthquake of 2024 (https://cna.com.tw/news/aloc/202609010266.aspx). South, north, west, east.
SHUT = {'TW:8': (24.1, 24.3, 121.48, 121.6)}
TOLERANCE = 0.0035  # degrees, about 350 m
MILE = 1.609344
START = time.time()


def say(*what):
    print(f'{time.time() - START:5.0f}s', *what, flush=True)


def load(lands):
    """The roads of these lands as flat arrays: vertices, and connectors on them."""
    cells = {(int(np.floor(s['lat'] / SMALL_NEAR)) + i, int(np.floor(s['lon'] / SMALL_NEAR)) + j) for s in STOPS.values() if s['c'] in lands for i in (-1, 0, 1) for j in (-1, 0, 1)}
    xy, at, cls, land, link, ref, con, frac, seg, refs, n = [], [0], [], [], [], [], [], [], [], {'': 0}, 0
    for f in sorted(glob.glob(f'{PARTS}/*.pickle')):
        for c, l, where, pts, cons, routes in pickle.load(open(f, 'rb')):
            if where not in lands or c == 'tertiary' and (int(np.floor(pts[0, 1] / SMALL_NEAR)), int(np.floor(pts[0, 0] / SMALL_NEAR))) not in cells or len(cons) < 2:
                continue
            xy.append(pts); at.append(at[-1] + len(pts))
            cls.append(CLASSES.index(c)); land.append(LANDS.index(where)); link.append(l)
            name = '' if l else number(where, routes, pts[0])
            ref.append(refs.setdefault(name, len(refs)))
            for i, a in cons:
                con.append(int(i[:8] + i[9:13] + i[14:18], 16)); frac.append(a); seg.append(n)
            n += 1
    return {'xy': np.vstack(xy), 'at': np.array(at), 'cls': np.array(cls, np.int8), 'land': np.array(land, np.int8), 'link': np.array(link, bool), 'ref': np.array(ref, np.int32),
            'con': np.array(con, np.uint64), 'frac': np.array(frac), 'seg': np.array(seg, np.int64), 'refs': list(refs)}


def number(land, routes, at):
    """The road number to show, or nothing: expressways first, then national roads, then those of a province or prefecture."""
    best = (9, '')
    for net, ref in routes:
        r = ref.split(';')[0].strip()
        if not r or ' ' in r:
            continue
        if land == 'CN':
            rank = 0 if 'expressway' in net or net == '桂高速' else 1 if net == 'CN:national' else 2 if r[0] == 'S' and r[1:].isdigit() else 9
            name = r
            if r[0] not in 'GS' or not r[1:].isdigit():
                rank = 9
        elif land == 'JP':
            rank, name = (0, r) if r[0] in 'EC' and r[1:2].isdigit() else (1, 'JP:' + r) if net == 'JP:national' and r.isdigit() else (9, '')
        elif land == 'KR':
            rank, name = (0, 'KR:E' + r) if net == 'KR:expressway' and r.isdigit() else (1, 'KR:' + r) if net == 'KR:national' and r.isdigit() else (9, '')
        elif land == 'TW':
            rank, name = (0, 'TW:F' + r) if net == 'TW:freeway' else (1, 'TW:' + r) if net in ('TW:provincial', 'TW:provincial:expressway') else (9, '')
        else:
            rank, name = 9, ''
        best = min(best, (rank, name))
    title = dict(routes).get('name', '')
    if land == 'JP' and (best[0] > 0 or title.startswith('秋田自動車道')):  # OpenStreetMap has one route for both numbers of the Akita Expressway
        for start, nr in NAMED:
            if title.startswith(start):
                return nr if isinstance(nr, str) else next(n for n, here in nr if here(at[1], at[0]))
    return best[1] if best[0] < 9 else ''


class Graph:
    def __init__(self, lands):
        d = load(lands)
        say(lands, len(d['cls']), 'roads,', len(d['xy']), 'points')
        xy, at = d['xy'], d['at']
        k = np.cos(np.radians(xy[:, 1]))
        step = np.zeros(len(xy))
        dx, dy = np.diff(xy[:, 0]) * k[1:], np.diff(xy[:, 1])
        step[1:] = np.hypot(dx, dy) * 111.195  # km
        first = np.zeros(len(xy), bool)
        first[at[:-1]] = True
        step[first] = 0
        run = np.cumsum(step)
        way = np.degrees(np.arctan2(dy, dx))
        turn = np.zeros(len(xy))
        bend = np.abs((way[1:] - way[:-1] + 180) % 360 - 180)
        turn[1:-1] = np.where(first[1:-1] | first[2:], 0, bend)
        turns = np.cumsum(turn)
        # every connector sits on a vertex of its road
        order = np.lexsort((d['frac'], d['seg']))
        con, frac, seg = d['con'][order], d['frac'][order], d['seg'][order]
        a, b = at[seg], at[seg + 1] - 1
        goal = run[a] + frac * (run[b] - run[a])
        v = np.clip(np.searchsorted(run, goal), a, b)
        v = np.where((v > a) & (np.abs(run[np.maximum(v - 1, 0)] - goal) < np.abs(run[v] - goal)), v - 1, v)
        v = np.where(frac <= 0, a, np.where(frac >= 1, b, v))
        ids, idx, count = np.unique(con, return_inverse=True, return_counts=True)
        keep = (count[idx] > 1) | (frac <= 0) | (frac >= 1)
        idx, seg, v = idx[keep], seg[keep], v[keep]
        same = np.flatnonzero(seg[1:] == seg[:-1])  # two junctions a few steps apart may share a vertex: a stretch of no length joins them
        say(int((v[1:] == v[:-1])[same].sum()), 'stretches of no length')
        self.xy = xy
        self.a, self.b, self.s, self.e = idx[same], idx[same + 1], v[same], v[same + 1] + 1
        owner = seg[same]
        self.cls, self.land, self.link, self.ref, self.refs = d['cls'][owner], d['land'][owner], d['link'][owner], d['ref'][owner], d['refs']
        self.km = run[self.e - 1] - run[self.s]
        used, back = np.unique(np.concatenate([self.a, self.b]), return_inverse=True)
        self.a, self.b = back[:len(self.a)], back[len(self.a):]
        self.n = len(used)
        self.node = np.zeros((self.n, 2))
        self.node[self.a], self.node[self.b] = xy[self.s], xy[self.e - 1]
        bends = np.maximum(turns[self.e - 1] - turns[self.s], 0) / np.maximum(self.km, 0.05)
        speed = np.array([SPEED[l] for l in LANDS])[self.land, self.cls] * np.where(self.link, 0.6, 1)
        slow = np.where(self.cls == 0, 1, 1 + np.minimum(bends / WINDING, 1.4))
        busy = np.bincount(np.concatenate([self.a, self.b]), minlength=self.n) > 2
        self.min = self.km / speed * slow * 60 + np.where(self.cls == 0, 0, (busy[self.a] * 0.5 + busy[self.b] * 0.5) * CROSSING / 60)
        for road, (south, north, west, east) in SHUT.items():
            if road in self.refs:
                lon, lat = self.node[self.a].T
                self.min[(self.ref == self.refs.index(road)) & (lat > south) & (lat < north) & (lon > west) & (lon < east)] += 600
        say(len(self.a), 'stretches,', self.n, 'junctions')

    def graph(self, cost, only=None):
        """The cheapest stretch between each two junctions, and which one that is."""
        e = np.arange(len(self.a)) if only is None else only
        lo, hi = np.minimum(self.a[e], self.b[e]), np.maximum(self.a[e], self.b[e])
        c = cost[e]
        order = np.lexsort((c, hi, lo))
        order = order[lo[order] != hi[order]]
        first = np.ones(len(order), bool)
        first[1:] = (lo[order][1:] != lo[order][:-1]) | (hi[order][1:] != hi[order][:-1])
        best = order[first]
        return coo_matrix((c[best] + 1e-9, (lo[best], hi[best])), shape=(self.n, self.n)).tocsr(), (lo[best].astype(np.int64) * self.n + hi[best], e[best])

    def doors(self, stops):
        """The junction of an ordinary road nearest to each stop, on a road map of some size."""
        g, _ = self.graph(self.km)
        _, group = connected_components(g, directed=False)
        size = np.bincount(group[self.a], self.km)
        size = np.pad(size, (0, group.max() + 1 - len(size)))
        plain = np.zeros(self.n, bool)
        plain[self.a[(self.cls > 0) & ~self.link]] = plain[self.b[(self.cls > 0) & ~self.link]] = True
        good = np.flatnonzero(plain & (size[group] >= 100))
        tree = shapely.STRtree(shapely.points(self.node[good]))
        self.door, self.off = {}, {}
        for sid, s in stops.items():
            lat, lon = s.get('door') or (s['lat'], s['lon'])
            i, _ = tree.query_nearest(shapely.points(lon, lat), return_distance=True)
            j = int(good[i[0]])
            self.door[sid] = j
            self.off[sid] = float(np.hypot((self.node[j, 0] - lon) * np.cos(np.radians(lat)), self.node[j, 1] - lat) * 111.195 / MILE)
        self.group = group


def trail(before, start, end):
    path = [end]
    while path[-1] != start:
        step = before[path[-1]]
        if step < 0:
            return None
        path.append(int(step))
    return path[::-1]


def pieces(key, n, path):
    keys, edges = key
    p = np.array(path)
    lo, hi = np.minimum(p[:-1], p[1:]).astype(np.int64), np.maximum(p[:-1], p[1:])
    return edges[np.searchsorted(keys, lo * n + hi)]


def line(net, path, used):
    """The points along a path."""
    out = [net.node[path[0]][None]]
    for x, e in zip(path, used):
        part = net.xy[net.s[e]:net.e[e]]
        out.append(part[1:] if net.a[e] == x else part[::-1][1:])
    return np.vstack(out)


def corridor(net, c):
    """The quickest way that keeps to the towns a preset corridor passes."""
    a, b = c['k'].split('|')
    guide = shapely.LineString([(lon, lat) for lat, lon in c['pts']])
    w, s, e, n = guide.bounds
    mid = net.xy[(net.s + net.e) // 2]
    near = np.flatnonzero((mid[:, 0] > w - 1.5) & (mid[:, 0] < e + 1.5) & (mid[:, 1] > s - 1.5) & (mid[:, 1] < n + 1.5) & (np.array(STOPS[a]['c'] != 'CN' or STOPS[b]['c'] != 'CN') | (net.land == LANDS.index('CN'))))
    away = shapely.distance(guide, shapely.points(mid[near])) * 60  # about miles
    tries = []
    for hold in (0, 0.1, 0.3, 1):  # held to the guide line more and more tightly
        cost = net.min.copy()
        cost[near] *= 1 + hold * np.minimum(np.maximum(away - 3, 0) / 8, 6)
        g, key = net.graph(cost, near)
        _, before = dijkstra(g, directed=False, indices=net.door[a], return_predecessors=True)
        path = trail(before, net.door[a], net.door[b])
        if not path:
            continue
        used = pieces(key, net.n, path)
        xy = line(net, path, used)
        tries.append({'xy': xy, 'miles': net.km[used].sum() / MILE, 'min': net.min[used].sum(),
                      'gap': max(shapely.distance(shapely.LineString(xy), shapely.points(lon, lat)) * 60 for lat, lon in c['pts'])})
    if not tries:
        return None
    # The quickest that passes its towns within a few miles, or on the ring of a big Chinese city; not at the price of a long way round.
    fair, close = [t for t in tries if t['min'] <= tries[0]['min'] * 1.3 + 15], 18 if STOPS[a]['c'] == STOPS[b]['c'] == 'CN' else 12
    return next((t for t in fair if t['gap'] <= close), min(fair, key=lambda t: t['gap']))


def encode(points):
    out, last = [], [0, 0]
    for lon, lat in points:
        for axis, value in enumerate((round(float(lat) * 1e4), round(float(lon) * 1e4))):
            d = value - last[axis]
            last[axis] = value
            d = ~(d << 1) if d < 0 else d << 1
            while d >= 0x20:
                out.append(chr((0x20 | (d & 0x1f)) + 63)); d >>= 5
            out.append(chr(d + 63))
    return ''.join(out)


def short(x, most=10):
    """One decimal, for minutes only below ten: enough that the rounding of many short stretches does not add up."""
    return f'{x:.1f}'.removesuffix('.0') if x < most else f'{x:.0f}'


def thin(xy):
    return np.array(shapely.LineString(np.round(xy, 4)).simplify(TOLERANCE).coords)


def paths(net, cost, wanted, only=None, most=None):
    """The stretches used by the quickest ways between the wanted pairs, and how many pairs use each; no way longer than `most` miles.
    A drive inside mainland China may not cut through Hong Kong or Macau."""
    count, plain, lost = np.zeros(len(net.a), np.int32), {}, []
    only = np.arange(len(net.a)) if only is None else only
    for mainland, starts in wanted.items():
        some = only[net.land[only] == LANDS.index('CN')] if mainland else only
        if not len(some):
            continue
        g, key = net.graph(cost, some)
        for a, ends in starts.items():
            limit = max(d for _, d in ends) * 5 + 240  # minutes; no detour is worse than that
            far, before = dijkstra(g, directed=False, indices=net.door[a], return_predecessors=True, limit=limit)
            for b, _ in ends:
                if not np.isfinite(far[net.door[b]]):
                    lost.append(f'{a}|{b}'); continue
                path = trail(before, net.door[a], net.door[b])
                if len(path) < 2:
                    continue
                used = pieces(key, net.n, path)
                miles = net.km[used].sum() / MILE
                if most and miles > most[a, b]:
                    continue
                count[used] += 1
                plain[a, b] = (miles, net.min[used].sum())
    return count, plain, lost


def spur(net, sid):
    """Miles and minutes from the nearest main road to the pin, over small roads: a quarter longer than straight, at 18 mph."""
    miles = net.off[sid] * 1.25
    return miles, miles / 18 * 60


def contract(net, edges, name):
    """Rows for the file: a bend with nothing else to choose is no junction."""
    doors = {}
    for sid, j in net.door.items():
        doors.setdefault(j, []).append(sid)
    links = {}
    for e in edges:
        a, b = int(net.a[e]), int(net.b[e])
        xy, what = net.xy[net.s[e]:net.e[e]], {net.refs[net.ref[e]]: net.km[e]}
        row = (net.km[e], net.min[e], int(net.land[e]))
        links.setdefault(a, []).append((b, *row, xy, what)); links.setdefault(b, []).append((a, *row, xy[::-1], what))
    for n in list(links):
        if n in doors or len(links[n]) != 2 or links[n][0][3] != links[n][1][3] or n in (links[n][0][0], links[n][1][0]):
            continue
        (a, k1, t1, land, back, x), (b, k2, t2, _, on, y) = links[n]
        if a == b:
            continue
        del links[n]
        xy, what = np.vstack([back[::-1], on[1:]]), {r: x.get(r, 0) + y.get(r, 0) for r in {**x, **y}}
        links[a] = [l for l in links[a] if l[0] != n] + [(b, k1 + k2, t1 + t2, land, xy, what)]
        links[b] = [l for l in links[b] if l[0] != n] + [(a, k1 + k2, t1 + t2, land, xy[::-1], what)]
    label, rows, seen = {}, [], set()
    for j, sids in doors.items():
        if j in links:
            label[j] = sids[0] if net.off[sids[0]] < 0.02 and len(sids) == 1 and not sids[0].startswith('port_') and not STOPS[sids[0]].get('door') else None  # no way leads through a port
    for j in links:
        if not label.get(j):
            label[j] = f'{name}{len(seen)}'; seen.add(j)
    for a, ls in links.items():
        for b, km, t, land, xy, what in ls:
            if a < b:
                road = max(what, key=what.get) or '-'
                rows.append(f"{label[a]} {label[b]} {short(km / MILE, 1e9)} {short(t)} {LANDS[land]} {road.replace(' ', '_')} {encode(thin(xy))}")
    for j, sids in doors.items():  # the last stretch to the pin itself
        if j not in links or label[j] in sids:
            continue
        for sid in sids:
            s = STOPS[sid]
            miles, minutes = spur(net, sid)
            rows.append(f"{sid} {label[j]} {short(max(miles, 0.1), 1e9)} {short(max(1, minutes))} {s['c']} - {encode([(s['lon'], s['lat']), net.node[j]])}")
    return rows


def main():
    rows, corridors, plain, best, off, lost = [], {}, {}, {}, {}, []
    for lands in GROUPS:
        net = Graph(lands)
        stops = {k: s for k, s in STOPS.items() if s['c'] in lands}
        net.doors(stops)
        off.update(net.off)
        say('far from a main road:', sorted(((k, round(v, 1)) for k, v in net.off.items() if v > 2), key=lambda x: -x[1])[:40])
        wanted = {}
        for a, b, d in PAIRS['pairs']:
            if a in stops and b in stops:
                wanted.setdefault(stops[a]['c'] == stops[b]['c'] == 'CN', {}).setdefault(a, []).append((b, d))
        count, quick, miss = paths(net, net.min, wanted)
        lost += miss
        say(sum(len(ends) for starts in wanted.values() for ends in starts.values()), 'pairs, stretches used', int((count > 0).sum()))
        # Two carriageways, or two roads as quick as each other: keep to the one that more ways use.
        cost = net.min
        for _ in range(3):
            some = np.flatnonzero(count)
            liked = cost * (1 - LIKED * np.minimum(1, np.log1p(count) / np.log(60)))
            count, way, _ = paths(net, liked, wanted, some)
        # A tidier map is not worth a long way round: those pairs get a shorter way, along the lines in use where that costs next to nothing.
        most = {k: miles * LONGER[0] + LONGER[1] for k, (miles, _) in quick.items()}
        for like in (0.02, 0.005, 0):
            far = {}
            for a, b in way:
                if way[a, b][0] > most[a, b]:
                    far.setdefault(stops[a]['c'] == stops[b]['c'] == 'CN', {}).setdefault(a, []).append((b, quick[a, b][0]))
            if far:
                say(sum(len(ends) for starts in far.values() for ends in starts.values()), 'pairs go a long way round')
                more, again, _ = paths(net, cost * (1 - like * (count > 0)), far, most=most)
                count += more; way.update(again)
        plain.update({f'{a}|{b}': (round(m, 1), round(t)) for (a, b), (m, t) in way.items()})
        best.update({f'{a}|{b}': (round(m, 1), round(t)) for (a, b), (m, t) in quick.items()})
        some = np.flatnonzero(count)
        got = contract(net, some, 'e' + lands[0].lower())
        rows += got
        say('kept', len(some), 'stretches ->', len(got), 'rows,', sum(map(len, got)) // 1024, 'KB')
        for c in PAIRS['cor']:
            if all(x in stops for x in c['k'].split('|')):
                r = corridor(net, c)
                if not r:
                    say('no way for', c['k']); continue
                ends = c['k'].split('|')
                (m1, t1), (m2, t2) = (spur(net, e) for e in ends)
                miles, minutes = r['miles'] + m1 + m2, r['min'] + t1 + t2
                pins = [np.array([[stops[e]['lon'], stops[e]['lat']]]) for e in ends]
                corridors[c['k']] = f"{miles:.0f} {encode(thin(np.vstack([pins[0], r['xy'], pins[1]])))} {minutes:.0f}"
                say('  ', c['k'], c['hwy'][:40], f"{miles:.0f} mi {minutes / 60:.1f} h, passes within {r['gap']:.0f} mi")
        del net
    if lost:
        say('no way found:', lost)
    source = 'OpenStreetMap roads through the Overture Maps transportation data (© OpenStreetMap contributors, Overture Maps Foundation, ODbL), traced by tools/east_roads.py'
    text = json.dumps({'checked': time.strftime('%Y-%m-%d'), 'source': source, 'corridors': corridors, 'roads': rows}, ensure_ascii=False, indent=0)
    open(OUT, 'w', encoding='utf-8').write(text + '\n')
    json.dump({'plain': plain, 'quickest': best, 'off': off}, open(OUT.replace('.json', '') + '_check.json', 'w'))
    say(OUT, len(text) // 1024, 'KB,', len(rows), 'rows,', len(corridors), 'corridors')


main()
