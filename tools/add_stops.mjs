// Adds the stops researched after the original catalogue. Used by build.mjs and the tests.
const RAD = Math.PI / 180;
const apart = (a, b) => Math.hypot(a.lat - b.lat, (a.lon - b.lon) * Math.cos((a.lat + b.lat) / 2 * RAD));
const NEIGHBOURS = 5;
const landOf = state => !state.includes('-') ? 'US' : /^(CA|MX)-/.test(state) ? state.slice(0, 2) : state.split('-')[1];
const ADVISED = { all: 10, essential: 25, parts: 60 }; // red for a warning on the area itself, yellow when it is near

// The original safety scores come without a method, so a new stop cannot be scored the same way. It takes the middle
// score of the five nearest original stops of its kind and is marked as an estimate wherever the score is explained.
// Every preset that takes in a state grows with it, unless `overviews` names the ones that do: then the others keep
// the stops they had, so that a classic loop stays a trip somebody can drive.
export function addStops(data, more) {
  const existing = Object.values(data.POIS), scored = existing.filter(p => !p.estimated);
  const world = r => r.id === 'all_global';
  // as core.presetStops: no preset takes a stop where the UK Foreign Office advises against all but essential travel
  const shown = p => !['all', 'essential'].includes(p.advisory?.level);
  const members = r => r.ids ? r.ids : existing.filter(p => shown(p) && (world(r) || r.states.includes(p.state)));
  const before = new Map(data.REGION_PRESETS.map(r => [r, members(r).length]));
  if (more.overviews) {
    for (const r of data.REGION_PRESETS) {
      if (more.overviews[r.id]) {
        r.states = [...new Set([...r.states, ...more.overviews[r.id]])];
        delete r.ids; // an overview frozen by an earlier batch takes every stop in its countries again
      } else if (!world(r) && !r.ids) r.ids = members(r).map(p => p.id);
    }
  }
  // New presets go after the one they name; their label says how many stops they have once all are in.
  const fresh = (more.presets || []).map(({ after, ...r }) => {
    data.REGION_PRESETS.splice(data.REGION_PRESETS.findIndex(x => x.id === after) + 1, 0, r);
    return r;
  });
  for (const [id, s] of Object.entries(more.stops)) {
    if (data.POIS[id]) throw new Error(`${id} already exists`);
    const type = s.type || 'park';
    const near = scored.filter(p => p.type === type).sort((a, b) => apart(a, s) - apart(b, s)).slice(0, NEIGHBOURS);
    let safety = near.map(p => p.safety).sort((a, b) => a - b)[NEIGHBOURS >> 1];
    // From the third batch on, no higher than the lowest original score of its kind in the same country,
    // and never above what a UK Foreign Office warning for its own area allows.
    let safetyCap;
    if (more.capByCountry) {
      const same = scored.filter(p => p.type === type && landOf(p.state) === landOf(s.state)), low = Math.min(...same.map(p => p.safety));
      if (low < safety) [safety, safetyCap] = [low, 'country'];
    }
    if (s.advisory && ADVISED[s.advisory.level] < safety) [safety, safetyCap] = [ADVISED[s.advisory.level], 'advisory'];
    data.POIS[id] = { id, type, ...s, safety, estimated: true, ...(safetyCap && { safetyCap }) };
  }
  existing.push(...Object.keys(more.stops).map(id => data.POIS[id]));
  // some presets say how many stops they have, and one how many countries
  for (const [r, n] of before) {
    r.label = r.label.replace(new RegExp(`(?<=[( ])${n} 站\\)`), `${members(r).length} 站)`);
    if (more.overviews?.[r.id]) r.label = r.label.replace(/\d+ 國/, `${r.states.length} 國`);
  }
  for (const r of fresh) r.label = r.label.replace('{n}', members(r).length);
  return data;
}

// Universities are stops too, so that a trip can go there, but they are listed only for those who ask for them.
// Splits the largest countries into regions, for the lists of places only: `state` stays as it was.
// Pins of the original cards that were in the wrong place, moved by data/card_checks.json; the catalogue itself keeps them.
// The corridors that start or end there follow.
export function movePins(data, checks) {
  const moved = Object.entries(checks.stops).filter(([, c]) => c.fix && 'lat' in c.fix);
  for (const [id, { fix }] of moved) {
    Object.assign(data.POIS[id], { lat: fix.lat, lon: fix.lon });
    for (const [key, c] of Object.entries(data.HWY_CORRIDORS)) {
      const end = key.split('|').indexOf(id);
      if (end >= 0) c.pts = c.pts.with(end ? -1 : 0, [fix.lat, fix.lon]);
    }
  }
  return data;
}

