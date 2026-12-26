#!/usr/bin/env python3
"""Average weather by month for every stop, from the CHELSA V2.1 climatologies 1981-2010 (CC0, about 1 km).

  python3 -I tools/climate.py <python packages> [out]

A park's pin is where the drive ends, often lower than the sights, so parks with a guide are read at their first
viewpoint that can be reached by car.
"""
import json, os, sys
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0, sys.argv[1])
os.environ.update(GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR', GDAL_HTTP_USERAGENT='road-map-builder/1.0', GDAL_HTTP_MAX_RETRY='4', GDAL_HTTP_RETRY_DELAY='2')
if os.environ.get('SSL_CERT_FILE'):
    os.environ.setdefault('CURL_CA_BUNDLE', os.environ['SSL_CERT_FILE'])
import rasterio
from rasterio.windows import Window

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data')
OUT = sys.argv[2] if len(sys.argv) > 2 else os.path.join(ROOT, 'climate.txt')
URL = '/vsicurl/https://os.zhdk.cloud.switch.ch/chelsav2/GLOBAL/climatologies/1981-2010/{0}/CHELSA_{0}_{1:02d}_1981-2010_V.2.1.tif'
stops = {**json.load(open(os.path.join(ROOT, 'sjrt01_full_geo_data.json')))['POIS'], **json.load(open(os.path.join(ROOT, 'east_parks.json')))['stops'],
         **json.load(open(os.path.join(ROOT, 'world_stops.json')))['stops'], **json.load(open(os.path.join(ROOT, 'more_stops.json')))['stops'], **json.load(open(os.path.join(ROOT, 'asia_stops.json')))['stops'],
         **json.load(open(os.path.join(ROOT, 'universities.json')))['list']}
for k, c in json.load(open(os.path.join(ROOT, 'card_checks.json')))['stops'].items():  # pins that were moved
    stops[k].update({x: c['fix'][x] for x in ('lat', 'lon') if x in c.get('fix', {})})
parks = json.load(open(os.path.join(ROOT, 'parks.json')))['parks']
# A stop without a guide where visitors go much higher than the place they park.
ABOVE = {'huangshan': (30.1375, 118.1667, '黃山山上 on the mountain')}
spots = {}
for k, p in stops.items():
    view = next((v for v in parks.get(k, {}).get('viewpoints', []) if v['reach'] != 'walk' and v.get('lat')), None)
    base = p.get('weather')  # where visitors spend the day, when that is much lower or higher than the stop
    spots[k] = (view['lat'], view['lon'], view['name']) if view else (base['lat'], base['lon'], base['name']) if base else ABOVE.get(k, (p['lat'], p['lon'], ''))


def month(job):
    kind, m = job
    out = {}
    with rasterio.open(URL.format(kind, m)) as r:
        for k, (lat, lon, _) in sorted(spots.items(), key=lambda x: -x[1][0]):
            row, col = r.index(lon, lat)
            v = int(r.read(1, window=Window(col, row, 1, 1))[0, 0])
            out[k] = None if v in (0, 65535) and kind != 'pr' or v == 65535 else v * 0.1 - (0 if kind == 'pr' else 273.15)
    print(kind, m, flush=True)
    return job, out


if os.environ.get('ONLY'):  # comma-separated stops, to check a few
    spots = {k: spots[k] for k in os.environ['ONLY'].split(',')}
jobs = [(k, m) for k in ('tasmax', 'tasmin', 'pr') for m in range(1, 13)]
with ThreadPoolExecutor(12) as pool:
    got = dict(pool.map(month, jobs))
with open(OUT, 'w') as f:
    f.write('# stop|lat,lon read|place read|average high by month, C|average low by month, C|rain and snow by month, mm\n')
    f.write('# CHELSA V2.1 climatologies 1981-2010, CC0, https://www.chelsa-climate.org/datasets/chelsa_climatologies\n')
    for k, (lat, lon, name) in spots.items():
        rows = [[got[kind, m][k] for m in range(1, 13)] for kind in ('tasmax', 'tasmin', 'pr')]
        if any(v is None for r in rows for v in r):
            print('no data', k)
            continue
        f.write('|'.join([k, f'{lat:.3f},{lon:.3f}', name, *(','.join(str(round(v)) for v in r) for r in rows)]) + '\n')
print('done')
