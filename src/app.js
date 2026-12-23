// UI and map engines. Expects DATA, EXTRA_NAMES and T2S from the build, plus core.js and i18n.js.
const core = createCore(DATA);
const { POIS, CITY_MICRO, CITY_ATTRACTIONS } = DATA;
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const MICRO_ZOOM = 10;
const GROUPS = ['NA', 'EU', 'EA', 'OC', 'SEA', 'MEA', 'SA', 'ALL'];
const isPhone = () => matchMedia('(max-width: 860px)').matches;

for (const [id, names] of Object.entries(EXTRA_NAMES)) POIS[id].i18n = { ...names, ...POIS[id].i18n };

// ===================================================================== state
// storage names are never shown; changing them would lose saved trips
const STORE = 'sjrt01_state', KEY_STORE = 'sjrt01_gmaps_key';
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* private mode */ } }
};
const DEFAULTS = {
  lang: 'zh-TW', labelMode: 'sys', base: 'roadmap',
  origin: 'la', selected: ['la', 'lv', 'vof', 'zion', 'bryce', 'hb', 'ac', 'mv', 'gc', 'sedona', 'phx', 'hoover'],
  originPlay: false, idealHours: 6.5, limitHours: 9, colorMode: 'day',
  safetyWeight: 75, mixPct: 30, flexPct: 150,
  travel: 'car', rvType: 'motor', rvFt: 25, camps: false,
  group: 'NA', states: ['CA', 'NV', 'UT', 'AZ'], recent: []
};
const state = { ...DEFAULTS, engine: 'leaflet', tab: 'trip', type: 'all', preset: '', query: '', card: null, zoom: 5 };
try {
  const saved = JSON.parse(store.get(STORE) || '{}');
  for (const k of Object.keys(DEFAULTS)) if (typeof saved[k] === typeof DEFAULTS[k] && Array.isArray(saved[k]) === Array.isArray(DEFAULTS[k])) state[k] = saved[k];
} catch { /* unreadable state: start fresh */ }
if (!POIS[state.origin]) state.origin = DEFAULTS.origin;
if (!LANG_COL.hasOwnProperty(state.lang)) state.lang = DEFAULTS.lang;
state.selected = state.selected.filter(id => POIS[id]);
const save = () => store.set(STORE, JSON.stringify(Object.fromEntries(Object.keys(DEFAULTS).map(k => [k, state[k]]))));

let plan = null;
let order = new Map(); // station id -> position in the route

// ===================================================================== language
const t2s = new Map([...T2S.from].map((c, i) => [c, [...T2S.to][i]]));
// 著 becomes 着 as a particle, but stays in words such as 著名.
const toSimplified = s => Array.from(s, c => t2s.get(c) || c).join('')
  .replace(/着(?=[名作称者])|(?<=[显原名巨编卓])着/g, '著');
// Station content exists only in Traditional Chinese, so other languages show it as is.
const content = s => state.lang === 'zh-CN' ? toSimplified(s) : s;
const noEmoji = s => s.replace(/^[\p{Extended_Pictographic}\p{Regional_Indicator}\uFE0F\u200D\s★]+/u, '');

function t(key, vars) {
  let s = STRINGS[key][LANG_COL[state.lang]];
  if (state.lang === 'zh-CN') s = toSimplified(s);
  return vars ? s.replace(/\{(\w+)\}/g, (_, k) => vars[k]) : s;
}

const CJK = '\\u2e80-\\u9fff\\uff00-\\uffef';
const NAME_SPLIT = new RegExp(`^(.*[${CJK}])\\s*([^${CJK}]+)$`);
const LOCAL_NAMES = { cdmx: 'Ciudad de México', montreal: 'Montréal', quebec_city: 'Québec', teotihuacan: 'Teotihuacán' };
for (const p of Object.values(POIS)) {
  const m = p.name.replace(' (一號公路)', '').match(NAME_SPLIT);
  p.zh = m ? m[1] : p.name;
  p.latinName = p.latin || (m ? m[2] : p.name);
  p.localName = p.local || LOCAL_NAMES[p.id] || p.latinName;
}
const I18N_FIELD = { ko: 'ko', ja: 'ja', 'fr-FR': 'fr', 'es-MX': 'es' };
function nameOf(p) {
  if (state.lang === 'zh-TW') return p.zh;
  if (state.lang === 'zh-CN') return toSimplified(p.zh);
  return p.i18n?.[I18N_FIELD[state.lang]] || p.latinName;
}
function mapName(p) {
  return state.labelMode === 'local' ? p.localName : state.labelMode === 'latin' ? p.latinName : nameOf(p);
}
function stateName(code) {
  const p = Object.values(POIS).find(x => x.state === code);
  const country = core.countryOf(p);
  if (code === 'EA-HK') return `${nameOf(POIS.hongkong)}, ${nameOf(POIS.macau)}`;
  if (STATES[code]) return STATES[code].names[LANG_IDS.indexOf(state.lang)];
  return countryName(country);
}
function countryName(iso) {
  try { return new Intl.DisplayNames([state.lang], { type: 'region' }).of(iso); } catch { return iso; }
}
function placeLine(p) {
  const c = core.countryOf(p), s = stateName(p.state);
  if (!STATES[p.state]) return s;
  return /^(zh|ja|ko)/.test(state.lang) ? `${countryName(c)} ${s}` : `${s}, ${countryName(c)}`;
}
const presetName = r => state.lang.startsWith('zh') ? content(noEmoji(r.label)) : PRESET_NAMES[r.id][LANG_COL[state.lang] - 1];

const unitFmt = (n, unit, digits) => new Intl.NumberFormat(state.lang, { style: 'unit', unit, unitDisplay: 'short', maximumFractionDigits: digits }).format(n);
const hoursText = h => unitFmt(h, 'hour', 1);
// Distances follow the road signs where the trip starts.
const usesMiles = () => ['US', 'GB'].includes(core.countryOf(POIS[state.origin]));
const distText = mi => usesMiles() ? unitFmt(mi, 'mile', 0) : unitFmt(mi * 1.609344, 'kilometer', 0);

const dots = (...parts) => parts.filter(Boolean).map(esc).join('<i class="sep"></i>');
function score(n, tier = core.scoreTier(n)) { return `<span class="score t-${tier}">${n}</span>`; }

function applyLanguage() {
  document.documentElement.lang = { 'zh-TW': 'zh-Hant', 'zh-CN': 'zh-Hans' }[state.lang] || state.lang;
  document.title = `RoadTrip Butler ${t('appName')}`;
  document.querySelectorAll('[data-t]').forEach(el => { el.textContent = t(el.dataset.t); });
  document.querySelectorAll('[data-aria]').forEach(el => el.setAttribute('aria-label', t(el.dataset.aria)));
  document.querySelectorAll('[data-ph]').forEach(el => { el.placeholder = t(el.dataset.ph); });

  const groupOf = {};
  Object.values(POIS).forEach(p => (groupOf[core.continentOf(p)] ||= []).push(p));
  const options = (keep) => GROUPS.filter(g => groupOf[g]).map(g => {
    const list = groupOf[g].filter(keep);
    return list.length ? `<optgroup label="${esc(t('reg' + g))}">${list.map(p => `<option value="${p.id}">${esc(nameOf(p))}</option>`).join('')}</optgroup>` : '';
  }).join('');
  $('flySelect').innerHTML = `<option value="">${esc(t('flyTo'))} (${Object.keys(CITY_MICRO).length})</option>` + options(p => CITY_MICRO[p.id]);
  $('langSelect').value = state.lang;
}

// ===================================================================== toast
let toastTimer;
function toast(msg) {
  $('toast').textContent = msg;
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), 3600);
}

// ===================================================================== trip changes
function replan() {
  plan = core.buildItinerary({
    origin: state.origin, selectedIds: state.selected, idealHours: state.idealHours, limitHours: state.limitHours,
    originPlay: state.originPlay, colorMode: state.colorMode
  });
  order = new Map();
  plan.route.forEach((id, i) => { if (!order.has(id)) order.set(id, i); });
  save();
}
function tripChanged({ fit = false } = {}) {
  replan();
  renderSummary();
  renderTrip();
  renderPlaces();
  renderPrefs();
  renderCard();
  drawMap();
  if (fit) fitRoute();
}
// The route stays the same; only what is shown about nights and campgrounds changes.
function travelChanged() {
  save();
  renderTrip();
  renderPrefs();
  renderCard();
  engine().drawMicro();
  engine().tidy();
}
function toggleStop(id) {
  if (id === state.origin) return toast(t('toastOriginLocked'));
  const had = state.selected.includes(id);
  state.selected = had ? state.selected.filter(x => x !== id) : [...state.selected, id];
  state.preset = '';
  tripChanged();
  toast(t(had ? 'toastRemoved' : 'toastAdded', { name: nameOf(POIS[id]) }));
}
function setOrigin(id) {
  state.recent = [state.origin, ...state.recent].filter((x, i, a) => x !== id && a.indexOf(x) === i).slice(0, 4);
  state.origin = id;
  if (!state.selected.includes(id)) state.selected = [id, ...state.selected];
  tripChanged();
  toast(t('toastOrigin', { name: nameOf(POIS[id]) }));
}
function statesOfGroup(g) {
  return g === 'ALL' ? [] : [...new Set(Object.values(POIS).filter(p => core.continentOf(p) === g).map(p => p.state))];
}
const scopeStates = () => state.states.length ? state.states : statesOfGroup(state.group);
function autoSelect() {
  const scope = scopeStates();
  if (scope.length && !scope.includes(POIS[state.origin].state)) {
    const pool = core.poisInStates(scope);
    state.origin = (pool.find(p => p.type === 'city') || pool[0]).id;
  }
  state.preset = '';
  state.selected = core.autoSelect({
    origin: state.origin, activeStates: scope,
    safetyWeight: state.safetyWeight, mixPct: state.mixPct, flexPct: state.flexPct
  });
}

