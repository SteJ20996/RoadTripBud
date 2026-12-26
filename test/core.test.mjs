import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { addStops, addAreas, addCampuses, addPorts, addRoads, addSights, markMedia, movePins } from '../tools/add_stops.mjs';
import { readTickets } from '../tools/costs.mjs';
import { ferriesFor } from '../tools/ferries.mjs';
import { lodgingFor, readLodging } from '../tools/lodging.mjs';
import { cardTexts, pageData, readEnglish, HAN } from '../tools/english.mjs';
import { PAGES, SITE, TEXTS } from '../tools/pages.mjs';
import { addWinter } from '../tools/winter.mjs';
import { setZooms, setSightZooms, pixelsApart, gap, FIRST, SMALL_FROM, LAST, APART, CLOSE, WELL_KNOWN } from '../tools/zoom_from.mjs';
const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const EAST = JSON.parse(read('data/east_parks.json'));
const WORLD = JSON.parse(read('data/world_stops.json'));
const MORE = JSON.parse(read('data/more_stops.json'));
const ASIA = JSON.parse(read('data/asia_stops.json'));
const D = [EAST, WORLD, MORE, ASIA].reduce(addStops, JSON.parse(read('data/sjrt01_full_geo_data.json')));
movePins(D, JSON.parse(read('data/card_checks.json'))); // the other corrections are texts
D.ROAD_LINES = JSON.parse(read('data/road_lines.json'));
D.ROAD_COUNTRIES = JSON.parse(read('data/road_countries.json'));
addRoads(D, JSON.parse(read('data/east_roads.json')), JSON.parse(read('data/gap_roads.json')), JSON.parse(read('data/road_times.json')), JSON.parse(read('data/near_roads.json')));
const WAYS = JSON.parse(read('data/winter_ways.json'));
D.PARK_ROADS = JSON.parse(read('data/park_roads.json'));
addWinter(D, JSON.parse(read('data/winter_roads.json')), WAYS.ways);
const DRIVING = JSON.parse(read('data/driving.json'));
const LODGING = read('data/lodging.txt'), REGIONS = Object.fromEntries(read('data/admin1.txt').split('\n').filter(l => l && l[0] !== '#').map(l => l.split('|')));

D.PASSES = JSON.parse(read('data/passes.json'));
D.COSTS = JSON.parse(read('data/costs.json'));
D.COSTS.tickets = readTickets(read('data/tickets.txt'));
// both files of sights as one, the later one after the earlier
const SEE = JSON.parse(read('data/city_sights.json')), SEE_ASIA = JSON.parse(read('data/asia_sights.json'));
const FIRST_SIGHTS = structuredClone(SEE.cities);
for (const [id, list] of Object.entries(SEE_ASIA.cities)) SEE.cities[id] = [...(SEE.cities[id] || []), ...list];
D.LODGING = {};
D.TOURS = JSON.parse(read('data/tours.json'));
D.AIR = JSON.parse(read('data/air_tours.json'));
D.HOPS = JSON.parse(read('data/island_flights.json'));
D.FERRIES = ferriesFor(JSON.parse(read('data/ferries.json')), D.POIS);
const createCore = new Function(read('src/core.js') + ';return createCore')(), core = createCore(D);
const FAME = Object.fromEntries(read('data/fame.txt').split('\n').filter(l => l && l[0] !== '#').map(l => l.split('|')).map(([id, , n]) => [id, +n]));
setZooms(D, FAME);
const text = new Function(read('src/i18n.js') + ';return { STRINGS, PRESET_NAMES, LICENCE_NOTES, LANG_COL, textKey }')();
const P = Object.values(D.POIS);
Object.assign(D.LODGING, lodgingFor(LODGING, REGIONS, Object.fromEntries(P.map(p => [p.id, core.countryAt(p)])))); // which country a stop is in, the core says

test('nothing from the catalogue is missing', () => {
  const original = P.filter(p => !p.estimated);
  assert.equal(original.length, 317);
  const by = {};
  original.forEach(p => { by[core.continentOf(p)] = (by[core.continentOf(p)] || 0) + 1; });
  assert.deepEqual(by, { NA: 181, EU: 39, EA: 40, OC: 24, SEA: 12, MEA: 10, SA: 11 });
  assert.equal(Object.keys(D.CITY_MICRO).length, 48);
  const presets = JSON.parse(read('data/sjrt01_full_geo_data.json')).REGION_PRESETS.map(r => r.id);
  assert.equal(presets.length, 33);
  assert.deepEqual(D.REGION_PRESETS.map(r => r.id).filter(id => presets.includes(id)), presets);
  assert.equal(D.REGION_PRESETS.length, 33 + MORE.presets.length + ASIA.presets.length);
  assert.equal(Object.keys(D.HWY_CORRIDORS).length, 186);
  for (const k of Object.keys(D.HWY_CORRIDORS)) assert.ok(k.split('|').every(id => D.POIS[id]), k);
  for (const id of Object.keys(D.CITY_MICRO)) assert.ok(D.POIS[id], id);
});

test('stops added later say where they come from and that their safety score is an estimate', () => {
  const { parks } = JSON.parse(read('data/parks.json')), added = P.filter(p => EAST.stops[p.id]);
  assert.equal(added.length, 39);
  assert.match(EAST.checked, /^\d{4}-\d\d-\d\d$/);
  const known = Object.values(D.POIS).filter(p => !p.estimated && p.type === 'park').map(p => p.safety);
  for (const p of added) {
    for (const k of ['name', 'state', 'summary', 'hours', 'cutoff', 'reserve', 'resUrl']) assert.ok(p[k], `${p.id} ${k}`);
    assert.ok(p.truth.badge && p.truth.fact && parks[p.id], p.id);
    assert.ok(p.sources.length >= 2 && p.sources.every(s => s.title && /^https:/.test(s.url)), p.id);
    assert.ok(known.includes(p.safety), p.id);
    // east of the Mississippi, and none of them is a second pin for a place the catalogue has
    assert.ok(p.lon > -94 && ['US', 'CA'].includes(core.countryOf(p)), p.id);
    // (the boat to Dry Tortugas leaves from Key West, which is where the drive ends)
    for (const q of P) if (q !== p && !['drytortugaskeywest', 'biscayneeverglades'].includes(p.id + q.id)) assert.ok(core.straightMiles(p, q) > 20, `${p.id} sits on ${q.id}`);
  }
});

test('stops added in Europe, East Asia and Oceania are complete, sourced and apart from each other', () => {
  const added = P.filter(p => WORLD.stops[p.id]), stays = JSON.parse(read('data/stays.json')).stops;
  assert.equal(P.filter(p => p.estimated).length, [EAST, WORLD, MORE, ASIA].reduce((n, f) => n + Object.keys(f.stops).length, 0));
  // Ukraine and Israel stay out of the overviews
  const by = Object.fromEntries(['EU', 'EA', 'OC'].map(g => [g, P.filter(p => core.continentOf(p) === g && p.state !== 'EU-UA').length]));
  assert.ok(by.EU >= 120 && by.EA >= 180 && by.OC >= 50, JSON.stringify(by));
  for (const type of ['city', 'park']) {
    const known = P.filter(p => !p.estimated && p.type === type).map(p => p.safety);
    for (const p of added.filter(p => p.type === type)) assert.ok(known.includes(p.safety), p.id);
  }
  for (const p of added) {
    assert.ok(['EU', 'EA', 'OC'].includes(core.continentOf(p)) && ['city', 'park'].includes(p.type), p.id);
    for (const k of ['name', 'local', 'summary', 'hours', 'cutoff', 'reserve']) assert.ok(p[k]?.length > 1, `${p.id} ${k}`);
    assert.match(p.name, /^[^A-Za-z]*\p{Script=Han}\S* .*\p{Script=Latin}/u, p.id);
    assert.match(p.resUrl, /^https?:/, p.id);
    for (const l of ['ko', 'ja', 'fr', 'es']) assert.ok(p.i18n[l], `${p.id} ${l}`);
    assert.ok(p.truth.badge && p.truth.fact, p.id);
    assert.ok(p.sources.length >= 2 && p.sources.every(s => s.title && /^https?:/.test(s.url)), p.id);
    assert.ok(SEE.cities[p.id]?.length >= 5, `${p.id} has ${SEE.cities[p.id]?.length || 0} sights`);
    assert.ok(!stays[p.id] || stays[p.id].min > 0, p.id);
    for (const q of P) if (q !== p) assert.ok(core.straightMiles(p, q) > 4, `${p.id} sits on ${q.id}`);
  }
  // the overviews take them all; the classic loops stay as they were
  const of = id => core.presetStops(D.REGION_PRESETS.find(r => r.id === id)).length;
  assert.deepEqual([of('eu_all'), of('ea_all'), of('oc_all'), of('all_global')], [by.EU, by.EA, by.OC, P.filter(p => p.state !== 'EU-UA').length]);
  assert.deepEqual(['eu_west', 'eu_north', 'ea_jp', 'ea_tw', 'oc_nz'].map(of), [18, 7, 13, 7, 10]);
  for (const r of D.REGION_PRESETS) for (const [, n] of r.label.matchAll(/(\d+) 站/g)) assert.equal(+n, of(r.id), r.label);
});

