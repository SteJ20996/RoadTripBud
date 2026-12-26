#!/usr/bin/env python3
"""Trace the roads between stops, so that routes follow real highways.

  python3 -I tools/road_lines.py <python packages> <Natural Earth folder> <pairs.json> [out]

Reads the Natural Earth 1:10m roads (public domain): na/ne_10m_roads_north_america for the US, Canada and
Mexico, world/ne_10m_roads for the rest, and admin1/ne_10m_admin_1_states_provinces for the areas no route may use. Writes one line for each preset corridor, plus the network of roads
that the quickest ways between all other stops use. The corridors in the original data are not touched.
"""
import json, re, sys, time
sys.path.insert(0, sys.argv[1])
import numpy as np
import shapefile
import shapely
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components, dijkstra

FOLDER, PAIRS = sys.argv[2], json.load(open(sys.argv[3]))
OUT = sys.argv[4] if len(sys.argv) > 4 else 'data/road_lines.json'
STOPS, IDS = PAIRS['stops'], list(PAIRS['stops'])
SPEED = {'Freeway': 68, 'Tollway': 68, 'Primary': 55, 'Secondary': 47, 'Other Paved': 40, 'Paved': 40, 'Unpaved': 20,
         'Major Highway': 55, 'Beltway': 55, 'Bypass': 50, 'Secondary Highway': 45, 'Road': 35, 'Unknown': 35, 'Track': 15}
ABROAD = 5       # a road in a third country counts as this many times longer
GAP = 0.012      # degrees: a loose road end this near another road is joined to it
TOLERANCE = 0.004  # degrees, about 400 m
START = time.time()


def say(*what):
    print(f'{time.time() - START:5.0f}s', *what, flush=True)


def miles(a, b):
    a, b = np.radians(a), np.radians(b)
    h = np.sin((b[..., 1] - a[..., 1]) / 2) ** 2 + np.cos(a[..., 1]) * np.cos(b[..., 1]) * np.sin((b[..., 0] - a[..., 0]) / 2) ** 2
    return 7917.5 * np.arcsin(np.sqrt(np.minimum(1, h)))


def local(what):
    """Main roads count everywhere; small ones only close to a stop."""
    return what[0] > 40 or what[1] == ''


# Where the UK Foreign Office advises against all travel, or against all but essential travel, no route may go
# (GOV.UK foreign travel advice, read in December 2026). Western Ukraine is the one such area with stops in it.
AVOID_REGIONS = {
    'IN-JK': 'India: the Union Territory of Jammu and Kashmir, the Jammu-Srinagar highway included', 'IN-MN': 'India: Manipur',
    # Laos's Xaisomboun is not in this edition of the regions; no road between the stops goes through it.
    'TH-94': 'Thailand: Pattani', 'TH-95': 'Thailand: Yala', 'TH-96': 'Thailand: Narathiwat',
    **{c: 'Ecuador: coastal provinces' for c in ('EC-E', 'EC-M', 'EC-SE', 'EC-G', 'EC-O', 'EC-R', 'EC-SD')},
    # The exceptions in the West Bank (East Jerusalem, Bethlehem, Jericho and south of it, Highway 1 from Tel Aviv
    # and the land south and west of it) leave out Route 1 east of Jerusalem, so a drive to the Dead Sea goes round
    # by Arad, as rental cars must anyway. Only the Latrun salient, which Highway 1 crosses, is let back in (EXCEPT).
    'PS-WBK': 'the West Bank', 'PS-GZZ': 'Gaza',
}
# A line of the map that is no road: straight over the mountains from Torres del Paine to El Calafate. Overture Maps has none there,
# and with it the drive was 81 miles instead of 166.
NOT_THERE = shapely.Point(-72.459, -50.942).buffer(0.02)
EXCEPT = [(34.90, 31.80, 35.06, 31.88)]  # west, south, east, north
UKRAINE_WEST = ('UA-46', 'UA-21', 'UA-26', 'UA-61', 'UA-77')  # Lviv, Zakarpattia, Ivano-Frankivsk, Ternopil, Chernivtsi
AVOID_BORDERS = [('IND', 'PAK', 10), ('THA', 'KHM', 20)]  # km either side
# No route ever goes through the first four, and no car from China can cut through Mongolia. Left out here, the ways
# round them are traced as well. Chinese roads along the border rivers stay: the outlines are a few miles off.
AVOID_COUNTRIES, SLACK = ('RUS', 'BLR', 'PRK', 'IRN', 'MNG'), 0.06  # degrees


