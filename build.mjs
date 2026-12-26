// Assembles src/, data/ and vendor/ into one self-contained HTML file: node build.mjs
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { addStops, addAreas, addCampuses, addNames, addPorts, addRoads, addSights, markMedia, movePins } from './tools/add_stops.mjs';
import { readTickets } from './tools/costs.mjs';
import { ferriesFor } from './tools/ferries.mjs';
import { lodgingFor } from './tools/lodging.mjs';
import { cardTexts, readEnglish } from './tools/english.mjs';
import { LOGO_CSS } from './tools/logo.mjs';
import { headOf, introOf, makePages, SITE_NAME } from './tools/pages.mjs';
import { addWinter } from './tools/winter.mjs';
import { setSightZooms, setZooms } from './tools/zoom_from.mjs';
const read = p => readFileSync(new URL(p, import.meta.url), 'utf8');
const b64 = p => readFileSync(new URL(p, import.meta.url)).toString('base64');

const all = JSON.parse(read('data/sjrt01_full_geo_data.json'));
const keep = ['POIS', 'CITY_MICRO', 'HWY_CORRIDORS', 'CITY_ATTRACTIONS', 'REGION_PRESETS', 'DAY_COLORS', 'WEEK_COLORS'];
const data = Object.fromEntries(keep.map(k => [k, all[k]]));
// Later research is kept apart from the original catalogue and may only add to it.
const more = JSON.parse(read('data/expansion_eu_ea.json'));
for (const [id, city] of Object.entries(more.cities)) {
  for (const [key, value] of [['CITY_MICRO', city.micro], ['CITY_ATTRACTIONS', city.attractions]]) {
    if (!value) continue;
    if (data[key][id]) throw new Error(`${key}.${id} already exists in the original data`);
    data[key][id] = value;
  }
  if (city.notice) (data.NOTICES ||= {})[id] = city.notice;
}
addStops(data, JSON.parse(read('data/east_parks.json')));
addStops(data, JSON.parse(read('data/world_stops.json')));
addStops(data, JSON.parse(read('data/more_stops.json')));
addStops(data, JSON.parse(read('data/asia_stops.json')));
addSights(data, JSON.parse(read('data/city_sights.json')));
addSights(data, JSON.parse(read('data/asia_sights.json')));
markMedia(data);
// Which stops the map leaves out when it is zoomed out, and from which zoom each comes in.
setZooms(data, Object.fromEntries(read('data/fame.txt').split('\n').filter(l => l && l[0] !== '#').map(l => [l.split('|')[0], +l.split('|')[2]])));
// Food beyond the Asian places the catalogue lists, for its cities elsewhere: what to eat, and the page that says so.
const foods = JSON.parse(read('data/foods.json'));
for (const [id, list] of Object.entries(foods.cities)) {
  const micro = data.CITY_MICRO[id];
  if (!micro) throw new Error(`foods.json: ${id} has no city map`);
  micro.foods = [...(micro.foods || []), ...list.map(({ name, why, lat, lon, url, title }) => ({ name, why, lat, lon, url, title, checked: foods.checked }))];
}

// Two original texts name the project's internal code or a map standard; visitors get plain words.
for (const [o, key, from, to] of [
  [data.CITY_MICRO.shanghai.zones[0], 'note', 'Google 路圖有 GCJ-02 偏移，SJRT01 已自動校正', 'Google 路圖在中國大陸會偏移，本站已自動校正'],
  [data.POIS.beijing, 'summary', 'Google 地圖中國大陸路網採用 GCJ-02 偏移且更新滯後', 'Google 地圖在中國大陸的道路位置會偏移，更新也較慢'],
]) {
  if (!o[key].includes(from)) throw new Error(`text to reword not found: ${from}`);
  o[key] = o[key].replace(from, to);
}

