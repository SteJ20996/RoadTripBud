// The icon and the picture shown with a link to each language's page: node tools/share.mjs, after a build. Needs Playwright and the map tiles.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PAGES } from './pages.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
const file = p => fileURLToPath(new URL(`../${p}`, import.meta.url)), app = readFileSync(file('index.html'));
const server = createServer((q, r) => { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(app); }).listen(0);
const browser = await chromium.launch(), url = `http://localhost:${server.address().port}/`;
await Promise.all([0, 1, 2].map(async n => { for (const { path, lang } of PAGES.filter((_, i) => i % 3 === n)) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, colorScheme: 'light' });
  await page.goto(`${url}#go?lang=${lang}&tour=ca_west`);
  await page.waitForSelector('#app .pin, #leafletMap .leaflet-marker-icon');
  await page.waitForTimeout(4500); // the notice has gone and the tiles are in
  await page.screenshot({ path: file(`share/${path}.jpg`), type: 'jpeg', quality: 82 });
  await page.close();
} }));
const icon = await browser.newPage({ viewport: { width: 192, height: 192 } });
await icon.setContent(`<style>body{margin:0}</style><svg xmlns="http://www.w3.org/2000/svg" width="192" height="192" viewBox="0 0 32 32"><rect width="32" height="32" fill="#173f8a"/><rect x="2.5" y="2.5" width="27" height="27" rx="5" fill="none" stroke="white" stroke-width="1.5"/><path d="M12 25 15 7h2l3 18" fill="none" stroke="white" stroke-width="2.5" stroke-linejoin="round"/><path d="M16 11v3m0 3v3" stroke="white" stroke-width="1.5"/></svg>`);
await icon.screenshot({ path: file('favicon.png') });
await browser.close();
server.close();