def avoided(admin=f'{FOLDER}/admin1'):
    """The areas above as one shape, from Natural Earth's first-level regions (public domain) in admin1/."""
    regions, closed, lands = [], [], {}
    for item in shapefile.Reader(f'{admin}/ne_10m_admin_1_states_provinces', encoding='utf-8', encodingErrors='replace').iterShapeRecords():
        r, shape = item.record, shapely.geometry.shape(item.shape.__geo_interface__)
        if r['iso_3166_2'] in AVOID_REGIONS or r['adm0_a3'] == 'UKR' and r['iso_3166_2'] not in UKRAINE_WEST:
            regions.append(shape)
        if r['adm0_a3'] in AVOID_COUNTRIES:
            closed.append(shape)
        lands.setdefault(r['adm0_a3'], []).append(shape)
    lands = {k: shapely.union_all(v) for k, v in lands.items()}
    strips = [shapely.intersection(lands[a].buffer(km / 111), lands[b].buffer(km / 111)) for a, b, km in AVOID_BORDERS]
    shape = shapely.difference(shapely.union_all([*regions, *strips, shapely.union_all(closed).buffer(-SLACK)]), shapely.union_all([shapely.box(*x) for x in EXCEPT]))
    shapely.prepare(shape)
    say('areas to avoid read')
    return shape


def read(name, keep, avoid=None):
    lines, info, left = [], [], 0
    for item in shapefile.Reader(f'{FOLDER}/{name}', encoding='utf-8', encodingErrors='replace').iterShapeRecords():
        what = keep(item.record)
        if not what:
            continue
        parts = list(item.shape.parts) + [len(item.shape.points)]
        for i, j in zip(parts, parts[1:]):
            if j - i > 1 and (local(what) or shapely.intersects_xy(NEAR, *item.shape.points[i]) or shapely.intersects_xy(NEAR, *item.shape.points[j - 1])):
                line = shapely.LineString(np.round(item.shape.points[i:j], 5))
                if NOT_THERE.intersects(line):
                    say('not a road:', name, line.coords[0], line.coords[-1])
                    continue
                if avoid is not None and avoid.intersects(line):
                    left += 1
                    continue
                lines.append(line)
                info.append(what)
    say(name, 'read', len(lines), 'left out in areas to avoid', left)
    return lines, info


NEAR = shapely.union_all(shapely.points([[s['lon'], s['lat']] for s in STOPS.values()]).tolist()).buffer(1.4)
REGION = dict(x.split('=') for x in '''Alabama=AL,Alaska=AK,Arizona=AZ,Arkansas=AR,California=CA,Colorado=CO,Connecticut=CT,Delaware=DE,Florida=FL,Georgia=GA,Hawaii=HI,Idaho=ID,Illinois=IL,Indiana=IN,Iowa=IA,Kansas=KS,Kentucky=KY,Louisiana=LA,Maine=ME,Maryland=MD,Massachusetts=MA,Michigan=MI,Minnesota=MN,Mississippi=MS,Missouri=MO,Montana=MT,Nebraska=NE,Nevada=NV,New Hampshire=NH,New Jersey=NJ,New Mexico=NM,New York=NY,North Carolina=NC,North Dakota=ND,Ohio=OH,Oklahoma=OK,Oregon=OR,Pennsylvania=PA,Rhode Island=RI,South Carolina=SC,South Dakota=SD,Tennessee=TN,Texas=TX,Utah=UT,Vermont=VT,Virginia=VA,Washington=WA,West Virginia=WV,Wisconsin=WI,Wyoming=WY,Alberta=AB,British Columbia=BC,Manitoba=MB,New Brunswick=NB,Newfoundland and Labrador=NL,Nova Scotia=NS,Ontario=ON,Prince Edward Island=PE,Quebec=QC,Québec=QC,Saskatchewan=SK,Yukon=YT,Northwest Territories=NT'''.split(','))
shapely.prepare(NEAR)