export function addAreas(data, lines) {
  const all = Object.values(data.POIS), names = {};
  for (const [code, ...rest] of lines) {
    names[code] = { names: rest.slice(0, 7) };
    for (const id of rest[7].split(',')) {
      const p = data.POIS[id];
      if (!p || p.area || !code.startsWith(p.state + '-')) throw new Error(`areas.txt: ${code} ${id}`);
      p.area = code;
    }
  }
  const split = new Set(all.filter(p => p.area).map(p => p.state)), extra = p => p.type === 'campus' || p.type === 'port';
  for (const p of all.filter(p => split.has(p.state) && !p.area)) { // universities and ports take the region of the nearest stop
    if (!extra(p)) throw new Error(`areas.txt: no region for ${p.id}`);
    p.area = all.filter(q => q.state === p.state && !extra(q)).sort((a, b) => apart(p, a) - apart(p, b))[0].area;
  }
  return names;
}

// Names in Portuguese and Arabic of everything the page names itself, from one file. Where the Portuguese one is left out, the name in Latin letters serves.
export function addNames(data, states, lines) {
  const seen = new Set();
  for (const [kind, id, pt, ar] of lines) {
    const p = data.POIS[id], list = { area: states[id], tour: data.TOURS.trips[id], crossing: data.COSTS.crossings[id] }[kind]?.names;
    if (!ar || seen.has(`${kind} ${id}`) || !(kind === 'stop' || kind === 'uni' ? p : list && pt)) throw new Error(`names_pt_ar.txt: ${kind} ${id}`);
    seen.add(`${kind} ${id}`);
    if (list) list.push(pt, ar);
    else p.i18n = { ...p.i18n, ...(pt && { pt }), ar };
  }
  const want = [...Object.keys(data.POIS).map(id => `${data.POIS[id].type === 'campus' ? 'uni' : 'stop'} ${id}`), ...Object.keys(states).map(id => `area ${id}`),
    ...Object.entries(data.TOURS.trips).filter(([, x]) => x.names).map(([id]) => `tour ${id}`), ...data.COSTS.crossings.map((_, i) => `crossing ${i}`)].filter(x => !seen.has(x));
  if (want.length) throw new Error(`names_pt_ar.txt: nothing for ${want.slice(0, 9).join(', ')}`);
}

export function addCampuses(data, uni) {
  for (const [id, u] of Object.entries(uni.list)) {
    if (u.skip) continue; // kept for the ranking, never shown: a country no route goes to
    if (data.POIS[id]) throw new Error(`${id} already exists`);
    const { zone, ...rest } = u;
    data.POIS[id] = { id, type: 'campus', ...rest, checked: uni.checked };
    if (data.ZONES) data.ZONES[id] = zone;
  }
  data.UNI_LISTS = uni.lists;
  return data;
}

