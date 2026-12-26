// UI and map engines. Runs inside startApp(), with EXTRA_NAMES and T2S from the build, core.js and i18n.js before it, and DATA from load.js,
// which may still be filling up: HERE says what has come, and arrived() at the end takes in the rest.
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
  lang: '', labelMode: 'sys', base: 'roadmap',
  origin: '', selected: [], // nobody has a start until they choose one
  originPlay: false, keepCar: false, // keepCar: bring the car across by ferry where one could also fly
  idealHours: 6.5, limitHours: 9, colorMode: 'day',
  safetyWeight: 75, mixPct: 30, flexPct: 150,
  travel: 'car', rvType: 'motor', rvFt: 25, camps: false,
  group: 'NA', states: [], recent: [],
  end: '', // empty for a loop
  tripDays: 0, radius: 300, detour: 150, rangeSet: false, // rangeSet: the traveller chose the range, so it is not widened
  reverse: false, timed: false, startDate: '', departHour: 9,
  uniQs: false, uniUs: false, // whether the universities of each ranking are shown
  cruise: true, // whether cruise ports are shown
  voyage: null, // the cruise in this trip: { port, trip: its name, nights }
  currency: '', // the money prices are also shown in; empty for the original price only
  planned: false, via: '', // whether the planner picked the stops, and the place it had to include
  tour: '', // the ready-made trip it picked them from
  way: 0, // which side it had to look on, see waysFor in core.js; 0 for the first trip it finds
  distUnit: '', useUnit: '', // 'km' or 'mi', and 'kml', 'l100' or 'mpg'; empty for what is usual at the start and in the language
  costs: {}, // what the cost estimate reckons with, see cleanCosts
  trips: [], // earlier routes, newest first
  hello: false, // whether the card that says what the site is has been seen
  moreTip: false, // whether the hint at the advanced preferences has been shown
  started: false // true once the first questions have been answered or put aside
};
// Settings that belong to one particular set of stops; a new set starts without them.
const FRESH = { tripDays: 0, reverse: false, timed: false, planned: false, via: '', tour: '', way: 0, voyage: null };
// The part of the world the clock is set to, only to decide what the map and the lists open on.
function homeGroup() {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  if (/^(Europe|Atlantic\/(Reykjavik|Canary|Madeira|Azores|Faroe))/.test(zone)) return 'EU';
  if (/^Asia\/(Shanghai|Chongqing|Urumqi|Hong_Kong|Macau|Taipei|Tokyo|Seoul|Pyongyang)/.test(zone)) return 'EA';
  if (/^(Australia|Pacific\/(Auckland|Chatham))/.test(zone)) return 'OC';
  if (/^(Africa|Asia\/(Dubai|Riyadh|Qatar|Istanbul|Jerusalem|Amman|Beirut|Kuwait|Baghdad|Tehran))/.test(zone)) return 'MEA';
  if (/^(Asia|Indian)/.test(zone)) return 'SEA';
  if (/^America\/(Argentina|Sao_Paulo|Santiago|Lima|Bogota|La_Paz|Montevideo|Asuncion|Caracas|Guayaquil|Bahia|Fortaleza|Manaus|Punta_Arenas)/.test(zone)) return 'SA';
  return 'NA';
}
// The cruise of a trip, when it is one we know and can plan; one that ends where there is no road map cannot be.
function voyageTrip(v) {
  const x = v && typeof v === 'object' && DATA.CRUISE.ports[v.port]?.trips.find(y => y.name === v.trip);
  return x && !x.ends_at ? x : null;
}
function nightsFor(x) { return x.plan_nights || x.nights; } // a cruise sold one way only is planned as the round trip
function cleanVoyage(v) {
  const x = voyageTrip(v);
  if (!x) return null;
  const [lo, hi] = nightsFor(x);
  return { port: v.port, trip: v.trip, nights: Math.min(hi, Math.max(lo, Math.round(+v.nights) || lo)) };
}
// What the planner needs to know of it: where the ship leaves and comes in, for how many nights, and where it calls.
function voyageOf(v = state.voyage) {
  const x = voyageTrip(v);
  return x ? { port: v.port, to: x.to || '', nights: v.nights, at: x.at } : null;
}
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
// The language settled by intro.js: the one asked for, used last time, or the browser's.
const startLang = document.documentElement.dataset.lang;
// What prices can be converted to. The first ones are the likeliest here; the rest follow by code.
const CURRENCIES = ['TWD', 'CNY', 'HKD', 'MOP', 'USD', 'JPY', 'KRW', 'EUR', 'GBP', 'CAD', 'AUD', 'NZD', 'SGD', 'MYR',
  'AED', 'ARS', 'BRL', 'CHF', 'CLP', 'COP', 'CZK', 'DKK', 'EGP', 'HUF', 'IDR', 'ILS', 'INR', 'ISK', 'JOD', 'KZT', 'MAD', 'MXN', 'NOK', 'PEN', 'PHP', 'PLN', 'QAR', 'RON', 'RUB', 'SAR', 'SEK', 'THB', 'TRY', 'UAH', 'VND', 'ZAR'];
const state = { ...DEFAULTS, engine: 'leaflet', tab: 'trip', type: 'all', preset: '', query: '', card: null, zoom: 5 };
try {
  const saved = JSON.parse(store.get(STORE) || '{}');
  for (const k of Object.keys(DEFAULTS)) if (typeof saved[k] === typeof DEFAULTS[k] && Array.isArray(saved[k]) === Array.isArray(DEFAULTS[k])) state[k] = saved[k];
  if (!store.get(STORE)) Object.assign(state, { group: homeGroup() });
  else if (saved.started === undefined) state.started = true; // visitors from before the questions existed
  // Until now everyone began with an example from Los Angeles. Whoever never changed it did not choose it.
  const example = ['la', 'lv', 'vof', 'zion', 'bryce', 'hb', 'ac', 'mv', 'gc', 'sedona', 'phx', 'hoover'];
  if (saved.lang && saved.rangeSet === undefined && state.origin === 'la' && !state.end && !state.planned && String(state.selected) === String(example)) {
    Object.assign(state, { origin: '', selected: [], states: [], group: homeGroup() });
  }
} catch { /* unreadable state: start fresh */ }
if (!POIS[state.origin]) state.origin = '';
if (state.currency && !CURRENCIES.includes(state.currency)) state.currency = '';
state.costs = cleanCosts(state.costs);
if (!['km', 'mi'].includes(state.distUnit)) state.distUnit = '';
if (!['kml', 'l100', 'mpg'].includes(state.useUnit)) state.useUnit = '';
state.lang = startLang;
state.selected = state.selected.filter(id => POIS[id]);
if (!POIS[state.end] || state.end === state.origin) state.end = '';
if (!core.tour(state.tour)) state.tour = '';
if (!/^\d{4}-\d\d-\d\d$/.test(state.startDate) || state.startDate < today()) state.startDate = '';
state.trips = state.trips.filter(r => POIS[r?.origin] && Array.isArray(r.selected))
  .map(r => ({ ...r, selected: r.selected.filter(id => POIS[id]), end: POIS[r.end] ? r.end : '', voyage: cleanVoyage(r.voyage) }));
state.voyage = cleanVoyage(state.voyage);
const save = () => store.set(STORE, JSON.stringify(Object.fromEntries(Object.keys(DEFAULTS).map(k => [k, state[k]]))));

let kept = false; // whether this page is stored on the device, see keepPage
let plan = null;
let order = new Map(); // station id -> position in the route

// ===================================================================== language
const t2s = new Map([...T2S.from].map((c, i) => [c, [...T2S.to][i]]));
// 著 becomes 着 as a particle, but stays in words such as 著名. 乾 stays in names such as 乾隆, and 計畫 is written 计划.
const toSimplified = s => Array.from(s, c => t2s.get(c) || c).join('')
  .replace(/着(?=[名作称者])|(?<=[显原名巨编卓])着/g, '著').replace(/干(?=[坤隆陵州])/g, '乾').replace(/计画/g, '计划');
// The texts of the data are in Traditional Chinese. Other languages get the English one where there is one, see data/english.txt.
const inChinese = () => state.lang.startsWith('zh');
let chineseLeft = false; // set when a reader of another language gets Chinese, so that a text can say so
const content = s => {
  if (inChinese()) return state.lang === 'zh-CN' ? toSimplified(s) : apart(s);
  const english = s && DATA.ENGLISH[textKey(s)];
  if (!english && /[\u3400-\u9fff]/.test(s) && !/[\u3040-\u30ff]/.test(s)) chineseLeft = true;
  return apart(english || s);
};
// Whether a part of the data has come; whoever does not read Chinese waits for the English of the cards.
const here = part => HERE.has(part) && (part !== 'cards' || inChinese() || HERE.has('english'));
const noEmoji = s => s.replace(/^[\p{Extended_Pictographic}\p{Regional_Indicator}\uFE0F\u200D\s★]+/u, '');

// Arabic runs from right to left. Figures stay as on the road signs and in the map apps: 120, not ١٢٠.
const rtl = () => state.lang === 'ar';
const locale = () => rtl() ? 'ar-u-nu-latn' : state.lang;
// Names in Latin letters and texts in Chinese are kept apart inside Arabic ones, or a bracket or figure beside them would jump to their other end.
const apart = v => rtl() && /^[^\u2066-\u2068]*[A-Za-z\u2e80-\uffef]/.test(v) ? `${/^[+−-]/.test(v) ? '\u2066' : '\u2068'}${v}\u2069` : v;
const digits = s => rtl() ? `\u2066${s}\u2069` : s; // a telephone number or a position, whose groups of figures would change places
const arrow = () => rtl() ? '←' : '→';

function t(key, vars) {
  let s = STRINGS[key][LANG_COL[state.lang]];
  if (state.lang === 'zh-CN') s = toSimplified(s);
  return vars ? s.replace(/\{(\w+)\}/g, (_, k) => apart(vars[k])) : s;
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
// Universities stay out of sight until asked for in the preferences, and cruise ports until turned off there, except those on the trip.
const isCampus = p => p.type === 'campus', isPort = p => p.type === 'port';
const CAMPUSES = Object.values(POIS).filter(isCampus), PORTS = Object.values(POIS).filter(isPort);
const STOPS = Object.values(POIS).filter(p => !isCampus(p) && !isPort(p));
const showsCampuses = () => state.uniQs || state.uniUs;
const isShown = p => isCampus(p) ? state.uniQs && p.qs || state.uniUs && p.us || order.has(p.id) : !isPort(p) || state.cruise || order.has(p.id);
const shownCampuses = () => CAMPUSES.filter(isShown);
const byRank = (a, b) => (a.qs || 1000 + a.us) - (b.qs || 1000 + b.us);
const I18N_FIELD = { ko: 'ko', ja: 'ja', 'fr-FR': 'fr', 'es-MX': 'es', 'pt-BR': 'pt', ar: 'ar' };
function nameOf(p) {
  if (state.lang === 'zh-TW') return p.zh;
  if (state.lang === 'zh-CN') return p.cn || toSimplified(p.zh);
  return p.i18n?.[I18N_FIELD[state.lang]] || p.latinName;
}
function mapName(p) {
  return state.labelMode === 'local' ? p.localName : state.labelMode === 'latin' ? p.latinName : nameOf(p);
}
// The lists go by US state and by country, and by region within the largest countries.
const areaOf = p => p.area || p.state;
const areasOf = codes => [...new Set(Object.values(POIS).filter(p => codes.includes(p.state) || codes.includes(p.area)).map(areaOf))];
state.states = areasOf(state.states); // a saved country becomes its regions
function stateName(code) {
  const p = Object.values(POIS).find(x => x.state === code || x.area === code);
  const country = core.countryOf(p);
  if (code === 'EA-HK') return `${nameOf(POIS.hongkong)}${rtl() ? '،' : ','} ${nameOf(POIS.macau)}`;
  if (STATES[code]) return STATES[code].names[LANG_IDS.indexOf(state.lang)];
  return countryName(country);
}
function countryName(iso) {
  try { return new Intl.DisplayNames([locale()], { type: 'region' }).of(iso); } catch { return iso; }
}
function placeLine(p) {
  const c = core.countryOf(p), s = stateName(areaOf(p));
  if (!STATES[areaOf(p)]) return s;
  return /^(zh|ja|ko)/.test(state.lang) ? `${countryName(c)} ${s}` : `${s}${listSep()}${countryName(c)}`;
}
const shortName = r => presetName(r).replace(/\s*[（(]\d+ 站[)）]/, '').replace(/ (\d+) 站[)）]/, ')');
const presetName = r => state.lang.startsWith('zh') ? content(noEmoji(r.label)) : PRESET_NAMES[r.id][LANG_COL[state.lang] - 1].replace('{n}', r.states.length);