def north_america(r):
    if r['type'] not in SPEED or r['class'] == 'Closed':
        return None
    land = {'United States': 'US', 'Canada': 'CA', 'Mexico': 'MX'}.get(r['country'], '')
    kind = {'Interstate': 'I', 'Federal': 'US'}.get(r['class'], 'S')
    numbers = re.findall(r'\d+', r['number'] or '')
    front = {'I': 'I', 'US': 'US' if land == 'US' else 'MEX' if land == 'MX' else 'Hwy'}.get(kind) or REGION.get(r['state'], '')
    shown = f'{front}-{numbers[0]}' if numbers and front and r['class'] != 'Other' else ''
    return SPEED[r['type']], land, {(kind, n) for n in numbers}, shown.replace('Hwy-', 'Hwy ')


def elsewhere(r):
    if r['featurecla'] != 'Road' or r['type'] not in SPEED or r['continent'].startswith('North America') and r['sov_a3'] in ('USA', 'CAN', 'MEX'):
        return None
    return 65 if r['expressway'] else SPEED[r['type']], '', {('S', n) for n in re.findall(r'\d+', f"{r['name']} {r['namealt']}")}, ''


def cut(lines):
    """Split the lines wherever two of them meet. Returns the pieces and the line each one came from."""
    lines = np.array(lines)
    tree = shapely.STRtree(lines)
    one, two = tree.query(lines, predicate='intersects')
    one, two = one[one != two], two[one != two]
    meet = shapely.intersection(lines[one], lines[two])
    say('meetings', len(meet))
    points, index = shapely.get_coordinates(meet, return_index=True)  # shared stretches meet at their ends
    on = one[index]
    along = shapely.line_locate_point(lines[on], shapely.points(points))
    stops = {}
    for line, d in zip(on.tolist(), along.tolist()):
        stops.setdefault(line, []).append(d)
    pieces, owner = [], []
    for i, line in enumerate(lines):
        xy = np.array(line.coords)
        if i not in stops:
            pieces.append(xy); owner.append(i)
            continue
        run = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(xy, axis=0).T))])
        marks = [0, *sorted(d for d in set(stops[i]) if 1e-5 < d < run[-1] - 1e-5), run[-1]]
        for d, e in zip(marks, marks[1:]):
            if e - d < 1e-5:
                continue
            inner = xy[(run > d + 1e-6) & (run < e - 1e-6)]
            ends = [[np.interp(m, run, xy[:, 0]), np.interp(m, run, xy[:, 1])] for m in (d, e)]
            pieces.append(np.round(np.vstack([ends[:1], inner, ends[1:]]), 4)); owner.append(i)
    return np.array([shapely.LineString(np.round(p, 4)) for p in pieces]), np.array(owner)