test('the third batch is complete and sourced, its safety no higher than its country and the UK Foreign Office allow', () => {
  const added = P.filter(p => MORE.stops[p.id]), stays = JSON.parse(read('data/stays.json')).stops, scored = P.filter(p => !p.estimated);
  assert.ok(added.length >= 200, added.length);
  assert.ok(MORE.capByCountry && /^\d{4}-\d\d-\d\d$/.test(MORE.checked));
  for (const p of added) {
    assert.ok(['city', 'park'].includes(p.type), p.id);
    for (const k of ['name', 'summary', 'hours', 'cutoff', 'reserve']) assert.ok(p[k]?.length > 1, `${p.id} ${k}`);
    assert.match(p.name, /^[^A-Za-z]*\p{Script=Han}\S* .*\p{Script=Latin}/u, p.id);
    assert.match(p.resUrl, /^https:/, p.id);
    for (const l of ['ko', 'ja', 'fr', 'es']) assert.ok(p.i18n[l], `${p.id} ${l}`);
    assert.ok(p.truth.badge && p.truth.fact, p.id);
    assert.ok(p.sources.length >= 2 && p.sources.every(s => s.title && /^https?:/.test(s.url)), p.id);
    assert.ok(SEE.cities[p.id]?.length >= 5, `${p.id} has ${SEE.cities[p.id]?.length || 0} sights`);
    assert.ok(!stays[p.id] || stays[p.id].min > 0, p.id);
    for (const q of P) if (q !== p) assert.ok(core.straightMiles(p, q) > 4, `${p.id} sits on ${q.id}`);
    assert.ok(!['RU', 'BY', 'KP', 'IR'].includes(core.countryOf(p)), p.id);
    const same = scored.filter(q => q.type === p.type && core.countryOf(q) === core.countryOf(p));
    if (same.length) assert.ok(p.safety <= Math.min(...same.map(q => q.safety)), `${p.id} ${p.safety}`);
    if (p.advisory) {
      const { level, text, url, updated } = p.advisory;
      assert.ok(['essential', 'parts'].includes(level) && text.length <= 80 && /^https:\/\/www\.gov\.uk\/foreign-travel-advice\//.test(url) && /^\d{4}-\d\d-\d\d$/.test(updated), p.id);
      assert.ok(p.safety <= { essential: 25, parts: 60 }[level], `${p.id} ${p.safety}`);
    }
  }
  // Ukraine: the western regions only, red, and never picked for a trip that does not already go there
  const ua = added.filter(p => p.state === 'EU-UA'), il = added.filter(p => p.state === 'MEA-IL');
  assert.ok(ua.length >= 3 && ua.every(p => p.advisory?.level === 'essential' && p.lon < 27 && p.safety < 40), ua.map(p => p.id).join());
  assert.ok(il.length >= 3 && il.every(p => p.advisory), il.map(p => p.id).join());
  for (const r of D.REGION_PRESETS) for (const id of core.presetStops(r)) assert.ok(!['EU-UA', 'MEA-IL'].includes(D.POIS[id].state) || r.id === 'all_global' && D.POIS[id].state === 'MEA-IL', `${r.id} ${id}`);
  for (const p of P.filter(p => ['EU-PL', 'EU-SK', 'EU-HU', 'EU-RO'].includes(p.state))) {
    assert.ok(!core.nearbyIds(p.id).some(id => D.POIS[id].state === 'EU-UA'), p.id);
    assert.ok(!core.autoSelect({ origin: p.id, activeStates: ['EU-PL', 'EU-UA'], safetyWeight: 50, mixPct: 50, flexPct: 300 }).some(id => D.POIS[id].state === 'EU-UA'), p.id);
  }
  assert.ok(core.nearbyIds(ua[0].id).some(id => D.POIS[id].state === 'EU-UA'));
  // the new presets and the overviews that grew
  const of = id => core.presetStops(D.REGION_PRESETS.find(r => r.id === id));
  for (const r of MORE.presets) assert.ok(of(r.id).length >= 5 && of(r.id).includes(r.origin), r.id);
  for (const [id, states] of Object.entries(MORE.overviews)) for (const st of states) assert.ok(of(id).some(x => D.POIS[x].state === st), `${id} ${st}`);
});

test('the East Asia batch fills the gaps, is complete and sourced, and its small stops never push a better-known one out of a trip', () => {
  const added = P.filter(p => ASIA.stops[p.id]), stays = JSON.parse(read('data/stays.json')).stops, scored = P.filter(p => !p.estimated);
  const count = Object.fromEntries(['EA-CN', 'EA-JP', 'EA-KR', 'EA-TW'].map(s => [s, P.filter(p => p.state === s).length]));
  assert.ok(count['EA-CN'] >= 200 && count['EA-JP'] >= 120 && count['EA-KR'] >= 34 && count['EA-TW'] >= 28, JSON.stringify(count));
  assert.ok(ASIA.capByCountry && /^\d{4}-\d\d-\d\d$/.test(ASIA.checked));
  const script = { 'EA-CN': /\p{Script=Han}/u, 'EA-JP': /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u, 'EA-KR': /\p{Script=Hangul}/u, 'EA-TW': /\p{Script=Han}/u };
  for (const p of added) {
    assert.ok(script[p.state] && ['city', 'park'].includes(p.type), p.id);
    for (const k of ['name', 'summary', 'hours', 'cutoff', 'reserve']) assert.ok(p[k]?.length > 1, `${p.id} ${k}`);
    assert.match(p.name, /^[^A-Za-z]*\p{Script=Han}\S* .*\p{Script=Latin}/u, p.id);
    if (p.local) assert.match(p.local, script[p.state], p.id);
    assert.match(p.resUrl, /^https?:/, p.id);
    for (const l of ['ko', 'ja', 'fr', 'es']) assert.ok(p.i18n[l], `${p.id} ${l}`);
    assert.ok(p.truth.badge && p.truth.fact, p.id);
    assert.ok(p.sources.length >= 2 && p.sources.every(s => s.title && /^https?:/.test(s.url)), p.id);
    assert.ok(SEE.cities[p.id]?.length >= 5, `${p.id} has ${SEE.cities[p.id]?.length || 0} sights`);
    assert.ok(stays[p.id]?.min > 0, p.id);
    for (const q of P) if (q !== p) assert.ok(core.straightMiles(p, q) > 4, `${p.id} sits on ${q.id}`);
    const same = scored.filter(q => q.type === p.type && core.countryOf(q) === core.countryOf(p));
    assert.ok(p.safety <= Math.min(...same.map(q => q.safety)), `${p.id} ${p.safety}`);
  }
  // whoever plans a trip gets the stops they got without the small places, and small places only besides
  const big = structuredClone(D);
  for (const p of added) if (p.minor) delete big.POIS[p.id];
  delete big.FERRIES; // some quays belong to the small places
  const before = createCore(big), ask = { idealHours: 5, limitHours: 8, originPlay: true, safetyWeight: 75, mixPct: 50 };
  let more = 0;
  for (const [origin, days, radius, end] of [['tokyo', 5, 250], ['kyoto', 4, 150], ['fukuoka', 6, 200], ['shanghai', 5, 250], ['chengdu', 7, 300], ['seoul', 5, 200], ['taipei', 6, 250], ['beijing', 12, 200, 'guangzhou'], ['chengdu', 14, 200, 'lhasa']]) {
    const [was, now] = [before, core].map(c => c.planTrip({ ...ask, origin, days, radius, ...(end && { end }) }).stops);
    for (const id of was) assert.ok(now.includes(id), `${origin} ${days} days: ${id} is gone`);
    assert.ok(now.every(id => was.includes(id) || D.POIS[id].minor), `${origin} ${days} days: ${now}`);
    more += now.length - was.length;
  }
  assert.ok(more >= 5, `only ${more} small places joined`);
  assert.ok(P.every(p => p.type === 'port' || !core.nearbyIds(p.id).some(id => D.POIS[id].minor)), 'nor does a new start begin with one');
  // the regional trips stay in their region and need no ferry or flight
  for (const r of ASIA.presets) {
    assert.ok(r.ids.length >= 7 && r.ids[0] === r.origin && new Set(r.ids).size === r.ids.length, r.id);
    for (const id of r.ids) assert.ok(D.POIS[id].state === D.POIS[r.origin].state && core.seaLegType(r.origin, id) === null, `${r.id} ${id}`);
  }
});

test('sights added later go on counting, so a saved trip still names the ones it had', () => {
  const data = structuredClone(D);
  addSights(data, { checked: '-', cities: FIRST_SIGHTS });
  const first = structuredClone(data.CITY_ATTRACTIONS);
  addSights(data, SEE_ASIA);
  for (const [id, list] of Object.entries(first)) assert.deepEqual(data.CITY_ATTRACTIONS[id].slice(0, list.length), list, id);
  const ids = Object.values(data.CITY_ATTRACTIONS).flat().map(a => a.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('a sight that has shut leaves the map, and the ones after it keep their number', () => {
  const sight = name => ({ name, lat: 0, lon: 0, kind: 'museum', why: '-' });
  const three = [sight('A'), { ...sight('B'), gone: '2026 年永久停業' }, sight('C')];
  const list = addSights({ POIS: D.POIS, CITY_ATTRACTIONS: { kyoto: [] } }, { checked: '-', cities: { kyoto: three } }).CITY_ATTRACTIONS.kyoto;
  assert.deepEqual(list.map(a => a.id), ['see_kyoto_1', 'see_kyoto_3']);
  for (const [id, sights] of Object.entries(SEE_ASIA.cities)) for (const a of sights) if (a.gone) assert.ok(/\p{Script=Han}/u.test(a.gone) && a.sources?.length, `${id} ${a.name}: what says that it has shut?`);
});

test('zoomed out, the map leaves out the stops that would crowd others, and the small ones until zoom 7', () => {
  const later = P.filter(p => p.estimated), rows = read('data/fame.txt').split('\n').filter(l => l && l[0] !== '#');
  assert.equal(rows.length, later.length);
  for (const r of rows) assert.match(r, /^[a-z0-9_]+\|Q\d+\|[1-9]\d*$/);
  assert.ok(P.every(p => p.estimated ? p.zoom >= FIRST && p.zoom <= LAST : p.zoom === undefined), 'the original catalogue is always there');
  assert.ok(P.filter(p => p.minor).every(p => p.zoom >= SMALL_FROM));
  const shown = z => P.filter(p => !(p.zoom > z)), known = p => FAME[p.id] || 0;
  for (let z = FIRST; z < LAST; z++) {
    const now = shown(z);
    for (const p of now) if (p.zoom) for (const q of now) if (q !== p) assert.ok(pixelsApart(p, q, z) >= gap(Math.max(known(p), known(q))), `${p.id} crowds ${q.id} at zoom ${z}`);
    // whatever is left out has a reason: it is small, or it would crowd one that is shown or that comes before it
    const first = (q, p) => !q.estimated || !!q.minor < !!p.minor || !!q.minor === !!p.minor && known(q) >= known(p);
    for (const p of later) if (p.zoom > z && !(p.minor && z < SMALL_FROM)) assert.ok(P.some(q => q !== p && pixelsApart(p, q, z) < gap(known(p)) && (!(q.zoom > z) || first(q, p))), `${p.id} could be shown at zoom ${z}`);
  }
  assert.equal(shown(LAST).length, P.length);
  // of two stops that would crowd each other the better known comes first, even while it waits itself
  const stop = (id, lat, lon, more) => ({ id, type: 'city', estimated: true, lat, lon, ...more }), zooms = (stops, fame) => { const POIS = structuredClone(stops); setZooms({ POIS }, fame); return POIS.map(p => p.zoom); };
  const paris = stop('a', 48.86, 2.34), near = stop('b', 48.7, 2.5), small = stop('c', 10, 2.5, { minor: true });
  assert.deepEqual(zooms([near, paris, small], { a: 300, b: 20, c: 500 }), [zooms([near, paris], { a: 300, b: 20 })[0], FIRST, SMALL_FROM]);
  assert.ok(zooms([near, paris], { a: 300, b: 20 })[0] > 5);
  assert.ok(D.POIS.kaohsiung.zoom < D.POIS.liuqiu.zoom, 'the island off Kaohsiung does not take its place');
  const beside = pages => zooms([D.POIS.tainan, { ...D.POIS.kaohsiung, zoom: undefined }], { kaohsiung: pages })[1];
  assert.ok(beside(WELL_KNOWN) < beside(WELL_KNOWN - 1) && CLOSE < APART, 'a well-known place needs less room');
  // across the date line two stops are near each other as well
  assert.ok(pixelsApart({ lat: -17, lon: 179.9 }, { lat: -17, lon: -179.9 }, 4) < 3);
  assert.throws(() => zooms([paris], {}), /no line for a/);
});

test('from zoom 7 on, sights fill the gaps between the stops without touching one', () => {
  const data = structuredClone(D);
  addSights(data, SEE);
  addPorts(Object.assign(data, { ZONES: {} }), CRUISE, JSON.parse(read('data/port_roads.json')), CALLS, JSON.parse(read('data/road_times.json')));
  setSightZooms(data);
  const all = Object.values(data.CITY_ATTRACTIONS).flat(), early = all.filter(a => a.zoom), dots = Object.values(data.POIS);
  assert.ok(early.length > 1500 && early.every(a => a.zoom >= SMALL_FROM && a.zoom <= LAST) && early.length < all.length, `${early.length} of ${all.length}`);
  for (const a of early) for (const p of dots) if (Math.abs(p.lat - a.lat) < 1) assert.ok(pixelsApart(a, p, a.zoom) >= APART, `${a.name} crowds ${p.id}`);
  for (const [i, a] of early.entries()) for (const b of early.slice(i + 1)) if (Math.abs(b.lat - a.lat) < 1) assert.ok(pixelsApart(a, b, Math.max(a.zoom, b.zoom)) >= APART, `${a.name} crowds ${b.name}`);
  // every region has some
  const group = {};
  for (const [id, list] of Object.entries(data.CITY_ATTRACTIONS)) for (const a of list) if (a.zoom) group[core.continentOf(D.POIS[id])] = (group[core.continentOf(D.POIS[id])] || 0) + 1;
  for (const g of ['NA', 'EU', 'EA', 'OC', 'SEA', 'MEA', 'SA']) assert.ok(group[g] >= 40, `${g} ${group[g]}`);
});

test('the largest countries are split into regions, each with a name in every language', () => {
  const data = structuredClone(D);
  addCampuses(data, UNI);
  const lines = read('data/areas.txt').trim().split('\n').filter(l => l[0] !== '#').map(l => l.split('|')), names = addAreas(data, lines);
  const all = Object.values(data.POIS), list = all.filter(p => p.type !== 'campus'), count = f => list.reduce((m, p) => (m[f(p)] = (m[f(p)] || 0) + 1, m), {});
  for (const [code, n] of Object.entries(count(p => p.area || p.state))) assert.ok(n <= 24, `${code} lists ${n}`);
  for (const [code, { names: l }] of Object.entries(names)) assert.ok(l.length === 7 && l.every(x => x.length > 1), code);
  assert.deepEqual([...new Set(all.filter(p => p.area).map(p => p.state))].sort(), ['EA-CN', 'EA-JP', 'EA-KR', 'EA-TW', 'OC-AU', 'OC-NZ']);
  assert.ok(all.every(p => p.area || !['EA-CN', 'EA-JP', 'EA-KR', 'EA-TW', 'OC-AU', 'OC-NZ'].includes(p.state)));
  const split = createCore(data);
  assert.equal(split.poisInStates(['EA-JP']).length, count(p => p.state)['EA-JP']);
  assert.ok(split.poisInStates(['EA-JP-H']).every(p => p.state === 'EA-JP' && p.lat > 41));
});

test('park and ride: a place to leave the car near each city, with its sources', () => {
  const { cities, checked } = JSON.parse(read('data/transit.json'));
  assert.match(checked, /^20\d\d-\d\d-\d\d$/);
  assert.ok(Object.keys(cities).length >= 60, `only ${Object.keys(cities).length} cities`);
  for (const [id, c] of Object.entries(cities)) {
    const p = P.find(x => x.id === id);
    assert.equal(p?.type, 'city', id);
    assert.ok(c.verdict && c.park.length >= 1 && c.park.length <= 3 && c.sources.length >= 2, id);
    for (const x of c.park) {
      assert.ok(core.straightMiles(p, x) < 45, `${id}: ${x.name} is far from the city`);
      assert.ok(x.name && x.ride && x.title && [true, false, null].includes(x.overnight), `${id}: ${x.name}`);
    }
    for (const u of [...c.park.map(x => x.url), ...c.sources.map(x => x.url), ...(c.trips || []).map(x => x.url), ...(c.ticket ? [c.ticketUrl] : []), ...(c.last ? [c.lastUrl] : [])]) assert.match(u, /^https?:\/\//, id);
  }
});

test('food beyond Asia: local and world cuisines for the cities outside Asia, each with what to eat and a page', () => {
  const { cities, checked } = JSON.parse(read('data/foods.json'));
  assert.match(checked, /^20\d\d-\d\d-\d\d$/);
  assert.ok(Object.keys(cities).length >= 39, `only ${Object.keys(cities).length} cities`);
  for (const [id, list] of Object.entries(cities)) {
    const m = D.CITY_MICRO[id], [lat, lon] = m?.center || [];
    assert.ok(m && list.length >= 1 && list.length <= 5, id);
    const red = m.zones.filter(z => z.tier === 'danger').map(z => [Math.min(...z.coords.map(c => c[0])), Math.max(...z.coords.map(c => c[0])), Math.min(...z.coords.map(c => c[1])), Math.max(...z.coords.map(c => c[1]))]);
    const names = new Set((m.foods || []).map(f => f.name));
    for (const f of list) {
      assert.match(f.name, /^\p{Extended_Pictographic}.*\p{Script=Han}/u, `${id}: ${f.name}`);
      assert.match(f.name, /[A-Za-zÀ-ž]/, `${id}: ${f.name} needs its local name`);
      assert.ok(!names.has(f.name), `${id}: ${f.name} twice`);
      names.add(f.name);
      assert.ok(/\p{Script=Han}/u.test(f.why) && f.why.length <= 40, `${id}: ${f.why}`);
      assert.ok(/^https:\/\//.test(f.url) && f.title, `${id}: ${f.name}`);
      assert.ok(['area', 'market', 'restaurant'].includes(f.kind) && f.cuisine, `${id}: ${f.name}`);
      assert.ok(core.straightMiles({ lat, lon }, f) < 28, `${id}: ${f.name} is far from the city`);
      assert.ok(!red.some(([s, n, w, e]) => f.lat >= s && f.lat <= n && f.lon >= w && f.lon <= e), `${id}: ${f.name} is in a red zone`);
    }
  }
});

test('emergency numbers: every country, the states, provinces and cities whose motorway rules differ, and consular lines', () => {
  const sos = JSON.parse(read('data/emergency.json'));
  assert.match(sos.checked, /^20\d\d-\d\d-\d\d$/);
  assert.deepEqual(Object.keys(sos.countries).sort(), Object.keys(DRIVING.countries).sort(), 'one entry for every country with driving rules');
  const kinds = Object.keys(text.STRINGS).filter(k => k.startsWith('sosKind_')).map(k => k.slice(8));
  const line = (where, x) => {
    assert.match(x.tel, /^\+?[0-9#*]+$/, `${where}: ${x.tel} must dial as written`);
    assert.ok(x.show && /\p{Script=Han}/u.test(x.name), `${where}: ${x.name}`);
    assert.ok(/^https?:\/\//.test(x.url) && x.title, `${where}: ${x.name} needs its page`);
    if (where !== 'consular') assert.ok(kinds.includes(x.kind), `${where}: ${x.kind} has no label`);
  };
  const road = (where, h) => assert.ok(h.how && h.cost && /^https:\/\//.test(h.url) && h.title, `${where}: what to do on a motorway, what it costs, and the page`);
  for (const [code, c] of Object.entries(sos.countries)) {
    road(code, c.highway);
    (c.lines || []).forEach(x => line(code, x));
  }
  // Every region reaches a stop: US states and Canadian provinces by the catalogue's state, the others by where the pin lies.
  const admin = Object.fromEntries(read('data/admin1.txt').trim().split('\n').filter(l => l[0] !== '#').map(l => l.split('|')).map(([id, code, , wide]) => [id, [code, wide]]));
  const regionAt = p => !p.state.includes('-') ? `US-${p.state}` : p.state.startsWith('CA-') ? p.state : null;
  const reached = new Set(P.flatMap(p => { const [code, wide] = admin[p.id]; return [regionAt(p) || code, wide && `${code.slice(0, 2)}:${wide}`]; }));
  for (const [key, r] of Object.entries(sos.regions)) {
    assert.ok(reached.has(key), `${key} reaches no stop`);
    assert.ok(r.highway || r.lines?.length, key);
    if (r.highway) road(key, r.highway);
    (r.lines || []).forEach(x => line(key, x));
    if (!/^(US|CA)-/.test(key)) assert.ok(/\p{Script=Han}/u.test(r.name.zh) && /^[\p{Script=Latin} .'-]+$/u.test(r.name.latin), `${key} needs a name`);
  }
  for (const p of P.filter(regionAt)) assert.ok(sos.regions[regionAt(p)], `${p.id}: no entry for ${regionAt(p)}`);
  for (const [id, c] of Object.entries(sos.cities)) {
    assert.ok(D.POIS[id] && (c.highway || c.lines?.length), id);
    if (c.highway) road(id, c.highway);
    (c.lines || []).forEach(x => line(id, x));
  }
  sos.consular.forEach(x => { line('consular', x); assert.match(x.for, /^[A-Z]{2}$/); });
  // An official source that differs from the general numbers replaces them: Zimbabwe's ambulance is 994, Sri Lanka's fire 110.
  assert.deepEqual([sos.countries.ZW.core.ambulance, sos.countries.ZW.core.all, sos.countries.LK.core.fire], ['994', '112', '110']);
  for (const c of Object.values(sos.countries).filter(c => c.core)) assert.ok(c.core.police && /^https:/.test(c.core.url) && c.core.title);
});

test('the note on foreign licences covers East Asia in every language', () => {
  assert.deepEqual(Object.keys(text.LICENCE_NOTES).sort(), ['CN', 'JP', 'KR', 'TW']);
  for (const [iso, n] of Object.entries(text.LICENCE_NOTES)) {
    assert.ok(P.some(p => core.countryOf(p) === iso), iso);
    assert.ok(n.text.length === 8 && new Set(n.text).size === 8 && n.text.every(s => s.length > 30), iso);
    assert.match(n.url, /^https:/);
  }
});

test('new countries and islands: where there is a road, and where there is not', () => {
  for (const [kind, pairs] of Object.entries({
    null: 'rovaniemi|abisko rovaniemi|tromso tromso|lofoten helsinki|rovaniemi tallinn|vilnius stockholm|copenhagen copenhagen|hamburg dublin|giantscauseway skye|edinburgh palermo|naples hakodate|furano takamatsu|osaka kagoshima|fukuoka hobart|freycinet auckland|waitomo vik|reykjavik haikou|sanya kaohsiung|taipei incheon|seoul kotor|dubrovnik sapporo|wakkanai sanya|wuzhishan haikou|wanning osaka|awaji kumamoto|amakusa fuzhou|pingtan harbin|mohe kaohsiung|liuqiu tainan|liuqiu',
    ferry: 'helsinki|tallinn helsinki|stockholm wakkanai|rishiri niigata|sado izumo|oki takamatsu|shodoshima nagasaki|goto fukuoka|tsushima kagoshima|tanegashima okinawa|zamami pohang|ulleungdo taitung|greenisland taitung|lanyu zhanjiang|haikou aomori|hakodate osorezan|hakodate xiamen|kinmen fuzhou|matsu tanegashima|yakushima busan|tsushima',
    flight: 'abisko|stockholm helsinki|copenhagen riga|stockholm giantscauseway|edinburgh dublin|london crete|athens crete|santorini sanya|guangzhou hakodate|sendai yakushima|kagoshima ishigaki|okinawa freycinet|melbourne waitomo|christchurch vik|london penghu|tainan kinmen|taipei jeju|suncheon tokyo|rishiri okinawa|miyakojima kagoshima|amami taipei|matsu zhanjiang|taipei guangzhou|haikou'
  })) for (const pair of pairs.split(' ')) {
    const [a, b] = pair.split('|');
    assert.equal(String(core.seaLegType(a, b)), kind, pair);
    assert.equal(core.seaLegType(b, a), core.seaLegType(a, b), pair);
  }
});

test('islands that take a whole day by boat are visited only when asked for', () => {
  const boats = P.filter(p => p.byBoat).map(p => p.id);
  assert.deepEqual(boats.sort(), ['cumberlandisland', 'drytortugas', 'isleroyale', 'mackinac']);
  const plan = more => core.planTrip({ days: 9, radius: 900, idealHours: 6, limitHours: 9, safetyWeight: 60, mixPct: 50, ...more }).stops;
  for (const origin of ['miami', 'chicago', 'savannah', 'detroit']) {
    assert.ok(D.POIS[origin], origin);
    assert.ok(!plan({ origin }).some(id => boats.includes(id)), origin);
    assert.ok(!core.nearbyIds(origin).some(id => boats.includes(id)), origin);
  }
  assert.ok(plan({ origin: 'chicago', via: 'mackinac' }).includes('mackinac'));
});

test('every text on the cards of the stops is there in English, with the same figures, prices and prohibitions', () => {
  const page = pageData(read('index.html')), english = readEnglish(read('data/english.txt')), groups = cardTexts(page), used = new Set(), wrong = [];
  // The English may name the money where the Chinese leaves it out, never the other way round.
  const priced = (s, cur) => core.findPrices(s, cur).map(x => `${x.code} ${x.low} ${x.high || ''}`), kept = (zh, en) => { const left = [...en]; return zh.every(x => left.includes(x) && left.splice(left.indexOf(x), 1)); };
  const figures = s => new Set((s.replace(/(\d),(?=\d{3}(?!\d))/g, '$1').match(/\d+/g) || []).map(Number));
  for (const [id, rows] of groups) for (const [kind, zh] of rows) {
    const en = english.get(zh), cur = page.POIS[id] ? core.currencyOf(page.POIS[id]) : null;
    if (!en) { wrong.push(`${id}: no English for ${zh}`); continue; }
    used.add(zh);
    if (page.ENGLISH[text.textKey(zh)] !== en) wrong.push(`${id}: not in the page: ${en}`);
    if (HAN.test(en.replace(/["“][^"”]*["”]/g, '')) || /[—;\t]|undefined/.test(en) || en !== en.trim()) wrong.push(`${id}: ${en}`);
    if (cur && !kept(priced(zh, cur), priced(en, cur))) wrong.push(`${id} ${kind}: prices [${priced(zh, cur)}] and [${priced(en, cur)}] in ${zh} / ${en}`);
    if (/^(region|city|country)|offices/.test(id) && kind === 'number') { const a = figures(zh), b = figures(en); if (a.size !== b.size || [...a].some(x => !b.has(x))) wrong.push(`${id}: ${zh} / ${en}`); }
  }
  assert.deepEqual(wrong, []);
  assert.deepEqual([...english.keys()].filter(zh => !used.has(zh)), [], 'lines nothing asks for any more');
  assert.equal(new Set([...used].map(text.textKey)).size, used.size);
});

test('every string, preset and station has a name in every language', () => {
  for (const [k, v] of Object.entries(text.STRINGS)) {
    assert.equal(v.length, 8, k);
    if (!['contentNote', 'englishNote'].includes(k)) assert.ok(v.every(Boolean), k);
    const vars = s => [...s.matchAll(/\{\w+\}/g)].map(m => m[0]).sort().join();
    assert.ok(v.every(s => !s || vars(s) === vars(v[0])), `placeholders differ: ${k}`);
  }
  for (const r of D.REGION_PRESETS) assert.equal(text.PRESET_NAMES[r.id]?.filter(Boolean).length, 7, r.id);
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

test('Portuguese and Arabic: every name is there, each in its own script', () => {
  // the build stops when a stop, university, region, trip or bridge has none (addNames)
  const rows = read('data/names_pt_ar.txt').split('\n').filter(l => l && l[0] !== '#').map(l => l.split('|')), stops = new Set(P.map(p => p.id));
  assert.equal(new Set(rows.map(r => r.slice(0, 2).join())).size, rows.length);
  assert.ok(P.every(p => rows.some(r => r[0] === 'stop' && r[1] === p.id)) && rows.filter(r => r[0] === 'stop' && !stops.has(r[1])).every(r => r[1].startsWith('port_')));
  const arabic = /[\u0621-\u064a]/, chinese = /[\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/, others = text.LANG_COL;
  const check = (pt, ar, where) => {
    assert.ok(arabic.test(ar) && !chinese.test(ar) && !/[٠-٩۰-۹]/.test(ar), `${where}: ${ar}`);
    assert.ok(!arabic.test(pt) && !chinese.test(pt), `${where}: ${pt}`);
  };
  for (const [kind, id, pt, ar, ...rest] of rows) { assert.equal(rest.length, 0); check(pt, ar, `${kind} ${id}`); }
  for (const [k, v] of Object.entries(text.STRINGS)) if (v[others.ar] && v[others.ar] !== v[others.en] && /[A-Za-z]{4}/.test(v[others.en].replace(/\{\w+\}|https?:\S+/g, ''))) check(v[others['pt-BR']], v[others.ar], k);
  for (const [k, v] of Object.entries(text.PRESET_NAMES)) check(v[5], v[6], k);
  for (const [k, n] of Object.entries(text.LICENCE_NOTES)) check(n.text[6], n.text[7], k);
});

test('only mainland China is shifted to GCJ-02', () => {
  for (const p of P) assert.equal(core.isInMainlandChina(p.lat, p.lon), p.state === 'EA-CN', p.id);
  const inside = { Dandong: [40.13, 124.37], Huangqi: [26.33, 119.88], Pingtan: [25.5, 119.79], Mohe: [53.48, 122.35], Heixiazi: [48.3, 134.6], Taxkorgan: [37.77, 75.23], Harbin: [45.8, 126.53], Urumqi: [43.82, 87.62], Kashgar: [39.47, 75.99], Sanya: [18.25, 109.51], Shenzhen: [22.54, 114.06], Zhuhai: [22.27, 113.57], Xiamen: [24.48, 118.09], Qingdao: [36.07, 120.38], Nanning: [22.82, 108.32] };
  const outside = { Pyongyang: [39.02, 125.75], Ulaanbaatar: [47.89, 106.91], Vladivostok: [43.12, 131.89], Kathmandu: [27.71, 85.32], Kinmen: [24.44, 118.38], Nangan: [26.15, 119.93], Beigan: [26.22, 119.99], Dongyin: [26.37, 120.49], HongKongIsland: [22.28, 114.16], HKAirport: [22.31, 113.92], Macau: [22.19, 113.55], Taichung: [24.15, 120.67], Almaty: [43.24, 76.89] };
  for (const [n, c] of Object.entries(inside)) assert.ok(core.isInMainlandChina(...c), n);
  for (const [n, c] of Object.entries(outside)) assert.ok(!core.isInMainlandChina(...c), n);
  for (const [id, m] of Object.entries(D.CITY_MICRO)) {
    const pts = [...m.zones.flatMap(z => z.coords), ...[...(m.viral || []), ...(m.foods || [])].map(s => [s.lat, s.lon])];
    assert.ok(pts.every(c => core.isInMainlandChina(...c) === (D.POIS[id].state === 'EA-CN')), id);
  }
  for (const [id, l] of Object.entries(SEE.cities)) for (const q of l) assert.equal(core.isInMainlandChina(q.lat, q.lon), D.POIS[id].state === 'EA-CN', `${id} ${q.name}`);
  // Tiananmen, a published reference pair
  const g = core.wgs84ToGcj02(39.90734, 116.39089);
  assert.ok(Math.abs(g.lat - 39.90874) < 2e-4 && Math.abs(g.lng - 116.39713) < 2e-4, JSON.stringify(g));
});

test('legs over water are never drawn as roads', () => {
  const sea = [['honolulu', 'la'], ['reykjavik', 'london'], ['okinawa', 'tokyo'], ['jeju', 'seoul'], ['taipei', 'hongkong'], ['santorini', 'athens'], ['bali', 'singapore'], ['hobart', 'melbourne'], ['galapagos', 'lima'], ['wellington', 'christchurch'], ['london', 'paris'], ['anchorage', 'seattle'], ['stjohns', 'halifax'], ['vancouver', 'victoria_bc'], ['lapaz', 'guadalajara'], ['cairo', 'petra'], ['cancun', 'miami'], ['cancun', 'toronto'], ['maui', 'honolulu'], ['paris', 'nyc']];
  const road = [['maui', 'haleakala'], ['victoria_bc', 'tofino'], ['la', 'lv'], ['singapore', 'kualalumpur'], ['stjohns', 'grosmorne'], ['cancun', 'cdmx'], ['auckland', 'rotorua'], ['tijuana', 'lapaz'], ['hongkong', 'macau'], ['london', 'edinburgh']];
  for (const l of sea) assert.ok(core.seaLegType(...l), l.join());
  for (const l of road) assert.equal(core.seaLegType(...l), null, l.join());
  // The Thai-Cambodian land border is shut, so that one corridor is flown until it opens again.
  for (const k of Object.keys(D.HWY_CORRIDORS)) assert.equal(core.seaLegType(...k.split('|')), k === 'bangkok|siemreap' ? 'flight' : null, k);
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

test('every state has a name in the first seven languages, and a new start gets stops nearby', () => {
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
    assert.ok(g.sources.length >= 3 && g.entrances.length && g.viewpoints.length >= 4, id);
    assert.ok(g.wildlife.length || id === 'watkinsglen', id); // Watkins Glen publishes no animal warning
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

test('ready-made trips: every preset that is one journey, all of it in the days suggested, and only its stops in fewer', () => {
  const { top, trips } = D.TOURS, overviews = ['all50', 'all_na', 'all_global', 'ca_all10', 'eu_all', 'ea_all', 'oc_all', 'sea_all', 'mea_all', 'sa_all'];
  // Collections that no month suits, that need several flights, or that a government advises against driving: only under "Places".
  overviews.push('mx_all', 'sa_patagonia', 'south', 'ea_jp', 'ea_kr', 'ea_cnhk', 'eu_north', 'eu_south', 'oc_au', 'alaska', 'sas_all');
  const presets = D.REGION_PRESETS.map(r => r.id);
  assert.deepEqual([...Object.keys(trips).filter(id => !trips[id].stops), ...overviews].sort(), [...presets].sort(), 'each preset is either offered or left out on purpose');
  assert.ok(Object.keys(trips).every(id => !trips[id].stops || !presets.includes(id)), 'a route with stops of its own has a name of its own');
  assert.equal(top.length, 6);
  assert.ok(new Set(top.map(id => core.continentOf(D.POIS[core.tour(id).origin]))).size >= 5, 'the best are spread over the world');
  assert.deepEqual(new Set(core.TOURS.map(x => core.continentOf(D.POIS[x.origin]))), new Set(['NA', 'EU', 'EA', 'OC', 'SEA', 'MEA', 'SA']), 'every continent has one');
  const ask = { idealHours: 6.5, limitHours: 9, safetyWeight: 75, mixPct: 30, departHour: 9, today: '2027-06-01' };
  for (const x of core.TOURS) {
    for (const id of [...x.see, x.origin, ...(x.end ? [x.end] : [])]) assert.ok(x.stops.includes(id), `${x.id}: ${id}`);
    assert.equal(x.see.length, new Set(x.see).size);
    for (const id of x.stops) assert.ok(!['EU-UA', 'MEA-IL'].includes(D.POIS[id].state), `${x.id}: ${id}`);
    const opts = { ...ask, origin: x.origin, end: x.end }, whole = core.wholeTrip(opts, x.stops), n = whole.days.length;
    const all = core.planTrip({ ...opts, only: x.stops, days: n });
    assert.deepEqual(new Set(all.route), new Set(x.stops), `${x.id} in ${n} days`);
    assert.equal(all.days.length, n, x.id);
    for (const l of all.days.flatMap(d => d.legs)) for (const [code] of core.milesByLand(l)) assert.ok(!['RU', 'BY', 'KP', 'IR', 'UA'].includes(code), `${x.id}: ${l.from} to ${l.to} through ${code}`);
    const few = Math.max(2, Math.ceil(n / 2)), part = core.planTrip({ ...opts, only: x.stops, days: few });
    if (part.minDays >= few) continue; // one way, and the drive alone takes that long or longer
    assert.ok(part.days.length <= few && (part.route.length > 2 || x.stops.length < 4), `${x.id} in ${few}`);
    assert.ok(part.route.every(id => x.stops.includes(id)), x.id);
  }
  // From a start that is not one of its stops, the route is still visited in full.
  const x = core.tour('cn_shanxi'), opts = { ...ask, origin: 'beijing', end: '' }, days = core.wholeTrip(opts, x.stops).days.length;
  assert.deepEqual(new Set(core.planTrip({ ...opts, only: x.stops, days }).route), new Set(['beijing', ...x.stops]));
});

test('ready-made trips: a route for each country and state with three stops or more, by road, with its season and sources', () => {
  const places = Object.values(D.POIS).filter(p => p.type !== 'campus' && p.type !== 'port'), count = (list, key) => list.reduce((n, p) => { const k = key(p); n[k] = (n[k] || 0) + 1; return n; }, {});
  // Ukraine and Israel are left out on purpose, and Bolivia for its roadblocks and lack of fuel (UK Foreign Office, December 2026).
  // The stops of the Philippines and French Polynesia are islands apart.
  for (const [code, n] of Object.entries(count(places, core.countryOf))) {
    const own = core.TOURS.filter(x => x.stops.filter(id => core.countryOf(D.POIS[id]) === code).length > x.stops.length / 2).length;
    if (['UA', 'IL', 'BO', 'PH', 'PF'].includes(code)) assert.equal(own, 0, code);
    else if (n >= 3) assert.ok(own, `${code} has ${n} stops and no route of its own`);
  }
  const area = p => p.area || p.state, split = ['US', 'CA', 'CN', 'JP', 'AU', 'NZ'];
  for (const [code, n] of Object.entries(count(places.filter(p => split.includes(core.countryOf(p))), area))) {
    if (n < 3 || code === 'EA-JP-O') continue; // Okinawa's islands are flights apart
    assert.ok(core.TOURS.some(x => x.stops.length <= 13 && x.stops.filter(id => area(D.POIS[id]) === code).length >= 2), `${code} has ${n} stops and no route through it`);
  }
  const why = ['snow', 'rain', 'storm', 'heat', 'cold', 'closed', 'leaves', 'bloom', 'wildlife', 'mild'], own = core.TOURS.filter(x => x.names);
  for (const x of core.TOURS) {
    assert.ok(x.months.length && x.months.every((m, i) => m >= 1 && m <= 12 && (!i || m > x.months[i - 1])), `${x.id}: ${x.months}`);
    assert.ok(x.why.length <= 2 && x.why.every(w => why.includes(w)) && (x.why.length || x.months.length === 12), `${x.id}: ${x.why}`);
    assert.ok(x.sources.length && x.sources.every(([name, url]) => name && /^https?:\/\/[^\s]+$/.test(url)), x.id);
    assert.match(x.checked, /^2026-1[23]-\d\d$/);
    if (x.note) assert.ok(x.note.length === 4 && /\p{Script=Han}/u.test(x.note[0]) && !/\p{Script=Han}/u.test(x.note[1]) && x.note[2] && /^https?:\/\/[^\s]+$/.test(x.note[3]), `${x.id}: note`);
  }
  // The road to Voyageurs runs along the American shore of Rainy Lake.
  for (const l of core.wholeTrip({ origin: 'minneapolis', idealHours: 6.5, limitHours: 9 }, core.tour('us_mn').stops).days.flatMap(d => d.legs)) assert.deepEqual(core.milesByLand(l).map(([code]) => code), ['US'], `${l.from} to ${l.to}`);
  for (let i = 0; i < 6; i++) assert.equal(new Set(own.map(x => x.names[i])).size, own.length, `names in language ${i}`);
  for (const x of own) {
    assert.ok(x.names.length === 6 && x.names.every(Boolean) && x.stops.length >= 3 && x.see.length >= 3, x.id);
    const { days } = core.wholeTrip({ origin: x.origin, end: x.end, idealHours: 6.5, limitHours: 9, departHour: 9, today: '2027-06-01' }, x.stops, 1);
    assert.ok(days.every(d => d.legs.every(l => l.sea !== 'flight')), `${x.id} is driven, with a ferry at most`);
  }
});

test('sightseeing flights: every one has a source, a take-off point near its stop, and an operator with a searched record', () => {
  const { rides, operators, places } = D.AIR, day = /^20\d\d-\d\d-\d\d$/, link = /^https?:\/\/\S+$/, months = m => m.length && m.every((x, i) => x >= 1 && x <= 12 && (!i || x > m[i - 1]));
  for (const [stop, list] of Object.entries(rides)) {
    assert.ok(D.POIS[stop], stop);
    assert.ok(!['RU', 'BY', 'KP', 'IR', 'UA', 'IL'].includes(core.countryOf(D.POIS[stop])), `${stop}: no flights offered there`);
    for (const r of list) {
      const at = `${stop}/${r.latin}`;
      assert.ok(operators[r.op] && r.name && r.latin && r.sees && r.from.name, at);
      assert.ok(['helicopter', 'plane', 'seaplane', 'balloon'].includes(r.kind), at);
      assert.match(r.url, link, at);
      assert.match(r.checked, day, at);
      if (r.from.lat != null) assert.ok(core.straightMiles(D.POIS[stop], r.from) < 140, `${at}: the take-off point is in the same region`); // the card says how far, from 30 miles on
      else assert.match(r.from.name, /訂|問/, `${at}: told after booking`);
      if (r.price) assert.ok(r.price.amount > 0 && /^[A-Z]{3}$/.test(r.price.cur) && ['person', 'aircraft'].includes(r.price.per) && day.test(r.price.asOf), `${at}: a price has a currency and a date`);
      if (r.months) assert.ok(months(r.months), at);
      if (r.air_min) assert.ok(r.air_min >= 3 && r.air_min <= 600, at);
    }
  }
  for (const [id, o] of Object.entries(operators)) {
    assert.match(o.url, link, id);
    if (o.phone) assert.match(o.phone.tel, /^\+?\d{3,15}$/, id);
    if (o.licence) assert.match(o.licence.url, link, id);
    for (const x of o.accidents) assert.ok(day.test(x.date) && x.date > '2006-12' && link.test(x.url) && x.what && x.title && [x.deaths, x.injured, x.missing || 0].every(n => Number.isInteger(n) && n >= 0), `${id} ${x.date}`);
    if (!o.accidents.length) assert.ok(o.safety_note, `${id}: an empty list says where we looked`);
    assert.ok(Object.values(rides).flat().some(r => r.op === id), `${id} flies somewhere on the map`);
  }
  assert.ok(!/，air_min|留空|座標|自動讀取|待查/.test(JSON.stringify(D.AIR)), 'written for travellers, not for whoever collected it');
  for (const id of ['hanoi', 'dc', 'yellowstone']) assert.ok(places[id].note && !rides[id], `${id}: says why there is nothing to book`);
  for (const [stop, x] of Object.entries(places)) assert.ok(D.POIS[stop] && x.rules.every(r => r.what && link.test(r.url)), stop);
});
test('ferries: every line has a company, a page and a believable speed, and every crossing on the map finds its ship', () => {
  const { ports, firms, lines } = D.FERRIES, raw = JSON.parse(read('data/ferries.json')), day = /^20\d\d-\d\d-\d\d$/;
  assert.ok(Object.keys(ports).length >= 250 && Object.keys(firms).length >= 100 && lines.length >= 175, `${Object.keys(ports).length} ports, ${Object.keys(firms).length} companies, ${lines.length} lines`);
  for (const [key, p] of Object.entries(ports)) {
    const near = D.POIS[p.near], land = p.land || core.countryOf(near);
    assert.ok(core.straightMiles(p, near) < 450 && !['RU', 'BY', 'KP', 'IR'].includes(land), `${key} by ${p.near}`);
    assert.ok(!p.land || p.land !== core.countryOf(near) && !core.seaLegType(p.near, p.near), key);
  }
  for (const l of lines) {
    const name = `${l.a}-${l.b}`, [a, b] = [l.a, l.b].map(k => ports[k].near);
    assert.ok(day.test(l.checked) && l.checked <= '2026-12-31' && (l.stopped || l.min >= 5 && l.min <= 72 * 60), name);
    if (l.rv) assert.ok(l.car, `${name}: what takes motorhomes takes cars`);
    if (l.stopped) assert.match(l.stopped, /20\d\d|沒有|停/, name);
    if (l.months) assert.ok(l.months.length && l.months.length < 12, name);
    // from two people and a car upwards, never cheaper for more people
    if (l.fare) { const one = core.partyFare(l, l.fare, 1, false), two = core.partyFare(l, l.fare, 2, false); assert.ok(one === null || two === null || two >= one && one >= 0, name); }
  }
  assert.ok(!/留空|座標|自動讀取|待查|null|quote|undefined|TODO/.test(JSON.stringify(raw)), 'written for travellers, not for whoever collected it');
  // every pair of stops that a ferry joins within 700 miles, wherever we send people by sea
  const all = P.filter(p => p.type !== 'campus'), bare = [];
  let crossings = 0;
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
    const [a, b] = [all[i], all[j]];
    if (Math.abs(a.lat - b.lat) > 10.2 || core.seaLegType(a.id, b.id) !== 'ferry' || core.straightMiles(a, b) > 700) continue;
    crossings++;
    const way = core.legInfo(a.id, b.id).way;
    if (!way) { bare.push(`${a.id} ${b.id}`); continue; }
    assert.ok(way.some(x => !x.road) && way.every(x => x.hours >= 0 && Number.isFinite(x.miles)), `${a.id} ${b.id}`);
    assert.ok(way.every(x => x.road || !lines[x.line].stopped), `${a.id} ${b.id} sails with a line that has stopped`);
  }
  assert.ok(crossings > 1300, String(crossings));
  assert.deepEqual(bare, []);
  const ships = (a, b) => core.legInfo(a, b).way.filter(x => !x.road).map(x => `${x.from.port}>${x.to.port}`).join(' ');
  assert.equal(ships('split', 'hvar'), 'split>stari_grad');
  assert.equal(ships('hvar', 'split'), 'stari_grad>split');
  assert.equal(ships('wellington', 'abeltasman'), 'wellington>picton');
  // on foot where the car would go a day's way round, unless the traveller wants to keep it
  assert.equal(ships('tanegashima', 'yakushima'), 'nishinoomote>miyanoura');
  core.keepCar(true);
  assert.equal(ships('tanegashima', 'yakushima'), 'nishinoomote>kagoshima_s kagoshima_s>miyanoura');
  assert.equal(core.legInfo('london', 'paris').sea, 'ferry');
  core.keepCar(false);
  assert.equal(core.legInfo('siemreap', 'kohsamui').sea, 'flight', 'the border is shut');
});
test('ferry fares: everyone pays, the driver only where the vehicle fare leaves them out, and what is not known stays out of the sum', () => {
  const car = { car: 1 }, foot = {}, pay = (l, f, n, rv) => core.partyFare(l, f, n, rv);
  assert.equal(pay(car, { cur: 'EUR', person: 10, car: 50, rv: 90 }, 2, false), 70);
  assert.equal(pay(car, { cur: 'EUR', person: 10, car: 50, rv: 90 }, 2, true), 110);
  assert.equal(pay(car, { cur: 'JPY', person: 10, car: 50, driver: 1 }, 2, false), 60);
  assert.equal(pay(car, { cur: 'JPY', car: 50, driver: 1 }, 1, false), 50, 'the driver alone, though the fare of a second person is not known');
  assert.equal(pay(car, { cur: 'JPY', car: 50, driver: 1 }, 2, false), null);
  assert.equal(pay(car, { cur: 'GBP', person: 0, car: 59 }, 5, false), 59);
  assert.equal(pay(car, { cur: 'EUR', person: 10 }, 2, false), null, 'no fare for the car');
  assert.equal(pay(foot, { cur: 'EUR', person: 10 }, 3, true), 30);
  assert.equal(pay(car, undefined, 2, false), null);
  // on a trip: the sum, the fare typed in, and the motorhome kept apart from the car
  const plan = core.buildItinerary({ origin: 'split', selectedIds: ['hvar'], idealHours: 6, limitHours: 9 }), ask = { people: 2, litres: 7, tollRoads: true, beds: null, dated: false, clock: core.clock(plan, { origin: 'split' }) };
  const line = D.FERRIES.lines.findIndex(l => l.a === 'split' && l.b === 'stari_grad'), l = D.FERRIES.lines[line], usual = core.tripCosts(plan, ask), one = core.partyFare(l, l.fare, 2, false);
  assert.deepEqual([usual.ferries.length, usual.ferries[0].line, usual.ferries[0].times, usual.ferries[0].cost], [1, line, 2, 2 * one]);
  const own = core.tripCosts(plan, { ...ask, ferries: { 'split-stari_grad': 100 } });
  assert.ok(own.ferries[0].cost === 200 && Math.abs(own.sums.EUR - usual.sums.EUR - 200 + 2 * one) < 1e-6 && own.ferries[0].usual === one);
  assert.notEqual(core.tripCosts(plan, { ...ask, rv: true, ferries: { 'split-stari_grad': 100 } }).ferries[0].cost, 200);
});
test('flights between islands: every fact has a page, and the trip uses the airports', () => {
  const { airports, airlines, routes, eu } = D.HOPS, link = /^https?:\/\/[^\s]+$/, day = /^20\d\d-\d\d-\d\d$/;
  assert.ok(Object.keys(routes).length >= 140 && Object.keys(airlines).length >= 80, `${Object.keys(routes).length} routes, ${Object.keys(airlines).length} airlines`);
  assert.match(eu.date, day);
  for (const [code, a] of Object.entries(airports)) {
    assert.ok(/^[A-Z]{3}$/.test(code) && a.city[0] && a.city[1] && D.POIS[a.near], code);
    assert.ok(core.straightMiles(a, D.POIS[a.near]) < 450, `${code} is far from ${a.near}`);
    for (const x of [a.rental, a.town]) if (x) assert.ok(x.what && link.test(x.url), code);
  }
  for (const [key, r] of Object.entries(routes)) {
    const [a, b] = key.split('-');
    assert.ok(airports[a] && airports[b] && r.airlines.length && day.test(r.checked) && !routes[`${b}-${a}`], key);
    for (const x of r.airlines) {
      assert.ok(airlines[x.code] && link.test(x.url), `${key} ${x.code}`);
      if (x.min) assert.ok(x.min >= 5 && x.min <= 780, `${key} ${x.code} ${x.min} min`);
      if (x.days) assert.ok(x.days.every(d => d >= 1 && d <= 7), key);
      if (x.months) assert.ok(x.months.every(m => m >= 1 && m <= 12), key);
      if (x.price) assert.ok(x.price.amount > 0 && /^[A-Z]{3}$/.test(x.price.cur) && day.test(x.price.asOf), `${key} ${x.code}`);
    }
    if (r.alt) assert.ok(r.alt.url ? r.alt.what && link.test(r.alt.url) : r.alt.kind === 'none' && r.alt.what.startsWith('沒有查到'), `${key}: the way by sea has a source, or says that we found none`);
    assert.ok((r.note_urls || []).every(u => link.test(u)), key);
    // a figure in the note comes with a page, unless it only says how far apart the clocks are
    if (/\d/.test((r.note || '').replace(/[快慢晚早]\s?\d+(\.\d+)? 小時/g, ''))) assert.ok(r.note_urls?.length, `${key}: ${r.note}`);
    for (const x of r.airlines) if (x.price?.url) assert.match(x.price.url, link, key);
  }
  for (const [code, o] of Object.entries(airlines)) {
    assert.ok(o.name && o.latin && link.test(o.url) && !['RU', 'BY', 'KP', 'IR'].includes(o.country), code);
    if (o.phone) assert.match(o.phone.tel, /^[+\d]\d{2,}$/, code);
    for (const x of [o.bags, o.help]) if (x) assert.ok(x.what && link.test(x.url), code);
    for (const x of o.accidents) assert.ok(day.test(x.date) && x.what && x.title && link.test(x.url) && x.date >= '2006-12', `${code} ${x.date}`);
    assert.ok(o.accidents.length || o.safety_note, `${code}: no accident found, so it says where we looked`);
    assert.equal(!!o.banned, o.country === 'TZ', `${code}: the EU bans every airline of Tanzania`);
  }
  assert.ok(!/留空(?!檔)|座標|自動讀取|待查|null|quote/.test(JSON.stringify(D.HOPS)), 'written for travellers, not for whoever collected it');

  // The time from stop to stop covers the airport as well, not only the flight.
  const hop = core.hopBetween('honolulu', 'maui'), leg = core.legInfo('honolulu', 'maui');
  assert.deepEqual(hop.legs, [{ key: 'HNL-OGG', from: 'HNL', to: 'OGG' }]);
  assert.ok(leg.sea === 'flight' && leg.hours === hop.hours && leg.hours > 2.5 && leg.hours < 4, String(leg.hours));
  assert.deepEqual([core.hopBetween('maui', 'honolulu').legs[0].from, core.legInfo('maui', 'honolulu').hours], ['OGG', leg.hours]);
  assert.equal(core.hopBetween('osaka', 'okinawa').legs[0].key, 'KIX-OKA');
  assert.equal(core.hopBetween('paris', 'nyc'), null); // not a hop between islands: the general estimate stays
  assert.equal(core.hopBetween('la', 'lv'), null); // a road
  const ferry = core.legInfo('vancouver', 'victoria_bc');
  assert.ok(ferry.sea === 'ferry' && core.hopBetween('vancouver', 'victoria_bc')?.legs[0].key === 'YVR-YYJ', 'by ferry with the car; the flight is only named');
  for (const id of ['liuqiu', 'kaohsiung']) assert.ok(core.airportsOf(id).some(x => x.code === 'KHH'), id);
});
test('New Zealand: the car goes from one island to the other by ferry', () => {
  assert.equal(core.seaLegType('wellington', 'abeltasman'), 'ferry');
  assert.equal(core.seaLegType('kaikoura', 'wellington'), 'ferry');
  assert.equal(core.seaLegType('auckland', 'christchurch'), 'flight');
  const x = core.tour('oc_nz'), legs = core.wholeTrip({ origin: x.origin, end: x.end, idealHours: 6.5, limitHours: 9 }, x.stops).days.flatMap(d => d.legs).filter(l => l.sea);
  assert.deepEqual(legs.map(l => [l.from, l.to, l.sea]), [['wellington', 'abeltasman', 'ferry']]);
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

test('a leg without a preset corridor names its main roads, and is an estimate only without a road map', () => {
  const opts = { origin: 'nyc', selectedIds: ['boston'], idealHours: 6.5, limitHours: 9, colorMode: 'day' };
  const legs = c => c.buildItinerary(opts).days.flatMap(d => d.legs);
  assert.ok(legs(core).every(l => !l.estimated && /I-95|I-84|I-90/.test(l.hwy)));
  const bare = new Function(read('src/core.js') + ';return createCore')()({ ...D, ROAD_LINES: undefined });
  assert.ok(legs(bare).every(l => l.estimated && !l.hwy));
});

const table = f => read(f).trim().split('\n').filter(l => l[0] !== '#').map(l => l.split('|'));
// The same tables build.mjs puts into the page.
const zones = Object.fromEntries(table('data/timezones.txt').flatMap(([z, ids]) => ids.split(',').map(id => [id, z])));
const num = v => v.includes(':') ? +v.slice(0, 2) + v.slice(3) / 60 : v;
const hours = {};
for (const [id, opens, until, kind, months] of table('data/visit_hours.txt')) (hours[id] ||= []).push({ opens: num(opens), until: num(until), kind, ...(months && { months: months.split('-').map(Number) }) });
const timed = new Function(read('src/core.js') + ';return createCore')()({ ...D, ZONES: zones, VISIT_HOURS: hours });
const west = { origin: 'la', selectedIds: ['la', 'lv', 'vof', 'zion', 'bryce', 'hb', 'ac', 'mv', 'gc', 'sedona', 'phx', 'hoover'], idealHours: 6.5, limitHours: 9, departHour: 9 };

test('roads that the road map of the rest of the world lacks are filled in, with a credit', () => {
  const gaps = JSON.parse(read('data/gap_roads.json')), times = JSON.parse(read('data/road_times.json')).gaps;
  assert.equal(times.length, gaps.roads.length);
  assert.match(gaps.source, /OpenStreetMap.*ODbL/);
  assert.equal(gaps.lands.length, gaps.roads.length);
  const better = new Set(JSON.parse(read('data/near_roads.json')).roads.map(r => r.split(' ', 2).sort().join('|'))); // found later, between all neighbours
  gaps.roads.forEach((row, i) => {
    const [a, b, , , land, name, line, ...rest] = row.split(' '), [miles, minutes] = times[i].split(' '), where = `${a} to ${b}`, straight = core.straightMiles(D.POIS[a], D.POIS[b]), leg = core.legInfo(a, b);
    assert.ok(land === '-' && name === '-' && line && !rest.length, where);
    // the drive from Sequoia to Death Valley goes round the south end of the Sierra Nevada, that to El Calafate round the ice, that to Hurricane Ridge round Puget Sound
    assert.ok(+miles >= straight && +miles < straight * (['seq', 'patagonia_cl', 'seattle'].includes(a) ? 3.4 : 2.4), `${where} ${miles} miles, ${straight.toFixed(0)} straight`);
    assert.ok(miles / minutes * 60 > 15 && miles / minutes * 60 < 68, `${where} ${(miles / minutes * 60).toFixed(0)} mph`);
    assert.ok(better.has([a, b].sort().join('|')) || core.roadBetween(a, b).miles === +miles && core.roadBetween(b, a).miles === +miles, `${where} is driven on it, both ways`);
    assert.ok(leg.hours >= (0.9 * straight - 10) / 75, where); // the lower bound of planWithin
    const lands = gaps.lands[i].split(' ').map(x => x.slice(0, 2));
    for (const id of [a, b]) assert.ok(lands.includes(core.countryOf(D.POIS[id])), `${where} through ${lands}`);
  });
  // about what road signs and maps say; the way round used to be up to three times that
  for (const [a, b, miles] of [['krakow', 'zakopane', 66], ['launceston', 'cradlemountain', 90], ['siemreap', 'phnompenh', 195]]) assert.ok(Math.abs(core.legInfo(a, b).miles / miles - 1) < 0.1, `${a} to ${b} ${core.legInfo(a, b).miles}`);
});

test('neighbouring stops outside East Asia are joined by the quickest road, not by a way round a gap in the road map', () => {
  const near = JSON.parse(read('data/near_roads.json')), drawn = new Set();
  assert.match(near.source, /OpenStreetMap.*ODbL/);
  assert.equal(near.lands.length, near.roads.length);
  near.roads.forEach((row, i) => {
    const [a, b, miles, minutes, land, name, line, ...rest] = row.split(' '), where = `${a} to ${b}`, straight = core.straightMiles(D.POIS[a], D.POIS[b]), key = [a, b].sort().join('|');
    assert.ok(land === '-' && name === '-' && line && !rest.length && !drawn.has(key), where);
    drawn.add(key);
    assert.ok(+miles >= straight, `${where} ${miles} miles, ${straight.toFixed(0)} straight`);
    assert.ok(miles / minutes * 60 > 12 && miles / minutes * 60 < 75, `${where} ${(miles / minutes * 60).toFixed(0)} mph`);
    const road = core.roadBetween(a, b), lands = near.lands[i].split(' ').map(x => x.slice(0, 2));
    assert.ok(road.miles === +miles && core.roadBetween(b, a).miles === +miles, `${where} is driven on it, both ways`);
    assert.ok(minutes / 60 >= (0.9 * straight - 10) / 75, where); // the lower bound of planWithin
    for (const id of [a, b]) assert.ok(lands.includes(core.countryOf(D.POIS[id])), `${where} through ${lands}`);
    assert.ok(!lands.some(code => ['RU', 'BY', 'KP', 'IR'].includes(code)), `${where} through ${lands}`);
  });
  // How much of each is motorway is known too, or a toll road would count as free.
  assert.equal(near.fast.length, near.roads.length);
  assert.equal(near.gaps.length, JSON.parse(read('data/gap_roads.json')).roads.length);
  const share = (a, b) => near.fast.charCodeAt(near.roads.findIndex(r => r.startsWith(`${a} ${b} `) || r.startsWith(`${b} ${a} `))) - 48;
  assert.ok(share('florence', 'rome') > 45 && share('bruce', 'killarney') < 25, 'fiftieths of the way');
  // Where the road map had no direct road, or none at all. Miles and hours as Google Maps and Rome2Rio had them in December 2026, roughly.
  for (const [a, b, most] of [['hcmc', 'phnompenh', 6], ['belgrade', 'sofia', 5], ['bariloche', 'pucon', 6], ['bruce', 'killarney', 7.5]]) {
    const leg = core.legInfo(a, b);
    assert.ok(core.roadBetween(a, b) && leg.hours < most, `${a} to ${b} ${leg.hours} h`);
  }
  // Thailand and Cambodia have shut their border, but the road to the Mekong goes through Laos.
  assert.ok(core.roadBetween('bangkok', 'mekong') && !core.roadBetween('bangkok', 'siemreap'));
});

test('a car ferry that carries the road on is named, counted in the hours and left out of the cost', () => {
  const near = JSON.parse(read('data/near_roads.json')), { ferries } = JSON.parse(read('data/road_ferries.json')), names = new Set(ferries.map(x => x.name)), used = new Set();
  for (const x of ferries) {
    assert.ok(x.min >= 15 && x.min <= 100 && x.km > 0 && x.km < 40 && /^https:/.test(x.url), x.name);
    assert.ok(Math.abs(core.straightMiles({ lat: x.a[1], lon: x.a[0] }, { lat: x.b[1], lon: x.b[0] }) * 1.609 - x.km) < 4, `${x.name} is as long as it says`);
  }
  for (const [i, text] of Object.entries(near.boats)) {
    const [a, b] = near.roads[i].split(' ');
    assert.equal(core.roadBetween(a, b).boats, text);
    for (const name of text.split(', ')) { assert.ok(names.has(name), name); used.add(name); }
  }
  assert.ok(used.size > 10);
  const [i] = Object.keys(near.boats), [a, b] = near.roads[i].split(' '), plan = core.buildItinerary({ origin: a, end: b, selectedIds: [a, b], idealHours: 6.5, limitHours: 9, departHour: 9 }), leg = plan.days.flatMap(d => d.legs).find(l => l.boats);
  assert.ok(leg && !leg.sea, 'driven, with a boat on the way');
});

test('a mountain range or a lake is driven round, and no leg of a route is a guess where the road is known', () => {
  const miles = (a, b) => core.legInfo(a, b).miles, near = (a, b, n) => assert.ok(Math.abs(miles(a, b) - n) <= n * 0.03, `${a} to ${b}: ${miles(a, b)} miles`);
  near('franzjosef', 'mtcook', 302); // over Haast Pass, by Wānaka and Lindis Pass; the straight line crosses the Southern Alps
  near('anchorage', 'denali', 240); // National Park Service: 240 miles to the park entrance
  near('alicesprings', 'kingscanyon', 300); // 473 km by the sealed road to the park, a little more to the canyon
  assert.ok(miles('sleepingbear', 'doorcounty') > 300, 'round Lake Michigan');
  assert.ok(miles('hcmc', 'mekong') < 120 && miles('capetown', 'stellenbosch') < 40, 'a gap in the road map is not a way round');
});

test('driving times agree with published ones, in the mountains too', () => {
  const { drives } = JSON.parse(read('data/drive_checks.json')), off = [];
  for (const { from, to, km, low, high, url } of drives) {
    assert.ok(km > 0 && low > 0 && high >= low && /^https:/.test(url), `${from} to ${to}`);
    const { hours, miles } = core.legInfo(from, to), by = hours < low ? hours / low - 1 : hours > high ? hours / high - 1 : 0;
    off.push(by);
    assert.ok(Math.abs(by) < 0.35 && Math.abs(miles * 1.609 / km - 1) < 0.4, `${from} to ${to}: ${hours.toFixed(1)} h, published ${low} to ${high}; ${miles} miles, ${km} km`);
  }
  off.sort((a, b) => a - b);
  assert.ok(Math.abs(off[off.length >> 1]) < 0.05, `half of them are ${off[off.length >> 1]} off or more`);
  assert.ok(off.filter(x => Math.abs(x) <= 0.1).length >= off.length * 0.7, `${off.filter(x => Math.abs(x) <= 0.1).length} of ${off.length} within a tenth`);
  // a mountain road is not driven like a motorway
  const mph = (a, b) => { const leg = core.legInfo(a, b); return leg.miles / leg.hours; };
  assert.ok(mph('leh', 'manali') < 35 && mph('kathmandu', 'pokhara') < 32 && mph('paris', 'nice') > 55);
  // one look at the range says about the same as the drives do
  assert.ok(core.crowMph('la') > 40 && core.crowMph('leh') < 20 && core.crowMph('') === 40);
});

test('the order goes by driving time, not by the straight line, and never flies more for it', () => {
  const hours = route => route.slice(1).reduce((s, b, i) => s + core.legInfo(route[i], b).hours, 0), flights = route => route.slice(1).filter((b, i) => core.legInfo(route[i], b).sea === 'flight').length;
  // The canyon country above Arequipa lies before Lake Titicaca, and Sequoia next to Kings Canyon.
  const peru = core.optimizeRoute(core.tour('pe_south').stops, 'lima', 'cusco'), parks = core.optimizeRoute(core.tour('us_caparks').stops, 'la');
  assert.ok(peru.indexOf('colca') < peru.indexOf('puno'), peru.join(' '));
  assert.equal(Math.abs(parks.indexOf('kings') - parks.indexOf('seq')), 1, parks.join(' '));
  for (const x of core.TOURS) {
    const route = core.optimizeRoute(x.stops, x.origin, x.end || x.origin);
    assert.deepEqual([...new Set(route)].sort(), [...new Set([x.origin, ...x.stops])].sort(), x.id);
    // no neighbouring pair is better the other way round, unless that would mean another flight
    for (let i = 1; i < route.length - 2; i++) {
      const other = [...route.slice(0, i), route[i + 1], route[i], ...route.slice(i + 2)];
      assert.ok(hours(other) > hours(route) - 0.2 || flights(other) > flights(route) || other.some((b, k) => k && core.legInfo(other[k - 1], b).sea) || other.some((b, k) => k && !core.legInfo(other[k - 1], b).sea && !core.roadBetween(other[k - 1], b)), `${x.id}: ${route[i]} and ${route[i + 1]}`);
    }
  }
});

test('a trip can end somewhere else, and visits every stop once', () => {
  for (const [a, b] of [['la', 'sf'], ['seattle', 'denver'], ['london', 'paris'], ['tokyo', 'kyoto']]) {
    const near = core.nearbyIds(a).slice(0, 7), ids = [...new Set([a, ...near, b])];
    const route = core.optimizeRoute(ids, a, b);
    assert.equal(route[0], a);
    assert.equal(route.at(-1), b);
    assert.deepEqual([...route].sort(), [...ids].sort());
    const plan = core.buildItinerary({ origin: a, end: b, selectedIds: ids, idealHours: 6, limitHours: 9 });
    assert.equal(plan.days.at(-1).legs.at(-1).to, b);
  }
  const loop = core.buildItinerary(west), back = core.buildItinerary({ ...west, reverse: true });
  assert.deepEqual(back.route, [...loop.route].reverse());
});

test('planning by days keeps to the days, the radius and the border', () => {
  for (const origin of ['la', 'denver', 'miami', 'sandiego', 'vancouver', 'paris', 'osaka', 'sydney'].filter(id => D.POIS[id])) for (const days of [2, 4, 9]) for (const radius of [150, 400]) {
    const r = core.planTrip({ origin, days, radius, idealHours: 6, limitHours: 9, safetyWeight: 60, mixPct: 50 });
    if (r.route.length < 2) continue;
    assert.ok(r.days.length <= days, `${origin} ${days}`);
    for (const id of r.route) {
      assert.ok(core.straightMiles(D.POIS[origin], D.POIS[id]) <= radius + 1, `${origin} ${id}`);
      if (core.continentOf(D.POIS[origin]) === 'NA') assert.equal(core.countryOf(D.POIS[id]), core.countryOf(D.POIS[origin]), `${origin} ${id}`);
    }
  }
  const vegas = core.planTrip({ origin: 'la', via: 'lv', days: 4, radius: 275, idealHours: 6, limitHours: 9, safetyWeight: 60, mixPct: 50 });
  assert.ok(vegas.route.includes('lv') && vegas.route[0] === 'la' && vegas.route.at(-1) === 'la');
  assert.ok(core.planTrip({ origin: 'la', end: 'nyc', days: 2, radius: 100, idealHours: 6, limitHours: 9, safetyWeight: 60, mixPct: 50 }).minDays > 2);
});

test('the days asked for are filled: first with a wider range, then with days at the stops', () => {
  const ask = { idealHours: 8.5, limitHours: 9, safetyWeight: 75, mixPct: 20 };
  // free days depend on how long the sources say to stay, and on the sights of each city
  const all = addSights({ ...D, CITY_ATTRACTIONS: { ...D.CITY_ATTRACTIONS }, STAYS: JSON.parse(read('data/stays.json')) }, SEE);
  const core = new Function(read('src/core.js') + ';return createCore')()(all);
  const at = d => d.stay || d.legs.at(-1).to;
  for (const [origin, end, days, extra] of [['beijing', 'shanghai', 8], ['beijing', 'shanghai', 8, { originPlay: true }], ['seoul', 'busan', 7], ['paris', '', 9], ['la', 'sf', 12]]) {
    const near = core.planTrip({ ...ask, ...extra, origin, end, days, radius: 150 }), r = core.planTrip({ ...ask, ...extra, origin, end, days, radius: 150, widest: end ? 400 : 1000 });
    assert.ok(r.driving >= near.driving && r.radius >= near.radius);
    assert.equal(r.days.length, days, `${origin} ${end}`);
    assert.equal(r.days.filter(d => !d.stay).length, r.driving - (extra ? 1 : 0));
    const own = r.days.filter((d, i) => d.stay && !(extra && i === 0));
    r.days.forEach((d, i) => { if (own.includes(d)) assert.equal(at(d), at(r.days[i - 1]), 'a free day follows the night spent there'); });
    for (const id of new Set(own.map(at))) assert.ok(own.filter(d => at(d) === id).length <= 2, id);
    if (!extra) assert.ok(own.every(d => at(d) !== origin), 'no day off at home');
    if (r.radius > 150) for (const id of r.route) assert.ok(!core.seaLegType(origin, id) || end && !core.seaLegType(end, id), `${id} is across the water`);
  }
  // free days are time to see what was shut the evening before
  const plan = core.planTrip({ ...ask, origin: 'beijing', end: 'shanghai', days: 8, radius: 150, widest: 400 }), c = core.clock(plan, { today: '2027-05-03', departHour: 9 });
  plan.days.forEach((d, i) => { if (d.stay) assert.equal(c.days[i].morning, null); });
});

test('a road driven the other way is named the other way', () => {
  for (const [there, back] of [
    ['SR-60 E ➔ I-15 N (推薦走 60 號接 I-15)', 'I-15 S ➔ SR-60 W'], ['US-101 N (文圖拉海岸)', 'US-101 S (文圖拉海岸)'],
    ['I-10 E (Casa Grande ➔ 土桑)', 'I-10 W (土桑 ➔ Casa Grande)'], ['M1 → A1(M) N', 'A1(M) S → M1'], ['Mex 180D Cuota W', 'Mex 180D Cuota E'],
    ['W Gates Pass / Kinney Rd (土桑 ➔ 仙人掌國家公園)', 'W Gates Pass / Kinney Rd (仙人掌國家公園 ➔ 土桑)']
  ]) assert.equal(core.reverseHwy(there), back);
  for (const c of Object.values(D.HWY_CORRIDORS)) assert.doesNotMatch(core.reverseHwy(c.hwy), /undefined|➔\s*$|^\s*➔/, c.hwy);
});

test('sunrise, sunset and time zones are right to a few minutes', () => {
  const at = (id, y, m, d, rise) => timed.sunTime(id, Date.UTC(y, m - 1, d), rise);
  for (const [got, want] of [[at('la', 2026, 6, 21, false), 20 + 8 / 60], [at('la', 2026, 12, 21, false), 16 + 48 / 60], [at('london', 2026, 6, 21, true), 4 + 43 / 60], [at('sydney', 2026, 12, 21, false), 20 + 5 / 60]]) {
    assert.ok(Math.abs(got - want) < 0.1, `${got} ${want}`);
  }
  assert.deepEqual(Object.keys(zones).sort(), P.map(p => p.id).sort());
  for (const id of ['ac', 'hb', 'gc', 'phx']) assert.equal(zones[id], 'America/Phoenix'); // the canyon tours run on Arizona time
  for (const id of Object.keys(hours)) assert.ok(D.POIS[id], id);
});

test('the clock finds closed gates and rush hours, and a new order can fix them', () => {
  // A plan made without knowing any opening hours, looked at by one that does.
  const blind = createCore({ ...D, ZONES: zones });
  const opts = { ...west, today: '2026-12-23', departHour: 13 }, plain = blind.buildItinerary(opts), back = blind.buildItinerary({ ...opts, reverse: true });
  const a = timed.clock(plain, opts), b = timed.clock(back, opts);
  assert.ok(a.issues.some(x => x.kind === 'late' && x.id === 'mv'), 'Monument Valley is closed by evening');
  assert.notEqual(a.score, b.score, 'one way round is smoother than the other');
  const better = timed.retime(opts);
  assert.ok(timed.clock(better, opts).score < Math.min(a.score, b.score));
  assert.deepEqual([...better.route].sort(), [...plain.route].sort());
  assert.ok(!timed.clock(timed.buildItinerary(opts), opts).issues.some(x => x.kind === 'late'), 'a plan that knows the hours leaves the shut stop for the morning');
  // 2027-01-03 is a Sunday: no weekday rush, but the drive home from Las Vegas jams
  const vegas = { origin: 'la', selectedIds: ['la', 'lv'], idealHours: 6, limitHours: 9, departHour: 11, startDate: '2027-01-02' };
  const kinds = timed.clock(core.buildItinerary(vegas), vegas).issues.map(x => x.kind);
  assert.deepEqual(kinds, ['jam']);
});

test('days hold the visits as well as the driving, and every stop is seen once', () => {
  const timed = createCore({ ...D, ZONES: zones, VISIT_HOURS: hours, STAYS: JSON.parse(read('data/stays.json')) });
  const check = (opts, name) => {
    const plan = timed.buildItinerary(opts), c = timed.clock(plan, opts), seen = [];
    const room = Math.min(opts.idealHours + 4, 22 - opts.departHour);
    plan.days.forEach((d, i) => {
      const r = c.days[i], where = `${name} day ${i + 1}`;
      if (d.owed) seen.push(d.stay);
      if (r.morning) seen.push(r.morning);
      d.legs.forEach((l, k) => { if (r.stays[k]) seen.push(l.to); });
      // Only a day of one long stretch may run late: it cannot be made shorter.
      if (d.legs.length > 1) {
        const hours = d.legs.reduce((s, l, k) => s + l.hours + (k < d.legs.length - 1 ? timed.planStay(l.to) : 0), 0) + (r.morning ? timed.planStay(r.morning) : 0);
        assert.ok(hours <= room + 0.01, `${where}: ${hours.toFixed(1)} hours`);
        assert.ok(d.driveHours <= Math.max(opts.idealHours, opts.limitHours) + 0.01, where);
      }
    });
    assert.deepEqual([...new Set(seen)].sort(), [...new Set(plan.route.slice(1, -1))].sort(), name);
    assert.equal(seen.length, new Set(seen).size, `${name}: seen once`);
    return plan;
  };
  for (const r of D.REGION_PRESETS) {
    const ids = [...new Set([r.origin, ...timed.presetStops(r)])];
    if (ids.length > 60) continue;
    for (const startDate of ['2027-01-05', '2027-07-06']) {
      const opts = { origin: r.origin, selectedIds: ids, idealHours: 6.5, limitHours: 9, departHour: 9, startDate }, n = check(opts, r.id).days.length;
      if (ids.length < 20) for (const more of [1, 4]) assert.equal(check({ ...opts, days: n + more, rest: false }, `${r.id}+${more}`).days.length <= n + more, true);
    }
  }
  // Four Corners country in winter: the Grand Canyon is reached at dusk, so it is seen the next morning.
  const opts = { origin: 'phx', selectedIds: ['phx', 'sedona', 'gc', 'mv', 'fourcorners'], idealHours: 6.5, limitHours: 9, departHour: 9, startDate: '2027-01-05' };
  const plan = check(opts, 'winter'), c = timed.clock(plan, opts);
  assert.equal(plan.days[1].morning, 'gc');
  assert.equal(c.days[0].tomorrow, 'late');
  assert.ok(c.days.every(d => d.stops.every(at => at < 20)));
});

test('fees and passes name a source for every stop', () => {
  const S = JSON.parse(read('data/passes.json'));
  assert.match(S.checked, /^\d{4}-\d\d-\d\d$/);
  for (const [id, p] of Object.entries(S.stops)) {
    assert.ok(D.POIS[id], id);
    assert.match(p.url, id === 'wulong' ? /^http:\/\/cqwl\.gov\.cn\// : /^https:\/\//, id); // the district government of Wulong has no secure address
    if (p.atb) assert.ok(['yes', 'no', 'part', 'free', 'unknown'].includes(p.atb), id);
    if (core.countryOf(D.POIS[id]) !== 'US') assert.ok(!p.atb, `${id} is not in the U.S.`);
    for (const k of p.passes || []) assert.ok(S.passes[k], `${id} ${k}`);
  }
  for (const [k, p] of Object.entries(S.passes)) assert.ok(p.name && p.price && p.covers && /^https:/.test(p.url), k);
  // the eleven parks with a surcharge for visitors from abroad (Sequoia and Kings Canyon count as one)
  assert.deepEqual(Object.keys(S.stops).filter(id => S.stops[id].nonresident).sort(),
    ['acadia', 'bryce', 'everglades', 'gc', 'glacier', 'grandteton', 'kings', 'rmnp', 'seq', 'yellowstone', 'yose', 'zion']);
});

test('road lines: real roads between stops, and estimates only where the road map ends', () => {
  const { roadBetween, legInfo, straightMiles } = core;
  // published driving distances, within 7 %
  for (const [a, b, miles] of [['la', 'lv', 270], ['la', 'phx', 373], ['nyc', 'boston', 215], ['denver', 'slc', 520], ['tokyo', 'kyoto', 283]]) {
    assert.ok(Math.abs(legInfo(a, b).miles / miles - 1) < 0.07, `${a}-${b} is ${legInfo(a, b).miles}, expected ${miles}`);
    assert.equal(legInfo(a, b).miles, legInfo(b, a).miles);
  }
  assert.deepEqual(roadBetween('miami', 'nyc').names, ['I-95']);
  const ids = Object.keys(D.POIS);
  let known = 0, all = 0;
  for (const a of ids.filter((_, i) => i % 4 === 0)) for (const b of ids) {
    if (a === b || core.seaLegType(a, b)) { if (a !== b) assert.equal(roadBetween(a, b), null); continue; }
    all++;
    const road = roadBetween(a, b);
    if (!road) continue;
    known++;
    const pts = road.pts(), at = ([lat, lon]) => ({ lat, lon });
    assert.ok(straightMiles(at(pts[0]), D.POIS[a]) < 0.2 && straightMiles(at(pts.at(-1)), D.POIS[b]) < 0.2, `${a}-${b} ends elsewhere`);
    assert.ok(road.miles >= straightMiles(D.POIS[a], D.POIS[b]) * 0.98, `${a}-${b} is shorter than a straight line`);
    assert.ok(road.names.length <= 4);
  }
  assert.ok(known / all > 0.9, `only ${known} of ${all} pairs follow roads`);
  // every preset corridor still has its own names and line
  for (const [key, c] of Object.entries(D.HWY_CORRIDORS)) {
    const [a, b] = key.split('|');
    assert.equal(core.corridor(a, b).hwy, c.hwy);
    assert.ok(core.roadPath(a, b).length >= 2);
  }
});

test('roads in China, Japan, Korea and Taiwan carry the time they take, and stay in the country of the drive', () => {
  const LANDS = ['CN', 'HK', 'MO', 'JP', 'KR', 'TW'], { roads, timed, corridors } = D.ROAD_LINES, east = JSON.parse(read('data/east_roads.json'));
  assert.equal(D.ROAD_LINES.gaps - timed, east.roads.length);
  assert.match(east.source, /OpenStreetMap.*ODbL/);
  assert.match(east.checked, /^\d{4}-\d\d-\d\d$/);
  // the quickest roads in the tool's table are driven at 100 km/h; both figures are rounded
  const tooQuick = (miles, minutes) => (miles - 0.051) * 1.609344 * 0.6 > +minutes + (minutes < 10 ? 0.051 : 0.51);
  for (const row of east.roads) {
    const [a, b, miles, minutes, land, name, line, ...rest] = row.split(' '), where = row.slice(0, 60);
    assert.ok(a !== b && line && !rest.length && LANDS.includes(land), where);
    assert.match(name, /^(-|CA|[A-Z]{1,2}\d+[A-Z]?\d*|(JP|KR|TW):[A-Z]{0,2}\d+[甲乙丙丁線]*)$/u, where); // CA is the Tokyo Bay Aqua-Line
    assert.ok(!tooQuick(miles, minutes), `${where} ${(miles / minutes * 60).toFixed(0)} mph`);
  }
  for (const v of Object.values(east.corridors)) { const [miles, line, minutes] = v.split(' '); assert.ok(line.length > 8 && !tooQuick(miles, minutes) && miles / minutes * 60 > 12, v.slice(0, 20)); }
  // neighbours are joined by these roads, at a speed a car can do there, without leaving the country
  const own = P.filter(p => LANDS.includes(core.countryOf(p)) && p.type !== 'port');
  let legs = 0, wide = 0;
  for (const a of own) {
    const near = own.filter(b => b !== a && !core.seaLegType(a.id, b.id)).sort((x, y) => core.straightMiles(a, x) - core.straightMiles(a, y)).slice(0, 5);
    for (const b of near) {
      const road = core.roadBetween(a.id, b.id), leg = core.legInfo(a.id, b.id), both = [a, b].map(core.countryOf);
      legs++;
      assert.ok(road, `${a.id}-${b.id} has no road`);
      assert.equal(leg.hours, road.hours);
      assert.ok(leg.miles / leg.hours > 8, `${a.id}-${b.id} ${(leg.miles / leg.hours).toFixed(0)} mph`);
      // before planWithin looks at the roads it takes a leg to last this long at least
      assert.ok(leg.hours >= (0.9 * core.straightMiles(a, b) - 10) / 75, `${a.id}-${b.id} ${leg.hours} h`);
      for (const c of core.landsBetween(a.id, b.id)) assert.ok(both.includes(c) || c === 'MO' && both.includes('HK'), `${a.id}-${b.id} goes through ${c}`);
      if (leg.miles > 3 * core.straightMiles(a, b)) wide++;
    }
  }
  assert.ok(legs > 1500 && wide / legs < 0.04, `${wide} of ${legs} ways are three times the straight line`);
  // published times: Sapporo's tourist office (4 h 20), Xinhua on the Ya'an-Kangding motorway (3.5 h), Rome2rio (2 h 16), Tripool (2 to 2.5 h)
  for (const [a, b, hours] of [['sapporo', 'hakodate', 4.33], ['chengdu', 'kangding', 3.5], ['seoul', 'sokcho', 2.27], ['chiayi', 'alishan', 2.25]]) {
    const h = core.legInfo(a, b).hours;
    assert.ok(Math.abs(h / hours - 1) < 0.25, `${a}-${b} ${h.toFixed(1)} h, published ${hours}`);
  }
  // no long way round for a few minutes: each of these once went 35 to 160 miles further, over roads that many drives share
  for (const [a, b, most] of [['matsumoto', 'tateyama', 105], ['fukuoka', 'izumo', 235], ['iseshima', 'shirahama', 140], ['danba', 'jiuzhaigou', 360], ['beijing', 'xian', 675]]) {
    assert.ok(core.legInfo(a, b).miles < most, `${a}-${b} ${core.legInfo(a, b).miles} mi`);
  }
  // but none through the gorge of Taroko, which opens five times a day only
  for (const [a, b] of [['taroko', 'sunmoonlake'], ['taroko', 'wulingfarm'], ['taroko', 'taichung']]) {
    assert.ok(!core.roadPath(a, b).some(([lat, lon]) => lat > 24.1 && lat < 24.25 && lon > 121.48 && lon < 121.58), `${a}-${b}`);
  }
  // where the car takes a ship instead of a very long way round
  for (const [a, b] of [['dalian', 'yantai'], ['beppu', 'uwajima'], ['kunisaki', 'matsuyama'], ['zhanjiang', 'haikou']]) assert.equal(core.seaLegType(a, b), 'ferry', `${a}-${b}`);
});

test('park roads: dates, names and lines hold together', () => {
  const G = JSON.parse(read('data/parks.json')).parks, R = JSON.parse(read('data/park_roads.json'));
  assert.deepEqual(Object.keys(R.parks).sort(), Object.keys(G).sort());
  const day = s => Date.parse(s), winter = { from: '11-15', to: '05-31' };
  assert.equal(core.roadSpan(winter, day('2027-01-10')).shut, true);
  assert.equal(core.roadSpan(winter, day('2027-07-10')).shut, false);
  assert.equal(core.roadSpan(winter, day('2027-07-10')).from, day('2027-11-15'));
  assert.equal(core.roadSpan({ from: '03-01', to: '06-30', year: 2027 }, day('2028-04-01')).shut, false);
  for (const [id, g] of Object.entries(R.parks)) {
    const box = [...G[id].entrances, ...G[id].viewpoints], near = ([lat, lon]) => box.some(p => Math.abs(p.lat - lat) < 0.7 && Math.abs(p.lon - lon) < 1);
    for (const r of g.roads) {
      assert.match(r.from, /^\d\d-\d\d$/); assert.match(r.to, /^\d\d-\d\d$/);
      assert.ok(!Number.isNaN(day(`2027-${r.from}`)) && !Number.isNaN(day(`2027-${r.to}`)), `${id} ${r.name}`);
      assert.ok(['shut', 'limited'].includes(r.kind) && r.how && /^https:/.test(r.url), `${id} ${r.name}`);
      for (const l of r.line || []) assert.ok(core.decodeLine(l).every(near), `${id} ${r.name} is far from the park`);
      if (r.open) assert.equal(r.kind, 'shut', `${id} ${r.name}`); // it is shown as closed until further notice
      if (r.guess) assert.ok(!r.fixed && !r.open, `${id} ${r.name}`);
      if (r.through) assert.ok(r.line?.length, `${id} ${r.name}`);
    }
    if (g.gate) assert.ok(G[id].entrances.some(e => e.name === g.gate.name), `${id} ${g.gate.name}`);
    if (g.drive) {
      assert.ok(g.drive.stops.length && g.drive.stops.every(n => G[id].viewpoints.some(v => v.name === n)), id);
      assert.ok(g.drive.line?.length && g.drive.line.every(l => core.decodeLine(l).every(near)), `${id} drive`);
    }
  }
  // the year is the one a closure starts in
  const titus = R.parks.dv.roads.find(r => r.name.includes('Titus'));
  assert.deepEqual(['2027-01-15', '2027-07-15', '2027-12-15'].map(d => core.roadSpan(titus, day(d)).shut), [true, false, false]);
  // map() hands over an index as well, which must not change the scale
  assert.deepEqual([R.parks.glacier.drive.line[0]].map(core.decodeLine)[0], core.decodeLine(R.parks.glacier.drive.line[0]));
  const sun = R.parks.glacier.roads.find(r => r.name.endsWith('Going-to-the-Sun Road'));
  assert.ok(sun.line.some(l => core.followsRoad('glacier', 'waterton', core.decodeLine(l))));
  assert.ok(!sun.line.some(l => core.followsRoad('la', 'lv', core.decodeLine(l))));
});

const day = s => Date.parse(s), shutOn = d => D.WINTER.roads.flatMap((r, i) => core.roadSpan(r, day(d)).shut ? [i] : []);
const during = (d, make) => { core.season(d ? shutOn(d) : []); try { return make(); } finally { core.season([]); } };
const roadNames = list => (list || []).map(i => D.WINTER.roads[i].name.match(/[A-Z][^\u2e80-\u9fff\uff00-\uffef]*$/)[0]);

test('mountain roads that are shut in winter have dates, a source and a line, and the drives that follow them are known', () => {
  const W = JSON.parse(read('data/winter_roads.json'));
  assert.match(W.checked, /^\d{4}-\d\d-\d\d$/);
  for (const r of W.roads) {
    assert.ok(/^\d\d-\d\d$/.test(r.from) && /^\d\d-\d\d$/.test(r.to) && !Number.isNaN(day(`2027-${r.from}`)) && !Number.isNaN(day(`2027-${r.to}`)), r.name);
    assert.ok(r.stretch && r.title && /^https:/.test(r.url) && r.line.length, r.name);
    const south = r.name.includes('Agua Negra'); // its winter is the other half of the year
    if (!r.year) assert.deepEqual(['2027-01-20', '2027-07-20'].map(d => core.roadSpan(r, day(d)).shut), [!south, south], r.name);
    // the lines pass the points they were drawn through; only the Duku's fifth, on the pass above its tunnel, lies off the road
    const line = r.line.flatMap(l => core.decodeLine(l)).map(([lat, lon]) => ({ lat, lon }));
    assert.ok(r.via.filter(([lat, lon]) => Math.min(...line.map(p => core.straightMiles({ lat, lon }, p))) > 3).length <= (r.ref === 'G217' ? 1 : 0), r.name);
    assert.match(r.name, /^[\u2e80-\u9fff].*[A-Z][^\u2e80-\u9fff\uff00-\uffef]+$/); // a Chinese name, then one for the other languages
  }
  const on = (a, b) => roadNames(core.roadBetween(a, b).over);
  for (const [a, b, ...names] of [['kusatsu', 'nagano', 'Route 292, Shiga-Kusatsu Highway'], ['nikko', 'oze', 'Route 120, Konsei Pass'], ['bayanbulak', 'kuqa', 'Duku Highway (G217)'], ['yose', 'dv', 'Tioga Road (CA-120)'],
    ['aspen', 'denver', 'Independence Pass (CO-82)'], ['interlaken', 'milan', 'Susten Pass'], ['tokyo', 'kyoto'], ['nikko', 'tokyo'], ['urumqi', 'turpan'], ['narati', 'urumqi'], ['la', 'lv'], ['zurich', 'milan']]) {
    assert.deepEqual(on(a, b), names, `${a} ${b}`);
    assert.deepEqual(on(b, a), names, `${b} ${a}`);
  }
});

test('the ways round are true to their roads, and every drive over a shut road takes one or says there is none', () => {
  assert.match(WAYS.checked, /^\d{4}-\d\d-\d\d$/);
  for (const w of WAYS.ways) {
    const [a, b, miles, minutes, , , line] = w.row.split(' '), usual = D.POIS[b] && core.roadBetween(a, b);
    const pts = core.decodeLine(line).map(([lat, lon]) => ({ lat: lat * 10, lon: lon * 10 })), long = pts.reduce((sum, p, i) => i ? sum + core.straightMiles(pts[i - 1], p) : 0, 0);
    assert.ok(long < miles * 1.03 && long > miles * 0.6, `${a} ${b}: ${long} of ${miles}`);
    assert.ok(miles / minutes * 60 > 15 && miles / minutes * 60 < 75, `${a} ${b}`);
    if (!usual) continue;
    // It is only taken while the usual road is shut, and never runs over a road shut at the same time.
    assert.ok(usual.over.some(i => w.instead.includes(D.WINTER.roads[i].name)), `${a} ${b}`);
    for (const [end, id] of [[pts[0], a], [pts.at(-1), b]]) assert.ok(w.at?.[id] || core.straightMiles(end, D.POIS[id]) < 8, `${a} ${b} ${id}`);
  }
  const pairs = WAYS.ways.map(w => w.row.split(' ', 2)).filter(([, b]) => D.POIS[b]);
  for (const date of ['2027-01-15', '2027-04-25', '2027-05-25', '2027-07-20', '2027-10-28', '2027-11-20']) {
    const shut = shutOn(date), usual = new Map(pairs.map(([a, b]) => [`${a}|${b}`, core.roadBetween(a, b)]));
    during(date, () => {
      for (const [a, b] of pairs) {
        const r = core.roadBetween(a, b), was = usual.get(`${a}|${b}`), key = `${date} ${a} ${b}`;
        if (!was.over.some(i => shut.includes(i))) { assert.equal(r.miles, was.miles, key); continue; }
        if (b === 'manali' && r.blocked) continue; // see below
        assert.ok(r.round && !r.blocked && !r.over.some(i => shut.includes(i)), key);
        assert.ok(Math.abs(r.miles - was.miles - r.round.miles) < 0.01 && r.round.shut.length, key);
        assert.deepEqual([core.roadBetween(b, a).miles, core.roadBetween(b, a).round], [r.miles, r.round], key);
      }
    });
  }
  // No road leads to Leh in winter but the one through Kashmir, which no trip may take, and none at any time through Tibet.
  for (const a of ['manali', 'delhi', 'amritsar']) during('2027-01-15', () => assert.ok(core.roadBetween(a, 'leh').blocked.length, a));
  assert.ok(!core.roadBetween('leh', 'kathmandu').lands.some(([code]) => code === 'CN'));
});

test('a trip with a date avoids the roads that are shut then, and counts the way round', () => {
  const drive = (startDate, more) => core.buildItinerary({ origin: 'reno', end: 'dv', selectedIds: ['reno', 'yose', 'dv'], idealHours: 6, limitHours: 9, startDate, days: 5, ...more });
  const legs = p => p.days.flatMap(d => d.legs), sum = p => p.days.reduce((n, d) => n + d.miles, 0), has = (l, name) => roadNames([...(l.over || []), ...(l.round?.shut || [])]).some(n => n.includes(name));
  const [winter, summer, any] = ['2027-01-15', '2027-07-15', ''].map(d => drive(d));
  for (const p of [winter, summer, any]) assert.deepEqual(p.route, ['reno', 'yose', 'dv']);
  assert.deepEqual([any.shut, summer.shut.filter(i => D.WINTER.roads[i].name.includes('Tioga'))], [[], []]);
  assert.ok(legs(winter).length && legs(winter).every(l => has(l, 'Tioga') && l.round.miles > 50 && l.round.hours > 0.5 && !l.over.length));
  assert.ok(legs(summer).every(l => has(l, 'Tioga') && !l.round));
  assert.equal(sum(summer), sum(any));
  assert.ok(sum(winter) > sum(any) + 150, `${sum(winter)} ${sum(any)}`);
  assert.equal(core.roadBetween('yose', 'dv').round, undefined, 'the season of one trip does not stay for the next');
  // A trip that sets out while a road is still open and meets it on a day it is shut goes round it as well.
  const late = drive('2027-10-10', { origin: 'la', end: 'dv', selectedIds: ['la', 'sf', 'yose', 'dv'], limitHours: 7, days: 9 });
  for (const [k, d] of late.days.entries()) for (const l of d.legs) assert.ok(!l.over?.some(i => core.roadSpan(D.WINTER.roads[i], day('2027-10-10') + k * 864e5).shut), l.to);
  // The planner picks no stop whose own road is shut, unless it is asked for by name; and what it picks, it drives by open roads.
  for (const [origin, date, days] of [['denver', '2027-01-15', 8], ['munich', '2027-01-15', 7], ['yellowstone', '2027-05-01', 9], ['sf', '2027-02-01', 10], ['urumqi', '2027-01-10', 9]]) {
    const plan = core.planTrip({ origin, days, startDate: date, idealHours: 6, limitHours: 9, radius: 900, safetyWeight: 60, mixPct: 50 });
    assert.ok(plan.route.length > 2 && !plan.route.includes('grossglockner'), origin);
    for (const [k, d] of plan.days.entries()) for (const l of d.legs) assert.ok(!l.blocked && !l.over?.some(i => core.roadSpan(D.WINTER.roads[i], day(date) + k * 864e5).shut), `${origin} ${l.from} ${l.to}`);
  }
});

const UNI = JSON.parse(read('data/universities.json'));
const withUnis = addCampuses({ ...D, POIS: { ...D.POIS }, ZONES: {} }, UNI);
const uni = new Function(read('src/core.js') + ';return createCore')()(withUnis);

test('universities: both rankings are complete and every entry is usable', () => {
  const all = Object.entries(UNI.list), ranked = k => all.filter(([, u]) => u[k]);
  assert.equal(ranked('qs').length, 200);
  assert.equal(ranked('us').length, 108); // the last place is shared
  // a place shared by n universities leaves the next n - 1 places empty
  for (const k of ['qs', 'us']) {
    const places = ranked(k).map(([, u]) => u[k]).sort((a, b) => a - b);
    // both copies of the QS table read 97, 97, 98, 98, 100: from there on its numbers run one behind
    places.forEach((n, i) => assert.ok(i && places[i - 1] === n || n === i + 1 || k === 'qs' && n >= 98 && n === i, `${k} ${n}`));
  }
  assert.match(UNI.checked, /^\d{4}-\d\d-\d\d$/);
  for (const [id, u] of all) {
    assert.ok(uni.continentOf(u) && Math.abs(u.lat) < 70 && Math.abs(u.lon) <= 180, id);
    assert.match(u.name, /^[^A-Za-z]*\p{Script=Han}/u, id);
    assert.ok(u.name.endsWith(u.latin) && u.why && u.town && /^https?:/.test(u.url), id);
    assert.ok(u.sources.length && u.sources.every(s => s.title && /^https?:/.test(s.url)), id);
    assert.ok(!u.enter || ['open', 'id', 'book', 'limited'].includes(u.enter), id);
    assert.ok(!('safety' in u), `${id} must not carry a made-up safety score`);
    if (/^[A-Z]{2}$/.test(u.state)) assert.match(u.zone, /^(America|Pacific)\//, id);
    new Intl.DateTimeFormat('en', { timeZone: u.zone });
  }
});

test('universities change nothing for those who did not ask for them', () => {
  const opts = { days: 5, radius: 400, idealHours: 6, limitHours: 9, safetyWeight: 60, mixPct: 50 };
  for (const states of [[], ['CA'], ['MA', 'NY'], ['EU-UK']]) assert.deepEqual(uni.poisInStates(states).map(p => p.id), core.poisInStates(states).map(p => p.id));
  for (const origin of ['la', 'nyc', 'london']) {
    const ids = c => JSON.stringify(c.planTrip({ ...opts, origin }));
    assert.equal(ids(uni), ids(core));
  }
});

test('a university is reached by road from the cities around it', () => {
  const id = name => Object.keys(UNI.list).find(k => UNI.list[k].latin === name);
  const mit = id('Massachusetts Institute of Technology'), harvard = id('Harvard University'), stanford = id('Stanford University');
  for (const [a, b, lo, hi] of [['boston', mit, 1, 12], [mit, harvard, 0.5, 12], ['sf', stanford, 25, 55], ['la', stanford, 320, 420], [stanford, mit, 2900, 3500]]) {
    const road = uni.roadBetween(a, b);
    assert.ok(road && road.miles > lo && road.miles < hi, `${a} to ${b}: ${road?.miles}`);
    const line = road.pts(), near = (q, p) => Math.hypot(q[0] - p.lat, q[1] - p.lon) < 0.02;
    assert.ok(near(line[0], withUnis.POIS[a]) && near(line.at(-1), withUnis.POIS[b]), `${a} to ${b} must start and end at its stops`);
  }
  // joining universities leaves the roads between other stops alone
  assert.equal(uni.roadBetween('sf', 'la').miles, core.roadBetween('sf', 'la').miles);
  const leg = uni.seaLegType;
  assert.ok(!leg(id("Queen's University Belfast"), id('Trinity College Dublin')), 'one island');
  assert.ok(leg('london', id('Trinity College Dublin')), 'across the Irish Sea');
  assert.ok(!leg('auckland', id('University of Auckland')), 'same city');
});

const CRUISE = JSON.parse(read('data/cruise.json'));
const CALLS = JSON.parse(read('data/cruise_calls.json'));
const withPorts = addPorts({ ...D, POIS: { ...D.POIS }, ZONES: {} }, CRUISE, JSON.parse(read('data/port_roads.json')), CALLS, JSON.parse(read('data/road_times.json')));
const sea = new Function(read('src/core.js') + ';return createCore')()(withPorts);
const SAY = text.STRINGS, isDay = s => /^20\d\d-\d\d-\d\d$/.test(s) && s <= CRUISE.checked, isLink = x => /^https:\/\/\S+$/.test(x.url) && x.title;

test('cruise ports: every cruise names where it goes, when, for how long and who sails it, with a page', () => {
  const ports = Object.entries(CRUISE.ports);
  assert.ok(ports.length >= 45, `only ${ports.length} ports`);
  assert.ok(isDay(CRUISE.checked));
  for (const [key, port] of ports) {
    const id = `port_${key}`, p = withPorts.POIS[id], near = withPorts.POIS[p.near];
    assert.equal(p.type, 'port', id);
    assert.match(p.name, /^[^A-Za-z]*\p{Script=Han}/u, id);
    assert.ok(p.name.endsWith(port.latin) && isLink({ url: port.url, title: port.latin }), id);
    assert.ok(near && near.type !== 'port' && near.type !== 'campus' && sea.straightMiles(p, near) < 100, `${id} is ${sea.straightMiles(p, near)} miles from ${p.near}`);
    assert.ok(!('safety' in p), `${id} must not carry a made-up safety score`);
    assert.ok(port.terminals.length && port.terminals.every(x => x.name && sea.straightMiles(p, x) < 15), `${id}: terminals`);
    assert.ok(port.season.length && port.season.every(m => m >= 1 && m <= 12), `${id}: season`);
    assert.ok(port.schedule ? isLink(port.schedule) : port.schedule_none, `${id}: schedule`);
    assert.ok(port.parking ? isLink(port.parking) && port.parking.text : port.parking_none, `${id}: parking`);
    assert.ok(port.sources.length && port.sources.every(isLink), `${id}: sources`);
    assert.ok(port.trips.length >= 1 && port.trips.length <= 8, `${id}: trips`);
    for (const x of port.trips) {
      const where = `${id} ${x.name}`;
      assert.ok(SAY[`cr_${x.region}`] && x.name && x.calls.length && isLink(x), where);
      assert.ok(x.nights[0] >= 1 && x.nights[0] <= x.nights[1] && x.months.every(m => m >= 1 && m <= 12), where);
      assert.ok(x.lines.length || x.others?.length, `${where}: who sails it`);
      for (const k of x.lines) assert.ok(CRUISE.lines[k], `${where}: ${k}`);
      if (x.price) assert.ok(x.price.from > 0 && /^[A-Z]{3}$/.test(x.price.cur) && SAY[`cabin_${x.price.cabin}`] && isDay(x.price.seen) && isLink(x.price), `${where}: price`);
    }
  }
});

test('cruise lines: emergency numbers to dial, and each safety record with an official source', () => {
  const lines = Object.entries(CRUISE.lines);
  assert.ok(lines.length >= 22, `only ${lines.length} lines`);
  // every line opens from any port card; most also sail from one of the ports
  const sailed = new Set(Object.values(CRUISE.ports).flatMap(p => p.trips.flatMap(x => x.lines)));
  assert.ok(sailed.size >= 16, `only ${sailed.size} lines sail from the ports`);
  for (const [id, l] of lines) {
    assert.match(l.name.slice(0, -l.latin.length), /\p{Script=Han}/u, id);
    assert.ok(l.name.endsWith(l.latin) && l.group && SAY[`tier_${l.tier}`] && /^https:\/\//.test(l.url), id);
    assert.ok(l.regions.length && l.regions.every(r => SAY[`cr_${r}`]), `${id}: regions`);
    assert.ok(Array.isArray(l.emergency), `${id}: emergency`);
    for (const e of l.emergency) assert.ok(SAY[`crFor_${e.for}`] && /^\+?\d{3,16}$/.test(e.tel) && e.show && e.note && isLink(e), `${id}: ${e.show}`);
    for (const x of [...l.incidents, ...l.actions]) assert.ok(x.year >= 1990 && x.what && isLink(x), `${id}: ${x.what}`);
    for (const x of l.incidents) assert.ok(Number.isInteger(x.deaths) && x.ship, `${id}: ${x.what}`);
    for (const x of l.vsp || []) assert.ok(Number.isInteger(x.score) && x.score <= 100 && isDay(x.date), `${id}: ${x.ship}`);
    assert.ok(l.sources.length && l.sources.every(isLink), `${id}: sources`);
    assert.ok(!('score' in l) && !('safety' in l), `${id} must not be given one safety score`);
  }
  assert.ok(isLink(CRUISE.vsp) && isDay(CRUISE.vsp.seen));
  assert.ok(lines.reduce((n, [, l]) => n + (l.vsp || []).length, 0) >= 100, 'sanitation scores');
  assert.equal(CRUISE.cvssa.quarters.length, 4);
  assert.ok(CRUISE.cvssa.quarters.every(q => /^20\d\dQ[1-4]$/.test(q.q) && isLink(q)));
});

test('cruise ports change nothing for those who did not ask for them', () => {
  const opts = { days: 5, radius: 400, idealHours: 6, limitHours: 9, safetyWeight: 60, mixPct: 50 };
  for (const states of [[], ['WA'], ['FL', 'GA'], ['EU-UK'], ['EA-JP']]) assert.deepEqual(sea.poisInStates(states).map(p => p.id), core.poisInStates(states).map(p => p.id));
  for (const origin of ['seattle', 'miami', 'london', 'sydney']) {
    const ids = c => JSON.stringify(c.planTrip({ ...opts, origin }));
    assert.equal(ids(sea), ids(core));
  }
});

test('a cruise port is reached by road, and a trip can start or end there', () => {
  // every port is on its nearest stop's side of the water; where the road map misses its road (Shanghai) the leg is estimated from the straight line
  const ports = Object.values(withPorts.POIS).filter(p => p.type === 'port');
  for (const p of ports) assert.ok(!sea.seaLegType(p.id, p.near), `${p.id} to ${p.near} by road`);
  const off = ports.filter(p => !sea.roadBetween(p.id, p.near)).map(p => p.id);
  assert.ok(off.length <= 2, `no road from ${off}`);
  for (const [a, b, lo, hi] of [['seattle', 'port_seattle', 0.3, 12], ['miami', 'port_miami', 0.3, 15], ['port_vancouver', 'seattle', 110, 170], ['houston', 'port_galveston', 45, 70], ['orlando', 'port_tampa', 70, 100], ['auckland', 'port_auckland', 0.3, 8], ['london', 'port_southampton', 60, 100], ['port_barcelona', 'barcelona', 0.3, 10]]) {
    const road = sea.roadBetween(a, b);
    assert.ok(road && road.miles > lo && road.miles < hi, `${a} to ${b}: ${road?.miles}`);
  }
  assert.equal(sea.roadBetween('seattle', 'sf').miles, core.roadBetween('seattle', 'sf').miles);
  const opts = { days: 4, radius: 300, idealHours: 6, limitHours: 9, safetyWeight: 60, mixPct: 50 };
  const from = sea.planTrip({ ...opts, origin: 'port_seattle' });
  assert.equal(from.route[0], 'port_seattle');
  // a loop comes back to the ship's port; no port is a stop on the way
  assert.ok(from.route.length > 2 && from.route.slice(1, -1).every(id => withPorts.POIS[id].type !== 'port') && from.route.at(-1) === 'port_seattle', JSON.stringify(from.route));
  const to = sea.buildItinerary({ ...opts, origin: 'seattle', end: 'port_vancouver', selectedIds: ['seattle', 'olympic', 'port_vancouver'], colorMode: 'day' });
  assert.equal(to.route.at(-1), 'port_vancouver');
  assert.ok(!sea.seaLegType('port_vancouver', 'seattle') && sea.seaLegType('port_sydney', 'auckland'));
});

test('where each cruise calls and ends: a place for every call, with its source', () => {
  assert.deepEqual(Object.keys(CALLS.sources).sort(), ['geonames.org', 'ports.marinelink.com', 'stop:/port:', 'wikidata.org']);
  const ours = src => withPorts.POIS[src.startsWith('stop:') ? src.slice(5) : `port_${src.slice(5)}`];
  for (const [src, [lat, lon]] of Object.entries(CALLS.places)) {
    assert.ok(/^https:\/\/www\.geonames\.org\/\d+$/.test(src) || /^https:\/\/www\.wikidata\.org\/entity\/Q\d+$/.test(src) || /^https:\/\/ports\.marinelink\.com\/ports\/port\/[a-z]+$/.test(src) || /^(stop|port):/.test(src) && ours(src), `${src}: no source`);
    assert.ok(Math.abs(lat) <= 90 && Math.abs(lon) <= 180, src);
    if (/^(stop|port):/.test(src)) assert.ok(Math.abs(lat - ours(src).lat) < 1e-3 && Math.abs(lon - ours(src).lon) < 1e-3, src);
  }
  for (const [key, port] of Object.entries(CRUISE.ports)) for (const x of port.trips) {
    const id = `port_${key}`, trip = withPorts.CRUISE.ports[id].trips.find(y => y.name === x.name), where = `${id} ${x.name}`;
    assert.equal(trip.at.length, x.calls.length, where);
    // the next call is never more than half the world away: a name matched to a place of the same name elsewhere would be
    trip.at.reduce((prev, at) => { assert.ok(sea.straightMiles({ lat: prev[0], lon: prev[1] }, { lat: at[0], lon: at[1] }) < 6500, `${where}: ${at}`); return at; }, [withPorts.POIS[id].lat, withPorts.POIS[id].lon]);
    if (x.to) assert.ok(withPorts.POIS[x.to] && x.to !== id && withPorts.POIS[x.to].type !== 'campus' && !x.ends_at, `${where} ends at ${x.to}`);
    if (x.plan_nights) assert.ok(x.plan_nights[0] >= x.nights[0] && x.plan_nights[1] <= Math.max(x.nights[1], x.plan_nights[0]) && x.plan_note, where);
  }
  const oneWay = Object.values(CRUISE.ports).flatMap(p => p.trips).filter(x => /單程|→|至|往/.test(x.name));
  assert.ok(oneWay.every(x => x.to || x.ends_at || x.plan_nights || /來回/.test(x.name)), oneWay.filter(x => !x.to && !x.ends_at && !x.plan_nights && !/來回/.test(x.name)).map(x => x.name).join(', '));
});

test('a cruise in the trip: the drive stops at the port, a day for each night on board, and goes on where the ship comes in', () => {
  const trip = (id, name) => withPorts.CRUISE.ports[id].trips.find(x => x.name === name);
  const voyage = (id, name, nights) => { const x = trip(id, name); return { port: id, to: x.to || '', nights, at: x.at }; };
  const base = { idealHours: 6.5, limitHours: 9, colorMode: 'day', today: '2027-03-01', departHour: 9 };
  const nightsOf = p => p.days.filter(d => d.cruise?.night).length;
  const check = (p, v, where) => {
    const first = p.days.findIndex(d => d.cruise);
    assert.equal(first, p.voyage.firstNight, where);
    assert.equal(nightsOf(p), v.nights, where);
    assert.deepEqual(p.days.slice(first, first + v.nights).map(d => d.cruise.night), Array.from({ length: v.nights }, (_, i) => i + 1), where);
    const legs = p.days.flatMap(d => d.legs);
    // the car does not sail: no leg joins the two ports, and no port is passed on the way
    assert.ok(!legs.some(l => l.from === v.port && l.to === (v.to || v.port)), where);
    assert.ok(legs.every(l => withPorts.POIS[l.from].type !== 'port' || [v.port, v.to].includes(l.from)), where);
    // before the ship: every leg ends by the morning of boarding, at the port
    const before = p.days.slice(0, first + 1).flatMap(d => d.legs);
    if (before.length) assert.equal(before.at(-1).to, v.port, where);
    assert.ok(p.days[first].driveHours <= 2, `${where}: boarding day drives ${p.days[first].driveHours} h`);
    for (const d of p.days.slice(first + 1, first + v.nights)) assert.equal(d.legs.length, 0, where);
    const ashore = p.days[first + v.nights];
    if (ashore.legs.length) assert.ok(ashore.ashore === (v.to || v.port) && ashore.legs[0].from === (v.to || v.port), where);
    else assert.ok(ashore.cruise?.ashore && first + v.nights === p.days.length - 1, where);
    return p;
  };
  // a round trip: the port goes into the loop where it costs least, and the loop goes on from there
  const lb = voyage('port_longbeach', '墨西哥下加州短程', 4);
  const loop = check(sea.buildItinerary({ ...base, origin: 'la', selectedIds: ['sd', 'lv'], voyage: lb }), lb, 'loop');
  assert.deepEqual(loop.route.filter(id => id === 'port_longbeach').length, 2);
  assert.deepEqual([...new Set(loop.route)].sort(), ['la', 'lv', 'port_longbeach', 'sd']);
  assert.ok(loop.days[0].cruise && loop.days[0].legs.length === 1 && loop.days[0].legs[0].from === 'la', 'Long Beach is close: driven to on the morning of boarding');
  // one way: the drive before it ends at the first port and the drive after it starts at the second
  const north = voyage('port_vancouver', '阿拉斯加灣單程（往北）', 7);
  assert.equal(north.to, 'port_seward');
  const away = check(sea.buildItinerary({ ...base, origin: 'seattle', end: 'anchorage', selectedIds: ['olympic', 'denali'], voyage: north }), north, 'one way');
  assert.deepEqual(away.route, ['seattle', 'olympic', 'port_vancouver', 'port_seward', 'denali', 'anchorage']);
  // a drive over a border, or on a road we can only guess, is not left for the morning of boarding
  for (const d of [loop, away].map(p => p.days[p.voyage.firstNight])) for (const l of d.legs) assert.ok(!l.estimated && sea.countryOf(withPorts.POIS[l.from]) === sea.countryOf(withPorts.POIS[l.to]), JSON.stringify(l));
  assert.equal(away.days[away.voyage.firstNight].legs.length, 0, 'Olympic to Vancouver crosses into Canada');
  // the cruise first, or last
  const start = check(sea.buildItinerary({ ...base, origin: 'port_longbeach', selectedIds: ['sd', 'lv'], voyage: lb }), lb, 'first');
  assert.equal(start.days[0].cruise.night, 1);
  assert.equal(start.days[0].legs.length, 0);
  const last = check(sea.buildItinerary({ ...base, origin: 'lv', end: 'port_longbeach', selectedIds: ['sd'], voyage: lb }), lb, 'last');
  assert.ok(last.days.at(-1).cruise.ashore);
  // the days asked for are filled around the cruise, and every stop is still visited once
  const want = sea.planTrip({ ...base, origin: 'la', via: '', days: 12, radius: 300, safetyWeight: 75, mixPct: 30, widest: 0, voyage: lb });
  check(want, lb, 'planned');
  assert.equal(want.days.length, 12);
  const stops = want.route.filter(id => withPorts.POIS[id].type !== 'port' && id !== 'la');
  assert.equal(new Set(stops).size, stops.length, 'no stop twice');
  assert.equal(sea.retime({ ...base, origin: 'la', selectedIds: want.route, days: 12, startDate: '2027-03-10', voyage: lb }).days.length, 12);
  // the clock walks over the nights on board; the port is no sight to stay at; costs count no ticket for it
  const clock = sea.clock(want, { ...base, origin: 'la', startDate: '2027-03-10' });
  assert.equal(clock.days.length, want.days.length);
  want.days.forEach((d, i) => d.legs.forEach((l, k) => { if (withPorts.POIS[l.to].type === 'port') assert.equal(clock.days[i].stays[k], 0); }));
  const cost = sea.tripCosts(want, { people: 2, usHome: false, litres: 8, diesel: false, own: {}, tollRoads: true, rv: false, dated: true, clock, beds: { rooms: 0, level: 1, own: {} } });
  assert.equal(cost.beds.reduce((s, b) => s + b.nights, 0), want.days.length - 1 - lb.nights, 'the nights on board are paid with the cruise');
  assert.ok(!cost.tickets.some(x => withPorts.POIS[x.id]?.type === 'port'));
  // without a cruise nothing changes
  assert.equal(JSON.stringify(sea.buildItinerary({ ...base, origin: 'la', selectedIds: ['sd', 'lv'], voyage: null })), JSON.stringify(sea.buildItinerary({ ...base, origin: 'la', selectedIds: ['sd', 'lv'] })));
});

test('a cruise is drawn through its calls, and across the date line as two lines', () => {
  const north = withPorts.CRUISE.ports.port_vancouver.trips.find(x => x.to === 'port_seward');
  const [line, ...more] = sea.cruisePaths({ port: 'port_vancouver', to: 'port_seward', at: north.at });
  assert.equal(more.length, 0);
  assert.equal(line.length, north.at.length + 2);
  assert.deepEqual(line.at(-1), [withPorts.POIS.port_seward.lat, withPorts.POIS.port_seward.lon]);
  // Auckland to Fiji and Tonga and back: one line goes the short way over 180°, the other is the same line a world away
  const pacific = sea.cruisePaths({ port: 'port_auckland', to: '', at: [[-17.8, 177.4], [-21.1, -175.2]] });
  assert.equal(pacific.length, 2);
  for (const l of pacific) l.slice(1).forEach(([, lon], i) => assert.ok(Math.abs(lon - l[i][1]) < 180));
  assert.ok(pacific[0].some(([, lon]) => lon > 180) && pacific[1].some(([, lon]) => lon < 0 && lon > -180) || pacific[0].some(([, lon]) => lon < -180));
});

test('city sights: near their city, described, credited and not listed twice', () => {
  const S = addSights({ POIS: D.POIS, CITY_ATTRACTIONS: Object.fromEntries(Object.entries({ ...D.CITY_ATTRACTIONS, ...Object.fromEntries(Object.entries(JSON.parse(read('data/expansion_eu_ea.json')).cities).map(([id, c]) => [id, c.attractions])) }).map(([k, v]) => [k, v || []])) }, SEE).CITY_ATTRACTIONS;
  const cities = Object.values(D.POIS).filter(p => p.type === 'city');
  for (const c of cities) assert.ok(S[c.id]?.length >= 5, `${c.id} has ${S[c.id]?.length || 0} sights`);
  const kinds = ['museum', 'landmark', 'nature', 'view', 'market', 'area', 'beach', 'family', 'show'];
  const plain = a => a.name.match(/^[^A-Za-z]*/)[0].replace(/[\s・·－-]/g, '');
  for (const [id, list] of Object.entries(SEE.cities)) {
    for (const a of list) {
      assert.ok(/\p{Script=Han}/u.test(a.name) && a.why.length >= 12 && kinds.includes(a.kind), `${id} ${a.name}`);
      assert.ok(core.straightMiles(D.POIS[id], a) < 75, `${id} ${a.name} is ${core.straightMiles(D.POIS[id], a).toFixed(0)} miles away`);
      assert.ok(!a.book || ['must', 'advised', 'none'].includes(a.book), `${id} ${a.name}`);
      assert.ok((!a.book && !a.note) || a.sources?.length, `${id} ${a.name}: a rule needs a source`);
      for (const s of a.sources || []) assert.ok(s.title && /^https?:/.test(s.url), `${id} ${a.name}`);
    }
    const names = S[id].map(plain).filter(Boolean);
    assert.equal(new Set(names).size, names.length, `${id} lists a sight twice: ${names.filter((n, i) => names.indexOf(n) !== i)}`);
  }
});

test('a news report or a ticket seller is not called an official page', () => {
  const site = url => markMedia({ POIS: { x: { resUrl: url } } }).POIS.x.media === true;
  for (const u of ['https://gs.ctrip.com/a', 'https://touch.piao.qunar.com/a', 'https://m.thepaper.cn/a', 'https://www.news.cn/a', 'https://news.sina.com.cn/a', 'https://cbgc.scol.com.cn/a', 'https://www.chinanews.com.cn/a', 'https://en.wikivoyage.org/wiki/Kuqa', 'https://rurubu.jp/a', 'https://www.ana.co.jp/a']) assert.ok(site(u), u);
  for (const u of ['https://www.pref.gunma.jp/a', 'https://wlt.sc.gov.cn/a', 'https://www.knps.or.kr/a', 'https://roundtrip.com/a', 'https://www.nps.gov/yell/a', 'https://www.visit-hokkaido.jp/a', 'https://en.jiuzhai.com/a', 'https://goodnews.cn/a']) assert.ok(!site(u), u);
});

test('every stop and every sight has a time to allow, and an estimate never claims a page', () => {
  const T = JSON.parse(read('data/stays.json')), html = read('index.html');
  for (const id of Object.keys(D.POIS)) {
    const s = T.stops[id];
    assert.ok(s?.min > 0 && (!s.max || s.max >= s.min), id);
    assert.equal(s.basis === 'estimate', !s.url, `${id}: a page or an estimate, not both`);
  }
  const all = Object.fromEntries(Object.entries(JSON.parse(read('data/expansion_eu_ea.json')).cities).map(([id, c]) => [id, c.attractions || []]));
  for (const [id, list] of [...Object.entries(D.CITY_ATTRACTIONS), ...Object.entries(SEE.cities)]) all[id] = [...(all[id] || []), ...list];
  const seen = new Set();
  for (const line of read('data/sight_times.txt').split('\n')) {
    if (!line || line[0] === '#') continue;
    const [stop, name, min, max, url, title] = line.split('|'), key = `${stop} ${name}`;
    assert.ok(all[stop].some(a => a.name === name) && !seen.has(key), key);
    seen.add(key);
    // A trip that takes days (the Son Doong expedition, four days) counts 8 hours a day and is shown in days.
    assert.ok(+min > 0 && +min <= 40 && (!max || (+max >= +min && +max <= 40)), `${key} ${min} ${max}`);
    assert.ok(url ? /^https?:/.test(url) && title : max, `${key}: an estimate is a range`);
  }
  // A sight that has shut stays in the file, off the map and without a time.
  assert.equal(seen.size + Object.keys(T.sights).length, Object.values(all).flat().filter(a => !a.gone).length);
  assert.ok(!/daintreemuseum/.test(html), 'that address belongs to a gambling site now');
});

test('corrections to the original cards name their pages and the reason', () => {
  const C = JSON.parse(read('data/card_checks.json')), O = JSON.parse(read('data/sjrt01_full_geo_data.json')).POIS;
  for (const [id, c] of Object.entries(C.stops)) {
    assert.ok(O[id], id);
    assert.ok(c.sources?.length || c.open, `${id}: a page, or why none was found`);
    for (const s of c.sources || []) assert.ok(s.title && /^https?:/.test(s.url), id);
    if (c.fix) assert.ok(c.why && c.sources?.length, `${id}: a correction needs a reason and a page`);
  }
  assert.ok(!/\$8\/人/.test(C.stops.fourcorners.fix.summary) && /每人 US\$10/.test(C.stops.fourcorners.fix.summary));
});

test('the pins that were in the wrong place are moved, with a reason, and the roads and corridors end at the new ones', () => {
  const checks = JSON.parse(read('data/card_checks.json')).stops, raw = JSON.parse(read('data/sjrt01_full_geo_data.json'));
  const moved = Object.keys(checks).filter(id => 'lat' in (checks[id].fix || {})), joined = new Set(D.ROAD_LINES.roads.flatMap(r => r.split(' ', 2)));
  assert.equal(moved.length, 49);
  for (const id of moved) {
    const { fix, why, sources } = checks[id], p = D.POIS[id];
    assert.ok(why.includes('lat, lon: ') && sources.length, `${id}: where it was, where it is and a page`);
    assert.deepEqual([p.lat, p.lon], [fix.lat, fix.lon]);
    assert.ok(core.straightMiles(p, raw.POIS[id]) > 0.5, id);
    for (const [key, c] of Object.entries(D.HWY_CORRIDORS)) {
      const end = key.split('|').indexOf(id);
      if (end >= 0) assert.deepEqual(c.pts.at(end ? -1 : 0), [fix.lat, fix.lon], key);
    }
    // some are the only stop a car can reach there: Kauaʻi, Hawaiʻi Island, Flores, Glacier Bay
    const alone = !P.some(q => q !== p && !core.seaLegType(id, q.id));
    assert.ok(joined.has(id) || Object.keys(D.ROAD_LINES.corridors).some(k => k.split('|').includes(id)) || alone, `${id} is on the road map`);
  }
  // about what the parks and the road signs say
  for (const [a, b, miles] of [['concord', 'boston', 140], ['dv', 'lv', 120], ['miami', 'everglades', 42], ['buffalo', 'niagara_ca', 2], ['seq', 'kings', 30], ['patagonia_cl', 'elcalafate', 170], ['rainier', 'seattle', 105]]) {
    const got = core.legInfo(a, b).miles;
    assert.ok(Math.abs(got - miles) <= Math.max(2, miles * 0.08), `${a} to ${b}: ${got} miles`);
  }
});

test('prices in the texts are read with the right currency', () => {
  const read1 = (text, id) => core.findPrices(text, core.currencyOf(D.POIS[id])).map(x => [x.code, x.low, x.high]);
  assert.deepEqual(read1('門票 600 日圓，大學生 1,000 日圓', 'kyoto'), [['JPY', 600, 600], ['JPY', 1000, 1000]]);
  assert.deepEqual(read1('包車約 US$40–$55/天', 'bali'), [['USD', 40, 55]]);
  assert.deepEqual(read1('15:00 前 NZ$10/hr、之後 $5/hr', 'milfordsound'), [['NZD', 10, 10], ['NZD', 5, 5]]);
  assert.deepEqual(read1('罰 80 至 500 歐元', 'florence'), [['EUR', 80, 500]]);
  assert.deepEqual(read1('最高可罰 30 萬元', 'taipei'), [['TWD', 3e5, 3e5]]);
  // The same word is another currency across a border, and no guess is made where it has no meaning.
  assert.deepEqual([read1('票價 60 元', 'beijing'), read1('票價 60 元', 'macau'), read1('票價 60 元', 'paris')], [[['CNY', 60, 60]], [['MOP', 60, 60]], []]);
  assert.deepEqual(read1('一天 200 克朗', 'copenhagen')[0][0], 'DKK');
  assert.deepEqual(read1('07:00 HST 開搶，2027 年元旦休息，直徑 30 公尺圓頂，407 ETR', 'honolulu'), []);
  // Every currency in the card texts can be told, and simplified text gives the same answer as traditional.
  const T = JSON.parse(read('data/t2s_chars.json')), map = new Map([...T.from].map((c, i) => [c, [...T.to][i]])), simple = s => [...s].map(c => map.get(c) || c).join('');
  let n = 0;
  for (const p of P) for (const s of [p.summary, p.reserve, p.cutoff, p.truth.fact]) {
    const local = core.currencyOf(p), found = core.findPrices(s, local);
    assert.deepEqual(core.findPrices(simple(s), local), found, p.id);
    for (const x of found) assert.ok(/^[A-Z]{3}$/.test(x.code) && x.low >= 0 && x.high >= x.low, p.id);
    n += found.length;
  }
  assert.ok(n > 200, String(n));
});

test('a drive names the countries it only passes, and keeps out of closed ones', () => {
  const through = (a, b) => core.landsBetween(a, b).join(' ');
  assert.equal(through('munich', 'venice'), 'DE AT IT');
  assert.equal(through('venice', 'munich'), 'IT AT DE');
  assert.equal(through('salzburg', 'innsbruck'), 'AT DE', 'the short way between two Austrian cities is German');
  assert.equal(through('budapest', 'sofia'), 'HU RS BG');
  assert.equal(through('paris', 'amsterdam'), 'FR BE NL');
  assert.equal(through('prague', 'vienna'), 'CZ AT');
  assert.equal(through('vilnius', 'warsaw'), 'LT PL', 'not by way of Belarus');
  assert.equal(through('split', 'dubrovnik'), 'HR', 'the bridge goes round the Bosnian coast');
  assert.equal(through('jokulsarlon', 'myvatn'), 'IS');
  assert.equal(through('hongkong', 'macau'), 'HK MO');
  assert.equal(through('la', 'lv'), 'US');
  assert.equal(D.ROAD_COUNTRIES.roads.split(',').length, D.ROAD_LINES.roads.length);
  const near = P.filter(p => ['EU', 'EA'].includes(core.continentOf(p)));
  for (const a of near) for (const b of near) {
    if (a.id >= b.id || core.straightMiles(a, b) > 500 || core.seaLegType(a.id, b.id)) continue;
    const shut = [a, b].some(p => core.countryOf(p) === 'UA') ? ['BY', 'RU', 'KP', 'IR'] : ['BY', 'UA', 'RU', 'KP', 'IR'];
    for (const c of core.landsBetween(a.id, b.id)) assert.ok(!shut.includes(c), `${a.id} ${b.id} ${c}`);
  }
  // Without the country data the road map still works.
  const plain = createCore({ ...D, ROAD_COUNTRIES: undefined });
  assert.equal(plain.roadBetween('munich', 'venice').miles, core.roadBetween('munich', 'venice').miles);
});

test('driving rules cover every country a trip can reach', () => {
  const { countries } = DRIVING, needed = new Set(P.map(core.countryAt));
  for (const p of Object.values(JSON.parse(read('data/universities.json')).list)) if (p.state && !p.skip) needed.add(core.countryOf(p));
  const passed = new Set(D.ROAD_COUNTRIES.roads.split(/[, ]/).map(x => x.slice(0, 2)).filter(Boolean));
  for (const c of [...needed, ...['LI', 'RS', 'MK', 'AL', 'XK'].filter(x => passed.has(x))]) assert.ok(countries[c], c);
  const KINDS = ['vignette', 'booths', 'electronic', 'some', 'city', 'none'], LEFT = 'GB IE JP AU NZ HK MO SG MY TH ID IN ZA TZ CY MT KE MU NA BW ZM ZW SZ LS LK NP BN FJ WS TO CK'.split(' ');
  for (const [code, c] of Object.entries(countries)) {
    assert.equal(c.side, LEFT.includes(code) ? 'L' : 'R', code);
    const e = c.emergency;
    assert.ok(e.all || e.police && e.ambulance && e.fire, `${code} emergency`);
    for (const n of Object.values(e)) assert.ok(n === null || /^\d{2,6}$/.test(n), `${code} ${n}`);
    assert.ok(c.alcohol.limit === null || c.alcohol.limit >= 0 && c.alcohol.limit <= 0.08, `${code} alcohol`);
    assert.ok(c.alcohol.novice === null || c.alcohol.novice <= c.alcohol.limit, `${code} novice`);
    const top = c.speed.unit === 'mph' ? 85 : 160;
    for (const k of ['town', 'road', 'motorway']) assert.ok(c.speed[k] === null || c.speed[k] >= 20 && c.speed[k] <= top, `${code} ${k}`);
    assert.ok(c.toll.kinds.length && c.toll.kinds.every(k => KINDS.includes(k)) && (c.toll.kinds.length === 1 || !c.toll.kinds.includes('none')), `${code} toll`);
    assert.ok(c.toll.kinds[0] === 'none' || c.toll.text, `${code} toll text`);
    assert.ok(c.sources.length && [...c.sources, ...c.rules].every(x => /^https?:\/\//.test(x.url)), `${code} sources`);
    assert.ok(c.rules.length <= 3 && c.rules.every(x => x.text.length <= 60), `${code} rules`);
  }
  for (const k of ['sideL', 'sideR', 'passesBy', 'enters', ...KINDS.map(k => `toll_${k}`)]) assert.equal(text.STRINGS[k].length, 8, k);
  const keys = [...read('src/i18n.js').split('const LICENCE_NOTES')[0].matchAll(/^ {2}(\w+): \[/gm)].map(m => m[1]);
  assert.deepEqual(keys.filter((k, i) => keys.indexOf(k) !== i), [], 'no label is defined twice');
});

// The cost of a trip through the given stops, for two people from abroad in a car unless told otherwise.
function costOf(ids, { date = '', ...opts } = {}) {
  const plan = core.buildItinerary({ selectedIds: ids, origin: ids[0], idealHours: 6.5, limitHours: 9 });
  const clock = core.clock(plan, { origin: ids[0], startDate: date, today: '2026-12-24', departHour: 9 });
  return { plan, ...core.tripCosts(plan, { people: 2, usHome: false, litres: 8, diesel: false, own: {}, tollRoads: true, rv: false, dated: !!date, clock, ...opts }) };
}
const near = (a, b) => assert.ok(Math.abs(a - b) <= Math.max(0.01, Math.abs(b) * 1e-6), `${a} is not ${b}`);

test('fuel is reckoned by country, for every mile of the trip', () => {
  const c = costOf(['munich', 'venice', 'florence']);
  assert.deepEqual(c.fuel.map(f => f.code).sort(), ['AT', 'DE', 'IT']);
  near(c.fuel.reduce((s, f) => s + f.miles, 0), c.plan.days.reduce((s, d) => s + d.miles, 0));
  for (const f of c.fuel) near(f.cost, f.miles * 1.609344 * 0.08 * D.COSTS.fuel[f.code].petrol);
  const own = costOf(['munich', 'venice', 'florence'], { own: { IT: 1 }, litres: 16 }).fuel.find(f => f.code === 'IT');
  near(own.cost, c.fuel.find(f => f.code === 'IT').miles * 1.609344 * 0.16);
  // a drive split over several days still adds up, and a day only counts the countries it touches
  const far = costOf(['lisbon', 'warsaw']);
  near(far.fuel.reduce((s, f) => s + f.miles, 0), far.plan.days.reduce((s, d) => s + d.miles, 0));
  // pump prices differ within the United States and Canada: each drive uses those at its two ends
  const west = costOf(['calgary', 'vancouver']).fuel.find(f => f.code === 'CA'), r = D.COSTS.fuel.CA.regions;
  near(west.cost / west.litres, (r.AB.petrol + r.BC.petrol) / 2);
  // no price is said, not hidden
  const kept = D.COSTS.fuel.DE;
  delete D.COSTS.fuel.DE;
  assert.deepEqual(costOf(['munich', 'venice', 'florence']).left.fuel, ['DE']);
  assert.deepEqual(costOf(['munich', 'venice', 'florence'], { own: { DE: 2 } }).left.fuel, []);
  D.COSTS.fuel.DE = kept;
});

test('a car from mainland China stays inside China between two places there', () => {
  for (const [a, b] of [['sayram', 'kashgar'], ['jiayuguan', 'hulunbuir'], ['lhasa', 'kashgar']]) assert.deepEqual(core.roadBetween(a, b).lands.map(([code]) => code), ['CN'], `${a}-${b}`);
});

test('vignettes, bridges and tolls by distance', () => {
  const at = [{ days: 1, price: 9.8 }, { days: 10, price: 13 }];
  assert.deepEqual(core.cheapestPasses([3], at), { cost: 9.8, used: [1] });
  assert.deepEqual(core.cheapestPasses([0, 4], at), { cost: 13, used: [10] });
  assert.equal(core.cheapestPasses([0, 14], at).cost, 19.6);
  assert.deepEqual(core.cheapestPasses([0, 1, 2, 20], at).used, [10, 1]);
  const c = costOf(['munich', 'innsbruck', 'venice']), cost = code => c.tolls.filter(x => x.code === code).reduce((s, x) => s + x.cost, 0);
  assert.ok(cost('AT') > 0 && cost('IT') > 0 && !c.tolls.some(x => x.code === 'DE'));
  assert.ok(c.tolls.some(x => x.crossing?.names[1] === 'Brenner motorway'));
  assert.deepEqual(costOf(['munich', 'innsbruck', 'venice'], { tollRoads: false }).tolls, []);
  const both = (a, b, name) => costOf([a, b]).tolls.find(x => x.crossing?.names[1].startsWith(name))?.times;
  assert.equal(both('copenhagen', 'stockholm', 'Øresund'), 2);
  assert.ok(!both('copenhagen', 'hamburg', 'Great Belt') && costOf(['copenhagen', 'hamburg']).left.sea, 'the ferry to Puttgarden is quicker, and its fare is not known');
  assert.equal(both('halifax', 'charlottetown', 'Confederation'), 2);
  // announced for May 2027, price unknown: named only for a trip after that
  assert.ok(!costOf(['paris', 'brussels'], { date: '2027-02-01' }).left.toll.includes('BE'));
  assert.ok(costOf(['paris', 'brussels'], { date: '2027-06-01' }).left.toll.includes('BE'));
  assert.ok(costOf(['la', 'lv']).left.toll.includes('US'));
  assert.ok(costOf(['madrid', 'barcelona']).left.toll.includes('ES'), 'mostly free, so named instead of averaged');
  const kiwi = o => costOf(['auckland', 'rotorua'], { diesel: true, ...o }).tolls;
  near(kiwi({ tollRoads: false }).find(x => x.diesel).cost, kiwi().find(x => x.diesel).km * 0.076);
  assert.ok(!kiwi({ diesel: false }).length);
  // only the part on an expressway is charged: hardly any of the mountain road to Verdon, most of the way from Paris to Nice
  const share = (a, b, code) => { const c = costOf([a, b]); return c.tolls.find(x => x.code === code).km / (c.fuel.find(x => x.code === code).miles * 1.609344); };
  assert.ok(share('nice', 'verdon', 'FR') < 0.25 && share('paris', 'nice', 'FR') > 0.6);
  // in East Asia the road numbers tell the expressways: a toll from Tokyo to Nagoya near the published 7,320 yen (four fifths
  // of the expressways charge one), the freeway tariff from Taipei to Kaohsiung, and in Sichuan only the first part of the way
  const toll = (a, b) => costOf([a, b, a]).tolls.reduce((s, x) => s + x.cost, 0) / 2, is = (v, lo, hi) => assert.ok(v > lo && v < hi, `${v} not in ${lo}-${hi}`);
  is(toll('tokyo', 'nagoya'), 5500, 7500);
  is(toll('seoul', 'busan'), 14000, 20000);
  is(toll('taipei', 'kaohsiung'), 330, 430);
  is(toll('shanghai', 'nanjing'), 110, 160);
  assert.ok(share('chengdu', 'daocheng', 'CN') < 0.4 && share('beijing', 'xian', 'CN') > 0.85);
  assert.ok(share('taichung', 'taroko', 'TW') < 0.75, 'the provincial roads of Taiwan are free');
});

test('tickets: seasons, passes, and one ticket for places that share it', () => {
  const on = iso => Date.parse(iso);
  assert.equal(core.priceOn(12, on('2027-01-01')), 12);
  assert.equal(core.priceOn([[4, 9, 16], [10, 3, 13]], on('2027-12-05')), 13);
  assert.equal(core.priceOn([[4, 9, 16], [10, 3, 13]], null), 16);
  assert.equal(core.priceOn([[6, 9, 40], [11, 3, 10]], on('2027-05-05')), null);
  assert.equal(core.priceOn([[0], ['2027-04-12', 23]], on('2027-04-11')), 0);
  assert.equal(core.priceOn([[0], ['2027-04-12', 23]], on('2027-04-12')), 23);

  const parks = ['lv', 'zion', 'bryce', 'gc'], { resident, nonresident } = D.PASSES.atb, away = costOf(parks), home = costOf(parks, { usHome: true });
  assert.deepEqual([away.tickets.find(x => x.pass).cost, away.tickets.find(x => x.pass).instead], [nonresident, 3 * (35 + 2 * 100)]);
  assert.deepEqual([home.tickets.find(x => x.pass).cost, home.tickets.find(x => x.pass).instead], [resident, 105]);
  assert.ok(!costOf(['lv', 'zion'], { usHome: true }).tickets.some(x => x.pass), 'one park alone is cheaper without a pass');
  // Sequoia and Kings Canyon share one fee; a Canadian day ticket is good for every park of that day
  near(costOf(['la', 'seq', 'kings'], { usHome: true }).sums.USD - costOf(['la', 'seq', 'kings'], { usHome: true }).fuel[0].cost, 35);
  const rockies = costOf(['calgary', 'banff', 'yoho']), days = new Set(rockies.plan.days.flatMap((d, i) => d.legs.some(l => ['banff', 'yoho'].includes(l.to)) || d.stay ? [i] : []));
  assert.equal(rockies.tickets.reduce((s, x) => s + (x.cost || 0), 0), days.size * 24.5);
  // the start is home, and cities without a ticket of their own are named
  const c = costOf(['paris', 'loire', 'rome']);
  assert.deepEqual(c.left.tickets, ['rome']);
  assert.equal(c.tickets.find(x => x.id === 'loire').cost, 62);
  near(c.sums.EUR, [...c.fuel, ...c.tolls, ...c.tickets].reduce((s, x) => s + (x.cost && x.cur === 'EUR' ? x.cost : 0), 0));
});

test('a night: read by stop, region and country, by month, and only with a source', () => {
  const src = '@a | EUR | 0.5 | 2026-01-01 | A | https://a.example | why\nlevels | 0.7 | 1 | 1.5 | why\n';
  const L = lodgingFor(`${src}FR | a | 100 |\nFR-75 | a | 200;11-2:100 |\nnice | a | 300 |\ncamp FR | a | 60 |`, { paris: 'FR-75', nice: 'FR-06', lyon: 'FR-69', rome: 'IT-RM' }, { paris: 'FR', nice: 'FR', lyon: 'FR', rome: 'IT' });
  assert.deepEqual(L.rates[L.stops.paris], ['EUR', [50, 50, 100, 100, 100, 100, 100, 100, 100, 100, 50, 50]]);
  assert.deepEqual([L.rates[L.stops.nice], L.rates[L.stops.lyon], L.stops.rome, L.camps, L.links], [['EUR', 150], ['EUR', 50], undefined, { FR: ['EUR', 30] }, { FR: 'https://a.example' }]);
  assert.equal(L.rates[L.rest.FR][1], 50);
  // an estimate is rounded and named as one, and a country keeps to one currency
  const guess = lodgingFor('@b | USD | ~0.011 | 2026-01-01 | B | https://b.example | why\nlevels | 0.7 | 1 | 1.5 | why\nHR | b | 12345 |', {}, { split: 'HR' });
  assert.deepEqual([guess.rates, L.campLinks], [[['USD', 140, 1]], { FR: 'https://a.example' }]);
  assert.throws(() => lodgingFor(`@b | USD | 1 | 2026-01-01 | B | https://b.example | why\n${src}FR | a | 100 |\nparis | b | 90 |`, { paris: 'FR-75' }, { paris: 'FR' }), /paris is in USD/);
  for (const bad of ['FR | b | 100 |', 'FR | a | x |', 'FR | a | 100;13-2:5 |', 'FR | a | 1 |\nFR | a | 2 |', 'nowhere | a | 1 |']) assert.throws(() => lodgingFor(src + bad, {}, { paris: 'FR' }), /lodging\.txt/, bad);
});

// Rough exchange rates of December 2026, only to see whether a price is plausible.
const PER_USD = { AED: 3.67, AUD: 1.53, BRL: 5.65, CAD: 1.43, CHF: 0.864, CLP: 1010, CNY: 6.69, EUR: 0.935, GBP: 0.782, HKD: 7.84, INR: 92.9, JPY: 162, KRW: 1340, MAD: 10.3, MOP: 8.07, MYR: 4.16, NOK: 9.95, NZD: 1.86, PLN: 4.13, SGD: 1.3, THB: 33.9, TWD: 33, USD: 1, XPF: 112, ZAR: 17.7 };
test('every stop has a price for a night, plausible and sourced', () => {
  const { sources, lines, of } = readLodging(LODGING, REGIONS), inUsd = PER_USD;
  for (const [key, s] of Object.entries(sources)) {
    assert.match(s.url, /^https:/, key);
    assert.match(s.date, /^20(1[6-9]|2\d)-\d\d-\d\d$/, key);
    assert.ok(s.title && s.why && (s.rough || s.factor >= 0.3 && s.factor <= 2), key);
  }
  for (const code of new Set(P.map(core.countryAt))) assert.ok(lines[code], `no line for ${code}`);
  // a place without a published average says so, and nobody is told that a measured price is a guess
  const rough = id => !!core.nightPrice({ id, land: core.countryAt(D.POIS[id]) }, false)[2];
  assert.deepEqual(['zagreb', 'naples', 'cancun', 'rome', 'paris', 'zion', 'beijing', 'tokyo'].map(rough), [true, true, true, false, false, false, false, false]);
  for (const p of P) {
    const [cur, price] = of(p.id, core.countryAt(p)), all = [price].flat().map(n => n / inUsd[cur]);
    assert.ok(all.every(n => n >= 20 && n <= (p.id === 'borabora' ? 1300 : 560)), `${p.id}: ${Math.min(...all)} to ${Math.max(...all)} US$`);
  }
});

test('nights of a trip: how many, where, and what they cost', () => {
  const beds = { rooms: 0, level: 1, own: {} }, ids = ['lv', 'zion', 'bryce', 'gc', 'mv'], c = costOf(ids, { beds }), L = D.LODGING;
  const nights = core.nightsOf(c.plan), usual = n => { const [, p] = L.rates[L.stops[n.id] ?? L.rest[n.land]]; return Array.isArray(p) ? p.reduce((a, b) => a + b) / 12 : p; };
  assert.equal(nights.length, c.plan.days.length - 1);
  assert.deepEqual(c.beds.map(b => [b.code, b.nights, b.many]), [['US', nights.length, 1]]);
  near(c.beds[0].cost, nights.reduce((s, n) => s + usual(n), 0));
  near(c.sums.USD, costOf(ids).sums.USD + c.beds[0].cost);
  assert.deepEqual(costOf(ids).beds, [], 'left out when not asked for');
  // a room for two, unless they say how many; a class of hotel; and their own price, whatever the class
  const cost = (more, opts) => costOf(ids, { beds: { ...beds, ...more }, ...opts }).beds[0].cost, one = c.beds[0].cost;
  near(cost({}, { people: 3 }), one * 2);
  near(cost({ rooms: 3 }), one * 3);
  near(cost({ level: 0 }), one * L.levels[0]);
  near(cost({ level: 2, own: { US: 90 } }), 90 * nights.length);
  // the season counts once there is a date
  assert.ok(costOf(['slc', 'grandteton'], { beds, date: '2027-07-10' }).beds[0].cost > costOf(['slc', 'grandteton'], { beds, date: '2027-11-10' }).beds[0].cost);
  // a motorhome needs one pitch, whoever is in it, and its price is not that of a room
  const rv = costOf(ids, { beds: { ...beds, own: { US: 90 } }, rv: true, people: 4 });
  near(rv.beds[0].cost, L.camps.US[1] * nights.length);
  near(costOf(ids, { beds: { ...beds, own: { rv_US: 40 } }, rv: true }).beds[0].cost, 40 * nights.length);
  // the nights that are only a rough estimate are marked, until the traveller types a price
  const croatia = more => costOf(['zagreb', 'plitvice', 'split', 'dubrovnik'], { beds: { ...beds, ...more } }).beds[0];
  assert.deepEqual([croatia({}).rough, croatia({ own: { HR: 90 } }).rough, c.beds[0].rough], [true, undefined, undefined]);
  // a drive cut in two is slept on halfway, at the price of the country's ordinary places
  const far = costOf(['lisbon', 'warsaw'], { beds }), cut = core.nightsOf(far.plan).filter(n => !n.id);
  assert.ok(cut.length && cut.every(n => far.plan.days[n.day].legs.at(-1).part < far.plan.days[n.day].legs.at(-1).parts));
  assert.equal(core.nightPrice(cut[0], false)[0], L.rates[L.rest[cut[0].land]][0]);
  // no price is said, not hidden
  const camps = L.camps;
  L.camps = {};
  assert.deepEqual(costOf(ids, { beds, rv: true }).left.beds, ['US']);
  assert.deepEqual(costOf(ids, { beds: { ...beds, own: { rv_US: 40 } }, rv: true }).left.beds, []);
  L.camps = camps;
});

test('the figures behind the cost estimate are complete, plausible and sourced', () => {
  const { fuel, tolls, tickets, areas, checked } = D.COSTS, places = Object.keys(DRIVING.countries);
  assert.match(checked, /^\d{4}-\d\d-\d\d$/);
  for (const code of places) {
    const f = fuel[code];
    assert.ok(f, `fuel ${code}`);
    assert.match(f.cur, /^[A-Z]{3}$/, code);
    if (f.petrol === undefined || f.petrol === null) { assert.ok(f.unsure, `${code}: why is there no price?`); continue; }
    assert.match(f.asOf, /^2026-(09|1[0-2])/, code);
    assert.match(f.url, /^https?:/, code);
    for (const x of [f, ...Object.values(f.regions || {})]) for (const k of ['petrol', 'diesel']) if (x[k]) assert.ok(x[k] / f.petrol > 0.5 && x[k] / f.petrol < 2.2, `${code} ${k} ${x[k]}`);
    // a road is either known to be free, or has a price, or is named as unknown
    if (DRIVING.countries[code].toll.kinds.some(k => ['booths', 'vignette', 'electronic'].includes(k))) assert.ok(tolls[code], `toll ${code}`);
  }
  for (const [code, c] of Object.entries(tolls)) {
    assert.ok(c.unknown || c.planned || c.passes?.length || c.perKm > 0 && c.share >= 0 && c.share <= 1, code);
    if (c.perKm) assert.ok(c.url && c.basis && /^[A-Z]{3}$/.test(c.cur) && (!c.rv || c.rv >= 1 && c.rv <= 4), code);
  }
  for (const p of P.filter(p => ['US', 'CA'].includes(core.countryOf(p)))) assert.ok(fuel[core.countryOf(p)].regions[areas[p.state]]?.petrol, `${p.id} ${p.state}`);
  for (const [id, x] of Object.entries(tickets)) {
    assert.ok(D.POIS[id] && D.PASSES.stops[id] && (!x.with || tickets[x.with]), id);
    assert.ok(core.priceOn(x.p ?? 0, null) + core.priceOn(x.c ?? 0, null) > 0 || x.p === 0, id);
    if (x.url) assert.match(x.url, /^https:/);
  }
});

test('no road is shorter than the straight line between its ends, so the planner may skip far legs', () => {
  // Before driving a leg out, planWithin counts it as at least 0.9 of the straight line less 10 miles. That holds while
  // every road is no shorter than its straight line but for rounding, the stops sit on its nodes and traced corridors are longer.
  const decode = text => {
    const pts = [];
    let i = 0, lat = 0, lon = 0;
    const next = () => { let r = 0, s = 0, b; do { b = text.charCodeAt(i++) - 63; r |= (b & 31) << s; s += 5; } while (b >= 32); return r & 1 ? ~(r >> 1) : r >> 1; };
    while (i < text.length) { lat += next(); lon += next(); pts.push({ lat: lat / 1e4, lon: lon / 1e4 }); }
    return pts;
  };
  const onRoads = new Set();
  for (const row of D.ROAD_LINES.roads) {
    const [a, b, miles] = row.split(' ', 3), pts = decode(row.slice(row.lastIndexOf(' ') + 1));
    assert.ok(+miles >= core.straightMiles(pts[0], pts.at(-1)) - 0.06, row.slice(0, 40));
    for (const [id, q] of [[a, pts[0]], [b, pts.at(-1)]]) if (D.POIS[id]) { onRoads.add(id); assert.ok(core.straightMiles(D.POIS[id], q) < 0.05, id); }
  }
  assert.ok(onRoads.size > 700, `${onRoads.size} stops on the road map`);
  for (const [k, v] of Object.entries(D.ROAD_LINES.corridors)) {
    const [a, b] = k.split('|');
    assert.ok(+v.split(' ')[0] >= core.straightMiles(D.POIS[a], D.POIS[b]), k);
  }
  // a two-month loop still fills every day
  const r = core.planTrip({ origin: 'chicago', days: 60, radius: 2500, widest: 0, idealHours: 6.5, limitHours: 9, safetyWeight: 60, mixPct: 50 });
  assert.equal(r.days.length, 60);
  assert.ok(r.days.reduce((s, d) => s + d.miles, 0) > 7000);
});

// as on the page: with how long the stops take, their opening hours and their clocks
const live = createCore({ ...D, STAYS: JSON.parse(read('data/stays.json')), VISIT_HOURS: hours, ZONES: zones });
const WISH = { originPlay: false, idealHours: 6.5, limitHours: 9, departHour: 9, today: '2026-12-26', safetyWeight: 75, mixPct: 30, radius: 300, widest: 1000 };
const waysOf = (more, chosen) => {
  const opts = { ...WISH, ...more }, first = live.planTrip(opts);
  const tried = [[0, first], ...live.waysFor(opts).map(way => [way, live.planTrip({ ...opts, way, avoid: first.stops })])];
  return { opts, first, tried, list: live.otherWays(opts, tried, chosen) };
};
test('one start and number of days gives several routes that really differ', () => {
  const least = { beijing: 6, shanghai: 4, taipei: 3, tokyo: 5, seoul: 4, la: 4, nyc: 3, paris: 5, rome: 4, bangkok: 4, sydney: 3 };
  for (const [origin, n] of Object.entries(least)) {
    const { opts, first, list } = waysOf({ origin, days: 5 });
    assert.ok(list.length >= n, `${origin}: ${list.length} routes`);
    assert.equal(list[0][1], first, 'the trip it finds without a side stays the first');
    for (const [way, plan] of list) {
      assert.equal(plan.days.length, 5, `${origin} ${way}`);
      assert.ok(plan.stops.length >= 2 && plan.route[0] === origin && plan.route.at(-1) === origin);
      assert.ok(plan.days.every(d => d.driveHours <= 9.01), `${origin} ${way}: no day over nine hours`);
      // every stop on the side asked for, unless it is next to the start
      if (way) for (const id of plan.stops) {
        const off = Math.abs((live.bearing(D.POIS[origin], D.POIS[id]) - way + 540) % 360 - 180);
        assert.ok(off <= 50 || live.straightMiles(D.POIS[origin], D.POIS[id]) < 40, `${origin} ${way}: ${id}`);
      }
    }
    for (const [i, [, a]] of list.entries()) for (const [, b] of list.slice(i + 1)) {
      const [x, y] = [a, b].map(p => new Set(p.stops)), same = [...x].filter(id => y.has(id)).length;
      assert.ok(same < Math.min(x.size, y.size), `${origin}: two routes with the same stops`);
    }
    // the same wishes give the same route again, so one that was chosen stays when it is planned anew
    const [way, plan] = list.at(-1);
    assert.deepEqual(live.planTrip({ ...opts, way }).stops, plan.stops);
  }
  // Seoul has North Korea to the north: no way there, and none by plane to China either
  for (const [, plan] of waysOf({ origin: 'seoul', days: 3 }).list) assert.ok(plan.stops.every(id => live.countryOf(D.POIS[id]) === 'KR'), plan.stops.join());
});
test('a one-way trip offers the two sides of its line, and a chosen side is always listed', () => {
  const { list } = waysOf({ origin: 'la', end: 'sf', days: 4, radius: 150, widest: 400 });
  assert.ok(list.length >= 2);
  for (const [, plan] of list) assert.ok(plan.route[0] === 'la' && plan.route.at(-1) === 'sf');
  const { tried } = waysOf({ origin: 'beijing', days: 5 });
  for (const [way] of tried) assert.ok(live.otherWays({ ...WISH, origin: 'beijing', days: 5 }, tried, way).some(([w]) => w === way), `${way}`);
  // a ready-made route or a cruise is one trip, so there is nothing to choose
  assert.deepEqual(live.waysFor({ origin: 'la', only: ['lv'] }), []);
  assert.deepEqual(live.waysFor({ origin: 'la', voyage: { port: 'port_los_angeles' } }), []);
});
test('which way a route goes is read from its stops', () => {
  assert.equal(Math.round(live.heading({ stops: ['shanghai'] }, 'beijing') / 45) % 8, 3);
  assert.equal(Math.round(live.heading({ stops: ['lv'] }, 'la') / 45) % 8, 1);
  assert.equal(Math.round(live.heading({ stops: ['sedona'] }, 'la', 'denver') / 45) % 8, 4, 'south of the line to Denver');
});
test('a high limit is not used up: no day goes over nine hours where the days allow it', () => {
  for (const origin of ['beijing', 'la', 'paris']) for (const limitHours of [9, 12.5, 14]) {
    const plan = live.planTrip({ ...WISH, origin, days: 5, limitHours, departHour: 6.5, radius: 700, widest: 0 });
    assert.ok(Math.max(...plan.days.map(d => d.driveHours)) <= 9.01, `${origin} ${limitHours}`);
    // what the page works out from the stops afterwards is the same trip
    const again = live.buildItinerary({ ...WISH, origin, end: origin, selectedIds: plan.stops, days: 5, limitHours, departHour: 6.5, reverse: plan.reverse });
    assert.deepEqual(again.days.map(d => d.driveHours), plan.days.map(d => d.driveHours));
  }
  // where there is no other way the limit counts: this must-visit place takes more than nine hours on some day
  const via = P.find(p => live.countryOf(p) === 'US' && !p.minor && (h => h > 9.1 && h < 9.7)(live.legInfo('la', p.id).hours)).id;
  const far = { ...WISH, origin: 'la', via, days: 2, radius: 1000, widest: 0 };
  assert.ok(live.planTrip(far).minDays > 2, via);
  const long = live.planTrip({ ...far, limitHours: 14 });
  assert.ok(long.minDays <= 2 && long.route.includes(via) && long.days.every(d => d.driveHours > 9), via);
});

test('each language has a page of its own for search engines, and they all point to one another', () => {
  const links = html => [...html.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)">/g)].map(m => m.slice(1)), one = (html, re) => { const all = [...html.matchAll(re)]; assert.equal(all.length, 1, String(re)); return all[0][1]; };
  const app = read('index.html'), all = [...PAGES.map(p => [p.tag, `${SITE}/${p.path}`]), ['x-default', `${SITE}/`]], n = Object.keys(D.TOURS.trips).length, titles = new Set(), descs = new Set();
  assert.equal(PAGES.length, text.LANG_COL && Object.keys(text.LANG_COL).length);
  assert.deepEqual(PAGES.map(p => p.lang).sort(), Object.keys(text.LANG_COL).sort());
  const open = read('.assetsignore').split('\n').filter(l => l[0] === '!').map(l => l.slice(1));
  for (const { path, tag, lang } of [{ path: '', tag: 'en', lang: 'en' }, ...PAGES]) {
    const html = path ? read(`${path}.html`) : app.slice(0, app.indexOf('<div id="app">')); // of the app, what comes before it
    assert.ok(html.includes(`<html lang="${tag}"`), path);
    assert.deepEqual(links(html), all, path); // Google leaves out those that are not returned
    assert.equal(one(html, /<link rel="canonical" href="([^"]+)">/g), `${SITE}/${path}`);
    const title = one(html, /<title>([^<]+)<\/title>/g), desc = one(html, /<meta name="description" content="([^"]+)">/g);
    assert.match(title, /^RoadTrip Butler/);
    assert.ok(title.length <= (/^(zh|ja|ko)/.test(lang) ? 45 : 75), title);
    assert.ok(desc.includes(n) && !/undefined|null|NaN|\{|\|/.test(title + desc), desc);
    titles.add(title); if (path) descs.add(desc);
    for (const [, src] of html.matchAll(new RegExp(`(?:content|href)="${SITE}/([\\w./-]+\\.(?:jpg|png))"`, 'g'))) assert.ok(existsSync(new URL('../' + src, import.meta.url)), src);
    if (!path) continue;
    assert.ok(open.includes(`${path}.html`), `${path}.html is not published`);
    assert.ok(Buffer.byteLength(html) < 2e5, 'opens at once, and far below the 2 MB that Googlebot reads');
    const body = html.slice(html.indexOf('<body>'));
    assert.ok(!/undefined|NaN|\{\w+\}|SJRT/.test(body), path);
    assert.deepEqual([...body.matchAll(/#go\?lang=([\w-]+)&amp;tour=(\w+)/g)].map(m => (assert.equal(m[1], lang), m[2])).sort(), Object.keys(D.TOURS.trips).sort(), 'every route once');
    assert.equal((body.match(/<h1/g) || []).length, 1);
    if (lang === 'zh-CN') assert.ok(![...JSON.parse(read('data/t2s_chars.json')).from].some(c => !'乾著'.includes(c) && body.replace(/繁體中文|日本語/g, '').includes(c)), 'only Simplified characters');
  }
  assert.equal(titles.size, PAGES.length + 1);
  assert.equal(descs.size, PAGES.length);
  assert.ok(Buffer.byteLength(app.slice(0, app.indexOf('<div id="app">'))) < 1e6, 'the app says what it is within the part Googlebot reads');
  assert.equal(JSON.parse(one(app, /<script type="application\/ld\+json">(.+?)<\/script>/g)).name, 'RoadTrip Butler');
  assert.deepEqual([...read('sitemap.xml').matchAll(/<loc>([^<]+)</g)].map(m => m[1]), [`${SITE}/`, ...PAGES.map(p => `${SITE}/${p.path}`)]);
  assert.ok(read('robots.txt').includes(`Sitemap: ${SITE}/sitemap.xml`) && !read('robots.txt').includes('Disallow'));
  assert.deepEqual(Object.keys(TEXTS).sort(), Object.keys(text.LANG_COL).sort());
  assert.deepEqual(open.filter(f => !/^share\//.test(f)).sort(), ['index.html', 'version.txt', 'sw.js', 'manifest.webmanifest', 'icon-512.png', 'icon-mask-512.png', 'sitemap.xml', 'robots.txt', 'favicon.png', ...PAGES.map(p => `${p.path}.html`)].sort(), 'nothing else is published');
});

test('the page carries its data in the order they are needed, and says which version it is', () => {
  const page = read('index.html'), at = part => page.indexOf(`<script type="application/json" id="data-${part}">`), part = p => JSON.parse(page.slice(page.indexOf('>', at(p)) + 1, page.indexOf('</script>', at(p))));
  const [places, routes, cards] = ['places', 'routes', 'cards'].map(part);
  assert.ok(at('places') > 0 && at('places') < page.indexOf('function startApp()') && page.indexOf('function startApp()') < at('routes') && at('routes') < at('cards'));
  assert.deepEqual(Object.keys(places.POIS), Object.keys(cards.POIS));
  assert.ok(Object.keys(D.POIS).every(id => id in places.POIS));
  assert.ok(routes.ROAD_LINES.roads.length > 900 && !places.ROAD_LINES, 'no figures without the roads');
  for (const id of ['la', 'zion']) assert.ok(places.POIS[id].name && !places.POIS[id].summary && cards.POIS[id].summary && cards.POIS[id].truth.fact, id);
  // Whatever comes last leaves an empty place for the app to begin with, or it would stop at the start.
  for (const key of [...Object.keys(routes), ...Object.keys(cards)]) assert.ok(key in places || ['ROAD_LINES', 'ROAD_COUNTRIES', 'PORT_ROADS', 'SIGHT_COUNTS', 'WINTER', 'LODGING'].includes(key), key);
  assert.ok(Buffer.byteLength(page.slice(0, at('routes'))) < 2.2e6, 'what a first visit waits for stays small');
  assert.equal(page.match(/<meta name="version" content="(\w+)">/)[1], read('version.txt').trim());
  assert.ok(page.slice(0, 5000).includes('<meta name="version"') && page.trimEnd().endsWith('</html>'), 'as sw.js looks for it');
  const { icons } = JSON.parse(read('manifest.webmanifest'));
  for (const { src } of icons) assert.ok(existsSync(new URL(`..${src}`, import.meta.url)), src);
});