// ===================================================================== panel: summary and itinerary
function renderSummary() {
  const sum = k => plan.days.reduce((s, d) => s + d[k], 0);
  const ids = [...order.keys()];
  const miles = sum('miles'), sea = sum('seaHours');
  $('originName').textContent = nameOf(POIS[state.origin]);
  $('originPlace').textContent = stateName(POIS[state.origin].state);
  $('figDays').textContent = plan.days.length;
  $('figStops').textContent = ids.length;
  $('figHours').textContent = new Intl.NumberFormat(state.lang, { maximumFractionDigits: 0 }).format(sum('driveHours'));
  $('figSafety').textContent = Math.round(ids.reduce((s, id) => s + POIS[id].safety, 0) / ids.length);
  const both = [unitFmt(miles, 'mile', 0), unitFmt(miles * 1.609344, 'kilometer', 0)];
  if (!usesMiles()) both.reverse();
  $('figDistance').innerHTML = dots(both.join(' / '), sea && t('seaHours', { h: sea.toFixed(1) }));
}

function pinHtml(id, tag = 'i') {
  const start = id === state.origin;
  return `<${tag} class="pin ${POIS[id].type}${start ? ' start' : ''}">${start ? '★' : order.get(id) + 1}</${tag}>`;
}
function stopRow(id) {
  const p = POIS[id];
  return `<li class="stop">${pinHtml(id)}<button type="button" data-open="${id}"><span class="nm">${esc(nameOf(p))}</span>${score(p.safety)}</button></li>`;
}
function nightRow() { return `<li class="stop night">${esc(t('overnight'))}</li>`; }
function legRow(l) {
  const road = l.sea ? t(l.sea === 'ferry' ? 'ferryLeg' : 'flightLeg') : l.hwy ? content(l.hwy) : t('estimatedRoad');
  const part = l.parts > 1 ? t('partOf', { part: l.part, parts: l.parts }) : '';
  return `<li class="leg${l.sea ? ' sea' : ''}">${l.estimated ? esc(road) : `<b>${esc(road)}</b>`}<span>${dots(distText(l.miles), hoursText(l.hours), part)}</span></li>`;
}
// Every known RV campground near a stop, whichever station lists it, so the distance is honest.
const NIGHT_MILES = 50;
const campsAround = id => {
  const found = new Map();
  for (const x of new Set([...Object.keys(GUIDES), ...Object.keys(US_CAMPS.parks)])) {
    for (const c of campsOf(x)) {
      const d = core.straightMiles(POIS[id], c);
      if (c.rv && d <= NIGHT_MILES) found.set(`${c.lat},${c.lon}`, { c, d });
    }
  }
  return [...found.values()];
};
// Where to sleep after a day's last stop: campgrounds for an RV, green zones for everyone else.
function nightHtml(d) {
  const last = d.legs.at(-1), id = d.originPlay ? state.origin : last && last.part === last.parts && last.to;
  if (!id) return '';
  if (!isRv()) {
    const green = (CITY_MICRO[id]?.zones || []).filter(z => z.tier === 'safe').sort((a, b) => b.score - a.score).slice(0, 2);
    return green.length ? `<div class="sleep"><b>${esc(t('nightArea'))}</b><button type="button" class="link" data-open="${id}">${dots(...green.map(z => content(z.name)))}</button></div>` : '';
  }
  const all = campsAround(id), ok = all.filter(x => campFit(x.c) < 2).sort((a, b) => campFit(a.c) - campFit(b.c) || a.d - b.d), within = { d: distText(NIGHT_MILES) };
  const line = ({ c, d }) => dots(d > 5 && t('distAway', { d: distText(d) }), campLimitFt(c) ? t('fitYes', { n: lengthText(state.rvType === 'trailer' && c.trailerMaxFt || c.rvMaxFt, c.rvMaxM) }) : t('fitUnknown'));
  const body = !all.length ? `<span>${esc(t('noCampData', within))}</span>`
    : (ok.length ? `<ul>${ok.slice(0, 3).map(x => `<li>${goTo(x.c, x.c.name)}<small>${line(x)}</small></li>`).join('')}</ul>` : `<span>${esc(t('noCampFit', within))}</span>`) +
      (campsOf(id).length > 3 ? `<button type="button" class="link" data-open="${id}">${esc(t('seeAll', { n: campsOf(id).length }))}</button>` : '');
  return `<div class="sleep"><b>${esc(t('nightCamp'))}</b>${body}</div>`;
}
function renderTrip() {
  if (plan.route.length < 2 && !state.originPlay) {
    $('dayList').innerHTML = `<p class="empty">${esc(t('emptyTrip'))}</p>`;
    return;
  }
  $('dayList').innerHTML = plan.days.map((d, i) => {
    let rows;
    if (d.originPlay) {
      rows = stopRow(state.origin) + `<li class="leg none">${esc(t('originPlayDay', { name: nameOf(POIS[state.origin]) }))}</li>`;
    } else if (!d.legs.length) {
      return '';
    } else {
      rows = (d.legs[0].part > 1 ? nightRow() : stopRow(d.legs[0].from)) +
        d.legs.map(l => legRow(l) + (l.part < l.parts ? nightRow() : stopRow(l.to))).join('');
    }
    const totals = d.originPlay ? '' : `<span>${dots(distText(d.miles), hoursText(d.driveHours + d.seaHours))}</span>`;
    return `<section class="day" style="--c:${d.color}">
      <button type="button" class="day-head" data-day="${i}" title="${esc(t('showDay', { n: i + 1 }))}"><b>${esc(t('dayN', { n: i + 1 }))}</b>${totals}${d.overIdeal ? `<em>${esc(t('overIdeal'))}</em>` : ''}</button>
      <ol class="strip" style="--c:${d.color}">${rows}</ol>${i < plan.days.length - 1 ? nightHtml(d) : ''}
    </section>`;
  }).join('');
}

// ===================================================================== panel: places
const fold = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const haystack = new Map(Object.values(POIS).map(p => [p.id,
  fold([p.name, toSimplified(p.zh), p.latinName, p.localName, ...Object.values(p.i18n || {})].join(' '))]));

// Places whose own name matches come before those that only share a state or country.
const areaWords = new Map([...new Set(Object.values(POIS).map(p => p.state))].map(code => {
  const iso = core.countryOf(Object.values(POIS).find(p => p.state === code));
  const countries = LANG_IDS.map(l => { try { return new Intl.DisplayNames([l], { type: 'region' }).of(iso); } catch { return iso; } });
  return [code, fold([...(STATES[code]?.names || []), ...countries].join(' '))];
}));
function findPlaces(q) {
  const all = Object.values(POIS), named = all.filter(p => haystack.get(p.id).includes(q));
  return [...named, ...all.filter(p => areaWords.get(p.state).includes(q) && !haystack.get(p.id).includes(q))];
}
function listedPlaces() {
  const q = fold(state.query.trim());
  const pool = q ? findPlaces(q) : core.poisInStates(scopeStates());
  return pool.filter(p => state.type === 'all' || (state.type === 'micro' ? CITY_MICRO[p.id] : p.type === state.type));
}
const presetGroup = r => r.id === 'all_global' ? 'ALL' : core.continentOf(POIS[r.origin]);

function renderPlaces() {
  $('browse').hidden = !!state.query.trim();
  $('regionTabs').innerHTML = GROUPS.map(g => `<button type="button" data-group="${g}" aria-pressed="${g === state.group}">${esc(t('reg' + g))}</button>`).join('');
  $('presetList').innerHTML = core.REGION_PRESETS.filter(r => presetGroup(r) === state.group).map(r =>
    `<button type="button" data-preset="${r.id}" aria-pressed="${r.id === state.preset}">${esc(presetName(r).replace(/\s*[（(]\d+ 站[)）]/, '').replace(/ (\d+) 站[)）]/, ')'))}<small>${core.presetStops(r).length}</small></button>`).join('');
  const counts = {};
  core.poisInStates(statesOfGroup(state.group)).forEach(p => { counts[p.state] = (counts[p.state] || 0) + 1; });
  $('stateList').innerHTML = Object.keys(counts).map(s =>
    `<button type="button" data-state="${s}" aria-pressed="${state.states.includes(s)}">${esc(stateName(s))}<small>${counts[s]}</small></button>`).join('');
  $('clearFilter').hidden = !state.states.length;
  $('typeFilter').innerHTML = [['all', 'typeAll'], ['city', 'typeCity'], ['park', 'typePark'], ['micro', 'typeMicro']].map(([v, k]) =>
    `<button type="button" data-type="${v}" aria-pressed="${v === state.type}">${esc(t(k))}</button>`).join('');

  const list = listedPlaces();
  $('useThese').hidden = !list.length;
  $('useThese').textContent = t('useThese', { n: list.length });
  $('placeList').innerHTML = list.map(p => {
    const on = order.has(p.id), name = nameOf(p);
    return `<li><button type="button" class="open" data-open="${p.id}"><b>${esc(name)}</b><small>${esc(placeLine(p))}</small>${score(p.safety)}</button>
      <button type="button" class="pick" data-pick="${p.id}" aria-pressed="${on}" aria-label="${esc(t(on ? 'removeStopNamed' : 'addStopNamed', { name }))}"></button></li>`;
  }).join('') || `<li class="empty">${esc(t('noResults', { q: state.query.trim() }))}</li>`;
}