const unitFmt = (n, unit, digits) => new Intl.NumberFormat(locale(), { style: 'unit', unit, unitDisplay: 'short', maximumFractionDigits: digits }).format(n);
const hoursText = h => unitFmt(h, 'hour', 1), minutesText = m => unitFmt(m, 'minute', 0);
// Time kept for a stop: under two hours in minutes, otherwise to the half hour.
const visitText = h => h < 2 ? minutesText(Math.round(h * 4) * 15) : hoursText(Math.round(h * 2) / 2);
// Distances follow the road signs where the trip starts.
const usesMiles = (id = state.origin) => state.distUnit ? state.distUnit === 'mi' : id ? ['US', 'GB'].includes(core.countryOf(POIS[id])) : /^en-(US|GB)$/i.test(navigator.language);
// Arrival times are estimates, so they are shown to the nearest five minutes.
const timeText = h => new Intl.DateTimeFormat(locale(), { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(Math.round(h * 12) * 3e5);
const dateText = ms => new Intl.DateTimeFormat(locale(), { month: 'short', day: 'numeric', weekday: 'short', timeZone: 'UTC' }).format(ms);
const distText = (mi, id) => usesMiles(id) ? unitFmt(mi, 'mile', 0) : unitFmt(mi * 1.609344, 'kilometer', 0);

const dots = (...parts) => parts.filter(Boolean).map(esc).join('<i class="sep"></i>');
// What stands at the end of a row: the safety score, or for a university its place in the rankings.
const mark = p => isCampus(p) ? `<span class="rank">${esc(p.qs ? `QS ${p.qs}` : `${t('uniUsShort')} ${p.us}`)}</span>` : isPort(p) ? `<span class="rank">${esc(t('typePort'))}</span>` : score(p.safety);
function score(n, tier = core.scoreTier(n)) { return `<span class="score t-${tier}">${n}</span>`; }

function applyLanguage() {
  document.documentElement.lang = { 'zh-TW': 'zh-Hant', 'zh-CN': 'zh-Hans' }[state.lang] || state.lang;
  document.documentElement.dir = rtl() ? 'rtl' : 'ltr';
  document.title = `RoadTrip Butler ${t('appName')}`;
  document.querySelector('meta[name=description]').content = t('helloLead');
  document.querySelectorAll('[data-t]').forEach(el => { el.textContent = t(el.dataset.t); });
  const n = STOPS.length;
  document.querySelectorAll('[data-aria]').forEach(el => el.setAttribute('aria-label', t(el.dataset.aria, { n })));
  document.querySelectorAll('[data-ph]').forEach(el => { el.placeholder = t(el.dataset.ph, { n }); });

  $('currency').innerHTML = currencyList = currencyOptions();
  $('currency').value = state.currency;
  $('currencyNote').innerHTML = rateNote();

  const groupOf = {};
  STOPS.forEach(p => (groupOf[core.continentOf(p)] ||= []).push(p));
  const options = (keep) => GROUPS.filter(g => groupOf[g]).map(g => {
    const list = groupOf[g].filter(keep);
    return list.length ? `<optgroup label="${esc(t('reg' + g))}">${list.map(p => `<option value="${p.id}">${esc(nameOf(p))}</option>`).join('')}</optgroup>` : '';
  }).join('');
  $('flySelect').innerHTML = `<option value="">${esc(t('flyTo'))}${isPhone() ? '' : ` (${Object.keys(CITY_MICRO).length})`}</option>` + options(p => CITY_MICRO[p.id]);
  $('langSelect').value = state.lang;
  $('helloBtn').title = t('helloOpen');
  renderHello();
  renderNews();
  renderKept();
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
const tripOpts = change => ({
  origin: state.origin, end: state.end, selectedIds: state.selected, idealHours: state.idealHours, limitHours: state.limitHours,
  originPlay: state.originPlay, colorMode: state.colorMode, days: state.tripDays, reverse: state.reverse,
  startDate: state.startDate, today: today(), departHour: state.departHour, keepCar: state.keepCar, voyage: voyageOf(), ...change
});
// Reordering tries many variants, so very long trips keep the shortest route.
const canRetime = () => state.selected.length <= 30;
function solve(opts, timed) {
  if (!opts.origin) return { route: [], days: [], driving: 0, shut: [], clock: { days: [], issues: [], score: 0 } };
  const p = timed && canRetime() ? core.retime(opts) : core.buildItinerary(opts);
  return Object.assign(p, { clock: core.clock(p, opts) });
}
function replan() {
  if (state.voyage && state.origin && !voyageFits(state.origin)) state.voyage = null; // the start moved to another part of the world
  plan = solve(tripOpts(), state.timed);
  core.keepCar(state.keepCar);
  core.season(plan.shut); // from here on every drive is shown by the roads this trip takes
  order = new Map();
  plan.route.forEach((id, i) => { if (!order.has(id)) order.set(id, i); });
  save();
}
function tripChanged({ fit = false } = {}) {
  replan();
  redraw();
  if (fit) fitRoute();
  loadTripWeather();
}
function redraw() {
  renderSummary();
  renderTrip();
  renderPlaces();
  renderPrefs();
  renderCard();
  renderRecent();
  drawMap();
}
// What is still on its way, did not come, or needs a signal. A part of the page that waits for its data says so by itself.
const waiting = part => here(part) ? '' : `<p class="empty">${esc(t(HERE.has('end') ? 'loadingCut' : 'loading'))}</p>`;
function renderNews() {
  const cut = HERE.has('end') && !here('cards'), text = cut ? 'loadingCut' : !here('cards') ? 'loadingMore' : navigator.onLine === false ? 'offline' : '';
  $('news').hidden = !text;
  $('news').innerHTML = text && `${esc(t(text))}${cut ? ` <button type="button" class="link">${esc(t('reload'))}</button>` : ''}`;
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
  if (!state.origin) return setOrigin(id); // the first place on an empty map is where the trip starts
  if (id === state.origin) return toast(t('toastOriginLocked'));
  if (id === state.end) return toast(t('toastEndLocked'));
  if (isPort(POIS[id])) return toast(t('crPortOnly'));
  const had = state.selected.includes(id);
  state.selected = had ? state.selected.filter(x => x !== id) : [...state.selected, id];
  Object.assign(state, { preset: '', planned: false });
  tripChanged();
  toast(t(had ? 'toastRemoved' : 'toastAdded', { name: nameOf(POIS[id]) }));
}
function rememberStart(next) {
  state.recent = [state.origin, ...state.recent].filter((x, i, a) => x && x !== next && a.indexOf(x) === i).slice(0, 4);
}
function setEnd(id) {
  Object.assign(state, { end: id, reverse: false, planned: false });
  tripChanged({ fit: true });
  toast(id ? t('toastEnd', { name: nameOf(POIS[id]) }) : t('toastLoop'));
}
function showDate() {
  showTab('prefs');
  if (isPhone()) { closeCard(); openSheet(true); }
  $('startDate').scrollIntoView({ block: 'center' });
  $('startDate').focus();
}
function swapEnds() {
  [state.origin, state.end] = [state.end, state.origin];
  if (!state.selected.includes(state.origin)) state.selected = [state.origin, ...state.selected];
  tripChanged();
  toast(t('toastOrigin', { name: nameOf(POIS[state.origin]) }));
}
function setOrigin(id) {
  rememberStart(id);
  Object.assign(state, { origin: id, planned: false });
  if (state.end === id) state.end = '';
  if (!state.selected.includes(id)) state.selected = [id, ...state.selected];
  tripChanged();
  toast(t('toastOrigin', { name: nameOf(POIS[id]) }));
}
function statesOfGroup(g) {
  return g === 'ALL' ? [] : [...new Set((state.type === 'campus' ? shownCampuses() : STOPS).filter(p => core.continentOf(p) === g).map(areaOf))];
}
const scopeStates = () => state.states.length ? state.states : statesOfGroup(state.group);
function autoSelect() {
  if (!state.origin) return;
  const scope = scopeStates();
  if (scope.length && !scope.includes(areaOf(POIS[state.origin]))) {
    const pool = core.poisInStates(scope);
    state.origin = (pool.find(p => p.type === 'city') || pool[0]).id;
  }
  Object.assign(state, FRESH, { preset: '' });
  if (state.end && scope.length && !scope.includes(areaOf(POIS[state.end]))) state.end = '';
  state.selected = core.autoSelect({
    origin: state.origin, activeStates: scope,
    safetyWeight: state.safetyWeight, mixPct: state.mixPct, flexPct: state.flexPct
  });
}

// ===================================================================== panel: summary and itinerary
// The stops of the trip. The ports a cruise leaves from and comes in to are part of the cruise, unless the trip starts or ends there.
const tripStops = () => [...order.keys()].filter(id => !isPort(POIS[id]) || id === state.origin || id === state.end);
function renderSummary() {
  const sum = k => plan.days.reduce((s, d) => s + d[k], 0);
  const ids = tripStops();
  const miles = sum('miles'), sea = sum('seaHours');
  $('originName').textContent = state.origin ? nameOf(POIS[state.origin]) : t('planPick');
  $('originPlace').textContent = state.origin ? stateName(POIS[state.origin].state) : '';
  $('endName').textContent = state.end ? nameOf(POIS[state.end]) : t('endLoop');
  $('endPlace').textContent = state.end ? stateName(POIS[state.end].state) : '';
  $('figDays').textContent = plan.days.length;
  $('figStops').textContent = ids.length;
  $('figHours').textContent = new Intl.NumberFormat(locale(), { maximumFractionDigits: 0 }).format(sum('driveHours'));
  const scored = ids.filter(id => POIS[id].safety); // universities have no score
  $('figSafety').textContent = scored.length ? Math.round(scored.reduce((s, id) => s + POIS[id].safety, 0) / scored.length) : '–';
  const both = [unitFmt(miles, 'mile', 0), unitFmt(miles * 1.609344, 'kilometer', 0)];
  if (!usesMiles()) both.reverse();
  renderScale(); // in the same unit
  $('figDistance').innerHTML = dots(both.join(' / '), sea && t('seaHours', { h: sea.toFixed(1) }), plan.voyage && t('crAboard', { n: plan.voyage.nights }));
}

function pinHtml(id, tag = 'i') {
  const start = id === state.origin, end = id === state.end;
  return `<${tag} class="pin ${POIS[id].type}${start ? ' start' : end ? ' end' : ''}">${start ? '★' : end ? FLAG : order.get(id) + 1}</${tag}>`;
}
const WINGS = '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M8 1.2c.8 0 1.2 1 1.2 2.2v2.3l5.6 3.4v1.7l-5.6-1.7v3l1.6 1.2v1.3L8 13.8l-2.8.8v-1.3l1.6-1.2v-3l-5.6 1.7V9.1l5.6-3.4V3.4C6.8 2.2 7.2 1.2 8 1.2z" fill="currentColor"/></svg>';
const FLAG = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M4 15V2m0 0h9l-2.2 3.2L13 8.5H4" fill="currentColor" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/></svg>';
function stopRow(id, time = '', notes = []) {
  const p = POIS[id], w = state.startDate && weatherOn(id, parkDay(id));
  return `<li class="stop">${pinHtml(id)}<button type="button" data-open="${id}"><span class="nm">${esc(nameOf(p))}</span>${w ? `<i class="wx">${w.forecast ? esc(t(skyKey(w.sky))) + ' ' : ''}${degrees(w.hi, id)} / ${degrees(w.lo, id)}</i>` : ''}${time ? `<small>${esc(time)}</small>` : ''}${mark(p)}</button></li>` +
    notes.map(n => `<li class="tip${n.info ? '' : ' bad'}">${n.id ? `<button type="button" class="link" data-open="${n.id}">${esc(n.text)}</button>` : esc(n.text)}</li>`).join('');
}
function issueText(x) {
  if (x.kind === 'jam') return t('issueJamI15');
  if (x.kind === 'late') return t(x.visit.endsWith('c') ? 'issueLateC' : 'issueLateE', { t: timeText(x.at), c: timeText(x.until) }) + (x.visit[0] === 'm' ? t('mainSight') : '');
  if (x.kind === 'early') return t('issueEarly', { t: timeText(x.at), o: timeText(x.opens) }) + (x.visit[0] === 'm' ? t('mainSight') : '');
  return t({ rushIn: 'issueRushIn', rushOut: 'issueRushOut', night: 'issueNight' }[x.kind], { t: timeText(x.at) });
}
const issueCount = n => n ? n === 1 ? t('dirIssue') : t('dirIssues', { n }) : t('dirClear');
// Trip-wide tools: plan by days, which way round, and whether another order fits the clock better.
let waysOpen = false;
const waysBox = Object.assign(document.createElement('div'), { id: 'tripWays' }); // kept while the tools around it are written anew
function renderTools() {
  const loop = !state.end, n = plan.clock.issues.length;
  let html = `<button type="button" class="wide" data-tool="plan">${esc(t('planOpen'))}</button>` +
    (plan.route.length > 1 ? `<button type="button" class="wide" data-tool="export"><b>${esc(t('xpButton'))}</b><small>${esc(t('xpButtonNote'))}</small></button>` : '');
  const ways = state.planned && state.tripDays && !state.tour && !state.voyage && plan.route.length > 1;
  if (ways) html += `<button type="button" class="wide" data-tool="ways" aria-controls="tripWays" aria-expanded="${waysOpen}"><b>${esc(t('waysOpen', { days: daysText(state.tripDays) }))}</b><small>${esc(t('waysOpenNote'))}</small></button>`;
  if (loop && plan.route.length > 3 && !plan.voyage) {
    const other = state.timed ? solve(tripOpts({ reverse: !state.reverse }), true) : solve(tripOpts({ route: [...plan.route].reverse() }));
    const [ahead, back] = state.reverse ? [other, plan] : [plan, other];
    html += `<h2>${esc(t('dirTitle'))}</h2><div class="segmented dir">${[ahead, back].map((p, i) =>
      `<button type="button" data-dir="${i}" aria-pressed="${p === plan}"><b>${esc(t('dirFirst', { name: nameOf(POIS[p.route[1]]) }))}</b><small>${esc(issueCount(p.clock.issues.length))}</small></button>`).join('')}</div>`;
  } else if (!loop && !plan.voyage) {
    html += `<button type="button" class="wide" data-tool="swap">${esc(t('swapEnds'))}</button>`;
  }
  if (state.timed && canRetime()) {
    html += `<p>${esc(t('retimeOn'))} <button type="button" class="link" data-tool="timed">${esc(t('retimeOff'))}</button></p>`;
  } else if (n && canRetime()) {
    const better = solve(tripOpts(), true);
    if (better.clock.score < plan.clock.score) {
      html += `<p>${esc(t('retimeOffer', { n: better.clock.issues.length, h: hoursText(Math.max(0, better.extraHours)) }))} <button type="button" class="link" data-tool="timed">${esc(t('retimeDo'))}</button></p>`;
    }
  }
  if (state.origin) html += `<p class="hint">${esc(t('clockNote', { t: timeText(state.departHour) }))} <button type="button" class="link" data-tool="clock">${esc(t('clockSet'))}</button></p>`;
  if (onOsm()) html += `<p class="hint">${esc(t('roadData'))} ${OSM}</p>`;
  $('tripTools').innerHTML = html;
  if (!ways || !waysOpen) { waysBox.job = 0; return; }
  $('tripTools').querySelector('[data-tool=ways]').after(waysBox);
  showWays(waysBox, wishesNow(), null, true);
}
function nightRow() { return `<li class="stop night">${esc(t('overnight'))}</li>`; }
// Taiwan's branch roads carry 甲, 乙 or 丙, on English signs A, B or C.
const branchOf = n => state.lang.startsWith('zh') || state.lang === 'ja' ? n : n.replace(/[甲乙丙丁戊己]/g, x => 'ABCDEF'['甲乙丙丁戊己'.indexOf(x)]);
const roadText = s => content(s).replace(/\b(JP|KR|TW):([EF]?)([\d甲乙丙丁戊己-]+)/g, (_, land, fast, n) => t(`road${land}${fast}`, { n: branchOf(n) }));
const legRoad = l => l.sea ? t(l.sea === 'ferry' ? 'ferryLeg' : 'flightLeg') : l.hwy ? roadText(l.hwy) : t(l.estimated ? 'estimatedRoad' : 'mainRoads');
const legPart = l => l.parts > 1 ? t('partOf', { part: l.part, parts: l.parts }) : '';
const legBoat = l => l.boats ? t('legBoat', { name: l.boats }) : ''; // a road that goes on by a short car ferry; its hours count the wait and the crossing
// A crossing whose ferries we know, piece by piece: the drive to the quay, the ship, and the drive on.
const wayDrive = (x, l, sails) => x.miles < 5 || !x.to.port && !sails ? '' : t(x.to.port ? 'ferryDrive' : 'ferryAfter', { name: x.to.port && portName(x.to.port), d: distText(x.miles, l.from), h: hoursText(x.hours) });
function wayRow(l, day) {
  const sails = l.way.filter(x => !x.road), end = l.way.at(-1).to, drive = x => { const text = wayDrive(x, l, sails.length); return text && `<span>${esc(text)}</span>`; };
  const ship = x => {
    const f = FERRIES.lines[x.line], shut = seasonOf(f, day);
    return `<button type="button" class="link" data-hop="ferry:${x.line}:${x.from.port}" data-to="${l.to}">${esc(ferryName(x.line, x.from.port))}</button><small>${dots(sailText(f.min), shipFirms(f), ferryFare(f))}</small>${shut ? `<small${shut.bad ? ' class="bad"' : ''}>${esc(shut.text)}</small>` : ''}${vanAsk(f) ? `<small class="bad">${esc(vanAsk(f))}</small>` : ''}`;
  };
  return `<li class="leg${sails.length ? ' sea' : ''} way"><b>${esc(sails.length ? shipKind(FERRIES.lines[sails[0].line]) : t('ferryTo', { name: end.port ? portName(end.port) : nameOf(POIS[l.to]) }))}</b><span>${dots(distText(l.miles), hoursText(l.hours), legPart(l))}</span>${l.way.map(x => x.road ? drive(x) || '' : ship(x)).join('')}${
    sails.length ? `<small>${esc(t(sails.every(x => FERRIES.lines[x.line].car) ? 'hopAsk' : 'hopFoot'))}</small>` : ''}${l.part === 1 ? besideFerry(l) : ''}</li>`;
}
function legRow(l, day = null) {
  if (l.way) return wayRow(l, day);
  const road = legRoad(l), part = legPart(l);
  return `<li class="leg${l.sea ? ' sea' : ''}">${l.estimated || !l.sea && !l.hwy ? esc(road) : `<b>${esc(road)}</b>`}<span>${dots(distText(l.miles), hoursText(l.hours), part)}</span>${l.boats && l.part === 1 ? `<span class="boats">${esc(legBoat(l))}</span>` : ''}${l.sea && l.part === 1 ? hopRow(l) : ''}</li>`;
}
// Beside a ferry only a non-stop flight is worth a word.
const hopLink = (l, at, text) => `<button type="button" class="link" data-hop="${at}" data-to="${l.to}">${esc(text)}</button>`;
function besideFerry(l) {
  const legs = crossing(l.from, l.to);
  return legs.length === 1 ? hopLink(l, `${legs[0].from}-${legs[0].to}`, t('hopOr', { name: flightName(legs[0]) })) : '';
}
// Under a crossing: the flight we know, and what happens to the car.
function hopRow(l) {
  const legs = crossing(l.from, l.to), flights = legs.map(f => hopLink(l, `${f.from}-${f.to}`, `${flightName(f)} · ${firmsText(f.key)}`)).join('');
  const byShip = !state.keepCar && core.deckHours(l.from, l.to), instead = byShip ? `<button type="button" class="link" data-keepcar>${esc(t('ferryInstead', { h: hoursText(byShip) }))}</button>` : '';
  if (l.sea === 'flight') return `${flights}<small>${legs.length > 1 ? `${esc(t('hopChange', { name: airportName(legs[0].to) }))} ` : ''}${esc(t('hopCar'))}</small>${instead}`;
  return `${besideFerry(l)}<small>${esc(t('hopAsk'))}</small>`;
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
function nightPicks(d) {
  const last = d.legs.at(-1), id = d.stay || last && last.part === last.parts && last.to;
  if (!id) return null;
  if (!isRv()) return { id, remote: remoteNight(id), zones: (CITY_MICRO[id]?.zones || []).filter(z => z.tier === 'safe').sort((a, b) => b.score - a.score).slice(0, 2) };
  const all = campsAround(id);
  return { id, any: all.length > 0, camps: all.filter(x => campFit(x.c) < 2).sort((a, b) => campFit(a.c) - campFit(b.c) || a.d - b.d).slice(0, 3) };
}
// A park may have no room at all, so its nights say so and name the closest city stop, if one is within an hour or so.
function remoteNight(id) {
  if (POIS[id].type !== 'park') return '';
  const [near] = STOPS.filter(p => p.type === 'city' && !core.seaLegType(id, p.id)).map(p => ({ p, d: core.straightMiles(POIS[id], p) })).sort((a, b) => a.d - b.d);
  return t('nightPark') + (near?.d <= 60 ? ` ${t('nightNear', { name: nameOf(near.p), d: distText(near.d) })}` : '');
}
const campLine = ({ c, d }) => [d > 5 && t('distAway', { d: distText(d) }), campLimitFt(c) ? t('fitYes', { n: lengthText(state.rvType === 'trailer' && c.trailerMaxFt || c.rvMaxFt, c.rvMaxM) }) : t('fitUnknown')];
// What a room costs there on that night: the traveller's own figure for the country, or the estimate for the class of hotel they chose.
function roomNear(id, i) {
  const land = core.countryAt(POIS[id]), price = core.nightPrice({ id, land }, false, state.startDate ? plan.clock.days[i].day : null);
  return price ? t('nightCost', { n: costText(state.costs.beds[land] || price[1] * DATA.LODGING.levels[state.costs.level], price[0]) }) : '';
}
function nightHtml(d, i) {
  const n = nightPicks(d), within = { d: distText(NIGHT_MILES) };
  if (!n) return '';
  if (!isRv()) {
    const room = roomNear(n.id, i), where = n.remote ? `<span>${esc(n.remote)}</span>` : n.zones.length ? `<button type="button" class="link" data-open="${n.id}">${dots(...n.zones.map(z => content(z.name)))}</button>` : '';
    return where || room ? `<div class="sleep"><b>${esc(t('nightArea'))}</b>${where}${room ? `<small data-room="${n.id}" data-night="${i}">${esc(room)}</small>` : ''}</div>` : '';
  }
  const body = !n.any ? `<span>${esc(t('noCampData', within))}</span>`
    : (n.camps.length ? `<ul>${n.camps.map(x => `<li>${goTo(x.c, guideName(x.c.name))}<small>${dots(...campLine(x))}</small></li>`).join('')}</ul>` : `<span>${esc(t('noCampFit', within))}</span>`) +
      (campsOf(n.id).length > 3 ? `<button type="button" class="link" data-open="${n.id}">${esc(t('seeAll', { n: campsOf(n.id).length }))}</button>` : '');
  return `<div class="sleep"><b>${esc(t('nightCamp'))}</b>${body}</div>`;
}
// A driving day with everything there is to say about it: when to leave, and for each leg the arrival, the visit and the notes.
function dayFacts(d, i) {
  const rec = plan.clock.days[i], bad = plan.clock.issues.filter(x => x.dayIndex === i).map(x => ({ ...x, text: issueText(x) }));
  const from = d.legs[0].from, last = d.legs.at(-1), leaving = x => x.kind === 'rushOut' && x.id === from;
  // Roads that are shut on this date. Told only when there is a date to judge by.
  const shutAt = id => {
    const names = state.startDate ? parkRoads(id, rec.day).filter(r => r.shut && r.kind === 'shut' && !r.extra).map(r => guideName(r.name)) : [];
    return names.length ? [{ text: t('tipShut', { list: listText(names) }) }] : [];
  };
  return {
    rec, from, onWay: d.legs[0].part > 1,
    notes: [...(rec.morning ? [{ info: true, text: t('seeFirst', { h: visitText(core.planStay(rec.morning)) }) }] : []), ...bad.filter(leaving)],
    legs: d.legs.map((l, k) => ({
      l, borders: tripLands().borders.get(l) || [], shut: winterNotes(l, rec.day),
      at: rec.stops[k], stay: rec.stays[k] ? t('stayHere', { h: visitText(rec.stays[k]) }) : '',
      notes: l.part < l.parts ? [] : [...bad.filter(x => x.id === l.to && !leaving(x)), ...(l.at?.[l.to] ? [{ text: t('legAt', { place: guideName(l.at[l.to]) }) }] : []), ...shutAt(l.to),
        ...(TRANSIT.cities[l.to] ? [{ info: true, lot: true, id: l.to, text: t('lotTip', { name: content(TRANSIT.cities[l.to].park[0].name) }) }] : []),
        ...(l === last && rec.tomorrow ? [{ info: true, text: t(rec.tomorrow === 'shut' ? 'nextMorning' : 'nextMorningLate') }] : [])]
    }))
  };
}
function renderTrip() {
  renderTools();
  if (!state.origin || plan.route.length < 2 && !state.originPlay) {
    $('dayList').innerHTML = `<p class="empty">${esc(t(state.origin ? 'emptyTrip' : 'emptyStart'))}</p>`;
    return;
  }
  $('dayList').innerHTML = landsHtml() + costsHtml() + plan.days.map((d, i) => {
    if (d.cruise) return d.cruise.night === 1 ? voyageHtml(d, i) : d.cruise.ashore ? ashoreHtml(d, i) : '';
    let rows;
    if (d.stay) {
      rows = stopRow(d.stay) + `<li class="leg none">${esc(t('originPlayDay', { name: nameOf(POIS[d.stay]) }))}</li>`;
    } else if (!d.legs.length) {
      return '';
    } else {
      const f = dayFacts(d, i), first = d.ashore ? [{ info: true, text: t('crAshoreGo') }, ...f.notes] : f.notes;
      rows = (f.onWay ? nightRow() : stopRow(f.from, t('leaveAt', { t: timeText(f.rec.start) }), first)) +
        f.legs.map(({ l, borders, shut, at, stay, notes }) => legRow(l, state.startDate ? plan.clock.days[i].day : null) + bordersHtml(borders) + shutHtml(shut) +
          (l.part < l.parts ? nightRow() : stopRow(l.to, timeText(at) + (stay && ` · ${stay}`), notes))).join('');
    }
    const totals = d.stay ? '' : `<span>${dots(distText(d.miles), hoursText(d.driveHours + d.seaHours))}</span>`;
    return `<section class="day" style="--c:${d.color}">
      <button type="button" class="day-head" data-day="${i}" title="${esc(t('showDay', { n: i + 1 }))}"><b>${esc(t('dayN', { n: i + 1 }))}</b>${state.startDate ? `<span>${esc(dateText(plan.clock.days[i].day))}</span>` : ''}${totals}${d.overIdeal ? `<em>${esc(t('overIdeal'))}</em>` : ''}</button>
      <ol class="strip" style="--c:${d.color}">${rows}</ol>${i < plan.days.length - 1 ? nightHtml(d, i) : ''}${navHtml(d)}
    </section>`;
  }).join('') + campusesNear() + portsNear() + passDeal();
  for (const el of $('dayList').querySelectorAll('[data-land]')) addPrices(el, landMoney(el.dataset.land));
  for (const s of $('dayList').querySelectorAll('[data-currency]')) s.value = state.currency;
  const deal = $('dayList').querySelector('.deal');
  if (deal && addPrices(deal, 'USD') && state.currency) deal.insertAdjacentHTML('beforeend', `<p class="hint">${rateNote()}</p>`);
}

const bordersHtml = list => list.map(x => `<li class="tip"><button type="button" class="link" data-rules="${x.code}">${esc(x.text)}</button></li>`).join('');
// The nights on board as one block: the short drive to the ship if there is one, the cruise, and where it comes in.
function voyageHtml(d, i) {
  const v = plan.voyage, x = voyageTrip(state.voyage), port = CRUISE.ports[v.port], last = i + v.nights - 1, back = v.to || v.port;
  const f = d.legs.length ? dayFacts(d, i) : null, [lo, hi] = nightsFor(x);
  const rows = (f ? stopRow(f.from, t('leaveAt', { t: timeText(f.rec.start) }), f.notes) + f.legs.map(({ l, borders, shut }) => legRow(l) + bordersHtml(borders) + shutHtml(shut)).join('') : '') +
    stopRow(v.port, f ? timeText(f.legs.at(-1).at) : '', [{ info: true, text: t(f ? 'crBoardSame' : 'crBoardEve') }]) +
    `<li class="leg sea"><b>${esc(t('crCruiseOf', { name: content(x.name) }))}</b><span>${dots(t('crAboard', { n: v.nights }), regionName(x.region))}</span><span>${esc(t('crMayCall') + colon() + x.calls.map(content).join(` ${arrow()} `))}</span></li>` +
    stopRow(back, '', [{ info: true, text: t('crAshoreAt', { n: last + 2, name: nameOf(POIS[back]) }) }]);
  const nights = lo < hi ? `<p><label>${esc(t('crOnBoard'))} <select data-voyage-nights>${Array.from({ length: hi - lo + 1 }, (_, k) => lo + k).map(n => `<option value="${n}"${n === v.nights ? ' selected' : ''}>${esc(t('crNights', { n }))}</option>`).join('')}</select></label></p>` : '';
  const lines = [...(x.lines || []).map(k => `<button type="button" class="link" data-cruise-line="${k}">${esc(lineName(k))}</button>`), ...(x.others || []).map(esc)];
  const car = v.to ? `<p>${esc(t('crNoCar', { name: nameOf(POIS[v.to]) }))}</p>`
    : `<p><b>${esc(t('crParkWhile'))}</b> ${port.parking ? `${esc(content(port.parking.text))} ${outLink(port.parking.url, pageName(port.parking))}` : esc(content(port.parking_none))}</p>`;
  const dates = state.startDate ? dateText(plan.clock.days[i].day) + (last > i ? ` – ${dateText(plan.clock.days[last].day)}` : '') : '';
  return `<section class="day" style="--c:${d.color}">
      <button type="button" class="day-head" data-ship title="${esc(t('showDay', { n: i + 1 }))}"><b>${esc(last > i ? t('crSpan', { a: i + 1, b: last + 1 }) : t('dayN', { n: i + 1 }))}</b>${dates ? `<span>${esc(dates)}</span>` : ''}<span>${esc(t('crAboard', { n: v.nights }))}</span></button>
      <ol class="strip" style="--c:${d.color}">${rows}</ol>
      <div class="cruise-box">${nights}<p>${esc(t('crLines') + colon())}${lines.join(listSep())}</p>${car}${x.to_note ? `<p>${esc(content(x.to_note))}</p>` : ''}${x.plan_note ? `<p>${esc(content(x.plan_note))}</p>` : ''}
        ${x.price ? fareHtml(x.price) : ''}<p>${outLink(x.url, pageName(x))}</p><p class="hint">${esc(t('crSketch'))} ${outLink('https://www.geonames.org/', 'GeoNames')} · ${outLink('https://www.wikidata.org/', 'Wikidata')}</p><button type="button" class="link" data-voyage="remove">${esc(t('crRemove'))}</button></div>${navHtml(d)}
    </section>`;
}
// The morning the ship comes in, when nothing is left to drive.
function ashoreHtml(d, i) {
  return `<section class="day" style="--c:${d.color}">
      <button type="button" class="day-head" data-day="${i}" title="${esc(t('showDay', { n: i + 1 }))}"><b>${esc(t('dayN', { n: i + 1 }))}</b>${state.startDate ? `<span>${esc(dateText(plan.clock.days[i].day))}</span>` : ''}</button>
      <ol class="strip" style="--c:${d.color}">${stopRow(d.cruise.to, '', [{ info: true, text: t('crAshoreEnd') }])}</ol>
    </section>`;
}
// A day in a few names: where it drives, the day at a stop, or the night on board.
function dayParts(d) {
  if (d.stay) return [t('originPlayDay', { name: nameOf(POIS[d.stay]) })];
  if (d.cruise?.ashore) return [nameOf(POIS[d.cruise.to]), t('crAshoreEnd')];
  const drive = d.legs.length ? [d.legs[0].part > 1 ? t('overnight') : nameOf(POIS[d.legs[0].from]), ...d.legs.map(l => l.part < l.parts ? t('overnight') : nameOf(POIS[l.to]))] : [];
  return d.cruise ? [...drive, t('crAboardNight', { n: d.cruise.night })] : drive;
}

// Universities close to any stop of this trip, best ranked first.
const NEAR_CAMPUS = 30;
const campusesBy = (ids, miles) => shownCampuses().filter(p => !ids.includes(p.id)).map(p => ({ p, d: Math.min(...ids.map(id => core.straightMiles(POIS[id], p))) }))
  .filter(x => x.d <= miles).sort((a, b) => byRank(a.p, b.p));
const campusRows = list => `<ul class="links">${list.map(({ p, d }) => `<li><button type="button" data-open="${p.id}">${esc(nameOf(p))}</button><small>${dots(rankText(p), distText(Math.max(1, d)))}</small></li>`).join('')}</ul>`;
function campusesNear() {
  if (!showsCampuses()) return '';
  const list = campusesBy(plan.route, NEAR_CAMPUS), title = t('uniOnTrip', { n: list.length, d: distText(NEAR_CAMPUS) });
  return list.length ? `<details class="unis"><summary>${esc(title)}</summary>${campusRows(list)}</details>` : `<p class="hint">${esc(title)}</p>`;
}
const rankText = p => [p.qs && `QS ${p.qs}`, p.us && `${t('uniUsShort')} ${p.us}`].filter(Boolean).join(' / ');
// Cruise ports near the stops of this trip, the nearest first.
const NEAR_PORT = 80; // London to Southampton is 70 miles as the crow flies
// a port is near the stops within NEAR_PORT, and always near the stop it counts as its nearest (Warnemünde: Hamburg)
const portsBy = (ids, miles) => !state.cruise ? [] : PORTS.filter(p => !ids.includes(p.id)).map(p => ({ p, d: Math.min(...ids.map(id => core.straightMiles(POIS[id], p))) }))
  .filter(x => x.d <= miles || ids.includes(x.p.near)).sort((a, b) => a.d - b.d);
const portRows = list => `<ul class="links">${list.map(({ p, d }) => `<li><button type="button" data-open="${p.id}">${esc(nameOf(p))}</button><small>${dots(portRegions(p), distText(Math.max(1, d)))}</small></li>`).join('')}</ul>`;
function portsNear() {
  const list = plan.route.length ? portsBy(plan.route, NEAR_PORT) : [];
  return list.length ? `<details class="unis"><summary>${esc(t('crOnTrip', { n: list.length, d: distText(NEAR_PORT) }))}</summary>${portRows(list)}</details>` : '';
}

// ===================================================================== panel: places
const fold = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const haystack = new Map(Object.values(POIS).map(p => [p.id,
  fold([p.name, p.cn || '', p.town || '', toSimplified(`${p.zh} ${p.town || ''}`), p.latinName, p.localName, ...Object.values(p.i18n || {})].join(' '))]));

// Places whose own name matches come before those that only share a state or country.
const areaWords = new Map([...new Set(Object.values(POIS).map(areaOf))].map(code => {
  const iso = core.countryOf(Object.values(POIS).find(p => areaOf(p) === code));
  const countries = LANG_IDS.map(l => { try { return new Intl.DisplayNames([l], { type: 'region' }).of(iso); } catch { return iso; } });
  return [code, fold([...(STATES[code]?.names || []), ...countries].join(' '))];
}));
function findPlaces(q) {
  const all = Object.values(POIS).filter(isShown), named = all.filter(p => haystack.get(p.id).includes(q));
  return [...named, ...all.filter(p => areaWords.get(areaOf(p)).includes(q) && !haystack.get(p.id).includes(q))];
}
function listedPlaces() {
  const q = fold(state.query.trim());
  const states = scopeStates();
  const pool = q ? findPlaces(q) : state.type === 'campus' ? shownCampuses().filter(p => !states.length || states.includes(areaOf(p))).sort(byRank) : core.poisInStates(states);
  return pool.filter(p => state.type === 'all' || (state.type === 'micro' ? CITY_MICRO[p.id] : p.type === state.type));
}
const presetGroup = r => r.id === 'all_global' ? 'ALL' : core.continentOf(POIS[r.origin]);

// "North Island" or "Central" says little among all the countries of a continent.
const chipName = code => { const p = Object.values(POIS).find(x => x.area === code); return p ? placeLine(p) : stateName(code); };
function renderPlaces() {
  $('browse').hidden = !!state.query.trim();
  $('regionTabs').innerHTML = GROUPS.map(g => `<button type="button" data-group="${g}" aria-pressed="${g === state.group}">${esc(t('reg' + g))}</button>`).join('');
  $('presetList').innerHTML = core.REGION_PRESETS.filter(r => presetGroup(r) === state.group).map(r =>
    `<button type="button" data-preset="${r.id}" aria-pressed="${r.id === state.preset}">${esc(shortName(r))}<small>${core.presetStops(r).length}</small></button>`).join('');
  const counts = {};
  const inGroup = statesOfGroup(state.group);
  (state.type === 'campus' ? shownCampuses().filter(p => !inGroup.length || inGroup.includes(areaOf(p))) : core.poisInStates(inGroup)).forEach(p => { counts[areaOf(p)] = (counts[areaOf(p)] || 0) + 1; });
  $('stateList').innerHTML = Object.keys(counts).map(s =>
    `<button type="button" data-state="${s}" aria-pressed="${state.states.includes(s)}">${esc(chipName(s))}<small>${counts[s]}</small></button>`).join('');
  $('clearFilter').hidden = !state.states.length;
  $('typeFilter').innerHTML = [['all', 'typeAll'], ['city', 'typeCity'], ['park', 'typePark'], ['micro', 'typeMicro'], ...(showsCampuses() ? [['campus', 'typeCampus']] : [])].map(([v, k]) =>
    `<button type="button" data-type="${v}" aria-pressed="${v === state.type}">${esc(t(k))}</button>`).join('');

  const list = listedPlaces(), usable = list.filter(p => !isPort(p));
  $('useThese').hidden = !usable.length;
  $('useThese').textContent = t('useThese', { n: usable.length });
  $('placeList').innerHTML = list.map(p => {
    const on = order.has(p.id), name = nameOf(p);
    return `<li><button type="button" class="open" data-open="${p.id}"><b>${esc(name)}</b><small>${esc(placeLine(p))}</small>${mark(p)}</button>
      ${isPort(p) ? '' : `<button type="button" class="pick" data-pick="${p.id}" aria-pressed="${on}" aria-label="${esc(t(on ? 'removeStopNamed' : 'addStopNamed', { name }))}"></button>`}</li>`;
  }).join('') + sightHits(fold(state.query.trim())) || `<li class="empty">${esc(t('noResults', { q: state.query.trim() }))}</li>`;
}

// Sights inside cities, found by name. They are seen from their city, so they cannot be added on their own.
let sightIndex = null;
function sightHits(q) {
  if (q.length < 2) return '';
  sightIndex ||= Object.entries(CITY_ATTRACTIONS).flatMap(([city, list]) => list.map(a => ({ city, a, words: fold([a.name, toSimplified(a.name), ...Object.values(a.i18n || {})].join(' ')) })));
  return sightIndex.filter(x => x.words.includes(q)).slice(0, 12).map(({ city, a }) =>
    `<li><button type="button" class="open" data-see="${city}/${a.id}"><b>${esc(sightName(a))}</b><small>${esc(t('attractionIn', { city: nameOf(POIS[city]) }))}</small></button></li>`).join('');
}

function applyPreset(id) {
  const r = core.REGION_PRESETS.find(x => x.id === id);
  keepRoute();
  state.preset = id;
  state.states = areasOf(r.states);
  state.group = presetGroup(r);
  Object.assign(state, FRESH, { origin: r.origin, end: '' });
  state.selected = core.presetStops(r);
  tripChanged({ fit: true });
}
function useListed() {
  const list = listedPlaces().filter(p => !isPort(p));
  keepRoute();
  if (!state.origin || !list.some(p => p.state === POIS[state.origin].state)) state.origin = (list.find(p => p.type === 'city') || list[0]).id;
  state.selected = [...new Set([state.origin, ...list.map(p => p.id)])];
  Object.assign(state, FRESH, { preset: '' });
  if (!state.selected.includes(state.end)) state.end = '';
  tripChanged({ fit: true });
}

// ===================================================================== place picker: start, end and must-visit
// Region, then state or country, then place; a search skips all three.
const FAR_MILES = 600;
const picker = { kind: 'start', group: 'NA', area: '', q: '', far: '', land: '' };
const draft = { origin: '', end: '', via: '', tour: '', loop: true, days: 4, radius: 300, detour: 150, result: null, tipped: false };
const PICKS = {
  start: { title: 'originTitle', now: 'currentStart', keep: 'farKeep', value: () => state.origin, choose: id => chooseOrigin(id) },
  end: { title: 'endTitle', now: 'currentEnd', keep: 'farKeepEnd', none: 'endLoop', value: () => state.end, choose: id => chooseEnd(id) },
  planOrigin: { title: 'originTitle', now: 'currentStart', value: () => draft.origin, choose: id => setDraft({ origin: id }) },
  planEnd: { title: 'endTitle', now: 'currentEnd', value: () => draft.end, choose: id => setDraft({ end: id, loop: false }) },
  planVia: { title: 'viaTitle', now: 'currentVia', none: 'planAny', value: () => draft.via, choose: id => setDraft({ via: id }) },
  planTour: { title: 'tour', value: () => draft.tour, choose: chooseTour },
  air: { title: 'air', value: () => '', choose: key => chooseRide(key) },
  hops: { title: 'hops', value: () => '', choose: key => chooseFlight(key) },
  ferries: { title: 'ferries', value: () => '', choose: key => chooseFerry(+key) }
};
const byName = (a, b) => a.localeCompare(b, state.lang);
const pickerStart = () => picker.kind.startsWith('plan') ? draft.origin : state.origin;

function openPicker(kind, far = '') {
  Object.assign(picker, { kind, area: '', q: '', far, land: '' });
  const near = POIS[PICKS[kind].value() || pickerStart()];
  picker.group = kind === 'planTour' ? 'TOP' : near ? core.continentOf(near) : state.group === 'ALL' ? homeGroup() : state.group;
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
const nearestStop = id => Math.min(...[state.origin, ...state.selected].filter(x => x && x !== id).map(x => core.straightMiles(POIS[id], POIS[x])));
// Changing one end alone would leave a trip on another continent, so ask first.
function askIfFar(kind, id) {
  if (!state.origin || nearestStop(id) <= FAR_MILES) return false;
  picker.kind = kind;
  $('originDialog').open ? showOrigin({ far: id }) : openPicker(kind, id);
  return true;
}
function chooseOrigin(id) {
  if (id !== state.origin && state.selected.some(x => x !== id && x !== state.origin) && askIfFar('start', id)) return;
  $('originDialog').close();
  if (id !== state.origin) setOrigin(id);
}
function chooseEnd(id) {
  if (!state.origin) { $('originDialog').close(); return openPlan({ end: id, loop: !id }); } // an end alone is no trip yet
  if (id === state.origin) id = '';
  if (id && id !== state.end && askIfFar('end', id)) return;
  $('originDialog').close();
  if (id !== state.end) setEnd(id);
}
function tripNear(id) {
  const pool = core.nearbyIds(id);
  return { states: [...new Set([id, ...pool].map(x => areaOf(POIS[x])))], selected: pool.length <= 8 ? [id, ...pool] // few enough to visit them all
    : core.autoSelect({ origin: id, pool, safetyWeight: state.safetyWeight, mixPct: state.mixPct, flexPct: state.flexPct }) };
}
function startNear(id) {
  keepRoute();
  Object.assign(state, tripNear(id), FRESH, { group: core.continentOf(POIS[id]), preset: '', end: '' });
  setOrigin(id);
  fitRoute();
}
function originRows(list, line) {
  const now = PICKS[picker.kind].value();
  return `<ul>${list.map(p => `<li><button type="button" data-origin="${p.id}"${p.id === now ? ' aria-current="true"' : ''}><b>${esc(nameOf(p))}</b><small>${esc([p.id === now && t(PICKS[picker.kind].now), line(p)].filter(Boolean).join(' / '))}</small>${mark(p)}</button></li>`).join('')}</ul>`;
}
// ===================================================================== ready-made trips: near the start, the best, then by continent, country and state
const tourTrips = new Map();
// The trip as it comes out at the hours a day the traveller drives, from where it begins by itself.
function tourTrip(x) {
  const p = draft.prefs, key = [x.id, p.idealHours, p.limitHours, p.departHour, p.startDate, p.originPlay, p.keepCar].join();
  if (!tourTrips.has(key)) tourTrips.set(key, easyTour(x, x.origin, x.end));
  return tourTrips.get(key);
}
const wholeTour = (x, origin, end, perDay) => core.wholeTrip({ ...tripOpts(), ...draft.prefs, origin, end, reverse: false, voyage: null }, x.stops, perDay);
// The days suggested leave time to look around: a new place a day on a short route, two on a long one.
const easyTour = (x, origin, end) => wholeTour(x, origin, end, x.stops.length <= 8 ? 1 : 2);
const tourName = x => !x.names ? shortName(x.preset) : state.lang.startsWith('zh') ? content(x.names[0]) : x.names[LANG_COL[state.lang]];
const tourMiles = trip => trip.days.reduce((s, d) => s + d.miles, 0);
const tourDays = trip => Math.min(trip.days.length, mostDays(tourMiles(trip)));
const tourLands = x => [...new Set(x.stops.map(id => core.countryOf(POIS[id])))];
const tourAreas = (x, land) => [...new Set(x.stops.filter(id => core.countryOf(POIS[id]) === land).map(id => areaOf(POIS[id])))];
const tourAway = (x, id, stops = x.stops) => Math.min(...stops.map(s => core.straightMiles(POIS[id], POIS[s])));
// What is near is what the car gets to: Seoul is not near Beijing.
const tourNear = (x, id) => tourAway(x, id, x.stops.filter(s => core.seaLegType(id, s) !== 'flight'));
function tourRow(x) {
  const trip = tourTrip(x), legs = trip.days.flatMap(d => d.legs), by = kind => legs.filter(l => l.sea === kind).length;
  const facts = [x.months && t('tourSeason', { m: monthsText(x.months) }), t('placesN', { n: x.stops.length }), distText(tourMiles(trip), x.origin), t('tourDrive', { h: hoursText(Math.round(trip.days.reduce((s, d) => s + d.driveHours, 0))) }),
    by('flight') && t('tourFlights', { n: by('flight') }), by('ferry') && t('tourFerries', { n: by('ferry') })];
  return `<li><button type="button" data-tour="${x.id}"${x.id === draft.tour ? ' aria-current="true"' : ''}><b>${esc(tourName(x))}</b><span class="rank">${esc(t('tourAbout', { days: daysText(trip.days.length) }))}</span>
    <small>${esc(x.see.map(id => nameOf(POIS[id])).join(listSep()))}</small><small>${dots(...facts)}</small></button></li>`;
}
// Why these months, where that comes from, and whether the dates chosen fall in them.
function tourNote(x) {
  if (!x.months) return '';
  const months = new Set(), from = draft.prefs.startDate;
  if (from) for (let i = 0; i < draft.days; i++) months.add(new Date(Date.parse(from) + i * 864e5).getUTCMonth() + 1);
  const off = [...months].filter(m => !x.months.includes(m));
  return `<div class="tour-note"><p><b>${esc(t('tourSeason', { m: monthsText(x.months) }))}</b> ${esc(x.why.map(w => t(`why_${w}`)).join(' '))}${x.driver ? ` ${esc(t('tourDriver'))}` : ''}</p>
    ${off.length ? `<p class="off">${esc(t('tourOff', { m: monthsText(off) }))}</p>` : ''}
    ${x.note ? `<p>${esc(state.lang.startsWith('zh') ? content(x.note[0]) : x.note[1])} ${outLink(x.note[3], x.note[2])}</p>` : ''}
    <p class="hint">${esc(t('tourFrom'))} ${x.sources.map(([name, url]) => `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(name)}</a>`).join(listSep())}</p></div>`;
}
function renderTours(q) {
  const { group, land, area } = picker, rows = list => `<ul class="tours">${list.map(tourRow).join('')}</ul>`, part = (title, list) => list.length ? `<h3>${esc(title)}</h3>${rows(list)}` : '';
  if (q) {
    const words = x => fold([tourName(x), toSimplified(tourName(x)), x.names?.join(' ') || x.preset.label].join(' '));
    const found = core.TOURS.filter(x => words(x).includes(q) || x.stops.some(id => haystack.get(id).includes(q) || areaWords.get(areaOf(POIS[id])).includes(q)));
    $('originBody').innerHTML = found.length ? rows(found) : `<p class="empty">${esc(t('noResults', { q: picker.q.trim() }))}</p>`;
    return;
  }
  $('originRegions').innerHTML = ['TOP', ...GROUPS.filter(g => g !== 'ALL')].map(g => `<button type="button" data-region="${g}" aria-pressed="${g === group}">${esc(t(g === 'TOP' ? 'tourTab' : 'reg' + g))}</button>`).join('');
  if (group === 'TOP') {
    const from = draft.origin, near = !from ? [] : core.TOURS.map(x => [tourNear(x, from), x]).filter(([mi]) => mi <= FAR_MILES)
      .sort((a, b) => a[0] - b[0] || a[1].stops.length - b[1].stops.length).slice(0, 4).map(([, x]) => x);
    $('originBody').innerHTML = (draft.tour ? `<button type="button" class="wide none" data-tour="">${esc(t('tourNone'))}</button>` : '') +
      part(from ? t('tourNear', { name: nameOf(POIS[from]) }) : '', near) + part(t('tourTop'), core.TOURS.filter(x => x.top && !near.includes(x)).sort((a, b) => a.top - b.top));
    return;
  }
  const here = core.TOURS.filter(x => core.continentOf(POIS[x.origin]) === group), inLand = land ? here.filter(x => tourLands(x).includes(land)) : here;
  // Only countries and states with a route are offered, each with how many run through it.
  const choice = (id, label, all, now, keys, name) => {
    const n = {};
    for (const k of keys) n[k] = (n[k] || 0) + 1;
    const list = Object.keys(n).map(k => [name(k), k]).sort((a, b) => byName(a[0], b[0]));
    return list.length < 2 ? '' : `<select id="${id}" aria-label="${esc(t(label))}"><option value="">${esc(t(all))}</option>${list.map(([text, k]) => `<option value="${k}"${k === now ? ' selected' : ''}>${esc(`${text} (${n[k]})`)}</option>`).join('')}</select>`;
  };
  const by = here.length < 2 ? '' : choice('tourLand', 'tourLand', 'tourLands', land, here.flatMap(tourLands), countryName) +
    (land && inLand.length > 1 ? choice('tourArea', 'tourArea', 'tourAreas', area, inLand.flatMap(x => tourAreas(x, land)), stateName) : '');
  // The routes that keep most to the state or country asked for come first, those only passing through last.
  const share = x => x.stops.filter(id => area ? areaOf(POIS[id]) === area : core.countryOf(POIS[id]) === land).length / x.stops.length;
  const list = area ? inLand.filter(x => tourAreas(x, land).includes(area)) : inLand, sections = {};
  for (const x of land ? [...list].sort((a, b) => share(b) - share(a)) : list) (sections[tourLands(x).length > 1 ? '' : tourLands(x)[0]] ||= []).push(x);
  const mixedFirst = land ? 1 : -1;
  $('originBody').innerHTML = (by ? `<div class="tour-by">${by}</div>` : '') + Object.entries(sections).map(([code, xs]) => [code, xs, code ? countryName(code) : t('tourMixed')])
    .sort((a, b) => (!a[0] - !b[0]) * mixedFirst || b[1].length - a[1].length || byName(a[2], b[2])).map(([, xs, title]) => part(title, xs)).join('');
}
// A route brings its own start, end and days. A loop may begin at any of its stops, so a start on it stays.
function chooseTour(id) {
  const x = core.tour(id);
  if (!x) return setDraft({ tour: '' });
  const [origin, end] = !x.end ? [x.stops.includes(draft.origin) ? draft.origin : x.origin, ''] : draft.origin === x.end ? [x.end, x.origin] : [x.origin, x.end];
  setDraft({ tour: id, origin, end, loop: !end, via: '', days: tourDays(easyTour(x, origin, end)) });
}

function renderOrigin() {
  const { kind, group, area, far } = picker, pick = PICKS[kind], q = fold(picker.q.trim()), now = pick.value();
  $('originSearch').hidden = !!far;
  const tours = kind === 'planTour', air = kind === 'air', hops = kind === 'hops', ferries = kind === 'ferries', search = t(ferries ? 'ferrySearch' : tours ? 'tourSearch' : air ? 'airSearch' : hops ? 'hopSearch' : 'originSearch');
  $('originSearch').placeholder = search;
  $('originSearch').setAttribute('aria-label', search);
  $('originRegions').hidden = !!(far || q || area && !tours);
  $('originBack').hidden = !far && (!area || !!q) || tours;
  $('originTitle').textContent = tours ? t(pick.title) : far ? t('farTitle', { name: nameOf(POIS[far]) }) : area && !q ? stateName(area) : t(pick.title);
  const wait = air ? waiting('cards') : tours || hops || ferries ? waiting('routes') : '';
  if (wait) { $('originBody').innerHTML = wait; return; }
  if (tours) return renderTours(q);
  if (air) return renderAir(q);
  if (hops) return renderHops(q);
  if (ferries) return renderFerries(q);
  if (far) {
    const stops = kind === 'start' ? tripNear(far).selected : [];
    const near = kind === 'end' ? `<button type="button" class="wide primary" data-far="near">${esc(t('farAlong'))}</button>`
      : stops.length < 3 ? '' : `<button type="button" class="wide primary" data-far="near">${esc(t('farNearby', { n: stops.length }))}</button>
      <p class="hint">${dots(...stops.map(id => nameOf(POIS[id])))}</p>`;
    $('originBody').innerHTML = `<p>${esc(t('farText', { d: distText(nearestStop(far)) }))}</p>${near}
      <button type="button" class="wide" data-far="keep">${esc(t(pick.keep))}</button>`;
    return;
  }
  if (q) {
    const found = findPlaces(q);
    $('originBody').innerHTML = found.length ? originRows(found, placeLine) : `<p class="empty">${esc(t('noResults', { q: picker.q.trim() }))}</p>`;
    return;
  }
  const inGroup = {};
  core.poisInStates(statesOfGroup(group)).forEach(p => (inGroup[areaOf(p)] ||= []).push(p));
  if (area) {
    const latin = p => nameOf(p) === p.latinName ? '' : p.latinName;
    $('originBody').innerHTML = [['city', 'typeCity'], ['park', 'typePark'], ['port', 'typePort']].map(([type, label]) => {
      const list = (type === 'port' ? PORTS.filter(p => isShown(p) && areaOf(p) === area) : inGroup[area].filter(p => p.type === type)).sort((a, b) => byName(nameOf(a), nameOf(b)));
      return list.length ? `<h3>${esc(t(label))}</h3>${originRows(list, latin)}` : '';
    }).join('');
    return;
  }
  $('originRegions').innerHTML = GROUPS.filter(g => g !== 'ALL').map(g => `<button type="button" data-region="${g}" aria-pressed="${g === group}">${esc(t('reg' + g))}</button>`).join('');
  const sections = {};
  Object.keys(inGroup).forEach(s => {
    const iso = core.countryOf(inGroup[s][0]);
    (sections[group !== 'NA' && !inGroup[s][0].area ? '' : iso === 'US' ? t('area' + STATES[s].area) : countryName(iso)] ||= []).push(s);
  });
  const rank = title => ['areaW', 'areaM', 'areaS', 'areaN'].findIndex(k => t(k) === title) + 1 || (title ? 9 : 0);
  // Regions keep the order of the file, which goes across the country; the country with the most places comes first.
  const regions = Object.keys(STATES), inOrder = s => inGroup[s][0].area ? regions.indexOf(s) : 0;
  const size = title => sections[title].reduce((n, s) => n + inGroup[s].length, 0);
  const tile = s => {
    const list = inGroup[s], only = list.length === 1 && list[0], here = now && s === areaOf(POIS[now]);
    return `<button type="button" ${only ? `data-origin="${only.id}"` : `data-area="${s}"`}${here ? ' aria-current="true"' : ''}><b>${esc(stateName(s))}</b><small>${esc(only ? nameOf(only) : t('placesN', { n: list.length }))}</small></button>`;
  };
  const isStart = pick.title === 'originTitle';
  const quick = isStart ? state.recent.filter(id => POIS[id]) : !pickerStart() ? [] : core.nearbyIds(pickerStart()).filter(id => POIS[id].type === 'city').slice(0, 8);
  $('originBody').innerHTML = (kind === 'planOrigin' && !now ? `<button type="button" class="wide" data-ideas>${esc(t('tourIdea'))}</button>` : '') + (pick.none ? `<button type="button" class="wide none" data-origin=""${now ? '' : ' aria-current="true"'}>${esc(t(pick.none))}</button>` : '') +
    (quick.length ? `<h3>${esc(t(isStart ? 'recentStarts' : 'nearStart'))}</h3><div class="chips small">${quick.map(id => `<button type="button" data-origin="${id}">${esc(nameOf(POIS[id]))}</button>`).join('')}</div>` : '') +
    Object.keys(sections).sort((a, b) => rank(a) - rank(b) || size(b) - size(a)).map(title =>
      `${title ? `<h3>${esc(title)}</h3>` : ''}<div class="tiles">${sections[title].sort((a, b) => inOrder(a) - inOrder(b) || byName(stateName(a), stateName(b))).map(tile).join('')}</div>`).join('');
}

// ===================================================================== plan by days and distance
const daysText = n => new Intl.NumberFormat(locale(), { style: 'unit', unit: 'day', unitDisplay: 'long' }).format(n);
const WIDEST_LOOP = 1000, WIDEST_LINE = 400; // miles: as far as the planner looks by itself
const MOST_LOOP = 3000, MOST_LINE = 2000; // miles: as far as the range slider goes
const roundUp = mi => Math.ceil(mi / 25) * 25;
// Days a trip may last: a month for any trip, and more once its drive is long enough to fill them (total miles -> most days).
const DAY_TIERS = [[7000, 90], [5000, 60], [3000, 45], [0, 30]];
const MOST_DAYS = DAY_TIERS[0][1], BASE_DAYS = DAY_TIERS[DAY_TIERS.length - 1][1];
const mostDays = mi => DAY_TIERS.find(([least]) => mi >= least)[1];
const rangeText = (loop, mi, id) => loop ? t('planDrive', { d: distText(mi, id), h: hoursText(mi / core.crowMph(id)) }) : t('planLine', { d: distText(mi, id) });
// The numbers beside the sliders, which follow a finger at once even while the plan waits.
function prefLabels(prefs) {
  const mix = t('mixValue', { p: 100 - prefs.mixPct, c: prefs.mixPct });
  for (const el of $('planMore').querySelectorAll('[data-pref]')) el[el.type === 'checkbox' ? 'checked' : 'value'] = prefs[el.dataset.pref];
  for (const [id, text] of [['planIdealOut', hoursText(prefs.idealHours)], ['planLimitOut', hoursText(prefs.limitHours)], ['planMixOut', mix], ['planSafetyOut', `${prefs.safetyWeight}%`], ['planDepartOut', timeText(prefs.departHour)]]) $(id).textContent = text;
  return mix;
}
// ===================================================================== other routes for the same start and days
// The routes tried for one set of wishes, kept because planning a long trip eight times over takes a moment. A few at a
// time, so the page stays quick to the touch meanwhile.
const waysKnown = new Map(), WAYS_KEPT = 12;
const wishKey = ({ way, avoid, selectedIds, reverse, ...wishes }) => JSON.stringify(wishes);
function findWays(opts, first, box, done) {
  const key = wishKey(opts), known = waysKnown.get(key), job = box.job = (box.job || 0) + 1;
  if (known) return done(known);
  const left = core.waysFor(opts), tried = [];
  const step = () => {
    if (box.job !== job) return;
    if (!tried.length) tried.push([0, first || core.planTrip({ ...opts, way: 0 })]);
    else {
      const way = left.shift(), found = core.planTrip({ ...opts, way, avoid: tried[0][1].stops });
      if (found.route.length > 1 && opts.days <= mostDays(tourMiles(found))) tried.push([way, found]);
    }
    if (left.length) return void setTimeout(step);
    waysKnown.set(key, tried);
    if (waysKnown.size > WAYS_KEPT) waysKnown.delete(waysKnown.keys().next().value);
    done(tried);
  };
  setTimeout(step);
}
const wayName = (plan, opts) => t(`way${Math.round(core.heading(plan, opts.origin, opts.end) / 45) % 8}`);
// A small picture of the route, the start as the larger dot, so the routes can be told apart at a glance.
function wayShape(plan, opts) {
  const home = POIS[opts.origin], k = Math.cos(home.lat * Math.PI / 180);
  const at = id => [(((POIS[id].lon - home.lon + 540) % 360 + 360) % 360 - 180) * k, home.lat - POIS[id].lat];
  const all = plan.route.map(at), lo = [0, 1].map(i => Math.min(...all.map(p => p[i]))), hi = [0, 1].map(i => Math.max(...all.map(p => p[i])));
  const size = 48, pad = 5, by = (size - 2 * pad) / Math.max(hi[0] - lo[0], hi[1] - lo[1], 0.1);
  const put = id => at(id).map((v, i) => (size / 2 + (v - (lo[i] + hi[i]) / 2) * by).toFixed(1));
  const pts = plan.route.map(put), [x, y] = pts[0];
  return `<svg viewBox="0 0 ${size} ${size}" aria-hidden="true"><path d="M${pts.map(p => p.join(' ')).join('L')}"/>${pts.slice(1).map(([cx, cy]) => `<circle cx="${cx}" cy="${cy}" r="1.9"/>`).join('')}<circle class="home" cx="${x}" cy="${y}" r="3.6"/></svg>`;
}
// The three places that tell a route from the others, in the order it reaches them.
function wayPlaces(plan, list, opts) {
  const home = POIS[opts.origin], stops = [...new Set(plan.route)].filter(id => id !== opts.origin && id !== opts.end && !isPort(POIS[id]));
  const others = id => list.filter(([, p]) => p !== plan && p.route.includes(id)).length;
  const best = [...stops].sort((a, b) => others(a) - others(b) || (POIS[a].minor ? 1 : 0) - (POIS[b].minor ? 1 : 0) || core.straightMiles(home, POIS[b]) - core.straightMiles(home, POIS[a])).slice(0, 3);
  return stops.filter(id => best.includes(id)).map(id => nameOf(POIS[id])).join(listSep());
}
// Fills `box` with the routes to choose from, the one for `opts.way` marked. `first` is the trip without a side, if it is known already.
function showWays(box, opts, first, bare) {
  if (!core.waysFor(opts).length) { box.job = (box.job || 0) + 1; box.innerHTML = ''; return; }
  if (!waysKnown.has(wishKey(opts))) {
    if (box.firstElementChild?.matches('ul')) box.setAttribute('aria-busy', 'true'); // the last ones stay, faded, so nothing jumps
    else box.innerHTML = `<p class="hint" role="status">${esc(t('waysLooking'))}</p>`;
  }
  findWays(opts, first, box, tried => {
    const list = core.otherWays(opts, tried, opts.way), title = t('waysTitle', { days: daysText(opts.days), n: list.length });
    box.removeAttribute('aria-busy');
    if (list.length < 2) { box.innerHTML = bare ? `<p class="hint">${esc(t('waysNone'))}</p>` : ''; return; }
    box.innerHTML = `<ul class="ways" aria-label="${esc(title)}">${bare ? '' : `<li class="ways-title"><h3>${esc(title)}</h3></li>`}${list.map(([way, p]) => {
      const sum = key => p.days.reduce((s, d) => s + d[key], 0);
      return `<li><button type="button" data-way="${way}" aria-pressed="${way === (opts.way || 0)}">${wayShape(p, opts)}<b>${esc(wayName(p, opts))}</b><span>${esc(wayPlaces(p, list, opts))}</span>
        <small>${[distText(sum('miles'), opts.origin), t('tourDrive', { h: hoursText(Math.round(sum('driveHours'))) }), t('waysLongest', { h: hoursText(Math.max(...p.days.map(d => d.driveHours))) })].map(x => `<i>${esc(x)}</i>`).join('')}</small></button></li>`;
    }).join('')}</ul>`;
  });
}

const PLAN_PREFS = ['idealHours', 'limitHours', 'mixPct', 'safetyWeight', 'travel', 'startDate', 'departHour', 'originPlay', 'keepCar'];
// The first visit starts here with three questions; everything else waits behind the advanced button.
function openPlan(change = {}) {
  Object.assign(draft, { origin: state.origin, end: state.end, loop: !state.end, via: '', tour: state.planned && !('origin' in change || 'end' in change) ? state.tour : '', days: Math.min(MOST_DAYS, state.tripDays || (plan.route.length > 1 ? plan.days.length : 5)), radius: state.radius, detour: state.detour, rangeSet: state.rangeSet, way: state.planned && !('origin' in change || 'end' in change) ? state.way : 0, more: false,
    prefs: Object.fromEntries(PLAN_PREFS.map(k => [k, state[k]])), tipped: false }, change);
  renderPlan();
  $('planDialog').showModal();
  $('planTitle').focus();
}
function setDraft(change) {
  $('originDialog').close();
  Object.assign(draft, { way: 0 }, change);
  if (draft.end === draft.origin) draft.end = '';
  if (draft.via === draft.origin || draft.via === draft.end) draft.via = '';
  const x = core.tour(draft.tour);
  if (x && [draft.origin, draft.end].some(id => id && tourAway(x, id) > FAR_MILES)) draft.tour = ''; // a start in another part of the world is another trip
  if (draft.via && draft.origin) draft.radius = Math.max(draft.radius, roundUp(core.straightMiles(POIS[draft.origin], POIS[draft.via])));
  renderPlan();
  $('planDialog').querySelector(`[data-field=${{ tour: 'planTour', origin: 'planOrigin', end: 'planEnd', via: 'planVia' }[Object.keys(change)[0]]}]`)?.focus();
}
function renderTour() {
  const tour = core.tour(draft.tour);
  $('planTour').innerHTML = `<button type="button" class="field" data-field="planTour"><span>${esc(t('tour'))}</span><b>${esc(tour ? tourName(tour) : t('tourPick'))}</b></button>${tour ? tourNote(tour) : ''}`;
}
function renderPlan() {
  const { origin, end, via, loop, days, prefs, first } = draft, tour = core.tour(draft.tour), miles = usesMiles(origin), d = mi => distText(mi, origin);
  press('#planShape button', 'shape', loop ? 'loop' : 'oneway');
  const row = (field, label, id, none) => `<button type="button" class="field${id || none !== 'planPick' ? '' : ' unset'}" data-field="${field}"><span>${esc(t(label))}</span><b>${esc(id ? nameOf(POIS[id]) : t(none))}</b></button>`;
  renderTour();
  $('planPlaces').innerHTML = row('planOrigin', 'originLabel', origin, 'planPick') + row('planEnd', 'endLabel', loop ? '' : end, loop ? 'endLoop' : 'planPick');
  $('planMust').innerHTML = row('planVia', 'planVia', via, 'planAny');
  $('planTitle').textContent = t(first ? 'planWelcome' : 'planOpen');
  $('planHello').hidden = $('planLook').hidden = $('planLang').hidden = !first;
  $('planLang').value = state.lang;

  const start = loop ? draft.radius : draft.detour, ready = origin && (loop || end);
  const wishes = { ...tripOpts(), ...prefs, origin, end: loop ? '' : end, via, days, radius: start, widest: draft.rangeSet ? 0 : loop ? WIDEST_LOOP : WIDEST_LINE,
    only: tour?.stops, voyage: !tour && voyageFits(origin) ? voyageOf() : null, way: draft.way };
  const r = draft.result = !ready || !HERE.has('routes') ? null : core.planTrip(wishes);
  if (draft.way && r && (r.route.length < 2 || tour || wishes.voyage)) { draft.way = 0; return renderPlan(); } // nothing on that side any more
  // More than a month only once the drive is long enough. A change that shortens it brings the days down with it.
  const total = r ? r.days.reduce((s, x) => s + x.miles, 0) : 0, fitted = !!r && r.route.length > 1 && r.minDays <= days;
  let cap = fitted ? mostDays(total) : Math.max(BASE_DAYS, days);
  if (r && r.minDays > days) cap = Math.min(MOST_DAYS, Math.max(cap, mostDays(total), r.minDays));
  if (fitted && days > cap) { draft.days = cap; return renderPlan(); }
  Object.assign($('planDaysSlider'), { max: cap, value: days });
  $('planDaysOut').textContent = daysText(days);
  const tiers = DAY_TIERS.slice(0, -1).reverse(), up = tiers.find(([, most]) => most > cap);
  $('planDaysCap').textContent = !fitted ? t('planCapRule', { base: daysText(BASE_DAYS), ...Object.fromEntries(tiers.flatMap(([mi, most], i) => [['abc'[i], d(mi)], ['xyz'[i], daysText(most)]])) })
    : up ? t('planCapNext', { d: d(total), days: daysText(cap), next: d(up[0]), more: daysText(up[1]) }) : t('planCapTop', { d: d(total), days: daysText(cap) });
  // The slider moves in round numbers of the unit the traveller reads.
  const range = $('planRadiusSlider'), unit = miles ? 1 : 1.609344, step = miles ? 25 : 50, value = r ? r.radius : start;
  const least = loop ? via && origin ? roundUp(core.straightMiles(POIS[origin], POIS[via])) : 50 : 25, most = loop ? Math.max(MOST_LOOP, least + 500) : MOST_LINE;
  const snap = mi => Math.round(mi * unit / step) * step;
  Object.assign(range, { step, min: snap(least), max: snap(most) });
  range.value = snap(value);
  range.parentNode.hidden = !!tour; // its stops are the route's
  $('planRadiusLabel').textContent = t(loop ? 'planRadius' : 'planDetour');
  $('planRadiusOut').textContent = rangeText(loop, value, origin);

  const mix = prefLabels(prefs);
  // Once, when a first route shows: the hours at the wheel, hotels or an RV, and cities or parks are behind this button.
  const tip = !!r && r.route.length > 1 && !state.moreTip && !draft.more;
  $('planMoreTip').hidden = !tip;
  if (tip) { $('planMoreTip').textContent = t('planMoreTip', { more: t('planMore') }); draft.tipped = true; }
  $('planMoreBtn').setAttribute('aria-expanded', draft.more);
  $('planMore').hidden = !draft.more;
  $('planMoreNow').textContent = t('planMoreNow', { h: hoursText(prefs.idealHours), mix, r: tour ? t('tourOnly') : t(loop ? 'planWithin' : 'planOffLine', { d: d(value) }) });
  $('planMore').querySelector('[type=date]').min = today();
  press('#planTravel button', 'travel', prefs.travel);

  const say = html => { $('planSummary').innerHTML = html; };
  const use = !!r && r.route.length > 1 && r.minDays <= days;
  const same = use && state.origin === origin && String(r.route) === String(plan.route) && r.days.length === plan.days.length;
  $('planApply').disabled = !use;
  $('planReplaces').hidden = !use || first || plan.route.length < 2;
  $('planReplaces').textContent = t(same ? 'planSame' : 'planReplaces');
  $('planPreview').innerHTML = '';
  $('planLimitNote').hidden = prefs.limitHours <= Math.max(9, prefs.idealHours);
  if (use) showWays($('planWays'), wishes, draft.way ? null : r); else { $('planWays').job = 0; $('planWays').innerHTML = ''; }
  if (!r) return say(ready ? waiting('routes') : esc(t(origin ? 'planPickEnd' : 'planPickStart')));
  if (r.minDays > days) {
    return say(`${esc(t('planLong', { days: daysText(r.minDays) }))} ${r.minDays <= MOST_DAYS ? `<button type="button" class="link" data-days="${r.minDays}">${esc(t('planUseDays', { days: daysText(r.minDays) }))}</button>` : ''}`);
  }
  if (!use) return say(esc(t('planNone')));
  const sum = k => r.days.reduce((s, x) => s + x[k], 0), ids = new Set(r.route.filter(id => !isPort(POIS[id]) || id === origin || id === end));
  say(`<b>${esc(t('planSum', { days: daysText(r.days.length), n: ids.size, h: hoursText(sum('driveHours')), d: d(sum('miles')) }))}</b>`);
  const far = loop && [...ids].map(id => [core.straightMiles(POIS[origin], POIS[id]), id]).sort((a, b) => b[0] - a[0])[0];
  // Days too few for the whole of a ready-made route say how many it takes; the planner has kept the stops that fit best.
  const left = tour ? tour.stops.filter(id => !r.route.includes(id)).length : 0, whole = left ? tourDays(wholeTour(tour, origin, loop ? '' : end)) : 0;
  const short = r.days.length < days && !tour, note = left ? t('tourShort', { days: daysText(days), n: tour.stops.length - left, all: tour.stops.length, more: daysText(whole) })
    : tour ? (r.days.length < days ? t('tourFull', { days: daysText(r.days.length) }) : '') : short ? t(draft.rangeSet ? 'planShort' : 'planShortAll', { days: daysText(r.days.length) })
    : r.radius > start ? t('planWidened', { days: daysText(days), d: d(r.radius) }) : '';
  $('planPreview').innerHTML = `${note ? `<p>${esc(note)}${short && draft.rangeSet ? ` <button type="button" class="link" data-auto>${esc(t('planAuto'))}</button>` : ''}${whole > days ? ` <button type="button" class="link" data-days="${whole}">${esc(t('planUseDays', { days: daysText(whole) }))}</button>` : ''}</p>` : ''}
    ${far ? `<p class="hint">${esc(t('planFar', { name: nameOf(POIS[far[1]]), d: d(far[0]) }))}</p>` : ''}
    ${r.voyage ? `<p>${esc(t('crInPlan', { name: content(voyageTrip(state.voyage).name), n: r.voyage.nights }))}</p>` : ''}
    <ol>${r.days.map((x, i) => `<li><b>${esc(t('dayN', { n: i + 1 }))}</b><span>${dayParts(x).map(esc).join(` <i>${arrow()}</i> `)}</span></li>`).join('')}</ol>${core.continentOf(POIS[origin]) === 'NA' ? `<p class="hint">${esc(t('planBorder'))}</p>` : ''}`;
}
function applyPlan() {
  if (planTimer) planNow(); // a slider let go of this instant
  if ($('planApply').disabled) return;
  const { origin, end, via, loop, days, radius, detour, rangeSet, result } = draft, before = `${plan.route} ${plan.days.length}`;
  keepRoute();
  if (origin !== state.origin) rememberStart(origin);
  Object.assign(state, FRESH, draft.prefs, { origin, end: loop ? '' : end, via, tripDays: days, radius, detour, rangeSet, preset: '', planned: true, way: draft.way, tour: draft.tour, voyage: !draft.tour && voyageFits(origin) ? state.voyage : null });
  takePlan(result);
  $('planDialog').close();
  renderPrefs();
  tripChanged({ fit: true });
  showTab('trip');
  if (isPhone()) openSheet(true); // the new days are what was asked for
  toast(t(before === `${plan.route} ${plan.days.length}` ? 'toastPlanSame' : 'toastPlanned', { days: daysText(plan.days.length) }));
}

function takePlan(r) {
  Object.assign(state, { selected: [state.origin, ...r.stops], reverse: !!r.reverse, group: core.continentOf(POIS[state.origin]), states: [...new Set(r.route.map(id => areaOf(POIS[id])))] });
}
// Stops the planner picked are picked again when a preference changes, for the same number of days.
const wishesNow = () => ({ ...tripOpts(), safetyWeight: state.safetyWeight, mixPct: state.mixPct, via: state.via, radius: state.end ? state.detour : state.radius,
  widest: state.rangeSet ? 0 : state.end ? WIDEST_LINE : WIDEST_LOOP, only: core.tour(state.tour)?.stops, way: state.way });
function repick() {
  const r = core.planTrip(wishesNow());
  if (r.route.length > 1) takePlan(r); // nothing close enough: keep the stops and let the days grow
}
// Another route in place of the planned one, straight onto the map. None of them is lost, so the earlier routes need not keep each.
function chooseWay(way) {
  state.way = way;
  repick();
  tripChanged({ fit: true });
  toast(t('waysChanged', { way: wayName({ stops: tripStops().filter(id => id !== state.origin && id !== state.end) }, state) }));
  waysBox.querySelector(`[data-way="${way}"]`)?.focus();
}
// Longer or shorter days must show on the map. Stops chosen by hand stay, so there the number of days follows the hours.
function hoursChanged() {
  if (state.planned) repick(); else state.tripDays = 0;
  tripChanged();
}
function hoursSettled() {
  fitRoute();
  const sum = k => plan.days.reduce((s, d) => s + d[k], 0);
  toast(t('toastHours', { h: hoursText(state.idealHours), days: daysText(plan.days.length), n: tripStops().length, d: distText(sum('miles')) }));
}

// ===================================================================== recent routes and starting over
// A route is kept when another takes its place. Adding or removing one stop is still the same route.
const KEPT_ROUTES = 20;
const ROUTE_KEYS = ['origin', 'end', 'selected', ...Object.keys(FRESH), 'radius', 'detour', 'rangeSet', ...PLAN_PREFS];
const routeKey = r => [r.origin, r.end, r.tripDays, r.voyage ? `${r.voyage.port}/${r.voyage.trip}/${r.voyage.nights}` : '', ...[...r.selected].sort()].join(' ');
const recentRoutes = () => state.trips.filter(r => routeKey(r) !== routeKey(state)).slice(0, KEPT_ROUTES);
function keepRoute() {
  if (plan.route.length < 2) return;
  const now = { ...Object.fromEntries(ROUTE_KEYS.map(k => [k, state[k]])), days: plan.days.length, stops: tripStops().length, at: Date.now() };
  // one more than is shown, because the route on the map may be among them
  state.trips = [now, ...state.trips.filter(r => routeKey(r) !== routeKey(now))].slice(0, KEPT_ROUTES + 1);
}
function routeTitle(r) {
  const away = id => core.straightMiles(POIS[r.origin], POIS[id]);
  const turn = POIS[r.via] ? r.via : r.end ? '' : [...r.selected].sort((a, b) => away(b) - away(a))[0]; // a loop is known by its farthest stop
  const names = [r.origin, turn, r.end || r.origin].filter(Boolean).map(id => nameOf(POIS[id]));
  return t('recentRow', { route: names.join(` ${arrow()} `), days: daysText(r.days), n: r.stops }) + (r.voyage ? ` · ${t('crMapLabel', { n: r.voyage.nights })}` : '');
}
function renderRecent() {
  const list = recentRoutes(), titles = list.map(routeTitle);
  const when = at => new Intl.DateTimeFormat(locale(), { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(at);
  const twice = s => titles.indexOf(s) !== titles.lastIndexOf(s);
  $('recentSelect').innerHTML = `<option value="">${esc(t('recentRoutes'))}</option>` +
    (titles.map((s, i) => `<option value="${i}">${esc(twice(s) ? `${s} ${when(list[i].at)}` : s)}</option>`).join('') || `<option disabled>${esc(t('recentNone'))}</option>`);
}
function reopenRoute(i) {
  const r = recentRoutes()[i];
  openRoute(r);
  toast(t('toastReopened', { route: routeTitle(r) }));
}
function openRoute(r) {
  keepRoute();
  if (r.origin !== state.origin) rememberStart(r.origin);
  for (const k of ROUTE_KEYS) if (typeof r[k] === typeof DEFAULTS[k]) state[k] = r[k];
  state.voyage = cleanVoyage(r.voyage); // routes kept before there were cruises have none
  if (state.startDate < today()) state.startDate = '';
  Object.assign(state, { preset: '', group: core.continentOf(POIS[r.origin]), states: [...new Set([r.origin, ...r.selected, r.end].filter(Boolean).map(id => areaOf(POIS[id])))] });
  if (state.card) closeCard();
  showTab('trip');
  tripChanged({ fit: true });
}
// Back to a clean map: no stops, filters or map settings. The start, the preferences and the language stay.
function resetMap() {
  const had = plan.route.length > 1, at = POIS[state.origin];
  keepRoute();
  Object.assign(state, FRESH, { selected: at ? [state.origin] : [], end: '', preset: '', group: at ? core.continentOf(at) : state.group, states: [], type: 'all', query: '',
    labelMode: DEFAULTS.labelMode, base: DEFAULTS.base, camps: isRv() });
  $('placeSearch').value = $('flySelect').value = '';
  if (state.card) closeCard();
  showTab('trip');
  engine().setBase();
  tripChanged();
  if (at) engine().setView({ lat: at.lat, lon: at.lon, zoom: 6 }); else fitRoute();
  toast(t(had ? 'toastResetKept' : 'toastReset'));
}

// ===================================================================== panel: preferences
function renderPrefs() {
  const set = (id, value, out, text) => { $(id).value = value; $(out).textContent = text; };
  set('idealSlider', state.idealHours, 'idealOut', hoursText(state.idealHours));
  set('limitSlider', state.limitHours, 'limitOut', hoursText(state.limitHours));
  $('hoursEffect').textContent = t(state.planned ? 'hoursPlanned' : 'hoursByHand', { days: daysText(state.tripDays || plan.days.length) });
  set('safetySlider', state.safetyWeight, 'safetyOut', `${state.safetyWeight}%`);
  set('mixSlider', state.mixPct, 'mixOut', t('mixValue', { p: 100 - state.mixPct, c: state.mixPct }));
  set('flexSlider', state.flexPct, 'flexOut', `${state.flexPct}%`);
  $(state.originPlay ? 'startTourist' : 'startLocal').checked = true;
  $(isRv() ? 'travelRv' : 'travelCar').checked = true;
  $('startDate').min = today();
  $('startDate').value = state.startDate;
  set('departSlider', state.departHour, 'departOut', timeText(state.departHour));
  $('rvSetup').hidden = !isRv();
  $('rvLenLabel').textContent = t(state.rvType === 'trailer' ? 'trailerLength' : 'rvLength');
  set('rvLenSlider', state.rvFt, 'rvLenOut', lengthText(state.rvFt));
  press('#rvType button', 'rv', state.rvType);
  press('#colorMode button', 'color', state.colorMode);
  $('uniQs').checked = state.uniQs;
  $('uniUs').checked = state.uniUs;
  $('cruise').checked = state.cruise;
  $('currency').value = state.currency;
  press('#distUnit button', 'dist', usesMiles() ? 'mi' : 'km');
  press('#useUnit button', 'use', useUnit());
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
// Many sources are named in Chinese. Who does not read it gets the site's address instead, except Japanese titles in Japanese.
const pageName = ({ url, title }) => inChinese() || !/[\u3400-\u9fff]/.test(title) || state.lang === 'ja' && /[\u3040-\u30ff]/.test(title) ? content(title) : new URL(url).host.replace(/^www\./, '');
// Entries added after the original catalogue carry their sources and the day they were checked.
function sourceHtml(x) {
  if (!x.sources?.length) return '';
  const day = new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(x.checked));
  const links = x.sources.map(s => `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(pageName(s))}</a>`).join('<i class="sep"></i>');
  return `<small class="src">${esc(t('sources'))}: ${links} (${esc(t('checkedOn', { d: day }))})</small>`;
}
const zoneTip = z => `${esc(t(z.advice ? 'advice' : 'hotels'))}: ${esc(content(z.advice || z.hotels))}`;
function factsHtml(x) {
  return `<h3>${esc(t('hours'))}</h3><p>${esc(content(x.hours))}</p>
    <div class="cut"><h3>${esc(t('cutoff'))}</h3><p>${esc(content(x.cutoff))}</p></div>
    <h3>${esc(t('booking'))}</h3><p>${esc(content(x.reserve))}</p>
    <p><a href="${esc(x.resUrl)}" target="_blank" rel="noopener">${esc(t(x.media ? 'mediaSite' : 'officialSite'))}</a></p>`;
}
// A foreign licence is worth something different in every country of East Asia.
function licenceHtml(p) {
  const n = LICENCE_NOTES[core.countryOf(p)];
  if (!n) return '';
  const s = n.text[LANG_COL[state.lang]];
  return `<h3>${esc(t('licence'))}</h3><p>${esc(content(s))}</p><p>${outLink(n.url, content(n.site))}</p>`;
}
// ===================================================================== emergency numbers
// The country's numbers, then whatever the stop's state, province or city adds, and the lines travellers' own countries keep open.
const SOS = DATA.SOS;
const telLink = (tel, show) => `<a href="tel:${esc(tel)}">${esc(show || tel)}</a>`;
// Whose consular line comes first is a guess from the language; all are listed.
const HOME = { 'zh-TW': ['TW', 'HK', 'MO'], 'zh-CN': ['CN', 'HK', 'MO', 'SG', 'MY', 'TW'], en: ['US', 'GB', 'CA', 'AU', 'NZ', 'IE', 'SG'], ko: ['KR'], ja: ['JP'], 'fr-FR': ['FR', 'BE', 'CH', 'CA'], 'es-MX': ['MX', 'ES', 'AR', 'CO'], 'pt-BR': ['PT'], ar: ['AE'] };
// The stop's city and its state or province, each named: US states and Canadian provinces in the app's language, others in Chinese or Latin letters.
function sosFor(p) {
  const code = core.countryAt(p), key = SOS.at[p.id], r = SOS.regions[key], st = key?.startsWith('US-') ? key.slice(3) : key;
  const regionName = r && (STATES[st] ? STATES[st].names[LANG_IDS.indexOf(state.lang)] : state.lang.startsWith('zh') ? content(r.name.zh) : r.name.latin);
  return { code, here: SOS.countries[code], local: [SOS.cities[p.id] && { ...SOS.cities[p.id], label: nameOf(p) }, r && { ...r, label: regionName }].filter(Boolean) };
}
const homeLines = () => { const first = HOME[state.lang] || []; return [...SOS.consular].sort((a, b) => (first.indexOf(a.for) + 1 || 99) - (first.indexOf(b.for) + 1 || 99)); };
// The names of these offices are in Chinese or English; the country in the reader's language tells whose they are.
const homeName = x => /^(zh|en)/.test(state.lang) ? content(x.name) : `${countryName(x.for)} ${content(x.name)}`;
function sosNumbers(e) {
  return [e.all && [e.all, t('sosAllShort')], ...[['police', 'sosPolice'], ['ambulance', 'sosAmbulance'], ['fire', 'sosFire']].filter(([k]) => e[k] && e[k] !== e.all).map(([k, label]) => [e[k], t(label)])].filter(Boolean);
}
function sosHtml(p) {
  const { code, here, local } = sosFor(p), e = RULES[code]?.emergency;
  if (!e) return '';
  const nums = sosNumbers(e), local_ = local.flatMap(x => x.lines || []), known = new Set(local_.map(x => x.tel));
  const lines = [...local_, ...(here?.lines || []).filter(x => !known.has(x.tel))];
  const road = (h, name) => `<p><b>${esc(t('sosRoadIn', { name }))}</b><br>${esc(content(h.how))}<br>${esc(content(h.cost))}</p>`;
  // The names say what each line is for, in Chinese or English; other languages get the kind of line above it.
  const row = x => `<li>${x.kind && !/^(zh|en)/.test(state.lang) ? `<span>${esc(t(`sosKind_${x.kind}`))}</span> ` : ''}<b>${esc(x.for ? homeName(x) : content(x.name))}</b> ${telLink(x.tel, content(x.show || ''))}${x.note ? `<small>${esc(content(x.note))}</small>` : ''}</li>`;
  const cited = [...local, here].filter(Boolean).flatMap(x => [...(x.lines || []), ...(x.highway ? [x.highway, { url: x.highway.url2, title: x.highway.title2 }] : [])]).filter(x => x.url);
  const home = homeLines();
  return `<div class="guide sos"><details data-section="sos"${openSections.has('sos') ? ' open' : ''}><summary>${esc(t('sosTitle'))}<small>${esc(nums.map(([n]) => n).join(' / '))}</small></summary>
    <p class="sos-nums">${nums.map(([n, label]) => `<a href="tel:${esc(n)}"><b>${esc(n)}</b><small>${esc(label)}</small></a>`).join('')}</p>
    ${local.filter(x => x.highway).map(x => road(x.highway, x.label)).join('')}${here?.highway ? road(here.highway, landName(code)) : ''}
    ${lines.length ? `<p><b>${esc(t('sosLines'))}</b></p><ul class="sos-lines">${lines.map(row).join('')}</ul>` : ''}
    ${here?.tips?.length ? `<ul class="lines">${here.tips.map(x => `<li>${esc(content(x))}</li>`).join('')}</ul>` : ''}
    <p class="hint">${esc(t('sosNote'))}</p>${sourceHtml({ checked: SOS.checked, sources: [...new Map(cited.map(x => [x.url, { title: x.title, url: x.url }])).values()] })}
    <details class="home"><summary>${esc(t('sosHome'))}</summary><ul class="sos-lines">${home.map(row).join('')}</ul>${sourceHtml({ checked: SOS.checked, sources: home.map(x => ({ title: x.title, url: x.url })) })}</details>
  </details></div>`;
}
// The driving rules of the country, folded away under one line.
function landHtml(p) {
  const code = core.countryAt(p), c = RULES[code];
  return c ? `<div class="guide"><details><summary>${esc(t('drvIn', { name: landName(code) }))}<small>${dots(t(c.side === 'L' ? 'sideL' : 'sideR'), c.emergency.all || c.emergency.police)}</small></summary>${rulesHtml(code)}</details></div>` : '';
}
const onOsm = () => plan.days.some(d => d.legs.some(l => l.way ? l.way.some(x => x.road && x.miles > 60) : !l.sea && core.roadBetween(l.from, l.to))); // the trip drives on roads whose data need a credit
const OSM = '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>';
// Added places were located with OpenStreetMap, whose licence asks for a credit.
const noteHtml = (added, texts = 'contentNote') => `<p class="hint">${esc(`${[texts].flat().map(x => t(x)).join(' ')} ${t('refNote')}`.trim())}${added ? `<br>${esc(t('placeData'))} ${OSM}` : ''}</p>`;
const cardHead = (title, sub) => `<header><div><h2 id="cardTitle">${esc(title)}</h2><p class="sub">${sub}</p></div><button type="button" class="x" data-card="close" aria-label="${esc(t('close'))}">×</button></header>`;

// ===================================================================== park guides and campgrounds
const { GUIDES, US_CAMPS } = DATA;
const campsOf = id => GUIDES[id]?.camps?.length ? GUIDES[id].camps : US_CAMPS.parks[id] || [];
const hasPark = id => id in GUIDES || campsOf(id).length > 0;
// Guide names read "中文名 English name". Other interface languages get the English part.
const guideName = s => state.lang.startsWith('zh') ? content(s) : s.match(new RegExp(`[A-Za-zÀ-ž][^${CJK}]*$`))?.[0] || content(s);
const oneDecimal = n => new Intl.NumberFormat(locale(), { maximumFractionDigits: 1 }).format(n);
// Limits are rounded down, never up: a vehicle has to fit.
function lengthText(ft, m) {
  const metres = m || Math.floor(ft * 3.048) / 10, feet = ft || Math.floor(m / 0.3048);
  return `${oneDecimal(metres)} m (${feet} ft)`;
}
const awayText = w => state.lang.startsWith('zh') ? content(w.distance_text) : `${w.distance_m} m (${Math.round(w.distance_m / 0.9144)} yd)`;
const dayText = d => new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(d));
const outLink = (url, text) => `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(apart(text))}</a>`;
// In mainland China the links open Amap, which expects the shifted positions used on Chinese maps.
const inChina = o => core.isInMainlandChina(o.lat, o.lon);
function amapLink(from, to, mode) {
  const at = o => { const { lat, lng } = core.wgs84ToGcj02(o.lat, o.lon); return `${lng.toFixed(6)},${lat.toFixed(6)}`; };
  return `https://uri.amap.com/navigation?${from ? `from=${at(from)}&` : ''}to=${at(to)}&mode=${mode}`;
}
// an unconfirmed pin must not become a navigation target, so those are searched by name
// Google gives no driving directions in South Korea yet (the press expects it in early 2027), so those links open KakaoMap.
const nearestTo = o => STOPS.reduce((a, p) => { const d = core.straightMiles(o, p); return d < a.d ? { p, d } : a; }, { d: Infinity }).p;
const inKorea = o => o.lat > 33 && o.lat < 38.7 && o.lon > 124.5 && o.lon < 132 && core.countryOf(nearestTo(o)) === 'KR';
const kakaoAt = (o, i = 0) => `${encodeURIComponent((o.name || String(i + 1)).replace(/[,/]/g, ' '))},${o.lat},${o.lon}`;
const directions = o => outLink(!o.approx && inChina(o) ? amapLink(null, o, 'car') : !o.approx && inKorea(o) ? `https://map.kakao.com/link/to/${kakaoAt(o)}` : `https://www.google.com/maps/dir/?api=1&destination=${o.approx ? encodeURIComponent(o.approx) : `${o.lat},${o.lon}`}`, t('directions'));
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

// ---------------------------------------------------------------- roads inside a park: best way in, best drive, what is closed
const ROADS = DATA.PARK_ROADS;
const utcToday = () => Date.parse(today());
// These parks publish their road status as an open map layer and edit it themselves. Read only when someone looks at the park.
const NPS_LAYERS = 'https://services1.arcgis.com/fBc8EJBxQRMcHlei/arcgis/rest/services/';
const LIVE_ROADS = {
  yose: { layer: 'YOSE_TRANS_Road_Incidents/FeatureServer/0', where: "vehicle_impact='all-lanes-closed'", name: p => (p.road_names || '').replace(/[[\]']/g, ''), note: p => p.description },
  dv: { layer: 'DEVA_Trans_Road_Status_WebsiteView_ln/FeatureServer/0', where: "RoadStatus='Closed'", name: p => p.RoadName, note: p => p.Notes },
  grandteton: { layer: 'GRTE_MajorRoadStatus_(PublicView)/FeatureServer/0', where: 'CurrentStatus>=3', name: p => p.RDNAME, note: p => p.NOTES || p.SEASDESC },
  rainier: { layer: 'MORA_Road_Status_v/FeatureServer/2', where: "Road_Status LIKE 'Closed%'", name: p => p.Name, note: p => p.Comments },
  jt: { layer: 'JOTR_Rd_Closures_2026/FeatureServer/0', where: "RDSTATUS='Closed'", name: p => [p.RDNAME, p.SUFFIX].filter(Boolean).join(' '), note: () => '' },
  denali: { layer: 'DENA_Park_Road_Segments/FeatureServer/0', where: "public_='closed'", name: p => p.name, note: () => '' }
};
const LIVE_MINUTES = 15, LIVE_DAYS = 2; // how long a reading is kept, and how far ahead it still says something
const live = {}; // park id -> { at, edited, roads: [{ name, note, lines }] }, or { at, failed: true }
let roadsVersion = 0;
async function loadLive(id) {
  const src = LIVE_ROADS[id];
  if (!src || live[id] && Date.now() - live[id].at < LIVE_MINUTES * 6e4) return;
  live[id] = { ...live[id], at: Date.now() };
  const get = url => fetch(url, { signal: AbortSignal.timeout(15000) }).then(r => r.json());
  try {
    const url = NPS_LAYERS + src.layer;
    const [info, found] = await Promise.all([get(`${url}?f=json`),
      get(`${url}/query?where=${encodeURIComponent(src.where)}&outFields=*&outSR=4326&geometryPrecision=5&maxAllowableOffset=0.0002&f=geojson`)]);
    const roads = {};
    for (const { properties: p, geometry: g } of found.features) {
      const name = String(src.name(p) || '').trim();
      if (!name || !g) continue;
      const road = roads[name] ||= { name, note: String(src.note(p) || '').trim(), lines: [] };
      (g.type === 'LineString' ? [g.coordinates] : g.coordinates).forEach(l => road.lines.push(l.map(([lon, lat]) => [lat, lon])));
    }
    live[id] = { at: Date.now(), edited: info.editingInfo?.dataLastEditDate || info.editingInfo?.lastEditDate, roads: Object.values(roads) };
  } catch {
    live[id] = { at: Date.now(), failed: true };
  }
  roadsVersion++;
  engine().refreshMicro();
  if (state.card?.id === id) renderCard();
}
// The day to judge a park's roads by: the day the trip gets there, the first day of the trip, or today.
function parkDay(id) {
  if (!state.startDate) return utcToday();
  const i = plan.days.findIndex(d => d.legs.some(l => l.to === id && l.part === l.parts) || d.legs[0]?.from === id);
  return i < 0 ? Date.parse(state.startDate) : plan.clock.days[i].day;
}
const plainName = s => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
// Every road worth naming on that day. A reading from the park itself replaces the usual dates for the roads it covers.
function parkRoads(id, day = parkDay(id)) {
  const now = live[id]?.roads && day - utcToday() <= LIVE_DAYS * 864e5 ? live[id].roads : null;
  const named = new Set();
  const usual = (ROADS.parks[id]?.roads || []).map(r => {
    const span = core.roadSpan(r, day), match = now && r.live ? now.filter(x => r.live.some(n => plainName(x.name).includes(plainName(n)))) : [];
    match.forEach(x => named.add(x));
    return { ...r, span, shut: now && r.live ? match.length > 0 : span.shut, note: match[0]?.note, lines: match.length ? match.flatMap(x => x.lines) : (r.line || []).map(core.decodeLine) };
  });
  const extra = (now || []).filter(x => !named.has(x)).map(x => ({ ...x, kind: 'shut', shut: true, extra: true }));
  return [...usual, ...extra].sort((a, b) => b.shut - a.shut || (a.kind === 'limited') - (b.kind === 'limited'));
}
const roadDay = (ms, year) => new Intl.DateTimeFormat(locale(), { month: 'short', day: 'numeric', year: year ? 'numeric' : undefined, timeZone: 'UTC' }).format(ms);
const roadState = r => `<em class="st ${r.shut ? r.kind : 'open'}">${esc(t(!r.shut ? 'stOpen' : r.kind === 'limited' ? 'stLimited' : 'stShut'))}</em>`;
function roadFacts(r) {
  if (r.extra) return r.note ? `<span lang="en">${esc(r.note)}</span>` : '';
  const s = r.span.allYear ? t('spanAll') : r.span.from ? t(r.guess ? 'spanGuess' : r.fixed ? 'spanFixed' : 'spanUsual', { a: roadDay(r.span.from, r.year), b: roadDay(r.span.to, r.year) }) : '';
  return `${r.stretch ? `<span>${esc(content(r.stretch))}</span>` : ''}${s ? `<span>${esc(r.open ? t('spanOpen') : t(r.kind === 'limited' ? 'whenLimited' : 'whenShut', { s }))}</span>` : ''}
    <span>${esc(content(r.how))}</span>${r.note ? `<span class="dim" lang="en">${esc(r.note)}</span>` : ''}${unreadNote(r)}<span>${outLink(r.url, t('moreInfo'))}</span>`;
}
const midPoint = lines => { const l = [...lines].sort((a, b) => b.length - a.length)[0]; return l?.[l.length >> 1]; };
function roadsHtml(id) {
  const g = ROADS.parks[id];
  if (!g) return '';
  const day = parkDay(id), roads = parkRoads(id, day), spot = (list, name) => list.find(x => x.name === name), park = GUIDES[id];
  const small = roads.filter(r => r.extra).length > 8; // a long list from the park is kept to names
  const row = r => `<li>${midPoint(r.lines) ? goTo({ lat: midPoint(r.lines)[0], lon: midPoint(r.lines)[1] }, r.extra ? r.name : guideName(r.name)) : `<b>${esc(r.extra ? r.name : guideName(r.name))}</b>`} ${roadState(r)}${small && r.extra && !r.note ? '' : roadFacts(r)}</li>`;
  let html = '';
  if (g.gate) html += `<h4>${esc(t('bestGate'))}</h4><p>${goTo(spot(park.entrances, g.gate.name), guideName(g.gate.name))}<br>${esc(content(g.gate.why))}${g.gate.avoid ? `<br>${esc(content(g.gate.avoid))}` : ''}</p><p>${unreadNote(g.gate)} ${outLink(g.gate.url, t('moreInfo'))}</p>`;
  if (g.drive) html += `<h4>${esc(t('bestDrive'))}</h4><p><b>${esc(guideName(g.drive.name))}</b><br>${esc(content(g.drive.note))}</p>
    ${roads.some(r => r.shut && r.kind === 'shut' && r.lines.some(l => g.drive.line.some(d => core.sharesRoad(core.decodeLine(d), l)))) ? `<p class="cut">${esc(t('driveShut'))}</p>` : ''}<ol class="drive">${g.drive.stops.map(n => `<li>${goTo(spot(park.viewpoints, n), guideName(n))}</li>`).join('')}</ol>
    <p>${unreadNote(g.drive)}<button type="button" class="link" data-card="drive">${esc(t('viewDrive'))}</button><i class="sep"></i>${outLink(g.drive.url, t('moreInfo'))}</p>`;
  const l = live[id], recent = day - utcToday() <= LIVE_DAYS * 864e5;
  html += `<h4>${esc(t('roadsOn', { d: roadDay(day) }))}</h4>${state.startDate ? '' : `<p><button type="button" class="link" data-card="date">${esc(t('clockSet'))}</button></p>`}`;
  if (recent && l?.roads) html += `<p class="hint">${outLink(NPS_LAYERS + LIVE_ROADS[id].layer, t('liveRoads', { d: roadDay(l.edited) }))}${l.roads.length ? '' : `<br>${esc(t('liveNone'))}`}</p>`;
  else if (recent && l?.failed) html += `<p class="hint">${esc(t('liveFail'))}</p>`;
  html += roads.length ? `<ul>${roads.map(row).join('')}</ul>` : `<p>${esc(t('noRoads'))}</p>`;
  return section('roads', 0, html);
}
// Lines drawn inside a park at street zooms, from the bottom up: restricted roads, the recommended drive, roads closed that day.
function parkLines(parks) {
  return parks.flatMap(id => {
    const g = ROADS.parks[id];
    if (!g) return [];
    const drive = (g.drive?.line || []).map(l => ({ kind: 'drive', pts: core.decodeLine(l), popup: `<div class="zone-pop"><b>${esc(guideName(g.drive.name))}</b><span>${esc(content(g.drive.note))}</span></div>` }));
    const shut = parkRoads(id).filter(r => r.shut).flatMap(r => r.lines.map(pts => ({ kind: r.kind, pts, popup: roadPopup(r) })));
    return [...shut.filter(l => l.kind === 'limited'), ...drive, ...shut.filter(l => l.kind === 'shut')];
  });
}
// Mountain roads that are shut for part of the year, on a drive: the way taken instead and how much longer it is, that there is none,
// or, on a trip without a date, when the road is shut.
function winterNotes(l, day) {
  if (l.sea || l.part > 1) return [];
  const roads = core.WINTER.roads, more = l.round && listText([l.round.miles >= 3 && distText(l.round.miles, l.from), l.round.hours >= 0.17 && hoursText(l.round.hours)].filter(Boolean));
  const note = (i, key, bad, words) => {
    const r = roads[i], span = core.roadSpan(r, day), s = t('spanFixed', span.allYear ? { a: roadDay(Date.parse(`2027-${r.from}`)), b: roadDay(Date.parse(`2027-${r.to}`)) } : { a: roadDay(span.from), b: roadDay(span.to) });
    return { bad, url: r.url, text: t(key, { road: guideName(r.name), s, ...words }) };
  };
  if (l.blocked) return l.blocked.map(i => note(i, 'tipLeg', true));
  if (l.round) return l.round.shut.map(i => note(i, more ? 'legRound' : 'legRoundSame', false, { more }));
  return state.startDate ? [] : l.over.filter(i => !roads[i].year).map(i => note(i, 'legSeason'));
}
const shutHtml = list => list.map(x => `<li class="tip${x.bad ? ' bad' : ''}">${esc(x.text)} ${outLink(x.url, t('airSource'))}</li>`).join('');
const listText = names => new Intl.ListFormat(locale(), { type: 'conjunction' }).format(names);
const roadPopup = r => `<div class="zone-pop"><b>${esc(r.extra ? r.name : guideName(r.name))}</b> ${roadState(r)}${roadFacts(r)}</div>`;
// Drawing order and look of those lines. Routes keep to the blue-violet range and red is left to safety zones, so closures are dark with a broken white centre.
const PARK_LINE = {
  drive: [{ color: '#ffffff', weight: 8, opacity: 0.95 }, { color: '#4f46e5', weight: 4.5, opacity: 0.95 }],
  shut: [{ color: '#ffffff', weight: 9, opacity: 0.95 }, { color: '#15181d', weight: 6, opacity: 1 }, { color: '#ffffff', weight: 2, opacity: 1, dash: [7, 8] }],
  limited: [{ color: '#ffffff', weight: 7, opacity: 0.95 }, { color: '#5b6470', weight: 4, opacity: 1 }]
};

const openSections = new Set(['access', 'roads', 'wildlife', ...(state.travel === 'rv' ? ['rules', 'camps'] : [])]);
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
    html += roadsHtml(id);
    html += section('wildlife', g.wildlife.length, rows(g.wildlife, w => `<b>${esc(content(w.name))}${w.distance_m ? ` <em>${esc(t('keepAway', { d: awayText(w) }))}</em>` : ''}</b><span>${esc(content(w.note))}</span>`));
    if (g.hazards.length) html += section('hazards', g.hazards.length, rows(g.hazards, h => `<b>${esc(content(h.name))}</b><span>${esc(content(h.note))}</span>`));
    html += section('entrances', g.entrances.length, rows(g.entrances, e => goTo(e, guideName(e.name)) + entranceFacts(e)));
    html += section('viewpoints', g.viewpoints.length, rows(g.viewpoints, v => `${goTo(v, guideName(v.name))}<span>${esc(content(v.note))}</span>${viewFacts(v)}`));
  }
  if (camps.length) html += section('camps', camps.length, rows(camps, c => goTo(c, guideName(c.name)) + campHtml(c)) + (US_CAMPS.parks[id] === all ? sourceHtml({ checked: US_CAMPS.checked, sources: [{ title: US_CAMPS.source, url: US_CAMPS.url }] }) + `<p class="hint">${esc(t('campSource'))}</p>` : ''));
  return `${html}</div>${g ? sourceHtml(g) : ''}${g?.access && !POIS[id].estimated && (!DATA.CHECKS.stops[id] || DATA.CHECKS.stops[id].open) ? `<p class="hint">${esc(t('olderData'))}</p>` : ''}`;
}

// ---------------------------------------------------------------- leaving the car outside a city
const { TRANSIT } = DATA;
// Live timetables are left to the map services.
function rideLink(from, to) {
  const at = o => `${o.lat},${o.lon}`;
  const url = inChina(to) ? amapLink(from, to, 'bus') : `https://www.google.com/maps/dir/?api=1${from ? `&origin=${at(from)}` : ''}&destination=${at(to)}&travelmode=transit`;
  return outLink(url, t('rideGo', { site: t(inChina(to) ? 'amap' : 'gmap') }));
}
const lotFacts = (x, id) => `<span>${esc(content(x.ride))}</span>${x.cost ? `<span>${esc(content(x.cost))}</span>` : ''}
  <b class="${x.overnight === true ? '' : 'dim'}">${esc(t(x.overnight === true ? 'lotNight' : x.overnight === false ? 'lotNoNight' : 'lotNightUnknown'))}</b>${x.tall ? `<b>${esc(content(x.tall))}</b>` : ''}${x.near ? `<span class="dim">${esc(t('lotNear'))}</span>` : ''}
  <span class="acts">${directions(x)}${rideLink(x, POIS[id])}${outLink(x.url, t('details'))}</span>`;
function transitHtml(id) {
  const p = POIS[id], r = TRANSIT.cities[id];
  if (p.type !== 'city') return '';
  if (!r) return `<h3>${esc(t('rideOnly'))}</h3><p>${rideLink(null, p)}</p>`;
  const line = (key, text, url) => text ? `<p class="gap"><b>${esc(t(key))}</b><br>${esc(content(text))}${url ? ` ${outLink(url, t('details'))}` : ''}</p>` : '';
  return `<div class="row-between"><h3>${esc(t('ride'))}</h3><button type="button" class="link" data-card="lots">${esc(t('showPlace'))}</button></div>
    <p>${esc(content(r.verdict))}</p><ul class="lots">${r.park.map(x => `<li>${goTo(x, content(x.name))}${lotFacts(x, id)}</li>`).join('')}</ul>
    ${line('rideTicket', r.ticket, r.ticketUrl)}${line('rideLast', r.last, r.lastUrl)}
    ${r.trips?.length ? `<p class="gap"><b>${esc(t('rideTrips'))}</b></p><ul class="lines">${r.trips.map(x => `<li>${outLink(x.url, sightName({ name: x.to }))} ${esc(content(x.by))}</li>`).join('')}</ul>` : ''}
    ${sourceHtml({ checked: TRANSIT.checked, sources: r.sources })}`;
}

// ---------------------------------------------------------------- entrance fees and annual passes
const { PASSES } = DATA;
function passHtml(id) {
  const p = PASSES.stops[id];
  if (!p) return '';
  const lines = [p.car && t('feeCar', { n: p.car }), p.person && t('feePerson', { n: p.person }), p.own && t('ownPass', { n: p.own }), p.nonresident && t('feeForeign', { n: p.nonresident })].filter(Boolean);
  const others = (p.passes || []).map(k => PASSES.passes[k]);
  return `<h3>${esc(t('passes'))}</h3>${p.atb ? `<p><b class="atb ${p.atb}">${esc(t('atb_' + p.atb))}</b></p>` : ''}
    ${lines.length ? `<ul class="lines">${lines.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}${p.note ? `<p>${esc(content(p.note))}</p>` : ''}
    ${others.length ? `<ul class="passes">${others.map(o => `<li><b>${outLink(o.url, content(o.name))}</b><span>${esc(content(o.price))}</span><span>${esc(content(o.covers))}</span>${unreadNote(o)}</li>`).join('')}</ul>` : ''}
    ${p.atb === 'yes' ? `<p class="hint">${esc(t('passCovers'))}</p>` : ''}${unreadNote(p)}${sourceHtml({ checked: PASSES.checked, sources: [{ title: p.title || t('officialSite'), url: p.url }, ...(p.more || []).map(url => ({ title: new URL(url).hostname.replace(/^www\./, ''), url }))] })}`;
}
// Adds up what one car would pay on this trip, and sets it against the price of the pass.
function passDeal() {
  const seen = new Set(), parks = [...order.keys()].map(id => [id, PASSES.stops[id]]).filter(([id, p]) => {
    if (p?.atb !== 'yes' || !(p.car || p.person) || seen.has(p.park || id)) return false; // Sequoia and Kings Canyon share one fee
    return seen.add(p.park || id);
  }).map(([, p]) => p);
  if (parks.length < 2) return '';
  const people = state.costs.people, sum = parks.reduce((s, p) => s + (p.car || p.person * people), 0), extra = parks.filter(p => p.nonresident).length;
  const { resident, nonresident, year, url } = PASSES.atb;
  const verdict = d => t(d >= 0 ? 'passSaves' : 'passCosts', { n: Math.abs(d) });
  return `<section class="deal"><h2>${esc(t('passDeal'))}</h2><p>${esc(t('passSum', { n: parks.length, s: sum, w: people }))}</p>
    <ul class="lines"><li>${esc(t('passHome', { p: resident, v: verdict(sum - resident) }))}</li><li>${esc(t('passAway', { p: nonresident, v: verdict(sum + extra * 100 * people - nonresident) }))}</li></ul>
    ${extra ? `<p>${esc(t('passForeign', { n: extra, w: people }))}</p>` : ''}<p class="hint">${esc(t('passYear', { y: year }))} ${outLink(url, t('officialSite'))}</p></section>`;
}

// ===================================================================== prices in the traveller's own money
// Card texts keep the price as it was published; the approximate amount is added behind it when a card is drawn.
// Rates come once a day from ExchangeRate-API, asked for only after a currency has been chosen, and are kept for the next visit.
const RATES = 'sjrt01_rates';
let rates = null, ratesAsked = 0, ratesFailed = false;
const readRates = x => x?.rates?.USD === 1 && x.time_last_update_unix > 0 ? { at: x.time_last_update_unix * 1e3, next: x.time_next_update_unix * 1e3 || 0, rates: x.rates } : null;
try { rates = JSON.parse(store.get(RATES)); if (!(rates?.rates?.USD === 1 && rates.at > 0)) rates = null; } catch { /* unreadable rates: ask again */ }
async function loadRates() {
  if (!state.currency || rates && Date.now() < rates.next || Date.now() - ratesAsked < 6e4) return;
  ratesAsked = Date.now();
  try {
    const r = await fetch('https://open.er-api.com/v6/latest/USD', { signal: AbortSignal.timeout(15000) }), fresh = r.ok && readRates(await r.json());
    if (fresh) store.set(RATES, JSON.stringify(rates = fresh));
  } catch { /* offline or refused: the last known rates stay, with their date */ }
  ratesFailed = !rates;
  pricesChanged();
}
// Three figures are as exact as a daily rate deserves. Signs name the country, so that $ is never in doubt.
const moneyFormat = new Map();
function moneyText(n, c = state.currency) {
  if (!moneyFormat.has(c)) moneyFormat.set(c, new Intl.NumberFormat('en', { style: 'currency', currency: c, maximumSignificantDigits: 3 }));
  return moneyFormat.get(c).formatToParts(n).map(p => p.type === 'currency' && p.value === '$' ? 'US$' : p.value).join('');
}
function inOwnMoney({ code, low, high }) {
  const from = rates?.rates[code], to = rates?.rates[state.currency];
  if (!(from > 0 && to > 0) || code === state.currency) return '';
  const a = moneyText(low / from * to), b = moneyText(high / from * to);
  return `≈ ${a === b ? a : `${a}–${b.replace(/^[^\d]+/, '')}`}`;
}
// Adds the amounts to every text inside an element; returns how many prices in other currencies it holds.
function addPrices(root, local) {
  const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: n => n.parentElement.closest('.src, a, button, select') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT }), found = [];
  while (texts.nextNode()) {
    const prices = /\d/.test(texts.currentNode.data) ? core.findPrices(texts.currentNode.data, local).filter(x => x.code !== state.currency) : [];
    if (prices.length) found.push([texts.currentNode, prices]);
  }
  for (const [node, prices] of found) {
    for (const p of prices.reverse()) {
      const own = state.currency && inOwnMoney(p);
      if (!own) continue;
      const el = document.createElement('span');
      el.className = 'fx';
      el.textContent = ` ${own}`;
      node.splitText(p.end).before(el);
    }
  }
  return found.length;
}
// The same for the small windows on the map, which are given as text. Their money is that of the nearest stop.
function pricedPopup(html, lat, lon) {
  if (!state.currency || !rates) return html;
  const box = document.createElement('template');
  box.innerHTML = `<div>${html}</div>`;
  addPrices(box.content.firstChild, core.currencyOf(nearestTo({ lat, lon })));
  return box.content.firstChild.innerHTML;
}
let currencyList = '';
function currencyOptions() {
  let names;
  try { names = new Intl.DisplayNames([locale()], { type: 'currency' }); } catch { /* codes alone will do */ }
  return `<option value="">${esc(t('fxOff'))}</option>` + CURRENCIES.map(c => `<option value="${c}">${c} ${esc(names?.of(c) || '')}</option>`).join('');
}
const rateNote = () => !state.currency ? '' : rates
  ? `${esc(t('fxRate', { d: new Intl.DateTimeFormat(locale(), { dateStyle: 'medium' }).format(rates.at) }))} <a href="https://www.exchangerate-api.com" target="_blank" rel="noopener">Rates By Exchange Rate API</a>`
  : esc(t(ratesFailed ? 'fxFail' : 'fxWait'));
// A card with foreign prices offers the choice where the prices are.
function cardPrices(body, id) {
  if (!addPrices(body, core.currencyOf(POIS[id]))) return;
  const row = document.createElement('div');
  row.className = 'fx-row';
  row.innerHTML = `<label><span>${esc(t('fxLabel'))}</span><select data-currency>${currencyList}</select></label>${state.currency ? `<p>${rateNote()}</p>` : ''}`;
  row.querySelector('select').value = state.currency;
  const first = body.querySelector(':scope > h3');
  first ? first.before(row) : body.prepend(row);
}
function chooseCurrency(code) {
  state.currency = code;
  save();
  loadRates();
  pricesChanged();
}
function pricesChanged() {
  $('currency').value = state.currency;
  $('currencyNote').innerHTML = rateNote();
  const choosing = document.activeElement?.closest('#card, #costs')?.id;
  renderTrip();
  renderCard();
  if (choosing) $(choosing).querySelector('[data-currency]')?.focus({ preventScroll: true });
}

// ===================================================================== driving rules by country
const RULES = DATA.DRIVING.countries;
const landName = code => code === 'HK' ? nameOf(POIS.hongkong) : code === 'MO' ? nameOf(POIS.macau) : countryName(code);
const landMoney = code => core.currencyOf(code === 'MO' ? POIS.macau : { id: '', state: code === 'US' ? 'US' : `X-${code}` });
const bloodText = n => n ? `${n}% (${+(n * 10).toFixed(2)} g/L)` : t('alcNone');
function sosText(e) {
  if (e.all) return t('sosAll', { n: e.all });
  const by = [['police', 'sosPolice'], ['ambulance', 'sosAmbulance'], ['fire', 'sosFire']].filter(([k]) => e[k]);
  return by.map(([k, label]) => `${t(label)} ${e[k]}`).join(' / ');
}
const tollKind = (c, k) => t(k === 'electronic' && c.toll.kinds.includes('booths') ? 'toll_partly' : `toll_${k}`);
// A charge that is decided or announced but not in force yet. Left out for a trip that ends before it starts.
function tollPlanned(c) {
  const { kind, from } = c.toll.planned || {};
  if (!kind || state.startDate && plan.clock.days.length && plan.clock.days.at(-1).day < Date.parse(from)) return '';
  return t('tollPlanned', { d: dayText(from), what: t(`toll_${kind}`) });
}
const sosShort = c => c.emergency.all || sosText(c.emergency);
// The facts of one country: [label, text, link]. Numbers and kinds read in every language; the longer notes are in Chinese.
function ruleRows(code) {
  const c = RULES[code], a = c.alcohol, v = c.speed, plus = (x, note) => [x, note && content(note)].filter(Boolean).join(state.lang.startsWith('zh') || state.lang === 'ja' ? '。' : '. ');
  const speeds = [['town', 'spdTown'], ['road', 'spdRoad'], ['motorway', 'spdMotorway']].filter(([k]) => v[k]).map(([k, label]) => `${t(label)} ${v[k]}`).join(' / ');
  return [
    ['warn', c.warn && `${t(`warn_${c.warn.level}`)} (${dayText(c.warn.updated)})`, c.warn && [c.warn.url, 'GOV.UK']],
    ['sos', sosText(c.emergency)],
    ['side', t(c.side === 'L' ? 'sideL' : 'sideR')],
    ['alc', plus(a.limit === null ? t('alcUnknown') : bloodText(a.limit) + (a.novice === null || a.novice === a.limit ? '' : ` / ${t('alcNovice')} ${bloodText(a.novice)}`), a.note)],
    ['spd', plus(speeds && `${speeds} ${v.unit}`, v.note)],
    ['toll', plus([...c.toll.kinds.map(k => tollKind(c, k)), tollPlanned(c)].filter(Boolean).join(' / '), c.toll.text), c.toll.url && [c.toll.url, content(c.toll.site)]],
    ...c.rules.map(x => ['drvFine', content(x.text), [x.url, t('details')]])
  ].filter(([, text]) => text);
}
function rulesHtml(code) {
  const rows = ruleRows(code), one = ([, text, link]) => `${esc(text)}${link ? ` ${outLink(link[0], link[1])}` : ''}`, fines = rows.filter(([k]) => k === 'drvFine'), n = LICENCE_NOTES[code];
  return rows.filter(([k]) => k !== 'drvFine').map(x => `<p><b>${esc(t(x[0]))}</b><br>${one(x)}</p>`).join('') +
    (fines.length ? `<p><b>${esc(t('drvFine'))}</b></p><ul class="lines">${fines.map(x => `<li>${one(x)}</li>`).join('')}</ul>` : '') +
    (n ? `<p><b>${esc(t('licence'))}</b><br>${esc(content(n.text[LANG_COL[state.lang]]))} ${outLink(n.url, content(n.site))}</p>` : '') +
    sourceHtml({ checked: DATA.DRIVING.checked, sources: RULES[code].sources });
}
// The countries of this trip in driving order, and what changes at every border. A country without a stop is only passed.
const MANY_LANDS = 5;
let landsFor = null, landsKnown = null;
function tripLands() {
  if (landsFor === plan) return landsKnown;
  const order = [], borders = new Map(), stops = new Set(plan.route.map(id => core.countryAt(POIS[id])));
  let at = plan.route.length ? core.countryAt(POIS[plan.route[0]]) : '';
  if (at) order.push(at);
  for (const d of plan.days) for (const l of d.legs) {
    if (l.part > 1) continue;
    for (const code of core.landsBetween(l.from, l.to)) {
      if (code === at) continue;
      const a = RULES[at], b = RULES[code], first = !order.includes(code);
      if (first) order.push(code);
      const news = b ? [a?.side !== b.side && t(b.side === 'L' ? 'sideL' : 'sideR'), ...(first ? [
        ...['vignette', 'electronic'].filter(k => b.toll.kinds.includes(k)).map(k => tollKind(b, k)),
        tollPlanned(b), b.warn?.level !== 'parts' && b.warn && t(`warn_${b.warn.level}`),
        b.alcohol.limit !== null && (a?.alcohol.limit ?? 1) > b.alcohol.limit && `${t('alc')} ${bloodText(b.alcohol.limit)}`,
        (!a || sosShort(a) !== sosShort(b)) && `${t('sos')} ${sosShort(b)}`
      ] : [])].filter(Boolean) : [];
      if (news.length) borders.set(l, [...(borders.get(l) || []), { code, text: t(stops.has(code) ? 'enters' : 'passesBy', { name: landName(code), list: news.join(state.lang.startsWith('zh') || state.lang === 'ja' ? '、' : ', ') }) }]);
      at = code;
    }
  }
  landsFor = plan;
  return landsKnown = { order: order.filter(code => RULES[code]), borders, stops };
}
function landsHtml() {
  const { order, stops } = tripLands();
  if (!order.length || !here('cards')) return '';
  const abroad = order.some(code => !stops.has(code));
  // A long tour would push its first day off the screen, so its list starts closed.
  return `<details id="lands"${order.length > MANY_LANDS ? '' : ' open'}><summary>${esc(t('drv'))}<small>${esc(new Intl.NumberFormat(locale()).format(order.length))}</small></summary><div class="guide">${order.map(code => {
    const c = RULES[code];
    return `<details data-land="${code}"><summary>${esc(landName(code))}<small>${dots(!stops.has(code) && t('onlyPassed'), t(c.side === 'L' ? 'sideL' : 'sideR'), c.emergency.all || c.emergency.police, c.toll.kinds.includes('vignette') && t('tollShort'), c.warn && t('warn'))}</small></summary>${rulesHtml(code)}</details>`;
  }).join('')}</div><p class="hint">${esc([t('drvNote'), t('drvTap'), abroad && t('drvPassNote'), isRv() && t('drvRv')].filter(Boolean).join(' '))}</p></details>`;
}
function openLand(code) {
  const el = document.querySelector(`#lands [data-land="${code}"]`);
  if (!el) return;
  $('lands').open = el.open = true;
  el.scrollIntoView({ block: 'start' });
  el.querySelector('summary').focus({ preventScroll: true });
}

// ===================================================================== what the trip costs
function cleanCosts(c) {
  const amounts = (o, max) => Object.fromEntries(Object.entries(o && typeof o === 'object' ? o : {}).filter(([k, v]) => /^[\w-]{2,60}$/.test(k) && v > 0 && v <= max));
  return { people: Math.min(9, Math.max(1, Math.round(c?.people) || 2)), usHome: c?.usHome === true, noTolls: c?.noTolls === true, litres: amounts(c?.litres, 99), own: amounts(c?.own, 1e6),
    noBeds: c?.noBeds === true, rooms: Math.min(9, Math.max(0, Math.round(c?.rooms) || 0)), level: [0, 1, 2].includes(c?.level) ? c.level : 1, beds: amounts(c?.beds, 1e8), ferries: amounts(c?.ferries, 1e8),
    diesel: Object.fromEntries(['car', 'motor', 'trailer'].filter(k => typeof c?.diesel?.[k] === 'boolean').map(k => [k, c.diesel[k]])) };
}
const GALLON = 3.785411784, MPG = 235.214583; // litres in a US gallon; miles per gallon = this / litres per 100 km
const vehicle = () => isRv() ? state.rvType : 'car';
const bigRvs = () => ['US', 'CA', 'MX'].includes(core.countryOf(POIS[state.origin])); // North American motorhomes are larger and run on petrol
const USUAL = { car: [8, 8], motor: [24, 12], trailer: [20, 13] }; // litres per 100 km: in North America, elsewhere
const litresUsed = () => state.costs.litres[vehicle()] || USUAL[vehicle()][bigRvs() ? 0 : 1];
const onDiesel = () => state.costs.diesel[vehicle()] ?? (isRv() && !bigRvs());
const inGallons = code => code === 'US'; // what the pumps there show
// Each unit of fuel use, and how it turns into litres per 100 km. The same sum leads back.
const USE_UNITS = { kml: ['km/L', n => 100 / n], l100: ['L/100 km', n => n], mpg: ['mpg (US)', n => MPG / n] };
const useUnit = () => state.useUnit || (usesMiles() ? 'mpg' : /^(zh-TW|ja|ko|es|pt|ar)/.test(state.lang) ? 'kml' : 'l100');
const costsNow = () => core.tripCosts(plan, { people: state.costs.people, usHome: state.costs.usHome, litres: litresUsed(), diesel: onDiesel(), own: state.costs.own, tollRoads: !state.costs.noTolls,
  rv: isRv(), dated: !!state.startDate, clock: plan.clock, ferries: state.costs.ferries, beds: state.costs.noBeds ? null : { rooms: state.costs.rooms, level: state.costs.level, own: state.costs.beds } });
const roomsUsed = () => state.costs.rooms || Math.ceil(state.costs.people / 2);
const inOwn = (n, cur) => state.currency && cur !== state.currency && rates?.rates[cur] > 0 && rates.rates[state.currency] > 0 ? n / rates.rates[cur] * rates.rates[state.currency] : null;
function costText(n, cur) {
  const own = inOwn(n, cur);
  return moneyText(n, cur) + (own === null ? '' : ` ≈ ${moneyText(own)}`);
}
// One amount when everything can be brought to one currency, otherwise one per currency.
function totalOf(sums, share = 1) {
  const list = Object.entries(sums).map(([cur, n]) => [cur, n / share]);
  if (!list.length) return '';
  const own = list.map(([cur, n]) => cur === state.currency ? n : inOwn(n, cur));
  return own.every(x => x !== null) ? moneyText(own.reduce((a, b) => a + b, 0)) : list.map(([cur, n]) => moneyText(n, cur)).join(' + ');
}
const sumOf = list => list.reduce((s, x) => (x.cost && !x.unknown && (s[x.cur] = (s[x.cur] || 0) + x.cost), s), {});
const crossingName = x => content(x.names[LANG_COL[state.lang]]);
// The estimate as sections of rows: { key, sum, rows: [{ name, text, note, url, field }] }. A field is a price the traveller
// can set: { is: 'pump' or 'bed', key, value (what they typed), usual, unit, label }.
// The lowest one-way fares we know for this trip's flights.
function knownFares() {
  const seen = plan.days.flatMap(d => d.legs).filter(l => l.sea === 'flight' && l.part === 1).flatMap(l => crossing(l.from, l.to)).filter(f => lowFare(f.key) && !lowFare(f.key).round);
  return seen.length ? t('hopFares', { list: listText([...new Set(seen.map(f => `${f.from}–${f.to} ${farePrice(lowFare(f.key))}`))]) }) : '';
}
function costParts(c) {
  const area = code => landName(code), stop = id => nameOf(POIS[id]), num = (n, d = 2) => new Intl.NumberFormat(locale(), { maximumFractionDigits: d }).format(n);
  const times = n => n > 1 ? ` × ${n}` : '';
  const fuel = c.fuel.map(f => ({ code: f.code, name: area(f.code), text: f.unknown ? t('costNoPrice') : costText(f.cost, f.cur), cur: f.cur, note: [distText(f.miles), !state.costs.own[f.code] && DATA.COSTS.fuel[f.code]?.asOf && t('costPriceOf', { d: monthText(DATA.COSTS.fuel[f.code].asOf) })].filter(Boolean).join(' · '), url: state.costs.own[f.code] ? '' : DATA.COSTS.fuel[f.code]?.url,
    field: { is: 'pump', key: f.code, value: state.costs.own[f.code] ? +(state.costs.own[f.code] * perUnit(f.code)).toPrecision(4) : '', usual: f.unknown ? '' : +(f.cost / f.litres * perUnit(f.code)).toPrecision(3), unit: priceUnit(f.cur, f.code), label: t('costPump') } }));
  const tolls = c.tolls.map(x => {
    const used = x.passes && [...new Set(x.passes)].sort((a, b) => a - b).map(d => (d >= 365 ? t('costYearPass') : t('costDayPass', { n: d })) + times(x.passes.filter(y => y === d).length));
    return { name: x.crossing ? crossingName(x.crossing) + times(x.times) : area(x.code), text: costText(x.cost, x.cur), note: used ? listText(used) : x.km ? t(x.diesel ? 'costDieselKm' : 'costTollKm', { d: distText(x.km / 1.609344) }) : '', url: x.km ? DATA.COSTS.tolls[x.code].url : '' };
  });
  const beds = c.beds.map(b => ({ name: area(b.code), text: b.unknown ? t('costNoPrice') : costText(b.cost, b.cur), note: [t('costNights', { n: num(b.nights) }), !isRv() && b.many > 1 && t('costRoomsOf', { n: b.many })].filter(Boolean).join(' × '),
    url: DATA.LODGING[isRv() ? 'campLinks' : 'links'][b.code] || '', field: { is: 'bed', key: b.key, value: state.costs.beds[b.key] || '', usual: b.unknown ? '' : +(b.cost / b.nights / b.many).toPrecision(3), unit: `${b.cur}/${t('costANight')}`, label: t(isRv() ? 'costPitch' : 'costRoom') } }));
  const rough = c.beds.filter(b => b.rough).map(b => area(b.code));
  const ships = c.ferries.map(x => { const l = FERRIES.lines[x.line]; return { name: ferryName(x.line) + times(x.times), text: x.unknown ? t('costNoPrice') : costText(x.cost, x.cur), note: state.costs.ferries[x.key] ? '' : ferryFare(l), url: shipLink(l.firms.find(f => f.code === l.by) || l.firms[0]),
    field: { is: 'ferry', key: x.key, value: state.costs.ferries[x.key] || '', usual: x.usual ? +x.usual.toPrecision(4) : '', unit: x.cur, label: t('costOneWay') } }; });
  const paid = c.tickets.filter(x => x.cost), free = c.tickets.filter(x => !x.cost && !x.same && !c.tickets.some(y => y.pass && y.stops.includes(x.id)));
  const tickets = paid.map(x => x.pass
    ? { name: x.pass === 'atb' ? 'America the Beautiful' : 'Parks Canada Discovery Pass', text: costText(x.cost, x.cur), note: t('costPassInstead', { n: num(x.stops.length), s: moneyText(x.instead, x.cur) }) }
    : { name: stop(x.id), text: costText(x.cost, x.cur), note: [x.label && content(x.label), x.days > 1 && t('costDays', { n: x.days })].filter(Boolean).join(' · '), url: x.url });
  const left = [state.costs.noBeds && t(isRv() ? 'costPitches' : 'costBeds'), t('costLeftAlways'), plan.voyage && t('crCostLeft'), c.left.sea && [t('costLeftSea', { n: c.left.sea }), knownFares()].filter(Boolean).join(' '), c.left.toll.length && !state.costs.noTolls && t('costLeftToll', { list: listText(c.left.toll.map(area)) }),
    c.left.fuel.length && t('costLeftFuel', { list: listText(c.left.fuel.map(area)) }), c.left.beds.length && t('costLeftBeds', { list: listText(c.left.beds.map(area)) }), c.left.tickets.length && t('costLeftTickets', { list: listText(c.left.tickets.map(stop)) })].filter(Boolean);
  return { left, free: free.length ? t('costFree', { list: listText(free.map(x => stop(x.id))) }) : '',
    parts: [{ key: isRv() ? 'costPitches' : 'costBeds', sum: totalOf(sumOf(c.beds)), rows: beds, hints: [rough.length && t('costRough', { list: listText(rough) }), t(isRv() ? 'costPitchNote' : 'costBedNote')].filter(Boolean) }, { key: 'costFuel', hints: [t('costPumpNote')], sum: totalOf(sumOf(c.fuel)), rows: fuel }, { key: 'costTolls', sum: totalOf(sumOf(c.tolls)), rows: tolls }, { key: 'ferries', hints: [t('costFerryNote')], sum: totalOf(sumOf(c.ferries)), rows: ships }, { key: 'costTickets', sum: totalOf(sumOf(c.tickets)), rows: tickets }].filter(p => p.rows.length) };
}
const monthText = iso => new Intl.DateTimeFormat(locale(), { year: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(iso.slice(0, 7)));
const perUnit = code => inGallons(code) ? GALLON : 1;
const priceUnit = (cur, code) => `${cur}/${inGallons(code) ? 'gal' : 'L'}`;
const fuelDate = () => DATA.COSTS.checked;
const costNotes = c => [t('costNote', { d: dayText(fuelDate()) }), !state.startDate && c.tickets.length && t('costNoDate'), isRv() && t('drvRv')].filter(Boolean).join(' ');
function costOut(c) {
  const { parts, left, free } = costParts(c), total = totalOf(c.sums), mixed = total.includes(' + ');
  return `${parts.map(p => `<h3>${esc(t(p.key))}<b>${esc(p.sum)}</b></h3><ul class="costs">${p.rows.map(r => `<li><span>${esc(r.name)}${r.note ? `<small>${esc(r.note)}</small>` : ''}${r.url ? `<small>${outLink(r.url, t('sources'))}</small>` : ''}</span>${
      r.field ? `<label class="pump"><input type="number" inputmode="decimal" min="0" step="any" data-price="${r.field.is}" data-key="${r.field.key}" value="${r.field.value}" placeholder="${r.field.usual}" aria-label="${esc(`${r.field.label} ${r.name}`)}">${esc(r.field.unit)}</label>` : ''
    }<b>${esc(r.text)}</b></li>`).join('')}</ul>${p.key === 'costTickets' && free ? `<p class="hint">${esc(free)}</p>` : ''}${(p.hints || []).map(x => `<p class="hint">${esc(x)}</p>`).join('')}`).join('')}
    ${total ? `<p class="total"><span>${esc(t('costTotal'))}<small>${state.costs.people > 1 ? esc(t('costEach', { n: totalOf(c.sums, state.costs.people) })) : ''}</small></span><b>${esc(total)}</b></p>` : ''}
    ${mixed || state.currency ? `<div class="fx-row"><label><span>${esc(t(mixed ? 'costMixed' : 'fxLabel'))}</span><select data-currency>${currencyList}</select></label>${state.currency ? `<p>${rateNote()}</p>` : ''}</div>` : ''}
    <h3>${esc(t('costLeft'))}</h3><ul class="lines">${left.map(x => `<li>${esc(x)}</li>`).join('')}</ul><p class="hint">${esc(costNotes(c))}</p>`;
}
let costsOpen = false;
function chooseUnit(key, value) {
  const inside = document.activeElement?.closest('#costs');
  state[key] = value;
  save();
  renderSummary();
  renderTrip();
  renderPlaces();
  renderPrefs();
  renderCard();
  if (inside) $('costs')?.querySelector(`[data-unit="${key}"]`).focus({ preventScroll: true });
}
const useShown = () => +USE_UNITS[useUnit()][1](litresUsed()).toFixed(1);
function costsHtml() {
  if (!plan.days.some(d => d.legs.length)) return '';
  const c = costsNow(), us = [...order.keys()].some(id => PASSES.stops[id]?.atb === 'yes' && (PASSES.stops[id].car || PASSES.stops[id].person));
  const check = (key, on) => `<label class="choice"><input type="checkbox" data-cost="${key}"${on ? ' checked' : ''}><span>${esc(t(key))}</span></label>`;
  return `<details id="costs"${costsOpen ? ' open' : ''}><summary>${esc(t('cost'))}<small id="costSum">${esc(costHead(c))}</small></summary>
    <div class="cost-form">
      <label class="field-row"><span>${esc(t('costPeople'))}</span><input type="number" inputmode="numeric" min="1" max="9" step="1" data-cost="people" value="${state.costs.people}"></label>
      <label class="field-row"><span>${esc(t('costUse'))}<small>${esc(t('costUseNote'))}</small></span><span class="unit"><input type="number" inputmode="decimal" min="1" max="99" step="any" data-cost="use" value="${useShown()}"><select data-unit="useUnit" aria-label="${esc(t('unitUse'))}">${Object.entries(USE_UNITS).map(([k, [name]]) => `<option value="${k}"${k === useUnit() ? ' selected' : ''}>${name}</option>`).join('')}</select></span></label>
      <label class="field-row"><span>${esc(t('unitDist'))}</span><select data-unit="distUnit">${['km', 'mi'].map(k => `<option value="${k}"${(k === 'mi') === usesMiles() ? ' selected' : ''}>${esc(t(k))}</option>`).join('')}</select></label>
      <div class="segmented" role="group" aria-label="${esc(t('costKind'))}">${['petrol', 'diesel'].map(k => `<button type="button" data-kind="${k}" aria-pressed="${onDiesel() === (k === 'diesel')}">${esc(t(k))}</button>`).join('')}</div>
      ${plan.days.length > 1 ? check(isRv() ? 'costPitches' : 'costBeds', !state.costs.noBeds) + (isRv() ? '' : `<div id="bedForm"${state.costs.noBeds ? ' hidden' : ''}><label class="field-row"><span>${esc(t('costRooms'))}</span><input type="number" inputmode="numeric" min="1" max="9" step="1" data-cost="rooms" value="${state.costs.rooms || ''}" placeholder="${roomsUsed()}"></label>
      <p class="unit-name">${esc(t('costLevel'))}</p><div class="segmented" role="group" aria-label="${esc(t('costLevel'))}">${[0, 1, 2].map(k => `<button type="button" data-level="${k}" aria-pressed="${state.costs.level === k}">${esc(t(`costLevel${k}`))}</button>`).join('')}</div></div>`) : ''}
      ${check('costTollRoads', !state.costs.noTolls)}${us ? check('costUsHome', state.costs.usHome) : ''}
    </div><div id="costOut">${costOut(c)}</div></details>`;
}
const costHead = c => { const x = totalOf(c.sums); return x ? t('costAbout', { n: x }) : ''; };
// The numbers change under the traveller's hands, so the fields themselves are left alone.
function costsChanged() {
  save();
  if (!$('costs')) return;
  const c = costsNow(), { price, key } = document.activeElement?.dataset || {}, currency = document.activeElement?.matches('#costs [data-currency]');
  $('costSum').textContent = costHead(c);
  $('costOut').innerHTML = costOut(c);
  for (const s of $('costs').querySelectorAll('[data-currency]')) s.value = state.currency;
  for (const b of $('costs').querySelectorAll('[data-kind]')) b.setAttribute('aria-pressed', onDiesel() === (b.dataset.kind === 'diesel'));
  for (const b of $('costs').querySelectorAll('[data-level]')) b.setAttribute('aria-pressed', state.costs.level === +b.dataset.level);
  for (const el of $('dayList').querySelectorAll('[data-room]')) el.textContent = roomNear(el.dataset.room, +el.dataset.night);
  if ($('bedForm')) { $('bedForm').hidden = state.costs.noBeds; $('bedForm').querySelector('input').placeholder = roomsUsed(); }
  if (price || currency) $('costs').querySelector(price ? `[data-price="${price}"][data-key="${key}"]` : '[data-currency]')?.focus({ preventScroll: true });
}
function costInput(el) {
  const n = +el.value, { price, key, cost } = el.dataset, c = state.costs;
  if (price) { const own = { pump: c.own, bed: c.beds, ferry: c.ferries }[price]; if (n > 0) own[key] = price === 'pump' ? n / perUnit(key) : n; else delete own[key]; }
  else if (cost === 'people') { if (!(n >= 1 && n <= 9)) return; c.people = Math.round(n); }
  else if (cost === 'rooms') c.rooms = n >= 1 && n <= 9 ? Math.round(n) : 0;
  else if (cost === 'costBeds' || cost === 'costPitches') c.noBeds = !el.checked;
  else if (cost === 'use') { if (n > 0) c.litres[vehicle()] = Math.min(99, USE_UNITS[useUnit()][1](n)); else delete c.litres[vehicle()]; }
  else if (cost === 'costTollRoads') c.noTolls = !el.checked;
  else if (cost === 'costUsHome') c.usHome = el.checked;
  else return;
  // Tab moves on after the change is told, so the numbers are drawn once the next field has the cursor.
  setTimeout(costsChanged);
}

// ===================================================================== the trip as text
// One text for three uses: to read without a signal, to send to a companion, and to paste into any AI assistant.
const SITE = 'https://roadtripbutler.com/';
const exporting = { full: true };
const thisRoute = () => ({ ...Object.fromEntries(ROUTE_KEYS.map(k => [k, state[k]])), days: plan.days.length, stops: tripStops().length });
// A park is driven to by its recommended gate, not by the point in its middle.
function driveTo(id) {
  const gates = GUIDES[id]?.entrances || [], gate = gates.find(e => e.name === ROADS.parks[id]?.gate?.name) || gates[0];
  return { lat: gate?.lat ?? POIS[id].lat, lon: gate?.lon ?? POIS[id].lon, name: nameOf(POIS[id]) };
}
// Links that open a whole day in a map service. On phones Google takes three stops on the way and Kakao five; Amap gets one leg at a time.
function dayLinks(d) {
  const links = [], chains = [];
  const quay = e => e.port ? { lat: FERRIES.ports[e.port].lat, lon: FERRIES.ports[e.port].lon, name: portName(e.port) } : driveTo(e.id);
  const add = (from, to, late) => { if (chains.at(-1)) chains.at(-1).pts.push(to()); else chains.push({ here: late, pts: [from(), to()] }); };
  for (const l of d.legs) {
    if (l.way) for (const x of l.way) x.road ? x.miles >= 1 && add(() => quay(x.from), () => quay(x.to), x.f0 > 0) : chains.push(null);
    else if (l.sea) chains.push(null);
    else add(() => driveTo(l.from), () => driveTo(l.to), l.part > 1);
  }
  for (const { pts, here } of chains.filter(Boolean)) { // here: already under way, from where the phone is
    const kind = pts.some(inChina) ? 'amap' : pts.some(inKorea) ? 'kakao' : 'google', most = { amap: 1, kakao: 6, google: 4 }[kind];
    for (let i = 0; i < pts.length - 1; i += most) {
      const part = pts.slice(i, i + most + 1), from = here && !i ? null : part[0], to = part.at(-1), at = o => `${o.lat},${o.lon}`;
      const url = kind === 'amap' ? amapLink(from, to, 'car')
        : kind === 'kakao' ? (from ? `https://map.kakao.com/link/by/car/${part.map(kakaoAt).join('/')}` : `https://map.kakao.com/link/to/${kakaoAt(to)}`)
        : `https://www.google.com/maps/dir/?api=1${from ? `&origin=${at(from)}` : ''}&destination=${at(to)}${part.length > 2 ? `&waypoints=${part.slice(1, -1).map(at).join('%7C')}` : ''}&travelmode=driving`;
      const via = from?.name === to.name ? part.slice(1, -1).map(o => o.name) : []; // from the ship to the stop and back to the same quay
      links.push({ url, name: `${from ? `${from.name} ` : ''}${arrow()} ${[...via, to.name].join(` ${arrow()} `)}` });
    }
  }
  return links;
}
const navHtml = d => { const list = dayLinks(d); return list.length ? `<p class="nav"><b>${esc(t('directions'))}</b>${list.map(x => outLink(x.url, x.name)).join('')}</p>` : ''; };
// The route in the address after #, which browsers do not send to the server.
function shareLink() {
  const q = new URLSearchParams({ o: state.origin, s: state.selected.join('.') });
  if (state.end) q.set('e', state.end);
  for (const k of ROUTE_KEYS) if (!['origin', 'end', 'selected', 'voyage'].includes(k) && state[k] !== DEFAULTS[k]) q.set(k, state[k]);
  if (state.voyage) q.set('cruise', [state.voyage.port, state.voyage.nights, state.voyage.trip].join('~'));
  return `${/^https?:$/.test(location.protocol) ? location.origin + location.pathname : SITE}#trip?${q}`;
}
// Limits of the sliders: a link is written by anyone.
const SHARED_LIMITS = { tripDays: [0, MOST_DAYS], radius: [50, 3000], detour: [25, 2000], idealHours: [3, 10], limitHours: [4, 14], mixPct: [0, 100], safetyWeight: [0, 100], departHour: [5, 12], way: [0, 360] };
function readShared(hash) {
  if (!hash.startsWith('#trip?')) return null;
  const q = new URLSearchParams(hash.slice(6)), known = id => Object.hasOwn(POIS, id || ''), r = {};
  if (!known(q.get('o'))) return null;
  for (const k of ROUTE_KEYS) {
    const v = q.get(k), d = DEFAULTS[k];
    r[k] = d;
    if (v === null) continue;
    if (typeof d === 'boolean') r[k] = v === 'true';
    else if (typeof d === 'number') { const [lo, hi] = SHARED_LIMITS[k] || [d, d]; r[k] = v !== '' && +v >= lo && +v <= hi ? +v : d; }
  }
  Object.assign(r, { origin: q.get('o'), end: known(q.get('e')) && q.get('e') !== q.get('o') ? q.get('e') : '', selected: [...new Set((q.get('s') || '').split('.').filter(known))],
    via: known(q.get('via')) ? q.get('via') : '', tour: core.tour(q.get('tour')) ? q.get('tour') : '', travel: q.get('travel') === 'rv' ? 'rv' : 'car', startDate: /^\d{4}-\d\d-\d\d$/.test(q.get('startDate')) && !isNaN(Date.parse(q.get('startDate'))) ? q.get('startDate') : '' });
  const [port, nights, ...name] = (q.get('cruise') || '').split('~');
  r.voyage = cleanVoyage({ port, nights: +nights, trip: name.join('~') });
  if (!r.selected.includes(r.origin)) r.selected.unshift(r.origin);
  return r;
}
function openShared() {
  const r = readShared(location.hash);
  if (!r) return false;
  history.replaceState(null, '', location.pathname + location.search);
  state.started = true;
  document.querySelectorAll('dialog[open]').forEach(x => x.close());
  openRoute(r);
  toast(t('toastShared', { route: routeTitle(thisRoute()) }));
  return true;
}

// A page of the site in one language leads here, with a suggested route or without: #go?lang=ja&tour=jp_hokkaido
function openFromPage() {
  if (!location.hash.startsWith('#go?')) return false;
  const q = new URLSearchParams(location.hash.slice(4)), lang = q.get('lang'), tour = core.tour(q.get('tour'));
  history.replaceState(null, '', location.pathname + location.search);
  if (LANG_COL.hasOwnProperty(lang) && lang !== state.lang) { $('langSelect').value = lang; $('langSelect').dispatchEvent(new Event('change')); }
  if (!tour) return false;
  state.started = true;
  document.querySelectorAll('dialog[open]').forEach(x => x.close());
  openPlan({ origin: tour.origin });
  chooseTour(tour.id);
  applyPlan();
  if (isPhone()) openSheet(false); // the map is what the page promised
  return true;
}

function tripText(full = true) {
  const out = [], put = (...lines) => out.push(...lines.filter(x => x || x === '')), zh = /^(zh|ja)/.test(state.lang), told = new Set();
  chineseLeft = false;
  const pair = (k, v) => v ? `${k}${zh ? '：' : ': '}${v}` : '', and = (...x) => x.filter(Boolean).join(zh ? '，' : listSep());
  const place = o => digits(`${(+o.lat).toFixed(4)}, ${(+o.lon).toFixed(4)}`);
  // Prices also in the traveller's own money, as on the cards.
  const inMoney = (s, code) => {
    if (state.currency && rates) for (const p of core.findPrices(s, code).filter(x => x.code !== state.currency).reverse()) { const own = inOwnMoney(p); if (own) s = `${s.slice(0, p.end)} ${own}${s.slice(p.end)}`; }
    return s;
  };
  const say = (text, id) => inMoney(content(text || '').trim(), core.currencyOf(POIS[id]));
  const title = id => { const p = POIS[id], local = p.localName || p.latinName; return local && local !== nameOf(p) ? `${nameOf(p)} (${local})` : nameOf(p); };
  // What to know about a stop. In short: where it is, when it is open, and what must be booked.
  const facts = id => {
    if (told.has(id)) return [];
    told.add(id);
    const p = POIS[id], g = GUIDES[id], gate = g?.entrances?.length && driveTo(id), fees = PASSES.stops[id], ride = TRANSIT.cities[id], c = CLIMATE[id], day = parkDay(id), rows = [];
    const row = (k, v) => { const x = pair(k, v); if (x) rows.push(`  - ${x}`); };
    if (p.advisory) row(t(`warn_${p.advisory.level}`), `${say(p.advisory.text, id)} (GOV.UK ${p.advisory.updated})`);
    if (DATA.NOTICES?.[id]) row(t('notice'), say(DATA.NOTICES[id].text, id));
    for (const x of sosFor(p).local) {
      if (x.highway) row(t('sosRoadIn', { name: x.label }), `${say(x.highway.how, id)} ${say(x.highway.cost, id)}`);
      if (x.lines?.length) row(`${t('sosLines')} (${x.label})`, x.lines.map(l => `${content(l.name)} ${digits(content(l.show))}`).join(semi()));
    }
    if (full && (p.summary || p.why)) rows.push(`  - ${say(p.summary || p.why, id)}`);
    row(t('xpPlace'), place(p));
    if (isPort(p)) {
      // where this trip's cruise leaves or comes in, the cruise itself is told on its day
      const port = CRUISE.ports[id], sailing = plan.voyage && [plan.voyage.port, plan.voyage.to].includes(id);
      if (!sailing) row(t('crSeason'), monthsText(port.season));
      if (!sailing) row(t('crTrips'), port.trips.map(x => `${content(x.name)} (${and(nightsText(x.nights), monthsText(x.months))})`).join(semi()));
      if (port.terminals.length > 1) row(t('crTerminals'), port.terminals.map(x => `${x.name} (${place(x)})`).join('; '));
      if (port.parking && !(sailing && id === plan.voyage.port && !plan.voyage.to)) row(t('crParking'), say(port.parking.text, id));
      if (full) for (const k of linesFrom(port)) {
        const help = CRUISE.lines[k].emergency.find(e => e.for === 'family');
        if (help) row(`${lineName(k)} ${t('crFor_family')}`, `${digits(help.show)}${help.hours ? ` (${content(help.hours)})` : ''}`);
      }
      row(t('crSchedule'), port.schedule?.url);
      row(t('officialSite'), port.url);
    }
    if (gate) row(t('bestGate'), `${guideName((g.entrances.find(e => e.lat === gate.lat && e.lon === gate.lon) || g.entrances[0]).name)} (${place(gate)})`);
    row(t('hours'), say(p.hours, id));
    row(t('cutoff'), say(p.cutoff, id));
    row(t('booking'), say(p.reserve, id));
    if (fees) row(t('passes'), and(fees.atb && t(`atb_${fees.atb}`), ...[fees.car && t('feeCar', { n: fees.car }), fees.person && t('feePerson', { n: fees.person }), fees.nonresident && t('feeForeign', { n: fees.nonresident })].filter(Boolean).map(x => say(x, id)), !(fees.car || fees.person) && say(fees.note, id)));
    if (g?.access) {
      row(t('wildlife'), g.wildlife.map(w => content(w.name) + (w.distance_m ? ` ${t('keepAway', { d: awayText(w) })}` : '')).join(zh ? '、' : semi()));
      row(t('hazards'), g.hazards.map(h => full ? `${content(h.name)} (${content(h.note)})` : content(h.name)).join(semi()));
    }
    if (ride) row(t('ride'), and(content(ride.park[0].name), place(ride.park[0]), full && say(ride.park[0].ride, id), full && say(ride.park[0].cost, id)));
    if (full) {
      if (p.truth?.fact) row(t('truth'), say(p.truth.fact, id));
      if (p.tour) row(t('uniEnter'), say(p.tour, id));
      const sights = (CITY_ATTRACTIONS[id] || []).slice(0, FIRST_SIGHTS);
      if (sights.length) row(t('attractions'), sights.map(a => `${sightName(a)} (${stayText(DATA.STAYS.sights[a.id])})`).join(semi()));
      if (CITY_MICRO[id]?.foods?.length) row(t('foods'), CITY_MICRO[id].foods.map(f => content(noEmoji(f.name))).join(semi()));
      if (c) { const m = new Date(day).getUTCMonth(); row(t('weather'), t('wxUsual', { m: new Intl.DateTimeFormat(locale(), { month: 'long', timeZone: 'UTC' }).format(day), hi: degrees(c.hi[m], id), lo: degrees(c.lo[m], id), mm: rtl() ? rainText(c.rain[m], id) : `${c.rain[m]} mm` })); }
    }
    row(t(p.media ? 'mediaSite' : 'officialSite'), p.resUrl || p.url);
    return rows;
  };
  const dayName = i => t('dayN', { n: i + 1 }) + (state.startDate ? ` ${dateText(plan.clock.days[i].day)}` : '');
  // The cruise, told on the day of boarding.
  const voyageLines = (d, i) => {
    const v = plan.voyage, x = voyageTrip(state.voyage), port = CRUISE.ports[v.port];
    return [`${t('crCruiseOf', { name: content(x.name) })} (${t('crAboard', { n: v.nights })})`,
      `  - ${pair(t('crBoard'), title(v.port))}${semi()}${t(d.legs.length ? 'crBoardSame' : 'crBoardEve')}`,
      `  - ${pair(t('crMayCall'), x.calls.map(content).join(` ${arrow()} `))}`,
      `  - ${pair(t('crLines'), [...(x.lines || []).map(lineName), ...(x.others || [])].join(listSep()))}`,
      v.to ? `  - ${t('crNoCar', { name: nameOf(POIS[v.to]) })}` : `  - ${t('crParkWhile')}${zh ? '' : ' '}${port.parking ? `${say(port.parking.text, v.port)} ${port.parking.url}` : content(port.parking_none)}`,
      x.to_note && `  - ${content(x.to_note)}`, x.plan_note && `  - ${content(x.plan_note)}`,
      `  - ${pair(t('sources'), `${x.title} ${x.url}`)}`,
      t('crAshoreAt', { n: i + v.nights + 1, name: title(v.to || v.port) })];
  };
  // Who flies or sails, how often, at what price, and whom to call.
  const crossingLines = l => {
    const say = x => content(x).replace(/。$/, '');
    if (l.way) return l.way.flatMap(x => {
      if (x.road) return [wayDrive(x, l, l.way.some(y => !y.road))].filter(Boolean).map(y => `  - ${y}`);
      const f = FERRIES.lines[x.line], quay = FERRIES.ports[x.from.port], off = seasonOf(f, null);
      return [`  - ${and(`${shipKind(f)} ${ferryName(x.line, x.from.port)}`, sailText(f.min), ferryFare(f), off?.text, vanAsk(f).replace(/[。.]$/, ''))} (${quay.lat}, ${quay.lon})`,
        ...f.firms.map(y => `    - ${and(shipName(y.code), y.often && say(y.often), rawFare(y.fare), FERRIES.firms[y.code].phone)} ${shipLink(y)}`),
        ...(full ? [...f.firms.map(y => FERRIES.firms[y.code].limits && pair(shipName(y.code), say(FERRIES.firms[y.code].limits))), f.limits && pair(t('ferryLimits'), say(f.limits)), f.rental && pair(t('ferryRental'), say(f.rental)), f.border && pair(t('ferryBorder'), say(f.border)), f.note && say(f.note)].filter(Boolean).map(x => `    - ${x}`) : [])];
    }).concat(l.way.some(x => !x.road) ? `  - ${t(l.way.every(x => x.road || FERRIES.lines[x.line].car) ? 'hopAsk' : 'hopFoot')}` : []);
    const legs = crossing(l.from, l.to).filter((f, i, all) => l.sea === 'flight' || all.length === 1), rows = [`  - ${t(l.sea === 'flight' ? 'hopCar' : 'hopAsk')}`];
    if (l.sea === 'flight' || full) for (const f of legs) {
      const { airlines, alt } = HOPS.routes[f.key];
      rows.push(`  - ${t('flightLeg')} ${flightName(f)}`);
      for (const x of airlines) {
        const o = firm(x.code);
        rows.push(`    - ${and(flyerName(o), o.banned && say(o.banned), x.flights && say(x.flights), x.min && minutesText(x.min), x.price && fareText(x.price), o.phone?.show)} ${x.url}`);
        if (full && o.bags) rows.push(`      ${pair(t('hopBags'), say(o.bags.what))}`);
      }
      if (full && alt) rows.push(`  - ${pair(t('hopWithCar'), [alt.what, alt.rental].filter(Boolean).map(say).join(semi()))}`);
    }
    return rows;
  };
  const sum = k => plan.days.reduce((s, d) => s + d[k], 0);
  put(`RoadTrip Butler | ${routeTitle(thisRoute())}`, and(distText(sum('miles')), `${Math.round(sum('driveHours'))} ${t('driveUnit')}`, sum('seaHours') && t('seaHours', { h: sum('seaHours').toFixed(1) }), plan.voyage && t('crInPlan', { name: content(voyageTrip(state.voyage).name), n: plan.voyage.nights }), t('leaveAt', { t: timeText(state.departHour) }), isRv() && pair(t('travelRv'), lengthText(state.rvFt))),
    t('xpMade', { d: new Intl.DateTimeFormat(locale(), { dateStyle: 'medium' }).format(new Date()) }), t('xpOffline'), pair(t('xpOpen'), shareLink()), t('englishNote'), '{chinese}');
  if (state.currency && rates) put(t('fxRate', { d: new Intl.DateTimeFormat(locale(), { dateStyle: 'medium' }).format(rates.at) }) + ' Rates By Exchange Rate API https://www.exchangerate-api.com');
  if (onOsm()) put(`${t('roadData')} © OpenStreetMap contributors https://www.openstreetmap.org/copyright`);
  put('', `== ${t('xpOverview')} ==`);
  plan.days.forEach((d, i) => put(`${dayName(i)}${zh ? '：' : ': '}${dayParts(d).join(` ${arrow()} `)}`));
  const ports = full ? portsBy(plan.route, NEAR_PORT) : [];
  if (ports.length) put('', pair(t('crOnTrip', { n: ports.length, d: distText(NEAR_PORT) }), ports.map(({ p }) => `${nameOf(p)} (${portRegions(p)})`).join(semi())));
  const { order, stops: stopsIn } = tripLands();
  if (order.length) put('', `== ${t('drv')} ==`);
  for (const code of order) {
    put(landName(code) + (stopsIn.has(code) ? '' : ` (${t('onlyPassed')})`));
    const rows = ruleRows(code), fines = rows.filter(([k]) => k === 'drvFine').map(([, text]) => inMoney(text.replace(/。$/, ''), landMoney(code)));
    for (const [k, text, link] of rows) if (k !== 'drvFine' && (full || k !== 'spd')) put(`  - ${pair(t(k), inMoney(text, landMoney(code)))}${link && ['toll', 'warn'].includes(k) ? ` ${link[0]}` : ''}`);
    if (full && fines.length) put(`  - ${pair(t('drvFine'), fines.join(semi()))}`);
    if (full && LICENCE_NOTES[code]) put(`  - ${pair(t('licence'), content(LICENCE_NOTES[code].text[LANG_COL[state.lang]]))}`);
    const h = SOS.countries[code]?.highway;
    if (h) put(`  - ${pair(t('sosRoad'), inMoney(`${content(h.how)} ${content(h.cost)}`, landMoney(code)))}`);
  }
  if (order.length) put(`${t('sosHome')}${zh ? '：' : ': '}${homeLines().slice(0, Math.min(3, HOME[state.lang].length)).map(x => `${homeName(x)} ${digits(x.show)}`).join(semi())}`);
  if (order.length) put(t('drvNote'), order.some(code => !stopsIn.has(code)) && t('drvPassNote'), isRv() && t('drvRv'));
  plan.days.forEach((d, i) => {
    put('', `== ${dayName(i)} ==`);
    if (d.stay) put(t('originPlayDay', { name: title(d.stay) }), ...facts(d.stay));
    else if (d.legs.length) {
      const f = dayFacts(d, i), last = i === plan.days.length - 1;
      put(and(distText(d.miles), hoursText(d.driveHours + d.seaHours)));
      if (!f.onWay) put(`${title(f.from)} ${t('leaveAt', { t: timeText(f.rec.start) })}`, d.ashore && `  - ${t('crAshoreGo')}`, ...f.notes.map(n => `  ! ${n.text}`), ...(i ? [] : facts(f.from)));
      f.legs.forEach(({ l, borders, shut, at, stay, notes }, k) => {
        put(`  ↓ ${and(legRoad(l), distText(l.miles), hoursText(l.hours), legPart(l), legBoat(l))}`, ...borders.map(x => `  ! ${x.text}`), ...shut.map(x => `  ! ${x.text} ${x.url}`), ...(l.way || l.sea && l.part === 1 ? crossingLines(l) : []));
        if (l.part < l.parts) return put(t('overnight'));
        const home = last && k === f.legs.length - 1 && !state.end;
        put(`${timeText(at)} ${title(l.to)}${stay ? ` | ${stay}` : ''}`, ...notes.filter(n => !n.lot).map(n => `  ! ${n.text}`), ...(home ? [] : facts(l.to)));
      });
    }
    if (d.cruise?.night === 1) put(...voyageLines(d, i));
    else if (d.cruise?.night) put(t('crAboardNight', { n: d.cruise.night }));
    else if (d.cruise?.ashore) put(`${title(d.cruise.to)} | ${t('crAshoreEnd')}`, ...facts(d.cruise.to));
    const n = i < plan.days.length - 1 && !d.cruise && nightPicks(d);
    if (n && !isRv()) { const where = and(n.remote || n.zones.map(z => content(z.name)).join(zh ? '、' : semi()), roomNear(n.id, i)); if (where) put(pair(t('nightArea'), where)); }
    if (n?.camps) put(pair(t('nightCamp'), n.camps.map(x => `${guideName(x.c.name)} (${place(x.c)}; ${campLine(x).filter(Boolean).join(semi())})`).join(semi()) || t(n.any ? 'noCampFit' : 'noCampData', { d: distText(NIGHT_MILES) })));
    dayLinks(d).forEach(x => put(`${pair(t('directions'), x.name)} ${x.url}`));
  });
  if (plan.days.some(d => d.legs.length)) {
    const c = costsNow(), { parts, left, free } = costParts(c), total = totalOf(c.sums);
    put('', `== ${t('cost')} ==`, pair(t('costTotal'), and(total, state.costs.people > 1 && t('costEach', { n: totalOf(c.sums, state.costs.people) }))),
      and(`${t('costPeople')} ${state.costs.people}`, `${t('costUse')} ${useShown()} ${USE_UNITS[useUnit()][0]}`, t(onDiesel() ? 'diesel' : 'petrol')));
    for (const p of parts) put(pair(t(p.key), p.sum), ...p.rows.map(r => `  - ${pair(r.name, r.text)}${r.note || r.field?.usual ? ` (${[r.note, r.field?.usual && `${r.field.usual} ${r.field.unit}`].filter(Boolean).join('; ')})` : ''}`));
    put(free, `${t('costLeft')}${zh ? '：' : ':'}`, ...left.map(x => `  - ${x}`), costNotes(c));
  }
  put('', `== ${t('xpAiTitle')} ==`, t('xpAi', { site: SITE }));
  return out.filter(x => x !== '{chinese}' || chineseLeft).join('\n').replace('{chinese}', t('contentNote')).replace(/\n{3,}/g, '\n\n') + '\n';
}
function openExport() {
  $('exportDialog').showModal();
  renderExport();
  $('exportTitle').focus();
}
function renderExport() {
  const wait = !here('cards'), text = wait ? t(HERE.has('end') ? 'loadingCut' : 'loading') : tripText(exporting.full);
  for (const id of ['exportCopy', 'exportShare', 'exportSave']) $(id).disabled = wait;
  press('#exportSize button', 'size', exporting.full ? 'full' : 'short');
  $('exportText').value = text;
  $('exportText').scrollTop = 0;
  $('exportCount').textContent = t('xpCount', { n: new Intl.NumberFormat(locale()).format([...text].length) });
  $('exportShare').hidden = !navigator.share;
}
async function copyExport() {
  const box = $('exportText');
  try { await navigator.clipboard.writeText(box.value); } catch {
    box.select(); // pages without a secure address have no clipboard
    if (!document.execCommand('copy')) return;
  }
  toast(t('toastCopied'));
}
function saveExport() {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([$('exportText').value], { type: 'text/plain;charset=utf-8' }));
  a.download = `roadtrip-${state.origin}-${plan.days.length}d.txt`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1e4);
}

// ===================================================================== how long to stay
// Sources speak of half days (4 h), full days (8 h) and several days.
function stayText({ min, max }) {
  const short = h => h < 1 || (h < 2 && h * 2 % 1 > 0); // 75 minutes, not 1.3 hours
  const minutes = h => Math.round(h * 12) * 5; // The data say 1.7 hours for 100 minutes, which would become 102
  const unit = h => h >= 8 ? daysText(Math.round(h / 4) / 2) : short(h) ? minutesText(minutes(h)) : hoursText(h);
  if (!max || max === min) return t(max ? 'stayAbout' : 'stayLeast', { h: unit(min) });
  const same = (min >= 8) === (max >= 8) && short(min) === short(max);
  if (!same) return t('stayRange', { a: unit(min), b: unit(max) });
  const number = h => (h >= 8 ? Math.round(h / 4) / 2 : short(h) ? minutes(h) : h).toLocaleString(locale(), { maximumFractionDigits: 2 });
  return unit(max).replace(number(max), `${number(min)}–${number(max)}`);
}
function stayHtml(s, id) {
  if (!s) return '';
  const short = id && s.min > core.planStay(id) ? `<p class="hint">${esc(t('stayShort', { h: hoursText(core.planStay(id)) }))}</p>` : '';
  return `<h3>${esc(t('stay'))}</h3><p><b>${esc(s.url ? stayText(s) : t('guess', { x: stayText(s) }))}</b>${s.note ? `<br>${esc(content(s.note))}` : ''}</p>${short}${s.url ? unreadNote(s) + sourceHtml({ checked: s.checked || DATA.STAYS.checked, sources: [{ title: s.title, url: s.url }] }) : `<p class="hint">${esc(t('stayGuess'))}</p>`}`;
}
// What it takes to see everything listed for a city.
function sightsTime(list) {
  const h = list.reduce((s, a) => { const x = DATA.STAYS.sights[a.id]; return s + (x.min + (x.max || x.min)) / 2; }, 0);
  return `<p class="hint">${esc(t('stayAll', { n: list.length, h: h >= 8 ? daysText(Math.round(h / 4) / 2) : hoursText(Math.round(h)) }))}</p>`;
}

// ===================================================================== weather
// Usual weather is stored for every month. A forecast comes from MET Norway for the next nine days, and official
// warnings from the U.S. National Weather Service; both are asked for from the visitor's browser, only for places looked at
// and for the stops of a trip that starts soon.
const CLIMATE = DATA.CLIMATE, FORECAST_DAYS = 9, weather = {};
async function loadWeather(id) {
  const c = CLIMATE[id];
  if (!c || weather[id] && Date.now() - weather[id].at < 36e5) return;
  const w = weather[id] = { ...weather[id], at: Date.now() };
  const [lat, lon] = c.at, get = url => fetch(url, { signal: AbortSignal.timeout(15000) }).then(r => r.ok ? r.json() : Promise.reject());
  const warned = core.countryOf(POIS[id]) === 'US' ? get(`https://api.weather.gov/alerts/active?point=${lat},${lon}`) : null;
  const [forecast, alerts] = await Promise.allSettled([get(`https://api.met.no/weatherapi/locationforecast/2.0/complete?lat=${lat}&lon=${lon}`), warned]);
  if (forecast.value) try { w.days = readForecast(id, forecast.value); } catch { /* an answer in another shape counts as none */ }
  w.alerts = (alerts.value?.features || []).map(f => f.properties).filter(a => a.status === 'Actual' && a.messageType !== 'Cancel');
  w.failed = !w.days;
  if (state.card?.id === id) renderCard();
  if (order.has(id)) renderTrip();
}
// Highs, lows, rain and wind for each local day that the forecast covers from the morning on.
function readForecast(id, { properties: { timeseries } }) {
  const days = {};
  for (const { time, data } of timeseries) {
    const utc = Date.parse(time), ahead = data.next_1_hours || data.next_6_hours, span = data.next_1_hours ? 1 : 6;
    const local = utc + core.zoneOffset(id, Math.floor(utc / 864e5) * 864e5) * 36e5, middle = local + span * 18e5;
    const day = ms => days[Math.floor(ms / 864e5) * 864e5] ||= { hi: -99, lo: 99, rain: 0, wind: 0, first: 24, last: 0, sky: '', off: 24 };
    const now = day(local), hour = local % 864e5 / 36e5, see = (d, v) => { d.hi = Math.max(d.hi, v); d.lo = Math.min(d.lo, v); };
    see(now, data.instant.details.air_temperature);
    now.wind = Math.max(now.wind, data.instant.details.wind_speed);
    now.first = Math.min(now.first, hour);
    now.last = Math.max(now.last, hour);
    if (!ahead) continue;
    const d = day(middle), x = ahead.details, off = Math.abs(middle % 864e5 / 36e5 - 13);
    d.rain += x.precipitation_amount || 0;
    if (span === 6) [x.air_temperature_max, x.air_temperature_min].forEach(v => v !== undefined && see(d, v));
    if (off < d.off) Object.assign(d, { off, sky: ahead.summary.symbol_code });
  }
  return Object.fromEntries(Object.entries(days).filter(([, d]) => d.first <= 9 && d.last >= 15));
}
const skyKey = code => /thunder/.test(code) ? 'skyThunder' : /snow|sleet/.test(code) ? 'skySnow' : /rain/.test(code) ? 'skyRain' : /fog/.test(code) ? 'skyFog' : /cloudy$/.test(code) && !/partly/.test(code) ? 'skyCloud' : /partly/.test(code) ? 'skyPart' : 'skyClear';
const inF = c => Math.round(c * 1.8 + 32);
const degrees = (c, id) => state.lang === 'en' && core.countryOf(POIS[id]) === 'US' ? `${inF(c)}°F` : apart(`${Math.round(c)}°C`);
const rainText = (mm, id) => state.lang === 'en' && core.countryOf(POIS[id]) === 'US' ? `${(mm / 25.4).toFixed(1)} in` : rtl() ? unitFmt(mm, 'millimeter', 0) : `${Math.round(mm)} mm`;
// { hi, lo, sky?, usual } for the day, from the forecast when it reaches that far.
function weatherOn(id, day) {
  const f = weather[id]?.days?.[day], c = CLIMATE[id], m = new Date(day).getUTCMonth();
  return f ? { ...f, forecast: true } : c && { hi: c.hi[m], lo: c.lo[m], rain: c.rain[m] };
}
function weatherHtml(id) {
  const c = CLIMATE[id];
  if (!c) return '';
  const day = parkDay(id), m = new Date(day).getUTCMonth(), w = weather[id] || {}, near = day - utcToday() < FORECAST_DAYS * 864e5;
  const month = i => new Intl.DateTimeFormat(locale(), { month: 'long', timeZone: 'UTC' }).format(Date.UTC(2027, i, 15));
  let html = `<h3>${esc(t('weather'))}</h3>`;
  const alerts = day - utcToday() <= 2 * 864e5 ? w.alerts || [] : [];
  if (alerts.length) {
    html += `<div class="cut"><b>${esc(t('wxAlerts'))}</b><ul class="lines">${alerts.slice(0, 4).map(a => `<li lang="en">${esc(a.event)}${a.ends || a.expires ? ` <span lang="${state.lang}">${esc(t('wxUntil', { d: new Intl.DateTimeFormat(locale(), { month: 'short', day: 'numeric', hour: 'numeric' }).format(new Date(a.ends || a.expires)) }))}</span>` : ''}</li>`).join('')}</ul></div>`;
  }
  const days = Object.keys(w.days || {}).map(Number).sort((a, b) => a - b).filter(d => d >= (state.startDate ? day - 864e5 : 0)).slice(0, 3);
  if (near && days.length) {
    html += `<ul class="forecast">${days.map(d => { const f = w.days[d]; return `<li${d === day && state.startDate ? ' class="on"' : ''}><b>${esc(roadDay(d))}</b><span>${esc(t(skyKey(f.sky)))}</span><span>${degrees(f.hi, id)} / ${degrees(f.lo, id)}</span><small>${esc([f.rain >= 0.5 && t('wxRain', { mm: rainText(f.rain, id) }), f.wind >= 12 && t('wxWind')].filter(Boolean).join(' · '))}</small></li>`; }).join('')}</ul>`;
  } else if (near && w.failed) html += `<p class="hint">${esc(t('wxFailed'))}</p>`;
  html += `<p>${esc(t('wxUsual', { m: month(m), hi: degrees(c.hi[m], id), lo: degrees(c.lo[m], id), mm: rainText(c.rain[m], id) }))}</p>`;
  const tips = [c.hi[m] >= 35 && 'wxHot', c.lo[m] <= 0 && 'wxIce', c.rain[m] >= 200 && 'wxWet'].filter(Boolean);
  html += tips.map(k => `<p>${esc(t(k))}</p>`).join('');
  html += `<details class="year"><summary>${esc(t('wxYear'))}</summary><table><thead><tr><th></th><th>${esc(t('wxHigh'))}</th><th>${esc(t('wxLow'))}</th><th>${esc(t('wxRainHead'))}</th></tr></thead><tbody>${c.hi.map((hi, i) => `<tr${i === m ? ' class="on"' : ''}><th>${esc(month(i))}</th><td>${degrees(hi, id)}</td><td>${degrees(c.lo[i], id)}</td><td>${rainText(c.rain[i], id)}</td></tr>`).join('')}</tbody></table></details>`;
  const us = core.countryOf(POIS[id]) === 'US';
  const links = [['https://www.chelsa-climate.org/datasets/chelsa_climatologies', t('wxSourceUsual')], ...(days.length ? [['https://api.met.no/', t('wxSourceForecast')]] : []),
    us ? [`https://forecast.weather.gov/MapClick.php?lat=${c.at[0]}&lon=${c.at[1]}`, 'National Weather Service'] : ['https://severeweather.wmo.int/', t('wxSourceWarn')]];
  return html + `${c.place ? `<p class="hint">${esc(t('wxPlace', { name: content(c.place) }))}</p>` : ''}<small class="src">${esc(t('sources'))}: ${links.map(([url, name]) => `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(name)}</a>`).join('<i class="sep"></i>')}</small>`;
}
// A trip that starts within the forecast asks for the weather at each of its stops, a few at a time.
let weatherQueue = 0;
async function loadTripWeather() {
  const run = ++weatherQueue;
  if (!state.startDate) return;
  for (const id of [...new Set(plan.route)].slice(0, 25)) {
    if (run !== weatherQueue) return;
    const ahead = parkDay(id) - utcToday();
    if (ahead >= 0 && ahead < FORECAST_DAYS * 864e5) await loadWeather(id);
  }
}

function poiCard(id) {
  const p = POIS[id], micro = CITY_MICRO[id];
  const notice = DATA.NOTICES?.[id], warn = p.advisory;
  let body = warn ? `<div class="cut advised ${warn.level}"><h3>${esc(t(`warn_${warn.level}`))}</h3><p>${esc(content(warn.text))}</p>${sourceHtml({ checked: warn.updated, sources: [{ title: 'GOV.UK', url: warn.url }] })}</div>` : '';
  body += notice ? `<div class="cut"><h3>${esc(t('notice'))}</h3><p>${esc(content(notice.text))}</p>${sourceHtml(notice)}</div>` : '';
  body += `<p>${esc(content(p.summary))}</p>${stayHtml(DATA.STAYS.stops[id], id)}${sightsHtml(id)}${airHtml(id)}${ferriesHtml(id)}${hopsHtml(id)}${transitHtml(id)}${weatherHtml(id)}${passHtml(id)}${parkHtml(id)}`;
  body += `<h3>${esc(t('truth'))}</h3><p><b>${esc(content(noEmoji(p.truth.badge)))}</b><br>${esc(content(p.truth.fact))}</p>${p.estimated ? `<p class="hint">${esc(t({ advisory: 'safetyAdvisedNote', country: 'safetyCountryNote' }[p.safetyCap] || 'safetyGuessNote'))}</p>` : ''}`;
  const check = DATA.CHECKS.stops[id];
  body += factsHtml(p) + (check ? sourceHtml({ checked: DATA.CHECKS.checked, sources: check.sources }) + (check.open ? `<p class="hint">${esc(t('cardOpen'))}</p>` : '') : '') + licenceHtml(p) + landHtml(p) + sosHtml(p);
  if (micro) {
    body += `<div class="row-between"><h3>${esc(t('zonesTitle'))}</h3><button type="button" class="link" data-card="fly">${esc(t('viewZones'))}</button></div>
      <ul class="zones">${micro.zones.map(z => `<li class="t-${z.tier}"><div><span>${esc(content(z.name))}</span><span>${z.score} ${esc(z.grade)}</span></div>${esc(content(z.note))}<small>${zoneTip(z)}</small>${sourceHtml(z)}</li>`).join('')}</ul>
      <p class="hint">${esc(t('legApprox'))}${micro.zones[0].sources ? `<br>${esc(t('scoreRule'))}` : ''}</p>`;
    if (micro.foods?.length) {
      const seen = micro.foods.filter(f => f.url);
      body += `<h3>${esc(t('foods'))}</h3><ul class="foods">${micro.foods.map(f => `<li><b>${esc(content(noEmoji(f.name)))}</b>${f.why ? `<small>${esc(content(f.why))}</small>` : ''}</li>`).join('')}</ul>`
        + (seen.length ? sourceHtml({ checked: seen[0].checked, sources: seen.map(f => ({ title: f.title, url: f.url })) }) : '');
    }
  }
  const unis = campusesBy([id], NEAR_CAMPUS), ports = portsBy([id], NEAR_PORT);
  if (unis.length) body += `<h3>${esc(t('uniNear'))}</h3>${campusRows(unis)}`;
  if (ports.length) body += `<h3>${esc(t('crNear'))}</h3>${portRows(ports)}`;
  body += socialHtml(socialTags(p)) + noteHtml(CITY_ATTRACTIONS[id] || GUIDES[id], 'englishNote');

  const isOrigin = id === state.origin, on = order.has(id);
  const sub = `<span>${esc(placeLine(p))}</span><span>${esc(t(p.type === 'city' ? 'typeCity' : 'typePark'))}</span><span>${esc(t(p.estimated ? 'safetyGuess' : 'safetyScore'))} ${score(p.safety)}</span>`;
  const foot = isOrigin ? `<p>${esc(t('isOrigin'))}</p>`
    : (id === state.end ? `<button type="button" data-card="loop">${esc(t('makeLoop'))}</button>`
      : `<button type="button" data-card="toggle"${on ? '' : ' class="primary"'}>${esc(t(on ? 'removeStop' : 'addStop'))}</button>`) +
      `<button type="button" data-card="origin">${esc(t('setOrigin'))}</button>${id === state.end ? '' : `<button type="button" data-card="end">${esc(t('setEnd'))}</button>`}`;
  return cardHead(nameOf(p) === p.localName ? nameOf(p) : `${nameOf(p)} ${p.localName}`, sub) + `<div class="body">${body}</div><footer>${foot}</footer>`;
}
// The first few sights, and the rest on request.
const FIRST_SIGHTS = 6;
function sightsHtml(id) {
  const all = CITY_ATTRACTIONS[id] || [];
  if (!all.length) return '';
  const row = a => `<li><button type="button" data-sight="${a.id}">${esc(sightName(a))}</button><small>${dots(a.kind && t(`kind_${a.kind}`), stayText(DATA.STAYS.sights[a.id]), a.book === 'must' && t('bookMust'))}</small></li>`;
  const rest = all.slice(FIRST_SIGHTS);
  return `<div class="row-between"><h3>${esc(t('attractions'))} ${all.length}</h3><button type="button" class="link" data-card="sights">${esc(t('showPlace'))}</button></div>
    ${sightsTime(all)}<ul class="links">${all.slice(0, FIRST_SIGHTS).map(row).join('')}</ul>${rest.length ? `<details data-section="sights"${openSections.has('sights') ? ' open' : ''}><summary>${esc(t('moreSights', { n: rest.length }))}</summary><ul class="links">${rest.map(row).join('')}</ul></details>` : ''}`;
}
// The Chinese part of a sight's name, or the name visitors with another language will find on signs.
function sightName(a) {
  if (state.lang.startsWith('zh')) return content(a.name);
  return apart(a.i18n?.[I18N_FIELD[state.lang]] || a.name.match(NAME_SPLIT)?.[2] || content(a.name));
}
const siteLink = url => url ? `<p><a href="${esc(url)}" target="_blank" rel="noopener">${esc(t('officialSite'))}</a></p>` : '';
// Shorter entries: what is there, whether to book, and the official page for the hours of the day.
function briefCard(a, city) {
  return cardHead(sightName(a), `<span>${esc(t('attractionIn', { city }))}</span><span>${esc(t(`kind_${a.kind}`))}</span>`) +
    `<div class="body"><p>${esc(content(a.why))}</p>${stayHtml(DATA.STAYS.sights[a.id])}
      ${a.book ? `<h3>${esc(t('booking'))}</h3><p>${esc(t({ must: 'bookMust', advised: 'bookAdvised', none: 'bookNone' }[a.book]))}</p>` : ''}
      ${a.note ? `<h3>${esc(t('beforeYouGo'))}</h3><p>${esc(content(a.note))}</p>` : ''}
      <p class="hint">${esc(t(a.sources ? 'briefChecked' : 'briefUnread'))}</p>${siteLink(a.url)}
      ${a.sources ? sourceHtml(a) : `<small class="src">${esc(t('sources'))}: <a href="https://en.wikivoyage.org/" target="_blank" rel="noopener">Wikivoyage</a> (CC BY-SA)</small>`}
      <p class="acts">${directions(a)}</p>${noteHtml(false, 'englishNote')}</div>
     <footer><button type="button" data-card="show">${esc(t('showPlace'))}</button><button type="button" data-card="back">${esc(t('back', { name: city }))}</button></footer>`;
}
function campusCard(id) {
  const p = POIS[id], lists = DATA.UNI_LISTS, on = order.has(id);
  const near = STOPS.map(x => ({ x, d: core.straightMiles(p, x) })).sort((a, b) => a.d - b.d)[0];
  const body = `${p.why ? `<p>${esc(content(p.why))}</p>` : ''}
    <h3>${esc(t('uniEnter'))}</h3><p><b>${esc(t(p.enter ? `enter_${p.enter}` : 'enter_unknown'))}</b></p>${p.tour ? `<p>${esc(content(p.tour))}</p>` : ''}${siteLink(p.url)}
    <h3>${esc(t('uniRank'))}</h3><ul class="lines">${['qs', 'us'].filter(k => p[k]).map(k => `<li><a href="${esc(lists[k].url)}" target="_blank" rel="noopener">${esc(lists[k].title)}</a>: ${esc(t('uniPlace', { n: p[k] }))}</li>`).join('')}</ul>
    ${weatherHtml(id)}
    <h3>${esc(t('uniStop'))}</h3><ul class="links"><li><button type="button" data-open="${near.x.id}">${esc(nameOf(near.x))}</button><small>${esc(distText(Math.max(1, near.d)))}</small></li></ul>
    <p class="hint">${esc(t('uniNoScore'))}</p><p class="acts">${directions(p)}</p>${sourceHtml(p)}${noteHtml(true, 'englishNote')}`;
  const foot = id === state.origin ? `<p>${esc(t('isOrigin'))}</p>`
    : id === state.end ? `<button type="button" data-card="loop">${esc(t('makeLoop'))}</button>`
    : `<button type="button" data-card="toggle"${on ? '' : ' class="primary"'}>${esc(t(on ? 'removeStop' : 'addStop'))}</button>`;
  const place = placeLine(p), town = state.lang.startsWith('zh') && p.town ? content(p.town) : '';
  return cardHead(state.lang.startsWith('zh') ? `${nameOf(p)} ${p.latinName}` : nameOf(p), `<span>${esc(place)}${town && !place.includes(town) ? ` ${esc(town)}` : ''}</span><span>${esc(t('typeCampus'))}</span>`) +
    `<div class="body">${body}</div><footer>${foot}<button type="button" data-card="show">${esc(t('showPlace'))}</button></footer>`;
}
// ===================================================================== cruise ports and lines
const CRUISE = DATA.CRUISE;
const monthName = m => new Intl.DateTimeFormat(locale(), { month: 'short', timeZone: 'UTC' }).format(Date.UTC(2027, m - 1, 15));
// Months as runs, 5–9 or 11–3 across the new year.
function monthsText(list) {
  const has = new Set(list), next = m => m % 12 + 1, prev = m => (m + 10) % 12 + 1;
  if (has.size === 12) return t('crAllYear');
  const runs = [];
  for (let m = 1; m <= 12; m++) {
    if (!has.has(m) || has.has(prev(m))) continue;
    let end = m;
    while (has.has(next(end))) end = next(end);
    runs.push(end === m ? monthName(m) : `${monthName(m)}–${monthName(end)}`);
  }
  return runs.join(listSep());
}
const regionName = code => t(`cr_${code}`);
const portRegions = p => [...new Set(CRUISE.ports[p.id].trips.map(x => x.region))].slice(0, 3).map(regionName).join(' / ');
const nightsText = ([a, b]) => t('crNights', { n: a === b ? a : `${a}–${b}` });
const lineName = id => { const l = CRUISE.lines[id]; return state.lang.startsWith('zh') ? content(l.name.match(NAME_SPLIT)?.[1] || l.name) : l.latin; };
const linesFrom = port => [...new Set(port.trips.flatMap(x => x.lines || []))];
const chip = k => `<button type="button" data-line="${k}">${esc(lineName(k))}</button>`;
const listSep = () => /^(zh|ja)/.test(state.lang) ? '、' : rtl() ? '، ' : ', ', semi = () => /^(zh|ja)/.test(state.lang) ? '；' : rtl() ? '؛ ' : '; ', colon = () => /^(zh|ja)/.test(state.lang) ? '：' : ': ';
function fareHtml(f) {
  const day = new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(f.seen));
  const p = new Intl.NumberFormat(locale(), { style: 'currency', currency: f.cur, maximumFractionDigits: 0 }).format(f.from);
  return `<p class="fare">${esc(t('crPrice', { s: f.sailing, cabin: t(`cabin_${f.cabin}`), p, d: day }))} ${outLink(f.url, t('officialSite'))}</p>`;
}
function cruiseHtml(x, i, id) {
  const lines = [...(x.lines || []).map(k => `<button type="button" class="link" data-line="${k}">${esc(lineName(k))}</button>`), ...(x.others || []).map(esc)];
  const mine = state.voyage?.port === id && state.voyage.trip === x.name;
  const act = x.ends_at ? `<p class="hint">${esc(t('crEndsAway', { name: content(x.ends_at) }))}</p>`
    : mine ? `<p class="planned"><b>${esc(t('crPlanned'))}</b> <button type="button" class="link" data-card="unvoyage">${esc(t('crRemove'))}</button></p>`
    : `<button type="button" class="add" data-card="voyage" data-trip="${i}">${esc(t('crPlan'))}</button>`;
  return `<li${mine ? ' class="mine"' : ''}><div class="row-between"><b>${esc(content(x.name))}</b><small>${dots(nightsText(x.nights), monthsText(x.months))}</small></div>
    ${content(x.name).includes(regionName(x.region)) ? '' : `<small>${esc(regionName(x.region))}</small>`}
    <p>${esc(t('crCalls') + colon())}${esc(x.calls.map(content).join(` ${arrow()} `))}</p>${x.scenic?.length ? `<p>${esc(t('crScenic') + colon())}${esc(x.scenic.map(content).join(listSep()))}</p>` : ''}
    ${x.to ? `<p>${esc(t('crOneWay', { name: nameOf(POIS[x.to]) }))}${x.to_note ? ` ${esc(content(x.to_note))}` : ''}</p>` : ''}${x.plan_note ? `<p class="hint">${esc(content(x.plan_note))}</p>` : ''}
    <p>${esc(t('crLines') + colon())}${lines.join(listSep())}</p>${x.price ? fareHtml(x.price) : ''}<p>${outLink(x.url, pageName(x))}</p>${act}</li>`;
}
// ===================================================================== sightseeing flights: helicopters, small planes, seaplanes and balloons
const AIR = DATA.AIR, AIR_KINDS = ['helicopter', 'plane', 'seaplane', 'balloon'];
let RIDES = [];
const rideName = r => state.lang.startsWith('zh') ? content(r.name) : r.latin || content(r.name);
const flyer = r => AIR.operators[r.op], flyerName = o => state.lang.startsWith('zh') ? content(o.name) : o.latin;
const ridePrice = r => t(r.price.per === 'person' ? 'airFrom' : 'airFromAll', { p: new Intl.NumberFormat(locale(), { style: 'currency', currency: r.price.cur, maximumFractionDigits: 0 }).format(r.price.amount) });
const rideFacts = r => [t(`air_${r.kind}`), r.air_min && t('airAloft', { m: minutesText(r.air_min) }), r.total_h && t('airTotal', { h: hoursText(r.total_h) }), r.price && ridePrice(r)];
// Some texts give the address of a report: it becomes a link.
const airText = s => esc(content(s)).replace(/https:\/\/[^\s）；。，、]+/g, u => outLink(u, t('airSource')));
const airRules = x => `${x.note ? `<p>${airText(x.note)}</p>` : ''}${x.rules.length ? `<ul class="lines">${x.rules.map(r => `<li>${airText(r.what)} ${outLink(r.url, t('airSource'))}</li>`).join('')}</ul>` : ''}`;
function airHtml(id) {
  const rides = AIR.rides[id];
  if (!rides) return AIR.places[id] ? `<h3>${esc(t('air'))}</h3>${airRules(AIR.places[id])}` : ''; // stopped or banned here: say so
  return `<div class="row-between"><h3>${esc(t('air'))} ${rides.length}</h3><button type="button" class="link" data-card="air">${esc(t('airAll'))}</button></div>
    <ul class="links air">${rides.map((r, i) => `<li><button type="button" data-ride="${i}">${esc(rideName(r))}</button><small>${dots(...rideFacts(r))}</small></li>`).join('')}</ul>`;
}
function rideCard(id, i) {
  const r = AIR.rides[id][i], o = flyer(r), place = AIR.places[id], city = nameOf(POIS[id]), mapped = r.from.lat != null, far = mapped && core.straightMiles(POIS[id], r.from);
  const body = `<p>${airText(r.sees)}</p>
    <dl class="ride">${factRow('airTime', esc([r.air_min && t('airAloft', { m: minutesText(r.air_min) }), r.total_h && t('airTotal', { h: hoursText(r.total_h) })].filter(Boolean).join(listSep())))}
      ${factRow('airPrice', r.price && `${esc(ridePrice(r))} <small>${esc(t('checkedOn', { d: dayOf(r.price.asOf) }))}${r.price.note ? ` · ${airText(r.price.note)}` : ''}</small>`)}
      ${factRow('airMonths', r.months && esc(monthsText(r.months)))}${factRow('airWhen', r.when && airText(r.when))}
      ${factRow('airPlace', (mapped ? `<button type="button" class="link" data-go="${r.from.lat},${r.from.lon}">${esc(content(r.from.name))}</button>` : esc(content(r.from.name))) + (far > 30 ? ` <small>${esc(t('airFar', { name: city, d: distText(far) }))}</small>` : ''))}
      ${factRow('airLimits', r.limits && airText(r.limits))}${factRow('airWeather', r.weather && airText(r.weather))}${factRow('airBook', r.book && airText(r.book))}</dl>
    ${r.note ? `<p class="hint">${airText(r.note)}</p>` : ''}${sourceHtml({ checked: r.checked, sources: [{ title: o.latin, url: r.url }] })}
    ${place ? `<h3>${esc(t('airRules'))}</h3>${airRules(place)}` : ''}
    <h3>${esc(t('airOperator'))}</h3><p><b>${esc(flyerName(o) === o.latin ? o.latin : `${flyerName(o)} ${o.latin}`)}</b> ${outLink(o.url, t('officialSite'))}</p>
    ${o.phone ? `<p>${telLink(o.phone.tel, o.phone.show)}${o.phone.note ? ` <small>${esc(content(o.phone.note))}</small>` : ''}</p>` : ''}
    <p>${o.licence ? `${airText(o.licence.what)} ${outLink(o.licence.url, t('airSource'))}${o.licence.weak ? ` <small>${esc(t('airLicenceOwn'))}</small>` : ''}` : esc(t('airLicenceNone'))}</p>
    <h3>${esc(t('crSafety'))}</h3><p class="hint">${esc(t('airSafetyNote'))}</p>
    ${o.accidents.length ? `<ul class="lines">${o.accidents.map(eventRow).join('')}</ul>` : `<p>${esc(t('airAccidentsNone'))}</p>`}${o.safety_note ? `<p class="hint">${airText(o.safety_note)}</p>` : ''}`;
  return cardHead(rideName(r), `<span>${esc(t(`air_${r.kind}`))}</span><span>${esc(city)}</span>`) +
    `<div class="body">${body}${noteHtml(true)}</div><footer><button type="button" data-card="back">${esc(t('back', { name: city }))}</button></footer>`;
}
// Every flight on one list, by continent and country, or one kind at a time.
function renderAir(q) {
  const { group, land, air } = picker, all = RIDES.filter(r => !air || r.kind === air), at = r => core.countryOf(POIS[r.stop]);
  const row = r => `<li><button type="button" data-fly="${r.stop}/${r.i}"><b>${esc(rideName(r))}</b><span class="rank">${esc(nameOf(POIS[r.stop]))}</span><small>${dots(...rideFacts(r), flyerName(flyer(r)))}</small></button></li>`;
  const kinds = `<div class="segmented kinds">${['', ...AIR_KINDS].map(k => `<button type="button" data-kind="${k}" aria-pressed="${k === (air || '')}">${esc(t(k ? `air_${k}` : 'airAny'))}</button>`).join('')}</div>`;
  const list = rides => {
    const by = {};
    for (const r of rides) (by[at(r)] ||= []).push(r);
    return Object.entries(by).map(([c, rs]) => [countryName(c), rs]).sort((a, b) => b[1].length - a[1].length || byName(a[0], b[0]))
      .map(([name, rs]) => `<h3>${esc(name)}</h3><ul class="tours">${rs.sort((a, b) => byName(nameOf(POIS[a.stop]), nameOf(POIS[b.stop]))).map(row).join('')}</ul>`).join('');
  };
  if (q) {
    const found = all.filter(r => fold([rideName(r), toSimplified(r.name), r.name, r.latin, flyer(r).name, flyer(r).latin].join(' ')).includes(q) || haystack.get(r.stop).includes(q) || areaWords.get(areaOf(POIS[r.stop])).includes(q));
    $('originBody').innerHTML = kinds + (found.length ? list(found) : `<p class="empty">${esc(t('noResults', { q: picker.q.trim() }))}</p>`);
    return;
  }
  const groups = GROUPS.filter(g => RIDES.some(r => core.continentOf(POIS[r.stop]) === g));
  $('originRegions').innerHTML = groups.map(g => `<button type="button" data-region="${g}" aria-pressed="${g === group}">${esc(t('reg' + g))}</button>`).join('');
  const here = all.filter(r => core.continentOf(POIS[r.stop]) === group), lands = [...new Set(here.map(at))].map(c => [countryName(c), c]).sort((a, b) => byName(a[0], b[0]));
  const choose = lands.length < 2 ? '' : `<div class="tour-by"><select id="tourLand" aria-label="${esc(t('tourLand'))}"><option value="">${esc(t('tourLands'))}</option>${lands.map(([name, c]) => `<option value="${c}"${c === land ? ' selected' : ''}>${esc(`${name} (${here.filter(r => at(r) === c).length})`)}</option>`).join('')}</select></div>`;
  $('originBody').innerHTML = kinds + choose + (list(land ? here.filter(r => at(r) === land) : here) || `<p class="empty">${esc(t('airNoKind'))}</p>`);
}
function openAir(id = '') {
  openPicker('air');
  showOrigin({ group: POIS[id] ? core.continentOf(POIS[id]) : picker.group, air: '' });
}
function chooseRide(key) {
  const [stop, i] = key.split('/'), ride = AIR.rides[stop][i], from = ride.from.lat == null ? POIS[stop] : ride.from;
  $('originDialog').close();
  engine().setView({ lat: from.lat, lon: from.lon, zoom: 12 }, true);
  openCard(stop, null, null, +i);
}

// ===================================================================== scheduled flights between islands
const HOPS = DATA.HOPS;
let HOP_KEYS = [];
const airportName = code => { const { city } = HOPS.airports[code]; return state.lang.startsWith('zh') ? content(city[0]) : city[1]; };
const airportText = code => `${airportName(code)} ${code}`;
const flightName = c => `${airportText(c.from)} ${arrow()} ${airportText(c.to)}`;
const firm = code => HOPS.airlines[code], firmsOf = key => HOPS.routes[key].airlines.map(x => flyerName(firm(x.code)));
const firmsText = key => { const names = firmsOf(key); return names.length > 2 ? t('hopFirms', { a: names[0], n: names.length }) : listText(names); };
// The flights between two stops, as far as we know them: [{ key, from, to }].
const crossing = (a, b) => {
  const legs = core.hopBetween(a, b)?.legs || [];
  return legs;
};
const minutesOf = key => { const all = HOPS.routes[key].airlines.map(x => x.min).filter(Boolean); return all.length ? Math.min(...all) : 0; };
const farePrice = p => new Intl.NumberFormat(locale(), { style: 'currency', currency: p.cur, maximumFractionDigits: 0 }).format(p.amount);
const inUsd = p => p.amount / (rates?.rates[p.cur] || 1);
const fareText = (p, own) => t(p.round ? 'hopReturn' : 'hopFrom', { p: farePrice(p) + (own && inOwn(p.amount, p.cur) !== null ? ` ≈ ${moneyText(inOwn(p.amount, p.cur))}` : '') });
const lowFare = key => HOPS.routes[key].airlines.map(x => x.price).filter(Boolean).sort((a, b) => !!a.round - !!b.round || inUsd(a) - inUsd(b))[0];
const hopFacts = key => { const min = minutesOf(key), low = lowFare(key); return [min && minutesText(min), firmsText(key), low && fareText(low)]; };
// Flights from a stop: from the airports an island's visitors use, and from the nearest one elsewhere.
const hopsAt = id => core.airportsOf(id).filter(x => x.miles <= (HOPS.airports[x.code].isle ? 95 : 45)).flatMap(x => HOP_KEYS.filter(k => k.split('-').includes(x.code)).map(key => {
  const [a, b] = key.split('-');
  return { key, from: x.code, to: a === x.code ? b : a };
}));
function hopsHtml(id) {
  const list = hopsAt(id);
  if (!list.length) return '';
  return `<div class="row-between"><h3>${esc(t('hops'))} ${list.length}</h3><button type="button" class="link" data-card="hops">${esc(t('airAll'))}</button></div>
    <ul class="links air">${list.map(c => `<li><button type="button" data-hop="${c.from}-${c.to}">${esc(flightName(c))}</button><small>${dots(...hopFacts(c.key))}</small></li>`).join('')}</ul>`;
}
const eventRow = x => `<li><b>${esc(dayOf(x.date))}</b> <span>${esc([x.deaths ? t('crDeaths', { n: x.deaths }) : '', x.missing ? t('airMissing', { n: x.missing }) : '', x.injured ? t('airHurt', { n: x.injured }) : ''].filter(Boolean).join(listSep()))}</span> <small>${airText(x.what)} ${outLink(x.url, pageName(x))}${x.news ? ` ${esc(t('airNews'))}` : ''}</small></li>`;
const factRow = (key, text) => text ? `<dt>${esc(t(key))}</dt><dd>${text}</dd>` : '';
const weekdays = list => listText(list.map(d => new Intl.DateTimeFormat(locale(), { weekday: 'short', timeZone: 'UTC' }).format(Date.UTC(2024, 0, d)))); // 1 January 2024 was a Monday
// An airline: how it flies this route, then what holds for all its flights.
const sourceLinks = (urls = []) => urls.map((u, i) => ` <span class="nb">${outLink(u, t('airSource') + (urls.length > 1 ? ` ${i + 1}` : ''))}</span>`).join('');
function firmHtml(x) {
  const o = firm(x.code);
  return `<h3>${esc(flyerName(o) === o.latin ? o.latin : `${flyerName(o)} ${o.latin}`)}</h3>${x.operated_by ? `<p class="hint">${esc(t('hopBy', { name: content(x.operated_by) }))}</p>` : ''}${o.banned ? `<p><b>${esc(content(o.banned))}</b>${sourceLinks([HOPS.eu.url])}</p>` : ''}
    <dl class="ride">${factRow('airWhen', [x.flights && airText(x.flights), x.days?.length && x.days.length < 7 && esc(weekdays(x.days))].filter(Boolean).join('<br>'))}${factRow('airTime', x.min && esc(minutesText(x.min)))}${factRow('airMonths', x.months?.length && x.months.length < 12 && esc(monthsText(x.months)))}
      ${factRow('airPrice', x.price ? `${esc(fareText(x.price, true))} <small>${esc(t('checkedOn', { d: dayOf(x.price.asOf) }))}${x.price.note ? ` · ${airText(x.price.note)}` : ''}${x.price.url ? ` ${outLink(x.price.url, t('airSource'))}` : ''}</small>` : esc(t('hopNoFare')))}</dl><p>${outLink(x.url, t('hopTimes'))} · ${outLink(o.url, t('officialSite'))}</p>
    <details class="record"><summary>${esc(t('hopMore'))}</summary>
      <dl class="ride">${factRow('hopBags', o.bags && `${airText(o.bags.what)}${sourceLinks([o.bags.url, ...(o.bags.urls || [])])}`)}${factRow('airLimits', o.small && airText(o.small))}
      ${factRow('hopPhone', o.phone && `${telLink(o.phone.tel, o.phone.show)}${o.phone.note ? ` <small>${esc(content(o.phone.note))}</small>` : ''}`)}
      ${factRow('hopHelp', o.help && `${airText(o.help.what)}${o.help.tel ? ` ${telLink(o.help.tel, o.help.show || o.help.tel)}` : ''} ${sourceLinks([o.help.url, ...(o.help.urls || [])])}`)}</dl>
      <h4>${esc(t('crSafety'))}</h4><p class="hint">${esc(t('airSafetyNote'))}</p>${o.banned ? '' : `<p>${esc(t('hopEuOk', { d: dayOf(HOPS.eu.date) }))}${sourceLinks([HOPS.eu.url])}</p>`}
      ${o.accidents.length ? `<ul class="lines">${o.accidents.map(eventRow).join('')}</ul>` : `<p>${esc(t('airAccidentsNone'))}</p>`}${o.safety_note ? `<p class="hint">${airText(o.safety_note)}${sourceLinks(o.safety_urls)}</p>` : ''}</details>`;
}
// ===================================================================== ferries
const FERRIES = DATA.FERRIES;
const portName = key => { const p = FERRIES.ports[key]; return state.lang.startsWith('zh') && p.zh ? content(p.zh) : state.lang === 'ja' && p.ja || p.name; };
const ferryName = (i, from) => { const { a, b } = FERRIES.lines[i], back = from === b; return `${portName(back ? b : a)} ${arrow()} ${portName(back ? a : b)}`; };
const shipName = code => { const c = FERRIES.firms[code]; return state.lang.startsWith('zh') && c.zh ? content(c.zh) : state.lang === 'ja' && c.ja || c.name; };
const shipKind = l => t(l.rail ? 'railLeg' : 'ferryLeg'); // the train through the Channel Tunnel carries cars as well
const shipFirms = l => apart(listText(l.firms.map(f => shipName(f.code))));
const vanAsk = l => isRv() && l.car && !l.rv ? t('ferryVanAsk') : ''; // nobody told us whether it takes motorhomes
const sailText = min => min < 120 ? minutesText(min) : hoursText(min / 60);
// What the traveller's own party would pay one way on the cheapest line: everyone, and the car or the motorhome.
function ferryFare(l, f = l.fare) {
  const n = state.costs.people, amount = core.partyFare(l, f, n, isRv());
  return amount === null ? '' : t(!l.car ? 'ferryFarePeople' : isRv() ? 'ferryFareRv' : 'ferryFareCar', { n, p: farePrice({ cur: f.cur, amount }) });
}
// The fares one by one: an adult, a car, a motorhome.
function rawFare(f) {
  if (!f) return '';
  const p = n => { const x = farePrice({ cur: f.cur, amount: n }); return f.low ? t('ferryFrom', { p: x }) : x; };
  return [f.person && t('ferryAdult', { p: p(f.person) }), f.car && t(f.driver ? 'ferryCarDriver' : 'ferryCar', { p: p(f.car) }), f.rv && t(f.driver ? 'ferryVanDriver' : 'ferryVan', { p: p(f.rv) })].filter(Boolean).join(' · ');
}
const shipLink = f => f.book || f.url || f.timetable || FERRIES.firms[f.code].url;
// A line that rests for part of the year: when it sails, and whether that is wrong for the day of the crossing.
function seasonOf(l, day) {
  if (!l.months) return null;
  const bad = day !== null && !l.months.includes(new Date(day).getUTCMonth() + 1);
  return { bad, text: t(bad ? 'ferryShut' : 'ferrySeason', { m: monthsText(l.months) }) };
}
function ferryCard(id, i, from) {
  const l = FERRIES.lines[i], city = nameOf(POIS[id]), ends = from === l.b ? [l.b, l.a] : [l.a, l.b], say = x => x && airText(x);
  const firm = f => {
    const c = FERRIES.firms[f.code], raw = rawFare(f.fare), own = l.firms.length > 1 && ferryFare(l, f.fare);
    const price = [raw && `<b>${esc(raw)}</b>`, f.fare?.person === 0 && !f.price && esc(t('ferryAllIn')), own && esc(own), f.fare?.site && esc(t('ferrySite')), say(f.price)].filter(Boolean).join('<br>');
    return `<h3>${esc(shipName(f.code))}</h3><dl class="ride">${factRow('airWhen', [say(f.often), say(f.season)].filter(Boolean).join('<br>'))}
      ${factRow('airPrice', price ? `${price} <small>${esc(t('checkedOn', { d: dayOf(f.asOf || l.checked) }))}</small>` : esc(t('ferryNoFare')))}${factRow('ferryLimits', say(c.limits))}
      ${factRow('hopPhone', c.phone && telLink(c.phone.replace(/[^\d+]/g, ''), c.phone))}</dl>
      <p>${[f.book && outLink(f.book, t('ferryBook')), f.timetable && f.timetable !== f.book && outLink(f.timetable, t('ferryTimes')), f.url && f.url !== f.timetable && f.url !== f.book && outLink(f.url, t('ferryFares')), c.url && c.url !== f.url && outLink(c.url, t('officialSite'))].filter(Boolean).join(' · ')}</p>
      ${c.safety ? `<details class="record"><summary>${esc(t('crSafety'))}</summary><p>${say(c.safety)}${sourceLinks(c.safetyUrl ? [c.safetyUrl] : [])}</p></details>` : ''}`;
  };
  const season = seasonOf(l, null), part = (key, text) => text ? `<h3>${esc(t(key))}</h3><p>${say(text)}</p>` : '';
  return cardHead(ferryName(i, from), `<span>${esc(shipKind(l))}</span>`) + `<div class="body hop">
    <dl class="ride">${factRow('airTime', l.min && esc(sailText(l.min)))}${factRow('ferryWait', l.wait && esc(sailText(l.wait)))}${factRow('hopCarRow', !l.stopped && [esc(t(l.car ? 'hopTakes' : 'hopNoCars')), vanAsk(l) && `<b>${esc(vanAsk(l))}</b>`].filter(Boolean).join('<br>'))}${factRow('ferryOurs', ferryFare(l) && esc(ferryFare(l)))}
      ${factRow('ferryQuays', ends.map(k => goTo(FERRIES.ports[k], portName(k))).join(' '))}</dl>${season ? `<p>${esc(season.text)}</p>` : ''}${l.stopped ? `<p><b>${say(l.stopped)}</b></p>` : ''}
    ${part('ferryLimits', l.limits)}${part('ferryRental', l.rental)}${part('ferryBorder', l.border)}${l.note ? `<p>${say(l.note)}</p>` : ''}${l.firms.map(firm).join('')}
    <small class="src">${esc(t('checkedOn', { d: dayOf(l.checked) }))}</small>${noteHtml(true, 'englishNote')}</div><footer><button type="button" data-card="back">${esc(t('back', { name: city }))}</button></footer>`;
}
const PORT_MILES = 45;
const ferriesAt = id => FERRIES.lines.flatMap((l, line) => [l.a, l.b].filter(k => FERRIES.ports[k].near === id || core.straightMiles(POIS[id], FERRIES.ports[k]) <= PORT_MILES && !core.seaLegType(id, FERRIES.ports[k].near)).map(from => ({ line, from })).slice(0, 1));
const ferryFacts = l => l.stopped ? [t('ferryStopped')] : [l.rail && shipKind(l), sailText(l.min), shipFirms(l), !l.car && t('ferryNoCars')];
function ferriesHtml(id) {
  const list = ferriesAt(id);
  return !list.length ? '' : `<div class="row-between"><h3>${esc(t('ferries'))} ${list.length}</h3><button type="button" class="link" data-card="ferries">${esc(t('airAll'))}</button></div>
    <ul class="links air">${list.map(x => `<li><button type="button" data-hop="ferry:${x.line}:${x.from}">${esc(ferryName(x.line, x.from))}</button><small>${dots(...ferryFacts(FERRIES.lines[x.line]))}</small></li>`).join('')}</ul>`;
}
function altHtml(alt) {
  if (!alt) return '';
  return `<h3>${esc(t('hopWithCar'))}</h3><p>${airText(alt.what)}${alt.hours && !/小時|分鐘/.test(alt.what) ? ` ${esc(t('hopAbout', { h: hoursText(alt.hours) }))}` : ''}${sourceLinks(alt.url ? [alt.url] : [])}</p>${alt.rental ? `<p>${airText(alt.rental)}${sourceLinks(alt.rental_url ? [alt.rental_url] : [])}</p>` : ''}`;
}
function airportHtml(code) {
  const a = HOPS.airports[code], line = x => `<p>${airText(x.what)}${sourceLinks([x.url, ...(x.urls || [])])}</p>`;
  return `<h3>${esc(airportText(code))}</h3>${a.name ? `<p>${goTo(a, state.lang.startsWith('zh') ? content(a.name) : a.latin)}</p>` : ''}${a.rental ? line(a.rental) : ''}${a.town ? line(a.town) : ''}`;
}
// One crossing: a ferry "ferry:line:port" or a flight "AAA-BBB".
function hopCard(id, at) {
  if (at.startsWith('ferry:')) return ferryCard(id, +at.split(':')[1], at.split(':')[2]);
  const [a, b] = at.split('-'), c = { from: a, to: b, key: [`${a}-${b}`, `${b}-${a}`].find(k => HOPS.routes[k]) };
  const r = HOPS.routes[c.key], city = nameOf(POIS[id]);
  const body = `<p class="hint">${esc(t('hopHow'))}</p>${r.stops && r.stops !== '直飛' ? `<p>${airText(r.stops)}</p>` : ''}${r.note ? `<p>${airText(r.note)}${sourceLinks(r.note_urls)}</p>` : ''}
    ${altHtml(r.alt) + r.airlines.map(firmHtml).join('') + [a, b].filter(x => HOPS.airports[x].rental || HOPS.airports[x].town).map(airportHtml).join('')}<small class="src">${esc(t('checkedOn', { d: dayOf(r.checked) }))}</small>`;
  return cardHead(flightName(c), `<span>${esc(t('hopScheduled'))}</span>`) +
    `<div class="body hop">${body}${noteHtml(true)}</div><footer><button type="button" data-card="back">${esc(t('back', { name: city }))}</button></footer>`;
}
// Every flight on one list, by continent and country of the island.
const hopLand = key => { const codes = key.split('-'), isle = codes.find(c => HOPS.airports[c].isle) || codes[0]; return core.countryOf(POIS[HOPS.airports[isle].near]); };
const hopGroup = key => { const codes = key.split('-'), isle = codes.find(c => HOPS.airports[c].isle) || codes[0]; return core.continentOf(POIS[HOPS.airports[isle].near]); };
function renderHops(q) {
  const { group, land } = picker;
  const row = key => { const [from, to] = key.split('-'); return `<li><button type="button" data-flight="${key}"><b>${esc(`${airportText(from)} – ${airportText(to)}`)}</b><small>${dots(...hopFacts(key))}</small></button></li>`; };
  const list = keys => {
    const by = {};
    for (const k of keys) (by[hopLand(k)] ||= []).push(k);
    return Object.entries(by).map(([c, ks]) => [countryName(c), ks]).sort((a, b) => b[1].length - a[1].length || byName(a[0], b[0])).map(([name, ks]) => `<h3>${esc(name)}</h3><ul class="tours">${ks.map(row).join('')}</ul>`).join('');
  };
  if (q) {
    const words = key => fold([...key.split('-').flatMap(c => { const a = HOPS.airports[c]; return [c, a.city[0], toSimplified(a.city[0]), a.city[1], a.name || '', a.latin || '', nameOf(POIS[a.near])]; }), ...HOPS.routes[key].airlines.flatMap(x => [firm(x.code).name, toSimplified(firm(x.code).name), firm(x.code).latin]), countryName(hopLand(key))].join(' '));
    const found = HOP_KEYS.filter(k => words(k).includes(q));
    $('originBody').innerHTML = found.length ? list(found) : `<p class="empty">${esc(t('noResults', { q: picker.q.trim() }))}</p>`;
    return;
  }
  const groups = GROUPS.filter(g => HOP_KEYS.some(k => hopGroup(k) === g));
  $('originRegions').innerHTML = groups.map(g => `<button type="button" data-region="${g}" aria-pressed="${g === group}">${esc(t('reg' + g))}</button>`).join('');
  const here = HOP_KEYS.filter(k => hopGroup(k) === group), lands = [...new Set(here.map(hopLand))].map(c => [countryName(c), c]).sort((a, b) => byName(a[0], b[0]));
  const choose = lands.length < 2 ? '' : `<div class="tour-by"><select id="tourLand" aria-label="${esc(t('tourLand'))}"><option value="">${esc(t('tourLands'))}</option>${lands.map(([name, c]) => `<option value="${c}"${c === land ? ' selected' : ''}>${esc(`${name} (${here.filter(k => hopLand(k) === c).length})`)}</option>`).join('')}</select></div>`;
  $('originBody').innerHTML = `<p class="hint">${esc(t('hopIntro'))}</p>${choose}${list(land ? here.filter(k => hopLand(k) === land) : here) || `<p class="empty">${esc(t('airNoKind'))}</p>`}`;
}
function openHops(id = '') {
  openPicker('hops');
  const has = g => HOP_KEYS.some(k => hopGroup(k) === g), group = POIS[id] ? core.continentOf(POIS[id]) : picker.group;
  showOrigin({ group: has(group) ? group : GROUPS.find(has) });
}
// Every ferry on one list, by continent and by the two countries it joins.
const portStop = k => POIS[FERRIES.ports[k].near], landsOf = l => [...new Set([l.a, l.b].map(k => FERRIES.ports[k].land || core.countryOf(portStop(k))))], ferryGroup = l => core.continentOf(portStop(l.b));
function renderFerries(q) {
  const { group, land } = picker, all = FERRIES.lines.map((l, i) => ({ l, i }));
  const row = ({ l, i }) => `<li><button type="button" data-ferry="${i}"><b>${esc(`${portName(l.a)} – ${portName(l.b)}`)}</b><small>${dots(...ferryFacts(l))}</small></button></li>`;
  const list = some => {
    const by = {};
    for (const x of some) (by[landsOf(x.l).map(countryName).sort(byName).join(' – ')] ||= []).push(x);
    return Object.entries(by).sort((a, b) => b[1].length - a[1].length || byName(a[0], b[0])).map(([name, some]) => `<h3>${esc(name)}</h3><ul class="tours">${some.map(row).join('')}</ul>`).join('');
  };
  if (q) {
    const words = l => fold([l.a, l.b].flatMap(k => { const p = FERRIES.ports[k]; return [p.name, p.zh || '', toSimplified(p.zh || ''), p.ja || '', nameOf(POIS[p.near])]; }).concat(l.firms.flatMap(f => { const c = FERRIES.firms[f.code]; return [c.name, c.zh || '', toSimplified(c.zh || '')]; })).join(' '));
    const found = all.filter(x => words(x.l).includes(q));
    $('originBody').innerHTML = found.length ? list(found) : `<p class="empty">${esc(t('noResults', { q: picker.q.trim() }))}</p>`;
    return;
  }
  const groups = GROUPS.filter(g => all.some(x => ferryGroup(x.l) === g)), here = all.filter(x => ferryGroup(x.l) === group);
  $('originRegions').innerHTML = groups.map(g => `<button type="button" data-region="${g}" aria-pressed="${g === group}">${esc(t('reg' + g))}</button>`).join('');
  const lands = [...new Set(here.flatMap(x => landsOf(x.l)))].map(c => [countryName(c), c]).sort((a, b) => byName(a[0], b[0]));
  const choose = lands.length < 2 ? '' : `<div class="tour-by"><select id="tourLand" aria-label="${esc(t('tourLand'))}"><option value="">${esc(t('tourLands'))}</option>${lands.map(([name, c]) => `<option value="${c}"${c === land ? ' selected' : ''}>${esc(`${name} (${here.filter(x => landsOf(x.l).includes(c)).length})`)}</option>`).join('')}</select></div>`;
  $('originBody').innerHTML = `<p class="hint">${esc(t('ferryIntro'))}</p>${choose}${list(land ? here.filter(x => landsOf(x.l).includes(land)) : here)}`;
}
function openFerries(id = '') {
  openPicker('ferries');
  const has = g => FERRIES.lines.some(l => ferryGroup(l) === g), group = POIS[id] ? core.continentOf(POIS[id]) : picker.group;
  showOrigin({ group: has(group) ? group : GROUPS.find(has) });
}
function chooseFerry(i) {
  const l = FERRIES.lines[i], [a, b] = [l.a, l.b].map(k => FERRIES.ports[k]);
  $('originDialog').close();
  engine().fit([[a.lat, a.lon], [b.lat, b.lon]]);
  openCard(b.near, null, null, null, `ferry:${i}:${l.a}`);
}
// Both airports in view, and the card.
function chooseFlight(key) {
  const [a, b] = key.split('-').map(c => HOPS.airports[c]), isle = b.isle || !a.isle ? b : a;
  $('originDialog').close();
  engine().fit([[a.lat, a.lon], [b.lat, b.lon]]);
  openCard(isle.near, null, null, null, key);
}

// ===================================================================== a cruise in the trip
// A cruise belongs with a trip that starts in the part of the world it leaves from or comes in to.
const fitsFrom = (v, origin) => !!voyageTrip(v) && !!POIS[origin] && [v.port, voyageTrip(v).to].filter(Boolean).some(id => core.continentOf(POIS[id]) === core.continentOf(POIS[origin]));
const voyageFits = origin => fitsFrom(state.voyage, origin);
// The days on land stay as many as they were: a trip planned by days grows or shrinks by the nights on board.
const moreDays = n => { if (state.tripDays) state.tripDays = Math.min(MOST_DAYS, Math.max(0, state.tripDays + n)); };
function addVoyage(port, i) {
  const x = CRUISE.ports[port].trips[i];
  if (!x || x.ends_at) return;
  const v = { port, trip: x.name, nights: nightsFor(x)[0] };
  if (!fitsFrom(v, state.origin)) {
    // no trip yet, or one elsewhere: a new one from the city by the port to the one where the ship comes in
    keepRoute();
    const start = POIS[port].near, end = x.to ? (isPort(POIS[x.to]) ? POIS[x.to].near : x.to) : '';
    rememberStart(start);
    Object.assign(state, FRESH, { origin: start, end: end === start ? '' : end, selected: [start], preset: '', group: core.continentOf(POIS[start]), states: [] });
  } else moreDays(v.nights - (state.voyage?.nights || 0));
  state.voyage = v;
  tripChanged({ fit: true });
  showTab('trip');
  if (isPhone()) { closeCard(); openSheet(true); }
  toast(t('crAdded', { name: content(x.name), n: v.nights }));
}
function removeVoyage() {
  if (!state.voyage) return;
  moreDays(-state.voyage.nights);
  state.voyage = null;
  tripChanged({ fit: true });
  toast(t('crRemoved'));
}
function setNights(n) {
  const v = cleanVoyage({ ...state.voyage, nights: n });
  if (!v) return;
  moreDays(v.nights - state.voyage.nights);
  state.voyage = v;
  tripChanged();
  $('dayList').querySelector('[data-voyage-nights]')?.focus();
}
// The drive to the ship and every call.
function fitCruise() {
  const v = plan.voyage, d = plan.days[v.firstNight];
  engine().fit([...d.legs.flatMap(l => core.slicePath(core.roadPath(l.from, l.to), l.fracFrom, l.fracTo)), ...core.cruisePaths(v)[0]]);
  if (isPhone()) openSheet(false);
}
function portCard(id) {
  const p = POIS[id], port = CRUISE.ports[id], near = POIS[p.near];
  const terminal = x => `<li>${goTo(x, x.name)}${x.url ? ` ${outLink(x.url, t('officialSite'))}` : ''}<small>${directions(x)}</small></li>`;
  const body = `<p>${esc(t('crIntro'))}</p>${siteLink(port.url)}
    <h3>${esc(t('crSeason'))}</h3><p>${esc(monthsText(port.season))}</p>
    <h3>${esc(t('crTrips'))} ${port.trips.length}</h3><ul class="cruises">${port.trips.map((x, i) => cruiseHtml(x, i, id)).join('')}</ul>
    <h3>${esc(t('crLinesHere'))}</h3><p class="chips">${linesFrom(port).map(chip).join('')}</p><p class="hint">${esc(t('crLineHint'))}</p>
    <details class="more-lines"><summary>${esc(t('crOtherLines'))}</summary><p class="chips">${Object.keys(CRUISE.lines).filter(k => !linesFrom(port).includes(k)).map(chip).join('')}</p></details>
    <h3>${esc(t('crTerminals'))}</h3><ul class="links">${port.terminals.map(terminal).join('')}</ul>
    <h3>${esc(t('crParking'))}</h3>${port.parking ? `<p>${esc(content(port.parking.text))}</p><p>${outLink(port.parking.url, pageName(port.parking))}</p>` : `<p>${esc(content(port.parking_none))}</p>`}
    ${port.tips?.length ? `<h3>${esc(t('crTips'))}</h3><ul class="lines">${port.tips.map(x => `<li>${esc(content(x))}</li>`).join('')}</ul>` : ''}
    <h3>${esc(t('crSchedule'))}</h3>${port.schedule ? `<p>${outLink(port.schedule.url, pageName(port.schedule))}</p>` : `<p>${esc(content(port.schedule_none))}</p>`}
    <h3>${esc(t('crNearStop'))}</h3><ul class="links"><li><button type="button" data-open="${near.id}">${esc(nameOf(near))}</button><small>${esc(distText(Math.max(1, core.straightMiles(p, near))))}</small></li></ul>
    ${sosHtml(p)}<p class="hint">${esc(t('crHint'))}</p>${sourceHtml(p)}`;
  const foot = (id === state.origin ? `<p>${esc(t('isOrigin'))}</p>` : `<button type="button" data-card="origin">${esc(t('crStart'))}</button>`) +
    (id === state.end ? `<button type="button" data-card="loop">${esc(t('makeLoop'))}</button>` : id === state.origin ? '' : `<button type="button" data-card="end">${esc(t('crEnd'))}</button>`);
  return cardHead(state.lang.startsWith('zh') ? `${nameOf(p)} ${p.latinName}` : nameOf(p), `<span>${esc(placeLine(p))}</span><span>${esc(t('typePort'))}</span>`) +
    `<div class="body">${body}</div><footer>${foot}<button type="button" data-card="show">${esc(t('showPlace'))}</button></footer>`;
}
const dayOf = s => new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(s));
// By whom each number is for; where a line lists one number per ship, the first few show and the rest fold away.
function helpLines(list, row) {
  return ['family', 'guest', 'medical'].map(k => list.filter(e => e.for === k)).filter(g => g.length).map(g => `<p class="help-for"><b>${esc(t(`crFor_${g[0].for}`))}</b></p>` + (g.length <= 4
    ? `<ul class="sos-lines">${g.map(row).join('')}</ul>`
    : `<ul class="sos-lines">${g.slice(0, 3).map(row).join('')}</ul><details><summary>${esc(t('crMoreNumbers', { n: g.length - 3 }))}</summary><ul class="sos-lines">${g.slice(3).map((e, i) => row(e, i + 3, g)).join('')}</ul></details>`)).join('');
}
function lineCard(portId, id) {
  const l = CRUISE.lines[id], v = CRUISE.vsp, c = CRUISE.cvssa, mine = c.lines[id];
  const help = (e, i, all) => `<li>${telLink(e.tel, e.show)}${e.hours ? ` <span>${esc(content(e.hours))}</span>` : ''}<small>${esc(content(e.note))}${i && all[i - 1].url === e.url ? '' : ` ${outLink(e.url, pageName(e))}`}</small></li>`;
  const event = x => `<li><b>${x.year}${x.ship ? ` ${esc(x.ship)}` : ''}</b>${x.deaths ? ` <span>${esc(t('crDeaths', { n: x.deaths }))}</span>` : ''}<small>${esc(content(x.what))} ${outLink(x.url, pageName(x))}</small></li>`;
  const ships = l.vsp || [];
  const quarters = c.quarters.map(q => q.q);
  const body = `${siteLink(l.url)}
    <h3>${esc(t('crRegions'))}</h3><p>${esc(l.regions.map(regionName).join(listSep()))}${l.ships ? ` · ${esc(t('crShips', { n: l.ships }))}` : ''}</p>
    <h3>${esc(t('crEmergency'))}</h3>${l.emergency.length ? helpLines(l.emergency, help) : `<p>${esc(l.emergency_note ? content(l.emergency_note) : t('crEmergencyNone'))}</p>`}
    ${l.onboard ? `<p><b>${esc(t('crOnboard'))}</b> ${esc(content(l.onboard.text))} ${outLink(l.onboard.url, pageName(l.onboard))}</p>` : ''}
    <h3>${esc(t('crSafety'))}</h3><p class="hint">${esc(t('crSafetyNote'))}</p>
    <div class="guide"><details data-section="vsp"${openSections.has('vsp') ? ' open' : ''}><summary>${esc(t('crVsp'))}<small>${ships.length ? esc(t('crVspSum', { n: ships.length, lo: Math.min(...ships.map(x => x.score)), hi: Math.max(...ships.map(x => x.score)) })) : ''}</small></summary>
      <p class="hint">${esc(t('crVspNote'))}</p>
      ${ships.length ? `<table class="vsp"><tbody>${ships.map(x => `<tr><th>${esc(x.ship)}</th><td>${x.score}${x.score <= 85 ? ` <em>${esc(t('crVspFail'))}</em>` : ''}</td><td>${esc(dayOf(x.date))}</td></tr>`).join('')}</tbody></table>` : `<p>${esc(t('crVspNone'))}</p>`}
      ${sourceHtml({ checked: v.seen, sources: [{ title: v.title, url: v.url }] })}</details></div>
    <div class="guide"><details data-section="cvssa"${openSections.has('cvssa') ? ' open' : ''}><summary>${esc(t('crCvssa'))}<small>${mine ? mine.total : ''}</small></summary>
      <p class="hint">${esc(t('crCvssaNote'))}</p>
      ${!Object.keys(c.lines).length ? `<p>${esc(t('crCvssaOpen'))}</p>` : mine ? `<p>${esc(t('crCvssaSum', { n: mine.total, q: `${quarters[quarters.length - 1]}–${quarters[0]}` }))}</p>
        <ul class="lines">${Object.entries(mine.kinds).filter(([, n]) => n).map(([k, n]) => `<li lang="en">${esc(k)}: ${n}</li>`).join('')}</ul>
        <p class="hint">${esc(quarters.map(q => `${q}: ${mine.by[q] || 0}`).join(' · '))}</p>` : `<p>${esc(t('crCvssaNone'))}</p>`}
      <p>${esc(t('crQuarters'))}: ${c.quarters.map(q => outLink(q.url, q.q)).join(' ')}</p></details></div>
    <div class="guide"><details data-section="incidents"${openSections.has('incidents') ? ' open' : ''}><summary>${esc(t('crIncidents'))}<small>${l.incidents.length}</small></summary>
      <p class="hint">${esc(t('crIncidentsNote'))}</p>
      ${l.incidents.length ? `<ul class="lines">${l.incidents.map(event).join('')}</ul>` : `<p>${esc(t('crIncidentsNone'))}</p>`}</details></div>
    <div class="guide"><details data-section="actions"${openSections.has('actions') ? ' open' : ''}><summary>${esc(t('crActions'))}<small>${l.actions.length}</small></summary>
      <p class="hint">${esc(t('crActionsNote'))}</p>
      ${l.actions.length ? `<ul class="lines">${l.actions.map(event).join('')}</ul>` : `<p>${esc(t('crActionsNone'))}</p>`}</details></div>
    ${sourceHtml({ checked: CRUISE.checked, sources: l.sources })}`;
  return cardHead(lineName(id) === l.latin ? l.latin : `${lineName(id)} ${l.latin}`, `<span>${esc(t(`tier_${l.tier}`))}</span><span>${esc(l.group)}</span>`) +
    `<div class="body">${body}</div><footer><button type="button" data-card="back">${esc(t('back', { name: nameOf(POIS[portId]) }))}</button></footer>`;
}
function sightCard(cityId, sightId) {
  const a = CITY_ATTRACTIONS[cityId].find(x => x.id === sightId), city = nameOf(POIS[cityId]);
  if (a.brief) return briefCard(a, city);
  return cardHead(sightName(a), esc(t('attractionIn', { city }))) +
    `<div class="body"><p>${esc(content(a.review.replace(/^客觀真實評價：/, '')))}</p>${stayHtml(DATA.STAYS.sights[a.id])}${factsHtml(a)}${a.official === false ? `<p class="hint">${esc(t('unofficial'))}</p>` : ''}${sourceHtml(a)}${socialHtml(a.tags)}${noteHtml(a.sources, 'englishNote')}</div>
     <footer><button type="button" data-card="back">${esc(t('back', { name: city }))}</button></footer>`;
}
// A stop too small for this zoom is on the map while its card is open.
function markOpenStop() {
  for (const d of document.querySelectorAll('.dot.here')) d.classList.remove('here');
  if (state.card) for (const d of document.querySelectorAll(`.dot[data-stop="${CSS.escape(state.card.id)}"]`)) d.classList.add('here');
}
function renderCard() {
  const c = state.card, el = $('card');
  markOpenStop();
  el.hidden = !c;
  if (!c) return;
  const top = el.querySelector('.body')?.scrollTop || 0;
  el.innerHTML = !here('cards') ? `${cardHead(nameOf(POIS[c.id]), esc(placeLine(POIS[c.id])))}<div class="body">${waiting('cards')}</div>` : c.sight ? sightCard(c.id, c.sight) : c.line ? lineCard(c.id, c.line) : c.ride != null ? rideCard(c.id, c.ride) : c.hop ? hopCard(c.id, c.hop) : isCampus(POIS[c.id]) ? campusCard(c.id) : isPort(POIS[c.id]) ? portCard(c.id) : poiCard(c.id);
  el.dataset.key = `${c.id}/${c.sight || c.line || c.ride || c.hop || ''}`;
  cardPrices(el.querySelector('.body'), c.id);
  el.querySelector('.body').scrollTop = top;
}
let cardOpener = null;
function openCard(id, sight = null, line = null, ride = null, hop = null) {
  if (!state.card) cardOpener = document.activeElement;
  state.card = { id, sight, line, ride, hop };
  loadLive(id);
  loadWeather(id);
  loadRates();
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
    if (l.way) {
      for (const x of core.crossingPaths(l.way)) lines.push({ ...x, color: d.color, ends: [l.from, l.to] });
    } else if (l.sea) {
      if (l.part === 1) core.seaPaths(l.from, l.to).forEach((pts, i) => lines.push({ pts, color: d.color, sea: true, again: i > 0, ends: [l.from, l.to] }));
    } else {
      lines.push({ pts: core.slicePath(core.roadPath(l.from, l.to), l.fracFrom, l.fracTo), color: d.color, sea: false });
    }
  }));
  if (plan.voyage) core.cruisePaths(plan.voyage).forEach((pts, i) => lines.push({ pts, color: plan.days[plan.voyage.firstNight].color, sea: true, again: i > 0 }));
  return lines;
}
// Spec: routes stay at full strength when planning, and fade to 0.34 inside a city.
function lineStyle() {
  return isMicro() ? { casing: { weight: 4.5, opacity: 0.22 }, colour: { weight: 2.5, opacity: 0.34 } }
    : { casing: { weight: 7.2, opacity: 0.92 }, colour: { weight: 4.2, opacity: 0.94 } };
}
const label = (cls, text, prio, tier = '') => state.labelMode === 'none' ? '' : `<span class="lbl ${cls}${tier && ' t-' + tier}" data-p="${prio}">${esc(text)}</span>`;

