"""Turns the researched park roads into lines that follow real roads.

Usage: python3 -I tools/park_lines.py <folder with one Overpass result per park> <research.json> <trace.json>
Writes data/park_roads.json. Road shapes come from OpenStreetMap (ODbL).

trace.json tells which OSM ways belong to a closure, because the research names roads in words:
  { parkId: { "<English road name>": { "match": "regex on name or ref", "box": [s, w, n, e], "path": [[lat, lon], ...] } } }
The full name works too, for a road with several closures.
"DRIVE" in place of a road name gives the points of a recommended drive whose stops are reached on foot.
"match" takes every way with that name (inside the box, if given); "path" drives from point to point instead.
"""
import heapq, json, math, re, sys

COST = {'service': 1.6, 'track': 3, 'residential': 1.4, 'unclassified': 1.1}

def metres(a, b):
    k = math.cos(math.radians((a[0] + b[0]) / 2))
    return math.hypot(a[0] - b[0], (a[1] - b[1]) * k) * 111320

class Roads:
    def __init__(self, ways):
        self.ways = ways
        self.next = {}
        for w in ways:
            t, pts = w['tags'], [(p['lat'], p['lon']) for p in w['geometry']]
            if t.get('access') in ('private', 'no') and 'name' not in t:
                continue
            f, one = COST.get(t['highway'], 1), t.get('oneway')
            for a, b in zip(pts, pts[1:]):
                d = metres(a, b) * f
                if one != '-1': self.next.setdefault(a, []).append((b, d))
                if one not in ('yes', '1') and t.get('junction') != 'roundabout': self.next.setdefault(b, []).append((a, d))
                self.next.setdefault(a, []); self.next.setdefault(b, [])

    def nearest(self, p, limit=2500, pool=None):
        best = min(pool or self.next, key=lambda n: metres(n, p))
        return best if metres(best, p) <= limit else None

    def path(self, a, b):
        """Shortest way from a to b, keeping one-way streets; without them when that fails."""
        seen, heap, came = {a: 0}, [(0, a)], {}
        while heap:
            d, n = heapq.heappop(heap)
            if n == b: break
            if d > seen[n]: continue
            for m, c in self.next[n]:
                if d + c < seen.get(m, 1e12):
                    seen[m] = d + c; came[m] = n
                    heapq.heappush(heap, (d + c, m))
        if b not in seen: return None
        out = [b]
        while out[-1] != a: out.append(came[out[-1]])
        return out[::-1]

    def network(self, stops):
        """The connected set of roads that comes near the most stops, ignoring one-way signs."""
        both, seen, best = {}, set(), []
        for n, l in self.next.items():
            for m, _ in l: both.setdefault(n, []).append(m); both.setdefault(m, []).append(n)
        for s in both:
            if s in seen: continue
            group, todo = {s}, [s]
            while todo:
                for m in both[todo.pop()]:
                    if m not in group: group.add(m); todo.append(m)
            seen |= group
            best.append((sum(self.nearest(p, pool=group) is not None for p in stops), len(group), group))
        return max(best, key=lambda b: b[:2])[2]

    def bridge(self, p, pool, gap=2500):
        n = self.nearest(p)
        if not n: return None
        group, todo = {n}, [n]
        while todo:
            for m, _ in self.next[todo.pop()]:
                if m not in group: group.add(m); todo.append(m)
        grid = {}
        for q in pool: grid.setdefault((round(q[0] * 40), round(q[1] * 40)), []).append(q)
        near = lambda a: (q for i in (-1, 0, 1) for j in (-1, 0, 1) for q in grid.get((round(a[0] * 40) + i, round(a[1] * 40) + j), []))
        d, a, b = min(((metres(a, q), a, q) for a in group for q in near(a)), default=(9e9, 0, 0))
        if d <= gap:
            self.next[a].append((b, d)); self.next[b].append((a, d))
        return n

def once(paths):
    """Drops stretches that are driven a second time, so nothing is drawn twice."""
    used, out = set(), []
    for p in paths:
        cur = []
        for a, b in zip(p, p[1:]):
            k = (min(a, b), max(a, b))
            if k in used:
                if len(cur) > 1: out.append(cur)
                cur = []
                continue
            used.add(k)
            if not cur: cur = [a]
            cur.append(b)
        if len(cur) > 1: out.append(cur)
    return out

def join(lines):
    """Links pieces that share an end into longer lines."""
    lines = [list(l) for l in lines]
    done = False
    while not done:
        done, ends = True, {}
        for i, l in enumerate(lines):
            for e in (l[0], l[-1]): ends.setdefault(e, set()).add(i)
        for e, ids in ends.items():
            if len(ids) == 2:
                i, j = sorted(ids)
                a, b = lines[i], lines[j]
                if a[0] == e: a.reverse()
                if b[-1] == e: b.reverse()
                lines[i] = a + b[1:]
                del lines[j]
                done = False
                break
    return lines