function applyPreset(id) {
  const r = core.REGION_PRESETS.find(x => x.id === id);
  state.preset = id;
  state.states = [...r.states];
  state.group = presetGroup(r);
  state.origin = r.origin;
  state.selected = core.presetStops(r);
  tripChanged({ fit: true });
}
function useListed() {
  const list = listedPlaces();
  if (!list.some(p => p.state === POIS[state.origin].state)) state.origin = (list.find(p => p.type === 'city') || list[0]).id;
  state.selected = [...new Set([state.origin, ...list.map(p => p.id)])];
  state.preset = '';
  tripChanged({ fit: true });
}

// ===================================================================== start picker
// Region, then state or country, then place; a search skips all three.
const FAR_MILES = 600;
const picker = { group: 'NA', area: '', q: '', far: '' };
const byName = (a, b) => a.localeCompare(b, state.lang);

function openOrigin(far = '') {
  Object.assign(picker, { group: core.continentOf(POIS[state.origin]), area: '', q: '', far });
  $('originSearch').value = '';
  renderOrigin();
  $('originDialog').showModal();
  $(far || matchMedia('(pointer: coarse)').matches ? 'originTitle' : 'originSearch').focus();
}
function showOrigin(change) {
  Object.assign(picker, change);
  renderOrigin();
  $('originBody').scrollTop = 0;
  $('originTitle').focus();
}
// Changing the start alone would leave a trip on another continent, so ask first.
function chooseOrigin(id) {
  const stops = state.selected.filter(x => x !== id);
  if (id !== state.origin && stops.length && Math.min(...stops.map(x => core.straightMiles(POIS[id], POIS[x]))) > FAR_MILES) {
    return $('originDialog').open ? showOrigin({ far: id }) : openOrigin(id);
  }
  $('originDialog').close();
  if (id !== state.origin) setOrigin(id);
}
function tripNear(id) {
  const pool = core.nearbyIds(id);
  return { states: [...new Set([id, ...pool].map(x => POIS[x].state))], selected: pool.length <= 8 ? [id, ...pool] // few enough to visit them all
    : core.autoSelect({ origin: id, pool, safetyWeight: state.safetyWeight, mixPct: state.mixPct, flexPct: state.flexPct }) };
}
function startNear(id) {
  Object.assign(state, tripNear(id), { group: core.continentOf(POIS[id]), preset: '' });
  setOrigin(id);
  fitRoute();
}
function originRows(list, line) {
  return `<ul>${list.map(p => `<li><button type="button" data-origin="${p.id}"${p.id === state.origin ? ' aria-current="true"' : ''}><b>${esc(nameOf(p))}</b><small>${esc([p.id === state.origin && t('currentStart'), line(p)].filter(Boolean).join(' / '))}</small>${score(p.safety)}</button></li>`).join('')}</ul>`;
}
function renderOrigin() {
  const { group, area, far } = picker, q = fold(picker.q.trim());
  $('originSearch').hidden = !!far;
  $('originRegions').hidden = !!(far || q || area);
  $('originBack').hidden = !far && (!area || !!q);
  $('originTitle').textContent = far ? t('farTitle', { name: nameOf(POIS[far]) }) : area && !q ? stateName(area) : t('originTitle');
  if (far) {
    const miles = Math.min(...state.selected.filter(x => x !== far).map(x => core.straightMiles(POIS[far], POIS[x])));
    const stops = tripNear(far).selected;
    $('originBody').innerHTML = `<p>${esc(t('farText', { d: distText(miles) }))}</p>
      ${stops.length < 3 ? '' : `<button type="button" class="wide primary" data-far="near">${esc(t('farNearby', { n: stops.length }))}</button>
      <p class="hint">${dots(...stops.map(id => nameOf(POIS[id])))}</p>`}
      <button type="button" class="wide" data-far="keep">${esc(t('farKeep'))}</button>`;
    return;
  }
  if (q) {
    const found = findPlaces(q);
    $('originBody').innerHTML = found.length ? originRows(found, placeLine) : `<p class="empty">${esc(t('noResults', { q: picker.q.trim() }))}</p>`;
    return;
  }
  const inGroup = {};
  core.poisInStates(statesOfGroup(group)).forEach(p => (inGroup[p.state] ||= []).push(p));
  if (area) {
    const latin = p => nameOf(p) === p.latinName ? '' : p.latinName;
    $('originBody').innerHTML = [['city', 'typeCity'], ['park', 'typePark']].map(([type, label]) => {
      const list = inGroup[area].filter(p => p.type === type).sort((a, b) => byName(nameOf(a), nameOf(b)));
      return list.length ? `<h3>${esc(t(label))}</h3>${originRows(list, latin)}` : '';
    }).join('');
    return;
  }
  $('originRegions').innerHTML = GROUPS.filter(g => g !== 'ALL').map(g => `<button type="button" data-region="${g}" aria-pressed="${g === group}">${esc(t('reg' + g))}</button>`).join('');
  const sections = {};
  Object.keys(inGroup).forEach(s => {
    const iso = core.countryOf(inGroup[s][0]);
    (sections[group !== 'NA' ? '' : iso === 'US' ? t('area' + STATES[s].area) : countryName(iso)] ||= []).push(s);
  });
  const rank = title => ['areaW', 'areaM', 'areaS', 'areaN'].findIndex(k => t(k) === title) + 1 || 9;
  const tile = s => {
    const list = inGroup[s], only = list.length === 1 && list[0], here = s === POIS[state.origin].state;
    return `<button type="button" ${only ? `data-origin="${only.id}"` : `data-area="${s}"`}${here ? ' aria-current="true"' : ''}><b>${esc(stateName(s))}</b><small>${esc(only ? nameOf(only) : t('placesN', { n: list.length }))}</small></button>`;
  };
  const recent = state.recent.filter(id => POIS[id]);
  $('originBody').innerHTML = (recent.length ? `<h3>${esc(t('recentStarts'))}</h3><div class="chips small">${recent.map(id => `<button type="button" data-origin="${id}">${esc(nameOf(POIS[id]))}</button>`).join('')}</div>` : '') +
    Object.keys(sections).sort((a, b) => rank(a) - rank(b)).map(title =>
      `${title ? `<h3>${esc(title)}</h3>` : ''}<div class="tiles">${sections[title].sort((a, b) => byName(stateName(a), stateName(b))).map(tile).join('')}</div>`).join('');
}

// ===================================================================== panel: preferences
function renderPrefs() {
  const set = (id, value, out, text) => { $(id).value = value; $(out).textContent = text; };
  set('idealSlider', state.idealHours, 'idealOut', hoursText(state.idealHours));
  set('limitSlider', state.limitHours, 'limitOut', hoursText(state.limitHours));
  set('safetySlider', state.safetyWeight, 'safetyOut', `${state.safetyWeight}%`);
  set('mixSlider', state.mixPct, 'mixOut', t('mixValue', { p: 100 - state.mixPct, c: state.mixPct }));
  set('flexSlider', state.flexPct, 'flexOut', `${state.flexPct}%`);
  $(state.originPlay ? 'startTourist' : 'startLocal').checked = true;
  $(isRv() ? 'travelRv' : 'travelCar').checked = true;
  $('rvSetup').hidden = !isRv();
  $('rvLenLabel').textContent = t(state.rvType === 'trailer' ? 'trailerLength' : 'rvLength');
  set('rvLenSlider', state.rvFt, 'rvLenOut', lengthText(state.rvFt));
  press('#rvType button', 'rv', state.rvType);
  press('#colorMode button', 'color', state.colorMode);
}
function press(selector, field, value) {
  document.querySelectorAll(selector).forEach(b => b.setAttribute('aria-pressed', b.dataset[field] === value));
}
function showTab(name) {
  state.tab = name;
  document.querySelectorAll('[data-tab]').forEach(b => {
    const on = b.dataset.tab === name;
    b.setAttribute('aria-selected', on);
    b.tabIndex = on ? 0 : -1;
    $('pane-' + b.dataset.tab).hidden = !on;
  });
  document.querySelector('.panes').scrollTop = 0;
}

