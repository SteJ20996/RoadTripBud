// The icons and the picture shown with a link to each language's page: node tools/share.mjs, after a build. Needs Playwright and the map tiles.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { icon } from './logo.mjs';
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
// The icon with round corners for tabs and search results, and filling its square for the home screens that cut it into a shape.
const page = await browser.newPage();
for (const [name, size, look] of [['favicon', 192, { round: 14 }], ['icon-512', 512, { round: 14 }], ['icon-mask-512', 512, { scale: .8 }]]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>body{margin:0;background:none}svg{display:block}</style>${icon(size, look)}`);
  await page.screenshot({ path: file(`${name}.png`), omitBackground: true });
}
await browser.close();
server.close();
