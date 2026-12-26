// Roads from each cruise port to the nearest stops in its state, so a trip that starts or ends at a port follows real roads.
//
//   node tools/port_roads.mjs pairs <pairs.json>
//   python3 -I tools/road_lines.py <python packages> <folder with na/, world/, admin1/> <pairs.json> <port_lines.json> na
//   python3 -I tools/road_lines.py ... world
//   python3 -I tools/road_lines.py ... finish
//   node tools/port_roads.mjs save <pairs.json> <port_lines.json>      (writes data/port_roads.json)
//
// Each port is paired with its nearest stop and the next two within 150 miles in the same state. The rows that come back
// are dead ends at the ports, so they change no road between two other stops (the planner never routes through a port).
// Ports in China, Japan, Korea and Taiwan are not among them: tools/road_pairs.mjs gives them to tools/east_roads.py.
import { readFileSync, writeFileSync } from 'node:fs';
import { addStops, addPorts, movePins } from './add_stops.mjs';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const [, , mode, pairsFile, linesFile] = process.argv;
const miles = (p, q) => Math.hypot(p.lat - q.lat, (p.lon - q.lon) * Math.cos(p.lat * Math.PI / 180)) * 69;

if (mode === 'pairs') {
  let D = JSON.parse(read('data/sjrt01_full_geo_data.json'));
  for (const f of ['east_parks', 'world_stops', 'more_stops', 'asia_stops']) D = addStops(D, JSON.parse(read(`data/${f}.json`)));
  movePins(D, JSON.parse(read('data/card_checks.json')));
  const cruise = JSON.parse(read('data/cruise.json'));
  const P = addPorts({ ...D, POIS: { ...D.POIS }, ZONES: {} }, cruise).POIS;
  const stops = {}, pairs = [];
  const roadside = Object.values(P).filter(q => q.type !== 'port' && q.type !== 'campus' && !q.byBoat);
  for (const p of Object.values(P).filter(p => p.type === 'port')) {
    const c = cruise.ports[p.id.slice(5)].country.split('-')[0];
    if (['CN', 'HK', 'JP', 'KR', 'TW'].includes(c)) continue; // traced with the stops there, tools/road_pairs.mjs
    stops[p.id] = { lat: p.lat, lon: p.lon, c, n: p.latin };
    const next = roadside.filter(q => q.state === p.state && q.id !== p.near).map(q => [q, miles(p, q)])
      .filter(([, d]) => d < 150).sort((x, y) => x[1] - y[1]).slice(0, 2).map(([q]) => q);
    for (const q of [P[p.near], ...next]) {
      stops[q.id] = { lat: q.lat, lon: q.lon, c, n: q.name };
      pairs.push([p.id, q.id, Math.round(miles(p, q))]);
    }
  }
  writeFileSync(pairsFile, JSON.stringify({ stops, pairs, cor: [] }));
  console.log(pairs.length, 'pairs from', Object.keys(stops).filter(k => k.startsWith('port_')).length, 'ports');
} else if (mode === 'save') {
  const { stops } = JSON.parse(readFileSync(pairsFile, 'utf8'));
  const rows = JSON.parse(readFileSync(linesFile, 'utf8')).roads.map(r => r.split(' '));
  // junctions are numbered from 0 in every run: give them names of their own, apart from those in road_lines.json
  for (const r of rows) for (const i of [0, 1]) if (/^\d+$/.test(r[i])) r[i] = 'pj' + r[i];
  // road_lines.py leaves the country of a road outside North America to road_countries.json; here it is the port's
  const land = Object.fromEntries(Object.entries(stops).map(([k, s]) => [k, s.c]));
  for (let changed = true; changed;) {
    changed = false;
    for (const r of rows) {
      if (r[4] !== '-') { land[r[0]] ||= r[4]; land[r[1]] ||= r[4]; continue; }
      const c = land[r[0]] || land[r[1]];
      if (c) { r[4] = c; land[r[0]] ||= c; land[r[1]] ||= c; changed = true; }
    }
  }
  const left = rows.filter(r => r[4] === '-');
  if (left.length) throw new Error('no country for ' + left.map(r => r[0] + '-' + r[1]).join(' '));
  // which ports each road serves: those reached from it through junctions alone, so a leg uses only its own port's roads
  const at = new Map();
  rows.forEach((r, i) => { for (const x of r.slice(0, 2)) at.set(x, [...(at.get(x) || []), i]); });
  const owners = rows.map(() => new Set());
  for (const port of Object.keys(stops).filter(k => k.startsWith('port_'))) {
    const seen = new Set([port]), todo = [port];
    while (todo.length) for (const i of at.get(todo.pop()) || []) {
      owners[i].add(port);
      for (const y of rows[i].slice(0, 2)) if (y.startsWith('pj') && !seen.has(y)) { seen.add(y); todo.push(y); }
    }
  }
  const lost = rows.filter((r, i) => !owners[i].size);
  if (lost.length) throw new Error('roads that serve no port: ' + lost.map(r => r[0] + '-' + r[1]).join(' '));
  const checked = new Date().toISOString().slice(0, 10);
  writeFileSync(new URL('../data/port_roads.json', import.meta.url), JSON.stringify({
    checked, source: 'Natural Earth 1:10m roads (public domain), traced from each cruise port to its nearest stops by tools/road_lines.py',
    roads: rows.map(r => r.join(' ')), ports: owners.map(s => [...s].sort().join(' '))
  }, null, 0).replace(/","/g, '",\n"') + '\n');
  console.log(rows.length, 'roads in', [...new Set(rows.map(r => r[4]))].length, 'countries');
} else {
  console.error('node tools/port_roads.mjs pairs <pairs.json> | save <pairs.json> <port_lines.json>');
  process.exit(1);
}
