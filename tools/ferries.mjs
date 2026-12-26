// Reads data/ferries.json, the ferry lines between the stops: ports, companies, and one entry for each line, whoever sails it.
//   ports: { key: { name, zh, ja, lat, lon, near, land, url } }     near: a stop on the same land, reached by road from the port;
//     land: the country of the port where that is not the country of the stop
//   firms: { key: { name, zh, ja, url, phone, limits, safety, safetyUrl } }     limits: what holds on all its ships; phone: with the
//     country code, or as dialled at home where it only works there (0120, 0570, 1577, 400)
//   lines: [{ a, b, car, rv, rail, min, wait, limits, rental, border, note, stopped, checked, firms: [{ code, often, season, months, price, fare, asOf, url, timetable, book }] }]
//     rail: a train that carries the cars; min: minutes at sea; wait: minutes to be there before it sails; months: only where a company rests for part of the year
//     stopped: since when nobody sails, and why; such a line is shown and never planned with
//     fare: { cur, person, car, rv, driver, low, site }, one way; driver: the driver travels on the fare of the vehicle, and person 0:
//       everyone in it does; low: the lowest fare, not the usual one; site: from a price comparison site
// For the page each line gets the months in which anyone sails, and the fare of the cheapest company for two people and a car (by: whose).
const KNOT = 1.15078, MOST = { car: 45, foot: 50, rail: 90 };
const isUrl = x => /^https?:\/\/[^\s"<>]+$/.test(x);
const milesBetween = (a, b) => {
  const r = Math.PI / 180, h = Math.sin((b.lat - a.lat) * r / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lon - a.lon) * r / 2) ** 2;
  return 2 * 3958.8 * Math.asin(Math.sqrt(h));
};
export function ferriesFor({ ports, firms, lines }, stops) {
  const bad = text => { throw new Error(`ferries.json: ${text}`); };
  for (const [key, p] of Object.entries(ports)) {
    if (!p.name || !(Math.abs(p.lat) <= 90) || !(Math.abs(p.lon) <= 180) || !isUrl(p.url)) bad(`port ${key}`);
    if (!stops[p.near]) bad(`port ${key} is near no stop: ${p.near}`);
    if (!lines.some(l => l.a === key || l.b === key)) bad(`port ${key} has no line`);
  }
  for (const [key, c] of Object.entries(firms)) {
    if (!c.name || c.url && !isUrl(c.url) || c.safetyUrl && !isUrl(c.safetyUrl) || c.phone && !/^\+?[\d ]+$/.test(c.phone)) bad(`company ${key}`);
    if (!lines.some(l => l.firms.some(f => f.code === key))) bad(`company ${key} has no line`);
  }
  const seen = new Set();
  const out = lines.map(l => {
    const name = `${l.a}-${l.b}`, pair = [l.a, l.b].sort().join();
    if (!ports[l.a] || !ports[l.b] || l.a === l.b || seen.has(pair)) bad(`line ${name}`);
    seen.add(pair);
    if (!l.stopped || l.min) {
      const knots = milesBetween(ports[l.a], ports[l.b]) / KNOT / (l.min / 60);
      if (!(l.min > 0) || !(knots > 1.5) || knots > MOST[l.rail ? 'rail' : l.car ? 'car' : 'foot']) bad(`${name} takes ${l.min} minutes, ${knots.toFixed(1)} knots`);
    }
    if (!l.stopped && !l.firms.length || !/^\d{4}-\d\d-\d\d$/.test(l.checked)) bad(`${name}: companies or date`);
    for (const f of l.firms) {
      if (!firms[f.code]) bad(`${name}: no company ${f.code}`);
      if (!l.stopped && ![f.url, f.timetable, f.book, firms[f.code].url].some(Boolean) || ![f.url, f.timetable, f.book].filter(Boolean).every(isUrl)) bad(`${name} ${f.code}: address`);
      if (f.months && !f.months.every(m => m >= 1 && m <= 12)) bad(`${name} ${f.code}: months`);
      const { cur, ...sums } = f.fare || {};
      if (f.fare && (!/^[A-Z]{3}$/.test(cur) || !Object.values(sums).every(x => x >= 0) || !(sums.person > 0 || sums.car > 0 || sums.rv > 0))) bad(`${name} ${f.code}: fare`);
    }
    const sailing = l.firms.length && l.firms.every(f => f.months) ? [...new Set(l.firms.flatMap(f => f.months))].sort((a, b) => a - b) : null;
    // Where the fare of a second person is not known, it still tells what the driver pays alone.
    const cost = f => (f.fare.person ?? 1e6) * (l.car && f.fare.driver ? 1 : 2) + (f.fare.car || f.fare.rv || 0);
    const fares = l.firms.filter(f => f.fare && (!l.car || f.fare.car > 0 || f.fare.rv > 0) && (f.fare.person !== undefined || f.fare.driver)), least = fares.filter(f => f.fare.cur === fares[0].fare.cur).sort((a, b) => cost(a) - cost(b))[0];
    // the cheapest for a car may not say what a motorhome pays: then the cheapest that does
    const rv = least && least.fare.rv === undefined && fares.find(f => f.fare.rv > 0 && f.fare.cur === least.fare.cur && f.fare.driver === least.fare.driver)?.fare.rv;
    return { ...l, ...(sailing && sailing.length < 12 && { months: sailing }), ...(least && { by: least.code, fare: { ...least.fare, ...(rv && { rv }) } }) };
  });
  return { ports: Object.fromEntries(Object.entries(ports).map(([k, { url, ...p }]) => [k, p])), firms, lines: out };
}