class Network:
    def __init__(self, lines, info, label, stops):
        tree = shapely.STRtree(lines)
        # join loose ends to the road they nearly touch
        ends = np.array([p for l in lines for p in (l.coords[0], l.coords[-1])])
        _, where, count = np.unique(ends, axis=0, return_index=True, return_counts=True)
        loose = shapely.points(ends[where[count == 1]])
        at, near = tree.query(loose, predicate='dwithin', distance=GAP)
        far = shapely.distance(loose[at], np.array(lines)[near])
        links, host, seen = [], [], set()
        mine = {}
        for i, line in enumerate(lines):
            for xy in (line.coords[0], line.coords[-1]):
                mine.setdefault(xy, i)
        touching = {p for p, l, d in zip(at, near, far) if d < 1e-7 and mine[loose[p].coords[0]] != l}
        for k in np.argsort(far):  # only to the nearest one
            p, l = int(at[k]), int(near[k])
            if p in seen or p in touching or mine[loose[p].coords[0]] == l:
                continue
            seen.add(p)
            q = shapely.line_interpolate_point(lines[l], shapely.line_locate_point(lines[l], loose[p]))
            end, hit = np.array(loose[p].coords[0]), np.array(q.coords[0])
            links.append(shapely.LineString([end, hit + (hit - end) * 0.05 + 1e-6]))  # just past the road, so that they surely cross
            host.append(l)
        say(label, 'joins', len(links))
        pieces, owner = cut(lines + links)
        say(label, 'cut', len(pieces))
        owner = [o if o < len(lines) else host[o - len(lines)] for o in owner]
        self.setup(pieces, [info[i] for i in owner])
        self.mend()
        self.join(stops)
        say(label, len(lines), 'roads ->', len(self.lines), 'pieces,', len(self.nodes), 'junctions')

    def setup(self, pieces, info):
        self.lines, self.info = np.array(pieces), info
        self.speed = np.array([i[0] for i in info], float)
        self.land = np.array([i[1] for i in info])
        self.miles = np.array([miles(c[:-1], c[1:]).sum() for c in (np.array(l.coords) for l in pieces)])
        ends = np.concatenate([[l.coords[0] for l in pieces], [l.coords[-1] for l in pieces]])
        self.nodes, index = np.unique(ends, axis=0, return_inverse=True)
        self.a, self.b = np.split(index.ravel(), 2)

    def mend(self):
        """Link separate networks that nearly touch: a break in the road map, or a short car ferry."""
        extra, what = [], []
        _, group = connected_components(self.graph(self.miles + 1e-6), directed=False)
        size = np.bincount(group[self.a], self.miles)
        big = np.flatnonzero(size[group] >= 60)
        near = shapely.STRtree(shapely.points(self.nodes[big]))
        for g in np.flatnonzero(size >= 60):
            if g == size.argmax():
                continue
            mine = np.flatnonzero(group == g)
            i, j = near.query(shapely.points(self.nodes[mine]), predicate='dwithin', distance=0.2)
            keep = group[big[j]] != g
            i, j = mine[i[keep]], big[j[keep]]
            for other in np.unique(group[j]):
                k = np.flatnonzero(group[j] == other)
                k = k[np.argmin(np.hypot(*(self.nodes[i[k]] - self.nodes[j[k]]).T))]
                extra.append(shapely.LineString([self.nodes[i[k]], self.nodes[j[k]]])); what.append((35, '', set(), ''))
        say('mended', len(extra), [tuple(np.round(l.coords[0], 1).tolist()) for l in extra][:12])
        if extra:
            self.setup([*self.lines, *extra], self.info + what)

    def join(self, stops):
        """Give every stop a short link to the nearest road that leads somewhere."""
        _, group = connected_components(self.graph(self.miles + 1e-6), directed=False)
        good = np.flatnonzero(np.bincount(group[self.a], self.miles)[group[self.a]] >= 60)  # miles of connected road: islands count
        tree, at = shapely.STRtree(self.lines[good]), {}
        for sid, s in stops.items():
            flat = shapely.points(s['lon'], s['lat'])
            piece = int(good[tree.nearest(flat)])
            at.setdefault(piece, []).append((shapely.line_locate_point(self.lines[piece], flat), sid))
        pieces, info = [l for i, l in enumerate(self.lines) if i not in at], [x for i, x in enumerate(self.info) if i not in at]
        for piece, marks in at.items():
            line, what = self.lines[piece], self.info[piece]
            xy = np.array(line.coords)
            run = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(xy, axis=0).T))])
            where = [0, *sorted({round(float(m), 6) for m, _ in marks if 1e-4 < m < run[-1] - 1e-4}), run[-1]]
            spot = lambda m: np.round([np.interp(m, run, xy[:, 0]), np.interp(m, run, xy[:, 1])], 4)
            for d, e in zip(where, where[1:]):
                pieces.append(shapely.LineString(np.vstack([[spot(d)], xy[(run > d + 1e-6) & (run < e - 1e-6)], [spot(e)]]))); info.append(what)
            for m, sid in marks:
                s, m = stops[sid], min(where, key=lambda w: abs(w - m))
                link = shapely.LineString([[round(s['lon'], 4), round(s['lat'], 4)], spot(m)])
                s['off'] = float(miles(np.array(link.coords[0]), np.array(link.coords[1])))
                pieces.append(link); info.append((30, s['c'] if what[1] else '', set(), ''))
        self.setup(pieces, info)
        index = {tuple(n): i for i, n in enumerate(self.nodes.tolist())}
        self.door = {sid: index[(round(s['lon'], 4), round(s['lat'], 4))] for sid, s in stops.items()}

    def graph(self, cost):
        """The cheapest piece between each two junctions, and which piece that is."""
        lo, hi = np.minimum(self.a, self.b), np.maximum(self.a, self.b)
        order = np.lexsort((cost, hi, lo))
        order = order[lo[order] != hi[order]]
        first = np.ones(len(order), bool)
        first[1:] = (lo[order][1:] != lo[order][:-1]) | (hi[order][1:] != hi[order][:-1])
        best = order[first]
        n = len(self.nodes)
        self.key, self.best = lo[best].astype(np.int64) * n + hi[best], best
        return coo_matrix((cost[best], (lo[best], hi[best])), shape=(n, n)).tocsr()

    def between(self, x, y):
        k = min(x, y) * len(self.nodes) + max(x, y)
        return int(self.best[np.searchsorted(self.key, k)])