function stationItems() {
  return Object.values(POIS).filter(isShown).map(p => {
    const on = order.has(p.id), start = p.id === state.origin || p.id === state.end;
    return {
      lat: p.lat, lon: p.lon, z: start ? 3000 : on ? 2000 : 0, title: state.labelMode === 'none' ? '' : mapName(p), open: () => openCard(p.id),
      html: on ? `<div class="item">${pinHtml(p.id, 'div')}</div>${label('poi', mapName(p), start ? 5 : CITY_MICRO[p.id] ? 20 : 30)}`
        : `<div class="item dot ${p.type}${p.zoom ? ` from${p.zoom}` : ''}${p.id === state.card?.id ? ' here' : ''}" data-stop="${p.id}"></div>`
    };
  });
}
// How long each day's drive is, half-way along its longest stretch, and where a long drive stops for the night.
function dayItems() {
  const items = [];
  plan.days.forEach((d, i) => {
    const drives = d.legs.filter(l => !l.sea || l.drive >= 0.5), last = d.legs[d.legs.length - 1];
    if (!drives.length) return;
    const longest = way => core.crossingPaths([way.filter(x => x.road).reduce((a, b) => b.hours > a.hours ? b : a)])[0].pts;
    const pathOf = l => l.way ? longest(l.way) : core.slicePath(core.roadPath(l.from, l.to), l.fracFrom, l.fracTo);
    const [lat, lon] = halfWay(pathOf(drives.reduce((a, b) => (b.drive ?? b.hours) > (a.drive ?? a.hours) ? b : a))), name = `${t('dayN', { n: i + 1 })} ${hoursText(d.driveHours)}`;
    items.push({ lat, lon, z: 1000, open: () => fitDay(i), html: `<div class="item lbl day" data-p="25" style="--day:${d.color}">${esc(name)}</div>` });
    if (last.part < last.parts) {
      const [lat, lon] = (last.way ? core.crossingPaths(last.way).at(-1).pts : pathOf(last)).at(-1);
      items.push({ lat, lon, z: 900, title: t('overnight'), open: () => fitDay(i), html: '<div class="item bed"></div>' });
    }
  });
  if (plan.voyage) {
    const v = plan.voyage, [lat, lon] = halfWay(core.cruisePaths(v)[0]);
    items.push({ lat, lon: (lon + 540) % 360 - 180, z: 1000, open: fitCruise, html: `<div class="item lbl day" data-p="25" style="--day:${plan.days[v.firstNight].color}">${esc(t('crMapLabel', { n: v.nights }))}</div>` });
  }
  return items;
}
function halfWay(path) {
  const step = path.map((p, i) => i ? Math.hypot(p[0] - path[i - 1][0], (p[1] - path[i - 1][1]) * Math.cos(p[0] * Math.PI / 180)) : 0);
  let left = step.reduce((a, b) => a + b, 0) / 2;
  return path[Math.max(0, step.findIndex(s => (left -= s) <= 0))];
}
let sightCities = [];
function microCities(center) {
  return sightCities.filter(id => {
    const [lat, lon] = CITY_MICRO[id]?.center || [POIS[id].lat, POIS[id].lon];
    return Math.abs(lat - center[0]) < 2 && Math.abs(lon - center[1]) < 3;
  });
}
// Between a country and a city: the sights inside the map that stand clear of every stop and of each other (tools/zoom_from.mjs).
let clearSights = [];
function sightsInView() {
  const z = Math.round(state.zoom);
  if (isMicro() || z < 7) return [];
  const seen = engine().sees();
  return clearSights.filter(({ a }) => a.zoom <= z && seen(a));
}
let parkIds = [];
function microParks(center) {
  return parkIds.filter(id => Math.abs(POIS[id].lat - center[0]) < 1.5 && Math.abs(POIS[id].lon - center[1]) < 2);
}
// What is worth drawing around this point. The key changes only when the answer does.
function nearby(center) {
  const cities = center && isMicro() ? microCities(center) : [], parks = center && isMicro() ? microParks(center) : [];
  // the zone colours need explaining only when zones are near enough to see
  const zones = cities.some(id => CITY_MICRO[id] && Math.abs(CITY_MICRO[id].center[0] - center[0]) < 0.5 && Math.abs(CITY_MICRO[id].center[1] - center[1]) < 0.8);
  const unis = center && isMicro() ? shownCampuses().filter(p => !order.has(p.id) && Math.abs(p.lat - center[0]) < 1 && Math.abs(p.lon - center[1]) < 1.5) : [];
  const ports = center && isMicro() ? PORTS.filter(p => isShown(p) && Math.abs(p.lat - center[0]) < 1 && Math.abs(p.lon - center[1]) < 1.5) : [];
  const sights = sightsInView();
  return { cities, parks, zones, unis, ports, sights, key: `${cities}|${parks}|${zones}|${unis.map(p => p.id)}|${ports.map(p => p.id)}|${sights.map(s => s.a.id)}|${parks.length && [state.camps, state.travel, state.rvType, state.rvFt, state.startDate, roadsVersion]}` };
}
function parkItems(parks) {
  const items = [], seen = new Set();
  const pin = (o, kind, name, prio, html, off, text = '') => {
    const key = `${kind} ${o.lat},${o.lon}`; // neighbouring parks can list the same campground
    if (seen.has(key)) return;
    seen.add(key);
    items.push({ lat: o.lat, lon: o.lon, z: 250, title: name, popup: `<div class="zone-pop"><b>${esc(name)}</b>${html}</div>`, html: `<div class="item spot ${kind}${off ? ' off' : ''}">${text}</div>${label('near', name, prio)}` });
  };
  for (const id of parks) {
    const g = GUIDES[id], r = ROADS.parks[id], steps = r?.drive?.stops || [];
    loadLive(id);
    g?.entrances?.forEach(e => {
      const best = r?.gate?.name === e.name;
      pin(e, best ? 'gate best' : 'gate', best ? `${t('bestGate')}: ${guideName(e.name)}` : guideName(e.name), best ? 6 : 8,
        `${best ? `<span>${esc(content(r.gate.why))}</span>` : ''}${entranceFacts(e)}<span class="acts">${directions(e)}</span>`);
    });
    g?.viewpoints?.forEach(v => {
      const n = steps.indexOf(v.name) + 1;
      pin(v, n ? 'scenic step' : 'scenic', guideName(v.name), 9, `<span>${esc(content(v.note))}</span>${viewFacts(v)}<span class="acts">${directions(v)}</span>`, false, n || '');
    });
    const shut = new Set(); // one sign per road, however many pieces it is drawn in
    parkRoads(id).filter(x => x.shut && x.kind === 'shut' && midPoint(x.lines)).slice(0, 20).forEach(x => {
      const [lat, lon] = midPoint(x.lines), name = x.extra ? x.name : guideName(x.name);
      if (shut.has(name)) return;
      shut.add(name);
      items.push({ lat, lon, z: 260, title: name, popup: roadPopup(x), html: `<div class="item spot noentry"></div>${label('near', `${name} ${t('stShut')}`, 7)}` });
    });
    if (state.camps) campsOf(id).forEach(c => pin(c, 'camp', guideName(c.name), c.rv ? 13 : 14, campHtml(c), isRv() && campFit(c) === 2));
  }
  return items;
}
function microZones(cities) {
  const rank = { safe: 0, warn: 1, danger: 2 }; // the more cautious zone is drawn on top where two overlap
  return cities.flatMap(id => CITY_MICRO[id]?.zones || []).sort((a, b) => rank[a.tier] - rank[b.tier]);
}
function zonePopup(z) {
  return `<div class="zone-pop"><b>${esc(content(z.name))}</b>${score(`${z.score} ${z.grade}`, z.tier)}<br>${esc(content(z.note))}<br>${zoneTip(z)}</div>`;
}
const shortSight = a => state.lang.startsWith('zh') ? content(a.name.match(NAME_SPLIT)?.[1] || a.name) : sightName(a);
function microItems({ cities, unis, ports, sights }) {
  const items = sights.map(({ id, a }) => ({ lat: a.lat, lon: a.lon, z: 0, title: state.labelMode === 'none' ? '' : shortSight(a), open: () => openCard(id, a.id), html: '<div class="item spot sight clear"></div>' }));
  for (const p of unis) items.push({ lat: p.lat, lon: p.lon, z: 310, title: mapName(p), open: () => openCard(p.id), html: `<div class="item dot campus"></div>${label('near', mapName(p), 9)}` });
  for (const p of ports) for (const x of CRUISE.ports[p.id].terminals) {
    const name = CRUISE.ports[p.id].terminals.length > 1 ? x.name : mapName(p);
    items.push({ lat: x.lat, lon: x.lon, z: 320, title: name, open: () => openCard(p.id), html: `<div class="item dot port"></div>${label('near', name, 9)}` });
  }
  for (const id of cities) {
    for (const z of CITY_MICRO[id]?.zones || []) {
      const lat = Math.max(...z.coords.map(c => c[0])); // label sits on the top edge, clear of the colour
      const lon = (Math.min(...z.coords.map(c => c[1])) + Math.max(...z.coords.map(c => c[1]))) / 2;
      items.push({ lat, lon, z: z.tier === 'danger' ? 4000 : 100, html: label('zone', `${content(z.name)} ${z.score}`, { danger: 1, warn: 2, safe: 3 }[z.tier], z.tier) });
    }
    const spot = (s, kind) => {
      const name = content(noEmoji(s.name));
      items.push({ lat: s.lat, lon: s.lon, z: 200, title: name, popup: `<div class="zone-pop"><b>${esc(name)}</b>${s.why ? `<br>${esc(content(s.why))}` : ''}</div>`, html: `<div class="item spot ${kind}"></div>${label('near', name, kind === 'food' ? 12 : 11)}` });
    };
    (CITY_MICRO[id]?.viral || []).forEach(s => spot(s, 'view'));
    (TRANSIT.cities[id]?.park || []).forEach(x => items.push({ lat: x.lat, lon: x.lon, z: 270, title: content(x.name), popup: `<div class="zone-pop"><b>${esc(content(x.name))}</b>${lotFacts(x, id)}</div>`,
      html: `<div class="item spot lot">P</div>${label('near', content(x.name), 7)}` }));
    (CITY_MICRO[id]?.foods || []).forEach(s => spot(s, 'food'));
    // Flights from the same airport share one marker, which opens the list on the stop's card.
    const fields = {};
    (AIR.rides[id] || []).forEach((r, i) => r.from.lat != null && (fields[`${r.from.lat.toFixed(2)},${r.from.lon.toFixed(2)}`] ||= []).push({ r, i }));
    for (const list of Object.values(fields)) {
      const { r, i } = list[0], title = list.length > 1 ? `${t('air')} ${list.length}` : rideName(r);
      items.push({ lat: r.from.lat, lon: r.from.lon, z: 280, title, open: () => { openCard(id, null, null, list.length > 1 ? null : i); if (list.length > 1) $('card').querySelector('.links.air').previousElementSibling.scrollIntoView(); }, html: `<div class="item spot air">${WINGS}</div>${label('near', title, 8)}` });
    }
    (CITY_ATTRACTIONS[id] || []).forEach(a => {
      const name = shortSight(a);
      items.push({ lat: a.lat, lon: a.lon, z: 300, title: name, open: () => openCard(id, a.id), html: `<div class="item spot sight"></div>${label('near', name, a.brief ? 13 : 10)}` });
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
  map: null, tiles: [], lines: [], marks: [], cityKey: '',
  init() {
    if (this.map) return;
    const map = this.map = L.map('leafletMap', { center: [36.8, -115.6], zoom: 5, zoomControl: false, minZoom: 2, maxZoom: 18 });
    map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
    map.createPane('zones').style.zIndex = 390; // below the faded route line
    this.routes = L.layerGroup().addTo(map);
    this.stations = L.layerGroup().addTo(map);
    this.copies = L.layerGroup().addTo(map);
    this.micro = L.layerGroup();
    map.on('zoomend', () => zoomChanged(map.getZoom()));
    map.on('move', renderScale);
    map.on('move', () => { if (Math.abs(map.getCenter().lng - this.placedAt) > 30) this.place(); });
    map.on('moveend', () => { this.place(); this.drawMicro(); this.tidy(); renderHint(); });
  },
  sees() { const b = this.map.getBounds(); return p => b.contains([p.lat, this.near(p.lon)]); },
  // The map repeats sideways without end: going west from America reaches a second Asia. So everything
  // is drawn on the copy of the world that is nearest to the middle of the screen.
  near(lon) { return lon + 360 * Math.round((this.map.getCenter().lng - lon) / 360); },
  place() {
    this.placedAt = this.map.getCenter().lng;
    const moved = (l, by) => l.pts.map(([lat, lon]) => [lat, lon + by]);
    for (const m of this.marks) {
      const lon = this.near(m.it.lon);
      if (lon !== m.lon) m.layer.setLatLng([m.it.lat, m.lon = lon]);
    }
    for (const l of this.lines) {
      const by = this.near(l.mid) - l.mid;
      if (by !== l.by) l.layer.setLatLngs(moved(l, l.by = by));
    }
    // Zoomed right out, a wide screen shows some places twice.
    this.copies.clearLayers();
    const b = this.map.getBounds(), west = b.getWest(), east = b.getEast(), style = lineStyle();
    if (east - west > 360) for (const side of [-360, 360]) {
      const seen = lon => lon + side > west && lon + side < east;
      for (const l of this.lines) if (seen(l.mid + l.by)) L.polyline(moved(l, l.by + side), { ...l.layer.options, ...style[l.kind] }).addTo(this.copies);
      for (const m of this.marks) if (seen(m.lon)) this.marker(m.it, m.lon + side).addTo(this.copies);
    }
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
  view() { const c = this.map.getCenter().wrap(); return { lat: c.lat, lon: c.lng, zoom: this.map.getZoom() }; },
  setView(v, smooth) { const at = [v.lat, this.near(v.lon)]; smooth ? this.map.flyTo(at, v.zoom, { duration: 0.9 }) : this.map.setView(at, v.zoom); },
  zoomBy(d) { this.map.setZoom(this.map.getZoom() + d); },
  fit(pts) {
    if (pts.length === 1) return this.setView({ lat: pts[0][0], lon: pts[0][1], zoom: 8 });
    // Los Angeles and Tokyo belong on one screen across the Pacific, not the long way round.
    const span = list => Math.max(...list) - Math.min(...list), lons = pts.map(p => p[1]), east = lons.map(x => x < 0 ? x + 360 : x);
    const use = span(east) < span(lons) ? east : lons, mid = (Math.max(...use) + Math.min(...use)) / 2, by = this.near(mid) - mid;
    this.map.fitBounds(L.latLngBounds(pts.map((p, i) => [p[0], use[i] + by])), { paddingTopLeft: [44, underTop()], paddingBottomRight: [44, 44], maxZoom: 9 });
  },
  marker(it, lon = this.near(it.lon)) {
    const m = L.marker([it.lat, lon], { icon: L.divIcon({ className: '', html: it.html, iconSize: [0, 0] }), keyboard: false, interactive: !!(it.open || it.popup), zIndexOffset: it.z });
    if (it.title && !it.html.includes('"lbl poi')) m.bindTooltip(esc(it.title), { className: 'tip', direction: 'top', offset: [0, -8] });
    if (it.open) m.on('click', it.open);
    if (it.popup) m.bindPopup(() => pricedPopup(it.popup, it.lat, it.lon), { maxWidth: 290 });
    return m;
  },
  draw() {
    this.routes.clearLayers();
    this.stations.clearLayers();
    // a flight over the date line comes twice, once for each side; one is enough here, as place() moves it
    const make = kind => routeLines().filter(l => !l.again).map(l => ({
      kind, pts: l.pts, mid: (l.pts[0][1] + l.pts.at(-1)[1]) / 2, by: 0, layer: L.polyline(l.pts, { color: kind === 'casing' ? '#ffffff' : l.color, dashArray: l.sea ? '10 9' : null, lineCap: l.sea ? 'butt' : 'round', lineJoin: 'round', interactive: false }).addTo(this.routes)
    }));
    this.lines = [...make('casing'), ...make('colour')];
    this.styleLines();
    this.marks = [...stationItems(), ...dayItems()].map(it => ({ it, lon: this.near(it.lon), layer: this.marker(it).addTo(this.stations) }));
    this.place();
    this.cityKey = '';
    this.drawMicro();
    this.tidy();
  },
  styleLines() { const s = lineStyle(); this.lines.forEach(l => l.layer.setStyle(s[l.kind])); },
  drawMicro() {
    const at = this.map.getCenter(), c = at.wrap(), by = Math.round(at.lng - c.lng), around = nearby([c.lat, c.lng]), { cities, parks } = around, key = `${around.key}|${by}`;
    if (!isMicro() && !around.sights.length) { if (this.map.hasLayer(this.micro)) { this.micro.remove(); renderLegend(around); } return; }
    this.micro.addTo(this.map);
    if (key === this.cityKey) return;
    this.cityKey = key;
    const moved = pts => pts.map(p => Array.isArray(p[0]) ? moved(p) : [p[0], p[1] + by]);
    this.micro.clearLayers();
    microZones(cities).forEach(z => L.polygon(moved(z.coords), { pane: 'zones', color: TIER_COLOR[z.tier], weight: 2, fillOpacity: 0.28 }).bindPopup(zonePopup(z), { maxWidth: 290 }).addTo(this.micro));
    parkLines(parks).forEach(l => PARK_LINE[l.kind].forEach(({ dash, ...s }, i) =>
      L.polyline(moved(l.pts), { ...s, dashArray: dash?.join(' '), lineCap: dash ? 'butt' : 'round', interactive: !i }).bindPopup(() => pricedPopup(l.popup, ...l.pts[0]), { maxWidth: 290 }).addTo(this.micro)));
    [...microItems(around), ...parkItems(parks)].forEach(it => this.marker(it).addTo(this.micro));
    renderLegend(around);
  },
  refreshMicro() { if (this.map) { this.drawMicro(); this.tidy(); } },
  tidy() {
    declutter($('leafletMap'));
    // Leaflet reports the end of a zoom while its markers are still gliding, so look again once they are at rest.
    clearTimeout(this.settle);
    this.settle = setTimeout(() => declutter($('leafletMap')), 320);
  },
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
    map.addListener('bounds_changed', renderScale);
    map.addListener('idle', () => { this.drawMicro(); this.tidy(); renderHint(); });
  },
  sees() { const b = this.map.getBounds(); return p => !!b && b.contains(this.pos(p.lat, p.lon)); },
  popup(html, at) { // a plain place or one of Google's own
    const n = v => typeof v === 'function' ? v.call(at) : v;
    this.info.setContent(pricedPopup(html, n(at.lat), n(at.lng))); this.info.setPosition(at); this.info.open(this.map); },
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
    this.map.fitBounds(b, { top: underTop(), right: 44, bottom: 44, left: 44 });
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
    this.stations.set([...stationItems(), ...dayItems()]);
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
    const around = nearby(c && [c.lat(), c.lng()]), { cities, parks, key } = around;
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
    parkLines(parks).forEach(l => PARK_LINE[l.kind].forEach((s, i) => {
      const line = new google.maps.Polyline({ path: l.pts.map(c => this.pos(c[0], c[1])), clickable: !i, zIndex: 3 + i, map: this.map, strokeColor: s.color, strokeWeight: s.weight,
        strokeOpacity: s.dash ? 0 : s.opacity,
        icons: s.dash && [{ icon: { path: `M 0,0 0,${s.dash[0]}`, strokeColor: s.color, strokeOpacity: s.opacity, strokeWeight: s.weight, scale: 1 }, offset: '0', repeat: `${s.dash[0] + s.dash[1]}px` }] });
      if (!i) line.addListener('click', ev => this.popup(l.popup, ev.latLng));
      this.polys.push(line);
    }));
    this.micro.set([...microItems(around), ...parkItems(parks)]);
    renderLegend(around);
  },
  refreshMicro() { if (this.map) this.drawMicro(); },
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
// Stops must not end up behind the buttons along the top of the map.
const underTop = () => document.querySelector('.map-top').getBoundingClientRect().bottom - $('stage').getBoundingClientRect().top + 16;
const OPEN_ON = { NA: [40, -98, 4], EU: [50, 10, 4], EA: [35, 118, 4], OC: [-29, 148, 4], SEA: [10, 108, 4], MEA: [18, 30, 3], SA: [-22, -62, 3] };
function fitRoute() {
  if (!order.size) {
    const [lat, lon, zoom] = OPEN_ON[state.group] || OPEN_ON[homeGroup()];
    return engine().setView({ lat, lon, zoom: isPhone() ? zoom - 1 : zoom });
  }
  engine().fit([...[...order.keys()].map(id => [POIS[id].lat, POIS[id].lon]), ...(plan.voyage ? core.cruisePaths(plan.voyage)[0] : [])]);
}
function fitDay(i) {
  const d = plan.days[i];
  if (d.cruise && !d.legs.length && !d.cruise.ashore) return fitCruise();
  engine().fit(d.stay || d.cruise?.ashore ? [[POIS[d.stay || d.cruise.to].lat, POIS[d.stay || d.cruise.to].lon]]
    : d.legs.flatMap(l => l.way ? core.crossingPaths(l.way).flatMap(x => x.pts) : l.sea ? [l.from, l.to].map(id => [POIS[id].lat, POIS[id].lon]) : core.slicePath(core.roadPath(l.from, l.to), l.fracFrom, l.fracTo)));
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
  const v = frame(group.map(p => [p.lat, p.lon]), 12);
  goToPoint(v.lat, v.lon, Math.max(v.zoom, MICRO_ZOOM));
}
// The car parks together with the city they serve.
function flyToLots(id) {
  const v = frame([POIS[id], ...TRANSIT.cities[id].park].map(p => [p.lat, p.lon]), 13);
  goToPoint(v.lat, v.lon, Math.max(v.zoom, MICRO_ZOOM));
}
// How much of the map the open card covers: from the left, or in Arabic from the right, where it counts as less than nothing.
function cardOver() {
  const map = $('stage').getBoundingClientRect(), card = $('card').getBoundingClientRect();
  return rtl() ? card.left - map.right : card.right - map.left;
}
// The view that shows all these points beside the open card, or above the sheet on a phone.
function frame(pts, maxZoom) {
  const box = $('stage').getBoundingClientRect(), phone = isPhone();
  const side = phone || !state.card ? 0 : cardOver(), left = Math.abs(side), bottom = phone ? 230 : 0;
  const y = lat => { const s = Math.sin(lat * Math.PI / 180); return 128 - 128 * Math.atanh(s) / Math.PI; };
  const xs = pts.map(p => (p[1] + 180) / 360 * 256), ys = pts.map(p => y(p[0]));
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const fits = (px, size) => size > 0 ? Math.log2(px / size) : maxZoom;
  const zoom = Math.min(maxZoom, Math.floor(Math.min(fits(box.width - left - 110, x1 - x0), fits(box.height - bottom - 110, y1 - y0))));
  const px = 2 ** zoom, cx = (x0 + x1) / 2 - side / 2 / px, cy = (y0 + y1) / 2 + bottom / 2 / px;
  return { lat: Math.atan(Math.sinh(Math.PI * (1 - cy / 128))) * 180 / Math.PI, lon: cx / 256 * 360 - 180, zoom };
}
function flyToDrive(id) {
  const v = frame(ROADS.parks[id].drive.line.flatMap(core.decodeLine), 14);
  if (v.zoom < MICRO_ZOOM) return flyToPark(id); // too long to see at once: open on its busiest part
  engine().setView(v, true);
  if (isPhone()) { openSheet(false); closeCard(); }
}
// Where most of a city's sights are: the middle value keeps one far-off sight from pulling the map away.
function sightsMiddle(id) {
  const mid = k => CITY_ATTRACTIONS[id].map(a => a[k]).sort((a, b) => a - b)[CITY_ATTRACTIONS[id].length >> 1];
  return [mid('lat'), mid('lon')];
}
// On a wide screen the card stays open over one side of the map, so aim at the middle of what is left.
function showSights(id, zoom = 12) {
  const [lat, lon] = sightsMiddle(id), hidden = isPhone() ? 0 : cardOver();
  goToPoint(lat, lon - hidden / 2 * 360 / (256 * 2 ** zoom), zoom);
}
function goToPoint(lat, lon, zoom = 14) {
  engine().setView({ lat, lon, zoom }, true);
  if (isPhone()) { openSheet(false); closeCard(); }
}
// Small stops, and those that would crowd others, are left out until the map is near enough (tools/zoom_from.mjs).
function hintText() {
  const z = Math.round(state.zoom), seen = engine().sees(), n = Object.values(POIS).filter(p => p.zoom > z && !order.has(p.id) && isShown(p) && seen(p)).length;
  return (n ? `<b>${esc(t('legMoreStops', { n }))}</b> ` : '') + `<span>${esc(t('legZoomHint'))}</span>`;
}
function renderHint() { const el = $('legHint'); if (el) el.innerHTML = hintText(); }
function renderLegend({ zones, parks, cities, unis, ports, sights }) {
  const spots = [sights.length && ['spot sight clear', 'legSights'], cities.some(id => CITY_ATTRACTIONS[id]) && ['spot sight', 'attractions'], isMicro() && cities.some(id => TRANSIT.cities[id]) && ['spot lot', 'ride', 'P'], isMicro() && cities.some(id => AIR.rides[id]) && ['spot air', 'air', WINGS], (isMicro() ? unis.length : showsCampuses()) && ['dot campus', 'typeCampus'],
    (isMicro() ? ports.length : PORTS.some(isShown)) && ['dot port', 'typePort']].filter(Boolean)
    .map(([k, s, mark = '']) => `<li><i class="${k}">${mark}</i>${esc(t(s))}</li>`).join('');
  const sightList = spots && `<ul>${spots}</ul>`, parkList = parks.length ? `<ul>${[['gate', 'entrances'], ['scenic', 'viewpoints']].map(([k, s]) => `<li><i class="spot ${k}"></i>${esc(t(s))}</li>`).join('')}
      ${parks.some(id => ROADS.parks[id]) ? `<li><i class="ln drive"></i>${esc(t('bestDrive'))}</li><li><i class="ln shut"></i>${esc(t('legShut'))}</li>` : ''}
      <li><label><input type="checkbox" id="campToggle"${state.camps ? ' checked' : ''}><i class="spot camp"></i>${esc(t('showCamps'))}</label></li></ul>` : '';
  const zoneList = zones || !parks.length && !spots ? `<ul>${[['safe', 'legSafe'], ['warn', 'legWarn'], ['danger', 'legDanger']].map(([k, s]) => `<li class="t-${k}"><i class="box"></i>${esc(t(s))}</li>`).join('')}</ul><p>${esc(t('legApprox'))}</p>` : '';
  // On a phone only the first list shows until the button is pressed: the safety colours in a city, the entrances in a park.
  $('legend').innerHTML = `<button type="button" class="leg-more" aria-expanded="${$('legend').classList.contains('open')}"><span class="sr">${esc(t('legAll'))}</span></button>` + (!isMicro()
    ? `<ul><li><i class="ln"></i>${esc(t('legRoute'))}</li><li><i class="ln sea"></i>${esc(t('legSea'))}</li>${plan.voyage ? `<li><i class="ln sea"></i>${esc(t('crLegend'))}</li>` : ''}${plan.days.some(d => d.legs.some(l => l.parts > 1)) ? `<li><i class="bed"></i>${esc(t('overnight'))}</li>` : ''}${spots}</ul><p id="legHint">${hintText()}</p>`
    : zoneList ? zoneList + sightList + parkList : parkList + sightList);
}
// How long a distance is on the screen. Both maps use Web Mercator on tiles of 256 pixels, on which a pixel is worth less
// ground the farther it is from the equator, so the bar is right for the middle of the screen and only there.
const SCALE_MOST = 104, EARTH_ROUND = 40075016.686; // pixels, metres
function renderScale() {
  if (!engine().map) return; // the page is still being set up
  const { lat, zoom } = engine().view(), metres = EARTH_ROUND * Math.cos(lat * Math.PI / 180) / (256 * 2 ** zoom) * SCALE_MOST;
  if (!(metres > 0)) return;
  const [unit, size] = usesMiles() ? metres < 1609.344 ? ['foot', 0.3048] : ['mile', 1609.344] : metres < 1000 ? ['meter', 1] : ['kilometer', 1000];
  const most = metres / size, ten = 10 ** Math.floor(Math.log10(most)), n = [5, 2, 1].find(k => k * ten <= most) * ten, box = $('scale'), text = unitFmt(n, unit, 0);
  box.firstElementChild.textContent = text;
  box.lastElementChild.style.width = `${(n / most * SCALE_MOST).toFixed(1)}px`;
  box.setAttribute('aria-label', t('scale', { d: text }));
  box.title = t('scale', { d: text });
}
function renderMapUi() {
  const micro = isMicro(), stage = $('stage');
  stage.classList.toggle('far', state.zoom < 6);
  for (let z = 3; z <= 9; z++) stage.classList.toggle(`below${z}`, Math.round(state.zoom) < z);
  stage.classList.toggle('near', micro);
  $('zoomLevel').textContent = Math.round(state.zoom);
  if (!micro) $('flySelect').value = '';
  const { lat, lon } = engine().view();
  renderLegend(nearby([lat, lon]));
  press('#labelDock button', 'label', state.labelMode);
  press('#basemap button', 'base', state.base);
  $('engineName').textContent = state.engine === 'gmaps' ? 'Google' : 'Esri';
  renderScale();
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
on('originBtn', 'click', () => openPicker('start'));
on('endBtn', 'click', () => openPicker('end'));
on('originDialog', 'click', e => {
  if (e.target === e.currentTarget || e.target.closest('[data-close]')) return $('originDialog').close();
  const b = e.target.closest('button');
  if (!b) return;
  const { origin, area, region, far, tour, fly, flight, ferry, kind: air } = b.dataset;
  if (tour !== undefined) chooseTour(tour);
  else if (fly) chooseRide(fly);
  else if (flight) chooseFlight(flight);
  else if (ferry) chooseFerry(+ferry);
  else if (air !== undefined) { showOrigin({ air }); $('originBody').querySelector(`[data-kind="${air}"]`).focus(); }
  else if ('ideas' in b.dataset) showOrigin({ kind: 'planTour', group: 'TOP' });
  else if (region) showOrigin({ group: region, area: '', land: '' });
  else if (area) showOrigin({ area });
  else if (origin !== undefined) PICKS[picker.kind].choose(origin);
  else if (b.id === 'originBack') showOrigin(picker.far ? { far: '' } : { area: '' });
  else if (far) {
    const { far: id, kind } = picker;
    $('originDialog').close();
    if (kind === 'end') far === 'near' ? openPlan({ end: id, loop: false, days: Math.max(4, Math.min(MOST_DAYS, plan.days.length)) }) : setEnd(id);
    else far === 'near' ? startNear(id) : setOrigin(id);
  }
});
on('originBody', 'change', e => {
  const { id, value } = e.target;
  if (id === 'tourLand') Object.assign(picker, { land: value, area: '' }); else if (id === 'tourArea') picker.area = value; else return;
  renderOrigin();
  $(id).focus();
});
on('originSearch', 'input', e => { picker.q = e.target.value; renderOrigin(); });
on('originSearch', 'keydown', e => {
  const first = e.key === 'Enter' && picker.q.trim() && $('originBody').querySelector('[data-origin], [data-tour], [data-fly], [data-flight], [data-ferry]');
  if (first) { e.preventDefault(); PICKS[picker.kind].choose(first.dataset.fly || first.dataset.flight || first.dataset.ferry || first.dataset.tour || first.dataset.origin); }
});
on('planDialog', 'click', e => {
  if (e.target === e.currentTarget || e.target.closest('[data-close]')) return $('planDialog').close();
  const b = e.target.closest('button');
  if (!b) return;
  if (b.id === 'planMoreBtn' || b.id === 'planMoreTip') {
    draft.more = !draft.more;
    state.moreTip ||= draft.tipped;
    renderPlan();
    if (b.id === 'planMoreTip') $('planMoreBtn').focus(); // the hint has gone
  }
  else if (b.dataset.travel) { draft.prefs.travel = b.dataset.travel; renderPlan(); }
  else if (b.dataset.shape) { Object.assign(draft, { loop: b.dataset.shape === 'loop', way: 0 }); renderPlan(); }
  else if (b.dataset.way) { draft.way = +b.dataset.way; renderPlan(); $('planWays').querySelector(`[data-way="${draft.way}"]`)?.focus(); }
  else if (b.dataset.field) openPicker(b.dataset.field);
  else if ('auto' in b.dataset) { Object.assign(draft, { rangeSet: false, radius: DEFAULTS.radius, detour: DEFAULTS.detour }); renderPlan(); $('planApply').focus(); }
  else if (b.dataset.days) { draft.days = +b.dataset.days; renderPlan(); $('planDaysSlider').focus(); }
  else if (b.id === 'planApply') applyPlan();
});
on('planMore', 'input', e => {
  const key = e.target.dataset.pref, p = draft.prefs;
  if (!key) return;
  p[key] = e.target.type === 'checkbox' ? e.target.checked : e.target.type === 'range' ? +e.target.value : e.target.value < today() ? '' : e.target.value;
  if (key === 'idealHours') p.limitHours = Math.max(p.limitHours, p.idealHours);
  if (key === 'limitHours') p.idealHours = Math.min(p.idealHours, p.limitHours);
  prefLabels(p);
  if (key === 'startDate') renderTour(); else planLater(); // the date only tells whether the route is in season
});
on('planLang', 'change', e => { $('langSelect').value = e.target.value; $('langSelect').dispatchEvent(new Event('change')); renderPlan(); });
on('planDialog', 'close', () => { clearTimeout(planTimer); planTimer = 0; state.started = true; state.moreTip ||= draft.tipped; save(); });
// While a finger or the mouse holds a slider its number follows at once, and the plan waits until the hand rests:
// a long trip takes a moment to plan. Letting go plans straight away, and so does every key press.
let planTimer = 0, holding = false;
function planNow() { clearTimeout(planTimer); planTimer = 0; renderPlan(); }
function planLater() { clearTimeout(planTimer); if (holding) planTimer = setTimeout(planNow, 250); else planNow(); }
on('planDialog', 'pointerdown', e => { holding = e.target.type === 'range'; });
for (const type of ['pointerup', 'pointercancel']) addEventListener(type, () => { if (!holding) return; holding = false; if (planTimer) planNow(); });
on('planDaysSlider', 'input', e => { draft.days = +e.target.value; $('planDaysOut').textContent = daysText(draft.days); planLater(); });
on('planRadiusSlider', 'input', e => {
  const mi = e.target.value / (usesMiles(draft.origin) ? 1 : 1.609344);
  Object.assign(draft, { rangeSet: true, [draft.loop ? 'radius' : 'detour']: mi });
  $('planRadiusOut').textContent = rangeText(draft.loop, mi, draft.origin);
  planLater();
});
pickFrom('tripTools', 'dir', v => { state.reverse = v === '1'; tripChanged(); $('tripTools').querySelector(`[data-dir="${v}"]`)?.focus(); });
pickFrom('tripTools', 'tool', v => ({
  plan: () => openPlan(), swap: swapEnds, timed: () => { state.timed = !state.timed; tripChanged(); },
  clock: showDate, export: openExport, ways: () => { waysOpen = !waysOpen; renderTools(); $('tripTools').querySelector('[data-tool=ways]')?.focus(); }
})[v]());
waysBox.addEventListener('click', e => { const b = e.target.closest('[data-way]'); if (b) chooseWay(+b.dataset.way); });
pickFrom('exportSize', 'size', v => { exporting.full = v === 'full'; renderExport(); });
on('exportCopy', 'click', copyExport);
on('exportSave', 'click', saveExport);
on('exportShare', 'click', () => navigator.share({ title: `RoadTrip Butler | ${routeTitle(thisRoute())}`, text: $('exportText').value }).catch(() => {})); // closing the share sheet is no error
on('exportDialog', 'click', e => { if (e.target === e.currentTarget || e.target.closest('[data-close]')) $('exportDialog').close(); });
addEventListener('hashchange', () => { openShared() || openFromPage(); });
on('startDate', 'change', e => { state.startDate = e.target.value >= today() ? e.target.value : ''; tripChanged(); });
document.querySelector('.tabs').addEventListener('click', e => {
  const b = e.target.closest('[data-tab]');
  if (b) { showTab(b.dataset.tab); openSheet(true); }
});
document.querySelector('.tabs').addEventListener('keydown', e => {
  const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key] * (rtl() ? -1 : 1);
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
pickFrom('pane-trip', 'ship', fitCruise);
pickFrom('pane-trip', 'voyage', removeVoyage);
on('pane-trip', 'click', e => { const b = e.target.closest('[data-cruise-line]'); if (b && state.voyage) openCard(state.voyage.port, null, b.dataset.cruiseLine); });
pickFrom('pane-trip', 'rules', openLand);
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
on('airBtn', 'click', () => openAir());
on('hopBtn', 'click', () => openHops());
on('ferryBtn', 'click', () => openFerries());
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
slider('departSlider', 'departHour', () => tripChanged());
slider('idealSlider', 'idealHours', () => { state.limitHours = Math.max(state.limitHours, state.idealHours); hoursChanged(); });
slider('limitSlider', 'limitHours', () => { state.idealHours = Math.min(state.limitHours, state.idealHours); hoursChanged(); });
for (const id of ['idealSlider', 'limitSlider']) on(id, 'change', hoursSettled);
on('hoursSee', 'click', () => { openSheet(false); fitRoute(); });
let sliderRoute = ''; // what a slider picked last
for (const [id, key] of [['safetySlider', 'safetyWeight'], ['mixSlider', 'mixPct'], ['flexSlider', 'flexPct']]) {
  slider(id, key, () => {
    if (state.planned && key !== 'flexPct') repick();
    else {
      if (routeKey(state) !== sliderRoute) keepRoute(); // once, not at every step of the slider
      autoSelect();
      sliderRoute = routeKey(state);
    }
    tripChanged();
  });
  on(id, 'change', fitRoute);
}
pickFrom('colorMode', 'color', v => { state.colorMode = v; tripChanged(); });
on('currency', 'change', e => chooseCurrency(e.target.value));
on('card', 'change', e => { if (e.target.matches('[data-currency]')) chooseCurrency(e.target.value); });
on('dayList', 'change', e => { if (e.target.matches('[data-voyage-nights]')) setNights(+e.target.value); else if (e.target.matches('[data-currency]')) chooseCurrency(e.target.value); else if (e.target.dataset.unit) chooseUnit(e.target.dataset.unit, e.target.value); else if (e.target.closest('#costs')) costInput(e.target); });
pickFrom('distUnit', 'dist', v => chooseUnit('distUnit', v));
pickFrom('useUnit', 'use', v => chooseUnit('useUnit', v));
on('dayList', 'click', e => { if (!e.target.closest('[data-keepcar]')) return; state.keepCar = true; tripChanged(); toast(t('toastKeepCar')); });
on('dayList', 'click', e => { const b = e.target.closest('[data-hop]'); if (b) openCard(b.dataset.to, null, null, null, b.dataset.hop); });
on('dayList', 'click', e => {
  const kind = e.target.closest('[data-kind]')?.dataset.kind;
  if (kind) { state.costs.diesel[vehicle()] = kind === 'diesel'; costsChanged(); }
  const level = e.target.closest('[data-level]')?.dataset.level;
  if (level) { state.costs.level = +level; costsChanged(); }
});
$('dayList').addEventListener('toggle', e => { if (e.target.id === 'costs') costsOpen = e.target.open; }, true);

for (const id of ['uniQs', 'uniUs']) on(id, 'change', e => {
  state[id] = e.target.checked;
  if (!showsCampuses() && state.type === 'campus') state.type = 'all';
  save();
  renderTrip();
  renderPlaces();
  renderCard();
  drawMap();
  toast(t(state[id] ? 'toastUniOn' : 'toastUniOff', { n: CAMPUSES.filter(p => p[id === 'uniQs' ? 'qs' : 'us']).length }));
});
on('cruise', 'change', e => {
  state.cruise = e.target.checked;
  save();
  renderTrip();
  renderPlaces();
  renderCard();
  drawMap();
  toast(t(state.cruise ? 'toastCruiseOn' : 'toastCruiseOff', { n: PORTS.length }));
});
on('placeList', 'click', e => {
  const b = e.target.closest('[data-see]');
  if (!b) return;
  const [city, sight] = b.dataset.see.split('/'), a = CITY_ATTRACTIONS[city].find(x => x.id === sight);
  engine().setView({ lat: a.lat, lon: a.lon, zoom: 14 }, true);
  if (isPhone()) openSheet(false);
  openCard(city, sight);
});
on('card', 'click', e => {
  const b = e.target.closest('[data-card], [data-sight], [data-go], [data-open], [data-line], [data-ride], [data-hop]');
  if (!b) return;
  const { id } = state.card;
  if (b.dataset.open) return openCard(b.dataset.open);
  if (b.dataset.line) return openCard(id, null, b.dataset.line);
  if (b.dataset.ride) return openCard(id, null, null, +b.dataset.ride);
  if (b.dataset.hop) return openCard(id, null, null, null, b.dataset.hop);
  if (b.dataset.card === 'air') return openAir(id);
  if (b.dataset.card === 'hops') return openHops(id);
  if (b.dataset.card === 'ferries') return openFerries(id);
  if (b.dataset.sight) return openCard(id, b.dataset.sight);
  if (b.dataset.go) return goToPoint(...b.dataset.go.split(',').map(Number));
  ({ close: closeCard, back: () => openCard(id), toggle: () => toggleStop(id), voyage: () => addVoyage(id, +b.dataset.trip), unvoyage: removeVoyage, origin: () => chooseOrigin(id), end: () => chooseEnd(id), loop: () => setEnd(''), fly: () => flyToCity(id), lots: () => flyToLots(id), park: () => flyToPark(id), drive: () => flyToDrive(id), date: showDate, sights: () => showSights(id),
    show: () => { const at = state.card.sight ? CITY_ATTRACTIONS[id].find(x => x.id === state.card.sight) : POIS[id]; goToPoint(at.lat, at.lon); } })[b.dataset.card]();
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
on('recentSelect', 'change', e => { if (e.target.value) reopenRoute(+e.target.value); });
on('resetBtn', 'click', resetMap);
// how wide a scrollbar is on this computer, so that the right margin can hold it; it changes with the zoom and with a mouse plugged in
const probe = document.body.appendChild(document.createElement('div'));
probe.className = 'probe';
probe.append(document.createElement('i'));
new ResizeObserver(() => document.documentElement.style.setProperty('--sb', `${probe.offsetWidth - probe.firstChild.offsetWidth}px`)).observe(probe.firstChild);
// the card stops above the legend, however many lines that takes
new ResizeObserver(([e]) => $('stage').style.setProperty('--foot', `${e.target.offsetHeight}px`)).observe($('legend').parentElement);
// what shows of the sheet on a phone ends with the tabs; long words take the figures to a second line
new ResizeObserver(() => { if (phone.matches) document.documentElement.style.setProperty('--peek', `${document.querySelector('.tabs').getBoundingClientRect().bottom - $('panel').getBoundingClientRect().top}px`); }).observe(document.querySelector('.sign'));
// and starts below the buttons, which take two rows on a narrow map
new ResizeObserver(([e]) => $('stage').style.setProperty('--head', `${e.target.offsetHeight}px`)).observe(document.querySelector('.map-top'));
on('zoomIn', 'click', () => engine().zoomBy(1));
on('zoomOut', 'click', () => engine().zoomBy(-1));
// On a phone one button holds the kind of map and the labels, which on a wide screen stand on the map.
const baseBox = document.querySelector('.base'), phone = matchMedia('(max-width: 860px)');
function openLayers(open) {
  $('labelDock').classList.toggle('open', open);
  $('layersBtn').setAttribute('aria-expanded', open);
}
const placeBase = () => { phone.matches ? $('labelDock').prepend(baseBox) : document.querySelector('.map-bottom').append(baseBox); openLayers(false); };
phone.addEventListener('change', placeBase);
placeBase();
on('layersBtn', 'click', () => openLayers(!$('labelDock').classList.contains('open')));
document.addEventListener('pointerdown', e => { if (!e.target.closest('#labelDock, #layersBtn')) openLayers(false); });
$('labelDock').addEventListener('keydown', e => { if (e.key === 'Escape' && phone.matches) { openLayers(false); $('layersBtn').focus(); } });
on('legend', 'click', e => {
  const b = e.target.closest('.leg-more');
  if (b) b.setAttribute('aria-expanded', $('legend').classList.toggle('open'));
});
pickFrom('labelDock', 'label', m => { state.labelMode = m; save(); engine().setBase(); drawMap(); });
// Redraw as well: on Google the China offset differs between road and satellite layers.
pickFrom('basemap', 'base', b => { state.base = b; save(); engine().setBase(); drawMap(); });

on('engineBtn', 'click', () => { openLayers(false); openEngineDialog(); });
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

// ===================================================================== welcome card
// What the site is and what it can do: once for everyone, those who came before it too, and again from the question mark.
// A shared trip opens without it, since whoever sent the link has said what it is; the card waits for the next visit.
function renderHello() {
  $('helloPrefs').textContent = t('helloPrefs', { more: t('planMore') });
  $('helloFree').textContent = t('helloFree', { xp: t('xpButton') });
  $('helloLook').textContent = t(state.started ? 'helloBack' : 'planLook');
  $('helloLang').value = state.lang;
}
function openHello() {
  renderHello();
  $('helloDialog').showModal();
  $('helloTitle').focus();
}
// Starting plans a trip. The first time, and whenever there is no start yet, it goes straight on to choosing one.
function startFromHello() {
  const first = !state.started;
  $('helloDialog').close();
  openPlan(first ? { first: true } : {});
  if (!draft.origin) openPicker('planOrigin');
}
on('helloBtn', 'click', openHello);
on('helloDialog', 'click', e => {
  if (e.target === e.currentTarget || e.target.closest('[data-close]')) return $('helloDialog').close();
  if (e.target.closest('#helloStart')) startFromHello();
});
on('helloLang', 'change', e => { $('langSelect').value = e.target.value; $('langSelect').dispatchEvent(new Event('change')); });
// Put aside, it is not shown again and nor are the questions after it; starting leaves those to the plan.
on('helloDialog', 'close', () => { state.hello = true; if (!$('planDialog').open) state.started = true; save(); });

// ===================================================================== start
$('langSelect').innerHTML = $('planLang').innerHTML = $('helloLang').innerHTML = LANGS.map(([v, n]) => `<option value="${v}">${n}</option>`).join('');
applyLanguage();
showTab('trip');
leafletEngine.show(true);
leafletEngine.setBase();
listData();
tripChanged();
$('intro').remove();
// Only one view at the start: Leaflet begins to zoom a moment later, and would leave a route opened by a link for the view before it.
if (!openShared() && !openFromPage()) {
  fitRoute();
  if (!state.hello) openHello();
  else if (!state.started) openPlan({ first: true });
}
loadRates();
document.fonts?.ready.then(() => engine().tidy());

// ===================================================================== the rest of the data
// Lists made from it once, and again when more has come.
function listData() {
  sightCities = [...new Set([...Object.keys(CITY_MICRO), ...Object.keys(CITY_ATTRACTIONS)])]; // not every city has safety zones
  clearSights = Object.entries(CITY_ATTRACTIONS).flatMap(([id, list]) => list.filter(a => a.zoom).map(a => ({ id, a })));
  parkIds = Object.keys(POIS).filter(hasPark);
  RIDES = Object.entries(AIR.rides).flatMap(([stop, list]) => list.map((r, i) => ({ ...r, stop, i })));
  HOP_KEYS = Object.keys(HOPS.routes).filter(k => HOPS.routes[k].airlines.length);
}
// More data has come: what is on the screen is drawn again with it.
function arrived(part) {
  if (part === 'english' && inChinese()) return renderNews();
  listData();
  sightIndex = landsFor = null;
  if (part === 'routes') {
    Object.assign(core, createCore(DATA));
    tourTrips.clear();
    tripChanged();
    if ($('planDialog').open) renderPlan();
  } else {
    if (state.card) { loadLive(state.card.id); loadWeather(state.card.id); }
    loadTripWeather();
    redraw();
  }
  if ($('originDialog').open) renderOrigin();
  if ($('exportDialog').open) renderExport();
  renderNews();
}
on('news', 'click', e => { if (e.target.closest('button')) location.reload(); });
for (const x of ['online', 'offline']) addEventListener(x, () => { renderNews(); if (x === 'online') { tileErrors = 0; engine().setBase(); } });

// ===================================================================== without a signal
// The page keeps itself on the device, see sw.js.
async function keepPage() {
  if (!navigator.serviceWorker || !/^https?:$/.test(location.protocol)) return;
  try {
    navigator.serviceWorker.addEventListener('message', e => { kept = !!e.data.kept; renderKept(); });
    await navigator.serviceWorker.register('sw.js');
    (await navigator.serviceWorker.ready).active.postMessage({ version: document.querySelector('meta[name=version]').content, spare: !!navigator.connection?.saveData });
  } catch { /* the site works without it */ }
}
function renderKept() {
  const apple = /iPhone|iPad/.test(navigator.userAgent) || /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1;
  $('kept').hidden = !kept;
  $('kept').textContent = [t('keptNote'), apple && !navigator.standalone && t('keptApple')].filter(Boolean).join(' ');
}
function ended() {
  renderNews();
  if (HERE.has('english')) keepPage();
}
return { arrived, ended };
