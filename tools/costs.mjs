// Reads data/tickets.txt: what the trip cost estimate counts at each stop.
// An amount is a number, or a list of [first month, last month, amount], [date, amount] and [amount] (any other day).
const amount = text => {
  const parts = text.split(',').map(x => {
    const [when, value] = x.includes(':') ? x.split(':') : ['', x], n = Number(value), m = when.match(/^(\d{1,2})-(\d{1,2})$/);
    if (!(n >= 0) || when && !m && isNaN(Date.parse(when))) throw new Error(`tickets.txt: cannot read ${text}`);
    return m ? [+m[1], +m[2], n] : when ? [when, n] : [n];
  });
  return parts.length === 1 && parts[0].length === 1 ? parts[0][0] : parts;
};
export function readTickets(text) {
  const out = {};
  for (const line of text.split('\n')) {
    if (!line.trim() || line.startsWith('#')) continue;
    const [id, facts, label, url] = line.split('|').map(x => x.trim()), row = {};
    if (out[id]) throw new Error(`tickets.txt: ${id} twice`);
    for (const f of facts.split(/\s+/)) {
      const [k, v] = f.split('=');
      if (f === '0') row.p = 0;
      else if (v === undefined && ['day', 'scan'].includes(k)) row[k] = true;
      else if (['p', 'c', 'g'].includes(k)) row[k] = amount(v);
      else if (['cur', 'with'].includes(k)) row[k] = v;
      else throw new Error(`tickets.txt: ${id} ${f}`);
    }
    if (label) row.label = label;
    if (url) row.url = url;
    out[id] = row;
  }
  return out;
}