// ===================================================================== place card
function socialTags(p) {
  const latin = p.latinName.normalize('NFD').replace(/\bNP\b|\(.*?\)/g, '').replace(/[^A-Za-z0-9]/g, '');
  const zh = toSimplified(p.zh);
  const country = core.countryOf(p);
  let region = p.state;
  if (country !== 'US') {
    try { region = new Intl.DisplayNames(['en'], { type: 'region' }).of(country).replace(/[^A-Za-z]/g, ''); } catch { region = country; }
  }
  const isNationalPark = /國家公園|\bNP\b/.test(p.name);
  return [p.truth.tag || `${zh}实拍`, `${zh}避雷攻略`, `${latin}RoadTrip`,
    latin + (isNationalPark && !/NationalPark$/.test(latin) ? 'NationalPark' : 'Travel'), `${region}RoadTrip`];
}
function socialHtml(tags) {
  const enc = encodeURIComponent, zh = tags[0], en = tags.find(x => /^[A-Za-z0-9_]+$/.test(x)) || tags[0];
  const links = [
    ['xhs', `https://www.xiaohongshu.com/search_result?keyword=${enc(zh)}`, zh],
    ['douyin', `https://www.douyin.com/search/${enc(zh)}`, zh],
    [null, `https://x.com/search?q=${enc('#' + en)}&f=live`, en, 'X'],
    [null, `https://www.instagram.com/explore/tags/${enc(en.toLowerCase())}/`, en, 'Instagram']
  ];
  const rest = tags.filter(x => x !== zh && x !== en);
  const href = x => /^[A-Za-z0-9_]+$/.test(x) ? `https://www.instagram.com/explore/tags/${enc(x.toLowerCase())}/` : `https://www.xiaohongshu.com/search_result?keyword=${enc(x)}`;
  return `<h3>${esc(t('socialTitle'))}</h3>
    <div class="social">${links.map(([k, url, tag, label]) => `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(k ? t(k) : label)}<small>#${esc(tag)}</small></a>`).join('')}</div>
    <div class="tags">${rest.map(x => `<a href="${esc(href(x))}" target="_blank" rel="noopener">#${esc(x)}</a>`).join('')}</div>`;
}
// Entries added after the original catalogue carry their sources and the day they were checked.
function sourceHtml(x) {
  if (!x.sources?.length) return '';
  const day = new Intl.DateTimeFormat(state.lang, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(x.checked));
  const links = x.sources.map(s => `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(content(s.title))}</a>`).join('<i class="sep"></i>');
  return `<small class="src">${esc(t('sources'))}: ${links} (${esc(t('checkedOn', { d: day }))})</small>`;
}
const zoneTip = z => `${esc(t(z.advice ? 'advice' : 'hotels'))}: ${esc(content(z.advice || z.hotels))}`;
function factsHtml(x) {
  return `<h3>${esc(t('hours'))}</h3><p>${esc(content(x.hours))}</p>
    <div class="cut"><h3>${esc(t('cutoff'))}</h3><p>${esc(content(x.cutoff))}</p></div>
    <h3>${esc(t('booking'))}</h3><p>${esc(content(x.reserve))}</p>
    <p><a href="${esc(x.resUrl)}" target="_blank" rel="noopener">${esc(t('officialSite'))}</a></p>`;
}
const OSM = '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>';
// Added places were located with OpenStreetMap, whose licence asks for a credit.
const noteHtml = added => `<p class="hint">${esc(`${t('contentNote')} ${t('refNote')}`.trim())}${added ? `<br>${esc(t('placeData'))} ${OSM}` : ''}</p>`;
const cardHead = (title, sub) => `<header><div><h2 id="cardTitle">${esc(title)}</h2><p class="sub">${sub}</p></div><button type="button" class="x" data-card="close" aria-label="${esc(t('close'))}">×</button></header>`;

// ===================================================================== park guides and campgrounds
const { GUIDES, US_CAMPS } = DATA;
const campsOf = id => GUIDES[id]?.camps?.length ? GUIDES[id].camps : US_CAMPS.parks[id] || [];
const hasPark = id => id in GUIDES || campsOf(id).length > 0;
// Guide names read "中文名 English name". Other interface languages get the English part.
const guideName = s => state.lang.startsWith('zh') ? content(s) : s.match(new RegExp(`[A-Za-zÀ-ž][^${CJK}]*$`))?.[0] || s;
const oneDecimal = n => new Intl.NumberFormat(state.lang, { maximumFractionDigits: 1 }).format(n);
// Limits are rounded down, never up: a vehicle has to fit.
function lengthText(ft, m) {
  const metres = m || Math.floor(ft * 3.048) / 10, feet = ft || Math.floor(m / 0.3048);
  return `${oneDecimal(metres)} m (${feet} ft)`;
}
const awayText = w => state.lang.startsWith('zh') ? content(w.distance_text) : `${w.distance_m} m (${Math.round(w.distance_m / 0.9144)} yd)`;
const dayText = d => new Intl.DateTimeFormat(state.lang, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(d));
const outLink = (url, text) => `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(text)}</a>`;
// an unconfirmed pin must not become a navigation target, so those are searched by name
const directions = o => outLink(`https://www.google.com/maps/dir/?api=1&destination=${o.approx ? encodeURIComponent(o.approx) : `${o.lat},${o.lon}`}`, t('directions'));
const approxNote = o => o.approx ? `<span class="dim">${esc(t('approx'))}</span>` : '';
const goTo = (o, name) => `<button type="button" class="link" data-go="${o.lat},${o.lon}">${esc(name)}</button>`;

const isRv = () => state.travel === 'rv';
const campLimitFt = c => (state.rvType === 'trailer' && c.trailerMaxFt) || c.rvMaxFt || (c.rvMaxM ? c.rvMaxM / 0.3048 : 0);
// 0 fits, 1 no published limit, 2 does not fit
function campFit(c) {
  if (!c.rv) return 2;
  const limit = campLimitFt(c);
  return !limit ? 1 : state.rvFt <= limit + 0.05 ? 0 : 2;
}
const byFit = camps => isRv() ? [...camps].sort((a, b) => campFit(a) - campFit(b)) : camps;
const unreadNote = o => o.unread ? `<span class="dim">${esc(t('unread'))}</span>` : '';
function campHeadline(c) {
  const limit = campLimitFt(c), own = isRv() && c.rv;
  if (own) return `<b class="fit${campFit(c)}">${esc(limit ? t(campFit(c) ? 'fitNo' : 'fitYes', { n: lengthText(state.rvType === 'trailer' && c.trailerMaxFt || c.rvMaxFt, c.rvMaxM) }) : t('fitUnknown'))}</b>`;
  return `<b class="${c.rv ? '' : 'dim'}">${esc(!c.rv ? t(c.walkIn ? 'walkInCamp' : 'rvNotListed') : limit ? t('rvMax', { n: lengthText(c.rvMaxFt, c.rvMaxM) }) : t('rvNoLimit'))}</b>`;
}
function campHtml(c) {
  const today = new Date().toISOString().slice(0, 10);
  const amenity = k => c[k] && (c[k] === 'seasonal' ? `${t(k)} (${t('seasonal')})` : t(k));
  const trailer = !(isRv() && state.rvType === 'trailer') && c.trailerMaxFt && c.trailerMaxFt !== c.rvMaxFt;
  const shut = c.closed?.find(([, end]) => end >= today);
  return `${campHeadline(c)}
    <span>${dots(trailer && t('trailerMax', { n: lengthText(c.trailerMaxFt) }), c.sites && t('sites', { n: c.sites }), amenity('hookups') && t('hookups'), amenity('dump'), amenity('water'), amenity('showers'))}</span>
    ${c.season ? `<span>${esc(content(c.season))}</span>` : ''}${shut ? `<span>${esc(t('closedSpan', { a: dayText(shut[0]), b: dayText(shut[1]) }))}</span>` : ''}
    ${c.reserve ? `<span>${esc(content(c.reserve))}</span>` : !c.bookUrl && (c.reservable || c.firstCome) ? `<span>${esc(t(c.reservable ? 'reservableNoLink' : 'firstCome'))}</span>` : ''}
    ${unreadNote(c)}${approxNote(c)}<span class="acts">${[c.bookUrl && outLink(c.bookUrl, t('bookCamp')), c.url && outLink(c.url, t('moreInfo')), directions(c)].filter(Boolean).join('')}</span>`;
}
const viewFacts = v => `<span>${dots(t('reach_' + v.reach) + (v.walk ? ` ${content(v.walk)}` : ''), t('rv_' + v.rv), v.light && t(v.light))}</span>${approxNote(v)}`;
const entranceFacts = e => `<span>${dots(content(e.road), content(e.season))}</span>${e.note ? `<span>${esc(content(e.note))}</span>` : ''}${approxNote(e)}`;

const openSections = new Set(['access', 'wildlife', ...(state.travel === 'rv' ? ['rules', 'camps'] : [])]);
function section(key, n, html) {
  return `<details data-section="${key}"${openSections.has(key) ? ' open' : ''}><summary>${esc(t(key))}${n ? `<small>${n}</small>` : ''}</summary>${html}</details>`;
}
function parkHtml(id) {
  const g = GUIDES[id], all = campsOf(id), camps = byFit(all);
  if (!hasPark(id)) return '';
  const rows = (list, fn) => `<ul>${list.map(x => `<li>${fn(x)}</li>`).join('')}</ul>`;
  const isPark = !g || !!g.access; // city entries hold only campgrounds and driving rules
  let html = `<div class="row-between"><h3>${esc(t(isPark ? 'guide' : 'rvGuide'))}</h3><button type="button" class="link" data-card="park">${esc(t(isPark ? 'viewPark' : 'viewCamps'))}</button></div><div class="guide">`;
  if (g?.rules?.length) html += section('rules', g.rules.length, rows(g.rules, r => `<b>${esc(content(r.name))}</b><span>${esc(content(r.note))}</span>${unreadNote(r)}<span>${outLink(r.url, t('moreInfo'))}</span>`));
  if (g?.access) {
    const lines = g.access.note.match(/[^。]+。?/g);
    html += section('access', 0, `<p><b>${esc(t('need_' + g.access.need))}</b></p><ul class="lines">${lines.map(x => `<li>${esc(content(x))}</li>`).join('')}</ul><p>${outLink(g.access.url, t('officialSite'))}<br><small>${esc(t('checkedOn', { d: dayText(g.checked) }))}. ${esc(t('roadsChange'))}</small></p>`);
    html += section('wildlife', g.wildlife.length, rows(g.wildlife, w => `<b>${esc(content(w.name))}${w.distance_m ? ` <em>${esc(t('keepAway', { d: awayText(w) }))}</em>` : ''}</b><span>${esc(content(w.note))}</span>`));
    if (g.hazards.length) html += section('hazards', g.hazards.length, rows(g.hazards, h => `<b>${esc(content(h.name))}</b><span>${esc(content(h.note))}</span>`));
    html += section('entrances', g.entrances.length, rows(g.entrances, e => goTo(e, guideName(e.name)) + entranceFacts(e)));
    html += section('viewpoints', g.viewpoints.length, rows(g.viewpoints, v => `${goTo(v, guideName(v.name))}<span>${esc(content(v.note))}</span>${viewFacts(v)}`));
  }
  if (camps.length) html += section('camps', camps.length, rows(camps, c => goTo(c, c.name) + campHtml(c)) + (US_CAMPS.parks[id] === all ? sourceHtml({ checked: US_CAMPS.checked, sources: [{ title: US_CAMPS.source, url: US_CAMPS.url }] }) + `<p class="hint">${esc(t('campSource'))}</p>` : ''));
  return `${html}</div>${g ? sourceHtml(g) : ''}${g?.access ? `<p class="hint">${esc(t('olderData'))}</p>` : ''}`;
}

