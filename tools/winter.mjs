// Roads that are shut for the winter, for the planner: which of the page's roads run over them, and the way round each. Used by build.mjs.
const KM = 111.195, STEP = 0.5;
export function decode(text, scale = 1e5) { // the packing of src/core.js
  const pts = [];
  let i = 0, lat = 0, lon = 0;
  const next = () => { let shift = 0, value = 0, c; do { c = text.charCodeAt(i++) - 63; value |= (c & 31) << shift; shift += 5; } while (c >= 32); return value & 1 ? ~(value >> 1) : value >> 1; };
  while (i < text.length) pts.push([(lat += next()) / scale, (lon += next()) / scale]);
  return pts;
}
const lineOf = row => row.slice(row.lastIndexOf(' ') + 1);
const box = pts => pts.reduce(([s, w, n, e], [lat, lon]) => [Math.min(s, lat), Math.min(w, lon), Math.max(n, lat), Math.max(e, lon)], [90, 180, -90, -180]);
// A point every half kilometre, and how far along each lies.
function dense(pts) {
  const out = [[...pts[0], 0]];
  for (let i = 1, at = 0; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]], d = Math.hypot((b[1] - a[1]) * Math.cos(a[0] * Math.PI / 180), b[0] - a[0]) * KM, n = Math.max(1, Math.ceil(d / STEP));
    for (let k = 1; k <= n; k++) out.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n, at + d * k / n]);
    at += d;
  }
  return out;
}
// The seasonal roads that carry through traffic: those of the parks and those of winter_roads.json. Two parks may share one.
export const closedRoads = (parks, winter) => [...new Map([...Object.values(parks).flatMap(g => g.roads).filter(r => r.through), ...winter].map(r => [r.name, r])).values()];

// Where a road of the page runs along a shut one, as the parts of its length from and to; null when it only crosses it or stays away.
// Both are drawn from different maps and simplified, so `reach` km apart still counts. It must run over half of the shut stretch, or most of
// its own length must lie on it.
function along(road, shut, reach) {
  const k = Math.cos(shut.pts[0][0] * Math.PI / 180), near = (p, q) => Math.hypot((p[1] - q[1]) * k, p[0] - q[0]) * KM < reach, m = reach / KM * 1.5;
  const [s, w, n, e] = shut.box, close = road.filter(p => p[0] > s - m && p[0] < n + m && p[1] > w - m / k && p[1] < e + m / k);
  if (!close.length) return null;
  const on = close.filter(p => shut.pts.some(q => near(p, q)));
  if (!on.length) return null;
  const covered = shut.pts.filter(q => on.some(p => near(p, q))).length / shut.pts.length, whole = road.at(-1)[2], part = (on.at(-1)[2] - on[0][2]) / whole;
  return covered >= 0.5 || part >= 0.6 ? [on[0][2] / whole, on.at(-1)[2] / whole] : null;
}
export function follows(data, roads) {
  const shut = roads.map(r => r.line.map(l => { const pts = dense(decode(l)); return { pts, box: box(pts), km: pts.at(-1)[2] }; }));
  const L = data.ROAD_LINES, out = { rows: {}, corridors: {} };
  const look = (pts, reach, put) => {
    const [s, w, n, e] = box(pts);
    let fine = null;
    shut.forEach((lines, i) => {
      if (!lines.some(l => l.box[0] < n + 0.05 && l.box[2] > s - 0.05 && l.box[1] < e + 0.05 && l.box[3] > w - 0.05)) return;
      fine ||= dense(pts);
      const parts = lines.map(l => along(fine, l, reach)).filter(Boolean);
      if (parts.length) put([i, +Math.min(...parts.map(p => p[0])).toFixed(2), +Math.max(...parts.map(p => p[1])).toFixed(2)]);
    });
  };
  // The last steps from the road map to a stop lie beside whatever road is there: whether a car gets to the stop is for `stops` to say.
  L.roads.forEach((row, i) => row.split(' ', 3)[2] < 3 && row.split(' ', 2).some(id => data.POIS[id]) || look(decode(lineOf(row), 1e4), i >= L.timed ? 1 : 2, x => (out.rows[i] ||= []).push(x)));
  for (const [key, text] of Object.entries(L.corridors)) if (text) look(decode(text.split(' ')[1], 1e4), 1.5, x => (out.corridors[key] ||= []).push(x));
  return out;
}
// Puts all of it into the page: the roads with their dates and the stops a car cannot reach then (data/winter_roads.json), what runs over
// those roads, and the ways round (data/winter_ways.json, made by tools/winter_ways.py). A road of a stop on a shut road runs over it even where it only ends there.
export function addWinter(data, winter, ways) {
  const roads = closedRoads(data.PARK_ROADS.parks, winter.roads), at = Object.fromEntries(roads.map((r, i) => [r.name, i])), { rows, corridors } = follows(data, roads);
  const index = names => names.map(n => { if (!(n in at)) throw new Error(`no such winter road: ${n}`); return at[n]; });
  const stops = Object.fromEntries(Object.entries(winter.stops).map(([id, { roads, skip }]) => [id, { roads: index(roads), ...(skip && { skip }) }]));
  const add = (list, key, id, last) => { for (const i of stops[id]?.roads || []) if (!list[key]?.some(x => x[0] === i)) (list[key] ||= []).push(last ? [i, 1, 1] : [i, 0, 0]); };
  data.ROAD_LINES.roads.forEach((row, i) => row.split(' ', 2).forEach((id, last) => add(rows, i, id, last)));
  for (const [key, text] of Object.entries(data.ROAD_LINES.corridors)) if (text) key.split('|').forEach((id, last) => add(corridors, key, id, last));
  data.WINTER = { roads: roads.map(({ name, from, to, year, guess, url, title }) => ({ name, from, to, ...(year && { year }), ...(guess && { guess }), url, title })), rows, corridors, stops,
    ways: ways.map(({ over, instead, ...w }) => ({ ...w, ...(over && { over: index(over) }), instead: index(instead) })) };
  return data;
}
