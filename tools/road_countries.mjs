// Which countries every stretch of road in Europe, Asia and the rest runs through, so a trip can name
// the ones it only passes (Munich to Venice needs an Austrian vignette though nobody stops there).
//   node tools/road_countries.mjs <countries-10m.json from the npm package world-atlas (Natural Earth, public domain)>
// Writes data/road_countries.json: for each row of road_lines.json without a country of its own, either one
// code, or miles per country in driving order; the same for the corridors that cross a border, those of east_roads.json too.
import { readFileSync, writeFileSync } from 'node:fs';
const root = new URL('../', import.meta.url), read = p => JSON.parse(readFileSync(new URL(p, root), 'utf8'));
const topo = JSON.parse(readFileSync(process.argv[2], 'utf8')), { scale, translate } = topo.transform;
const arcs = topo.arcs.map(arc => { let x = 0, y = 0; return arc.map(([dx, dy]) => [(x += dx) * scale[0] + translate[0], (y += dy) * scale[1] + translate[1]]); });
const ring = ids => ids.flatMap((i, n) => { const a = i < 0 ? [...arcs[~i]].reverse() : arcs[i]; return n ? a.slice(1) : a; });
const alpha2 = Object.fromEntries('AF004 AL008 DZ012 AD020 AO024 AR032 AU036 AT040 AZ031 BD050 BY112 BE056 BO068 BA070 BW072 BR076 BG100 KH116 CM120 CA124 CL152 CN156 CO170 HR191 CZ203 DK208 EC218 EG818 EE233 FI246 FR250 GE268 DE276 GR300 GT320 HK344 HU348 IS352 IN356 ID360 IR364 IQ368 IE372 IL376 IT380 JP392 JO400 KZ398 KE404 KP408 KR410 KW414 KG417 LA418 LV428 LS426 LI438 LT440 LU442 MO446 MY458 MX484 MC492 MN496 ME499 MA504 MZ508 MM104 NA516 NP524 NL528 NZ554 MK807 NO578 OM512 PK586 PY600 PE604 PH608 PL616 PT620 QA634 RO642 RU643 SM674 SA682 RS688 SG702 SK703 SI705 ZA710 ES724 SZ748 SE752 CH756 SY760 TW158 TJ762 TZ834 TH764 TR792 UA804 AE784 GB826 US840 UY858 UZ860 VA336 VN704 ZW716 YE887 MD498 CY196 PS275 LB422 LK144 BT064 BN096 ZM894 UG800 RW646 MW454 TN788 VE862 GY328 SR740 FJ242 WS882 TO776 VU548 NC540 PF258 CK184 MT470 MU480'.split(' ').map(x => [x.slice(2), x.slice(0, 2)]));
// Outlines that wrap round the world at the date line (Fiji, the far end of Russia) would claim points everywhere.
const lands = topo.objects.countries.geometries.filter(g => alpha2[g.id] || g.properties.name === 'Kosovo').flatMap(g => (g.type === 'Polygon' ? [g.arcs] : g.arcs || []).map(poly => {
  const rings = poly.map(ring), xs = rings[0].map(p => p[0]), ys = rings[0].map(p => p[1]);
  return { code: g.properties.name === 'Kosovo' ? 'XK' : alpha2[g.id], rings, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
})).filter(c => c.box[2] - c.box[0] < 300);
const inside = (rings, x, y) => {
  let hit = false;
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
};
let last = null; // the next point is nearly always in the same country
const has = (c, x, y) => x >= c.box[0] && x <= c.box[2] && y >= c.box[1] && y <= c.box[3] && inside(c.rings, x, y);
// Natural Earth draws Réunion as part of France; the map keeps it apart, as its prices and rules differ. Highway 1 from
// Tel Aviv to Jerusalem crosses the Latrun salient, which the outlines give to Palestine: an Israeli road under Israeli
// rules, which the UK advice on the West Bank leaves out (tools/road_lines.py lets only that corner back in).
const relabel = (code, lat, lon) => code === 'FR' && lon > 50 ? 'RE' : code === 'PS' && lon < 35.06 && lat > 31.8 && lat < 31.88 ? 'IL' : code;
const landAt = (lat, lon) => { if (!last || !has(last, lon, lat)) last = lands.find(c => has(c, lon, lat)) || last; return relabel(last?.code, lat, lon); };
// How far a point lies from the nearest edge of a country, in miles.
function awayFrom(code, lat, lon) {
  const k = Math.cos(lat * Math.PI / 180);
  let best = Infinity;
  for (const c of lands) if (c.code === code && lon > c.box[0] - 1 && lon < c.box[2] + 1 && lat > c.box[1] - 1 && lat < c.box[3] + 1) for (const r of c.rings) for (let i = 1; i < r.length; i++) {
    const ax = (r[i - 1][0] - lon) * k, ay = r[i - 1][1] - lat, bx = (r[i][0] - lon) * k, by = r[i][1] - lat, dx = bx - ax, dy = by - ay;
    const f = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(ax + f * dx, ay + f * dy) * 69);
  }
  return best;
}
const decode = s => { // the same packing as in src/core.js
  const out = []; let i = 0, lat = 0, lon = 0;
  const next = () => { let r = 0, shift = 0, b; do { b = s.charCodeAt(i++) - 63; r |= (b & 31) << shift; shift += 5; } while (b >= 32); return r & 1 ? ~(r >> 1) : r >> 1; };
  while (i < s.length) { lat += next(); lon += next(); out.push([lat / 1e4, lon / 1e4]); }
  return out;
};
const miles = (a, b) => Math.hypot(a[0] - b[0], (a[1] - b[1]) * Math.cos((a[0] + b[0]) / 2 * Math.PI / 180)) * 69;
// Miles per country in driving order. A corner of under a mile is the outline being coarse, not a border.
function through(line, length) {
  const pts = decode(line), runs = [];
  last = null;
  for (let i = 1; i < pts.length; i++) {
    const d = miles(pts[i - 1], pts[i]), n = Math.max(1, Math.ceil(d / 0.5));
    for (let k = 0; k < n; k++) {
      const f = (k + 0.5) / n, code = landAt(pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * f, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * f);
      const at = [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * f, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * f];
      if (code && runs.at(-1)?.code !== code) runs.push({ code, d: 0, at: [] });
      if (!runs.length) continue; // still over water
      runs.at(-1).d += d / n;
      runs.at(-1).at.push(at);
    }
  }
  // A road that never gets a mile away from the country it left (the A35 by the Rhine) only looks abroad because both lines are coarse.
  for (let i = 1; i < runs.length - 1; i++) {
    const r = runs[i];
    if (r.d < 12 && runs[i - 1].code === runs[i + 1].code && Math.max(...r.at.map(p => awayFrom(runs[i - 1].code, ...p))) < 1) r.code = runs[i - 1].code;
  }
  const sum = new Map(), all = runs.reduce((s, r) => s + r.d, 0) || 1;
  for (const r of runs) sum.set(r.code, (sum.get(r.code) || 0) + r.d);
  const kept = [...sum].filter(([, d]) => d >= 1 || d > all / 2);
  return !runs.length ? '' : kept.length > 1 ? kept.map(([c, d]) => `${c}${Math.round(d / all * length * 10) / 10}`).join(' ') : kept[0]?.[0] || runs[0].code;
}
const LINES = read('data/road_lines.json'), EAST = read('data/east_roads.json'); // the rows of the second name their country themselves
// Roads that keep to one country though their coarse lines cut a corner of the next, by their ends: the A1 from Split to Ploče, and on
// to Dubrovnik by the Pelješac Bridge, which has gone round the Bosnian coast at Neum since 2022.
const HOME = { '43.4557,16.8952 43.014,17.5535': 'HR', '43.014,17.5535 42.6565,18.1045': 'HR' };
const home = line => { const pts = decode(line); return HOME[`${pts[0]} ${pts.at(-1)}`]; };
const roads = LINES.roads.map(row => { const c = row.split(' '); return c[4] === '-' ? home(c.at(-1)) || through(c.at(-1), +c[2]) : ''; });
const corridors = Object.fromEntries(Object.entries({ ...LINES.corridors, ...EAST.corridors }).map(([k, v]) => [k, through(v.split(' ')[1], +v.split(' ')[0])]).filter(([, v]) => v.includes(' ')));
if (process.argv[3] !== '--dry') writeFileSync(new URL('data/road_countries.json', root), JSON.stringify({ source: 'Natural Earth 1:10m via world-atlas 2.0.2', roads: roads.join(','), corridors }) + '\n');
const count = {};
for (const r of [...roads, ...Object.values(corridors)]) for (const c of r.split(' ')) { const k = c.replace(/[\d.]+$/, ''); if (k) count[k] = (count[k] || 0) + 1; }
console.log(Object.entries(count).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', '), '| corridors', Object.keys(corridors).length);