def trail(before, start, end):
    path = [end]
    while path[-1] != start:
        step = before[path[-1]]
        if step < 0:
            return None
        path.append(int(step))
    return path[::-1]




def encode(points):
    out, last = [], [0, 0]
    for lon, lat in points:
        for axis, value in enumerate((round(lat * 1e4), round(lon * 1e4))):
            d = value - last[axis]
            last[axis] = value
            d = ~(d << 1) if d < 0 else d << 1
            while d >= 0x20:
                out.append(chr((0x20 | (d & 0x1f)) + 63)); d >>= 5
            out.append(chr(d + 63))
    return ''.join(out)


def join_up(net, path):
    """The points along a list of junctions, and the pieces used."""
    used, xy = [], [net.nodes[path[0]]]
    for x, y in zip(path, path[1:]):
        e = net.between(x, y)
        part = np.array(net.lines[e].coords)
        if net.a[e] != x:
            part = part[::-1]
        used.append(e); xy.extend(part[1:])
    return np.array(xy), used


def corridor_line(net, c):
    """The quickest way that keeps to the roads a corridor names and to the towns it passes."""
    a, b = c['k'].split('|')
    guide = shapely.LineString([(lon, lat) for lat, lon in c['pts']])
    middle = shapely.line_interpolate_point(net.lines, 0.5, normalized=True)
    away = shapely.distance(guide, middle) * 60  # about miles
    named = set()
    for kind, number in re.findall(r'\b(I|US|[A-Z]{1,3})-(\d+)', c['hwy']):
        named.add((kind if kind in ('I', 'US') else 'S', number))
    named |= {('S', n) for n in re.findall(r'(?:Hwy|Highway|Route|Ruta|Cuota|National|[AEGMSN])[ -]?(\d+)', c['hwy'])}
    on = np.array([bool(named & i[2]) for i in net.info])
    best = None
    # Where the road map has holes near the guide line, holding on to it means a long way round: then hold less tightly.
    for hold in (1, 0.3, 0.1, 0):
        cost = net.miles / net.speed * (1 + hold * np.minimum(np.maximum(away - 3, 0) / 8, 6)) * np.where(on & (hold > 0), 0.45, 1)
        _, before = dijkstra(net.graph(cost), directed=False, indices=net.door[a], return_predecessors=True)
        path = trail(before, net.door[a], net.door[b])
        if not path:
            return None
        xy, used = join_up(net, path)
        line = shapely.LineString(xy)
        gap = max(shapely.distance(line, shapely.points(lon, lat)) * 60 for lat, lon in c['pts'])
        length = net.miles[used].sum()
        r = {'line': xy, 'miles': length, 'gap': gap, 'on': net.miles[used][on[used]].sum() / length, 'named': named}
        best = best or r
        if hold < 1 and length < best['miles'] - 5:
            best.setdefault('spare', []).append(r)
    return best


