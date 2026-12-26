// The page is one file and arrives from the top down, so its data stand in it in the order they are needed: the places first,
// then the roads and what else a route is worked out with, then what is read on the cards. Someone who has been here and has
// routes waits for the roads; everyone else begins with the places. What has not come yet is there as empty lists.
const take = part => { const el = document.getElementById(`data-${part}`), data = JSON.parse(el.textContent); el.remove(); return data; };
const isMap = x => !!x && typeof x === 'object' && !Array.isArray(x);
const fill = (into, from) => { for (const [k, v] of Object.entries(from)) if (isMap(into[k]) && isMap(v)) fill(into[k], v); else into[k] = v; };
const DATA = take('places'), HERE = new Set(['places']);
let app = null;
addEventListener('data', ({ detail: part }) => {
  fill(DATA, take(part));
  HERE.add(part);
  if (app) app.arrived(part); else app = startApp();
});
// The end of the page, or of the connection: whatever is missing now will not come.
addEventListener('DOMContentLoaded', () => { HERE.add('end'); app ||= startApp(); app.ended(); });
const hasRoute = () => {
  if (/^#(trip\?|go\?(.*&)?tour=)/.test(location.hash)) return true;
  try { const s = JSON.parse(localStorage.getItem('sjrt01_state')); return s.selected.length > 1 || s.trips.length > 0 || !!s.voyage; } catch { return false; }
};
if (!hasRoute()) app = startApp();
