// Reads data/lodging.txt: what a night costs around each stop. Three kinds of line:
//   @key | currency | factor | date | title | url | what the figures are, and why they are multiplied by the factor
//                       ~ before the factor: only estimated from what officials may spend there, so rounded to two digits
//   where | key | amount | note      where: stop ids, ISO 3166-2 regions or countries, separated by commas
//   camp CC | key | amount | note    one night for a motorhome and two adults
//   levels | budget | average | comfort | note    what each hotel class costs beside the average
// An amount is a number, then other amounts for some months: 350;7-9:420;11-2:450. The closest line wins: the stop's own,
// its region's, its country's. A country's own line also serves nights spent on the way between two stops.
const months = text => {
  const [base, ...others] = text.split(';'), year = Array(12).fill(Number(base));
  for (const x of others) {
    const [, from, to, n] = x.match(/^(\d{1,2})-(\d{1,2}):([\d.]+)$/) || [];
    if (!n || from > 12 || to > 12) throw new Error(`lodging.txt: cannot read ${text}`);
    for (let m = from - 1; ; m = (m + 1) % 12) { year[m] = Number(n); if (m === to - 1) break; }
  }
  if (!year.every(n => n > 0)) throw new Error(`lodging.txt: cannot read ${text}`);
  return year;
};
const round = (n, digits = 3) => Number(n.toPrecision(digits));
export function readLodging(text, regions) {
  const sources = {}, lines = {}, camps = {}, levels = [];
  for (const line of text.split('\n')) {
    if (!line.trim() || line.startsWith('#')) continue;
    const [where, key, value, ...more] = line.split('|').map(x => x.trim());
    if (where.startsWith('@')) { sources[where.slice(1)] = { cur: key, factor: Number(value.replace('~', '')), rough: value.startsWith('~'), date: more[0], title: more[1], url: more[2], why: more[3] }; continue; }
    if (where === 'levels') { levels.push(...[key, value, more[0]].map(Number)); continue; }
    const source = sources[key];
    if (!source) throw new Error(`lodging.txt: ${where} has no source ${key}`);
    source.used = true;
    const year = months(value).map(n => round(n * source.factor, source.rough ? 2 : 3)), rate = [source.cur, year.every(n => n === year[0]) ? year[0] : year, key, source.rough];
    const list = where.startsWith('camp ') ? camps : lines;
    for (const at of where.replace(/^camp /, '').split(',').map(x => x.trim())) {
      if (list[at]) throw new Error(`lodging.txt: ${at} twice`);
      list[at] = rate;
    }
  }
  const idle = Object.keys(sources).filter(k => !sources[k].used);
  if (idle.length) throw new Error(`lodging.txt: sources without a price: ${idle}`);
  if (levels.length !== 3 || !(levels[0] < 1 && levels[1] === 1 && levels[2] > 1)) throw new Error('lodging.txt: levels');
  return { sources, lines, camps, levels, of: (id, land) => lines[id] || lines[regions[id]] || lines[land] };
}
// For the page: every price once, which of them each stop has, and a link to the source of each country's own line.
export function lodgingFor(text, regions, stops) {
  const { sources, lines, camps, levels, of } = readLodging(text, regions), rates = [], index = new Map();
  const put = rate => {
    const row = [rate[0], rate[1], ...(rate[3] ? [1] : [])], key = JSON.stringify(row);
    if (!index.has(key)) index.set(key, rates.push(row) - 1);
    return index.get(key);
  };
  for (const at of Object.keys(lines)) if (!regions[at] && !/^[A-Z]{2}(-\w{1,4})?$/.test(at)) throw new Error(`lodging.txt: unknown stop ${at}`);
  const out = { rates, stops: {}, rest: {}, links: {}, campLinks: Object.fromEntries(Object.entries(camps).map(([k, v]) => [k, sources[v[2]].url])), camps: Object.fromEntries(Object.entries(camps).map(([k, v]) => [k, v.slice(0, 2)])), levels, checked: Object.values(sources).map(s => s.date).sort().at(-1) };
  for (const [id, land] of Object.entries(stops)) {
    const rate = of(id, land);
    if (!rate) continue;
    if (lines[land] && lines[land][0] !== rate[0]) throw new Error(`lodging.txt: ${id} is in ${rate[0]}, ${land} in ${lines[land][0]}`); // the nights of a country are added up
    out.stops[id] = put(rate);
  }
  for (const [at, rate] of Object.entries(lines)) if (/^[A-Z]{2}$/.test(at)) { out.rest[at] = put(rate); out.links[at] = sources[rate[2]].url; }
  return out;
}