function poiCard(id) {
  const p = POIS[id], micro = CITY_MICRO[id], sights = CITY_ATTRACTIONS[id] || [];
  const notice = DATA.NOTICES?.[id];
  let body = notice ? `<div class="cut"><h3>${esc(t('notice'))}</h3><p>${esc(content(notice.text))}</p>${sourceHtml(notice)}</div>` : '';
  body += `<p>${esc(content(p.summary))}</p>${parkHtml(id)}`;
  body += `<h3>${esc(t('truth'))}</h3><p><b>${esc(content(noEmoji(p.truth.badge)))}</b><br>${esc(content(p.truth.fact))}</p>`;
  body += factsHtml(p);
  if (micro) {
    body += `<div class="row-between"><h3>${esc(t('zonesTitle'))}</h3><button type="button" class="link" data-card="fly">${esc(t('viewZones'))}</button></div>
      <ul class="zones">${micro.zones.map(z => `<li class="t-${z.tier}"><div><span>${esc(content(z.name))}</span><span>${z.score} ${esc(z.grade)}</span></div>${esc(content(z.note))}<small>${zoneTip(z)}</small>${sourceHtml(z)}</li>`).join('')}</ul>
      <p class="hint">${esc(t('legApprox'))}${micro.zones[0].sources ? `<br>${esc(t('scoreRule'))}` : ''}</p>`;
    if (micro.foods?.length) body += `<h3>${esc(t('foods'))}</h3><p>${micro.foods.map(f => esc(content(noEmoji(f.name)))).join('<br>')}</p>`;
  }
  if (sights.length) body += `<h3>${esc(t('attractions'))}</h3><ul class="links">${sights.map(a => `<li><button type="button" data-sight="${a.id}">${esc(content(a.name))}</button></li>`).join('')}</ul>`;
  body += socialHtml(socialTags(p)) + noteHtml(sights.some(a => a.sources) || GUIDES[id]);

  const isOrigin = id === state.origin, on = order.has(id);
  const sub = `<span>${esc(placeLine(p))}</span><span>${esc(t(p.type === 'city' ? 'typeCity' : 'typePark'))}</span><span>${esc(t('safetyScore'))} ${score(p.safety)}</span>`;
  const foot = isOrigin ? `<p>${esc(t('isOrigin'))}</p>`
    : `<button type="button" data-card="toggle"${on ? '' : ' class="primary"'}>${esc(t(on ? 'removeStop' : 'addStop'))}</button><button type="button" data-card="origin">${esc(t('setOrigin'))}</button>`;
  return cardHead(nameOf(p) === p.localName ? nameOf(p) : `${nameOf(p)} ${p.localName}`, sub) + `<div class="body">${body}</div><footer>${foot}</footer>`;
}
function sightCard(cityId, sightId) {
  const a = CITY_ATTRACTIONS[cityId].find(x => x.id === sightId), city = nameOf(POIS[cityId]);
  return cardHead(content(a.name), esc(t('attractionIn', { city }))) +
    `<div class="body"><p>${esc(content(a.review.replace(/^客觀真實評價：/, '')))}</p>${factsHtml(a)}${a.official === false ? `<p class="hint">${esc(t('unofficial'))}</p>` : ''}${sourceHtml(a)}${socialHtml(a.tags)}${noteHtml(a.sources)}</div>
     <footer><button type="button" data-card="back">${esc(t('back', { name: city }))}</button></footer>`;
}
function renderCard() {
  const c = state.card, el = $('card');
  el.hidden = !c;
  if (!c) return;
  const top = el.querySelector('.body')?.scrollTop || 0;
  el.innerHTML = c.sight ? sightCard(c.id, c.sight) : poiCard(c.id);
  el.dataset.key = `${c.id}/${c.sight || ''}`;
  el.querySelector('.body').scrollTop = top;
}
let cardOpener = null;
function openCard(id, sight = null) {
  if (!state.card) cardOpener = document.activeElement;
  state.card = { id, sight };
  renderCard();
  $('card').querySelector('.body').scrollTop = 0;
  $('card').focus({ preventScroll: true });
}
function closeCard() {
  state.card = null;
  renderCard();
  if (cardOpener?.isConnected) cardOpener.focus({ preventScroll: true });
}

// ===================================================================== what the map shows
// Both engines draw from these, so they cannot drift apart.
const isMicro = () => state.zoom >= MICRO_ZOOM;
const TIER_COLOR = { safe: '#10b981', warn: '#eab308', danger: '#f43f5e' };

function routeLines() {
  const lines = [];
  plan.days.forEach(d => d.legs.forEach(l => {
    if (l.sea) {
      if (l.part === 1) core.seaPaths(l.from, l.to).forEach(pts => lines.push({ pts, color: d.color, sea: true, ends: [l.from, l.to] }));
    } else {
      lines.push({ pts: core.slicePath(core.roadPath(l.from, l.to), l.fracFrom, l.fracTo), color: d.color, sea: false });
    }
  }));
  return lines;
}
// Spec: routes stay at full strength when planning, and fade to 0.34 inside a city.
function lineStyle() {
  return isMicro() ? { casing: { weight: 4.5, opacity: 0.22 }, colour: { weight: 2.5, opacity: 0.34 } }
    : { casing: { weight: 7.2, opacity: 0.92 }, colour: { weight: 4.2, opacity: 0.94 } };
}
const label = (cls, text, prio, tier = '') => state.labelMode === 'none' ? '' : `<span class="lbl ${cls}${tier && ' t-' + tier}" data-p="${prio}">${esc(text)}</span>`;

