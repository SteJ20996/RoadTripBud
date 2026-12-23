import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const D = JSON.parse(read('data/sjrt01_full_geo_data.json'));
const core = new Function(read('src/core.js') + ';return createCore')()(D);
const text = new Function(read('src/i18n.js') + ';return { STRINGS, PRESET_NAMES, LANG_COL }')();
const P = Object.values(D.POIS);

test('nothing from the catalogue is missing', () => {
  assert.equal(P.length, 317);
  const by = {};
  P.forEach(p => { by[core.continentOf(p)] = (by[core.continentOf(p)] || 0) + 1; });
  assert.deepEqual(by, { NA: 181, EU: 39, EA: 40, OC: 24, SEA: 12, MEA: 10, SA: 11 });
  assert.equal(Object.keys(D.CITY_MICRO).length, 48);
  assert.equal(D.REGION_PRESETS.length, 33);
  assert.equal(Object.keys(D.HWY_CORRIDORS).length, 186);
  for (const k of Object.keys(D.HWY_CORRIDORS)) assert.ok(k.split('|').every(id => D.POIS[id]), k);
  for (const id of Object.keys(D.CITY_MICRO)) assert.ok(D.POIS[id], id);
});

test('every string, preset and station has a name in every language', () => {
  for (const [k, v] of Object.entries(text.STRINGS)) {
    assert.equal(v.length, 6, k);
    if (k !== 'contentNote') assert.ok(v.every(Boolean), k);
    const vars = s => [...s.matchAll(/\{\w+\}/g)].map(m => m[0]).sort().join();
    assert.ok(v.every(s => !s || vars(s) === vars(v[0])), `placeholders differ: ${k}`);
  }
  for (const r of D.REGION_PRESETS) assert.equal(text.PRESET_NAMES[r.id]?.filter(Boolean).length, 5, r.id);
  const lines = read('data/names_extra.txt').split('\n').filter(l => l && l[0] !== '#').map(l => l.split('|'));
  const names = Object.fromEntries(P.map(p => [p.id, { ...p.i18n }]));
  for (const [id, ko, ja] of lines) Object.assign(names[id.replace('=', '')], ko && { ko }, ja && { ja });
  for (const [id, n] of Object.entries(names)) {
    assert.doesNotMatch(n.ja, /[\uac00-\ud7af]/, `Korean text in a Japanese name: ${id}`);
    assert.doesNotMatch(n.ko.replaceAll('・', ''), /[\u3040-\u30ff\u4e00-\u9fff]/, `Japanese text in a Korean name: ${id}`);
  }
  const extra = new Set(read('data/names_extra.txt').split('\n').filter(l => l && l[0] !== '#').map(l => l.split('|')[0]));
  for (const p of P) assert.ok(p.i18n || extra.has(p.id), p.id);
});

test('only mainland China is shifted to GCJ-02', () => {
  for (const p of P) assert.equal(core.isInMainlandChina(p.lat, p.lon), p.state === 'EA-CN', p.id);
  const inside = { Dandong: [40.13, 124.37], Harbin: [45.8, 126.53], Urumqi: [43.82, 87.62], Kashgar: [39.47, 75.99], Sanya: [18.25, 109.51], Shenzhen: [22.54, 114.06], Zhuhai: [22.27, 113.57], Xiamen: [24.48, 118.09], Qingdao: [36.07, 120.38], Nanning: [22.82, 108.32] };
  const outside = { Pyongyang: [39.02, 125.75], Ulaanbaatar: [47.89, 106.91], Vladivostok: [43.12, 131.89], Kathmandu: [27.71, 85.32], Kinmen: [24.44, 118.38], HongKongIsland: [22.28, 114.16], HKAirport: [22.31, 113.92], Macau: [22.19, 113.55], Taichung: [24.15, 120.67], Almaty: [43.24, 76.89] };
  for (const [n, c] of Object.entries(inside)) assert.ok(core.isInMainlandChina(...c), n);
  for (const [n, c] of Object.entries(outside)) assert.ok(!core.isInMainlandChina(...c), n);
  for (const [id, m] of Object.entries(D.CITY_MICRO)) {
    const pts = [...m.zones.flatMap(z => z.coords), ...[...(m.viral || []), ...(m.foods || [])].map(s => [s.lat, s.lon])];
    assert.ok(pts.every(c => core.isInMainlandChina(...c) === (D.POIS[id].state === 'EA-CN')), id);
  }
  // Tiananmen, a published reference pair
  const g = core.wgs84ToGcj02(39.90734, 116.39089);
  assert.ok(Math.abs(g.lat - 39.90874) < 2e-4 && Math.abs(g.lng - 116.39713) < 2e-4, JSON.stringify(g));
});

