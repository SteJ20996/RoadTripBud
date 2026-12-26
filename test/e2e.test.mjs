// Drives the built page in Chromium: npm run build && npm run test:e2e  (needs Playwright)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
// Served from a made-up https address, as on the live site: scripts that run before a file:// page cannot see its saved state.
const PAGE = 'https://page.test/', HTML = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const VERSION = readFileSync(new URL('../version.txt', import.meta.url), 'utf8');
const FAKE = readFileSync(new URL('fake-google.js', import.meta.url), 'utf8');
const D = JSON.parse(readFileSync(new URL('../data/sjrt01_full_geo_data.json', import.meta.url), 'utf8'));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const KEY = 'test-key-not-real-0123456789-abcdef';

let browser;
before(async () => { browser = await chromium.launch(); });
after(() => browser.close());

// What the parks' own road layers answer: one closed road, or a failure.
const CLOSED = { features: [{ properties: { road_names: "['Tioga Road']", description: 'Closed for the season.' }, geometry: { type: 'LineString', coordinates: [[-119.7, 37.86], [-119.5, 37.85], [-119.3, 37.9]] } }] };

// Three days of forecast from today on, and one warning.
const WARNING = { features: [{ properties: { event: 'Winter Storm Warning', status: 'Actual', messageType: 'Alert', ends: new Date(Date.now() + 864e5).toISOString() } }] };
const RATES = { result: 'success', time_last_update_unix: Math.floor(Date.now() / 1e3) - 3600, time_next_update_unix: Math.floor(Date.now() / 1e3) + 8e4, rates: { USD: 1, TWD: 32, JPY: 160, EUR: 0.8, CNY: 7 } };
const FORECAST = { properties: { timeseries: Array.from({ length: 96 }, (_, i) => ({ time: new Date(Math.floor(Date.now() / 864e5) * 864e5 + i * 36e5).toISOString(),
  data: { instant: { details: { air_temperature: i % 24 - 5, wind_speed: 14 } }, next_1_hours: { summary: { symbol_code: 'lightsnow' }, details: { precipitation_amount: 0.2 } } } })) } };

const BATCHES = ['world_stops', 'more_stops', 'asia_stops'].map(f => Object.values(JSON.parse(readFileSync(new URL(`../data/${f}.json`, import.meta.url), 'utf8')).stops));
const NAMES = Object.fromEntries(['asia_stops', 'world_stops'].flatMap(f => Object.entries(JSON.parse(readFileSync(new URL(`../data/${f}.json`, import.meta.url), 'utf8')).stops)).map(([id, s]) => [id, s.name.split(' ')[0]]));
const ADDED = BATCHES.flat().length, ADVISED = BATCHES.flat().filter(p => p.advisory?.level === 'essential').length; // in no preset
// Most tests begin with a trip. `state: null` is a first visit, which has none.
const TRIP = { hello: true, lang: 'zh-TW', rangeSet: false, origin: 'la', selected: ['la', 'lv', 'vof', 'zion', 'bryce', 'hb', 'ac', 'mv', 'gc', 'sedona', 'phx', 'hoover'], states: ['CA', 'NV', 'UT', 'AZ'] };
async function open(t, { state = {}, phone, locale = 'en-US', google, roads = CLOSED, weather = true, rates = true, tilesUpTo = 99, hash = '', ...more } = {}) {
  const ctx = await browser.newContext({ locale, serviceWorkers: 'block', ...(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 800 } }) });
  ctx.setDefaultTimeout(8000);
  const page = await ctx.newPage(), errors = [], urls = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !(tilesUpTo < 99 && /404/.test(m.text())) && !(!rates && /ERR_FAILED/.test(m.text()))) errors.push(m.text()); });
  await ctx.route(/^https?:/, r => {
    const u = r.request().url();
    if (u.split('#')[0] === PAGE) return r.fulfill({ contentType: 'text/html; charset=utf-8', body: HTML });
    urls.push(u);
    if (+u.match(/arcgisonline.*\/tile\/(\d+)/)?.[1] > tilesUpTo) return r.fulfill({ status: 404 });
    if (u.includes('arcgisonline')) return r.fulfill({ contentType: 'image/png', body: PNG });
    if (google && u.includes('maps.googleapis.com')) return r.fulfill({ contentType: 'text/javascript', body: FAKE });
    if (u.includes('services1.arcgis.com')) return r.fulfill({ json: u.includes('/query') ? roads || {} : { editingInfo: { lastEditDate: Date.now() } }, headers: { 'access-control-allow-origin': '*' } });
    if (weather && u.includes('api.met.no')) return r.fulfill({ json: FORECAST, headers: { 'access-control-allow-origin': '*' } });
    if (rates && u.includes('open.er-api.com')) return r.fulfill({ json: RATES, headers: { 'access-control-allow-origin': '*' } });
    if (weather && u.includes('api.weather.gov')) return r.fulfill({ json: WARNING, headers: { 'access-control-allow-origin': '*' } });
    return r.abort();
  });
  if (state) await page.addInitScript(s => { if (!localStorage.sjrt01_state) localStorage.sjrt01_state = JSON.stringify(s); }, { ...TRIP, ...state });
  if ('says' in more) await page.addInitScript(([says, saved]) => {
    for (const [k, v] of [['languages', says], ['language', says?.[0] || '']]) Object.defineProperty(navigator, k, { get: () => v });
    if (saved && !localStorage.sjrt01_state) localStorage.sjrt01_state = saved;
  }, [more.says, more.saved]);
  await page.goto(PAGE + hash);
  await page.waitForSelector('#dayList > *', { state: 'attached' });
  t.after(async () => { await ctx.close(); assert.deepEqual(errors, []); });
  page.urls = urls;
  return page;
}
const text = (page, sel) => page.locator(sel).first().innerText();
const fly = async (page, id) => {
  await page.selectOption('#flySelect', id);
  await page.waitForFunction(() => +document.getElementById('zoomLevel').textContent >= 10);
  await page.waitForTimeout(300);
};
async function useGoogle(page) {
  await page.click('#engineBtn');
  await page.check('#engineGoogle');
  await page.fill('#keyInput', KEY);
  await page.click('#keyForm button[type=submit]');
  await page.waitForFunction(() => document.getElementById('engineName').textContent === 'Google');
}
// The page from a server of its own, for what depends on how it arrives and on the worker that keeps it. `on.page` answers for the page.
async function serve(t, page) {
  const on = { page: page || (r => r.end(HTML)), version: r => r.end(VERSION), asked: [] }, file = p => readFileSync(new URL(`../${p}`, import.meta.url));
  const srv = createServer((q, r) => {
    const path = q.url.split('?')[0];
    on.asked.push(path);
    r.setHeader('content-type', path === '/' ? 'text/html; charset=utf-8' : path === '/sw.js' ? 'text/javascript' : 'text/plain');
    r.setHeader('cache-control', 'public, max-age=0, must-revalidate'); // as Cloudflare sends it
    if (path === '/') return on.page(r);
    if (path === '/version.txt') return on.version(r);
    if (path === '/sw.js') return r.end(file('sw.js'));
    r.statusCode = 404;
    r.end();
  });
  await new Promise(ok => srv.listen(0, ok));
  on.url = `http://localhost:${srv.address().port}/`;
  on.close = () => { srv.closeAllConnections(); srv.close(); };
  t.after(on.close);
  return on;
}
async function visitor(t, state, more = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, ...more }), errors = [];
  ctx.setDefaultTimeout(8000);
  await ctx.route(/^https:/, r => r.request().url().includes('arcgisonline') ? r.fulfill({ contentType: 'image/png', body: PNG }) : r.abort());
  if (state) await ctx.addInitScript(x => { if (!localStorage.sjrt01_state) localStorage.sjrt01_state = JSON.stringify(x); }, { ...TRIP, ...state });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(e.message));
  t.after(async () => { await ctx.close(); assert.deepEqual(errors, []); });
  return page;
}
const kept = page => page.waitForSelector('#kept:not([hidden])');
const opts = { concurrency: 4 };