function stationItems() {
  return Object.values(POIS).map(p => {
    const on = order.has(p.id), start = p.id === state.origin;
    return {
      lat: p.lat, lon: p.lon, z: start ? 3000 : on ? 2000 : 0, title: state.labelMode === 'none' ? '' : mapName(p), open: () => openCard(p.id),
      html: on ? `<div class="item">${pinHtml(p.id, 'div')}</div>${label('poi', mapName(p), start ? 5 : CITY_MICRO[p.id] ? 20 : 30)}`
        : `<div class="item dot ${p.type}"></div>`
    };
  });
}
function microCities(center) {
  return Object.keys(CITY_MICRO).filter(id => {
    const [lat, lon] = CITY_MICRO[id].center;
    return Math.abs(lat - center[0]) < 2 && Math.abs(lon - center[1]) < 3;
  });
}
const parkIds = Object.keys(POIS).filter(hasPark);
function microParks(center) {
  return parkIds.filter(id => Math.abs(POIS[id].lat - center[0]) < 1.5 && Math.abs(POIS[id].lon - center[1]) < 2);
}
// What is worth drawing around this point. The key changes only when the answer does.
function nearby(center) {
  const cities = center && isMicro() ? microCities(center) : [], parks = center && isMicro() ? microParks(center) : [];
  // the zone colours need explaining only when zones are near enough to see
  const zones = cities.some(id => Math.abs(CITY_MICRO[id].center[0] - center[0]) < 0.5 && Math.abs(CITY_MICRO[id].center[1] - center[1]) < 0.8);
  return { cities, parks, zones, key: `${cities}|${parks}|${zones}|${parks.length && [state.camps, state.travel, state.rvType, state.rvFt]}` };
}
function parkItems(parks) {
  const items = [], seen = new Set();
  const pin = (o, kind, name, prio, html, off) => {
    const key = `${kind} ${o.lat},${o.lon}`; // neighbouring parks can list the same campground
    if (seen.has(key)) return;
    seen.add(key);
    items.push({ lat: o.lat, lon: o.lon, z: 250, title: name, popup: `<div class="zone-pop"><b>${esc(name)}</b>${html}</div>`, html: `<div class="item spot ${kind}${off ? ' off' : ''}"></div>${label('near', name, prio)}` });
  };
  for (const id of parks) {
    const g = GUIDES[id];
    g?.entrances?.forEach(e => pin(e, 'gate', guideName(e.name), 8, `${entranceFacts(e)}<span class="acts">${directions(e)}</span>`));
    g?.viewpoints?.forEach(v => pin(v, 'scenic', guideName(v.name), 9, `<span>${esc(content(v.note))}</span>${viewFacts(v)}<span class="acts">${directions(v)}</span>`));
    if (state.camps) campsOf(id).forEach(c => pin(c, 'camp', c.name, c.rv ? 13 : 14, campHtml(c), isRv() && campFit(c) === 2));
  }
  return items;
}
function microZones(cities) {
  const rank = { safe: 0, warn: 1, danger: 2 }; // the more cautious zone is drawn on top where two overlap
  return cities.flatMap(id => CITY_MICRO[id].zones).sort((a, b) => rank[a.tier] - rank[b.tier]);
}
function zonePopup(z) {
  return `<div class="zone-pop"><b>${esc(content(z.name))}</b>${score(`${z.score} ${z.grade}`, z.tier)}<br>${esc(content(z.note))}<br>${zoneTip(z)}</div>`;
}
function microItems(cities) {
  const items = [];
  for (const id of cities) {
    for (const z of CITY_MICRO[id].zones) {
      const lat = Math.max(...z.coords.map(c => c[0])); // label sits on the top edge, clear of the colour
      const lon = (Math.min(...z.coords.map(c => c[1])) + Math.max(...z.coords.map(c => c[1]))) / 2;
      items.push({ lat, lon, z: z.tier === 'danger' ? 4000 : 100, html: label('zone', `${content(z.name)} ${z.score}`, { danger: 1, warn: 2, safe: 3 }[z.tier], z.tier) });
    }
    const spot = (s, kind) => {
      const name = content(noEmoji(s.name));
      items.push({ lat: s.lat, lon: s.lon, z: 200, title: name, popup: `<div class="zone-pop"><b>${esc(name)}</b></div>`, html: `<div class="item spot ${kind}"></div>${label('near', name, kind === 'food' ? 12 : 11)}` });
    };
    (CITY_MICRO[id].viral || []).forEach(s => spot(s, 'view'));
    (CITY_MICRO[id].foods || []).forEach(s => spot(s, 'food'));
    (CITY_ATTRACTIONS[id] || []).forEach(a => {
      const name = content(a.name.match(NAME_SPLIT)?.[1] || a.name);
      items.push({ lat: a.lat, lon: a.lon, z: 300, title: name, open: () => openCard(id, a.id), html: `<div class="item spot sight"></div>${label('near', name, 10)}` });
    });
  }
  return items;
}
// Hide labels that would cover a more important one. Red zones come first, always.
function declutter(root) {
  const labels = [...root.querySelectorAll('.lbl')].sort((a, b) => a.dataset.p - b.dataset.p);
  const boxes = labels.map(l => l.getBoundingClientRect());
  const frame = $('stage').getBoundingClientRect(), kept = [];
  const hide = boxes.map(b => {
    if (b.right < frame.left || b.left > frame.right || b.bottom < frame.top || b.top > frame.bottom) return false;
    if (kept.some(k => b.left < k.right + 3 && b.right > k.left - 3 && b.top < k.bottom + 2 && b.bottom > k.top - 2)) return true;
    kept.push(b);
    return false;
  });
  labels.forEach((l, i) => l.classList.toggle('off', hide[i]));
}

// ===================================================================== engine: Esri tiles on Leaflet
const ESRI = 'https://services.arcgisonline.com/arcgis/rest/services/';
const TILES = {
  roadmap: ['World_Street_Map', 18], terrain: ['World_Topo_Map', 18], satellite: ['World_Imagery', 18],
  labels: ['Reference/World_Boundaries_and_Places', 18],
  // For "hide names". The street canvas has no lettering at city zooms but prints country
  // and sea names further out, so relief stands in for it there.
  plainRelief: ['World_Shaded_Relief', 13], plainStreets: ['Canvas/World_Light_Gray_Base', 16]
};
// Esri has no street or relief tiles past zoom 13-14 in mainland China and South Korea, and answers
// with a grey "no data" picture. Ask for an error instead and enlarge the closest real tile.
const EsriTiles = L.TileLayer.extend({
  initialize(url, options) {
    L.TileLayer.prototype.initialize.call(this, url, options);
    // stop downloading tiles the map has already flown past
    this.on('tileunload tileabort', ({ tile }) => {
      const img = tile.firstChild;
      img.onload = img.onerror = null;
      img.src = L.Util.emptyImageUrl;
    });
  },
  createTile({ x, y, z }, done) {
    const box = document.createElement('div'), img = box.appendChild(new Image());
    let up = 0;
    const load = () => {
      const n = 1 << up;
      Object.assign(img.style, { position: 'absolute', width: `${256 * n}px`, height: `${256 * n}px`, left: `${-256 * (x % n)}px`, top: `${-256 * (y % n)}px` });
      img.src = L.Util.template(this._url, { x: Math.floor(x / n), y: Math.floor(y / n), z: z - up });
    };
    const finish = error => { box.complete = true; done(error, box); };
    box.style.overflow = 'hidden';
    box.complete = false; // Leaflet reads this to decide which tiles to keep while zooming
    img.alt = '';
    img.onload = () => finish(null);
    img.onerror = () => { if (++up <= 5 && z >= up) load(); else finish(new Error('tile')); };
    load();
    return box;
  }
});
const leafletEngine = {
  map: null, tiles: [], lines: [], cityKey: '',
  init() {
    if (this.map) return;
    const map = this.map = L.map('leafletMap', { center: [36.8, -115.6], zoom: 5, zoomControl: false, minZoom: 2, maxZoom: 18 });
    map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
    map.createPane('zones').style.zIndex = 390; // below the faded route line
    this.routes = L.layerGroup().addTo(map);
    this.stations = L.layerGroup().addTo(map);
    this.micro = L.layerGroup();
    map.on('zoomend', () => zoomChanged(map.getZoom()));
    map.on('moveend', () => { this.drawMicro(); this.tidy(); });
  },
  show(on) { $('leafletMap').hidden = !on; if (on) { this.init(); this.map.invalidateSize(); } },
  setBase() {
    this.tiles.forEach(l => l.remove());
    const add = (key, minZoom = 0, maxZoom = 18) => new EsriTiles(`${ESRI}${TILES[key][0]}/MapServer/tile/{z}/{y}/{x}?blankTile=false`, { minZoom, maxZoom, maxNativeZoom: TILES[key][1], attribution: `Tiles © Esri | ${OSM}` })
      .on('tileerror', tileFailed).on('tileload', () => { tileErrors = -1; }).addTo(this.map);
    const plain = state.labelMode === 'none';
    if (state.base === 'satellite') this.tiles = plain ? [add('satellite')] : [add('satellite'), add('labels')];
    else if (!plain) this.tiles = [add(state.base)];
    else if (state.base === 'terrain') this.tiles = [add('plainRelief')];
    else this.tiles = [add('plainRelief', 0, MICRO_ZOOM - 1), add('plainStreets', MICRO_ZOOM)];
  },
  view() { const c = this.map.getCenter(); return { lat: c.lat, lon: c.lng, zoom: this.map.getZoom() }; },
  setView(v, smooth) { smooth ? this.map.flyTo([v.lat, v.lon], v.zoom, { duration: 0.9 }) : this.map.setView([v.lat, v.lon], v.zoom); },
  zoomBy(d) { this.map.setZoom(this.map.getZoom() + d); },
  fit(pts) {
    if (pts.length === 1) return this.map.setView(pts[0], 8);
    this.map.fitBounds(L.latLngBounds(pts), { padding: [44, 44], maxZoom: 9 });
  },
  marker(it) {
    const m = L.marker([it.lat, it.lon], { icon: L.divIcon({ className: '', html: it.html, iconSize: [0, 0] }), keyboard: false, interactive: !!(it.open || it.popup), zIndexOffset: it.z });
    if (it.title && !it.html.includes('"lbl poi')) m.bindTooltip(esc(it.title), { className: 'tip', direction: 'top', offset: [0, -8] });
    if (it.open) m.on('click', it.open);
    if (it.popup) m.bindPopup(it.popup, { maxWidth: 290 });
    return m;
  },
  draw() {
    this.routes.clearLayers();
    this.stations.clearLayers();
    const make = kind => routeLines().map(l => ({
      kind, layer: L.polyline(l.pts, { color: kind === 'casing' ? '#ffffff' : l.color, dashArray: l.sea ? '10 9' : null, lineCap: l.sea ? 'butt' : 'round', lineJoin: 'round', interactive: false }).addTo(this.routes)
    }));
    this.lines = [...make('casing'), ...make('colour')];
    this.styleLines();
    stationItems().forEach(it => this.marker(it).addTo(this.stations));
    this.cityKey = '';
    this.drawMicro();
    this.tidy();
  },
  styleLines() { const s = lineStyle(); this.lines.forEach(l => l.layer.setStyle(s[l.kind])); },
  drawMicro() {
    if (!isMicro()) { this.micro.remove(); return; }
    this.micro.addTo(this.map);
    const c = this.map.getCenter(), { cities, parks, zones, key } = nearby([c.lat, c.lng]);
    if (key === this.cityKey) return;
    this.cityKey = key;
    this.micro.clearLayers();
    microZones(cities).forEach(z => L.polygon(z.coords, { pane: 'zones', color: TIER_COLOR[z.tier], weight: 2, fillOpacity: 0.28 }).bindPopup(zonePopup(z), { maxWidth: 290 }).addTo(this.micro));
    [...microItems(cities), ...parkItems(parks)].forEach(it => this.marker(it).addTo(this.micro));
    renderLegend(zones, parks);
  },
  tidy() { declutter($('leafletMap')); },
  onZoom() { this.styleLines(); this.drawMicro(); }
};
let tileErrors = 0;
function tileFailed() { if (tileErrors >= 0 && ++tileErrors === 8) toast(t('toastTiles')); }

