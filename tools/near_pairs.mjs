// The neighbouring stops outside East Asia, with the way the page takes between them now, for tools/near_roads.py.
//   node build.mjs && node tools/near_pairs.mjs <folder>      writes <folder>/near.json
//   node tools/near_pairs.mjs <folder> now                    the same with what the last run added, to see what it changed
// Neighbours are the eight nearest stops, the next one in each of eight directions, and every leg of the suggested trips, both as the
// page plans them now and as it did before the last run, whose new roads change the order of a few.
import { readFileSync, writeFileSync } from 'node:fs';
const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const page = read('index.html'), store = part => { const open = `id="data-${part}">`, at = page.indexOf(open) + open.length; return JSON.parse(page.slice(at, page.indexOf('</script>', at))); };
const data = () => ({ ...store('places'), ...store('routes') });
const D = data(), createCore = new Function(read('src/core.js') + ';return createCore')(), now = createCore(data());
// Without what the last run added.
if (D.ROAD_LINES.near && process.argv[3] !== 'now') {
  D.ROAD_LINES.roads.length = D.ROAD_LINES.near;
  D.ROAD_COUNTRIES.roads = D.ROAD_COUNTRIES.roads.split(',').slice(0, D.ROAD_LINES.near).join();
}
const core = createCore(D), P = D.POIS;
const EAST = ['CN', 'HK', 'MO', 'JP', 'KR', 'TW'], NEAREST = 8, FAR = 500;
const ours = Object.keys(P).filter(i => !['port', 'campus'].includes(P[i].type) && !EAST.includes(core.countryOf(P[i])));
const pairs = new Map(), add = (a, b) => pairs.set([a, b].sort().join(' '), [a, b].sort());
const miles = (a, b) => core.straightMiles(P[a], P[b]);
for (const a of ours) {
  const near = ours.filter(b => b !== a && !core.seaLegType(a, b) && miles(a, b) < FAR).sort((x, y) => miles(a, x) - miles(a, y));
  near.slice(0, NEAREST).forEach(b => add(a, b));
  const side = b => Math.floor((Math.atan2(P[b].lat - P[a].lat, (P[b].lon - P[a].lon) * Math.cos(P[a].lat * Math.PI / 180)) / Math.PI + 1) * 4) % 8;
  for (let q = 0; q < 8; q++) { const b = near.find(b => side(b) === q); if (b) add(a, b); }
}
const inOurs = new Set(ours);
for (const c of [core, now]) for (const t of c.TOURS) c.optimizeRoute(t.stops, t.origin, t.end || t.origin).forEach((b, i, r) => { if (i && inOurs.has(b) && inOurs.has(r[i - 1]) && b !== r[i - 1] && !core.seaLegType(r[i - 1], b)) add(r[i - 1], b); });
const drawn = new Set(D.ROAD_LINES.roads.slice(D.ROAD_LINES.gaps).map(r => r.split(' ', 2).sort().join(' ')));
const out = [...pairs].map(([key, [a, b]]) => {
  const leg = core.legInfo(a, b), road = core.roadBetween(a, b);
  // Where the page goes now, a point every few miles: tools/near_roads.py looks along that way too, however far round it is.
  const pts = road ? core.roadPath(a, b) : [], path = [];
  for (const [lat, lon] of pts) { const last = path.at(-1); if (!last || Math.hypot(last[0] - lat, last[1] - lon) > 0.08) path.push([+lat.toFixed(2), +lon.toFixed(2)]); }
  // A preset corridor names its road and the places on it, so its road is looked for by way of them.
  const named = D.HWY_CORRIDORS[`${a}|${b}`]?.pts || D.HWY_CORRIDORS[`${b}|${a}`]?.pts.toReversed();
  return [a, b, +miles(a, b).toFixed(1), +leg.miles.toFixed(1), Math.round(leg.hours * 60), !road ? 'none' : named ? 'corridor' : drawn.has(key) ? 'drawn' : 'net', path, ...(named ? [named.slice(1, -1)] : [])];
});
writeFileSync(`${process.argv[2]}/near.json`, JSON.stringify({ stops: Object.fromEntries(ours.map(i => [i, { lat: P[i].lat, lon: P[i].lon, c: core.countryOf(P[i]) }])), pairs: out }));
const count = {};
for (const p of out) count[p[5]] = (count[p[5]] || 0) + 1;
console.log(ours.length, 'stops,', out.length, 'pairs:', count);
