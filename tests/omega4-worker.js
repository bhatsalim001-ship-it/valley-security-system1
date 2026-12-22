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
  const worker=execFileSync('git',['show','2d1144b:public/sw.js']);
  const prior=http.createServer((req,res)=>{
    if (req.url==='/sw.js') {
      res.writeHead(200,{'Content-Type':'application/javascript','Cache-Control':'no-store'});
      res.end(worker);
    } else {
      res.writeHead(200,{'Content-Type':'text/html'});
      res.end('<title>Old fixture</title>');
    }
  });
  prior.listen(port,'127.0.0.1');
  await once(prior,'listening');
  try {
    await page.goto('http://127.0.0.1:'+port+'/');
    await page.evaluate(()=>navigator.serviceWorker.register('/sw.js').then(()=>true));
    await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
    assert.equal(await page.evaluate(()=>caches.has('vsa-cache-v26')),true);
  } finally {
    prior.close();
    prior.closeAllConnections();
    await once(prior,'close');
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
    await page.waitForFunction(async cache=>(await caches.has(cache)) && !(await caches.has('vsa-cache-v26')),current);
    await page.goto(fixture.baseUrl+'/login.html');
    await page.waitForSelector('#login-form');
    assert.equal(await page.evaluate(()=>!!navigator.serviceWorker.controller),true);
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