// The original cards came undated. Each was checked again: what was wrong is replaced here, never in the catalogue itself.
const checks = JSON.parse(read('data/card_checks.json'));
data.CHECKS = { checked: checks.checked, stops: {} };
for (const [id, c] of Object.entries(checks.stops)) {
  const p = data.POIS[id];
  for (const [key, text] of Object.entries(c.fix || {})) {
    const o = key in p.truth ? p.truth : p;
    if (!(key in o) || o[key] === text) throw new Error(`card_checks.json: nothing to correct in ${id}.${key}`);
    o[key] = text;
  }
  if (c.notice) (data.NOTICES ||= {})[id] = { ...c.notice, checked: checks.checked };
  data.CHECKS.stops[id] = { ...(c.sources && { sources: c.sources }), ...(c.open && { open: true }) };
}
movePins(data, checks); // and the corridors that end at a corrected pin

// Park guides and campgrounds. Stations with neither simply show no park section.
data.GUIDES = JSON.parse(read('data/parks.json')).parks;
data.PARK_ROADS = JSON.parse(read('data/park_roads.json'));
data.ROAD_LINES = JSON.parse(read('data/road_lines.json'));
data.ROAD_COUNTRIES = JSON.parse(read('data/road_countries.json'));
if (data.ROAD_COUNTRIES.roads.split(',').length !== data.ROAD_LINES.roads.length) throw new Error('road_countries.json is out of step with road_lines.json: run tools/road_countries.mjs');
addRoads(data, JSON.parse(read('data/east_roads.json')), JSON.parse(read('data/gap_roads.json')), JSON.parse(read('data/road_times.json')), JSON.parse(read('data/near_roads.json')));
addWinter(data, JSON.parse(read('data/winter_roads.json')), JSON.parse(read('data/winter_ways.json')).ways);
data.STAYS = JSON.parse(read('data/stays.json'));
const { top, trips } = JSON.parse(read('data/tours.json'));
data.TOURS = { top, trips };
// Sightseeing helicopters, planes, seaplanes and balloons, by stop.
{
  const { rides, places, operators } = JSON.parse(read('data/air_tours.json'));
  data.AIR = { rides, places, operators };
}
// Scheduled flights to and between islands.
{
  const { airports, airlines, routes, eu } = JSON.parse(read('data/island_flights.json'));
  data.HOPS = { airports, airlines, routes, eu };
}
// The ferries: ports, companies and lines.
data.FERRIES = ferriesFor(JSON.parse(read('data/ferries.json')), data.POIS);
// Every sight needs a time: from a page that says so (it has an address), or our estimate.
for (const line of read('data/sight_times.txt').split('\n')) {
  if (!line || line[0] === '#') continue;
  const [stop, name, min, max, url, title, note, day] = line.split('|');
  const a = data.CITY_ATTRACTIONS[stop]?.find(x => x.name === name);
  if (!a) throw new Error(`sight_times.txt: no sight ${stop} ${name}`);
  data.STAYS.sights[a.id] ||= { min: +min, ...(max && { max: +max }), ...(url && { url, title, checked: day || '2026-12-24' }), ...(note && { note }) };
}
for (const [stop, list] of Object.entries(data.CITY_ATTRACTIONS)) for (const a of list) if (!data.STAYS.sights[a.id]) throw new Error(`sight_times.txt: no time for ${stop} ${a.name}`);
data.PASSES = JSON.parse(read('data/passes.json'));
for (const [id, city] of Object.entries(JSON.parse(read('data/rv_cities.json')).cities)) {
  if (data.GUIDES[id]) throw new Error(`${id} has both a park guide and a city RV guide`);
  data.GUIDES[id] = city;
}
data.US_CAMPS = JSON.parse(read('data/campgrounds_us.json'));
// Only what the estimate reads goes into the page; how each figure was found stays in the file.
data.COSTS = JSON.parse(read('data/costs.json'));
for (const list of [data.COSTS.fuel, data.COSTS.tolls]) for (const c of Object.values(list)) for (const k of ['basis', 'weak', 'unsure', 'raw', 'grade', 'car', 'year']) delete c[k];
data.COSTS.tickets = readTickets(read('data/tickets.txt'));
for (const id of Object.keys(data.COSTS.tickets)) if (!data.POIS[id]) throw new Error(`tickets.txt: unknown stop ${id}`);
data.DRIVING = JSON.parse(read('data/driving.json'));
for (const c of Object.values(data.DRIVING.countries)) { delete c.why; delete c.unsure; } // for whoever checks the data, not for the page
data.TRANSIT = JSON.parse(read('data/transit.json'));
for (const id of Object.keys(data.TRANSIT.cities)) if (data.POIS[id]?.type !== 'city') throw new Error(`transit.json: ${id} is not a city`);

