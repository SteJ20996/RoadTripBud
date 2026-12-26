// The neighbouring stops outside East Asia whose road is shut for part of the year, for tools/winter_ways.py.
//   node build.mjs && node tools/near_pairs.mjs <folder> now && node tools/winter_pairs.mjs <folder>      reads <folder>/near.json, writes <folder>/winter.json
import { readFileSync, writeFileSync } from 'node:fs';
import { pageData } from './english.mjs';
const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8'), folder = process.argv[2];
const data = pageData(read('index.html')), core = new Function(read('src/core.js') + ';return createCore')()(data), W = data.WINTER;
const near = JSON.parse(readFileSync(`${folder}/near.json`, 'utf8')), lines = JSON.parse(read('data/winter_roads.json')), parks = JSON.parse(read('data/park_roads.json')).parks;
const lineOf = Object.fromEntries([...Object.values(parks).flatMap(g => g.roads), ...lines.roads].filter(r => r.line).map(r => [r.name, r.line]));
// The sets of roads that are shut together on some day of the next two years, the smallest first.
const sets = new Map();
for (let day = Date.parse('2027-01-01'); day < Date.parse('2029-01-01'); day += 864e5) {
  const shut = W.roads.flatMap((r, i) => core.roadSpan(r, day).shut ? [i] : []);
  sets.set(shut.join(), shut);
}
const pairs = near.pairs.flatMap(p => { const over = core.roadBetween(p[0], p[1])?.over; return over?.length ? [{ pair: p.slice(0, 7), over }] : []; });
writeFileSync(`${folder}/winter.json`, JSON.stringify({ stops: near.stops, pairs: near.pairs, shut: pairs, at: lines.stops, sets: [...sets.values()].sort((a, b) => a.length - b.length),
  roads: W.roads.map(r => ({ name: r.name, line: lineOf[r.name] })) }));
console.log(pairs.length, 'pairs on', new Set(pairs.flatMap(p => p.over)).size, 'of', W.roads.length, 'roads,', sets.size, 'sets of shut roads');
