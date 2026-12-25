// From which zoom the map shows each place, so that a country seen whole is not a cloud of dots. Used by build.mjs and the tests.
// The original catalogue is always there. A stop added later comes in as soon as it no longer crowds one that is shown already,
// the better known first (fame.txt: how many Wikimedia pages, mostly Wikipedia's language editions, are about it), and a small one
// (`minor`) from zoom 7 at the earliest: a computer screen then shows fewer than ten Chinese provinces, or little more than Honshu.
// By zoom 9 all are there. From zoom 7 on, sights that stand clear of every stop fill the gaps; the rest wait for the city maps at zoom 10.
export const FIRST = 2, SMALL_FROM = 7, LAST = 9;
// Pixels between the middles of two dots, 14 across each: room for a finger, or just side by side for a place at least WELL_KNOWN pages are about.
export const APART = 22, CLOSE = 16, WELL_KNOWN = 80;
export const gap = pages => pages >= WELL_KNOWN ? CLOSE : APART;

const place = (p, z) => {
  const size = 256 * 2 ** z;
  return { x: size * (p.lon + 180) / 360, y: size * (0.5 - Math.log(Math.tan(Math.PI / 4 + p.lat * Math.PI / 360)) / (2 * Math.PI)), size };
};
export function pixelsApart(a, b, z) {
  const p = place(a, z), q = place(b, z), dx = Math.abs(p.x - q.x);
  return Math.hypot(Math.min(dx, p.size - dx), p.y - q.y); // the short way round the world
}
// The dots of one zoom in squares APART wide: whatever crowds a place is in its square or one of the eight around it.
function dotsAt(z) {
  const cell = new Map(), across = Math.max(1, Math.floor(256 * 2 ** z / APART));
  const square = p => { const { x, y, size } = place(p, z); return [Math.floor(x / size * across) % across, Math.floor(y / APART)]; };
  return {
    put(p) { const key = square(p).join(); if (!cell.has(key)) cell.set(key, []); cell.get(key).push(p); },
    crowds(p, room) {
      const [x, y] = square(p);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        for (const q of cell.get(`${(x + dx + across) % across},${y + dy}`) || []) if (pixelsApart(p, q, z) < room) return true;
      }
      return false;
    }
  };
}

export function setZooms(data, fame) {
  const all = Object.values(data.POIS).filter(p => p.type === 'city' || p.type === 'park');
  const shown = all.filter(p => !p.estimated);
  const later = all.filter(p => p.estimated).map(p => {
    const known = fame[p.id];
    if (known === undefined) throw new Error(`fame.txt: no line for ${p.id}`);
    return { p, known };
  }).sort((a, b) => !!a.p.minor - !!b.p.minor || b.known - a.known || (a.p.id < b.p.id ? -1 : 1));
  for (let z = FIRST; z <= LAST && later.length; z++) {
    const dots = dotsAt(z);
    shown.forEach(dots.put);
    // A stop that has to wait keeps its place: a lesser one beside it does not slip in first and then stand in its way.
    for (let i = 0; i < later.length; i++) {
      const { p, known } = later[i], waits = z < LAST && (p.minor && z < SMALL_FROM || dots.crowds(p, gap(known)));
      dots.put(p);
      if (waits) continue;
      p.zoom = z;
      shown.push(p);
      later.splice(i--, 1);
    }
  }
  return data;
}

// Every stop keeps its place, also one that is not shown yet; of the sights, the first on each stop's list come first.
export function setSightZooms(data) {
  const stops = Object.values(data.POIS).filter(p => ['city', 'park', 'port'].includes(p.type)), shown = [];
  const left = Object.values(data.CITY_ATTRACTIONS).flatMap(list => list.map((a, i) => ({ a, i }))).sort((x, y) => x.i - y.i);
  for (let z = SMALL_FROM; z <= LAST; z++) {
    const dots = dotsAt(z);
    [...stops, ...shown].forEach(dots.put);
    for (let i = 0; i < left.length; i++) {
      const { a } = left[i];
      if (dots.crowds(a, APART)) continue;
      a.zoom = z;
      shown.push(a);
      dots.put(a);
      left.splice(i--, 1);
    }
  }
  return data;
}
