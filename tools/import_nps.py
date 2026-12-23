"""Turn the National Park Service campground list into data/campgrounds_us.json.

Download first (DEMO_KEY allows only a few calls an hour):
  curl -o camp.json 'https://developer.nps.gov/api/v1/campgrounds?limit=1000&api_key=DEMO_KEY'
Then: python3 -I tools/import_nps.py camp.json 2026-12-23
"""
import collections, json, math, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# Station on the map -> NPS park code. Stations outside NPS land take the park they are a base for.
PARKS = dict(gc='grca', zion='zion', bryce='brca', arches='arch', canyonlands='cany', capitolreef='care', hb='glca', ac='glca',
  saguaro='sagu', vof='lake', hoover='lake', greatbasin='grba', jt='jotr', dv='deva', yose='yose', seq='seki', kings='seki',
  pinnacles='pinn', redwood='redw', lassen='lavo', craterlake='crla', olympic='olym', rainier='mora', northcascades='noca',
  cratersmoon='crmo', glacier='glac', yellowstone='yell', grandteton='grte', devilstower='deto', rmnp='romo', mesaverde='meve',
  greatsanddunes='grsa', blackcanyon='blca', whitesands='whsa', bigbend='bibe', badlands='badl', windcave='wica',
  theodoreroosevelt='thro', hotsprings='hosp', smokies='grsm', mammothcave='maca', newrivergorge='neri', shenandoah='shen',
  congaree='cong', everglades='ever', acadia='acad', denali='dena', glacierbay='glba', haleakala='hale', maui='hale',
  hawaiivolcanoes='havo', asheville='blri', kenaifjords='kefj',
  capecod='caco', delawaregap='dewa', gettysburg='gett', assateague='asis', harpersferry='hafe', outerbanks='caha', cumberlandgap='cuga',
  bigsouthfork='biso', cumberlandisland='cuis', biscayne='bisc', drytortugas='drto', canaveral='cana', gulfislands='guis', indianadunes='indu',
  picturedrocks='piro', sleepingbear='slbe', isleroyale='isro', apostleislands='apis', voyageurs='voya')
MAX_KM = {'hb': 60, 'ac': 60, 'vof': 60, 'hoover': 60, 'asheville': 90, 'seq': 45, 'kings': 45, 'gulfislands': 60}

# links in the NPS data that answered 404 on 2026-12-23
DEAD = {'https://www.chisosmountainslodge.com/rv-park-and-campground', 'https://www.recreation.gov/camping/poi/258798'}

def km(a, b, c, d):
    r = math.radians
    x = math.sin(r(c - a) / 2) ** 2 + math.cos(r(a)) * math.cos(r(c)) * math.sin(r(d - b) / 2) ** 2
    return 12742 * math.asin(math.sqrt(x))

num = lambda v: int(re.sub(r'\D', '', str(v or '')) or 0)
def has(v):  # NPS amenity fields are text such as "Yes - seasonal", "No water" or a list of them
    v = v if isinstance(v, list) else [v or '']
    good = [x for x in v if x and not re.match(r'(no\b|none)', x, re.I)]
    return 'seasonal' if good and all('seasonal' in x for x in good) else bool(good)

def shorter(field, text, kind):
    """The length field and the description sometimes disagree. Being told too much strands a driver, so keep the smaller."""
    said = [int(x) for x in re.findall(kind + r's?[^.]{0,20}?up to (\d{2}) f', text or '', re.I)]
    known = [x for x in [num(field), *said] if x]
    return min(known, default=0), bool(num(field) and said and min(said) != num(field))

def closures(c):
    spans = {(e['startDate'], e['endDate']) for h in c['operatingHours'] for e in h['exceptions'] if e.get('startDate') and e.get('endDate')
             and re.search('clos', e.get('name', ''), re.I)}
    return sorted(list(x) for x in spans if x[1] > x[0] and int(x[1][:4]) - int(x[0][:4]) < 2)

def main(path, checked):
    pois = {**json.load(open(f'{ROOT}/data/sjrt01_full_geo_data.json'))['POIS'], **json.load(open(f'{ROOT}/data/east_parks.json'))['stops']}
    by_park = collections.defaultdict(list)
    for c in json.load(open(path))['data']:
        by_park[c['parkCode']].append(c)
    out, skipped, clash = {}, [], []
    for poi, code in PARKS.items():
        p, rows = pois[poi], []
        for c in by_park[code]:
            if not c['latitude']:
                skipped.append(f"{code}: {c['name']} (no coordinates)")
                continue
            lat, lon = round(float(c['latitude']), 5), round(float(c['longitude']), 5)
            if km(p['lat'], p['lon'], lat, lon) > MAX_KM.get(poi, 200):
                continue
            s, a, am = c['campsites'], c['accessibility'], c['amenities']
            total, walk = num(s['totalSites']), num(s['walkBoatTo'])
            rv_max, conflict = shorter(a['rvMaxLength'], a.get('rvInfo'), 'RV')
            trailer_max, conflict2 = shorter(a['trailerMaxLength'], a.get('rvInfo'), 'trailer')
            if conflict or conflict2:
                clash.append(c['name'])
            url = c['reservationUrl'] if c['reservationUrl'].startswith('https://') else ''
            rows.append({k: v for k, v in {
                'name': re.sub(r'\s*\((?:.*reserv.*|.*first.come.*)\)\s*$', '', c['name'], flags=re.I).strip(),
                'lat': lat, 'lon': lon, 'sites': total,
                'reservable': num(c['numberOfSitesReservable']), 'firstCome': num(c['numberOfSitesFirstComeFirstServe']),
                'rv': a['rvAllowed'] == '1', 'rvMaxFt': rv_max, 'trailerMaxFt': trailer_max,
                'hookups': num(s['electricalHookups']), 'dump': has(am['dumpStation']), 'water': has(am['potableWater']),
                'showers': has(am['showers']), 'walkIn': bool(total and walk >= total), 'closed': closures(c),
                'bookUrl': '' if url in DEAD else url, 'url': c['url'] if c['url'].startswith('https://') and c['url'] not in DEAD else '',
            }.items() if v not in (0, '', False, [])})
        rows.sort(key=lambda r: (not r.get('rv'), bool(r.get('walkIn')), -r.get('sites', 0)))
        if rows:
            out[poi] = rows
    json.dump({'source': 'National Park Service API', 'url': 'https://www.nps.gov/subjects/developer/', 'checked': checked, 'parks': out},
              open(f'{ROOT}/data/campgrounds_us.json', 'w'), ensure_ascii=False, separators=(',', ':'))
    allrows = [r for v in out.values() for r in v]
    print(len(out), 'stations', len(allrows), 'rows', sum(bool(r.get('rv')) for r in allrows), 'take RVs', 'skipped', skipped)
    print('length field and text disagree:', len(set(clash)), sorted(set(clash))[:10])
    print('with closure dates:', sum('closed' in r for r in allrows))
    print('RV allowed, no length given:', sum(bool(r.get('rv')) and not r.get('rvMaxFt') for r in allrows))
    print('RV length odd:', [(r['name'], r['rvMaxFt']) for r in allrows if r.get('rvMaxFt') and not 12 <= r['rvMaxFt'] <= 100])
    print('reservable without link:', [r['name'] for r in allrows if r.get('reservable') and not r.get('bookUrl')][:12])

main(sys.argv[1], sys.argv[2])
