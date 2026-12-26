'use strict';
// A first-time public visit must install the complete, private-data-free retry page.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startIsolatedServer } = require('./lib/testEnv');

async function run() {
  assert.equal(process.env.VSA_TEST_MODE, '1');
  assert.ok(!process.env.DATABASE_URL && !process.env.TEST_DATABASE_URL);
  const fixture = await startIsolatedServer({ port: 4397 });
  let browser;
  try {
    const get = path => fetch(fixture.baseUrl + path, { redirect: 'manual' });
    browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
    const page = await browser.newPage({ viewport: { width: 320, height: 700 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.name));
    const home = await page.goto(fixture.baseUrl + '/');
    assert.equal(home.status(), 200);
    assert.match(await home.headerValue('x-robots-tag'), /^index, follow/);
    const canonical = await page.locator('link[rel="canonical"]').getAttribute('href');
    assert.equal(new URL(canonical).protocol, 'https:');
    assert.equal(await page.locator('meta[property="og:url"]').getAttribute('content'), canonical);
    const schema = JSON.parse(await page.locator('script[type="application/ld+json"]').textContent());
    const agency = schema['@graph'].find(item => item['@type'].includes('LocalBusiness'));
    assert.equal(agency.url, canonical);
    assert.equal(agency.name,'Valley Security Service Agency');
    const robots = await (await get('/robots.txt')).text();
    assert.ok(robots.includes(canonical + 'sitemap.xml'));
    const sitemap = await (await get('/sitemap.xml')).text();
    const links = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1]);
    assert.deepEqual(links, ['', 'services/security-guards','services/manpower-outsourcing',
      'services/facility-management','verification.html','contact'].map(route => canonical + route));
    const verify = await get('/verification.html');
    assert.match(verify.headers.get('x-robots-tag'), /^index, follow/);
    assert.ok((await verify.text()).includes('rel="canonical" href="' + canonical + 'verification.html"'));
    for (const path of ['/index.html', '/login.html', '/register.html', '/upload-photo.html',
      '/?context=fixture', '/verification.html?id=fixture', '/offline.html', '/api/employees']) {
      assert.match((await get(path)).headers.get('x-robots-tag'), /noindex/);
    }
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    const manifest = await (await get('/manifest.json')).json();
    assert.equal(manifest.id, manifest.start_url);
    const dimensions = await page.evaluate(async () => {
      const image = new Image();
      const meta = key => document.querySelector('meta[property="og:image:' + key + '"]').content;
      image.src = new URL(document.querySelector('meta[property="og:image"]').content).pathname;
      await image.decode();
      return [image.naturalWidth === Number(meta('width')), image.naturalHeight === Number(meta('height')), !!meta('alt')];
    });
    assert.deepEqual(dimensions, [true, true, true]);
    const paths = await page.locator('a[href^="/"]').evaluateAll(anchors => [...new Set(anchors.map(a => a.pathname))]);
    assert.ok(paths.includes('/register.html'));
    for (const path of paths) assert.equal((await get(path)).status, 200, path);
    for (const [width, height] of [[320, 700], [812, 375]]) {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => document.fonts.ready);
      const problems = await page.evaluate(() => {
        const links = [...document.querySelectorAll('footer a, .nav a')].filter(a => a.getClientRects().length);
        return links.filter(a => a.offsetHeight < 44 || a.getBoundingClientRect().right > innerWidth)
          .map(a => a.getAttribute('href'));
      });
      assert.deepEqual(problems, []);
    }
    await page.context().setOffline(true);
    const unavailable = [];
    page.on('response', response => {
      if (response.status() >= 400 && response.request().resourceType() === 'stylesheet') unavailable.push(response.status());
    });
    await page.goto(fixture.baseUrl + '/register.html');
    await page.waitForSelector('#retry-btn');
    assert.deepEqual(unavailable, []);
    assert.ok(await page.evaluate(() => [...document.querySelectorAll('link[rel=stylesheet]')].every(link => !!link.sheet)));
    const offline = await page.evaluate(async () => {
      const response = await fetch('/api/public/register', { method: 'POST' });
      return [response.status, response.headers.get('cache-control'), (await response.json()).offline];
    });
    assert.deepEqual(offline, [503, 'no-store', true]);
    await page.focus('#retry-btn');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('#connection-status-msg').textContent.includes('Still offline'));
    assert.ok(await page.isEnabled('#retry-btn'));
    assert.equal(await page.evaluate(() => document.activeElement.id), 'retry-btn');
    await page.context().setOffline(false);
    await page.waitForSelector('#registration-form');
    const cached = await page.evaluate(async () => {
      const files = (await Promise.all((await caches.keys()).map(async key => (await caches.open(key)).keys()))).flat();
      return files.map(item => new URL(item.url).pathname);
    });
    assert.deepEqual(cached.filter(path => path === '/' || path.endsWith('.html') || path.startsWith('/api/')), ['/offline.html']);
    assert.deepEqual(errors, []);
    console.log('PASS public metadata, sitemap, privacy headers, mobile links and first-visit offline recovery');
  } finally {
    await browser?.close();
    await fixture.stop();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