def simplify(pts, tol):
    if len(pts) < 3: return pts
    k = math.cos(math.radians(pts[0][0])) * 111320
    xy = [(p[1] * k, p[0] * 111320) for p in pts]
    keep, todo = {0, len(pts) - 1}, [(0, len(pts) - 1)]
    while todo:
        i, j = todo.pop()
        (ax, ay), (bx, by) = xy[i], xy[j]
        dx, dy = bx - ax, by - ay
        n = dx * dx + dy * dy
        far, at = 0, None
        for m in range(i + 1, j):
            u = max(0, min(1, ((xy[m][0] - ax) * dx + (xy[m][1] - ay) * dy) / n)) if n else 0
            d = math.hypot(xy[m][0] - ax - u * dx, xy[m][1] - ay - u * dy)
            if d > far: far, at = d, m
        if far > tol: keep.add(at); todo += [(i, at), (at, j)]
    return [pts[i] for i in sorted(keep)]

def encode(pts):
    out, last = [], (0, 0)
    for p in pts:
        cur = (round(p[0] * 1e5), round(p[1] * 1e5))
        for a, b in zip(cur, last):
            v = (a - b) << 1
            if v < 0: v = ~v
            while v >= 32: out.append(chr((32 | v & 31) + 63)); v >>= 5
            out.append(chr(v + 63))
        last = cur
    return ''.join(out)

def pack(lines, tol=14, least=60):
    lines = [simplify(l, tol) for l in join(lines)]
    long = lambda l: sum(metres(a, b) for a, b in zip(l, l[1:]))
    lines = [l for l in lines if long(l) >= least] or lines
    return [encode(l) for l in lines], sum(map(long, lines)) / 1609.344

def english(name):
    m = re.search(r"[A-Za-zÀ-žʻ'][^\u4e00-\u9fff]*$", name)
    return m.group(0).strip() if m else name

def main(osm, research, trace, out):
    guides = json.load(open('data/parks.json'))['parks']
    found, trace = json.load(open(research)), json.load(open(trace))
    result, report = {}, []
    for park, r in found.items():
        roads = Roads(json.load(open(f'{osm}/{park}.json')))
        spot = {x['name']: (x['lat'], x['lon']) for k in ('entrances', 'viewpoints') for x in guides[park][k]}
        for road in r['roads']:
            how = trace.get(park, {}).get(road['name']) or trace.get(park, {}).get(english(road['name']))
            if not how:
                report.append(f'{park}: no line for {road["name"]}')
                continue
            lines = []
            if 'match' in how:
                box = how.get('box')
                for w in roads.ways:
                    if re.search(how['match'], f"{w['tags'].get('name', '')} | {w['tags'].get('ref', '')}"):
                        cur = []
                        for p in w['geometry']:
                            inside = not box or box[0] <= p['lat'] <= box[2] and box[1] <= p['lon'] <= box[3]
                            if inside: cur.append((p['lat'], p['lon']))
                            if not inside or p is w['geometry'][-1]:
                                if len(cur) > 1: lines.append(cur)
                                cur = []
            if 'path' in how:
                pts = [roads.nearest(p) for p in how['path']]
                lines += [p for a, b in zip(pts, pts[1:]) if (p := roads.path(a, b) or (roads.path(b, a)))]
            if not lines:
                report.append(f'{park}: nothing matched {road["name"]}')
                continue
            road['line'], miles = pack(once(lines))
            report.append(f'{park}: {road["name"]} {miles:.1f} mi in {len(road["line"])}')
        d = r.get('drive')
        if d:
            stops = [spot[n] for n in d['stops']]
            if r.get('gate') and r['gate']['name'] in spot: stops.insert(0, spot[r['gate']['name']])
            pool = roads.network(stops)
            nodes = [roads.nearest(p, pool=pool) for p in stops]
            # a stop on a road that a town or the edge of the download cuts off is joined across the gap
            nodes = [n or roads.bridge(p, pool) for n, p in zip(nodes, stops)]
            by_hand = trace.get(park, {}).get('DRIVE')
            if by_hand: nodes = [roads.nearest(p) for p in by_hand['path']]
            elif None in nodes: report.append(f'{park}: too far from a road: {[n for n, x in zip(["gate"] * (len(stops) - len(d["stops"])) + d["stops"], nodes) if x is None]}')
            nodes = [n for n in nodes if n]
            paths = [roads.path(a, b) or (roads.path(b, a) or [])[::-1] for a, b in zip(nodes, nodes[1:]) if a != b]
            d['line'], miles = pack(once([p for p in paths if p]))
            report.append(f'{park}: DRIVE {d["name"]} {miles:.1f} mi in {len(d["line"])}')
        result[park] = r
    json.dump({'checked': '2026-12-23', 'parks': result}, open(out, 'w'), ensure_ascii=False, indent=1)
    print('\n'.join(report))

if __name__ == '__main__':
    main(*sys.argv[1:4], sys.argv[4] if len(sys.argv) > 4 else 'data/park_roads.json')