test('legs over water are never drawn as roads', () => {
  const sea = [['honolulu', 'la'], ['reykjavik', 'london'], ['okinawa', 'tokyo'], ['jeju', 'seoul'], ['taipei', 'hongkong'], ['santorini', 'athens'], ['bali', 'singapore'], ['hobart', 'melbourne'], ['galapagos', 'lima'], ['wellington', 'christchurch'], ['london', 'paris'], ['anchorage', 'seattle'], ['stjohns', 'halifax'], ['vancouver', 'victoria_bc'], ['lapaz', 'guadalajara'], ['cairo', 'petra'], ['cancun', 'miami'], ['cancun', 'toronto'], ['maui', 'honolulu'], ['paris', 'nyc']];
  const road = [['maui', 'haleakala'], ['victoria_bc', 'tofino'], ['la', 'lv'], ['singapore', 'kualalumpur'], ['stjohns', 'grosmorne'], ['cancun', 'cdmx'], ['auckland', 'rotorua'], ['tijuana', 'lapaz'], ['hongkong', 'macau'], ['london', 'edinburgh']];
  for (const l of sea) assert.ok(core.seaLegType(...l), l.join());
  for (const l of road) assert.equal(core.seaLegType(...l), null, l.join());
  for (const k of Object.keys(D.HWY_CORRIDORS)) assert.equal(core.seaLegType(...k.split('|')), null, k);
});

