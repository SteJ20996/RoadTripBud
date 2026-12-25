#!/usr/bin/env python3
"""Fetch the main roads of China, Japan, Korea and Taiwan, which Natural Earth's road map covers too thinly.

  python3 -I tools/east_roads_fetch.py <python packages: pyarrow requests numpy shapely pyshp> <Natural Earth admin1 folder> <out folder> [release]

Reads the open Overture Maps transportation data (© OpenStreetMap contributors, Overture Maps Foundation, ODbL) by
range requests: only the row groups that touch these countries, only the columns named below. Keeps motorways down to
tertiary roads that are open to cars, and writes one pickle per file, so a broken run can go on where it stopped.
"""
import concurrent.futures as cf, io, json, os, pickle, sys, threading, time
sys.path[:0] = sys.argv[1].split(':')
import numpy as np
import pyarrow.parquet as pq
import requests
import shapefile
import shapely

ADMIN, OUT = sys.argv[2], sys.argv[3]
RELEASE = sys.argv[4] if len(sys.argv) > 4 else '2026-12-16.0'
LANDS = {'CHN': 'CN', 'JPN': 'JP', 'KOR': 'KR', 'TWN': 'TW', 'HKG': 'HK', 'MAC': 'MO'}
CLASSES = ('motorway', 'trunk', 'primary', 'secondary', 'tertiary')
WANT = ['subtype', 'class', 'subclass', 'names', 'connectors', 'road_flags', 'access_restrictions', 'routes', 'geometry']
START = time.time()
local = threading.local()


def say(*what):
    print(f'{time.time() - START:5.0f}s', *what, flush=True)


def session():
    if not hasattr(local, 's'):
        local.s = requests.Session()
        local.s.headers['User-Agent'] = 'road-map-builder/1.0'
    return local.s


def again(do):
    for wait in (0, 2, 5, 15, 40, None):
        try:
            return do()
        except (requests.RequestException, AssertionError) as e:
            if wait is None:
                raise
            time.sleep(wait)


class Remote(io.RawIOBase):
    """A file on the web, read by ranges."""
    def __init__(self, url, size):
        self.url, self.size, self.at = url, size, 0

    def readable(self): return True
    def seekable(self): return True
    def tell(self): return self.at

    def seek(self, to, how=0):
        self.at = to if how == 0 else self.at + to if how == 1 else self.size + to
        return self.at

    def read(self, n=-1):
        n = self.size - self.at if n < 0 else min(n, self.size - self.at)
        if n <= 0:
            return b''

        def get():
            r = session().get(self.url, headers={'Range': f'bytes={self.at}-{self.at + n - 1}'}, timeout=180)
            assert r.status_code == 206 and len(r.content) == n, r.status_code
            return r.content
        data = again(get)
        self.at += n
        return data


def outlines():
    """The six lands, a little wider so that bridges between islands count, and everybody else."""
    ours, others = {}, []
    for item in shapefile.Reader(f'{ADMIN}/ne_10m_admin_1_states_provinces', encoding='utf-8', encodingErrors='replace').iterShapeRecords():
        shape, code = shapely.geometry.shape(item.shape.__geo_interface__), item.record['adm0_a3']
        if code in LANDS:
            ours.setdefault(LANDS[code], []).append(shape)
        elif shape.bounds[0] < 150 and shape.bounds[2] > 70 and shape.bounds[1] < 56 and shape.bounds[3] > 15:
            others.append(shape)
    ours = {k: shapely.union_all(v) for k, v in ours.items()}
    others = shapely.union_all(others).buffer(-0.01)
    near = shapely.union_all([shapely.union_all(list(ours.values())).simplify(0.02).buffer(0.35)])
    for s in (*ours.values(), others, near):
        shapely.prepare(s)
    return ours, others, near


def closed(row):
    """Under construction, or no cars at all, over the whole length."""
    for f in row['road_flags'] or []:
        if not f['between'] and {'is_under_construction', 'is_abandoned'} & set(f['values'] or []):
            return True
    for a in row['access_restrictions'] or []:
        w = a['when'] or {}
        if a['access_type'] == 'denied' and not a['between'] and not w.get('heading') and not w.get('during') and not w.get('using') and not w.get('recognized') \
                and not w.get('vehicle') and (not w.get('mode') or {'motor_vehicle', 'car', 'vehicle'} & set(w['mode'])):
            # "no" for everybody, then "yes" for cars, is open to cars
            if not any(b['access_type'] in ('allowed', 'designated') and {'motor_vehicle', 'car', 'vehicle'} & set((b['when'] or {}).get('mode') or []) for b in row['access_restrictions']):
                return True
    return False