const names = {};
for (const line of read('data/names_extra.txt').split('\n')) {
  if (!line || line.startsWith('#')) continue;
  const [id, ko, ja, fr, es] = line.split('|');
  if (id[0] === '=') {
    Object.assign(data.POIS[id.slice(1)].i18n, Object.fromEntries(Object.entries({ ko, ja, fr, es }).filter(([, v]) => v)));
    continue;
  }
  names[id] = { ko, ja, ...(fr && { fr }), ...(es && { es }) };
}

const rows = p => read(p).trim().split('\n').filter(l => l[0] !== '#').map(l => l.split('|'));
const hour = v => v.includes(':') ? +v.slice(0, 2) + v.slice(3) / 60 : v;
data.VISIT_HOURS = {};
for (const [id, opens, until, kind, months] of rows('data/visit_hours.txt')) {
  if (!data.POIS[id]) throw new Error(`visit_hours.txt: unknown stop ${id}`);
  (data.VISIT_HOURS[id] ||= []).push({ opens: hour(opens), until: hour(until), kind, ...(months && { months: months.split('-').map(Number) }) });
}
data.CLIMATE = Object.fromEntries(rows('data/climate.txt').map(([id, at, place, ...table]) => {
  const [hi, lo, rain] = table.map(r => r.split(',').map(Number));
  return [id, { at: at.split(',').map(Number), ...(place && { place }), hi, lo, rain }];
}));
data.ZONES = Object.fromEntries(rows('data/timezones.txt').flatMap(([zone, ids]) => ids.split(',').map(id => [id, zone])));
addCampuses(data, JSON.parse(read('data/universities.json')));
addPorts(data, JSON.parse(read('data/cruise.json')), JSON.parse(read('data/port_roads.json')), JSON.parse(read('data/cruise_calls.json')), JSON.parse(read('data/road_times.json')));
setSightZooms(data);
// Emergency numbers and what to do after a breakdown on a motorway: by country, then by the state, province or city a stop is in
// where its rules differ (admin1.txt names each stop's region), and the lines travellers' own countries keep open for them.
const sos = JSON.parse(read('data/emergency.json'));
const regionOf = Object.fromEntries(rows('data/admin1.txt').map(([id, code, , wide]) => [id, [code, wide]]));
data.SOS = { checked: sos.checked, countries: sos.countries, regions: sos.regions, cities: sos.cities, consular: sos.consular, at: {} };
for (const [id, p] of Object.entries(data.POIS)) {
  if (!regionOf[id]) throw new Error(`admin1.txt: no region for ${id}`);
  // A US state or Canadian province is the catalogue's own, not the shapes', which are coarse along borders (St. Louis would fall in Illinois).
  const own = !p.state.includes('-') ? `US-${p.state}` : p.state.startsWith('CA-') ? p.state : '';
  const [code, wide] = own ? [own, ''] : regionOf[id], key = sos.regions[code] ? code : wide && sos.regions[`${code.slice(0, 2)}:${wide}`] ? `${code.slice(0, 2)}:${wide}` : '';
  if (key) data.SOS.at[id] = key;
}
// What a night costs around every stop: the line of the stop itself, of its region or of its country.
const landOf = p => p.id === 'macau' ? 'MO' : !p.state.includes('-') ? 'US' : /^(CA|MX)-/.test(p.state) ? p.state.slice(0, 2) : p.state.split('-')[1].replace(/^UK$/, 'GB');
data.LODGING = lodgingFor(read('data/lodging.txt'), Object.fromEntries(Object.entries(regionOf).map(([id, [code]]) => [id, code])), Object.fromEntries(Object.values(data.POIS).map(p => [p.id, landOf(p)])));
for (const id of Object.keys(sos.cities)) if (!data.POIS[id]) throw new Error(`emergency.json: unknown city ${id}`);
for (const [code, c] of Object.entries(sos.countries)) {
  if (!data.DRIVING.countries[code]) throw new Error(`emergency.json: ${code} has no driving rules`);
  if (!c.core) continue;
  // An official source that differs from the general numbers replaces them, and is cited beside them.
  const { all, police, ambulance, fire, url, title } = c.core;
  data.DRIVING.countries[code].emergency = { all, police, ambulance, fire };
  data.DRIVING.countries[code].sources.push({ title, url });
  delete c.core;
}

