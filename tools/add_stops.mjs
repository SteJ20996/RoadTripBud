// Adds the stops researched after the original catalogue. Used by build.mjs and the tests.
const RAD = Math.PI / 180;
const apart = (a, b) => Math.hypot(a.lat - b.lat, (a.lon - b.lon) * Math.cos((a.lat + b.lat) / 2 * RAD));
const NEIGHBOURS = 5;
const landOf = state => !state.includes('-') ? 'US' : /^(CA|MX)-/.test(state) ? state.slice(0, 2) : state.split('-')[1];
const ADVISED = { all: 10, essential: 25, parts: 60 }; // red for a warning on the area itself, yellow when it is near

// The original safety scores come without a method, so a new stop cannot be scored the same way. It takes the middle
// score of the five nearest original stops of its kind and is marked as an estimate wherever the score is explained.
// Every preset that takes in a state grows with it, unless `overviews` names the ones that do: then the others keep
// the stops they had, so that a classic loop stays a trip somebody can drive.
export function addStops(data, more) {
  const existing = Object.values(data.POIS), scored = existing.filter(p => !p.estimated);
  const world = r => r.id === 'all_global';
  // as core.presetStops: no preset takes a stop where the UK Foreign Office advises against all but essential travel
  const shown = p => !['all', 'essential'].includes(p.advisory?.level);
  const members = r => r.ids ? r.ids : existing.filter(p => shown(p) && (world(r) || r.states.includes(p.state)));
  const before = new Map(data.REGION_PRESETS.map(r => [r, members(r).length]));
  if (more.overviews) {
    for (const r of data.REGION_PRESETS) {
      if (more.overviews[r.id]) {
        r.states = [...new Set([...r.states, ...more.overviews[r.id]])];
        delete r.ids; // an overview frozen by an earlier batch takes every stop in its countries again
      } else if (!world(r) && !r.ids) r.ids = members(r).map(p => p.id);
    }
  }
  // New presets go after the one they name; their label says how many stops they have once all are in.
  const fresh = (more.presets || []).map(({ after, ...r }) => {
    data.REGION_PRESETS.splice(data.REGION_PRESETS.findIndex(x => x.id === after) + 1, 0, r);
    return r;
  });
  for (const [id, s] of Object.entries(more.stops)) {
    if (data.POIS[id]) throw new Error(`${id} already exists`);
    const type = s.type || 'park';
    const near = scored.filter(p => p.type === type).sort((a, b) => apart(a, s) - apart(b, s)).slice(0, NEIGHBOURS);
    let safety = near.map(p => p.safety).sort((a, b) => a - b)[NEIGHBOURS >> 1];
    // From the third batch on, no higher than the lowest original score of its kind in the same country,
    // and never above what a UK Foreign Office warning for its own area allows.
    let safetyCap;
    if (more.capByCountry) {
      const same = scored.filter(p => p.type === type && landOf(p.state) === landOf(s.state)), low = Math.min(...same.map(p => p.safety));
      if (low < safety) [safety, safetyCap] = [low, 'country'];
    }
    if (s.advisory && ADVISED[s.advisory.level] < safety) [safety, safetyCap] = [ADVISED[s.advisory.level], 'advisory'];
    data.POIS[id] = { id, type, ...s, safety, estimated: true, ...(safetyCap && { safetyCap }) };
  }
  existing.push(...Object.keys(more.stops).map(id => data.POIS[id]));
  // some presets say how many stops they have, and one how many countries
  for (const [r, n] of before) {
    r.label = r.label.replace(new RegExp(`(?<=[( ])${n} 站\\)`), `${members(r).length} 站)`);
    if (more.overviews?.[r.id]) r.label = r.label.replace(/\d+ 國/, `${r.states.length} 國`);
  }
  for (const r of fresh) r.label = r.label.replace('{n}', members(r).length);
  return data;
}

// Universities are stops too, so that a trip can go there, but they are listed only for those who ask for them.
// Splits the largest countries into regions, for the lists of places only: `state` stays as it was.
export function addAreas(data, lines) {
  const all = Object.values(data.POIS), names = {};
  for (const [code, ...rest] of lines) {
    names[code] = { names: rest.slice(0, 7) };
    for (const id of rest[7].split(',')) {
      const p = data.POIS[id];
      if (!p || p.area || !code.startsWith(p.state + '-')) throw new Error(`areas.txt: ${code} ${id}`);
      p.area = code;
    }
  }
  const split = new Set(all.filter(p => p.area).map(p => p.state));
  for (const p of all.filter(p => split.has(p.state) && !p.area)) {
    if (p.type !== 'campus') throw new Error(`areas.txt: no region for ${p.id}`);
    p.area = all.filter(q => q.state === p.state && q.type !== 'campus').sort((a, b) => apart(p, a) - apart(p, b))[0].area;
  }
  return names;
}

export function addCampuses(data, uni) {
  for (const [id, u] of Object.entries(uni.list)) {
    if (u.skip) continue; // kept for the ranking, never shown: a country no route goes to
    if (data.POIS[id]) throw new Error(`${id} already exists`);
    const { zone, ...rest } = u;
    data.POIS[id] = { id, type: 'campus', ...rest, checked: uni.checked };
    if (data.ZONES) data.ZONES[id] = zone;
  }
  data.UNI_LISTS = uni.lists;
  return data;
}

// More to see in each city, after the sights that were researched one by one.
export function addSights(data, more) {
  for (const [id, list] of Object.entries(more.cities)) {
    if (!data.POIS[id]) throw new Error(`city_sights.json: unknown stop ${id}`);
    data.CITY_ATTRACTIONS[id] = [...(data.CITY_ATTRACTIONS[id] || []),
      ...list.map((s, i) => ({ id: `see_${id}_${i + 1}`, brief: true, ...s, checked: more.checked }))];
  }
  // news about places the original data already lists
  for (const [id, n] of Object.entries(more.notices || {})) (data.NOTICES ||= {})[id] ||= { ...n, checked: more.checked };
  return data;
}
