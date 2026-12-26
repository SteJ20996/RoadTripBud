"""Which state, province or other first-level region each stop lies in, for contacts that differ by region.

python3 -I tools/admin1.py <folder with pyshp and shapely> <folder with admin1/ne_10m_admin_1_states_provinces>
Reads the stops, campuses and cruise ports in data/ and Natural Earth's first-level regions (public domain); writes data/admin1.txt:
stop|ISO 3166-2 code|region name|wider region (England, Catalonia, Occitanie, Lombardia; only in the UK, Spain, France and Italy)
A stop on the coast that falls just outside every shape takes the nearest region within 15 km.
"""
import json, sys
sys.path.insert(0, sys.argv[1])
import shapefile, shapely
R = __file__.rsplit('/tools/', 1)[0] + '/'
stops = {k: v for k, v in json.load(open(R + 'data/sjrt01_full_geo_data.json'))['POIS'].items()}
for f in ('east_parks', 'world_stops', 'more_stops', 'asia_stops'):
    stops.update(json.load(open(R + f'data/{f}.json'))['stops'])
for k, c in json.load(open(R + 'data/card_checks.json'))['stops'].items():  # pins that were moved
    stops[k].update({x: c['fix'][x] for x in ('lat', 'lon') if x in c.get('fix', {})})
stops.update(json.load(open(R + 'data/universities.json'))['list'])  # campuses have cards too
for k, v in json.load(open(R + 'data/cruise.json'))['ports'].items():  # and cruise ports, at their first terminal
    stops[f'port_{k}'] = v['terminals'][0]
shapes, info = [], []
for item in shapefile.Reader(f'{sys.argv[2]}/admin1/ne_10m_admin_1_states_provinces', encoding='utf-8', encodingErrors='replace').iterShapeRecords():
    r = item.record
    shapes.append(shapely.geometry.shape(item.shape.__geo_interface__))
    # the wider grouping only where rules follow it: the four parts of the UK, Spain's communities, French and Italian regions
    wide = r['geonunit'] if r['adm0_a3'] == 'GBR' else r['region'] if r['adm0_a3'] in ('ESP', 'FRA', 'ITA') else ''
    info.append((r['iso_3166_2'], r['name_en'] or r['name'], (wide or '').strip()))
tree = shapely.STRtree(shapes)
BY_HAND = {'buffalo': 'US-NY|New York|',  # Niagara Falls, where the shapes draw the border on the wrong side of Prospect Point
           'matsu': 'TW-LIE|Lienchiang|',  # islands the shapes leave out
           'saihanba': 'CN-HE|Hebei|', 'xuexiang': 'CN-HL|Heilongjiang|', 'laoniuwan': 'CN-SX|Shanxi|'}  # on a border the shapes draw a little off
out, loose = [], []
for sid, s in stops.items():
    if 'lat' not in s: continue
    if sid in BY_HAND: out.append(f'{sid}|{BY_HAND[sid]}'); continue
    pt = shapely.points(s['lon'], s['lat'])
    hit = tree.query(pt, predicate='within')
    if not len(hit):
        near = tree.nearest(pt)
        if shapely.distance(shapes[near], pt) * 111 > 15: loose.append(sid); continue
        hit = [near]
    iso, name, wide = info[int(hit[0])]
    out.append(f'{sid}|{iso}|{name}|{wide}')
open(R + 'data/admin1.txt', 'w').write('# stop|ISO 3166-2|region|wider region; from Natural Earth admin 1 (public domain), tools/admin1.py\n' + '\n'.join(sorted(out)) + '\n')
print(len(out), 'stops placed;', len(loose), 'too far from any region:', ' '.join(loose))