// Cruise ports: a stop at each home port's first passenger terminal, in the time zone of the nearest stop of its state or country.
// What the port's card shows, and the cruise lines, go to CRUISE.
const PORT_STATES = { AU: 'OC-AU', NZ: 'OC-NZ', SG: 'SEA-SG', GB: 'EU-UK', CN: 'EA-CN', HK: 'EA-HK', JP: 'EA-JP', KR: 'EA-KR', TW: 'EA-TW' };
const portState = c => c.startsWith('US-') ? c.slice(3) : c.startsWith('CA-') ? c : PORT_STATES[c.split('-')[0]] || `EU-${c}`;
const countryOf = state => !state.includes('-') ? 'US' : state;
// calls: data/cruise_calls.json, where each call of each cruise lies; every trip then carries `at`, a [lat, lon] for each call.
export function addPorts(data, cruise, roads = null, calls = null, times = null) {
  const stops = Object.values(data.POIS).filter(p => p.type !== 'campus' && p.type !== 'port');
  const { ports, ...rest } = cruise;
  data.CRUISE = { ...rest, ports: {} };
  // Roads traced from each port to its nearest stops (tools/port_roads.mjs): every row is in one country, so none needs road_countries.json.
  if (roads) {
    if (roads.roads.some(r => r.split(' ')[4] === '-')) throw new Error('port_roads.json: every road needs its country');
    if (times && times.ports.length !== roads.roads.length) throw new Error('road_times.json is out of step with port_roads.json: run tools/road_times.py');
    data.PORT_ROADS = { roads: times ? roads.roads.map((row, i) => withTime(row, times.ports[i])) : roads.roads, ports: roads.ports };
  }
  for (const [key, port] of Object.entries(ports)) {
    const id = `port_${key}`, state = portState(port.country), at = port.terminals[0];
    if (data.POIS[id]) throw new Error(`${id} already exists`);
    const nearIn = (list => list.map(p => ({ p, d: apart(p, at) })).sort((a, b) => a.d - b.d)[0])(stops.some(p => p.state === state) ? stops.filter(p => p.state === state) : stops.filter(p => countryOf(p.state) === countryOf(state)));
    // a port far from any stop in its state (Mobile, Alabama) takes the nearest one across the state line
    const across = nearIn.d * 69 > 90 && (list => list.map(p => ({ p, d: apart(p, at) })).sort((a, b) => a.d - b.d)[0])(stops.filter(p => countryOf(p.state) === countryOf(state)));
    const near = across && across.d < nearIn.d ? across : nearIn;
    if (!near) throw new Error(`${id}: no stop in ${state}`);
    const { name, latin, country, sources, ...card } = port;
    data.POIS[id] = { id, type: 'port', name: `${name} ${latin}`, latin, state, lat: at.lat, lon: at.lon, near: near.p.id, isle: near.p.id, checked: cruise.checked, sources }; // a terminal stands on the island of its nearest stop
    if (data.ZONES) data.ZONES[id] = data.ZONES[near.p.id];
    if (calls) {
      card.trips = card.trips.map(t => {
        const list = calls.trips[key]?.[t.name];
        if (!list || list.length !== t.calls.length) throw new Error(`cruise_calls.json: ${key} "${t.name}" needs a place for each of its ${t.calls.length} calls`);
        return { ...t, at: list.map(src => calls.places[src]) };
      });
    }
    data.CRUISE.ports[id] = card;
  }
  // A one-way cruise ends at a stop or a port that is on the map; a cruise that ends elsewhere only says where.
  for (const [id, port] of Object.entries(data.CRUISE.ports)) {
    for (const t of port.trips) if (t.to && (!data.POIS[t.to] || data.POIS[t.to].type === 'campus' || t.to === id)) throw new Error(`cruise.json: ${id} "${t.name}" ends at ${t.to}, which is not a stop or another port`);
  }
  return data;
}

// Where no official page was found, the card links to a news report, a ticket seller or a travel guide, and must not call it official.
const MEDIA = new RegExp(`(^|\\.)(${[
  'ctrip|trip|qunar|sina|sohu|ifeng|qq|163|mafengwo|dahepiao|koreacharts|telltrip|ktriptips|l-tike|at-s|walkerplus|jalan|chinahighlights|travelchinaguide|thechinajourney|csair|scol'.replace(/[^|]+/g, '$&.com'),
  '(sina|gmw|news|thepaper|chinabound|people|cnr|cctv).c(n|om|om.cn)|(chinadaily|chinanews|scol|voc).com.cn',
  'tuoitre.vn|goasia.cc|chido.jp|rurubu.jp|ana.co.jp|wikivoyage.org|wikipedia.org'].join('|').replace(/\./g, '\\.')})$`);
export function markMedia(data) {
  for (const p of Object.values(data.POIS)) if (p.resUrl && MEDIA.test(new URL(p.resUrl).hostname)) p.media = true;
  return data;
}

