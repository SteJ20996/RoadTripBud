// The Chinese texts that data/english.txt gives in English: everything on the cards of stops and universities, the safety zones, the
// driving rules, the emergency numbers, the park guides, park-and-ride, the ferries and the sights. Exactly as the page asks for them, so a text that changes loses its translation, and
// `node build.mjs` stops until it has a new one. What the flights and cruises say is not translated yet.
//   node build.mjs && node tools/english.mjs      lists what has no translation, by stop or country
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
export const HAN = /[\u3400-\u9fff]/;
const noEmoji = s => s.replace(/^[\p{Extended_Pictographic}\p{Regional_Indicator}\uFE0F\u200D\s★]+/u, ''); // as in src/app.js
const LATIN_TAIL = /[A-Za-zÀ-ž][^\u2e80-\u9fff\uff00-\uffef]*$/; // a name that ends in Latin letters is shown by those, see guideName
const only = s => LATIN_TAIL.test(s || '') ? '' : s;

// [group, [kind, text]...]: a stop, a country, or a region of one
export function cardTexts(d) {
  const groups = [], add = (id, list) => { const rows = list.filter(([, s]) => s && HAN.test(s)); if (rows.length) groups.push([id, rows]); };
  const lines = list => (list || []).flatMap(x => [['line', x.name], ['number', x.show], ['line note', x.note]]);
  const guide = g => !g ? [] : [...(g.access ? (g.access.note.match(/[^。]+。?/g) || []).map(x => ['getting in', x]) : []), // shown sentence by sentence
    ...(g.rules || []).flatMap(x => [['driving zone', x.name], ['driving zone rule', x.note]]),
    ...(g.entrances || []).flatMap(x => [['entrance', only(x.name)], ['entrance road', x.road], ['entrance season', x.season], ['entrance note', x.note]]),
    ...(g.viewpoints || []).flatMap(x => [['viewpoint', only(x.name)], ['viewpoint note', x.note], ['walk', x.walk]]),
    ...(g.wildlife || []).flatMap(x => [['animal', x.name], ['animal warning', x.note]]),
    ...(g.hazards || []).flatMap(x => [['hazard', x.name], ['hazard warning', x.note]]),
    ...(g.camps || []).flatMap(x => [['campground', only(x.name)], ['campground season', x.season], ['campground booking', x.reserve]])];
  const ride = r => !r ? [] : [['park and ride', r.verdict], ...r.park.flatMap(x => [['parking lot', x.name], ['ride into town', x.ride], ['parking cost', x.cost], ['height limit', x.tall]]), ['transit ticket', r.ticket], ['last train', r.last],
    ...(r.trips || []).flatMap(x => [['day trip', only(x.to)], ['day trip by', x.by]])];
  const road = h => h ? [['breakdown', h.how], ['towing cost', h.cost]] : [];
  for (const [id, p] of Object.entries(d.POIS)) {
    const micro = d.CITY_MICRO[id], roads = d.PARK_ROADS.parks[id], fee = d.PASSES.stops[id];
    add(id, [['summary', p.summary], ['hours', p.hours], ['before you go', p.cutoff], ['booking', p.reserve], ['reality headline', p.truth && noEmoji(p.truth.badge)], ['reality', p.truth?.fact],
      ['why visit', p.why], ['access', p.tour], ['town', p.town], ['advisory', p.advisory?.text], ['notice', d.NOTICES?.[id]?.text], ['time to allow', d.STAYS.stops[id]?.note], ['fees', fee?.note],
      ['ticket', d.COSTS.tickets[id]?.label], ['weather station', d.CLIMATE[id]?.place],
      ...(micro?.zones || []).flatMap(z => [['zone', z.name], ['zone note', z.note], ['zone hotels', z.hotels], ['zone advice', z.advice]]), ...(micro?.foods || []).flatMap(f => [['food', noEmoji(f.name)], ['food why', f.why]]),
      ...(micro?.viral || []).map(v => ['photo spot', noEmoji(v.name)]),
      ...(roads?.roads || []).flatMap(r => [['road', only(r.name)], ['stretch', r.stretch], ['closure', r.how], ['closure note', r.note]]),
      ...(roads?.gate ? [['entrance', only(roads.gate.name)], ['entrance why', roads.gate.why], ['entrance avoid', roads.gate.avoid]] : []),
      ...(roads?.drive ? [['drive', only(roads.drive.name)], ['drive note', roads.drive.note], ...(roads.drive.stops || []).map(x => ['drive stop', only(typeof x === 'string' ? x : x.name)])] : []), ...guide(d.GUIDES[id]), ...ride(d.TRANSIT.cities[id]),
      ...(d.AIR.places[id] && !d.AIR.rides[id] ? [['no sightseeing flights', d.AIR.places[id].note], ...d.AIR.places[id].rules.map(x => ['flight rule', x.what])] : [])]); // where nobody flies, the card itself says why
  }
  for (const [code, c] of Object.entries(d.DRIVING.countries)) {
    const s = d.SOS.countries[code];
    add(`country ${code}`, [['alcohol', c.alcohol.note], ['speed', c.speed.note], ['tolls', c.toll.text], ['toll page', c.toll.site], ...c.rules.map(x => ['rule', x.text]), ...road(s?.highway), ...lines(s?.lines), ...(s?.tips || []).map(x => ['tip', x])]);
  }
  for (const [code, r] of Object.entries(d.SOS.regions)) add(`region ${code}`, [['region', r.name?.zh], ...road(r.highway), ...lines(r.lines)]);
  for (const [id, r] of Object.entries(d.SOS.cities)) add(`city ${id}`, [...road(r.highway), ...lines(r.lines)]);
  add('offices abroad', d.SOS.consular.flatMap(x => [['office', x.name], ['number', x.show], ['office note', x.note]]));
  for (const x of Object.values(d.PASSES.passes)) add(`pass ${x.name}`, [['pass name', x.name], ['price', x.price], ['covers', x.covers]]);
  add('roads shut in winter', d.WINTER.roads.map(r => ['road', only(r.name)]));
  add('ferry companies', Object.values(d.FERRIES.firms).flatMap(c => [['vehicle rules', c.limits], ['safety record', c.safety]]));
  for (const l of d.FERRIES.lines) add(`ferry ${l.a}-${l.b}`, [['no longer sails', l.stopped], ['vehicle rules', l.limits], ['rental car', l.rental], ['border', l.border], ['note', l.note], ...l.firms.flatMap(f => [['how often', f.often], ['season', f.season], ['fare', f.price]])]);
  for (const [id, list] of Object.entries(d.CITY_ATTRACTIONS)) add(`sights ${id}`, list.flatMap(x => [['sight', only(x.name)], ['sight why', x.why], ['sight note', x.note],
    ['sight review', x.review?.replace(/^客觀真實評價：/, '')], ['sight hours', x.hours], ['sight last entry', x.cutoff], ['sight booking', x.reserve], ['sight time to allow', d.STAYS.sights[x.id]?.note]]));
  add('road numbers', Object.values(d.HWY_CORRIDORS).map(c => ['road', c.hwy]));
  return groups;
}
export const readEnglish = text => new Map(text.split('\n').filter(l => l && !l.startsWith('# ')).map(l => l.split('\t')).map(([zh, en]) => [zh, en]));

// The data as they stand in the page, its parts put together again.
export function pageData(page) {
  const data = {};
  const isMap = x => !!x && typeof x === 'object' && !Array.isArray(x), fill = (a, b) => { for (const [k, v] of Object.entries(b)) if (isMap(a[k]) && isMap(v)) fill(a[k], v); else a[k] = v; };
  for (const part of ['places', 'routes', 'cards', 'english']) {
    const open = `id="data-${part}">`, at = page.indexOf(open) + open.length;
    if (at >= open.length) fill(data, JSON.parse(page.slice(at, page.indexOf('</script>', at))));
  }
  return data;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let known = new Map();
  try { known = readEnglish(readFileSync(new URL('../data/english.txt', import.meta.url), 'utf8')); } catch { /* none yet */ }
  for (const [id, rows] of cardTexts(pageData(readFileSync(new URL('../index.html', import.meta.url), 'utf8')))) for (const [kind, text] of rows) if (!known.has(text)) console.log(`${id}\t${kind}\t${text}`);
}
