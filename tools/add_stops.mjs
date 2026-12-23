// Adds the stops researched after the original catalogue. Used by build.mjs and the tests.
const RAD = Math.PI / 180;
const apart = (a, b) => Math.hypot(a.lat - b.lat, (a.lon - b.lon) * Math.cos((a.lat + b.lat) / 2 * RAD));
const NEIGHBOURS = 5;

// The original safety scores come without a method, so a new park cannot be scored the same way. It takes the
// middle score of the five nearest original parks and is marked as an estimate wherever the score is explained.
export function addStops(data, more) {
  const original = Object.values(data.POIS), parks = original.filter(p => p.type === 'park');
  const inPreset = r => r.id === 'all_global' ? original.length : (r.ids || original.filter(p => r.states.includes(p.state))).length;
  const before = new Map(data.REGION_PRESETS.map(r => [r, inPreset(r)]));
  for (const [id, s] of Object.entries(more.stops)) {
    if (data.POIS[id]) throw new Error(`${id} already exists in the original data`);
    const near = [...parks].sort((a, b) => apart(a, s) - apart(b, s)).slice(0, NEIGHBOURS);
    const safety = near.map(p => p.safety).sort((a, b) => a - b)[NEIGHBOURS >> 1];
    data.POIS[id] = { id, type: 'park', ...s, safety, estimated: true };
  }
  original.push(...Object.keys(more.stops).map(id => data.POIS[id]));
  // some presets say how many stops they have
  for (const [r, n] of before) r.label = r.label.replace(`(${n} 站)`, `(${inPreset(r)} 站)`);
  return data;
}

// Universities are stops too, so that a trip can go there, but they are listed only for those who ask for them.
export function addCampuses(data, uni) {
  for (const [id, u] of Object.entries(uni.list)) {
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
