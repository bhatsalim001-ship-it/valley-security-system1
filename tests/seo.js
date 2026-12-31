'use strict';
// Requires the same external Playwright + axe QA installation as omega-home.
const assert = require('node:assert/strict');
const {randomBytes} = require('node:crypto');
const { launchOmegaBrowser } = require('./lib/omegaBrowser');
const {startIsolatedServer, loginApi} = require('./lib/testEnv');
const {origin, paths, publicRedirect, createPublicSite} = require('../lib/publicSite');
const {name, phone, email} = (() => {
  const context = {window:{}};
  require('node:vm').runInNewContext(require('node:fs').readFileSync('public/firm-config.js','utf8'),context);
  return context.window.FIRM_CONFIG;
})();

function checkGraph(graph, url, title) {
  assert.equal(graph['@context'], 'https://schema.org');
  const nodes = new Map(graph['@graph'].map(item => [item['@id'],item]));
  assert.equal(nodes.size, graph['@graph'].length);
  const business = nodes.get(origin + '/#agency');
  assert.deepEqual(business['@type'], ['Organization','LocalBusiness']);
  assert.equal(business.name, name);
  assert.equal(business.address.addressLocality,'Srinagar');
  assert.equal(business.telephone, '+91' + phone);
  assert.equal(business.email,email.toLowerCase());
  assert.equal(nodes.get(business.contactPoint['@id']).telephone,business.telephone);
  const page = nodes.get(url + '#page');
  assert.equal(page.name,title);
  assert.equal(page.url,url);
  assert.equal(nodes.get(page.isPartOf['@id']).name,'Valley Security System');
  if (url !== origin + '/') {
    assert.deepEqual(nodes.get(page.breadcrumb['@id']).itemListElement.map(i=>[i.position,i.item]),[[1,origin+'/'],[2,url]]);
  }
  if (url.includes('/services/') || url.endsWith('/verification.html')) {
    const service = nodes.get(page.mainEntity['@id']);
    assert.equal(service['@type'],'Service');
    assert.equal(service.url,url);
    assert.equal(service.provider['@id'],business['@id']);
  }
  function checkReferences(value) {
    if (!value || typeof value !== 'object') return;
    if (value['@id']) assert.ok(nodes.has(value['@id']),value['@id']);
    for (const part of Object.values(value)) checkReferences(part);
  }
  checkReferences(graph);
  assert.doesNotMatch(JSON.stringify(graph),/Rating|Review|openingHours|CCTV|Product|Biometric|GeoCoordinates/i);
}

function redirectChecks() {
  const redirect = (host, url, hops=1, proto='https', cookies={}) => publicRedirect({
    headers:{host}, cookies, method:'GET', originalUrl:url, path:url.split('?')[0],
    protocol:proto, get:()=>proto, app:{get:()=>hops}
  }, true);
  const apex = new URL(origin).host;
  assert.equal(redirect('www.'+apex,'/CONTACT/'),origin+'/contact');
  assert.equal(redirect(apex,'/',1,'http'),origin+'/');
  assert.equal(redirect(apex,'/',0,'http'),null);
  assert.equal(redirect('www.'+apex,'/verification.html?token=fixture'),null);
  assert.equal(redirect('www.'+apex,'/',1,'https',{auth_token:'fixture'}),null);
  assert.equal(redirect('unrelated.invalid','/contact'),null);
}