def main(half):
    lands = ('US', 'CA', 'MX')
    stops = {k: s for k, s in STOPS.items() if (s['c'] in lands) == (half == 'na')}
    net = Network(*(read('na/ne_10m_roads_north_america', north_america) if half == 'na' else read('world/ne_10m_roads', elsewhere, avoided())), half, stops)
    say('stops far from any road:', [(k, round(s['off'])) for k, s in stops.items() if s['off'] > 8])

    lines = {}
    for c in PAIRS['cor']:
        if c['k'].split('|')[0] in stops:
            lines[c['k']] = corridor_line(net, c)
            r = lines[c['k']]
            if not r or r['gap'] > 12 or r['on'] < 0.35:
                say('  check', c['k'], c['hwy'], r and f"{r['miles']:.0f} mi, {r['gap']:.0f} mi off, {r['on']:.0%} on the named roads")
    say(len(lines), 'corridors')

    used, plain = set(), {}
    for home, abroad in [(x, y) for i, x in enumerate(lands) for y in lands[i:]] if half == 'na' else [('', '')]:
        cost = net.miles / net.speed * np.where((net.land == home) | (net.land == abroad) | (net.land == ''), 1, ABROAD)
        graph = net.graph(cost)
        wanted = {}
        for a, b, d in PAIRS['pairs']:
            if a in stops and b in stops and (half != 'na' or {stops[a]['c'], stops[b]['c']} == {home, abroad}):
                wanted.setdefault(a, []).append(b)
        for a, ends in wanted.items():
            far, before = dijkstra(graph, directed=False, indices=net.door[a], return_predecessors=True)
            along = {net.door[a]: 0.0}  # junction -> miles from this stop
            for b in ends:
                path, at = [], net.door[b]
                while at not in along and before[at] >= 0:
                    path.append(at); at = int(before[at])
                if at not in along:
                    continue
                for n in reversed(path):
                    e = net.between(at, n)
                    used.add(e); along[n] = along[at] + net.miles[e]; at = n
                plain[a, b] = along[net.door[b]]
        say(home, abroad, sum(map(len, wanted.values())), 'pairs, pieces used', len(used))
    import pickle
    keep = sorted(used)
    pickle.dump({'lines': lines, 'plain': plain, 'door': net.door, 'nodes': net.nodes,
                 'off': {k: v['off'] for k, v in stops.items()}, 'edges': [(int(net.a[e]), int(net.b[e]), float(net.miles[e]), float(net.miles[e] / net.speed[e]), str(net.land[e]), np.array(net.lines[e].coords), net.info[e][3]) for e in keep]},
                open(f'{FOLDER}/part_{half}.pickle', 'wb'))
    say('saved')


