// The pairs of stops whose roads are traced, for tools/road_lines.py and tools/east_roads.py.
//   node tools/road_pairs.mjs <folder>      writes <folder>/world.json and <folder>/east.json
// Inside China, Hong Kong, Macau, Japan, Korea and Taiwan the roads come from OpenStreetMap: each stop is joined to its
// nearest ones and, if it is well known, to the other well-known ones up to 500 miles away; longer trips are put together
// from these. Everything else, and the roads that leave China, comes from Natural Earth.
import { readFileSync, writeFileSync } from 'node:fs';
import { addPorts, addStops } from './add_stops.mjs';
const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8'), folder = process.argv[2];
const D = ['east_parks', 'world_stops', 'more_stops', 'asia_stops'].reduce((d, f) => addStops(d, JSON.parse(read(`data/${f}.json`))), JSON.parse(read('data/sjrt01_full_geo_data.json')));
addPorts(D, JSON.parse(read('data/cruise.json')));
const core = new Function(read('src/core.js') + ';return createCore')()(D), P = D.POIS, ids = Object.keys(P).filter(i => P[i].type !== 'port');
export const EAST = ['CN', 'HK', 'MO', 'JP', 'KR', 'TW'];
const east = id => EAST.includes(core.countryAt(P[id])), miles = (a, b) => core.straightMiles(P[a], P[b]);
const NEAR = 12, KNOWN = 500, ACROSS = 500;
// Where the drive to a pin on a summit ends, if that is not the nearest road: Lake Kawaguchi, not the far side of Mt Fuji.
const DOORS = { mtfuji: [35.4983, 138.7689] };
const stops = list => Object.fromEntries(list.map(i => [i, { lat: P[i].lat, lon: P[i].lon, c: core.countryAt(P[i]), n: P[i].name, door: DOORS[i] }]));
const cor = keep => Object.entries(D.HWY_CORRIDORS).filter(([k]) => k.split('|').every(east) === keep).map(([k, v]) => ({ k, hwy: v.hwy, pts: v.pts }));

const world = [];
ids.forEach((a, i) => { for (const b of ids.slice(i + 1)) if (!(east(a) && east(b)) && !core.seaLegType(a, b) && (!east(a) && !east(b) || miles(a, b) <= ACROSS)) world.push([a, b, Math.round(miles(a, b))]); });
writeFileSync(`${folder}/world.json`, JSON.stringify({ stops: stops(ids), pairs: world, cor: cor(false) }));

const ours = ids.filter(east), pairs = new Map();
const add = (a, b) => { const [x, y] = a < b ? [a, b] : [b, a]; pairs.set(`${x}|${y}`, [x, y, Math.round(miles(x, y))]); };
for (const a of ours) {
  const near = ours.filter(b => b !== a && !core.seaLegType(a, b)).sort((x, y) => miles(a, x) - miles(a, y));
  near.slice(0, NEAR).forEach(b => add(a, b));
  if (!P[a].minor) near.filter(b => !P[b].minor && miles(a, b) <= KNOWN).forEach(b => add(a, b));
}
// The next stop in each of eight directions, so that a lonely stop is joined on every side.
for (const a of ours) for (let q = 0; q < 8; q++) {
  const b = ours.filter(b => b !== a && !core.seaLegType(a, b) && Math.floor((Math.atan2(P[b].lat - P[a].lat, (P[b].lon - P[a].lon) * Math.cos(P[a].lat * Math.PI / 180)) / Math.PI + 1) * 4) % 8 === q).sort((x, y) => miles(a, x) - miles(a, y))[0];
  if (b && miles(a, b) < 900) add(a, b);
}
// Cruise ports in these countries: to the nearest stops, as tools/port_roads.mjs does for the others.
const ports = Object.keys(P).filter(i => P[i].type === 'port' && east(i));
for (const a of ports) ours.filter(b => !core.seaLegType(a, b)).sort((x, y) => miles(a, x) - miles(a, y)).slice(0, 4).forEach(b => add(a, b));
for (const { k } of cor(true)) if (!core.seaLegType(...k.split('|'))) add(...k.split('|'));
writeFileSync(`${folder}/east.json`, JSON.stringify({ stops: stops([...ours, ...ports]), pairs: [...pairs.values()], cor: cor(true).filter(c => !core.seaLegType(...c.k.split('|'))) }));
console.log('world', world.length, 'pairs,', cor(false).length, 'corridors; east', pairs.size, 'pairs,', cor(true).length, 'corridors,', ours.length, 'stops,', ports.length, 'cruise ports');