test('browser', opts, async s => {
  await Promise.all([
    s.test('add, remove and set start from the card', async t => {
      const p = await open(t);
      const before = +await text(p, '#figStops');
      await p.click('#tab-places');
      await p.click('#placeList [data-open=sf]');
      await p.click('#card [data-card=toggle]');
      assert.equal(+await text(p, '#figStops'), before + 1);
      await p.click('#card [data-card=toggle]');
      assert.equal(+await text(p, '#figStops'), before);
      await p.click('#card [data-card=origin]');
      assert.equal(await text(p, '#originName'), '舊金山');
      assert.equal(await p.locator('#card [data-card=toggle]').count(), 0);
      await p.keyboard.press('Escape');
      assert.ok(await p.locator('#card').isHidden());
    }),
    s.test('a map pin opens its card', async t => {
      const p = await open(t);
      await p.locator('#leafletMap .pin', { hasText: /^12$/ }).click();
      assert.match(await text(p, '#cardTitle'), /鳳凰城/);
    }),
    s.test('every preset applies', async t => {
      const p = await open(t);
      await p.click('#tab-places');
      const res = await p.evaluate(() => {
        const out = {};
        for (const g of [...document.querySelectorAll('[data-group]')].map(b => b.dataset.group)) {
          document.querySelector(`[data-group=${g}]`).click();
          for (const id of [...document.querySelectorAll('[data-preset]')].map(b => b.dataset.preset)) {
            document.querySelector(`[data-preset=${id}]`).click();
            out[id] = +document.getElementById('figStops').textContent;
          }
        }
        return out;
      });
      assert.equal(Object.keys(res).length, 52);
      assert.equal(res.all_global, 317 + 39 + ADDED - ADVISED);
      assert.equal(res.ea_jp, 13, 'a classic loop stays one that can be driven');
      assert.equal(res.all_na, 181 + 39);
      assert.equal(res.sa_patagonia, 5);
    }),
    s.test('all nine languages, and label modes leave the interface alone', async t => {
      const p = await open(t, { state: { origin: 'tokyo', selected: ['tokyo', 'kyoto', 'nikko'], states: [], group: 'EA' } });
      const seen = new Set();
      for (const l of ['zh-TW', 'zh-CN', 'en', 'ko', 'ja', 'fr-FR', 'es-MX', 'pt-BR', 'ar']) {
        await p.selectOption('#langSelect', l);
        seen.add(await text(p, '#tab-prefs') + await text(p, '#overviewBtn'));
        assert.equal(await p.evaluate(() => [...document.querySelectorAll('[data-t]')].filter(e => !e.textContent && !['contentNote', 'englishNote'].includes(e.dataset.t)).length), 0);
      }
      assert.equal(seen.size, 9);
      assert.equal(await p.locator('#langSelect option').count(), 9);
      await p.selectOption('#langSelect', 'en');
      const tab = await text(p, '#tab-trip');
      const start = () => p.evaluate(() => [...document.querySelectorAll('#leafletMap .lbl:not(.day)')].map(e => e.textContent));
      assert.ok((await start()).includes('Tokyo'));
      await p.click('[data-label=local]');
      assert.ok((await start()).includes('東京'));
      assert.equal(await text(p, '#tab-trip'), tab);
      await p.click('[data-label=none]');
      assert.equal((await start()).length, 0);
      assert.ok(p.urls.some(u => u.includes('World_Shaded_Relief')));
    }),
    s.test('Simplified Chinese leaves no Traditional characters', async t => {
      const p = await open(t, { state: { lang: 'zh-CN' } });
      await p.click('#tab-places');
      await p.fill('#placeSearch', '乾坤');
      assert.match(await text(p, '#placeList'), /乾坤湾/); // 乾 is written 干 in other words
      for (const id of ['la', 'nyc']) {
        await p.fill('#placeSearch', D.POIS[id].name.split(' ').slice(1).join(' '));
        await p.click(`#placeList [data-open=${id}]`);
        assert.doesNotMatch(await p.locator('#app').innerText(), /[園區國門車點際應時間開館預約話實灣億導覽訊]/);
      }
    }),
    s.test('zooming into a city shows zones and fades the route to 0.34', async t => {
      const p = await open(t);
      const strokes = () => p.evaluate(() => [...document.querySelectorAll('#leafletMap .leaflet-overlay-pane path')].map(e => [e.getAttribute('stroke'), +e.getAttribute('stroke-opacity'), e.getAttribute('stroke-dasharray')]));
      const zones = () => p.locator('#leafletMap .leaflet-zones-pane path').count();
      assert.equal(await zones(), 0);
      assert.ok((await strokes()).some(x => x[1] === 0.94));
      await fly(p, 'la');
      assert.ok(await zones() >= D.CITY_MICRO.la.zones.length);
      const inCity = await strokes();
      assert.ok(inCity.filter(x => x[0] !== '#ffffff').every(x => x[1] === 0.34));
      assert.ok(inCity.every(x => !x[2]), 'roads stay solid; dashes mean water');
      assert.ok(await p.locator('.lbl.zone.t-danger:not(.off)', { hasText: 'Skid Row' }).count(), 'red zone label is visible');
      assert.match(await text(p, '#legend'), /10–39/);
      await p.click('#overviewBtn');
      await p.waitForFunction(() => +document.getElementById('zoomLevel').textContent < 10);
      assert.equal(await zones(), 0);
    }),
    s.test('hours sliders respect each other and split long drives', async t => {
      const p = await open(t, { state: { origin: 'santiago', selected: ['santiago', 'atacama', 'uyuni', 'patagonia_cl', 'elcalafate'], states: [], group: 'SA' } });
      assert.ok(await p.locator('.stop.night').count() > 0);
      await p.click('#tab-prefs');
      await p.fill('#idealSlider', '10');
      assert.equal(await p.inputValue('#limitSlider'), '10');
      await p.fill('#limitSlider', '5');
      assert.equal(await p.inputValue('#idealSlider'), '5');
    }),
    s.test('driving hours change the route on the map', async t => {
      const shape = p => p.$$eval('#leafletMap .leaflet-overlay-pane path', l => l.map(e => e.getAttribute('d')).join());
      const slide = (p, v) => p.$eval('#idealSlider', (el, v) => { el.value = v; for (const e of ['input', 'change']) el.dispatchEvent(new Event(e, { bubbles: true })); }, v);
      const figures = async p => [+await text(p, '#figDays'), +await text(p, '#figStops')];
      // a trip the planner picked: same days, other stops
      const p = await open(t, { state: null, locale: 'zh-TW' });
      await p.click('#helloStart'); // straight to choosing a start
      await p.fill('#originSearch', '洛杉磯');
      await p.keyboard.press('Enter');
      await p.click('#planApply');
      await p.click('#tab-prefs');
      await slide(p, 4);
      const [days, few] = await figures(p), near = await shape(p);
      await slide(p, 9);
      const [same, more] = await figures(p);
      assert.equal(same, days);
      assert.ok(more > few, `${more} stops at 9 hours, ${few} at 4`);
      assert.notEqual(await shape(p), near);
      assert.match(await text(p, '#toast'), /每天開 9/);
      const tags = await p.locator('#leafletMap .lbl.day').allTextContents();
      assert.equal(tags.length, days);
      assert.match(tags[0], /^第 1 天 [\d.]+/);
      // stops chosen by hand: same stops, other number of days
      const q = await open(t, { state: { origin: 'nyc', selected: ['nyc', 'boston', 'acadia', 'montreal', 'toronto'], tripDays: 5 } });
      await q.click('#tab-prefs');
      await slide(q, 10);
      const [short, stops] = await figures(q);
      await slide(q, 3);
      const [long, still] = await figures(q);
      assert.equal(still, stops);
      assert.ok(long > short, `${long} days at 3 hours, ${short} at 10`);
      assert.equal(await q.locator('#leafletMap .bed').count(), await q.locator('.stop.night').count() / 2, 'nights on the way are on the map');
      // a phone hides the map behind the sheet
      const m = await open(t, { phone: true });
      await m.click('#tab-prefs');
      await m.click('#hoursSee');
      assert.equal(await m.locator('#panel.open').count(), 0);
    }),
    s.test('social links carry a real tag', async t => {
      const p = await open(t);
      await p.click('#tab-places');
      await p.fill('#placeSearch', 'Cancún');
      await p.click('#placeList [data-open=cancun]');
      const hrefs = await p.locator('.social a').evaluateAll(a => a.map(x => x.href));
      assert.equal(hrefs.length, 4);
      assert.ok(hrefs[3].includes('/tags/cancunroadtrip/'), hrefs[3]);
    }),
    s.test('researched cities show zones, sights, sources and the date checked', async t => {
      const p = await open(t);
      assert.match(await text(p, '#flySelect option'), /\(77\)/);
      await fly(p, 'berlin');
      assert.ok(await p.locator('#leafletMap .leaflet-zones-pane path').count() >= 4);
      await p.click('#tab-places');
      await p.fill('#placeSearch', 'Berlin');
      await p.click('#placeList [data-open=berlin]');
      const card = p.locator('#card');
      assert.match(await card.innerText(), /資料來源/);
      assert.match(await card.innerText(), /2026年12月23日 查證/);
      await card.locator('[data-sight]').first().click();
      assert.match(await card.innerText(), /最後入場與截停/);
      assert.match(await card.innerText(), /資料來源/);
    }),
    s.test('a park shows its guide, its pins, and a switch for campgrounds', async t => {
      const p = await open(t); // seeding state here would overwrite it again on reload
      await p.selectOption('#langSelect', 'en');
      await p.click('#tab-prefs');
      await p.check('#travelRv');
      await p.click('#tab-places');
      await p.fill('#placeSearch', 'Yosemite');
      await p.click('#placeList [data-open=yose]');
      const card = p.locator('#card');
      assert.match(await card.innerText(), /Stay at least 46 m \(50 yd\) away/);
      await card.locator('[data-section=entrances] summary').click();
      const south = card.locator('[data-section=entrances] li', { hasText: 'South Entrance' });
      assert.match(await south.innerText(), /Approximate pin/);
      assert.match(await card.innerText(), /Upper Pines/);
      assert.match(await card.innerText(), /Fits, limit 10\.6 m \(35 ft\)/);
      await card.locator('[data-card=toggle]').click(); // redrawing the card keeps the section open
      assert.ok(await card.locator('[data-section=camps][open]').count());
      await card.locator('[data-card=park]').click();
      await p.waitForFunction(() => +document.getElementById('zoomLevel').textContent >= 10);
      await p.waitForTimeout(400);
      const pins = k => p.locator(`#leafletMap .spot.${k}`).count();
      assert.ok(await pins('gate') >= 3 && await pins('scenic') >= 4 && await pins('camp') >= 5);
      assert.ok(!(await p.locator('#legend').innerText()).includes('80'), 'no zone colours where there are no zones');
      await p.uncheck('#campToggle');
      assert.equal(await pins('camp'), 0);
      assert.ok(await pins('scenic') >= 4);
      await p.reload();
      assert.equal(await p.evaluate(() => JSON.parse(localStorage.sjrt01_state).camps), false);
    }),
    s.test('a park added later is found, scored as an estimate, and dates nobody published are marked', async t => {
      const p = await open(t, { state: { lang: 'en' } });
      await p.click('#tab-places');
      assert.match(await p.getAttribute('#placeSearch', 'placeholder'), new RegExp(317 + 39 + ADDED));
      await p.fill('#placeSearch', 'Letchworth');
      await p.click('[data-open=letchworth]');
      const card = await p.locator('#card').textContent();
      assert.match(card, /Safety \(estimate\)/);
      assert.match(card, /estimated: the park only says closed in winter/);
      assert.doesNotMatch(card, /The details below are older/);
      await p.click('[data-card=toggle]');
      assert.match(await p.locator('#dayList').textContent(), /Letchworth/);
    }),
    s.test('hotel or RV changes the overnight advice and checks the vehicle length', async t => {
      const p = await open(t);
      const days = () => p.locator('#dayList .sleep').allTextContents(); // off-screen days have no innerText
      assert.ok((await days()).some(x => /適合過夜的街區/.test(x)) && !(await days()).some(x => /營地/.test(x)));
      await p.click('#tab-prefs');
      await p.check('#travelRv');
      await p.click('#tab-trip');
      assert.ok((await days()).some(x => /過夜營地[\s\S]*(放得下|車長上限)/.test(x)), (await days()).join('|'));
      assert.ok((await days()).some(x => /直線約 \d+/.test(x)), 'a campground outside the stop shows how far it is');
      const fits = async () => { await p.click('#tab-places'); await p.fill('#placeSearch', '優勝美地'); await p.click('#placeList [data-open=yose]'); return p.locator('#card b.fit0').count(); };
      const at25 = await fits();
      await p.keyboard.press('Escape');
      await p.click('#tab-prefs');
      await p.locator('#rvLenSlider').fill('40');
      assert.match(await text(p, '#rvLenOut'), /12\.1 m \(40 ft\)/);
      const at40 = await fits();
      assert.ok(at25 > at40, `${at25} then ${at40}`);
      assert.match(await text(p, '#card'), /放不下/);
      await p.reload();
      await p.click('#tab-prefs');
      assert.ok(await p.isChecked('#travelRv'));
    }),
    s.test('where Esri has no close-up tiles, the last real one is enlarged', async t => {
      const p = await open(t, { tilesUpTo: 13 });
      await fly(p, 'chongqing');
      await p.waitForFunction(() => { const l = [...document.querySelectorAll('#leafletMap .leaflet-tile img')]; return l.length > 4 && l.every(i => i.naturalWidth && i.offsetWidth === 512 && i.src.includes('/tile/13/')); });
      const tiles = await p.locator('#leafletMap .leaflet-tile img').evaluateAll(els => els.map(i => ({ z: +i.src.match(/tile\/(\d+)/)[1], w: i.offsetWidth, ok: i.naturalWidth > 0 })));
      assert.ok(tiles.length > 4 && tiles.every(x => x.ok && x.z === 13 && x.w === 512), JSON.stringify(tiles.slice(0, 5)));
      assert.ok(!(await p.locator('#toast').innerText()).trim());
    }),
    s.test('the start is picked by region, state and place, and a far start offers a nearby trip', async t => {
      const p = await open(t);
      const go = sel => p.click(`#originBody ${sel}`);
      await p.click('#originBtn');
      assert.match(await text(p, '#originBody'), /美國西部[\s\S]*加州[\s\S]*16 站[\s\S]*美國東北部[\s\S]*加拿大[\s\S]*墨西哥/);
      await go('[data-area=CA]');
      assert.equal(await text(p, '#originTitle'), '加州');
      assert.equal(await p.locator('#originBody [data-origin]').count(), 20, 'its 16 stops and 4 cruise ports');
      assert.match(await text(p, '#originBody'), /郵輪港口[\s\S]*Port of Los Angeles|郵輪港口[\s\S]*洛杉磯/);
      await p.click('#originBack');
      await p.click('#originRegions [data-region=EA]');
      await go('[data-area=EA-KR-S]');
      await go('[data-origin=seoul]');
      assert.match(await text(p, '#originBody'), /公里|英里/);
      await p.click('[data-far=near]');
      assert.equal(await text(p, '#originName'), '首爾');
      const stops = await p.evaluate(() => JSON.parse(localStorage.sjrt01_state).selected);
      assert.ok(stops.length >= 5 && !stops.includes('la') && !stops.includes('lv'), stops.join());
      await p.click('#originBtn');
      assert.match(await text(p, '#originBody'), /最近用過\s*洛杉磯/);
      await p.fill('#originSearch', '德國');
      // every stop in Germany, and the odd one that names Germany in its own text
      const ports = Object.values(JSON.parse(readFileSync(new URL('../data/cruise.json', import.meta.url), 'utf8')).ports).filter(x => x.country === 'DE').length;
      const germany = [...Object.values(D.POIS), ...BATCHES.flat()].filter(x => x.state === 'EU-DE').length + ports, found = await p.locator('#originBody [data-origin]').count();
      assert.ok(found >= germany && found <= germany + 3, `${found} for ${germany} in Germany`);
      await p.click('#originDialog [data-close]');
      assert.ok(await p.locator('#originDialog').isHidden());
      assert.equal(await text(p, '#originName'), '首爾');
    }),
    s.test('a city card lists food from other cuisines too, with what to eat and its sources', async t => {
      const p = await open(t, { state: { origin: 'nyc', selected: ['nyc'], started: true, group: 'NA', states: [] } });
      await p.click('[data-tab=places]');
      await p.click('#placeList [data-open=nyc]');
      const food = await text(p, '#card .foods');
      assert.match(food, /法拉盛/);
      assert.match(food, /Katz's Delicatessen[\s\S]*1888年創立的猶太熟食店/);
      assert.match(await text(p, '#card .body'), /美食：在地與各國菜系/);
      assert.ok(await p.locator('#card .foods + .src a[href^="https://katzsdelicatessen.com"]').count());
    }),

    s.test('a card gives the emergency numbers, and what the city, the state and the country say about a motorway breakdown', async t => {
      const p = await open(t, { state: { origin: 'nyc', selected: ['nyc', 'philadelphia'], started: true, group: 'NA', states: [] } });
      await p.click('[data-tab=places]');
      await p.click('#placeList [data-open=nyc]');
      const box = p.locator('#card .guide.sos');
      assert.match(await box.locator('summary').first().innerText(), /緊急電話與道路救援\s*911/);
      await box.locator('summary').first().click();
      const all = await box.innerText();
      assert.match(all, /911\s*警察、救護、消防/);
      assert.match(all, /紐約市：高速公路上出事[^]*DARP[^]*\$125[^]*紐約州：高速公路上出事[^]*Thruway[^]*美國：高速公路上出事/);
      assert.ok(await box.locator('a[href="tel:18008422233"]').count(), 'the Thruway line can be dialled');
      assert.ok(await box.locator('.src a[href^="https://www.nyc.gov/"]').count());
      await box.locator('details.home summary').click();
      assert.match(await box.locator('details.home li').first().innerText(), /臺灣外交部/, 'the consular line of the language comes first');
      await p.click('[data-card=close]');
      await p.click('[data-tab=trip]');
      await p.click('#tripTools [data-tool=export]');
      const full = await p.inputValue('#exportText');
      assert.match(full, /美國\n[^]*- 高速公路上出事：緊急撥 911/);
      assert.match(full, /紐約市：高速公路上出事：紐約市高速公路事故由市府指定/);
      assert.match(full, /各國駐外急難專線：臺灣外交部/);
      const [, abroad] = await (async () => { const q = await open(t, { state: { lang: 'pt-BR' } }); await q.click('#tripTools [data-tool=export]'); return (await q.inputValue('#exportText')).match(/Plantões consulares por nacionalidade: (.*)/); })();
      assert.match(abroad, /^Portugal .*\+351 96 170 64 72$/, 'the country is named in the language of the reader, and no other country follows');
    }),

    s.test('China and Japan are listed by region, and a country saved earlier still shows its places', async t => {
      const p = await open(t, { state: { origin: 'shanghai', selected: ['shanghai', 'hangzhou'], states: ['EA-JP'], group: 'EA' } });
      await p.click('#originBtn');
      assert.match(await text(p, '#originBody'), /中國\s*北京[\s\S]*上海[\s\S]*雲南[\s\S]*日本\s*北海道[\s\S]*關西/);
      // a province with one stop leads straight to it, the others open their list
      assert.match(await text(p, '#originBody [data-origin=shanghai][aria-current=true]'), /上海/);
      await p.click('#originBody [data-area=EA-CN-YN]');
      assert.equal(await text(p, '#originTitle'), '雲南');
      assert.ok(await p.locator('#originBody [data-origin=kunming]').isVisible());
      assert.equal(await p.locator('#originBody [data-origin=guangzhou]').count(), 0);
      await p.click('#originDialog [data-close]');
      await p.click('[data-tab=places]');
      const on = await p.locator('#stateList [aria-pressed=true]').evaluateAll(l => l.map(b => b.dataset.state));
      assert.ok(on.length === 11 && on.every(s => s.startsWith('EA-JP-')), on.join());
      assert.match(await text(p, '#stateList [data-state=EA-JP-H]'), /日本 北海道/);
      await p.click('#clearFilter');
      const north = readFileSync(new URL('../data/areas.txt', import.meta.url), 'utf8').match(/^EA-CN-HL\|.*\|(.+)$/m)[1].split(',');
      await p.click('#stateList [data-state=EA-CN-HL]');
      assert.equal(await p.locator('#placeList [data-open]').count(), north.length);
      assert.match(await text(p, '#placeList'), /哈爾濱\s*中國 黑龍江/);
      await p.click('#placeList [data-open=harbin]');
      assert.match(await text(p, '#card .body'), /外國駕照\s*中國大陸不能直接用境外駕照開車/);
      await p.click('#card [data-card=close]');
    }),
    s.test('park and ride: where to leave the car, on the card, on the map and in the day list', async t => {
      const lots = JSON.parse(readFileSync(new URL('../data/transit.json', import.meta.url), 'utf8')).cities;
      const p = await open(t, { state: { origin: 'lyon', end: 'paris', selected: ['lyon', 'paris'], states: [], group: 'EU' } });
      const tip = p.locator('#dayList .tip [data-open=paris]');
      assert.ok((await tip.textContent()).includes(lots.paris.park[0].name));
      await tip.click();
      assert.equal(await p.locator('#card .lots > li').count(), lots.paris.park.length);
      assert.match(await text(p, '#card .body'), /停車換乘/);
      const ride = p.locator('#card .lots a[href*="travelmode=transit"]').first();
      assert.match(await ride.getAttribute('href'), new RegExp(`origin=${lots.paris.park[0].lat},${lots.paris.park[0].lon}&destination=48`));
      await p.click('#card [data-card=lots]');
      await p.waitForFunction(n => document.querySelectorAll('#leafletMap .spot.lot').length >= n, lots.paris.park.length);
      assert.match(await text(p, '#legend'), /停車換乘/);
    }),
    s.test('public transport in mainland China opens Amap, elsewhere Google Maps, also for cities without a car park', async t => {
      const p = await open(t, { state: { origin: 'shanghai', selected: ['shanghai'], states: [], group: 'EA' } });
      const link = async id => {
        await p.click('[data-tab=places]');
        await p.fill('#placeSearch', D.POIS[id].name.split(' ').slice(1).join(' '));
        await p.locator(`#placeList [data-open=${id}]`).first().click();
        return p.locator('#card a', { hasText: '查搭車路線' }).first().getAttribute('href');
      };
      const [lon, lat] = (await link('shanghai')).match(/^https:\/\/uri\.amap\.com\/navigation\?.*to=([\d.]+),([\d.]+)&mode=bus$/).slice(1).map(Number);
      assert.ok(Math.abs(lon - D.POIS.shanghai.lon - 0.0045) < 0.002 && Math.abs(lat - D.POIS.shanghai.lat + 0.0019) < 0.002, 'shifted for Chinese maps');
      assert.equal(await link('phx'), `https://www.google.com/maps/dir/?api=1&destination=${D.POIS.phx.lat},${D.POIS.phx.lon}&travelmode=transit`);
    }),
    s.test('the end is set from the header or a card, swapped, and turned back into a loop', async t => {
      const p = await open(t);
      const last = () => p.locator('#dayList .stop .nm').last().textContent(); // off-screen days have no innerText
      assert.equal(await last(), '洛杉磯');
      await p.click('#endBtn');
      await p.fill('#originSearch', 'san francisco');
      await p.keyboard.press('Enter');
      assert.equal(await text(p, '#endName'), '舊金山');
      assert.equal(await last(), '舊金山');
      assert.equal(await p.locator('#leafletMap .pin.end').count(), 1);
      await p.click('#tripTools [data-tool=swap]');
      assert.equal(await text(p, '#originName'), '舊金山');
      assert.equal(await last(), '洛杉磯');
      await p.reload();
      assert.equal(await text(p, '#endName'), '洛杉磯');
      await p.click('#dayList [data-open=zion]');
      await p.click('#card [data-card=end]');
      assert.equal(await text(p, '#endName'), '錫安國家公園');
      await p.click('#card [data-card=loop]');
      assert.equal(await last(), '舊金山');
      // an end across the ocean asks first
      await p.click('#endBtn');
      await p.fill('#originSearch', 'paris');
      await p.keyboard.press('Enter');
      assert.match(await text(p, '#originBody'), /只換終點/);
      await p.keyboard.press('Escape');
      assert.equal(await last(), '舊金山');
    }),

    s.test('a trip is planned from days, a must-visit and a radius', async t => {
      const p = await open(t);
      await p.click('[data-tool=plan]');
      assert.ok(await p.locator('#planMore').isHidden());
      await p.click('#planMoreBtn');
      await p.click('[data-field=planVia]');
      await p.fill('#originSearch', 'las vegas');
      await p.keyboard.press('Enter');
      const slide = (id, v) => p.$eval(id, (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, v);
      await slide('#planDaysSlider', 4);
      await slide('#planRadiusSlider', 275);
      const wide = await text(p, '#planPreview');
      assert.match(wide, /拉斯維加斯/);
      assert.equal(await p.locator('#planPreview li').count(), 4);
      await slide('#planRadiusSlider', 700);
      assert.notEqual(await text(p, '#planPreview'), wide, 'the radius changes the stops');
      await slide('#planDaysSlider', 1);
      assert.ok(await p.isDisabled('#planApply'), 'Las Vegas and back does not fit in a day');
      assert.match(await text(p, '#planSummary'), /光是開這段路/);
      await p.click('#planSummary [data-days]');
      await p.click('#planApply');
      assert.equal(await text(p, '#originName'), '洛杉磯');
      assert.ok(await p.locator('#dayList [data-open=lv]').count());
      // one way: an end is needed first
      await p.click('[data-tool=plan]');
      await p.click('[data-shape=oneway]');
      assert.ok(await p.isDisabled('#planApply'));
      await p.click('[data-field=planEnd]');
      await p.fill('#originSearch', 'san francisco');
      await p.keyboard.press('Enter');
      await slide('#planDaysSlider', 5);
      await p.click('#planApply');
      assert.equal(await text(p, '#endName'), '舊金山');
    }),

    s.test('ready-made trips: the best first, then by continent, country and state; one fills in the plan, which can still be changed', async t => {
      const p = await open(t, { state: { hello: true, started: false, lang: 'zh-TW', origin: '', selected: [], states: [] } });
      const rows = () => p.$$eval('#originBody [data-tour]:not(.none)', l => l.map(b => b.dataset.tour)), value = f => text(p, `[data-field=${f}] b`), saved = () => p.evaluate(() => JSON.parse(localStorage.sjrt01_state));
      const days = n => p.$eval('#planDaysSlider', (el, n) => { el.value = n; el.dispatchEvent(new Event('input', { bubbles: true })); }, n);
      const { top, trips } = JSON.parse(readFileSync(new URL('../data/tours.json', import.meta.url), 'utf8'));
      // someone without an idea finds them from the start picker too
      await p.click('[data-field=planOrigin]');
      await p.click('[data-ideas]');
      assert.deepEqual(await rows(), top);
      assert.match(await text(p, '#originBody'), /頂尖推薦[\s\S]*加西與洛磯山[\s\S]*約 \d+ 天[\s\S]*班夫[\s\S]*11 站[\s\S]*公里[\s\S]*開車約 \d+ 小時[\s\S]*渡輪 2 段/);
      // every route is on exactly one continent, and only countries and states with a route are offered
      let all = [];
      for (const g of ['NA', 'EU', 'EA', 'OC', 'SEA', 'MEA', 'SA']) { await p.click(`#originRegions [data-region=${g}]`); const list = await rows(); assert.ok(list.length, g); all = all.concat(list); }
      assert.deepEqual([...all].sort(), Object.keys(trips).sort());
      await p.click('#originRegions [data-region=NA]');
      assert.deepEqual(await p.$$eval('#originBody h3', l => l.map(h => h.textContent)), ['美國', '加拿大', '墨西哥']);
      assert.equal(await p.locator('#tourArea').count(), 0);
      await p.selectOption('#tourLand', 'US');
      await p.selectOption('#tourArea', 'UT');
      assert.deepEqual(await rows(), ['us_ut5', 'rockies', 'us_circle', 'sw4'], 'the one that keeps most to Utah first');
      assert.ok(await p.$eval('#tourArea', el => el === document.activeElement));
      await p.click('#originRegions [data-region=EU]');
      assert.match(await text(p, '#originBody h3'), /跨國路線/);
      assert.ok(await p.$$eval('#originBody h3', l => l.length) >= 18, 'and a heading for each country');
      await p.selectOption('#tourLand', 'FR');
      assert.deepEqual(await rows(), ['fr_normandy', 'fr_alsace', 'fr_provence', 'fr_southwest', 'eu_west']);
      assert.deepEqual(await p.$$eval('#originBody h3', l => l.map(h => h.textContent)), ['法國', '跨國路線']);
      await p.fill('#originSearch', '青海湖');
      assert.deepEqual(await rows(), ['cn_qinggan']);
      // a route says when to go, why and where that comes from, and tells when the dates chosen are outside those months
      await p.fill('#originSearch', '冰島環島');
      const season = m => [...new Intl.DateTimeFormat('zh-TW', { month: 'short' }).format(new Date(2027, m - 1, 15))].join('');
      const ring = trips.is_ring, off = [1, 2, 12].find(m => !ring.months.includes(m));
      assert.match(await text(p, '[data-tour=is_ring]'), new RegExp(`約 5 天[\\s\\S]*適合 ${season(ring.months[0])}`));
      await p.click('[data-tour=is_ring]');
      assert.match(await text(p, '.tour-note'), /^適合 [\s\S]*路線與季節參考：/);
      assert.deepEqual(await p.$$eval('.tour-note a', l => l.map(a => a.href)), ring.sources.map(([, url]) => new URL(url).href));
      assert.equal(await p.locator('.tour-note .off').count(), 0, 'no dates yet');
      await p.click('#planMoreBtn');
      const date = (y, m) => p.fill('#planMore [type=date]', `${y}-${String(m).padStart(2, '0')}-10`), year = new Date().getFullYear() + 1;
      await date(year, off);
      assert.match(await text(p, '.tour-note .off'), new RegExp(`有一段在 ${season(off)}`));
      await date(year, ring.months[Math.floor(ring.months.length / 2)]);
      assert.equal(await p.locator('.tour-note .off').count(), 0);
      await p.fill('#planMore [type=date]', '');
      await p.click('#planMoreBtn');
      // and what a driver has to know before setting out
      await p.click('[data-field=planTour]');
      await p.fill('#originSearch', '青海湖');
      await p.click('[data-tour=cn_qinggan]');
      for (const [lang, words] of [['en', /G227 .* is closed/], ['zh-TW', /G227 .*封閉/]]) {
        await p.selectOption('#planLang', lang);
        assert.match(await text(p, '.tour-note p:nth-of-type(2)'), words);
        assert.equal(await p.getAttribute('.tour-note p:nth-of-type(2) a', 'href'), trips.cn_qinggan.note[3]);
      }
      await p.click('[data-field=planTour]');
      await p.fill('#originSearch', '紐西蘭南北島');
      await p.keyboard.press('Enter');
      // one way, with its own start, end and days
      assert.deepEqual([await value('planTour'), await value('planOrigin'), await value('planEnd')], ['紐西蘭南北島自駕', '奧克蘭', '皇后鎮與瓦納卡']);
      assert.equal(await p.getAttribute('[data-shape=oneway]', 'aria-pressed'), 'true');
      assert.match(await text(p, '#planSummary'), /^\d+ 天，10 站/);
      // a start already chosen brings the routes near it to the top, and stays when the route calls there
      await p.click('[data-shape=loop]');
      await p.click('[data-field=planOrigin]');
      await p.fill('#originSearch', '大同');
      await p.keyboard.press('Enter');
      assert.equal(await value('planTour'), '挑一條', 'a start on another continent drops the route');
      await p.click('[data-field=planTour]');
      assert.match(await text(p, '#originBody'), /^大同雲岡石窟附近[\s\S]*山西與陝北古蹟[\s\S]*頂尖推薦/);
      await p.click('[data-tour=cn_shanxi]');
      assert.equal(await value('planOrigin'), '大同雲岡石窟');
      const whole = +(await text(p, '#planSummary')).match(/^(\d+) 天，10 站/)[1];
      await p.click('#planMoreBtn');
      assert.ok(await p.locator('#planRadiusSlider').isHidden(), 'no range to set: the stops are the route’s');
      await days(whole - 3);
      assert.match(await text(p, '#planPreview'), new RegExp(`${whole - 3} 天排得下其中 \\d 站。全部 10 站至少要 ${whole} 天。`));
      await p.click(`#planPreview [data-days="${whole}"]`);
      assert.match(await text(p, '#planSummary'), new RegExp(`^${whole} 天，10 站`));
      // a start near the route keeps it
      await p.click('[data-field=planOrigin]');
      await p.fill('#originSearch', '北京');
      await p.locator('#originBody [data-origin=beijing]').click();
      assert.equal(await value('planTour'), '山西與陝北古蹟');
      await days(9); // enough at 6.5 hours a day, not at 3
      await p.click('#planApply');
      let s = await saved();
      assert.deepEqual([s.origin, s.tour, s.planned, s.tripDays, s.selected.length], ['beijing', 'cn_shanxi', true, 9, 11]);
      // fewer hours a day pick again from the route alone; the link and a new plan still know it
      await p.click('#tab-prefs');
      await p.$eval('#idealSlider', el => { el.value = 3; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); });
      const stops = ['taiyuan', 'yanmenguan', 'wutaishan', 'datong', 'laoniuwan', 'qikou', 'yanan', 'hukou', 'hancheng', 'pingyao', 'beijing'];
      s = await saved();
      assert.ok(s.selected.length < 11 && s.selected.every(id => stops.includes(id)), s.selected.join());
      await p.click('#tab-trip');
      await p.click('[data-tool=plan]');
      assert.equal(await value('planTour'), '山西與陝北古蹟');
      await p.click('[data-field=planTour]');
      await p.click('#originBody [data-tour=""]');
      assert.equal(await value('planTour'), '挑一條');
      assert.equal(await value('planOrigin'), '北京');
      await p.click('[data-field=planTour]');
      const near = await rows();
      assert.ok(near.includes('cn_shanxi') && !near.includes('kr_loop') && !near.includes('ea_kr'), `only what can be driven to: ${near}`);
      await p.click('#originDialog [data-close]');
      const q = await open(t, { state: {}, hash: '#trip?o=taiyuan&s=taiyuan.pingyao&planned=true&tripDays=4&tour=cn_shanxi' });
      assert.equal(await q.evaluate(() => JSON.parse(localStorage.sjrt01_state).tour), 'cn_shanxi');
      const bad = await open(t, { state: {}, hash: '#trip?o=taiyuan&s=taiyuan.pingyao&planned=true&tour=constructor' });
      assert.equal(await bad.evaluate(() => JSON.parse(localStorage.sjrt01_state).tour), '');
    }),
    s.test('more than a month opens up once the drive is long enough, and the days come down with it', async t => {
      const p = await open(t);
      await p.click('[data-tool=plan]');
      await p.click('#planMoreBtn');
      const slide = (id, v) => p.$eval(id, (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, v);
      const days = () => p.$eval('#planDaysSlider', el => [+el.value, +el.max]);
      const cap = async () => { const [, mi, most] = (await text(p, '#planDaysCap')).match(/^總里程 ([\d,]+) 英里，最多可排 (\d+) 天/); return [+mi.replace(/,/g, ''), +most]; };
      const tier = mi => mi >= 7000 ? 90 : mi >= 5000 ? 60 : mi >= 3000 ? 45 : 30;
      await slide('#planDaysSlider', 5);
      assert.deepEqual(await days(), [5, 30], 'five days cannot drive 3,000 miles');
      assert.match(await text(p, '#planDaysCap'), /最多可排 30 天；總里程滿 3,000 英里可排到 45 天$/);
      await slide('#planRadiusSlider', 3000);
      // while a hand holds the slider only its number follows; letting go plans
      const held = await p.$eval('#planDaysSlider', el => {
        el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        el.value = 12;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        return [document.querySelector('#planDaysOut').textContent, document.querySelector('#planSummary').textContent];
      });
      assert.equal(held[0], '12 天');
      assert.match(held[1], /^5 天/);
      assert.match(await p.$eval('#planDaysSlider', el => { dispatchEvent(new PointerEvent('pointerup')); return document.querySelector('#planSummary').textContent; }), /^12 天/);
      await slide('#planDaysSlider', 30);
      let [mi, most] = await cap();
      assert.ok(mi >= 3000, 'a month across the West is a long drive');
      assert.equal(most, tier(mi));
      assert.deepEqual(await days(), [30, most]);
      assert.match(await text(p, '#planSummary'), new RegExp(`^30 天.*，${mi.toLocaleString('en')} 英里$`), 'the total is the one in the summary');
      await slide('#planDaysSlider', most);
      assert.equal((await days())[0], most);
      [mi] = await cap();
      assert.ok(tier(mi) >= most);
      // a small range cannot fill those days with driving, so they come down to what its miles allow
      await slide('#planRadiusSlider', 150);
      [mi, most] = await cap();
      assert.ok(mi < 3000);
      assert.deepEqual(await days(), [30, 30]);
      await p.click('#planApply');
      assert.ok(await p.locator('.day').count() <= 30);
    }),

    s.test('a first visit opens on a card that says what the site does, once, and the question mark brings it back', async t => {
      const p = await open(t, { state: null }), saved = q => q.evaluate(() => JSON.parse(localStorage.sjrt01_state));
      assert.ok(await p.locator('#helloDialog').isVisible());
      assert.ok(await p.locator('#planDialog').isHidden(), 'the questions wait behind the card');
      assert.equal(await p.locator('#helloDialog .hello-list li').count(), 4);
      assert.match(await text(p, '#helloPrefs'), /“Advanced preferences”/, 'the button is named as the planner labels it');
      assert.match(await text(p, '#helloFree'), /no sign-up.*“Export the trip as text”/);
      assert.equal(await text(p, '#helloLook'), 'Look at the map first');
      // its own language switch changes the whole page
      await p.selectOption('#helloLang', 'ja');
      assert.equal(await text(p, '#helloStart'), '計画を始める');
      assert.match(await text(p, '#helloPrefs'), /「詳しい条件」/);
      assert.deepEqual([await p.evaluate(() => document.documentElement.lang), await p.inputValue('#langSelect')], ['ja', 'ja']);
      await p.selectOption('#helloLang', 'en');
      // starting goes straight on to choosing a start, with the questions behind
      await p.click('#helloStart');
      assert.ok(await p.locator('#helloDialog').isHidden());
      assert.ok(await p.locator('#originDialog').isVisible());
      assert.equal(await text(p, '#planTitle'), 'Set up your trip');
      assert.ok(await p.locator('#planMoreTip').isHidden(), 'no hint before there is a route');
      await p.fill('#originSearch', 'los angeles');
      await p.keyboard.press('Enter');
      // once a route shows, a hint points at the advanced preferences, and opens them
      assert.match(await text(p, '#planMoreTip'), /^Your route is ready\..*“Advanced preferences”/);
      await p.click('#planMoreTip');
      assert.ok(await p.locator('#planMore').isVisible());
      assert.ok(await p.locator('#planMoreTip').isHidden());
      assert.equal(await p.evaluate(() => document.activeElement.id), 'planMoreBtn', 'the focus is not lost with the hint');
      await p.click('#planApply');
      const s = await saved(p);
      assert.deepEqual([s.hello, s.moreTip, s.started], [true, true, true]);
      // a returning visitor sees neither again
      await p.reload();
      await p.waitForSelector('#dayList > *', { state: 'attached' });
      assert.ok(await p.locator('#helloDialog').isHidden());
      assert.ok(await p.locator('#planDialog').isHidden());
      await p.click('[data-tool=plan]');
      assert.ok(await p.locator('#planMoreTip').isHidden(), 'the hint is shown once');
      await p.click('#planDialog [data-close]');
      // the question mark on the sign brings the card back, worded for someone who has been here
      assert.equal(await p.getAttribute('#helloBtn', 'aria-label'), 'What this site is and how to use it');
      await p.click('#helloBtn');
      assert.ok(await p.locator('#helloDialog').isVisible());
      assert.equal(await text(p, '#helloLook'), 'Back to the map');
      await p.click('#helloStart');
      assert.ok(await p.locator('#planDialog').isVisible(), 'with a start already, it opens the questions');
      assert.ok(await p.locator('#originDialog').isHidden());
      assert.equal(await text(p, '#planTitle'), 'Plan a new trip');
      await p.keyboard.press('Escape');
      await p.click('#helloBtn');
      await p.keyboard.press('Escape');
      assert.ok(await p.locator('#helloDialog').isHidden());
      assert.equal(await text(p, '#originName'), 'Los Angeles', 'looking at the card changed nothing');

      // a shared trip opens without it; the card waits for the next visit
      const q = await open(t, { state: null, hash: '#trip?o=la&s=la.lv' });
      await q.waitForFunction(() => /Los Angeles/.test(document.getElementById('originName').textContent));
      assert.ok(await q.locator('#helloDialog').isHidden());
      assert.ok(await q.locator('#planDialog').isHidden());
      await q.reload();
      await q.waitForSelector('#dayList > *', { state: 'attached' });
      assert.ok(await q.locator('#helloDialog').isVisible());
      assert.equal(await text(q, '#helloLook'), 'Back to the map', 'whoever came by a link already has a trip');
      // whoever used the site before the card existed sees it once too, worded for someone who has been here
      const r = await open(t, { state: { lang: 'en', started: true, hello: undefined } });
      assert.ok(await r.locator('#helloDialog').isVisible());
      assert.equal(await text(r, '#helloLook'), 'Back to the map');
      assert.equal(await text(r, '#originName'), 'Los Angeles', 'with the trip they had');
      await r.click('#helloLook');
      await r.waitForFunction(() => JSON.parse(localStorage.sjrt01_state).hello === true); // kept once the browser has told the card it is closed
      await r.reload();
      await r.waitForSelector('#dayList > *', { state: 'attached' });
      assert.ok(await r.locator('#helloDialog').isHidden(), 'and only once');
      // on a short phone screen the card scrolls, and starting stays in sight
      const m = await open(t, { state: null, phone: true });
      await m.setViewportSize({ width: 390, height: 560 });
      const card = await m.locator('#helloDialog').boundingBox(), start = await m.locator('#helloStart').boundingBox();
      assert.ok(card.y >= 0 && card.y + card.height <= 560 && start.y + start.height <= card.y + card.height, JSON.stringify({ card, start }));
      assert.ok(await m.$eval('.hello', el => el.scrollHeight > el.clientHeight), 'the words scroll above the button');
    }),
    s.test('the first visit asks for start, end and days, with the rest behind one button', async t => {
      const p = await open(t, { state: null });
      await p.click('#helloStart');
      await p.click('#originDialog [data-close]'); // a look at the questions before choosing
      assert.ok(await p.locator('#planDialog').isVisible());
      assert.ok(await p.locator('#planMore').isHidden());
      assert.equal(await p.locator('#planDialog .field:visible').count(), 3, 'a ready-made route, the start and the end');
      assert.equal(await p.locator('#planDialog .field.unset').count(), 1, 'no city is suggested as the start');
      assert.ok(await p.isDisabled('#planApply'));
      assert.equal(await p.locator('#leafletMap .pin').count() + await p.locator('.day').count(), 0, 'and no route is shown behind the questions');
      for (const [locale, lang] of [['zh-CN', 'zh-CN'], ['zh-HK', 'zh-TW'], ['es-ES', 'es-MX'], ['de-DE', 'en']]) assert.equal(await (await open(t, { state: null, locale })).inputValue('#helloLang'), lang);
      // a browser that does not say what it speaks gets Simplified Chinese, and so does one whose saved settings cannot be read
      for (const [says, saved] of [[[]], [undefined], [['und']], [['C']], [[], '{broken'], [[], '{"lang":"xx"}']]) {
        const q = await open(t, { state: null, says, saved });
        assert.equal(await q.evaluate(() => document.documentElement.lang), 'zh-Hans', `${says} ${saved}`);
      }
      assert.equal(await text(p, '#planTitle'), 'Set up your trip');
      await p.reload();
      assert.ok(await p.locator('#planDialog').isVisible(), 'nothing chosen yet, so it asks again');
      await p.selectOption('#planLang', 'en');
      await p.click('[data-field=planOrigin]');
      await p.fill('#originSearch', 'los angeles');
      await p.keyboard.press('Enter');
      assert.ok(await p.isEnabled('#planApply'));
      await p.click('[data-field=planEnd]');
      await p.fill('#originSearch', 'san francisco');
      await p.keyboard.press('Enter');
      assert.equal(await p.getAttribute('[data-shape=oneway]', 'aria-pressed'), 'true');
      await p.click('#planMoreBtn');
      const slide = (key, v) => p.$eval(`[data-pref=${key}]`, (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, v);
      const before = await text(p, '#planPreview');
      await slide('mixPct', 100);
      assert.notEqual(await text(p, '#planPreview'), before, 'cities only');
      await slide('idealHours', 4);
      await p.click('[data-travel=rv]');
      await p.click('#planApply');
      assert.equal(await text(p, '#endName'), 'San Francisco');
      await p.click('#tab-prefs');
      assert.equal(await p.inputValue('#idealSlider'), '4');
      assert.ok(await p.isChecked('#travelRv'));
      await p.reload();
      assert.ok(await p.locator('#planDialog').isHidden(), 'a returning visitor goes straight to the trip');
    }),

    s.test('a map without a start: look around, then begin from any place', async t => {
      const p = await open(t, { state: null });
      await p.click('#helloLook');
      assert.ok(await p.locator('#planDialog').isHidden());
      assert.equal(await text(p, '#originName'), 'Choose');
      assert.match(await text(p, '#dayList'), /No start yet/);
      for (const tab of ['places', 'prefs', 'trip']) await p.click(`#tab-${tab}`);
      await p.click('#overviewBtn');
      await p.click('#resetBtn');
      // an end alone opens the questions with that end filled in
      await p.click('#endBtn');
      await p.fill('#originSearch', 'kyoto');
      await p.keyboard.press('Enter');
      assert.equal(await p.locator('#planDialog .field.unset').count(), 1);
      assert.match(await text(p, '#planPlaces'), /Kyoto/);
      await p.click('#planDialog [data-close]');
      await p.reload();
      assert.equal(await text(p, '#originName'), 'Choose', 'still nothing chosen for the traveller');
      await p.click('#tab-places');
      await p.fill('#placeSearch', 'nikko');
      await p.click('#placeList [data-pick=nikko]');
      assert.equal(await text(p, '#originName'), 'Nikko');
      await p.fill('#placeSearch', 'kamakura');
      await p.click('#placeList [data-pick=kamakura]');
      assert.equal(await text(p, '#figStops'), '2');
      // whoever only ever saw the old example from Los Angeles did not choose it
      const { rangeSet, ...old } = TRIP;
      const back = await open(t, { state: { ...old, rangeSet: undefined, started: true, lang: 'en' } });
      assert.equal(await text(back, '#originName'), 'Choose');
      const kept = await open(t, { state: { ...old, rangeSet: undefined, started: true, lang: 'en', selected: ['la', 'lv'] } });
      assert.equal(await text(kept, '#originName'), 'Los Angeles');
    }),
    s.test('a planned trip lasts as long as was asked for, and says when nothing changed', async t => {
      const p = await open(t, { state: { origin: 'beijing', selected: ['beijing', 'xian', 'shanghai'], end: 'shanghai', started: true, group: 'EA', states: [], mixPct: 20, idealHours: 8.5 } });
      const days = v => p.$eval('#planDaysSlider', (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, v);
      await p.click('[data-tool=plan]');
      await days(8);
      assert.match(await text(p, '#planReplaces'), /會取代/);
      await p.click('#planApply');
      assert.equal(await text(p, '#figDays'), '8');
      assert.equal(await p.locator('#dayList .day').count(), 8);
      await p.click('[data-tool=plan]');
      assert.match(await text(p, '#planReplaces'), /和目前的行程一樣/);
      await p.click('#planApply');
      assert.match(await p.locator('#toast').textContent(), /和剛才一樣/);
      // a range set by hand is kept, with a way back
      await p.click('[data-tool=plan]');
      await p.click('#planMoreBtn');
      await p.$eval('#planRadiusSlider', el => { el.value = el.min; el.dispatchEvent(new Event('input', { bubbles: true })); });
      const narrow = await text(p, '#planPreview');
      assert.doesNotMatch(narrow, /已加大/);
      if (await p.locator('#planDialog [data-auto]').count()) {
        await p.click('#planDialog [data-auto]');
        assert.notEqual(await text(p, '#planPreview'), narrow);
      }
    }),

    s.test('where there is little to add, a planned trip gives whole days to its stops', async t => {
      // Uluru: Kings Canyon, Alice Springs and Coober Pedy are all that is in reach, so a five-day loop has days to spare.
      const p = await open(t, { state: { origin: 'uluru', selected: ['uluru'], started: true, group: 'OC', states: [] } });
      await p.click('[data-tool=plan]');
      await p.$eval('#planDaysSlider', el => { el.value = 5; el.dispatchEvent(new Event('input', { bubbles: true })); });
      await p.click('#planApply');
      assert.match(await text(p, '#dayList'), /玩一天，不開長途/);
    }),

    s.test('weather and time to allow: averages, forecast, warnings, and a fallback', async t => {
      const soon = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
      const p = await open(t, { state: { origin: 'lv', selected: ['lv', 'zion'], startDate: soon } });
      await p.waitForFunction(() => /雪/.test(document.querySelector('#dayList .wx')?.textContent));
      await p.click('#dayList [data-open=zion]');
      const card = await text(p, '#card .body');
      assert.match(card, /建議停留\s+2–3\s*天/);
      assert.match(card, /行程只排了 4/);
      assert.match(card, /Winter Storm Warning/);
      assert.match(card, /往年平均：白天 -?\d+°C/);
      assert.ok(await p.locator('#card .forecast li').count() >= 2);
      await p.click('#card .year summary');
      assert.equal(await p.locator('#card .year tbody tr').count(), 12);
      // only the place itself is sent
      assert.ok(p.urls.filter(u => /met\.no|weather\.gov/.test(u)).every(u => /(lat=[\d.-]+&lon=[\d.-]+|point=[\d.-]+,[\d.-]+)$/.test(u)));
      const far = await open(t, { state: { origin: 'lv', selected: ['lv', 'zion'], startDate: '2099-07-02' } });
      assert.match(await far.locator('#dayList .wx').first().textContent(), /^4\d°C/);
      assert.ok(!far.urls.some(u => /met\.no|weather\.gov/.test(u)), 'a trip far ahead asks for no forecast');
    }),

    s.test('park roads: the drive, closures for the travel day, and a warning on the way', async t => {
      const p = await open(t, { state: { origin: 'bozeman', selected: ['bozeman', 'yellowstone'], startDate: '2027-02-10' } });
      assert.match(await p.locator('#dayList').textContent(), /West Entrance Road \/ Grand Loop：通常 .*封閉。已改走別的路.*這段時間開車只能到猛瑪溫泉/);
      assert.match(await p.locator('#dayList').textContent(), /這天通常封閉：.*South Entrance Road/);
      await p.click('#dayList [data-open=yellowstone]');
      const roads = () => p.locator('#card [data-section=roads]').textContent();
      assert.match(await roads(), /走不完全程/);
      assert.match(await roads(), /建議入口/);
      await p.click('#card [data-card=drive]');
      await p.waitForSelector('#leafletMap .mk.shut, #leafletMap path[stroke="#15181d"]', { state: 'attached' });
      const dark = () => p.locator('#leafletMap path[stroke="#15181d"]').count();
      assert.ok(await dark() > 3);
      assert.ok(await p.locator('#leafletMap path[stroke="#4f46e5"]').count() > 0, 'the drive is drawn');
      const summer = await open(t, { state: { origin: 'bozeman', selected: ['bozeman', 'yellowstone'], startDate: '2027-07-10' } });
      assert.doesNotMatch(await summer.locator('#dayList').textContent(), /通常封閉/);
      await summer.click('#dayList [data-open=yellowstone]');
      assert.doesNotMatch(await summer.locator('#card [data-section=roads]').textContent(), /走不完全程/);
      await summer.click('#card [data-card=drive]');
      await summer.waitForSelector('#leafletMap path[stroke="#4f46e5"]', { state: 'attached' });
      assert.equal(await summer.locator('#leafletMap path[stroke="#15181d"]').count(), 0);
    }),

    s.test('East Asia: road numbers in the words of each language, the source of the roads, and mountain roads shut in winter', async t => {
      const state = { origin: 'kusatsu', selected: ['kusatsu', 'nagano'], startDate: '2027-01-20', states: ['EA-JP-K'] }, days = p => p.locator('#dayList').textContent();
      const p = await open(t, { state });
      assert.match(await days(p), /國道 292 號志賀草津道路.*通常 11月11日 至 4月21日 封閉。已改走別的路，多 \d+ 公里/);
      assert.match(await text(p, '#tripTools'), /部分路段的道路與行車時間取自.*OpenStreetMap/);
      await p.click('#tripTools [data-tool=export]');
      const out = await p.inputValue('#exportText');
      assert.match(out, /部分路段的道路與行車時間取自 © OpenStreetMap contributors https/);
      assert.match(out, /↓ .*\n +! 國道 292 號志賀草津道路.*已改走別的路.* https:/);
      const en = await open(t, { state: { ...state, lang: 'en' } });
      assert.match(await days(en), /Route 292, Shiga-Kusatsu Highway is usually closed Nov 11 to Apr 21\. This drive goes another way: \d+ (mi|km)/);
      assert.match(await days(en), /Route \d+/);
      assert.doesNotMatch(await days(en), /JP:/);
      const summer = await open(t, { state: { ...state, startDate: '2027-07-20' } });
      assert.doesNotMatch(await days(summer), /這天通常封閉|通常 11月11日/);
      // without a date it says when; with one the road is left out, or said to be the only one
      const any = await open(t, { state: { ...state, startDate: '' } }), miles = async p => +(await text(p, '#dayList .leg span')).match(/\d+/)[0];
      assert.match(await days(any), /國道 292 號志賀草津道路.*通常 11月11日 至 4月21日 封閉。選好出發日期/);
      assert.ok(await miles(p) > await miles(summer) + 20 && await miles(any) === await miles(summer));
      const leh = await open(t, { state: { origin: 'delhi', selected: ['delhi', 'leh'], startDate: '2027-01-15', states: ['SEA-IN'] } });
      assert.match(await days(leh), /封閉，我們查不到其他開車的路/);
      const us = await open(t);
      assert.match(await text(us, '#tripTools'), /OpenStreetMap/, 'its driving times come from there too');
    }),
    s.test('a link to a news report or a ticket seller is not called the official site', async t => {
      const p = await open(t, { state: { lang: 'zh-TW' } });
      await p.click('#tab-places');
      const linkOf = async id => {
        await p.fill('#placeSearch', NAMES[id]);
        await p.click(`#placeList [data-open=${id}]`);
        return p.locator('#card').innerText();
      };
      const media = await linkOf('wugongshan'), own = await linkOf('kusatsu');
      assert.match(media, /參考網頁（非官方）/);
      assert.doesNotMatch(media, /官方網站/);
      assert.match(own, /官方網站/);
      assert.doesNotMatch(own, /非官方/);
    }),
    s.test('the park’s own road status replaces the usual dates', async t => {
      const p = await open(t, { state: { selected: ['la', 'yose'] } });
      await p.click('#tab-places');
      await p.fill('#placeSearch', 'yosemite');
      await p.click('#placeList [data-open=yose]');
      await p.waitForFunction(() => /即時路況/.test(document.querySelector('#card [data-section=roads]')?.textContent));
      const row = p.locator('#card [data-section=roads] li', { hasText: 'Tioga Road' }).first();
      assert.match(await row.textContent(), /封閉/);
      assert.match(await row.textContent(), /Closed for the season/);
      const none = await open(t, { state: { selected: ['la', 'yose'] }, roads: null });
      await none.click('#tab-places');
      await none.fill('#placeSearch', 'yosemite');
      await none.click('#placeList [data-open=yose]');
      await none.waitForFunction(() => /讀不到公園的即時路況/.test(document.querySelector('#card [data-section=roads]')?.textContent));
    }),

    s.test('phone: typing in the search does not push the page up', async t => {
      const p = await open(t, { phone: true });
      await p.click('#tab-places');
      await p.fill('#placeSearch', 'banff');
      assert.deepEqual(await p.evaluate(() => [scrollY, document.scrollingElement.scrollHeight - innerHeight]), [0, 0]);
    }),

    s.test('a loop runs either way, with the timing problems of each', async t => {
      const p = await open(t, { state: { startDate: '2099-12-07', departHour: 8 } });
      const names = () => p.locator('#dayList .stop .nm').allTextContents();
      const first = [...new Set(await names())];
      assert.match(await text(p, '#tripTools .dir'), /時間不順[\s\S]*時間不順/);
      await p.click('#tripTools [data-dir="1"]');
      const second = [...new Set(await names())];
      assert.equal(second[1], first.at(-1));
      assert.ok(await p.locator('#dayList .tip.bad').count());
      // set out at ten, and another order of the stops fits the clock better
      const late = await open(t, { state: { startDate: '2099-12-07', departHour: 10 } });
      const problems = async () => +(await text(late, '#tripTools .dir [aria-pressed=true]')).match(/(\d+) 處/)?.[1] || 0;
      const before = await problems();
      await late.click('#tripTools [data-tool=timed]');
      assert.ok(await problems() < before);
      assert.match(await text(late, '#tripTools'), /已依開放時間/);
      assert.match(await text(late, '#dayList .day-head'), /12月7日/);
    }),

    s.test('trip and language survive a reload', async t => {
      const p = await open(t);
      await p.selectOption('#langSelect', 'ko');
      await p.click('#originBtn');
      await p.fill('#originSearch', '부산');
      await p.keyboard.press('Enter');
      await p.click('[data-far=keep]');
      await p.reload();
      assert.equal(await p.inputValue('#langSelect'), 'ko');
      assert.equal(await text(p, '#originName'), '부산');
    }),
    s.test('the last twenty routes can be brought back, and small edits are not listed', async t => {
      const p = await open(t, { state: { lang: 'en' } }), stops = () => p.evaluate(() => { const s = JSON.parse(localStorage.sjrt01_state); return [s.origin, s.end, ...s.selected].join(); });
      const rows = () => p.locator('#recentSelect option:not([value=""]):not([disabled])').allInnerTexts();
      assert.deepEqual(await rows(), []);
      assert.match(await p.locator('#recentSelect option[disabled]').innerText(), /kept here/);
      await p.click('#dayList [data-open=zion]');
      await p.click('#card [data-card=toggle]');
      assert.deepEqual(await rows(), [], 'one stop less is still the same route');
      const mine = await stops(), days = await text(p, '#figDays');
      await p.click('#tab-places');
      const presets = await p.locator('#presetList [data-preset]').evaluateAll(l => l.map(b => b.dataset.preset));
      await p.click(`[data-preset="${presets[0]}"]`);
      assert.equal((await rows()).length, 1);
      assert.match((await rows())[0], new RegExp(`^Los Angeles → .+ → Los Angeles \\(${days} days, 11 stops\\)$`));
      await p.selectOption('#recentSelect', '0');
      assert.equal(await stops(), mine);
      assert.equal(await text(p, '#figDays'), days);
      assert.equal(await p.inputValue('#recentSelect'), '', 'ready to choose again');
      await p.click('#tab-places');
      for (const id of presets) await p.click(`[data-preset="${id}"]`);
      await p.click('[data-group=EU]');
      for (const id of await p.locator('#presetList [data-preset]').evaluateAll(l => l.map(b => b.dataset.preset))) await p.click(`[data-preset="${id}"]`);
      assert.equal((await rows()).length, 20);
      const before = await rows();
      assert.equal(new Set(before).size, 20);
      await p.reload();
      assert.deepEqual(await rows(), before, 'kept in the browser');
      // a preference slider picks new stops at every step, but leaves one entry behind
      const now = await stops();
      await p.click('#tab-prefs');
      for (const v of [40, 60, 80]) await p.$eval('#mixSlider', (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, v);
      assert.deepEqual((await rows()).slice(1), before.slice(0, 19));
      await p.selectOption('#recentSelect', '0');
      assert.equal(await stops(), now);
    }),
    s.test('reset clears the route and the map settings, keeps start and preferences, and can be undone', async t => {
      const p = await open(t, { state: { lang: 'en', origin: 'denver', selected: ['denver', 'arches', 'slc'], end: 'slc', idealHours: 5, limitHours: 8, uniQs: true } });
      await p.click('#labelDock [data-label=none]');
      await p.click('#basemap [data-base=satellite]');
      await p.click('#dayList [data-open=arches]');
      await p.click('#resetBtn');
      assert.match(await p.locator('#toast').textContent(), /Recent routes/);
      assert.ok(await p.locator('#card').isHidden());
      assert.match(await text(p, '#dayList'), /No stops yet/);
      assert.equal(await text(p, '#originName'), 'Denver');
      assert.equal(await text(p, '#endName'), 'Back to start');
      assert.deepEqual(await p.evaluate(() => { const s = JSON.parse(localStorage.sjrt01_state); return [s.labelMode, s.base, s.idealHours, s.limitHours, s.uniQs]; }), ['sys', 'roadmap', 5, 8, true]);
      await p.waitForFunction(() => document.getElementById('zoomLevel').textContent === '6');
      await p.click('#resetBtn');
      assert.equal(await p.locator('#recentSelect option').count(), 2, 'an empty map is not a route');
      await p.click('#tripTools [data-tool=plan]');
      assert.equal(await p.inputValue('#planDaysSlider'), '5');
      await p.click('#planDialog [data-close]');
      await p.selectOption('#recentSelect', '0');
      assert.equal(await text(p, '#endName'), 'Salt Lake City');
      assert.match(await p.locator('#toast').textContent(), /^Back to Denver → Salt Lake City/);
    }),
    s.test('stops stay on the map when it is dragged west across the Pacific and round the world', async t => {
      const p = await open(t, { state: { lang: 'en' } });
      const box = await p.locator('#stage').boundingBox(), y = box.y + 380;
      const drag = async (from, to) => {
        await p.mouse.move(box.x + from, y); await p.mouse.down(); await p.mouse.move(box.x + to, y, { steps: 5 }); await p.waitForTimeout(200); await p.mouse.up(); await p.waitForTimeout(250);
      };
      // what a visitor could tap: small pins inside the map, not under a button
      const inView = () => p.evaluate(() => [...document.querySelectorAll('#leafletMap .item.dot')].filter(e => {
        const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, hit = x > 0 && y > 0 && x < innerWidth && y < innerHeight && document.elementFromPoint(x, y);
        return hit && (hit === e || e.contains(hit) || hit.contains(e) && hit.id !== 'leafletMap');
      }).length);
      while (+await text(p, '#zoomLevel') > 4) { await p.click('#zoomOut'); await p.waitForTimeout(350); }
      const seen = [];
      for (let i = 0; i < 12; i++) { await drag(250, 750); seen.push(await inView()); }
      assert.ok(seen.filter(n => n >= 15).length >= 7, `pins on the way round: ${seen}`);
      assert.ok(seen.slice(3, 6).every(n => n > 10), `East Asia to Europe: ${seen}`);
      // a city opens where the map is now, with its zones
      await fly(p, 'tokyo');
      await p.waitForTimeout(700);
      assert.ok(await p.locator('#leafletMap .leaflet-zones-pane path').count() > 0);
      assert.ok(await p.evaluate(() => [...document.querySelectorAll('#leafletMap .leaflet-zones-pane path')].some(e => { const r = e.getBoundingClientRect(); return r.right > 420 && r.left < innerWidth && r.width > 5; })), 'zones are on the screen');
    }),
    s.test('zoomed right out on a wide screen, both sides carry pins; a Pacific trip fits on one screen', async t => {
      const p = await open(t, { state: { lang: 'en', origin: 'la', selected: ['la', 'tokyo'], end: 'tokyo' } });
      const pin = c => p.locator(`#leafletMap .pin${c}`).first().boundingBox();
      await p.setViewportSize({ width: 1900, height: 900 });
      await p.click('#overviewBtn');
      await p.waitForTimeout(500);
      const [la, tokyo] = [await pin('.start'), await pin('.end')];
      assert.ok(tokyo.x > 400 && tokyo.x < la.x && la.x < 1900, 'Tokyo lies to the west');
      assert.equal(await p.locator('#leafletMap .leaflet-overlay-pane path[stroke-dasharray]').count(), 2, 'one flight: a line and its casing');
      while (+await text(p, '#zoomLevel') > 2) { await p.click('#zoomOut'); await p.waitForTimeout(350); }
      const xs = await p.evaluate(() => [...document.querySelectorAll('#leafletMap .item.dot')].map(e => e.getBoundingClientRect().left).filter(x => x > 400 && x < innerWidth));
      assert.ok(xs.length > 380, `${xs.length} pins`);
      for (let x = 400; x < 1900; x += 375) assert.ok(xs.some(v => v >= x && v < x + 375), `pins from ${x}`);
    }),
    s.test('small and crowded stops wait until the map is zoomed in; a card or the trip brings one out', async t => {
      const p = await open(t, { google: true, state: { lang: 'en', origin: 'tokyo', selected: ['tokyo'], states: [] } });
      const to = async z => { for (let now; (now = +await text(p, '#zoomLevel')) !== z;) { await p.click(now > z ? '#zoomOut' : '#zoomIn'); await p.waitForTimeout(350); } };
      const out = map => p.evaluate(map => [4, 5, 6, 7, 8].map(z => { const l = [...document.querySelectorAll(`${map} .dot.from${z}`)].map(d => getComputedStyle(d).display !== 'none'); return l.length && (l.every(x => x) || l.some(x => x) && 'some'); }), map);
      const waiting = async () => +((await text(p, '#legHint')).match(/^Zoom in to see (\d+) more stops here\. Zoom in on a city/)?.[1] || 0);
      await to(5);
      assert.deepEqual(await out('#leafletMap'), [true, true, false, false, false]);
      const far = await waiting();
      assert.ok(far > 20, `${far} more around Japan`);
      const otaru = p.locator('#leafletMap .dot[data-stop=otaru]');
      assert.equal(await otaru.isVisible(), false);
      await p.click('#tab-places');
      await p.fill('#placeSearch', 'Otaru');
      await p.click('#placeList [data-open=otaru]');
      assert.equal(await otaru.isVisible(), true, 'on the map while its card is open');
      await p.click('#card [data-card=close]');
      assert.equal(await otaru.isVisible(), false);
      await p.click('#placeList [data-open=otaru]');
      await p.click('#card [data-card=toggle]');
      assert.equal(await otaru.count(), 0, 'a stop of the trip is a pin, whatever the zoom');
      // sights that stand clear of every stop fill the gaps on the way in, and open their card
      const sights = p.locator('#leafletMap .spot.clear');
      assert.equal(await sights.count(), 0, 'none yet at zoom 5');
      await to(7);
      const some = await sights.count();
      assert.ok(some > 20, `${some} sights`);
      assert.match(await text(p, '#legend'), /Sights/);
      await p.locator('#card [data-card=close]').click();
      await p.evaluate(() => [...document.querySelectorAll('#leafletMap .spot.clear')].find(e => { const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, hit = document.elementFromPoint(x, y); return hit && e.contains(hit); }).click());
      assert.match(await text(p, '#card'), /City sight in /);
      await p.click('#card [data-card=close]');
      await to(5);
      assert.equal(await sights.count(), 0);
      await useGoogle(p);
      assert.deepEqual(await out('#googleMap'), [true, true, false, false, false]);
      assert.ok(await waiting() > 20);
      await to(7);
      assert.deepEqual(await out('#googleMap'), [true, true, true, true, false]);
      assert.ok(await p.locator('#googleMap .spot.clear').count() > 20);
      assert.ok(await waiting() < far);
    }),
    s.test('every arrow is ours, as far from the edge as the words, and words stand in the middle of a button', async t => {
      for (const phone of [false, true]) {
        const p = await open(t, { phone, state: { lang: 'zh-CN' } });
        const bar = await p.$$eval('.map-top button, .map-top select', all => all.map(e => e.getBoundingClientRect().height));
        assert.deepEqual([...new Set(bar)], [phone ? 36 : 44]);
        await p.evaluate(() => document.querySelectorAll('details').forEach(d => { d.open = true; }));
        await p.waitForSelector('.cost-form select', { state: 'attached' });
        const menus = await p.$$eval('select', all => all.map(e => { const c = getComputedStyle(e); return { id: e.id || e.closest('[id]').id, own: c.appearance === 'none' && c.backgroundImage.includes('svg'), left: parseFloat(c.paddingLeft), right: Math.abs(parseFloat(c.backgroundPositionX.split('-').pop())), room: parseFloat(c.paddingRight) }; }));
        assert.ok(menus.length >= 7);
        for (const m of menus) assert.ok(m.own && m.left > 0 && m.right === m.left && m.room >= m.right + 16, JSON.stringify(m));
        assert.deepEqual(await p.$$eval('summary', all => all.filter(e => getComputedStyle(e).listStyleType !== 'none' || getComputedStyle(e, '::after').borderBottomWidth !== '2px').map(e => e.textContent)), []);
        assert.deepEqual(await p.$$eval('input[type=number]', all => all.filter(e => getComputedStyle(e).appearance !== 'textfield').length), 0);
        // the middle of the line is the middle of a character, 0.35 to 0.38 em above the baseline
        const middle = await p.evaluate(() => { const c = document.createElement('canvas').getContext('2d'); c.font = '600 100px Overpass'; const m = c.measureText('A'); return (m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 200; });
        assert.ok(middle > 0.34 && middle < 0.39, `${middle}`);
      }
    }),
    s.test('nothing in a card sticks out sideways on a narrow phone, in long words or from right to left', async t => {
      for (const lang of ['zh-TW', 'pt-BR', 'ar']) {
        const p = await open(t, { phone: true, state: { lang } });
        await p.setViewportSize({ width: 360, height: 780 });
        await p.click('.tabbar [data-tab=places], #tab-places');
        for (const [id, find] of [['florence', '佛羅倫斯'], ['port_keelung', '基隆'], ['port_miami', '邁阿密']]) {
          await p.fill('#placeSearch', find);
          await p.locator(`#placeList [data-open=${id}]`).first().click();
          const wide = await p.evaluate(() => { const b = document.querySelector('#card .body'); b.querySelectorAll('details').forEach(d => { d.open = true; }); return b.scrollWidth - b.clientWidth; });
          assert.ok(wide <= 1, `${id} in ${lang}: ${wide} px`);
          await p.click('#card .x');
        }
      }
    }),
    s.test('Arabic runs from right to left: the page turns round, the map does not, and other scripts keep their own order', async t => {
      const box = (p, s) => p.locator(s).first().evaluate(e => { const { left, right } = e.getBoundingClientRect(); return { left, right }; });
      const p = await open(t, { state: { lang: 'ar', origin: 'paris', selected: ['paris', 'chamonix', 'lucerne'], states: [] } });
      assert.deepEqual(await p.evaluate(() => [document.documentElement.dir, document.documentElement.lang, getComputedStyle(document.querySelector('.leaflet-container')).direction]), ['rtl', 'ar', 'ltr']);
      assert.ok((await box(p, '#panel')).left >= (await box(p, '#stage')).right - 1, 'the panel stands on the right');
      // the arrow of a menu stands on the left, as far from the edge as the words on the right
      const menus = await p.$$eval('select', all => all.filter(e => e.offsetWidth).map(e => { const c = getComputedStyle(e); return { id: e.id, x: c.backgroundPositionX, right: c.paddingRight, room: parseFloat(c.paddingLeft) }; }));
      assert.ok(menus.length >= 4);
      for (const m of menus) assert.ok(m.x === m.right && m.room >= parseFloat(m.right) + 16, JSON.stringify(m));
      // the next tab is the one to the left
      await p.focus('#tab-trip');
      await p.keyboard.press('ArrowLeft');
      assert.equal(await p.evaluate(() => document.activeElement.id), 'tab-places');
      // the card lies over the right of the map, and the city is shown in what is left of it
      await p.fill('#placeSearch', 'روما');
      await p.click('#placeList [data-open=rome]');
      const card = await box(p, '#card'), stage = await box(p, '#stage');
      assert.ok(card.left > (stage.left + stage.right) / 2 - 60 && stage.right - card.right < 20);
      await p.click('#card [data-card=fly]');
      await p.waitForFunction(() => +document.getElementById('zoomLevel').textContent >= 10);
      await p.waitForTimeout(1200);
      const pins = await p.$$eval('#leafletMap .spot', all => all.map(e => e.getBoundingClientRect()).filter(r => r.width).map(r => r.left)), left = (await box(p, '#card')).left;
      assert.ok(pins.filter(x => x < left).length > pins.length / 2, 'most sights are beside the card, not under it');
      // western figures, English texts and telephone numbers in one piece, the way with an arrow to the left
      await p.click('#card .x');
      await p.click('#tab-trip');
      assert.match(await text(p, '.figures'), /\d/);
      assert.doesNotMatch(await p.locator('#app').innerText(), /[٠-٩]/);
      await p.click('#tripTools [data-tool=export]');
      const out = await p.inputValue('#exportText');
      assert.match(out, /باريس ← شاموني/);
      assert.ok(!out.includes('→') && /\u2068[^\u2069]*[a-z]{4} [a-z]{2}[^\u2069]*\u2069/.test(out) && !/[\u4e00-\u9fff]/.test(out) && /\u2066\+971 80024\u2069/.test(out));
      for (const line of out.split('\n')) assert.equal((line.match(/[\u2066-\u2068]/g) || []).length, (line.match(/\u2069/g) || []).length, line);
      assert.doesNotMatch(out, /undefined|null|NaN|\{\w+\}/);
      // back in another language everything stands where it was
      await p.keyboard.press('Escape');
      await p.selectOption('#langSelect', 'pt-BR');
      assert.equal(await p.evaluate(() => document.documentElement.dir), 'ltr');
      assert.ok((await box(p, '#panel')).right <= (await box(p, '#stage')).left + 1);
      assert.match(await text(p, '#tab-trip'), /Viagem/);
      for (const [locale, lang] of [['ar-EG', 'ar'], ['pt-PT', 'pt-BR']]) {
        const q = await open(t, { state: null, locale });
        assert.equal(await q.inputValue('#helloLang'), lang);
      }
    }),
    s.test('left and right margins are the same width on every screen', async t => {
      // each box, and what must stand as far from its left edge as from its right; a cross is 13 px inside its button
      const even = (p, box, inner) => p.evaluate(([box, inner]) => {
        const b = document.querySelector(box).getBoundingClientRect(), bad = [];
        const insets = inner.map(s => { const e = document.querySelector(s), r = e.getBoundingClientRect(), c = getComputedStyle(e), pad = e.matches('ul, .hello-sign') ? [parseFloat(c.paddingLeft), parseFloat(c.paddingRight)] : [0, 0]; return { s, l: r.left + pad[0] - b.left, r: b.right - r.right + pad[1] }; });
        for (const x of insets) if (Math.abs(x.l - x.r) > 1 || Math.abs(x.l - insets[0].l) > 1) bad.push(x);
        const cross = document.querySelector(`${box} .x`)?.getBoundingClientRect();
        const edge = cross && (document.dir === 'rtl' ? cross.left - b.left : b.right - cross.right) + 13;
        if (cross && Math.abs(edge - insets[0].l) > 1) bad.push({ s: 'cross', edge });
        for (const e of document.querySelectorAll('.panes, #card .body, .hello, #originBody, #planDialog .scroll')) if (e.scrollWidth > e.clientWidth) bad.push({ s: e.id || e.className, wide: e.scrollWidth - e.clientWidth });
        return bad;
      }, [box, inner]);
      for (const [phone, lang] of [[false, 'zh-TW'], [true, 'zh-TW'], [false, 'ar'], [true, 'ar'], [true, 'pt-BR']]) {
        const n = await open(t, { phone, state: null, ...(lang !== 'zh-TW' && { locale: lang }) });
        assert.deepEqual(await even(n, '#helloDialog', ['.hello-sign', '.hello-list', '#helloFree', '#helloStart']), []);
        await n.click('#helloStart');
        await n.waitForSelector('#originDialog .tiles');
        assert.deepEqual(await even(n, '#originDialog', ['#originRegions', '#originDialog .tiles', '#originSearch']), []);
        await n.keyboard.press('Escape');
        await n.waitForSelector('#planShape', { state: 'visible' });
        await n.click('[data-field=planTour]');
        await n.click('[data-region=NA]');
        assert.deepEqual(await even(n, '#originDialog', ['#originSearch', '#originRegions', '.tour-by', '.tours', '.tours button']), []);
        await n.keyboard.press('Escape');
        assert.deepEqual(await even(n, '#planDialog', ['#planTour', '#planShape', '#planPlaces', '#planMoreBtn', '#planApply']), []);
        const p = await open(t, { phone, state: { lang } });
        await p.click('#tab-trip');
        await p.waitForTimeout(350);
        assert.deepEqual(await even(p, '#panel', ['#tripTools', '#dayList .day']), []);
        await p.click('#tab-prefs');
        assert.deepEqual(await even(p, '#panel', ['#pane-prefs fieldset']), []);
        await p.click('#tab-places');
        assert.deepEqual(await even(p, '#panel', ['#placeSearch', '#regionTabs', '#presetList', '#typeFilter']), []);
        await p.locator('#placeList [data-open=lv]').click();
        await p.waitForSelector('#card footer button');
        assert.deepEqual(await even(p, '#card', ['#card .body > p', '#card .body > h3', '#card footer button']), []);
      }
    }),
    s.test('several routes for the same days: chosen while planning, and changed on the itinerary', async t => {
      const p = await open(t, { state: { lang: 'zh-CN', origin: 'beijing', selected: ['beijing'], states: [] } });
      const saved = () => p.evaluate(() => JSON.parse(localStorage.sjrt01_state)), rows = box => p.locator(`${box} [data-way]`);
      const pressed = box => p.locator(`${box} [aria-pressed=true]`).evaluateAll(els => els.map(e => e.dataset.way));
      await p.click('[data-tool=plan]');
      await rows('#planWays').first().waitFor();
      const n = await rows('#planWays').count();
      assert.ok(n >= 6, `${n} routes`);
      assert.match(await text(p, '#planWays'), new RegExp(`5天，${n} 条路线可选[\\s\\S]*往北[\\s\\S]*公里[\\s\\S]*开车约[\\s\\S]*最长一天`));
      assert.equal(await p.locator('#planWays svg').count(), n);
      assert.deepEqual(await pressed('#planWays'), ['0']);
      const first = await text(p, '#planPreview');
      await p.click('#planWays [data-way="270"]');
      await p.waitForFunction(was => document.getElementById('planPreview').innerText !== was, first);
      assert.deepEqual(await pressed('#planWays'), ['270']);
      assert.match(await text(p, '#planPreview'), /大同|呼和浩特/);
      await p.click('#planApply');
      const west = await saved();
      assert.equal(west.way, 270);
      assert.ok(west.planned && west.tripDays === 5);
      // the same choice beside the itinerary goes straight onto the map
      await p.click('[data-tool=ways]');
      await rows('#tripWays').first().waitFor();
      assert.deepEqual(await pressed('#tripWays'), ['270']);
      await p.click('#tripWays [data-way="90"]');
      await p.waitForFunction(() => JSON.parse(localStorage.sjrt01_state).way === 90);
      const east = await saved();
      assert.notDeepEqual([...east.selected].sort(), [...west.selected].sort());
      assert.equal(await text(p, '#figDays'), '5');
      assert.match(await text(p, '#toast'), /往东/);
      assert.deepEqual(await pressed('#tripWays'), ['90']);
      // shorter days are planned anew on the same side, and a link opens the same route
      await p.click('#tab-prefs');
      await p.locator('#idealSlider').fill('5');
      await p.locator('#idealSlider').dispatchEvent('change');
      assert.equal((await saved()).way, 90);
      await p.click('#tab-trip');
      await p.click('[data-tool=export]');
      assert.match(await p.locator('#exportText').inputValue(), /way=90/);
    }),
    s.test('the scale follows the zoom, the latitude and the unit, on both maps', async t => {
      const p = await open(t, { google: true });
      // the length the bar claims against the true length of its pixels at the middle of the map
      const right = async (name, lat) => {
        // once the map has come to rest: a flight between two cities zooms far out on its way
        await p.waitForFunction(() => { const s = document.getElementById('scale').innerText, still = s === window.__s ? (window.__n || 0) + 1 : 0; window.__s = s; window.__n = still; return still >= 5; }, null, { polling: 120 });
        const [said, px, zoom] = await p.evaluate(() => { const s = document.getElementById('scale'); return [s.innerText.trim(), s.querySelector('i').offsetWidth, +document.getElementById('zoomLevel').textContent]; });
        const [, n, unit] = said.replace(/,/g, '').match(/([\d.]+)\s*(公里|公尺|英里|英尺)/), metres = n * { 公里: 1000, 公尺: 1, 英里: 1609.344, 英尺: 0.3048 }[unit];
        const true_ = 40075016.686 * Math.cos(lat * Math.PI / 180) / (256 * 2 ** zoom) * px;
        assert.ok(Math.abs(metres / true_ - 1) < 0.06, `${name}: ${said} for ${Math.round(true_)} m`);
        assert.ok(px >= 36 && px <= 106, `${name}: ${px} px`);
        return unit;
      };
      const cities = Object.keys(D.CITY_MICRO).filter(id => D.POIS[id]).sort((a, b) => Math.abs(D.POIS[a].lat) - Math.abs(D.POIS[b].lat)), low = D.POIS[cities[0]], high = D.POIS[cities.at(-1)];
      assert.ok(Math.cos(high.lat * Math.PI / 180) < 0.7 * Math.cos(low.lat * Math.PI / 180), 'far enough apart to tell');
      await fly(p, high.id);
      await right(high.id, high.lat);
      await fly(p, low.id);
      await right(low.id, low.lat);
      await p.click('#tab-prefs');
      await p.click('#distUnit [data-dist=km]');
      assert.match(await right('kilometres', low.lat), /公/);
      await p.click('#distUnit [data-dist=mi]');
      assert.match(await right('miles', low.lat), /英/);
      for (let i = 0; i < 5; i++) { await p.click('#zoomIn'); await p.waitForTimeout(350); }
      assert.equal(await right('close up', low.lat), '英尺');
      assert.match(await p.locator('#scale').getAttribute('aria-label'), /比例尺：.+畫面中央/);
      await useGoogle(p);
      await right('Google', low.lat);
    }),
    s.test('phone: nothing overflows, sheet opens, controls do not overlap', async t => {
      const PARTS = ['.fly', '.recent', '#overviewBtn', '#resetBtn', '#layersBtn', '#legend', '#scale', '.sign'];
      const boxesOf = p => p.evaluate(all => all.map(s => { const b = document.querySelector(s).getBoundingClientRect(); return { s, l: b.left, r: b.right, t: b.top, b: b.bottom }; }), PARTS);
      const apart = (boxes, w, h, who) => { for (const a of boxes) {
        assert.ok(a.r > a.l && a.l >= 9 && a.r <= w - 9 && a.t >= 0 && a.b <= h, `${who} ${a.s} ${a.l}-${a.r}`);
        for (const b of boxes) if (a.s < b.s) assert.ok(a.r <= b.l || b.r <= a.l || a.b <= b.t || b.b <= a.t, `${who} ${a.s} over ${b.s}`);
      } };
      const narrow = await open(t, { phone: true });
      await narrow.setViewportSize({ width: 360, height: 640 });
      for (const lang of await narrow.$$eval('#langSelect option', all => all.map(e => e.value))) { // the longest words of nine languages on a small phone
        await narrow.selectOption('#langSelect', lang);
        await narrow.waitForFunction(() => Math.abs(document.querySelector('.tabs').getBoundingClientRect().bottom - innerHeight) < 1.5, null, { timeout: 3000 }); // all of the sheet's head shows, however many lines it takes
        const boxes = await boxesOf(narrow), row = boxes.slice(0, 4);
        apart(boxes, 360, 640, lang);
        assert.ok(row.every(x => x.t === row[0].t && x.b - x.t <= 36), `${lang}: one low row`);
        assert.ok(boxes.at(-1).t - boxes[4].b > 300, `${lang}: the map is free between the buttons and the sheet, but for the legend`);
      }
      for (const lang of ['ar', 'pt-BR', 'zh-TW']) {
        const p = await open(t, { phone: true, state: { lang } });
        assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), 390);
        apart(await boxesOf(p), 390, 844, lang);
        await p.tap('#tab-places');
        assert.ok(await p.locator('#panel').evaluate(e => e.classList.contains('open')));
        assert.equal(await p.locator('#layersBtn').isVisible(), false, 'or the sheet cuts it in half');
        await p.locator('#placeList [data-open=lv]').scrollIntoViewIfNeeded();
        await p.waitForTimeout(350);
        await p.tap('#placeList [data-open=lv]');
        await p.tap('#card [data-card=fly]');
        await p.waitForFunction(() => +document.getElementById('zoomLevel').textContent >= 10);
        assert.ok(await p.locator('#card').isHidden());
      }
    }),
    s.test('phone: one button holds the kind of map and the four ways to name places, and the legend unfolds', async t => {
      const p = await open(t, { phone: true }), dock = p.locator('#labelDock'), names = () => p.locator('#leafletMap .lbl:not(.day):visible').count();
      assert.equal(await dock.isVisible(), false);
      await p.tap('#layersBtn');
      assert.equal(await p.getAttribute('#layersBtn', 'aria-expanded'), 'true');
      assert.equal(await p.locator('#labelDock [data-label]:visible').count(), 4);
      const box = await dock.boundingBox();
      assert.ok(box.x >= 9 && box.x + box.width <= 381, 'inside the screen');
      assert.ok(await names() > 0);
      await p.tap('#labelDock [data-label=none]');
      assert.equal(await names(), 0);
      assert.ok(await dock.isVisible(), 'stays, so that one can compare');
      await p.tap('#labelDock [data-base=satellite]');
      assert.equal(await p.getAttribute('[data-base=satellite]', 'aria-pressed'), 'true');
      const [x, y] = await p.evaluate(() => { // a finger also hits what is near it
        const taken = [...document.querySelectorAll('.float, #panel, #leafletMap .leaflet-marker-icon *')].map(e => e.getBoundingClientRect()).filter(r => r.width);
        for (let y = 200; y < 700; y += 9) for (let x = 20; x < 370; x += 9) if (!taken.some(r => x > r.left - 24 && x < r.right + 24 && y > r.top - 24 && y < r.bottom + 24)) return [x, y];
      });
      await p.touchscreen.tap(x, y); // open country
      assert.equal(await dock.isVisible(), false, 'a tap on the map puts it away');
      await p.tap('#layersBtn');
      await p.tap('#engineBtn');
      assert.ok(await p.locator('dialog[open] #keyForm, dialog[open] [name=engine]').first().isVisible() || await p.locator('dialog[open]').count());
      await p.keyboard.press('Escape');
      assert.equal(await dock.isVisible(), false);
      // the legend: one list, the rest when pressed
      assert.equal(await p.locator('#legHint').isVisible(), false);
      const low = (await p.locator('#legend').boundingBox()).height;
      await p.tap('.leg-more');
      assert.ok(await p.locator('#legHint').isVisible());
      assert.ok((await p.locator('#legend').boundingBox()).height > low && low <= 46, `${low} px`);
      await p.tap('.leg-more');
      assert.equal(await p.locator('#legHint').isVisible(), false);
      // the buttons of the trip stand two by two, the first alone when their number is odd
      await p.tap('#tab-trip');
      await p.waitForTimeout(350);
      const [plan, text] = await p.$$eval('#tripTools > .wide', all => all.map(e => { const r = e.getBoundingClientRect(); return { y: r.top, h: r.height, w: r.width }; }));
      assert.ok(plan.y === text.y && plan.h === text.h && Math.abs(plan.w - text.w) < 1 && plan.h < 50, JSON.stringify([plan, text]));
      // a wide screen has everything in sight again
      await p.setViewportSize({ width: 1200, height: 800 });
      assert.ok(await dock.isVisible() && await p.locator('.map-bottom .base').isVisible());
      assert.equal(await p.locator('#layersBtn').isVisible(), false);
      assert.match(await p.innerText('#overviewBtn'), /路線全覽/, 'in words where there is room');
    }),
    s.test('a language page opens its route on the map in its own language', async t => {
      const p = await open(t, { phone: true, state: { lang: 'en' }, hash: '#go?lang=ja&tour=jp_hokkaido' });
      assert.equal(await p.evaluate(() => document.documentElement.lang), 'ja');
      assert.match(await p.title(), /^RoadTrip Butler 世界/);
      assert.equal(new URL(p.url()).hash, '');
      const row = readFileSync(new URL('../ja.html', import.meta.url), 'utf8').split('tour=jp_hokkaido">')[1].split('</li>')[0];
      const days = +row.match(/約 (\d+) 日/)[1];
      assert.ok(Math.abs(await text(p, '#figDays') - days) <= 1, `${await text(p, '#figDays')} and ${days} on the page`); // it counts on a day in season
      assert.equal(await text(p, '#figStops'), row.match(/(\d+) か所/)[1]);
      await p.waitForTimeout(500);
      const off = await p.$$eval('#leafletMap .pin', all => all.map(e => e.getBoundingClientRect()).filter(r => r.left < 0 || r.right > innerWidth || r.top < 0 || r.bottom > document.getElementById('panel').getBoundingClientRect().top).length);
      assert.equal(off, 0, 'the whole route is in view');
      assert.equal(await p.locator('#panel').evaluate(e => e.classList.contains('open')), false);
      await p.waitForFunction(() => JSON.parse(localStorage.sjrt01_state).trips.some(x => x.origin === 'la')); // the route from before is among the recent ones
      const q = await open(t, { state: null, hash: '#go?lang=ar' }); // no route: a first visit as always, in the language of the page
      assert.equal(await q.evaluate(() => document.documentElement.dir), 'rtl');
      assert.ok(await q.locator('#helloDialog').isVisible());
      const bad = await open(t, { state: {}, hash: '#go?lang=xx&tour=constructor' });
      assert.equal(await text(bad, '#originName'), '洛杉磯');
      const shared = await open(t, { state: { selected: ['la'] }, hash: '#trip?o=sapporo&s=sapporo.hakodate' });
      await shared.waitForTimeout(500);
      assert.ok((await shared.$$eval('#leafletMap .pin', all => all.map(e => e.getBoundingClientRect()).filter(r => r.left > 400 && r.right < innerWidth && r.top > 0 && r.bottom < innerHeight).length)) >= 2, 'a shared route too');
    }),
    s.test('the language pages fit a phone, and show what the list of suggested routes shows', async t => {
      const ctx = await browser.newContext({ viewport: { width: 360, height: 700 } }), page = await ctx.newPage();
      t.after(() => ctx.close());
      await ctx.route(/^https?:/, r => { const f = new URL(r.request().url()).pathname.slice(1); return /^[a-z-]+$/.test(f) ? r.fulfill({ contentType: 'text/html; charset=utf-8', body: readFileSync(new URL(`../${f}.html`, import.meta.url)) }) : r.fulfill({ contentType: 'image/png', body: PNG }); });
      for (const path of ['zh-hant', 'zh-hans', 'en', 'ko', 'ja', 'fr', 'es', 'pt', 'ar']) {
        await page.goto(PAGE + path);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360, path);
        const [l, r] = await page.evaluate(() => { const b = document.querySelector('.sign').getBoundingClientRect(); return [b.left, innerWidth - b.right]; });
        assert.equal(l, r, path);
        assert.equal(await page.locator('.go').getAttribute('href').then(h => h.startsWith('/#go?lang=')), true);
        assert.equal(await page.locator('.langs a').count(), 8);
      }
      const p = await open(t, { state: { lang: 'fr-FR' } });
      await p.locator('#tripTools .wide').first().click();
      await p.click('[data-field=planTour]');
      await p.click('#originRegions [data-region=EU]');
      const rows = await p.$$eval('#originBody [data-tour]', all => all.map(e => [e.dataset.tour, e.querySelector('b').textContent, ...[...e.querySelectorAll('small')].at(-1).innerText.match(/[\d\s\u202f]+km|\d+ lieux/g) || []]));
      assert.ok(rows.length > 30, `${rows.length}`);
      const fr = readFileSync(new URL('../fr.html', import.meta.url), 'utf8').replace(/&amp;/g, '&');
      for (const [id, name, ...facts] of rows) {
        const row = fr.split(`tour=${id}">`)[1].split('</li>')[0];
        assert.ok(row.startsWith(name), `${id}: ${name}`);
        for (const f of facts) assert.ok(row.replace(/\s/g, ' ').includes(f.trim().replace(/\s/g, ' ')), `${id}: ${f}`);
      }
    }),
    s.test('while the app loads its name and purpose stand on the page, in the visitor\u2019s language, and in all without scripts', async t => {
      const ctx = await browser.newContext({ locale: 'ko-KR' }), page = await ctx.newPage(), bare = await (await browser.newContext({ javaScriptEnabled: false })).newPage();
      t.after(async () => { await ctx.close(); await bare.context().close(); });
      const early = HTML.slice(0, HTML.indexOf('<div id="app">')); // as far as a slow connection has come
      for (const x of [page, bare]) { await x.route(/^https?:/, r => r.request().url() === PAGE ? r.fulfill({ contentType: 'text/html; charset=utf-8', body: early }) : r.abort()); await x.goto(PAGE); }
      assert.deepEqual(await page.$$eval('#intro p', all => all.filter(e => e.offsetHeight).map(e => e.lang)), ['ko']);
      assert.equal(await page.getAttribute('html', 'lang'), 'ko');
      assert.equal(await bare.locator('#intro p:visible').count(), 9);
      assert.equal(await bare.locator('#intro a').count(), 9);
    }),
    s.test('Google: China shifts on road maps only, Korea never, routes fade', async t => {
      const p = await open(t, { google: true });
      await useGoogle(p);
      const poly = () => p.evaluate(() => [...window.__g.polys].map(x => x.o.paths[0]));
      const near = (list, [lat, lon], tol) => list.some(c => Math.abs(c.lat - lat) < tol && Math.abs(c.lng - lon) < tol);
      const seoul = D.CITY_MICRO.seoul.zones[0].coords[0], shanghai = D.CITY_MICRO.shanghai.zones[0].coords[0];

      await fly(p, 'seoul');
      assert.ok(near(await poly(), seoul, 1e-9), 'Seoul must stay on WGS-84');
      await fly(p, 'shanghai');
      assert.ok(!near(await poly(), shanghai, 1e-3) && near(await poly(), shanghai, 1e-2), 'Shanghai must shift');
      await p.click('[data-base=satellite]');
      assert.ok(near(await poly(), shanghai, 1e-9), 'satellite must not shift');
      await p.click('[data-base=terrain]');
      assert.ok(!near(await poly(), shanghai, 1e-3), 'terrain must shift again');

      const opacity = () => p.evaluate(() => [...new Set([...window.__g.lines].filter(l => l.o.strokeColor && l.o.strokeColor !== '#ffffff').map(l => l.o.strokeOpacity))]);
      assert.deepEqual(await opacity(), [0.34]);
      await p.click('#overviewBtn');
      assert.deepEqual(await opacity(), [0.94]);
      assert.equal((await poly()).length, 0);
      await p.locator('#googleMap .pin.start').click();
      assert.match(await text(p, '#cardTitle'), /洛杉磯/);
    }),
    s.test('universities: hidden until switched on, then on the map, in search and in the trip', async t => {
      const p = await open(t, { state: { lang: 'en', started: true } });
      const pins = () => p.locator('#leafletMap .campus').count(), stops = () => text(p, '#figStops');
      assert.equal(await pins(), 0);
      await p.click('#tab-places');
      assert.equal(await p.locator('[data-type=campus]').count(), 0);
      await p.fill('#placeSearch', 'Stanford');
      assert.equal(await p.locator('#placeList [data-pick]').count(), 0);
      await p.click('#tab-prefs');
      assert.ok(!await p.isChecked('#uniQs') && !await p.isChecked('#uniUs'));
      await p.check('#uniQs');
      assert.equal(await pins(), 199, 'the QS 200 but Moscow: no route goes to Russia');
      await p.check('#uniUs');
      assert.equal(await pins(), 270);
      await p.click('#tab-places');
      const before = await stops();
      await p.locator('#placeList [data-open]', { hasText: 'Stanford University' }).click();
      assert.match(await text(p, '#card'), /QS World University Rankings 2027: no\. \d+/);
      assert.doesNotMatch(await text(p, '#card'), /Safety score/);
      await p.click('#card [data-card=toggle]');
      assert.equal(+await stops(), +before + 1);
      assert.match(await p.locator('#dayList').textContent(), /Stanford University/);
      await p.click('#tab-prefs');
      await p.uncheck('#uniQs');
      await p.uncheck('#uniUs');
      assert.equal(await pins(), 1, 'the one on the trip stays');
      await p.reload();
      await p.waitForSelector('.day', { state: 'attached' });
      assert.match(await p.locator('#dayList').textContent(), /Stanford University/);
    }),
    s.test('cruise ports: on the map, near the trip, with cruises, lines, emergency numbers and records that keep their limits', async t => {
      const p = await open(t, { state: { lang: 'en', started: true } });
      const pins = () => p.locator('#leafletMap :is(.dot.port, .pin.port)').count();
      assert.ok(await pins() >= 45);
      await p.locator('#dayList details.unis summary', { hasText: 'cruise ports' }).click();
      await p.click('#dayList [data-open=port_losangeles]');
      assert.match(await text(p, '#card'), /Typical cruises/);
      assert.doesNotMatch(await text(p, '#card'), /Safety score/);
      assert.ok(await p.locator('#card .cruises > li').count() >= 1);
      assert.equal(await p.locator('#card [data-card=toggle]').count(), 0, 'a port is a start or an end, never a stop on the way');
      assert.ok(await p.locator('#card details.more-lines [data-line]').count() >= 1, 'every other line opens from here too');
      await p.locator('#card .chips [data-line]').first().click();
      assert.ok(await p.locator('#card a[href^="tel:"]').count() >= 1);
      for (const k of ['vsp', 'cvssa', 'incidents', 'actions']) assert.equal(await p.locator(`#card details[data-section=${k}]`).count(), 1, k);
      assert.match(await text(p, '#card'), /not combined into one score/);
      assert.equal(await p.locator('#card .score').count(), 0, 'no red, yellow or green for a cruise line');
      await p.click('#card [data-card=back]');
      await p.click('#card [data-card=end]');
      await p.waitForFunction(() => JSON.parse(localStorage.sjrt01_state).end === 'port_losangeles');
      assert.equal(await p.locator('#dayList .stop [data-open]').last().getAttribute('data-open'), 'port_losangeles');
      await p.click('#tab-prefs');
      assert.ok(await p.isChecked('#cruise'));
      await p.uncheck('#cruise');
      assert.equal(await pins(), 1, 'the port the trip ends at stays');
      await p.check('#cruise');
      await p.click('#tab-places');
      await p.fill('#placeSearch', 'cruise');
      assert.ok(await p.locator('#placeList [data-open^=port_]').count() >= 10);
      assert.equal(await p.locator('#placeList li:has([data-open^=port_]) [data-pick]').count(), 0);
      await p.click('#tab-trip');
      await p.click('#tripTools [data-tool=export]');
      assert.match(await p.inputValue('#exportText'), /Departure months: .*\n.*Typical cruises: /);
    }),
    s.test('a cruise in the trip: added from its port, its nights in one block, a dashed line, and kept by links and recent routes', async t => {
      const p = await open(t, { state: { lang: 'en', started: true, origin: 'la', selected: ['la', 'sd'] } });
      const days = async () => +await p.textContent('#figDays'), saved = () => p.evaluate(() => JSON.parse(localStorage.sjrt01_state));
      const before = await days();
      await p.click('#tab-places');
      await p.fill('#placeSearch', 'Long Beach');
      await p.locator('#placeList [data-open=port_longbeach]').first().click();
      await p.locator('#card [data-card=voyage]').first().click();
      await p.waitForSelector('#dayList [data-ship]');
      assert.match(await p.locator('#toast').textContent(), /3 nights on board/);
      assert.match(await text(p, '#card .cruises li.mine'), /In your trip/);
      // the nights are one block of days; the morning after, the drive goes on from the port
      const block = await text(p, '#dayList .day:has([data-ship])');
      assert.match(block, /^Days 1–3/);
      assert.match(block, /Possible calls \(they vary by line and sailing\)/);
      assert.match(block, /not the course the ship sails/);
      assert.equal(await days(), before + 3);
      assert.match(await text(p, '#dayList .day:has([data-ship]) + .day'), /^Day 4[\s\S]*You leave after getting off in the morning/);
      assert.match(await text(p, '#figDistance'), /3 nights on board/);
      assert.equal(await p.locator('#tripTools [data-dir], #tripTools [data-tool=swap]').count(), 0, 'no other way round for a trip with a cruise');
      // the map: a dashed line through the calls, named by its nights
      assert.ok(await p.locator('#leafletMap path[stroke-dasharray]').count() >= 2);
      assert.equal(await p.locator('#leafletMap .lbl.day', { hasText: 'Cruise · 3 nights' }).count(), 1);
      assert.match(await text(p, '#legend'), /Cruise \(sketch\)/);
      await p.selectOption('#dayList [data-voyage-nights]', '4');
      assert.equal(await days(), before + 4);
      assert.equal((await saved()).voyage.nights, 4);
      // the text to take along, and the link to share
      await p.click('#tripTools [data-tool=export]');
      const out = await p.inputValue('#exportText');
      assert.match(out, /Cruise: .*\(4 nights on board\)/);
      assert.match(out, /On board \(night 2\)/);
      assert.match(out, /the cruise fare and port parking/);
      assert.match(new URLSearchParams(out.match(/#trip\?(\S+)/)[1]).get('cruise'), /^port_longbeach~4~/);
      await p.click('#exportDialog [data-close]');
      await p.reload();
      await p.waitForSelector('#dayList [data-ship]');
      assert.equal(await days(), before + 4, 'kept on this device');
      await p.click('#resetBtn');
      assert.equal(await p.locator('#dayList [data-ship]').count(), 0);
      await p.selectOption('#recentSelect', { index: 1 });
      await p.waitForSelector('#dayList [data-ship]');
      await p.click('#dayList [data-voyage=remove]');
      assert.equal(await p.locator('#dayList [data-ship]').count(), 0);
      assert.equal(await days(), before);
      // a one-way cruise with no trip yet: from the city by the port to the one where the ship comes in
      await p.evaluate(() => { localStorage.sjrt01_state = JSON.stringify({ lang: 'en', started: true, hello: true }); });
      await p.reload();
      await p.waitForSelector('#dayList > *', { state: 'attached' });
      await p.click('#tab-places');
      await p.fill('#placeSearch', 'Canada Place');
      await p.locator('#placeList [data-open=port_vancouver]').first().click();
      await p.locator('#card .cruises li', { hasText: 'One way: ends at' }).locator('[data-card=voyage]').first().click();
      await p.waitForSelector('#dayList [data-ship]');
      const now = await saved();
      assert.equal(now.voyage.port, 'port_vancouver');
      assert.equal(now.origin, 'vancouver');
      assert.equal(now.end, 'kenaifjords');
      assert.match(await text(p, '#dayList .day:has([data-ship])'), /The car cannot sail with you/);
    }),
    s.test('city sights: found by name, listed in the city and marked on the map', async t => {
      const p = await open(t, { state: { lang: 'en', started: true } });
      await p.click('#tab-places');
      await p.fill('#placeSearch', 'bay aquarium');
      await p.locator('[data-see]', { hasText: 'Monterey Bay Aquarium' }).click();
      assert.match(await text(p, '#cardTitle'), /^Monterey Bay Aquarium$/);
      await p.waitForFunction(() => +document.getElementById('zoomLevel').textContent >= 10 && document.querySelectorAll('#leafletMap .spot.sight').length);
      assert.ok(await p.locator('#leafletMap .spot.sight').count() >= 3);
      await p.click('#card [data-card=back]');
      assert.ok(await p.locator('#card [data-sight]').count() >= 8);
      await p.locator('#card [data-section=sights] summary').click();
      await p.locator('#card [data-section=sights] [data-sight]').first().click();
      assert.match(await text(p, '#card'), /City sight in Monterey/);
    }),
    s.test('prices in the traveller’s own money: asked for only when chosen, original kept, remembered', async t => {
      const trip = { origin: 'osaka', selected: ['osaka', 'kyoto'], states: [] }, card = p => p.locator('#dayList [data-open=kyoto]').first().click(), asked = p => p.urls.filter(u => u.includes('er-api')).length;
      const p = await open(t, { state: trip });
      await card(p);
      const before = await p.locator('#card .body').innerText();
      assert.equal(asked(p), 0, 'no rates before a currency is chosen');
      assert.equal(await p.locator('#card .fx').count(), 0);
      const original = before.match(/([\d,]+) 日圓/);
      await p.focus('#card [data-currency]');
      await p.selectOption('#card [data-currency]', 'TWD');
      await p.waitForSelector('#card .fx', { state: 'attached' });
      const after = await p.locator('#card .body').innerText(), own = new Intl.NumberFormat('en', { maximumSignificantDigits: 3 }).format(original[1].replace(',', '') / 160 * 32);
      assert.ok(after.includes(`${original[0]} ≈ NT$${own}`), 'the price as published, then the amount');
      assert.ok(await p.evaluate(() => document.activeElement.matches('#card [data-currency]')), 'the list keeps the focus');
      assert.equal(await p.locator('#card .fx-row a[href="https://www.exchangerate-api.com"]').count(), 1);
      await p.reload();
      await p.waitForSelector('#dayList > *', { state: 'attached' });
      await card(p);
      assert.ok(await p.locator('#card .fx').count() > 0);
      assert.equal(asked(p), 1, 'today’s rates are kept');
      await p.selectOption('#card [data-currency]', 'JPY');
      assert.equal(await p.locator('#card .fx').count(), 0, 'yen need no conversion into yen');
      await p.click('#tab-prefs');
      assert.equal(await p.inputValue('#currency'), 'JPY');
      await p.selectOption('#currency', '');
      assert.equal(await p.locator('.fx').count(), 0);

      const us = await open(t, { state: { currency: 'EUR', origin: 'la', selected: ['la', 'zion', 'bryce'], states: [] } });
      assert.match(await text(us, '.deal'), /US\$70 ≈ €56/);
    }),
    s.test('prices in the small windows on the map follow the chosen currency, on both engines', async t => {
      const p = await open(t, { google: true, state: { currency: 'TWD', origin: 'osaka', selected: ['osaka', 'kyoto'], states: [] } });
      await p.waitForFunction(() => localStorage.sjrt01_rates);
      await fly(p, 'kyoto');
      await p.waitForSelector('#leafletMap .item.spot.lot', { state: 'attached' });
      await p.locator('#leafletMap .item.spot.lot').first().dispatchEvent('click');
      assert.match(await text(p, '.leaflet-popup'), /日圓 ≈ NT\$\d/);
      await useGoogle(p);
      await p.waitForSelector('#googleMap .item.spot.lot', { state: 'attached' });
      await p.locator('#googleMap .item.spot.lot').first().dispatchEvent('click');
      assert.match(await p.evaluate(() => window.__g.info), /日圓<span class="fx"> ≈ NT\$\d/);
    }),
    s.test('prices: without a connection the original stays and the reader is told', async t => {
      const p = await open(t, { rates: false, state: { lang: 'en', currency: 'TWD', origin: 'osaka', selected: ['osaka', 'kyoto'], states: [] } });
      await p.locator('#dayList [data-open=kyoto]').first().click();
      await p.waitForFunction(() => /can’t be reached/.test(document.querySelector('#card .fx-row').textContent));
      assert.equal(await p.locator('#card .fx').count(), 0);
      assert.match(await p.locator('#card .body').innerText(), /¥\d/);
    }),
    s.test('the trip as text: complete for a reader without a signal and for another AI', async t => {
      const p = await open(t, { state: { origin: 'phx', selected: ['phx', 'sedona', 'gc', 'mv', 'fourcorners'], states: [], startDate: '2099-01-06' } });
      await p.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(PAGE).origin });
      await p.click('#tripTools [data-tool=export]');
      const full = await p.inputValue('#exportText'), days = +await text(p, '#figDays');
      for (const name of ['鳳凰城', '塞多納', '大峽谷', '紀念碑谷', '四角紀念碑']) assert.ok(full.includes(name), name);
      assert.equal(full.match(/^== 第 \d+ 天/gm).length, days);
      assert.match(full, /座標：36\.0544, -112\.1401/);
      assert.match(full, /每人 US\$10/);
      assert.match(full, /至少保持 100 英尺/, 'how far to stay from wildlife');
      assert.match(full, /這站不是城市/, 'a night at a park says that rooms may be few');
      assert.ok(full.trim().split('== 給 AI 的說明 ==')[1].includes('不要編造'), 'the instructions come last');
      assert.doesNotMatch(full, /undefined|null|NaN|\{\w+\}|<\w/);
      const links = full.match(/https:\/\/www\.google\.com\/maps\/dir\/\S+/g);
      assert.ok(links.length >= days);
      for (const u of links) assert.ok((new URL(u).searchParams.get('waypoints') || '').split('|').length <= 3, 'phones take three stops on the way');
      await p.click('#exportCopy');
      assert.equal(await p.evaluate(() => navigator.clipboard.readText()), full);
      const [file] = await Promise.all([p.waitForEvent('download'), p.click('#exportSave')]);
      assert.equal(file.suggestedFilename(), `roadtrip-phx-${days}d.txt`);
      await p.click('#exportSize [data-size=short]');
      const short = await p.inputValue('#exportText');
      assert.ok(short.length < full.length * 0.85 && short.includes('座標') && short.includes('給 AI 的說明'));

      // The link inside opens the same trip for someone else, and keeps what they had.
      const link = full.match(/https?:\/\/\S+#trip\S+/)[0], q = await open(t, { state: { origin: 'paris', selected: ['paris', 'brussels'], states: [] } });
      await q.evaluate(u => { location.hash = new URL(u).hash; }, link);
      await q.waitForFunction(() => /鳳凰城/.test(document.getElementById('originName').textContent));
      const names = x => x.locator('#dayList .stop .nm').allTextContents();
      assert.deepEqual(await names(q), await names(p));
      assert.equal(await q.evaluate(() => location.hash), '');
      assert.match(await q.locator('#recentSelect option').nth(1).innerText(), /巴黎/);
      // Nonsense in a link changes nothing, and numbers out of range fall back.
      await q.evaluate(() => { location.hash = '#trip?o=nowhere&s=la'; });
      await q.evaluate(() => { location.hash = '#trip?o=la&s=la.lv.constructor&tripDays=99999&idealHours=-3&startDate=2099-99-99&lang=xx'; });
      await q.waitForFunction(() => /洛杉磯/.test(document.getElementById('originName').textContent));
      const s = await q.evaluate(() => JSON.parse(localStorage.sjrt01_state));
      assert.deepEqual([s.selected, s.tripDays, s.idealHours, s.startDate, s.lang], [['la', 'lv'], 0, 6.5, '', 'zh-TW']);
    }),
    s.test('trip cost: nights by room, class of hotel, own price and season', async t => {
      const p = await open(t, { state: { origin: 'slc', selected: ['slc', 'grandteton', 'yellowstone'], states: [], startDate: '2027-07-10' } });
      const num = s => Number(s.replace(/[^\d.]/g, '')), out = p.locator('#costOut'), sum = async () => num(await p.locator('#costSum').innerText());
      await p.click('#costs > summary');
      const beds = async () => num(await out.locator('h3 b').first().innerText()), usual = await beds(), all = await sum(), nights = +(await out.locator('.costs small').first().innerText()).match(/^(\d+) 晚$/)[1];
      assert.match(await out.locator('h3').first().innerText(), /住宿/);
      assert.equal(nights, await p.locator('#dayList .day').count() - 1);
      const line = p.locator('[data-room]').first(), room = num(await line.innerText());
      assert.match(await line.innerText(), /^一間房約 US\$\d+$/);
      const until = f => p.waitForFunction(([was]) => +document.querySelector('#costOut h3 b').textContent.replace(/[^\d.]/g, '') !== was, [f]);
      await p.click('[data-level="2"]');
      await until(usual);
      const comfort = await beds();
      assert.ok(comfort > usual * 1.2 && num(await line.innerText()) > room * 1.2, 'the line under each day changes with it');
      assert.equal(await p.locator('[data-level="2"]').getAttribute('aria-pressed'), 'true');
      // five people take three rooms, or as many as they say
      await p.fill('[data-cost=people]', '5');
      await p.keyboard.press('Tab');
      await until(comfort);
      assert.ok(Math.abs(await beds() - comfort * 3) <= 3 && await p.locator('[data-cost=rooms]').getAttribute('placeholder') === '3');
      const three = await beds();
      await p.fill('[data-cost=rooms]', '2');
      await p.keyboard.press('Tab');
      await until(three);
      const two = await beds();
      // their own price for a night counts for every night there; Tab goes on although the list is drawn anew
      await p.fill('[data-price=bed][data-key=US]', '100');
      await p.keyboard.press('Tab');
      await until(two);
      assert.equal(await beds(), 200 * nights);
      assert.equal(num(await line.innerText()), 100);
      await p.reload();
      await p.waitForSelector('.day', { state: 'attached' });
      assert.deepEqual([await p.locator('[data-price=bed][data-key=US]').inputValue(), await p.locator('[data-cost=rooms]').inputValue()], ['100', '2']);
      await p.click('#costs > summary');
      await p.uncheck('[data-cost=costBeds]');
      await p.waitForFunction(() => /油錢/.test(document.querySelector('#costOut h3').textContent));
      assert.ok(await sum() < all && await p.locator('#bedForm').isHidden());
      assert.match(await out.innerText(), /沒有算進去[^]*住宿/);
      // a motorhome pays for a pitch, and no class of hotel is asked for
      const q = await open(t, { state: { origin: 'la', selected: ['la', 'sf'], states: [], travel: 'rv', lang: 'en' } });
      await q.click('#costs > summary');
      assert.match(await q.locator('#costOut h3').first().innerText(), /RV sites/);
      assert.equal(await q.locator('[data-level], [data-cost=rooms]').count(), 0);
      assert.equal(await q.locator('[data-price=bed]').getAttribute('data-key'), 'rv_US');
    }),
    s.test('trip cost: fuel, tolls and tickets follow the traveller\'s own figures', async t => {
      const p = await open(t, { state: { origin: 'lv', selected: ['lv', 'zion', 'bryce', 'gc', 'mv'], states: [], costs: { noBeds: true } } });
      const sum = async () => Number((await p.locator('#costSum').innerText()).replace(/[^\d.]/g, ''));
      const first = await sum();
      assert.ok(first > 250, 'the total shows before the panel is opened');
      await p.click('#costs > summary');
      assert.match(await p.locator('#costOut').innerText(), /America the Beautiful[^]*3 處用年票比分開買便宜，分開買共 US\$705[^]*US\$250/);
      await p.check('[data-cost=costUsHome]');
      await p.waitForFunction(() => /US\$105/.test(document.getElementById('costOut').textContent));
      const home = await sum();
      assert.ok(Math.abs(first - home - 170) <= 2);
      // a price from the pump, typed per gallon; Tab goes on to the next field although the list is drawn anew
      await p.fill('[data-price=pump][data-key=US]', '10');
      await p.keyboard.press('Tab');
      await p.waitForFunction(() => document.querySelector('#costOut .costs b').textContent.includes('US$33'));
      assert.ok(await sum() > home);
      await p.fill('[data-cost=use]', '14.7');
      await p.keyboard.press('Tab');
      await p.waitForFunction(() => document.querySelector('#costOut .costs b').textContent.includes('US$67'));
      await p.click('[data-kind=diesel]');
      assert.equal(await p.locator('[data-kind=diesel]').getAttribute('aria-pressed'), 'true');
      await p.click('#tripTools [data-tool=export]');
      assert.match(await p.inputValue('#exportText'), /== 旅費估算 ==\n合計：US\$[^]*柴油[^]*沒有算進去：\n {2}- 住宿\n {2}- 餐飲/);
      await p.keyboard.press('Escape');
      // kept for the next visit, and never part of a shared link
      await p.reload();
      await p.waitForSelector('.day', { state: 'attached' });
      assert.equal(await p.locator('[data-cost=use]').inputValue(), '14.7');
      assert.equal(await p.locator('[data-price=pump][data-key=US]').inputValue(), '10');

      // several currencies stay apart until one is chosen
      const q = await open(t, { state: { origin: 'munich', selected: ['munich', 'zurich', 'innsbruck'], states: [], costs: { noBeds: true } } });
      assert.match(await q.locator('#costSum').innerText(), /€[\d,.]+ \+ CHF|CHF [\d,.]+ \+ €/);
      await q.click('#costs > summary');
      const tolls = q.locator('#costOut .costs').nth(1);
      assert.match(await tolls.innerText(), /瑞士\s*年票\s*CHF\s40/);
      await q.uncheck('[data-cost=costTollRoads]');
      await q.waitForFunction(() => !/CHF\s40/.test(document.getElementById('costOut').textContent));
      // units: usual ones first, then whatever the traveller picks, in the panel or under Preferences
      const use = q.locator('[data-cost=use]');
      assert.equal(await q.locator('[data-unit=useUnit]').inputValue(), 'kml');
      assert.equal(await use.inputValue(), '12.5');
      const before = await q.locator('#costSum').innerText();
      await q.selectOption('[data-unit=useUnit]', 'l100');
      assert.equal(await use.inputValue(), '8');
      await q.selectOption('[data-unit=useUnit]', 'mpg');
      assert.equal(await use.inputValue(), '29.4');
      assert.equal(await q.locator('#costSum').innerText(), before, 'another unit is not another price');
      await q.selectOption('[data-unit=distUnit]', 'mi');
      assert.match(await q.locator('#dayList .day-head').first().innerText(), /英里|mi/);
      await q.click('#tab-prefs');
      assert.deepEqual(await q.locator('#pane-prefs [aria-pressed=true][data-dist], #pane-prefs [aria-pressed=true][data-use]').evaluateAll(l => l.map(b => b.dataset.dist || b.dataset.use)), ['mi', 'mpg']);
      await q.click('[data-dist=km]');
      assert.match(await q.locator('#dayList .day-head').first().textContent(), /公里/);
      const rv = await open(t, { state: { origin: 'munich', selected: ['munich', 'zurich'], states: [], travel: 'rv', lang: 'en' } });
      assert.equal(await rv.locator('[data-kind=diesel]').getAttribute('aria-pressed'), 'true', 'European motorhomes run on diesel');
      assert.match(await rv.locator('#costOut').textContent(), /3\.5 tonnes/);
    }),
    s.test('driving rules: every country of the trip, also one that is only passed', async t => {
      const p = await open(t, { state: { origin: 'munich', selected: ['munich', 'venice'], states: [] } });
      const rows = p.locator('#lands [data-land]');
      assert.deepEqual(await rows.evaluateAll(l => l.map(x => x.dataset.land)), ['DE', 'AT', 'IT']);
      assert.match(await rows.nth(1).locator('summary').innerText(), /奧地利[^]*只路過[^]*靠右行駛[^]*112[^]*要通行證/);
      const tip = p.locator('.strip [data-rules=AT]');
      assert.match(await tip.innerText(), /途中經過奧地利：.*先買通行證/);
      assert.equal(await tip.count(), 1, 'told once, not again on the way back');
      await tip.click();
      assert.equal(await rows.nth(1).evaluate(x => x.open), true);
      assert.match(await rows.nth(1).innerText(), /酒駕標準[^]*0\.05%[^]*一般速限[^]*130 km\/h/);
      await p.click('#tripTools [data-tool=export]');
      const full = await p.inputValue('#exportText');
      assert.ok(full.indexOf('== 開車須知 ==') < full.indexOf('== 第 1 天'), 'before the days, where it is found fast');
      assert.match(full, /奧地利 \(只路過\)\n {2}- 緊急電話：112/);
      await p.click('#exportSize [data-size=short]');
      const short = await p.inputValue('#exportText');
      assert.ok(short.includes('緊急電話') && !short.includes('一般速限'));

      // Belgium's vignette is announced for May 2027, so only a trip after that hears of it.
      const belgium = async startDate => { const q = await open(t, { state: { origin: 'paris', selected: ['paris', 'brussels'], states: [], startDate } }); return (await q.locator('.strip [data-rules=BE]').allInnerTexts()).join(); };
      assert.match(await belgium('2099-06-01'), /預定 2027年5月1日 起：高速公路要先買通行證/);
      const far = await open(t, { state: { origin: 'vienna', selected: ['vienna', 'budapest', 'sofia', 'thessaloniki'], states: [] } });
      assert.equal(await far.locator('#lands').evaluate(x => x.open), false, 'a long list starts closed');
      await far.locator('.strip [data-rules=RS]').click();
      assert.equal(await far.locator('#lands').evaluate(x => x.open), true);

      const uk = await open(t, { state: { origin: 'london', selected: ['london', 'paris'], states: [], lang: 'en' } });
      assert.match(await uk.locator('.strip [data-rules=FR]').first().innerText(), /drive on the right/);
      assert.match(await uk.locator('.strip [data-rules=GB]').innerText(), /drive on the left/, 'the side is told at every change');
      const la = await open(t, { state: { origin: 'la', selected: ['la', 'lv'], states: [] } });
      assert.equal(await la.locator('#lands [data-land]').count(), 1);
      assert.equal(await la.locator('.strip [data-rules]').count(), 0, 'no border, no note');
      await la.locator('#dayList [data-open=lv]').first().click();
      assert.match(await la.locator('#card').innerText(), /在美國開車[^]*911/);
    }),
    s.test('sightseeing flights: on the stop card, on the map, and on one list by continent and kind', async t => {
      const p = await open(t, { state: { origin: 'lv', selected: ['lv', 'gc', 'zion'], states: [] } });
      await p.locator('#dayList [data-open=lv]').first().click();
      assert.match(await p.locator('#card .links.air').innerText(), /直升機/);
      await p.locator('#card [data-ride="0"]').click();
      const card = await p.locator('#card').innerText();
      for (const s of ['時間', '起飛點', '業者', '安全紀錄']) assert.ok(card.includes(s), s);
      assert.ok(await p.locator('#card .src a').count() > 0, 'with its source');
      assert.ok(!/安全分 \d/.test(card), 'no score for an operator');
      await p.locator('#card [data-card=back]').click();
      await p.locator('#card [data-card=air]').click();
      const kind = k => p.locator(`#originBody [data-kind="${k}"]`).click(), rows = () => p.locator('#originBody [data-fly]').count(), all = await rows();
      assert.ok(all > 0);
      await kind('helicopter');
      assert.ok(await rows() <= all && (await p.locator('#originBody [data-fly] small').allInnerTexts()).every(x => x.startsWith('直升機')));
      await p.fill('#originSearch', '拉斯維加斯');
      await p.locator('#originBody [data-fly^="lv/"]').first().click();
      assert.equal(await p.locator('#originDialog').evaluate(d => d.open), false);
      assert.match(await p.locator('#card').innerText(), /拉斯維加斯/);
      await p.locator('#stage .spot.air').first().waitFor({ timeout: 5000 }); // marked where it takes off
      const nz = await open(t, { state: { origin: 'queenstown', selected: ['queenstown'], states: [] } }); // several from one airport: one marker, which opens the list
      await nz.locator('#tab-places').click();
      await nz.locator('#airBtn').click();
      await nz.fill('#originSearch', '皇后鎮');
      await nz.locator('#originBody [data-fly^="queenstown/"]').first().click();
      const shared = nz.locator('#stage .leaflet-marker-icon', { has: nz.locator('.spot.air') }).filter({ hasText: /^空中觀光 2$/ }).first();
      await shared.locator('.spot.air').click();
      await nz.locator('#card .links.air [data-ride]').nth(1).waitFor({ timeout: 5000 });
      const far = await open(t, { state: { origin: 'anchorage', selected: ['anchorage', 'denali'], states: [] } });
      await far.locator('#dayList [data-open=denali]').first().click();
      await far.locator('#card [data-ride="0"]').click();
      assert.match(await far.locator('#card dl.ride').innerText(), /離.+直線約 \d+ 英里/); // Talkeetna is a long way from the park entrance
      const stopped = await open(t, { state: { origin: 'danang', selected: ['danang', 'hanoi'], states: [] } });
      await stopped.locator('#dayList [data-open=hanoi]').first().click();
      assert.match(await stopped.locator('#card').innerText(), /空中觀光[\s\S]*下龍灣/);
      assert.equal(await stopped.locator('#card [data-ride]').count(), 0);
    }),
    s.test('flights between islands: in the day list, on the stop card, on one list, and in the text', async t => {
      const p = await open(t, { state: { origin: 'honolulu', selected: ['honolulu', 'maui', 'kauai', 'hawaiivolcanoes'], states: [] } });
      const legs = p.locator('#dayList .leg.sea'), n = await legs.count();
      assert.ok(n >= 4);
      for (let i = 0; i < n; i++) assert.ok(await legs.nth(i).locator('[data-hop]').count(), 'every leg names its flight');
      assert.match(await legs.first().innerText(), /檀香山 HNL → .+ [A-Z]{3} · [\s\S]*起飛前還車/);
      await legs.locator('[data-hop]').first().click();
      const card = p.locator('#card');
      assert.match(await card.innerText(), /定期班機[\s\S]*想帶車過去[\s\S]*班次[\s\S]*價格/);
      const more = card.locator('details.record').first();
      assert.equal(await more.getAttribute('open'), null);
      await more.locator('summary').click();
      assert.match(await more.innerText(), /安全紀錄[\s\S]*歐盟禁飛名單/);
      await card.locator('[data-card=back]').click();
      assert.match(await card.innerText(), /跨島班機 \d/);
      await card.locator('.links.air [data-hop]').first().click();
      await card.locator('[data-card=back]').click();
      await card.locator('[data-card=hops]').click();
      const list = p.locator('#originBody [data-flight]');
      assert.ok(await list.count() >= 6);
      await p.fill('#originSearch', 'santorini');
      await p.waitForFunction(() => document.querySelectorAll('#originBody [data-flight*=JTR]').length);
      assert.equal(await list.count(), await p.locator('#originBody [data-flight*=JTR]').count());
      await list.first().click();
      assert.match(await card.locator('h2').innerText(), /JTR/);
      await p.locator('[data-tool=export]').first().click();
      assert.match(await p.inputValue('#exportText'), /搭機[\s\S]*起飛前還車[\s\S]*HNL → [\s\S]*https:/);
      // beside a ferry, a flight only if it is non-stop
      for (const [origin, to, flies] of [['goto', 'nagasaki', true], ['amakusa', 'nagasaki', false]]) {
        const q = await open(t, { state: { origin, selected: [origin, to], states: [] } }), text = await q.locator('#dayList .leg.sea').first().innerText();
        assert.match(text, /渡輪/);
        assert.equal(/也能飛/.test(text), flies, `${origin} to ${to}`);
      }
      const road = await open(t, { state: { origin: 'kaohsiung', selected: ['kaohsiung', 'liuqiu'], states: [] } });
      assert.equal(await road.locator('#dayList .leg.sea').count(), 0, 'Donggang is on the main island');
    }),
    s.test('ferries: the drive to the quay, the ship, its card, the whole list and the text', async t => {
      const p = await open(t, { state: { origin: 'valletta', end: 'athens', selected: ['valletta', 'athens'], states: [] } }), legs = p.locator('#dayList .leg.way');
      const all = (await legs.allInnerTexts()).join('\n');
      assert.match(all, /瓦勒他 → 波札洛[\s\S]*Virtu Ferries[\s\S]*2 人和一輛車單程約 €[\s\S]*開到布林迪西碼頭[\s\S]*布林迪西 → 伊古邁尼察[\s\S]*先問租車公司/);
      assert.match(await text(p, '#lands'), /馬爾他[\s\S]*義大利[\s\S]*希臘/, 'the country between two ships has its rules too');
      // the sea is dashed, the land is not
      const dashes = await p.evaluate(() => [...document.querySelectorAll('#leafletMap .leaflet-overlay-pane path')].map(e => !!e.getAttribute('stroke-dasharray')));
      assert.ok(dashes.includes(true) && dashes.includes(false));
      const card = p.locator('#card');
      await legs.first().locator('[data-hop]').click();
      assert.match(await card.innerText(), /瓦勒他 → 波札洛[\s\S]*渡輪[\s\S]*105 分鐘[\s\S]*可以開上船[\s\S]*Virtu Ferries[\s\S]*大人 €[\s\S]*車 €[\s\S]*查證/);
      assert.ok(await card.locator('a[href^="https://"]').count() >= 3 && await card.locator('a[href^="tel:"]').count() >= 1);
      await card.locator('[data-card=back]').click();
      await p.locator('#dayList .leg.way [data-hop]').last().click();
      await card.locator('[data-card=back]').click();
      await card.locator('[data-card=ferries]').click();
      const rows = p.locator('#originBody [data-ferry]');
      assert.ok(await rows.count() >= 60, 'Europe');
      await p.selectOption('#tourLand', 'NO');
      const norway = await rows.count();
      assert.ok(norway >= 4 && norway < 12, String(norway));
      await p.click('#originRegions [data-region=EA]');
      assert.ok(await rows.count() >= 50, 'East Asia');
      await p.fill('#originSearch', '津輕');
      await p.waitForFunction(() => { const l = document.querySelectorAll('#originBody [data-ferry]').length; return l > 0 && l < 6; });
      await rows.first().click();
      assert.match(await card.innerText(), /青森|大間/);
      await p.locator('[data-tool=export]').first().click();
      assert.match(await p.inputValue('#exportText'), /渡輪 瓦勒他 → 波札洛，105 分鐘[\s\S]*Virtu Ferries[\s\S]*https:\/\/[\s\S]*開到布林迪西碼頭/);
      // people only
      const q = await open(t, { state: { origin: 'xiamen', selected: ['xiamen', 'kinmen'], states: [] } }), leg = q.locator('#dayList .leg.sea').first();
      assert.match(await leg.innerText(), /渡輪[\s\S]*只載人/);
      await leg.locator('[data-hop]').first().click();
      assert.match(await text(q, '#card'), /車子\s*不能上船/);
    }),
    s.test('ferries: the fare in the costs can be typed over, and the car goes along where the traveller asks for it', async t => {
      const p = await open(t, { state: { origin: 'london', end: 'paris', selected: ['london', 'paris'], states: [] } }), sea = p.locator('#dayList .leg.sea');
      assert.match(await sea.innerText(), /搭機/);
      await sea.locator('[data-keepcar]').click();
      await p.waitForSelector('#dayList .leg.way');
      assert.match(await sea.innerText(), /載車火車[\s\S]*下船後再開|載車火車[\s\S]*LeShuttle/);
      assert.equal(await p.evaluate(() => JSON.parse(localStorage.sjrt01_state).keepCar), true);
      await p.locator('#costs > summary').click();
      const own = p.locator('#costs [data-price=ferry]');
      assert.equal(await own.getAttribute('placeholder'), '59');
      assert.match(await text(p, '#costOut'), /渡輪[\s\S]*£59[\s\S]*最低單程票價/);
      await own.fill('120');
      await own.press('Tab');
      await p.waitForFunction(() => /£120/.test(document.getElementById('costOut').innerText));
      await p.reload();
      await p.waitForSelector('#dayList .leg.way');
      assert.equal(await p.evaluate(() => JSON.parse(localStorage.sjrt01_state).costs.ferries['folkestone-coquelles']), 120);
      // a company that carries no motorhomes, or a fare nobody could tell us, is not in the sum and says so
      const q = await open(t, { state: { origin: 'ushuaia', end: 'patagonia_cl', selected: ['ushuaia', 'patagonia_cl'], states: [] } });
      await q.locator('#costs > summary').click();
      assert.match(await text(q, '#costOut'), /查不到價格[\s\S]*1 段渡輪或航班/);
      // a motorhome is not sent on a ship whose rules we could not find without a word about it
      for (const [travel, told] of [['rv', true], ['car', false]]) {
        const r = await open(t, { state: { origin: 'dalian', end: 'yantai', selected: ['dalian', 'yantai'], states: [], travel } });
        assert.equal(/沒有查到露營車的規定/.test(await r.locator('#dayList .leg.way').first().innerText()), told, travel);
      }
    }),
    s.test('a car ferry on the road is named in the day list and in the text, and its fare is said to be missing', async t => {
      const p = await open(t, { state: { lang: 'zh-TW', origin: 'cliffsofmoher', end: 'kerry', selected: ['cliffsofmoher', 'kerry'], states: [] } });
      const leg = p.locator('#dayList .leg:has(.boats)');
      assert.equal(await leg.count(), 1);
      assert.match(await leg.locator('.boats').innerText(), /Killimer/);
      assert.ok(!(await leg.getAttribute('class')).includes('sea'), 'driven, not flown or shipped');
      assert.ok(await p.evaluate(() => [...document.querySelectorAll('#leafletMap .leaflet-overlay-pane path')].every(e => !e.getAttribute('stroke-dasharray'))), 'a solid line');
      await p.click('#tripTools [data-tool=export]');
      assert.match(await p.inputValue('#exportText'), /Killimer/);
    }),
    s.test('a day opens in the map service that can drive there', async t => {
      const links = async (origin, selected) => { const p = await open(t, { state: { origin, selected, states: [] } }); return p.locator('#dayList .nav a').evaluateAll(l => l.map(a => a.href)); };
      const [us, kr, cn] = [await links('la', ['la', 'lv', 'zion']), await links('seoul', ['seoul', 'jeonju', 'busan']), await links('beijing', ['beijing', 'pingyao', 'xian'])];
      assert.ok(us.length && us.every(u => u.startsWith('https://www.google.com/maps/dir/')));
      assert.ok(kr.length && kr.every(u => u.startsWith('https://map.kakao.com/link/')), 'Google has no driving directions in South Korea');
      assert.ok(cn.length && cn.every(u => u.startsWith('https://uri.amap.com/navigation?')));
    }),
    s.test('Google: switching keeps the view, and a refused key falls back to Esri', async t => {
      const p = await open(t, { google: true });
      await fly(p, 'paris');
      await useGoogle(p);
      const c = await p.evaluate(() => { const m = window.__g.maps.at(-1); return [m.c.lat, m.c.lng, m.z]; });
      assert.ok(Math.abs(c[0] - 48.86) < 0.1 && Math.abs(c[1] - 2.34) < 0.1 && c[2] >= 10, String(c));
      await p.evaluate(() => window.gm_authFailure());
      assert.equal(await text(p, '#engineName'), 'Esri');
      assert.equal(await p.evaluate(() => localStorage.sjrt01_gmaps_key), undefined);
      assert.ok(await p.locator('#leafletMap .leaflet-zones-pane path').count() > 0);
      await useGoogle(p); // a second key can be tried
    }),
    s.test('the map and the plan can be used while the rest of the page is on its way', async t => {
      const [roads, cards] = ['routes', 'cards'].map(x => HTML.indexOf(`<script type="application/json" id="data-${x}"`)), go = [];
      const s = await serve(t, async r => {
        r.write(HTML.slice(0, roads));
        await new Promise(ok => go.push(ok));
        r.write(HTML.slice(roads, cards));
        await new Promise(ok => go.push(ok));
        r.end(HTML.slice(cards));
      });
      const p = await visitor(t, { origin: '', selected: [], states: [] }, { serviceWorkers: 'block' });
      await p.goto(s.url, { waitUntil: 'commit' });
      await p.waitForSelector('#news:not([hidden])');
      assert.equal(await text(p, '#news'), '其餘資料載入中…');
      // A plan waits for the roads instead of giving figures without them.
      await p.click('[data-tool="plan"]');
      await p.click('[data-field="planOrigin"]');
      await p.fill('#originSearch', '西雅圖');
      await p.locator('#originBody [data-origin="seattle"]').first().click();
      assert.match(await text(p, '#planSummary'), /資料載入中/);
      assert.ok(await p.isDisabled('#planApply'));
      go[0]();
      await p.waitForSelector('#planApply:enabled');
      assert.match(await text(p, '#planSummary'), /天.*站/);
      await p.click('#planApply');
      await p.waitForSelector('#dayList .day');
      // A card says that its text is still to come, and fills in by itself.
      await p.locator('#dayList [data-open]').first().click();
      assert.match(await text(p, '#card'), /資料載入中/);
      assert.ok(await p.locator('#news').isVisible());
      go[1]();
      await p.waitForSelector('#news', { state: 'hidden' });
      assert.doesNotMatch(await text(p, '#card'), /資料載入中/);
      assert.ok((await text(p, '#card')).length > 500);
      assert.ok(await p.locator('#lands').count(), 'the driving rules of the trip have come too');
    }),
    s.test('the cards are in English for everyone who does not read Chinese, and say who translated them', async t => {
      const han = /[\u3400-\u9fff]/, state = { origin: 'denver', selected: ['denver', 'yellowstone', 'zion'], states: [] };
      const shown = async (p, id) => {
        await p.evaluate(() => document.querySelector('#card .x')?.click());
        await p.locator(`#dayList [data-open=${id}]`).first().click();
        await p.evaluate(() => document.querySelectorAll('#card details').forEach(d => { d.open = true; }));
        return text(p, '#card');
      };
      for (const [lang, own] of [['en', /AI translated these texts/], ['fr-FR', /sans relecture/], ['ar', /بالذكاء الاصطناعي/]]) {
        const p = await open(t, { state: { ...state, lang } });
        await p.click('#tab-trip');
        const card = await shown(p, 'yellowstone');
        assert.match(card, own);
        assert.match(card, /Old Faithful/);
        assert.match(card, /do not|Do not/); // the warnings about animals
        // what visitors tag on Chinese sites stays as it is, and so do names of sources
        const left = card.split('\n').filter(l => han.test(l) && !/^#|: .*(Checked|vérifié|\d{4})/i.test(l) && !l.startsWith('\u2068#'));
        assert.deepEqual(left, [], lang);
        // the sights too, both the full cards and the short ones
        await shown(p, 'denver');
        for (const i of [0, 7]) {
          await p.evaluate(i => document.querySelectorAll('#card [data-sight]')[i].click(), i);
          const sight = await text(p, '#card');
          assert.match(sight, own);
          assert.match(sight, /[a-z]{3,} [a-z]+ [^\n]*\./, 'a sentence of English');
          assert.deepEqual(sight.split('\n').filter(l => han.test(l) && !/^#|: .*(Checked|vérifié|\d{4})/i.test(l) && !l.startsWith('\u2068#')), [], `${lang}, sight ${i}`);
          await p.click('#card [data-card=back]');
        }
      }
      const p = await open(t, { state: { ...state, lang: 'zh-TW' } });
      await p.click('#tab-trip');
      const card = await shown(p, 'yellowstone');
      assert.ok(han.test(card) && !/translated/.test(card));
      // from one language to the other and back, the card that is open changes with it
      await p.selectOption('#langSelect', 'en');
      assert.match(await text(p, '#card'), /AI translated these texts/);
      await p.selectOption('#langSelect', 'zh-CN');
      assert.doesNotMatch(await text(p, '#card'), /AI translated/);
    }),
    s.test('a reader of English waits for the English of the cards, not a reader of Chinese', async t => {
      const at = HTML.indexOf('<script type="application/json" id="data-english"'), go = [];
      const s = await serve(t, async r => { r.write(HTML.slice(0, at)); await new Promise(ok => go.push(ok)); r.end(HTML.slice(at)); });
      for (const [lang, wait] of [['zh-TW', null], ['en', /still loading|Loading/]]) {
        const p = await visitor(t, { lang, origin: 'denver', selected: ['denver', 'yellowstone'], states: [], travel: 'rv' }, { serviceWorkers: 'block' });
        await p.goto(s.url, { waitUntil: 'commit' });
        await p.click('#tab-trip');
        await p.locator('#dayList [data-open=yellowstone]').first().click();
        if (!wait) { await p.waitForFunction(() => document.getElementById('card').innerText.length > 1500); continue; }
        await p.waitForTimeout(600);
        assert.match(await text(p, '#card'), wait);
        for (const at of ['#card', '#pane-trip', '.leaflet-marker-pane']) assert.doesNotMatch(await text(p, at), /[\u3400-\u9fff]/, at);
        go.forEach(ok => ok());
        await p.waitForFunction(() => /Old Faithful/.test(document.getElementById('card').innerText));
        await p.waitForSelector('#lands');
        await p.click('#card .x');
        await p.click('#tripTools [data-tool=export]');
        const out = await p.inputValue('#exportText');
        assert.match(out, /AI translated these texts/);
        assert.doesNotMatch(out, /[\u3400-\u9fff]|still in Chinese/);
        await p.keyboard.press('Escape');
        await p.waitForSelector('#news', { state: 'hidden' });
      }
    }),
    s.test('a connection that breaks off leaves a usable trip, and says what may be missing', async t => {
      const s = await serve(t, r => r.end(HTML.slice(0, HTML.indexOf('id="data-cards"') + 5e5)));
      const p = await visitor(t, {}, { serviceWorkers: 'block' });
      await p.goto(s.url);
      assert.ok(await p.locator('#dayList .day').count() > 2);
      assert.match(await text(p, '#news'), /封閉與安全資訊可能不齊/);
      await p.locator('#dayList [data-open]').first().click();
      assert.match(await text(p, '#card'), /可能不齊/);
      s.page = r => r.end(HTML);
      await Promise.all([p.waitForNavigation(), p.click('#news button')]);
      await p.waitForSelector('#news', { state: 'hidden' });
    }),
    s.test('after one visit the site opens without a signal, and a new version shows at once', async t => {
      const s = await serve(t), p = await visitor(t, {}), days = () => p.locator('#dayList .day').count(), title = () => p.title();
      await p.goto(s.url);
      await kept(p);
      const before = await days();
      // The next opening only asks which version is current.
      s.asked.length = 0;
      await p.reload();
      await kept(p);
      assert.deepEqual(s.asked.filter(x => x !== '/sw.js'), ['/version.txt']);
      // A new version is there on the very next opening.
      const next = HTML.replace(VERSION.trim(), 'abcdef123456').replace('</head>', '<meta name="fresh"></head>');
      s.page = r => r.end(next);
      s.version = r => r.end('abcdef123456\n');
      await p.reload();
      assert.equal(await p.locator('meta[name=fresh]').count(), 1);
      await kept(p);
      // No answer in time: the kept page opens, and the newer one the time after.
      s.page = r => r.end(HTML);
      s.version = r => setTimeout(() => r.end(VERSION), 2500);
      const from = Date.now();
      await p.reload({ waitUntil: 'domcontentloaded' });
      assert.ok(Date.now() - from < 12e3);
      assert.equal(await p.locator('meta[name=fresh]').count(), 1);
      const stored = () => p.evaluate(async () => (await (await caches.open('page')).match(location.href)).headers.get('x-version'));
      for (let i = 0; i < 60 && await stored() !== VERSION.trim(); i++) await p.waitForTimeout(100);
      assert.equal(await stored(), VERSION.trim());
      // Nobody answers at all.
      s.close();
      await p.context().setOffline(true);
      await p.reload();
      assert.equal(await p.locator('meta[name=fresh]').count(), 0);
      assert.equal(await days(), before);
      assert.match(await text(p, '#news'), /目前沒有網路/);
      await p.locator('#dayList [data-open]').first().click();
      assert.ok((await text(p, '#card')).length > 500);
      assert.match(await text(p, '#lands'), /911/);
      // A language page leads to the app as well.
      await p.goto(`${s.url}en`);
      assert.equal(p.url(), s.url);
      assert.equal(await days(), before);
    }),
    s.test('the address without https leads on, with the trips saved there and without a key', async t => {
      const p = await visitor(t, null, { serviceWorkers: 'block' }), old = 'http://roadtripbutler.com/', now = 'https://roadtripbutler.com/';
      await p.context().route(/^https?:\/\/roadtripbutler\.com\/(plain)?$/, r => r.fulfill({ contentType: 'text/html; charset=utf-8', body: r.request().url().endsWith('plain') ? '<p>' : HTML }));
      const trips = [{ origin: 'seattle', end: '', selected: ['seattle', 'rainier'], days: 2 }];
      await p.goto(`${old}plain`);
      await p.evaluate(x => { localStorage.sjrt01_state = JSON.stringify(x); localStorage.sjrt01_gmaps_key = 'secret'; }, { ...TRIP, trips });
      await p.goto(old).catch(() => { /* sent on before it was done */ });
      await p.waitForURL(now);
      await p.waitForSelector('#dayList .day');
      const saved = await p.evaluate(() => ({ state: JSON.parse(localStorage.sjrt01_state), key: localStorage.sjrt01_gmaps_key }));
      assert.deepEqual([saved.state.origin, saved.state.selected.length, saved.state.trips[0]?.origin, saved.key], ['la', TRIP.selected.length, 'seattle', undefined]);
      // Anyone can write such a link: it changes nothing for who has trips here, and brings nothing that could be read as markup.
      const link = x => `${now}#moved=${encodeURIComponent(JSON.stringify(x))}`, state = () => p.evaluate(() => localStorage.sjrt01_state);
      await p.goto(`${now}plain`);
      await p.goto(link({ ...TRIP, origin: 'nyc' }));
      await p.waitForSelector('#dayList .day');
      assert.equal(JSON.parse(await state()).origin, 'la');
      for (const bad of [{ ...TRIP, preset: '<img src=x onerror=alert(1)>' }, { ...TRIP, 'a"b': 1 }]) {
        await p.goto(`${now}plain`);
        await p.evaluate(() => localStorage.clear());
        await p.goto(link(bad));
        await p.waitForSelector('#dayList > *');
        assert.equal(JSON.parse(await state()).origin, '');
        assert.equal(p.url(), now);
      }
    })
  ]);
});