// ===================================================================== engine: Google Maps
const googleEngine = {
  map: null, lines: [], polys: [], cityKey: '',
  // Google's road and terrain maps of mainland China use GCJ-02; its satellite imagery does not.
  pos(lat, lon) { return state.base === 'satellite' ? { lat, lng: lon } : core.wgs84ToGcj02(lat, lon); },
  init() {
    if (this.map) return;
    const g = google.maps;
    const map = this.map = new g.Map($('googleMap'), {
      center: { lat: 36.8, lng: -115.6 }, zoom: 5, minZoom: 2, disableDefaultUI: true, clickableIcons: false, gestureHandling: 'greedy',
      streetViewControl: true, streetViewControlOptions: { position: g.ControlPosition.RIGHT_CENTER }
    });
    this.info = new g.InfoWindow();
    const engine = this;
    // One overlay holds every HTML marker, so pins and labels look the same as on Leaflet.
    class Items extends g.OverlayView {
      constructor() { super(); this.el = document.createElement('div'); this.items = []; }
      onAdd() { this.getPanes().overlayMouseTarget.append(this.el); }
      onRemove() { this.el.remove(); }
      set(items) {
        this.items = items.map(it => {
          const el = document.createElement('div');
          el.style.cssText = `position:absolute;width:0;height:0;z-index:${it.z}`;
          el.innerHTML = it.html;
          const hit = el.querySelector('.item');
          if (hit) {
            hit.title = it.title || '';
            g.OverlayView.preventMapHitsFrom(hit);
            hit.addEventListener('click', () => it.open ? it.open() : engine.popup(it.popup, engine.pos(it.lat, it.lon)));
          }
          return { el, at: new g.LatLng(engine.pos(it.lat, it.lon)) };
        });
        this.el.replaceChildren(...this.items.map(i => i.el));
        this.draw();
      }
      draw() {
        const proj = this.getProjection();
        if (!proj) return;
        for (const i of this.items) {
          const p = proj.fromLatLngToDivPixel(i.at);
          i.el.style.left = `${p.x}px`;
          i.el.style.top = `${p.y}px`;
        }
        engine.tidy();
      }
    }
    this.stations = new Items();
    this.micro = new Items();
    this.stations.setMap(map);
    this.micro.setMap(map);
    map.addListener('zoom_changed', () => zoomChanged(map.getZoom()));
    map.addListener('idle', () => { this.drawMicro(); this.tidy(); });
  },
  popup(html, at) { this.info.setContent(html); this.info.setPosition(at); this.info.open(this.map); },
  show(on) { $('googleMap').hidden = !on; if (on) this.init(); },
  setBase() {
    const plain = state.labelMode === 'none';
    this.map.setOptions({
      mapTypeId: state.base === 'satellite' ? (plain ? 'satellite' : 'hybrid') : state.base,
      styles: plain ? [{ elementType: 'labels', stylers: [{ visibility: 'off' }] }] : null
    });
  },
  view() {
    const c = this.map.getCenter(), lat = c.lat(), lon = c.lng(), s = this.pos(lat, lon);
    return { lat: 2 * lat - s.lat, lon: 2 * lon - s.lng, zoom: Math.round(this.map.getZoom()) };
  },
  setView(v, smooth) { const c = this.pos(v.lat, v.lon); smooth ? this.map.panTo(c) : this.map.setCenter(c); this.map.setZoom(v.zoom); },
  zoomBy(d) { this.map.setZoom(this.map.getZoom() + d); },
  fit(pts) {
    if (pts.length === 1) return this.setView({ lat: pts[0][0], lon: pts[0][1], zoom: 8 });
    const b = new google.maps.LatLngBounds();
    pts.forEach(([lat, lon]) => b.extend(this.pos(lat, lon)));
    this.map.fitBounds(b, 44);
  },
  draw() {
    this.lines.forEach(l => l.layer.setMap(null));
    const make = kind => routeLines().map((l, i) => {
      const color = kind === 'casing' ? '#ffffff' : l.color;
      if (l.sea) {
        const pts = l.pts.map(c => this.pos(c[0], c[1]));
        return { kind, sea: true, color, layer: new google.maps.Polyline({ path: pts, strokeOpacity: 0, clickable: false, zIndex: kind === 'casing' ? 1 : 2, map: this.map }) };
      }
      return { kind, color, layer: new google.maps.Polyline({ path: l.pts.map(c => this.pos(c[0], c[1])), strokeColor: color, clickable: false, zIndex: kind === 'casing' ? 1 : 2, map: this.map }) };
    });
    this.lines = [...make('casing'), ...make('colour')];
    this.styleLines();
    this.stations.set(stationItems());
    this.cityKey = '';
    this.drawMicro();
  },
  styleLines() {
    const s = lineStyle();
    for (const l of this.lines) {
      const { weight, opacity } = s[l.kind];
      l.layer.setOptions(l.sea
        ? { icons: [{ icon: { path: 'M 0,-5 0,5', strokeColor: l.color, strokeOpacity: opacity, strokeWeight: weight, scale: 1 }, offset: '5px', repeat: '19px' }] }
        : { strokeWeight: weight, strokeOpacity: opacity });
    }
  },
  drawMicro() {
    const c = this.map.getCenter();
    const { cities, parks, zones, key } = nearby(c && [c.lat(), c.lng()]);
    if (key === this.cityKey) return;
    this.cityKey = key;
    this.polys.forEach(p => p.setMap(null));
    this.polys = microZones(cities).map(z => {
      const poly = new google.maps.Polygon({
        paths: z.coords.map(c => this.pos(c[0], c[1])), strokeColor: TIER_COLOR[z.tier], strokeWeight: 2,
        fillColor: TIER_COLOR[z.tier], fillOpacity: 0.28, zIndex: 0, map: this.map
      });
      poly.addListener('click', ev => this.popup(zonePopup(z), ev.latLng));
      return poly;
    });
    this.micro.set([...microItems(cities), ...parkItems(parks)]);
    renderLegend(zones, parks);
  },
  tidy() { cancelAnimationFrame(this.raf); this.raf = requestAnimationFrame(() => declutter($('googleMap'))); },
  onZoom() { this.styleLines(); this.drawMicro(); }
};

// ===================================================================== map control
const engine = () => state.engine === 'gmaps' ? googleEngine : leafletEngine;
function drawMap() { engine().draw(); renderMapUi(); }
function zoomChanged(z) {
  state.zoom = z;
  engine().onZoom();
  renderMapUi();
}
function fitRoute() {
  engine().fit([...order.keys()].map(id => [POIS[id].lat, POIS[id].lon]));
}
function fitDay(i) {
  const d = plan.days[i];
  engine().fit(d.originPlay ? [[POIS[state.origin].lat, POIS[state.origin].lon]]
    : d.legs.flatMap(l => l.sea ? [l.from, l.to].map(id => [POIS[id].lat, POIS[id].lon]) : core.slicePath(core.roadPath(l.from, l.to), l.fracFrom, l.fracTo)));
  if (isPhone()) openSheet(false);
}
function flyToCity(id) {
  const m = CITY_MICRO[id];
  engine().setView({ lat: m.center[0], lon: m.center[1], zoom: Math.max(m.zoom, MICRO_ZOOM) }, true);
  if (isPhone()) { openSheet(false); closeCard(); }
}
function flyToPark(id) {
  const g = GUIDES[id], pts = g?.access ? [...g.viewpoints, ...g.entrances] : campsOf(id).slice(0, 12);
  if (!pts.length) return goToPoint(POIS[id].lat, POIS[id].lon, 11);
  // Parks can be wider than the screen: open on the spot with the most places around it.
  const around = p => pts.filter(q => Math.abs(q.lat - p.lat) < 0.14 && Math.abs(q.lon - p.lon) < 0.2);
  const group = pts.map(around).sort((a, b) => b.length - a.length)[0];
  const mid = k => (Math.max(...group.map(p => p[k])) + Math.min(...group.map(p => p[k]))) / 2;
  goToPoint(mid('lat'), mid('lon'), 11);
}
function goToPoint(lat, lon, zoom = 14) {
  engine().setView({ lat, lon, zoom }, true);
  if (isPhone()) { openSheet(false); closeCard(); }
}
function renderLegend(zones, parks) {
  $('legend').innerHTML = !isMicro() ? `<ul><li><i class="ln"></i>${esc(t('legRoute'))}</li><li><i class="ln sea"></i>${esc(t('legSea'))}</li></ul><p>${esc(t('legZoomHint'))}</p>`
    : (zones || !parks.length ? `<ul>${[['safe', 'legSafe'], ['warn', 'legWarn'], ['danger', 'legDanger']].map(([k, s]) => `<li class="t-${k}"><i class="box"></i>${esc(t(s))}</li>`).join('')}</ul><p>${esc(t('legApprox'))}</p>` : '')
    + (parks.length ? `<ul>${[['gate', 'entrances'], ['scenic', 'viewpoints']].map(([k, s]) => `<li><i class="spot ${k}"></i>${esc(t(s))}</li>`).join('')}
      <li><label><input type="checkbox" id="campToggle"${state.camps ? ' checked' : ''}><i class="spot camp"></i>${esc(t('showCamps'))}</label></li></ul>` : '');
}
function renderMapUi() {
  const micro = isMicro();
  $('stage').classList.toggle('far', state.zoom < 6);
  $('stage').classList.toggle('near', micro);
  $('zoomLevel').textContent = Math.round(state.zoom);
  if (!micro) $('flySelect').value = '';
  const { lat, lon } = engine().view(), { zones, parks } = nearby([lat, lon]);
  renderLegend(zones, parks);
  press('#labelDock button', 'label', state.labelMode);
  press('#basemap button', 'base', state.base);
  $('engineName').textContent = state.engine === 'gmaps' ? 'Google' : 'Esri';
}
function switchEngine(name) {
  if (name === state.engine) return;
  const view = engine().view();
  engine().show(false);
  state.engine = name;
  engine().show(true);
  engine().setBase();
  engine().setView(view);
  state.zoom = view.zoom;
  drawMap();
}