// The roads of China, Japan, Korea and Taiwan (data/east_roads.json, traced from OpenStreetMap) follow those traced from Natural Earth.
// Their minutes are driving times. Those of the others come from data/road_times.json, which follows each of them on OpenStreetMap.
// After them come the roads elsewhere that Natural Earth lacks, from the same source: the few found first (data/gap_roads.json), unless
// the search between all neighbouring stops found a better one, and those of that search (data/near_roads.json).
const withTime = (row, time) => { const [a, b, was, minutes] = row.split(' ', 4); return `${a} ${b} ${time}${row.slice(a.length + b.length + was.length + minutes.length + 3)}`; };
export function addRoads(data, east, gaps, times, near) {
  const { roads, corridors } = data.ROAD_LINES, lands = data.ROAD_COUNTRIES.roads.split(',');
  if (times.roads.length !== roads.length) throw new Error('road_times.json is out of step with road_lines.json: run tools/road_times.py');
  // How much of each road is expressway, in fiftieths, can be read back from the minutes it was drawn with: those came from 65 mph on
  // expressways and about 45 elsewhere (68 and 55 in North America). Then the real miles and minutes take their place.
  data.ROAD_LINES.fast = roads.map((row, i) => {
    const [, , miles, minutes, land] = row.split(' ', 5), [slow, top] = land === '-' ? [45, 65] : [55, 68], [d] = times.roads[i].split(' ');
    roads[i] = withTime(row, times.roads[i]);
    if (/\d/.test(lands[i])) lands[i] = lands[i].replace(/[\d.]+/g, x => (x * d / miles).toFixed(1));
    return String.fromCharCode(48 + Math.round(50 * Math.max(0, Math.min(1, (1 / slow - minutes / 60 / miles) / (1 / slow - 1 / top) || 0))));
  }).join('');
  const sums = {};
  for (const row of east.roads) { const [, , miles, minutes, land] = row.split(' ', 5), s = sums[land] ||= [0, 0]; s[0] += +miles; s[1] += +minutes; }
  data.ROAD_LINES.mph = { ...times.mph, ...Object.fromEntries(Object.entries(sums).map(([land, [miles, minutes]]) => [land, Math.round(miles / minutes * 60)])) };
  data.ROAD_LINES.set = times.set;
  for (const [key, text] of Object.entries(times.corridors)) {
    const [miles, minutes] = text.split(' '), [was, line] = corridors[key].split(' ');
    corridors[key] = `${miles} ${line} ${minutes}`;
    if (data.ROAD_COUNTRIES.corridors[key]) data.ROAD_COUNTRIES.corridors[key] = data.ROAD_COUNTRIES.corridors[key].replace(/(?<=[A-Z]{2})[\d.]+/g, x => (x * miles / was).toFixed(1));
  }
  data.ROAD_LINES.timed = roads.length;
  roads.push(...east.roads);
  data.ROAD_LINES.gaps = roads.length;
  if (times.gaps.length !== gaps.roads.length) throw new Error('road_times.json is out of step with gap_roads.json: run tools/road_times.py');
  const ends = row => row.split(' ', 2).sort().join('|'), found = new Set(near.roads.map(ends)), kept = gaps.roads.map((row, i) => i).filter(i => !found.has(ends(gaps.roads[i])));
  roads.push(...kept.map(i => withTime(gaps.roads[i], times.gaps[i])));
  data.ROAD_LINES.near = roads.length;
  roads.push(...near.roads);
  data.ROAD_LINES.fast2 = kept.map(i => near.gaps[i]).join('') + near.fast; // how much of these is motorway, from the first of `gaps` on
  data.ROAD_LINES.boats = Object.fromEntries(Object.entries(near.boats).map(([i, name]) => [data.ROAD_LINES.near + +i, name])); // the car ferries on them
  Object.assign(corridors, east.corridors);
  for (const [a, b] of [...gaps.roads, ...near.roads].map(r => r.split(' ', 2))) { delete corridors[`${a}|${b}`]; delete corridors[`${b}|${a}`]; } // it knows better
  data.ROAD_COUNTRIES.roads = lands.join() + ','.repeat(east.roads.length) + ',' + [...kept.map(i => gaps.lands[i]), ...near.lands]; // the rows of the first name their country themselves
  return data;
}

// More to see in each city, after the sights that were researched one by one.
export function addSights(data, more) {
  for (const [id, list] of Object.entries(more.cities)) {
    if (!data.POIS[id]) throw new Error(`sights: unknown stop ${id}`);
    const old = data.CITY_ATTRACTIONS[id] || [], from = old.filter(a => a.id.startsWith('see_')).length; // a later file goes on counting: trips people saved name sights by their id
    data.CITY_ATTRACTIONS[id] = [...old, ...list.map((s, i) => ({ id: `see_${id}_${from + i + 1}`, brief: true, ...s, checked: s.checked || more.checked })).filter(s => !s.gone)]; // one that has shut stays in the file, or the numbers after it would move
  }
  // news about places the original data already lists
  for (const [id, n] of Object.entries(more.notices || {})) (data.NOTICES ||= {})[id] ||= { ...n, checked: more.checked };
  return data;
}
