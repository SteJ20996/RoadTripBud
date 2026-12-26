// Keeps the page on the device, so that it opens at once and without a signal. Only the page itself is kept: the map tiles, the
// weather and the exchange rates belong to others and come from them.
// Every opening asks for version.txt first. A new version is fetched at once; when no answer comes in time the kept page opens, and
// a new one is fetched behind it for the next time.
const HOME = new URL('./', location).href, STORE = 'page', WAIT = 1500;
const kept = () => caches.open(STORE).then(s => s.match(HOME));
const versionOf = r => r?.headers.get('x-version');
const latest = ms => fetch('version.txt', { cache: 'no-store', ...(ms && { signal: AbortSignal.timeout(ms) }) }).then(r => r.ok ? r.text() : '').then(s => s.trim().slice(0, 40), () => '');
let busy = Promise.resolve();
// A page that broke off on the way is not kept.
async function keep(response) {
  const html = await response.text(), version = /<meta name="version" content="(\w+)">/.exec(html.slice(0, 5000))?.[1];
  if (!response.ok || !version || !html.trimEnd().endsWith('</html>')) return;
  await (await caches.open(STORE)).put(HOME, new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'x-version': version } }));
}
async function load(e) {
  const r = await fetch(e.request);
  if (r.ok) e.waitUntil(busy = keep(r.clone()).catch(() => {}));
  return r;
}
async function refresh(old) {
  const now = await latest();
  if (now && now !== versionOf(old) && !navigator.connection?.saveData) await keep(await fetch(HOME, { cache: 'no-cache' }));
}
async function open(e) {
  const old = await kept();
  if (!old) return load(e);
  const now = await latest(WAIT);
  if (now && now !== versionOf(old)) try {
    const r = await load(e);
    if (r.ok) return r;
  } catch { /* the signal went in between */ }
  if (!now) e.waitUntil(refresh(old).catch(() => {}));
  return old;
}
addEventListener('install', () => skipWaiting());
addEventListener('activate', e => e.waitUntil(clients.claim()));
addEventListener('fetch', e => {
  if (e.request.mode !== 'navigate' || !e.request.url.startsWith(HOME)) return;
  if (e.request.url.split(/[?#]/)[0] === HOME) return e.respondWith(open(e));
  // The pages per language only lead to the app, so without a signal that is what opens.
  e.respondWith(fetch(e.request).catch(async () => await kept() ? Response.redirect(HOME) : Response.error()));
});
// The page says which version it is once it is complete. The first time it came past this script, and is taken from the browser's own cache.
addEventListener('message', e => e.waitUntil((async () => {
  await busy;
  const have = versionOf(await kept());
  // What is kept may be newer than the page that asks, when it was fetched behind it.
  if (have !== e.data.version && !e.data.spare && (!have || await latest(WAIT) === e.data.version)) await keep(await fetch(HOME, { cache: 'force-cache' })).catch(() => {});
  e.source.postMessage({ kept: !!await kept() });
})().catch(() => {})));