test('later research only adds to the catalogue, and every entry has a source', () => {
  const { cities } = JSON.parse(read('data/expansion_eu_ea.json'));
  const inBox = ([lat, lon], z) => lat <= z.coords[0][0] && lat >= z.coords[2][0] && lon >= z.coords[0][1] && lon <= z.coords[1][1];
  const ids = new Set(Object.values(D.CITY_ATTRACTIONS).flat().map(a => a.id));
  for (const [id, c] of Object.entries(cities)) {
    assert.ok(/^(EU|EA)-/.test(D.POIS[id].state), id);
    assert.ok(!D.CITY_ATTRACTIONS[id] && !(c.micro && D.CITY_MICRO[id]), `${id} would replace original data`);
    const near = o => Math.abs(o.lat - D.POIS[id].lat) < 1.2 && Math.abs(o.lon - D.POIS[id].lon) < 1.2;
    for (const o of [...c.attractions, ...(c.micro?.zones || [])]) {
      assert.ok(o.sources.length && o.sources.every(s => /^https?:\/\//.test(s.url) && s.title), o.name);
      assert.match(o.checked, /^\d{4}-\d\d-\d\d$/);
    }
    for (const a of c.attractions) {
      assert.ok(!ids.has(a.id), a.id);
      ids.add(a.id);
      for (const k of ['hours', 'cutoff', 'reserve', 'resUrl', 'review']) assert.ok(a[k], `${a.name}: ${k}`);
      assert.equal(a.tags.length, 5, a.name);
      assert.ok(near(a), a.name);
    }
    if (!c.micro) continue;
    const { zones, viral, foods } = c.micro;
    assert.ok(zones.some(z => z.tier === 'safe'), id);
    for (const s of [...viral, ...foods]) assert.ok(near(s), s.name);
    for (const z of zones) {
      const [lo, hi] = { safe: [80, 100], warn: [45, 69], danger: [10, 39] }[z.tier];
      assert.ok(z.score >= lo && z.score <= hi, z.name);
      // a place to sleep must not sit inside a zone with a warning
      if (z.tier === 'safe') for (const w of zones) if (w.tier !== 'safe') assert.ok(!w.coords.some(p => inBox(p, z)) && !z.coords.some(p => inBox(p, w)), `${z.name} overlaps ${w.name}`);
    }
    const china = D.POIS[id].state === 'EA-CN';
    for (const p of [...zones.flatMap(z => z.coords), ...[...viral, ...foods, ...c.attractions].map(s => [s.lat, s.lon])]) assert.equal(core.isInMainlandChina(...p), china, `${id} ${p}`);
  }
});

test('every state has a name in seven languages, and a new start gets stops nearby', () => {
  const rows = Object.fromEntries(read('data/states.txt').trim().split('\n').filter(l => l[0] !== '#').map(l => { const [c, ...r] = l.split('|'); return [c, r]; }));
  for (const p of Object.values(D.POIS)) {
    if (!['US', 'CA', 'MX'].includes(core.countryOf(p))) continue;
    assert.ok(rows[p.state]?.length === 8 && rows[p.state].slice(1).every(Boolean), p.state);
    assert.equal(core.countryOf(p) === 'US', 'WMSN'.includes(rows[p.state][0]) && !!rows[p.state][0], p.state);
  }
  const trip = id => core.autoSelect({ origin: id, pool: core.nearbyIds(id), safetyWeight: 75, mixPct: 30, flexPct: 150 });
  assert.ok(trip('seoul').every(x => D.POIS[x].state === 'EA-KR'), 'Japan is not a drive from Seoul');
  for (const id of Object.keys(D.POIS)) for (const x of trip(id)) assert.ok(core.straightMiles(D.POIS[id], D.POIS[x]) < 700, `${id} to ${x}`);
});

test('visitors never see the internal project code', () => {
  const page = read('index.html');
  assert.ok(!page.includes('SJRT') && !page.includes('GCJ-02 偏移'));
  assert.match(page, /<title>RoadTrip Butler/);
});

test('park guides are complete, sourced and safe to act on', () => {
  const { parks } = JSON.parse(read('data/parks.json')), { cities: rv } = JSON.parse(read('data/rv_cities.json')), us = JSON.parse(read('data/campgrounds_us.json')).parks;
  const near = (o, p) => Math.hypot(o.lat - p.lat, (o.lon - p.lon) * Math.cos(p.lat * Math.PI / 180)) < 1.4; // about 150 km
  const https = u => assert.match(u, /^https:\/\//);
  for (const [id, g] of Object.entries(parks)) {
    const p = D.POIS[id];
    assert.ok(p, id);
    assert.match(g.checked, /^\d{4}-\d\d-\d\d$/);
    assert.ok(['none', 'timed', 'permit', 'seasonal'].includes(g.access.need) && g.access.note, id);
    https(g.access.url);
    assert.ok(g.sources.length >= 3 && g.entrances.length && g.viewpoints.length >= 4 && g.wildlife.length, id);
    for (const o of [...g.entrances, ...g.viewpoints, ...(g.camps || [])]) assert.ok(near(o, p), `${id}: ${o.name}`);
    for (const o of [...g.entrances, ...g.viewpoints, ...(g.camps || [])]) if ('approx' in o) assert.ok(o.approx.length > 8, `${o.name} needs a searchable name`);
    for (const e of g.entrances) assert.ok(e.road && e.season, e.name);
    for (const v of g.viewpoints) {
      assert.ok(['drive', 'shuttle', 'walk'].includes(v.reach) && ['ok', 'no', 'unknown'].includes(v.rv) && v.note, v.name);
      assert.ok([undefined, 'sunrise', 'sunset'].includes(v.light), v.name);
    }
    for (const w of g.wildlife) {
      assert.ok(w.name && w.note, id);
      // the distance shown in other languages is calculated, so it has to match the quoted one
      if (w.distance_m) assert.ok(w.distance_m >= 4 && w.distance_m <= 1000 && w.distance_text.includes(String(w.distance_m)) || /碼|呎/.test(w.distance_text), `${id}: ${w.name}`);
    }
  }
  for (const [id, c] of Object.entries(rv)) {
    assert.ok(D.POIS[id] && !parks[id], id);
    assert.match(c.checked, /^\d{4}-\d\d-\d\d$/);
    assert.ok(c.sources.length && c.camps.length + c.rules.length, id);
    for (const r of c.rules) { assert.ok(r.name && r.note, id); https(r.url); }
    for (const x of c.camps) assert.ok(x.rv, `${x.name} is listed for RVs`);
  }
  for (const [id, camps] of [...Object.entries(us), ...Object.entries({ ...parks, ...rv }).map(([id, g]) => [id, g.camps || []])]) {
    for (const c of camps) {
      assert.ok(c.name && near(c, D.POIS[id]), `${id}: ${c.name}`);
      const feet = c.rvMaxFt || c.rvMaxM / 0.3048;
      if (feet) assert.ok(c.rv && feet >= 12 && feet <= 100, `${c.name}: ${feet} ft`);
      for (const u of [c.bookUrl, c.url]) if (u) https(u);
      for (const [a, b] of c.closed || []) assert.ok(a < b, c.name);
    }
  }
});

test('a leg across the Pacific is drawn as two short lines', () => {
  const paths = core.seaPaths('auckland', 'la');
  assert.equal(paths.length, 2);
  for (const p of paths) assert.ok(Math.abs(p[0][1] - p.at(-1)[1]) < 180);
  assert.equal(core.seaPaths('paris', 'nyc').length, 1);
});

test('every preset gives a complete plan inside the driving limit', () => {
  for (const r of D.REGION_PRESETS) {
    for (const [ideal, limit] of [[6.5, 9], [3, 4], [10, 14]]) {
      const ids = core.presetStops(r);
      const { route, days } = core.buildItinerary({ origin: r.origin, selectedIds: ids, idealHours: ideal, limitHours: limit, colorMode: 'day' });
      assert.equal(route[0], r.origin);
      assert.equal(route.at(-1), r.origin);
      assert.deepEqual(new Set(route), new Set([r.origin, ...ids]), r.id);
      for (const d of days) assert.ok(d.driveHours <= limit + 1e-9, `${r.id}: ${d.driveHours}`);
      // legs chain without a gap and each split leg is driven in full
      const legs = days.flatMap(d => d.legs);
      assert.equal(legs.filter(l => l.part === l.parts).length, route.length - 1);
      legs.forEach((l, i) => { if (i) assert.equal(l.from, legs[i - 1].part < legs[i - 1].parts ? legs[i - 1].from : legs[i - 1].to); });
    }
  }
});

test('route colours stay blue to violet', () => {
  const hue = hex => {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255), max = Math.max(r, g, b), d = max - Math.min(r, g, b);
    return 60 * (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4);
  };
  for (const colorMode of ['day', 'week']) {
    const { days } = core.buildItinerary({ origin: 'la', selectedIds: P.map(p => p.id), idealHours: 6.5, limitHours: 9, colorMode });
    for (const c of new Set(days.map(d => d.color))) assert.ok(hue(c) >= 185 && hue(c) <= 275, `${c} hue ${hue(c)}`);
  }
});

test('preferences change the automatic selection', () => {
  const pick = o => core.autoSelect({ origin: 'la', activeStates: ['CA', 'NV', 'UT', 'AZ'], safetyWeight: 75, mixPct: 30, flexPct: 150, ...o });
  const type = (ids, k) => ids.slice(1).filter(id => D.POIS[id].type === k).length;
  assert.equal(type(pick({ mixPct: 0 }), 'city'), 0);
  assert.equal(type(pick({ mixPct: 100 }), 'park'), 0);
  assert.ok(pick({ flexPct: 200 }).length > pick({ flexPct: 100 }).length);
  assert.equal(pick({ flexPct: 300, mixPct: 50 })[0], 'la');
  const avg = ids => ids.reduce((s, id) => s + D.POIS[id].safety, 0) / ids.length;
  assert.ok(avg(pick({ safetyWeight: 100, mixPct: 60 })) > avg(pick({ safetyWeight: 0, mixPct: 60 })));
});

test('slicing a path keeps its ends and joins up', () => {
  const pts = core.roadPath('la', 'lv');
  const a = core.slicePath(pts, 0, 0.5), b = core.slicePath(pts, 0.5, 1);
  assert.deepEqual(a[0], pts[0]);
  assert.deepEqual(a.at(-1), b[0]);
  assert.ok(Math.abs(b.at(-1)[0] - pts.at(-1)[0]) < 1e-9);
});

test('an unlisted road leg is marked as an estimate', () => {
  const { days } = core.buildItinerary({ origin: 'nyc', selectedIds: ['boston'], idealHours: 6.5, limitHours: 9, colorMode: 'day' });
  assert.ok(days.flatMap(d => d.legs).every(l => l.estimated && !l.hwy));
});