const states = Object.fromEntries(read('data/states.txt').trim().split('\n').filter(l => l[0] !== '#').map(l => {
  const [code, area, ...labels] = l.split('|');
  return [code, { area, names: labels }];
}));

Object.assign(states, addAreas(data, rows('data/areas.txt')));
addNames(data, states, rows('data/names_pt_ar.txt'));

const font = (file, range) => `@font-face{font-family:Overpass;font-weight:100 900;font-display:swap;src:url(data:font/woff2;base64,${b64(`vendor/overpass/${file}`)}) format("woff2");unicode-range:${range}}`;
// U+00B7 is left to the system font: Overpass draws the middle dot too small for Korean text.
const fonts = font('overpass-latin-wght-normal.woff2', 'U+0000-00B6,U+00B8-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2212') +
  font('overpass-latin-ext-wght-normal.woff2', 'U+0100-0130,U+0132-0151,U+0154-02BA,U+1E00-1E9F,U+1EF2-1EFF');
// The app never uses Leaflet's bundled images; drop the references so nothing 404s.
const leafletCss = read('vendor/leaflet/leaflet.css').replace(/background-image:\s*url\(images[^)]*\);?/g, '');

const json = v => JSON.stringify(v).replace(/</g, '\\u003c');
const script = code => `<script>\n${code.replace(/<\/script/gi, '<\\/script')}\n</script>`;
// The data in the order they are needed, see src/load.js. What comes last leaves empty lists behind, for the app to begin with.
const CARD_ONLY = ['sources', 'truth', 'cutoff', 'summary', 'why', 'reserve', 'resUrl', 'hours', 'tour', 'url'];
const EMPTY = { CITY_ATTRACTIONS: {}, GUIDES: {}, PARK_ROADS: { parks: {} }, AIR: { rides: {}, places: {}, operators: {} }, US_CAMPS: { parks: {} }, DRIVING: { countries: {} }, TRANSIT: { cities: {} },
  CLIMATE: {}, UNI_LISTS: {}, SOS: { countries: {}, regions: {}, cities: {}, consular: [], at: {} }, CHECKS: { stops: {} }, NOTICES: {} };
const ROUTING = { ROAD_LINES: null, ROAD_COUNTRIES: null, PORT_ROADS: null, WINTER: null, LODGING: null, VISIT_HOURS: {}, STAYS: { stops: {}, sights: {} }, HOPS: { airports: {}, airlines: {}, routes: {}, eu: {} }, FERRIES: { ports: {}, firms: {}, lines: [] },
  PASSES: { atb: {}, passes: {}, stops: {} }, COSTS: { fuel: {}, tolls: {}, tickets: {}, areas: {}, crossings: [] }, CRUISE: { lines: {}, ports: {} } };
