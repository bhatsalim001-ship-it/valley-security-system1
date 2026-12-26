'use strict';
// Install the previous branch worker on a local-only origin, then switch the
// same origin to the real test server. Run inside a full clone with Playwright.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const http = require('node:http');
const fs = require('node:fs');
const { once } = require('node:events');
const { chromium } = require('playwright');
const { startIsolatedServer } = require('./lib/testEnv');

async function installPrevious(page,port) {
  const prior=process.env.OMEGA_WORKER_FROM || '26';
  const priorVersion=new Map([['26','2d1144b'],['31','f6992c8'],['32','3b88b9f'],['33','96ddb25']]).get(prior);
  assert.ok(priorVersion, 'Choose worker 26, 31, 32 or 33');
  const worker=execFileSync('git',['show',priorVersion+':public/sw.js']);
  // v32 checks the MIME type of every required asset before activation.
  const assets=new Map([
    ['/offline.html','text/html'], ['/styles.css','text/css'], ['/accessibility.css?v=4','text/css'], ['/icon-512.png','image/png'],
    ['/favicon.png','image/png'], ['/manifest.json','application/manifest+json']
  ]);
  const oldServer=http.createServer((req,res)=>{
    if (req.url==='/sw.js') {
      res.writeHead(200,{'Content-Type':'application/javascript','Cache-Control':'no-store'});
      res.end(worker);
    } else if (['32','33'].includes(prior) && assets.has(req.url)) {
      res.writeHead(200,{'Content-Type':assets.get(req.url)});
      res.end(execFileSync('git',['show',priorVersion+':public'+req.url.split('?')[0]]));
    } else {
      res.writeHead(200,{'Content-Type':'text/html'});
      res.end('<title>Old fixture</title>');
    }
  });
  oldServer.listen(port,'127.0.0.1');
  await once(oldServer,'listening');
  try {
    await page.goto('http://127.0.0.1:'+port+'/');
    await page.evaluate(()=>navigator.serviceWorker.register('/sw.js').then(()=>true));
    await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
    assert.equal(await page.evaluate(cache=>caches.has(cache), 'vsa-cache-v'+prior),true);
  } finally {
    oldServer.close();
    oldServer.closeAllConnections();
    await once(oldServer,'close');
  }
}

async function run() {
  assert.equal(process.env.VSA_TEST_MODE,'1');
  assert.ok(!process.env.DATABASE_URL && !process.env.TEST_DATABASE_URL);
  const port=4392;
  const current=fs.readFileSync('public/sw.js','utf8').match(/CACHE_NAME = '([^']+)'/)[1];
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH});
  let fixture;
  try {
    const page=await browser.newPage({serviceWorkers:'allow'});
    page.setDefaultTimeout(15000);
    await installPrevious(page,port);
    fixture=await startIsolatedServer({port});
    await page.evaluate(async()=>{
      const registration=await navigator.serviceWorker.ready;
      await registration.update();
    });
    await page.waitForFunction(async cache=>{
      const owned=(await caches.keys()).filter(name=>name.startsWith('vsa-cache-'));
      return owned.length===1 && owned[0]===cache;
    },current);
    await page.goto(fixture.baseUrl+'/login.html');
    await page.waitForSelector('#login-form');
    assert.equal(await page.evaluate(()=>!!navigator.serviceWorker.controller),true);
    const files=await page.evaluate(async name=>{
      await fetch('/styles.css?context=fixture');
      await fetch('/login.html');
      await fetch('/api/firm-config');
      const cache=await caches.open(name);
      return (await cache.keys()).map(key=>new URL(key.url).pathname+new URL(key.url).search);
    },current);
    for(const key of ['/offline.html','/styles.css','/accessibility.css?v=4','/icon-512.png','/favicon.png','/manifest.json']) assert.ok(files.includes(key),key);
    assert.ok(!files.some(key=>key.startsWith('/api/') || key.includes('context=') ||
      (key.includes('.html') && key!=='/offline.html')), 'private responses and non-version queries excluded');
    await page.context().setOffline(true);
    try {
      const offline=await page.evaluate(async()=>{
        const api=await fetch('/api/employees');
        const asset=await fetch('/styles.css');
        return {status:api.status,offline:(await api.json()).offline,
          css:(await asset.text()).includes('.luxury-mountain-back'),privateCached:!!await caches.match('/api/employees')};
      });
      assert.deepEqual(offline,{status:503,offline:true,css:true,privateCached:false});
      await page.goto(fixture.baseUrl+'/index.html');
      await page.waitForSelector('#retry-btn');
    } finally {
      await page.context().setOffline(false);
    }
    await page.waitForSelector('#login-form');
    console.log('PASS previous worker to',current,'offline styles, private request denial and online recovery');
  } finally {
    await browser.close();
    await fixture?.stop();
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