def table(file, group):
    """The main roads of one row group; this part runs in parallel."""
    pf = pq.ParquetFile(Remote(file['url'], file['size']), metadata=file['meta'], pre_buffer=True)
    t = pf.read_row_group(group, columns=WANT)
    cls = np.array(t['class'].to_pylist(), object)
    keep = np.flatnonzero(np.isin(cls, CLASSES) & (np.array(t['subtype'].to_pylist(), object) == 'road'))
    return t.take(keep)


def roads(t, ours, others, near):
    """Those in the six lands and open to cars. One at a time: prepared outlines cannot be shared between threads."""
    if not len(t):
        return []
    shapes = shapely.from_wkb(t['geometry'].to_numpy(zero_copy_only=False))
    mid = shapely.line_interpolate_point(shapes, 0.5, normalized=True)
    inside = shapely.contains(near, mid) & ~shapely.contains(others, mid)
    t, shapes, mid = t.filter(inside), shapes[inside], mid[inside]
    land = np.full(len(mid), '', object)
    for code, shape in ours.items():
        land[(land == '') & shapely.contains(shape, mid)] = code
    for i in np.flatnonzero(land == ''):  # on a bridge, or where the outline is coarse
        land[i] = min(ours, key=lambda c: shapely.distance(ours[c], mid[i]))
    out = []
    for i, row in enumerate(t.select([c for c in WANT if c != 'geometry']).to_pylist()):
        if closed(row):
            continue
        routes = [(r['network'] or '', r['ref'] or '') for r in row['routes'] or [] if r['ref'] and not r['between']]
        if land[i] == 'JP' and row['class'] == 'motorway' and (row['names'] or {}).get('primary'):
            routes.append(('name', row['names']['primary']))  # many of Japan's expressways lack their number, see load() in east_roads.py
        out.append((row['class'], row['subclass'] == 'link', land[i], np.round(shapely.get_coordinates(shapes[i]), 5),
                    [(c['connector_id'], round(c['at'], 6)) for c in row['connectors'] or []], routes))
    return out


def main():
    os.makedirs(OUT, exist_ok=True)
    ours, others, near = outlines()
    say('outlines read')
    base = f'https://stac.overturemaps.org/{RELEASE}/transportation/segment/'
    links = again(lambda: session().get(base + 'collection.json', timeout=60).json())['links']
    with cf.ThreadPoolExecutor(8) as pool:
        items = list(pool.map(lambda l: again(lambda: session().get(l['href'], timeout=60).json()), [l for l in links if l['rel'] == 'item']))
    items = [i for i in items if shapely.intersects(near, shapely.box(*i['bbox']))]
    say(len(items), 'files touch these countries')
    total = got = 0
    for item in items:
        url = next(a['href'] for a in item['assets'].values() if a['href'].startswith('https') and a['href'].endswith('.parquet'))
        name = f"{OUT}/{url.rsplit('/', 1)[1][:10]}.pickle"
        if os.path.exists(name):
            continue
        size = int(again(lambda: session().head(url, timeout=60)).headers['content-length'])
        r = Remote(url, size)
        r.seek(-8, 2)
        foot = int.from_bytes(r.read(8)[:4], 'little')
        r.seek(-8 - foot, 2)
        meta = pq.read_metadata(io.BytesIO(r.read(foot + 8)))
        col = {meta.row_group(0).column(i).path_in_schema: i for i in range(meta.row_group(0).num_columns)}
        groups = []
        for g in range(meta.num_row_groups):
            rg = meta.row_group(g)
            box = [getattr(rg.column(col[f'bbox.{k}']).statistics, m) for k, m in (('xmin', 'min'), ('ymin', 'min'), ('xmax', 'max'), ('ymax', 'max'))]
            if shapely.intersects(near, shapely.box(*box)):
                groups.append(g)
        file = {'url': url, 'size': size, 'meta': meta}
        rows = []
        with cf.ThreadPoolExecutor(8) as pool:
            for t in pool.map(lambda g: table(file, g), groups):
                rows += roads(t, ours, others, near)
        pickle.dump(rows, open(name + '.part', 'wb'))
        os.replace(name + '.part', name)
        total += len(rows)
        got += len(groups)
        say(name.rsplit('/', 1)[1], 'row groups', len(groups), 'of', meta.num_row_groups, 'roads', len(rows))
    say('done', got, 'row groups', total, 'roads')


if __name__ == '__main__':
    main()