async function audit(browser, fixture) {
  const get = (route,headers={})=>fetch(fixture.baseUrl + route,{redirect:'manual',headers});
  const page = await browser.newPage({serviceWorkers:'block', reducedMotion:'reduce'});
  const plain = await browser.newPage({javaScriptEnabled:false, serviceWorkers:'block'});
  const issues = [];
  page.on('pageerror',err=>issues.push(err.name));
  page.on('response',response=>{ if (response.status() >= 400) issues.push(response.url()); });
  const robots = await get('/robots.txt');
  assert.match(robots.headers.get('content-type'),/text\/plain/);
  const rules = await robots.text();
  assert.ok(rules.includes('Sitemap: ' + origin + '/sitemap.xml'));
  assert.match(rules,/User-agent: \*[\r\n]+Allow: \//);
  const sitemap = await get('/sitemap.xml');
  assert.match(sitemap.headers.get('content-type'),/xml/);
  const urls = await page.evaluate(xml=>{
    const doc = new DOMParser().parseFromString(xml,'application/xml');
    if (doc.querySelector('parsererror') || doc.documentElement.namespaceURI !== 'http://www.sitemaps.org/schemas/sitemap/0.9') return [];
    return [...doc.querySelectorAll('url > loc')].map(node=>node.textContent);
  },await sitemap.text());
  assert.deepEqual(urls,paths.map(route=>origin+route));
  const titles = new Set(), descriptions = new Set(), links = new Set(), seen = new Set();
  for (const url of urls) {
    const route = new URL(url).pathname;
    const local = fixture.baseUrl + route;
    const response = await page.goto(local);
    assert.equal(response.status(),200);
    assert.match(await response.headerValue('x-robots-tag'), /^index, follow/);
    assert.doesNotMatch(await response.headerValue('content-security-policy'),/googletagmanager|google-analytics/);
    await plain.goto(local);
    assert.equal(await plain.title(),await page.title());
    assert.equal(await plain.locator('h1').count(),1);
    assert.equal(await plain.locator('main').innerText(),await page.locator('main').innerText());
    assert.equal(await plain.locator('link[rel=canonical]').getAttribute('href'),url);
    assert.equal(await page.locator('meta[property="og:url"]').getAttribute('content'),url);
    assert.equal(await page.locator('meta[property="og:title"]').getAttribute('content'),await page.title());
    assert.equal(await page.locator('meta[name="twitter:card"]').getAttribute('content'),'summary_large_image');
    assert.equal(await page.locator('meta[name=keywords]').count(),0);
    titles.add(await page.title());
    descriptions.add(await plain.locator('meta[name="description"]').getAttribute('content'));
    checkGraph(JSON.parse(await plain.locator('script[type="application/ld+json"]').textContent()),url,await page.title());
    for (const href of await plain.locator('a[href],link[rel="icon"],link[rel="apple-touch-icon"]').evaluateAll(nodes=>nodes.map(n=>n.href))) {
      if (href.startsWith(fixture.baseUrl)) links.add(href.slice(fixture.baseUrl.length));
    }
    if (route !== '/verification.html') {
      assert.ok(await plain.locator('a[href="tel:+91'+phone+'"]').count());
      assert.ok(await plain.locator('a[href="mailto:'+email.toLowerCase()+'"]').count());
    }
    await page.evaluate(require('axe-core').source);
    for (const width of [320,390,768,1440]) {
      await page.setViewportSize({width,height:840});
      const result = await page.evaluate(async()=>{
        await document.fonts.ready;
        const errors = [];
        if (document.documentElement.scrollWidth > innerWidth) errors.push('overflow');
        if ([...document.images].some(i=>!i.hasAttribute('alt') || !i.naturalWidth)) errors.push('image');
        if (document.querySelector('h1').getBoundingClientRect().left < 8) errors.push('margin');
        if ([320,1440].includes(innerWidth)) {
          const report = await window.axe.run({runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}});
          errors.push(...report.violations.map(v=>[v.id,v.nodes.map(n=>n.target)]));
        }
        return errors;
      });
      if (result.length) issues.push({route,width,result});
    }
    seen.add(route);
  }
  assert.equal(titles.size,urls.length);
  assert.equal(descriptions.size,urls.length);
  for (const href of links) {
    const [pathname,fragment] = href.split('#');
    const res = await get(pathname);
    assert.equal(res.status,200,href);
    if (fragment) assert.ok((await res.text()).includes('id="'+fragment+'"'),href);
    seen.delete(pathname);
  }
  assert.equal(seen.size,0);
  for (const [alias,canonical] of [['/home.html','/'],['/CONTACT/','/contact'],['/services/security-guards/','/services/security-guards']]) {
    const res=await get(alias);
    assert.equal(res.status,301);
    assert.equal(res.headers.get('location'),canonical);
  }
  const missing=await get('/nonexistent-service',{accept:'text/html'});
  assert.equal(missing.status,404);
  assert.match(missing.headers.get('x-robots-tag'),/noindex/);
  assert.match(await missing.text(),/<h1>Page not found/);
  for (const file of ['/img/kashmir-dusk-768.avif','/img/kashmir-dusk-1344.webp','/img/agency-96.png','/icon-512.png','/favicon.ico']) {
    const asset = await get(file);
    assert.equal(asset.status,200);
    assert.match(asset.headers.get('content-type'),/^image\//);
    assert.equal(asset.headers.get('x-robots-tag'),null);
  }
  const {cookie} = await loginApi(fixture.baseUrl,fixture.users[0].email,fixture.passes.superAdmin);
  const dashboard=await get('/',{cookie});
  assert.match(dashboard.headers.get('x-robots-tag'),/noindex/);
  assert.match(dashboard.headers.get('cache-control'),/no-store/);
  assert.doesNotMatch(await dashboard.text(),/agency-analytics|google-site-verification/);
  assert.deepEqual(issues,[]);
  console.log('PASS six server-rendered pages, XML, robots, linked data, contact details, redirects, privacy, 24 layouts, 12 axe scans and',links.size,'local link targets');
}

// This context has no fetch, page, resource loader or navigation. The origin
// is only a string input for the production guard. Appending a tag records its
// URL in memory. No analytics code or business contact is ever contacted.
function measureConsent(id, overrides = {}) {
  class HTMLElement extends EventTarget { hidden = true; }
  class HTMLButtonElement extends HTMLElement {
    click() { this.dispatchEvent(new Event('click')); }
  }
  const choice = new HTMLElement();
  const allow = new HTMLButtonElement();
  const decline = new HTMLButtonElement();
  const tags = [];
  const document = Object.assign(new EventTarget(), {
    currentScript: {dataset:{measurement:id}},
    querySelector: selector => selector === '.consent' ? choice : null,
    getElementById: selector => ({'allow-usage':allow, 'decline-usage':decline})[selector],
    createElement: tag => { assert.equal(tag, 'script'); return {}; },
    head: {append: tag => tags.push(tag.src)}
  });
  const window = {};
  const location = {origin, pathname:'/contact', search:''};
  const context = {document, window, location, HTMLElement, HTMLButtonElement, navigator:{}, ...overrides};
  require('node:vm').runInNewContext(require('node:fs').readFileSync('public/agency-analytics.js','utf8'),context);
  function contact(protocol) {
    const event = new Event('click');
    Object.defineProperty(event, 'target', {value:{closest: () => ({protocol})}});
    document.dispatchEvent(event);
  }
  return {choice, allow, decline, tags, window, contact};
}

function consentChecks(id) {
  const rejected = measureConsent(id);
  assert.equal(rejected.choice.hidden, false);
  rejected.decline.click();
  assert.equal(rejected.choice.hidden, true);
  assert.deepEqual(rejected.tags, []);
  for (const privacy of [{navigator:{globalPrivacyControl:true}}, {navigator:{doNotTrack:'1'}},
    {location:{origin,search:'?fixture=1'}}, {location:{origin:'https://example.invalid'}}]) {
    const state = measureConsent(id, privacy);
    assert.ok(state.choice.hidden);
    state.allow.click();
    assert.deepEqual(state.tags, []);
  }
  const {allow, tags, window, contact, choice} = measureConsent(id);
  assert.deepEqual(tags, []);
  allow.click();
  assert.equal(tags.length,1);
  assert.ok(tags[0].endsWith('/gtag/js?id='+id));
  contact('tel:');
  contact('mailto:');
  contact('https:');
  allow.click();
  contact('tel:');
  assert.ok(choice.hidden);
  assert.equal(window['ga-disable-'+id],true);
  assert.equal(tags.length,1);
  const events=Array.from(window.dataLayer).filter(item=>item[0]==='event').map(item=>[item[1],{...item[2]}]);
  assert.deepEqual(events,[['contact_click',{method:'phone'}],['contact_click',{method:'email'}]]);
}

async function analytics(browser) {
  const id='G-'+randomBytes(5).toString('hex').toUpperCase();
  const token=randomBytes(24).toString('hex');
  const fixture=await startIsolatedServer({port:4519,extraEnv:{GA4_MEASUREMENT_ID:id,GOOGLE_SITE_VERIFICATION:token}});
  try {
    for (const route of ['/login.html','/index.html','/register.html','/verification.html','/verification.html?id=test','/contact?context=test','/api/health','/upload-photo.html','/offline.html']) {
      const res=await fetch(fixture.baseUrl+route,{redirect:'manual'});
      assert.doesNotMatch(res.headers.get('content-security-policy') || '',/googletagmanager/);
      assert.doesNotMatch(await res.text(),/agency-analytics|google-site-verification/);
      if (route!=='/verification.html') assert.match(res.headers.get('x-robots-tag'),/noindex/);
    }
    const page=await browser.newPage({serviceWorkers:'block'});
    const external = [];
    await page.route('**/*',route=>{
      const url = new URL(route.request().url());
      if (url.origin === fixture.baseUrl) return route.continue();
      external.push(url.protocol);
      return route.abort();
    });
    await page.goto(fixture.baseUrl+'/');
    assert.equal(await page.locator('meta[name=google-site-verification]').getAttribute('content'),token);
    await page.goto(fixture.baseUrl+'/contact');
    assert.equal(await page.locator('script[src="/agency-analytics.js"]').getAttribute('data-measurement'),id);
    assert.equal(await page.locator('.consent').count(),1);
    assert.ok(await page.locator('.consent').isHidden(), 'No live measurement on a test origin');
    assert.equal(await page.evaluate(()=>window.dataLayer === undefined),true);
    assert.deepEqual(external,[]);
    consentChecks(id);
    console.log('PASS local verification metadata and offline consent, privacy signals, contact intents and withdrawal');
  } finally { await fixture.stop(); }
}

async function run() {
  assert.equal(process.env.VSA_TEST_MODE,'1');
  assert.ok(!process.env.DATABASE_URL && !process.env.TEST_DATABASE_URL);
  redirectChecks();
  assert.equal(createPublicSite({GA4_MEASUREMENT_ID:'invalid'}).measured.size,0);
  const fixture=await startIsolatedServer({port:4518,extraEnv:{GA4_MEASUREMENT_ID:'',GOOGLE_SITE_VERIFICATION:''}});
  let browser;
  try {
    browser=await launchOmegaBrowser();
    await audit(browser,fixture);
    await analytics(browser);
  } finally {
    await browser?.close();
    await fixture.stop();
  }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