// ===================================================================== Google loader
let googleReady = false;
function loadGoogle(key) {
  if (key.length < 30) return toast(t('toastKeyShort'));
  store.set(KEY_STORE, key);
  document.getElementById('gmaps-sdk')?.remove();
  window.__sjrtGoogleReady = () => {
    googleReady = true;
    switchEngine('gmaps');
    toast(t('toastGoogleOn'));
  };
  const s = document.createElement('script');
  s.id = 'gmaps-sdk';
  s.async = true;
  s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&loading=async&callback=__sjrtGoogleReady`;
  s.onerror = () => { s.remove(); toast(t('toastGoogleOffline')); };
  document.head.append(s);
  $('engineDialog').close();
  toast(t('toastLoading'));
}
// Google calls this when it refuses the key. Clear everything so another key can be tried.
window.gm_authFailure = () => {
  googleReady = false;
  store.set(KEY_STORE, null);
  switchEngine('leaflet');
  Object.assign(googleEngine, { map: null, lines: [], polys: [], cityKey: '' });
  $('googleMap').replaceChildren();
  delete window.google;
  toast(t('toastKeyBad'));
};
function openEngineDialog() {
  $(state.engine === 'gmaps' ? 'engineGoogle' : 'engineEsri').checked = true;
  $('keyForm').hidden = true;
  $('keyInput').value = store.get(KEY_STORE) || '';
  $('engineDialog').showModal();
}

// ===================================================================== phone sheet
function openSheet(open) { $('panel').classList.toggle('open', open); }

// ===================================================================== events
const on = (id, type, fn) => $(id).addEventListener(type, fn);
const pickFrom = (id, field, fn) => on(id, 'click', e => { const b = e.target.closest(`[data-${field}]`); if (b) fn(b.dataset[field]); });

on('langSelect', 'change', e => {
  state.lang = e.target.value;
  applyLanguage();
  tripChanged();
});
on('originBtn', 'click', () => openOrigin());
on('originDialog', 'click', e => {
  if (e.target === e.currentTarget || e.target.closest('[data-close]')) return $('originDialog').close();
  const b = e.target.closest('button');
  if (!b) return;
  const { origin, area, region, far } = b.dataset;
  if (region) showOrigin({ group: region, area: '' });
  else if (area) showOrigin({ area });
  else if (origin) chooseOrigin(origin);
  else if (b.id === 'originBack') showOrigin(picker.far ? { far: '' } : { area: '' });
  else if (far) {
    const id = picker.far;
    $('originDialog').close();
    far === 'near' ? startNear(id) : setOrigin(id);
  }
});
on('originSearch', 'input', e => { picker.q = e.target.value; renderOrigin(); });
on('originSearch', 'keydown', e => {
  const first = e.key === 'Enter' && picker.q.trim() && $('originBody').querySelector('[data-origin]');
  if (first) { e.preventDefault(); chooseOrigin(first.dataset.origin); }
});
document.querySelector('.tabs').addEventListener('click', e => {
  const b = e.target.closest('[data-tab]');
  if (b) { showTab(b.dataset.tab); openSheet(true); }
});
document.querySelector('.tabs').addEventListener('keydown', e => {
  const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
  if (!step) return;
  const names = ['trip', 'places', 'prefs'], next = names[(names.indexOf(state.tab) + step + 3) % 3];
  showTab(next);
  $('tab-' + next).focus();
});
on('sheetHandle', 'click', () => openSheet(!$('panel').classList.contains('open')));
{
  // Drag the sheet by its handle or the road sign.
  let startY = null;
  const panel = $('panel');
  panel.addEventListener('touchstart', e => { startY = e.target.closest('#sheetHandle, .sign') && !e.target.closest('select') ? e.touches[0].clientY : null; }, { passive: true });
  panel.addEventListener('touchend', e => {
    const dy = startY === null ? 0 : e.changedTouches[0].clientY - startY;
    if (Math.abs(dy) > 30) openSheet(dy < 0);
  });
}

pickFrom('pane-trip', 'open', id => openCard(id));
pickFrom('pane-trip', 'day', i => fitDay(+i));
pickFrom('pane-trip', 'go', v => { const [lat, lon] = v.split(',').map(Number); openSheet(false); goToPoint(lat, lon); });
pickFrom('placeList', 'open', id => openCard(id));
pickFrom('placeList', 'pick', toggleStop);
pickFrom('regionTabs', 'group', g => { state.group = g; state.states = []; save(); renderPlaces(); });
pickFrom('presetList', 'preset', applyPreset);
pickFrom('stateList', 'state', s => {
  state.states = state.states.includes(s) ? state.states.filter(x => x !== s) : [...state.states, s];
  save();
  renderPlaces();
});
on('clearFilter', 'click', () => { state.states = []; save(); renderPlaces(); });
pickFrom('typeFilter', 'type', v => { state.type = v; renderPlaces(); });
on('useThese', 'click', useListed);
on('placeSearch', 'input', e => { state.query = e.target.value; renderPlaces(); });

document.querySelectorAll('[name=travel]').forEach(r => r.addEventListener('change', () => {
  state.travel = r.value;
  state.camps = isRv();
  for (const k of ['rules', 'camps']) openSections[isRv() ? 'add' : 'delete'](k);
  travelChanged();
}));
pickFrom('rvType', 'rv', v => { state.rvType = v; travelChanged(); });
on('rvLenSlider', 'input', e => { state.rvFt = +e.target.value; travelChanged(); });
document.querySelectorAll('[name=startMode]').forEach(r => r.addEventListener('change', () => { state.originPlay = r.value === 'tourist'; tripChanged(); }));
const slider = (id, key, after) => on(id, 'input', e => { state[key] = +e.target.value; after(); });
slider('idealSlider', 'idealHours', () => { state.limitHours = Math.max(state.limitHours, state.idealHours); tripChanged(); });
slider('limitSlider', 'limitHours', () => { state.idealHours = Math.min(state.limitHours, state.idealHours); tripChanged(); });
for (const [id, key] of [['safetySlider', 'safetyWeight'], ['mixSlider', 'mixPct'], ['flexSlider', 'flexPct']]) {
  slider(id, key, () => { autoSelect(); tripChanged(); });
  on(id, 'change', fitRoute);
}
pickFrom('colorMode', 'color', v => { state.colorMode = v; tripChanged(); });

on('card', 'click', e => {
  const b = e.target.closest('[data-card], [data-sight], [data-go]');
  if (!b) return;
  const { id } = state.card;
  if (b.dataset.sight) return openCard(id, b.dataset.sight);
  if (b.dataset.go) return goToPoint(...b.dataset.go.split(',').map(Number));
  ({ close: closeCard, back: () => openCard(id), toggle: () => toggleStop(id), origin: () => chooseOrigin(id), fly: () => flyToCity(id), park: () => flyToPark(id) })[b.dataset.card]();
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && state.card && !document.querySelector('dialog[open]')) closeCard(); });

$('card').addEventListener('toggle', e => { // does not bubble, so listen on the way down
  const { section: key } = e.target.dataset;
  if (key) openSections[e.target.open ? 'add' : 'delete'](key);
}, true);
on('legend', 'change', e => {
  if (e.target.id !== 'campToggle') return;
  state.camps = e.target.checked;
  save();
  engine().drawMicro();
  engine().tidy();
  $('campToggle')?.focus();
});
on('flySelect', 'change', e => { if (e.target.value) flyToCity(e.target.value); });
on('overviewBtn', 'click', fitRoute);
on('zoomIn', 'click', () => engine().zoomBy(1));
on('zoomOut', 'click', () => engine().zoomBy(-1));
pickFrom('labelDock', 'label', m => { state.labelMode = m; save(); engine().setBase(); drawMap(); });
// Redraw as well: on Google the China offset differs between road and satellite layers.
pickFrom('basemap', 'base', b => { state.base = b; save(); engine().setBase(); drawMap(); });

on('engineBtn', 'click', openEngineDialog);
document.querySelectorAll('[name=engine]').forEach(r => r.addEventListener('change', () => {
  if (r.value === 'gmaps' && !googleReady) {
    $('keyForm').hidden = false;
    $('keyInput').focus();
    return;
  }
  switchEngine(r.value);
  $('engineDialog').close();
}));
on('keyForm', 'submit', e => { e.preventDefault(); loadGoogle($('keyInput').value.trim()); });
on('engineDialog', 'click', e => { if (e.target === e.currentTarget || e.target.closest('[data-close]')) $('engineDialog').close(); });
addEventListener('resize', () => { if (state.engine === 'leaflet') leafletEngine.map.invalidateSize(); });

// ===================================================================== start
$('langSelect').innerHTML = LANGS.map(([v, n]) => `<option value="${v}">${n}</option>`).join('');
applyLanguage();
showTab('trip');
leafletEngine.show(true);
leafletEngine.setBase();
tripChanged({ fit: true });
document.fonts?.ready.then(() => engine().tidy());