def finish():
    """Join both halves, drop what nobody needs to see, and write the file."""
    import pickle
    halves = [pickle.load(open(f'{FOLDER}/part_{h}.pickle', 'rb')) for h in ('na', 'world')]
    corridors, kept, edges = {}, [], []
    for c in PAIRS['cor']:
        r = next(h['lines'][c['k']] for h in halves if c['k'] in h['lines'])
        tries = [r] + (r or {}).get('spare', [])
        xy = np.array([(lon, lat) for lat, lon in c['pts']])
        drawn = miles(xy[:-1], xy[1:]).sum()
        a, b = c['k'].split('|')
        off = max(h['off'].get(x, 0) for h in halves for x in (a, b))
        plain = min((h['plain'].get(k, 1e9) for h in halves for k in ((a, b), (b, a))), default=1e9)
        # A traced line has to pass where the corridor passes, without a long way round that the corridor does not have.
        # One held less tightly may miss a town by more, but only if it is hardly longer than the corridor itself.
        good = next((x for x in tries if x and x['miles'] <= plain * 1.25 + 10 and 0.85 <= x['miles'] / drawn and (
            x['gap'] <= 40 and x['miles'] / drawn <= (1.35 if x['gap'] > 6 else 1.8) or x is not r and x['gap'] <= 55 and x['miles'] / drawn <= 1.1)), None)
        if good and good is not r:
            print('held less tightly', c['k'], round(drawn), round(r['miles']), '->', round(good['miles']), 'gap', round(good['gap']))
        r = good or r
        if not good or off > 45:
            kept.append((c['k'], round(drawn), r and round(r['miles']), round(min(plain, 9999)), r and round(r['gap'])))
            continue
        corridors[c['k']] = f"{r['miles']:.0f} {encode(thin(r['line']))}"
    print('corridors traced', len(corridors), '- kept as they are:', kept)
    for h in halves:
        nodes = h['nodes']
        doors = {v: k for k, v in h['door'].items() if h['off'][k] <= 45}
        links = {}
        for a, b, m, t, land, xy, road in h['edges']:
            names = {road: m}
            links.setdefault(a, []).append((b, m, t, land, xy, names)); links.setdefault(b, []).append((a, m, t, land, xy[::-1], names))
        for n in list(links):  # a bend with nothing else to choose is not a junction
            if n in doors or len(links[n]) != 2 or links[n][0][0] == links[n][1][0] or links[n][0][3] != links[n][1][3]:
                continue
            (a, m1, t1, land, back, x), (b, m2, t2, _, on, y) = links[n]
            if a == n or b == n:
                continue
            del links[n]
            xy = np.vstack([back[::-1], on[1:]])
            names = {k: x.get(k, 0) + y.get(k, 0) for k in {**x, **y}}
            links[a] = [l for l in links[a] if l[0] != n] + [(b, m1 + m2, t1 + t2, land, xy, names)]
            links[b] = [l for l in links[b] if l[0] != n] + [(a, m1 + m2, t1 + t2, land, xy[::-1], names)]
        number = {}
        name = lambda n: doors.get(n) or number.setdefault(n, len(number) + len(edges))
        rows = []
        for a, ls in links.items():
            for b, m, t, land, xy, names in ls:
                if a < b:
                    road = max(names, key=names.get) or '-'
                    rows.append(f"{name(a)} {name(b)} {m:.1f} {t * 60:.0f} {land or '-'} {road.replace(' ', '_')} {encode(thin(xy))}")
        edges += rows
        print(len(rows), 'roads,', len(number), 'junctions,', sum(map(len, rows)) // 1024, 'KB')
    # Set by hand in the file afterwards: Voyageurs is reached by MN-11 from International Falls. The nearest road in a straight
    # line is Canada's Highway 11 on the far side of Rainy Lake. Kings Canyon is joined to the Lasseter Highway by the sealed
    # Luritja Road, whose length is taken from Tourism Central Australia (473 km from Alice Springs in all).
    # Munnar and Carnarvon Gorge lie at the end of a straight line to the nearest road, 1.24 times its length. Denali: the last row,
    # AK-3 to the park entrance, 240 miles (National Park Service). "round" names the pairs whose long way round is no gap in
    # the map: the Southern Alps and Lake Michigan lie between them.
    text = json.dumps({'checked': '2026-12-23', 'corridors': corridors, 'roads': edges}, ensure_ascii=False, indent=0)
    open(OUT, 'w').write(text + '\n')
    print(OUT, len(text) // 1024, 'KB; corridors', sum(map(len, corridors.values())) // 1024, 'KB')
    json.dump({f'{a}|{b}': round(m, 1) for h in halves for (a, b), m in h['plain'].items()}, open(f'{FOLDER}/plain.json', 'w'))


def thin(xy):
    return np.array(shapely.LineString(xy).simplify(TOLERANCE).coords)


if __name__ == '__main__':
    finish() if sys.argv[5] == 'finish' else main(sys.argv[5])