const parts = { places: {}, routes: { SIGHT_COUNTS: Object.fromEntries(Object.entries(data.CITY_ATTRACTIONS).map(([id, list]) => [id, list.length])) }, cards: {} };
for (const [key, value] of Object.entries(data)) {
  if (key === 'POIS') {
    const pick = keep => Object.fromEntries(Object.entries(value).map(([id, p]) => [id, Object.fromEntries(Object.entries(p).filter(([k]) => CARD_ONLY.includes(k) !== keep))]));
    parts.places.POIS = pick(true);
    parts.cards.POIS = pick(false);
  } else if (key === 'STAYS') {
    const { sights, ...rest } = value;
    parts.places.STAYS = ROUTING.STAYS;
    parts.routes.STAYS = rest;
    parts.cards.STAYS = { sights };
  } else if (key in EMPTY) {
    parts.places[key] = EMPTY[key];
    parts.cards[key] = value;
  } else if (key in ROUTING) {
    if (ROUTING[key]) parts.places[key] = ROUTING[key];
    parts.routes[key] = value;
  } else parts.places[key] = value;
}
// The English of what the cards say, for everyone who does not read Chinese. A text without one stops the build.
const text = new Function(read('src/i18n.js') + ';return { STRINGS, PRESET_NAMES, LANG_COL, textKey }')();
const english = readEnglish(read('data/english.txt')), texts = [...new Set(cardTexts(data).flatMap(([, rows]) => rows.map(([, zh]) => zh)))], bare = texts.filter(zh => !english.get(zh));
if (bare.length) throw new Error(`data/english.txt: ${bare.length} texts have no English, first: ${bare[0]}`);
const ENGLISH = Object.fromEntries(texts.map(zh => [text.textKey(zh), english.get(zh)]));
if (Object.keys(ENGLISH).length !== texts.length) throw new Error('two texts share a key: change textKey in src/i18n.js');
parts.places.ENGLISH = {};
parts.english = { ENGLISH };
const store = part => `<script type="application/json" id="data-${part}">${json(parts[part])}</script>`;
const later = part => `${store(part)}\n<script>dispatchEvent(new CustomEvent('data', { detail: '${part}' }))</script>`;
const app = `(() => {\n'use strict';\nfunction startApp() {\nconst EXTRA_NAMES = ${json(names)};\nconst STATES = ${json(states)};\nconst T2S = ${read('data/t2s_chars.json').trim()};\n${read('src/core.js')}\n${read('src/i18n.js')}\n${read('src/app.js')}\n}\n${read('src/load.js')}\n})();`;

const routes = Object.keys(trips).length;
const page = read('src/index.html')
  .replace('<!-- build:head -->', () => `${headOf({ lang: 'en', tag: 'en', title: 'RoadTrip Butler: Free Road Trip Planner and Map' }, routes)}\n<link rel="manifest" href="manifest.webmanifest">\n${SITE_NAME}`)
  .replace('<!-- build:intro -->', () => `${introOf(routes)}\n${script(read('src/intro.js'))}`)
  .replace('<!-- build:styles -->', () => `<style>\n${leafletCss}\n${fonts}\n:root { --logo: ${LOGO_CSS}; }\n${read('src/style.css')}</style>`)
  .replace('<!-- build:scripts -->', () => `${script(read('vendor/leaflet/leaflet.js').replace(/\/\/# sourceMappingURL.*/, ''))}\n${store('places')}\n${script(app)}\n${later('routes')}\n${later('cards')}\n${later('english')}`);
// Which version this is, for sw.js to see that there is a new one without fetching it.
const version = createHash('sha256').update(page).digest('hex').slice(0, 12), html = page.replace('<meta charset="UTF-8">\n', m => `${m}<meta name="version" content="${version}">\n`);
writeFileSync(new URL('version.txt', import.meta.url), `${version}\n`);
writeFileSync(new URL('index.html', import.meta.url), html); // the site root is the app itself
console.log(`index.html  ${(html.length / 1024).toFixed(0)} KB`);

// The pages for search engines, one per language, from the same data.
const createCore = new Function(read('src/core.js') + ';return createCore')(), core = createCore(data);
const NAME = /^(.*[\u2e80-\u9fff\uff00-\uffef])\s*([^\u2e80-\u9fff\uff00-\uffef]+)$/; // as src/app.js takes a stop's two names apart
for (const p of Object.values(data.POIS)) {
  const m = p.name.replace(' (一號公路)', '').match(NAME);
  p.zh = m ? m[1] : p.name;
  p.latinName = p.latin || (m ? m[2] : p.name);
}
for (const [file, body] of Object.entries(makePages({ core, POIS: data.POIS, names, text, t2s: JSON.parse(read('data/t2s_chars.json')) }))) {
  writeFileSync(new URL(file, import.meta.url), body);
  console.log(`${file}  ${(Buffer.byteLength(body) / 1024).toFixed(0)} KB`);
}
