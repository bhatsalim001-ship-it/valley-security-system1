'use strict';
// Real Chromium page zoom in temporary profiles, removed with the fixture.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { startIsolatedServer } = require('./lib/testEnv');

async function run() {
  assert.equal(process.env.VSA_TEST_MODE,'1');
  assert.ok(!process.env.DATABASE_URL && !process.env.TEST_DATABASE_URL);
  const fixture=await startIsolatedServer({port:4393,seedDb:{employees:[
    {id:'VSA-9250',name:'Zoom Example',department:'Test',status:'Active',documents:{}}
  ]}});
  try {
    for (const factor of [2,4]) await checkZoom(fixture,factor);
  } finally {
    await fixture.stop();
  }
}

async function checkZoom(fixture,factor) {
  const profile=path.join(fixture.chromeUserDir,String(factor));
  const defaults=path.join(profile,'Default');
  fs.mkdirSync(defaults,{recursive:true});
  // Chromium stores zoom levels as powers of 1.2. Use native window sizing,
  // with no emulated viewport, CSS zoom or device scale override.
  fs.writeFileSync(path.join(defaults,'Preferences'),JSON.stringify({
    partition:{default_zoom_level:{x:Math.log(factor)/Math.log(1.2)}}
  }));
  const context=await chromium.launchPersistentContext(profile,{
    executablePath:process.env.CHROME_PATH,viewport:null,reducedMotion:'reduce',
    serviceWorkers:'block',args:['--window-size=1440,900']
  });
  try {
    context.setDefaultTimeout(12000);
    const page=context.pages()[0];
    const check=async name=>{
      assert.ok(await page.evaluate(factor=>Math.abs(devicePixelRatio-factor)<0.01 &&
        Math.abs(innerWidth*factor-1440)<4,factor),'Expected native page zoom');
      const overflow=await page.evaluate(async()=>{
        await document.fonts.ready;
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
        return [...document.querySelectorAll('html,body,main,.main-content,.main-header,.app-view,.form-container')]
          .filter(el=>el.getClientRects().length && el.scrollWidth>el.clientWidth+2)
          .map(el=>[el.id||el.tagName,el.scrollWidth-el.clientWidth]);
      });
      assert.deepEqual(overflow,[],name+' overflow');
    };
    for (const name of ['register','verification','offline','upload-photo','login']) {
      await page.goto(fixture.baseUrl+'/'+name+'.html');
      await check(name);
    }
    await page.fill('#email',fixture.users[0].email);
    await page.fill('#password',fixture.passes.superAdmin);
    await page.press('#password','Enter');
    await page.waitForSelector('#view-dashboard');
    for (const name of ['dashboard','employees','deployments','emp-registration','id-cards','templates','emp-record','reports','settings']) {
      await page.evaluate(name=>{location.hash=name;},name);
      await page.waitForSelector('#view-'+name);
      await check(name);
    }
    await page.click('#btn-sidebar-toggle');
    await page.click('.sidebar [data-view=dashboard]');
    await page.waitForSelector('#view-dashboard');
    console.log('PASS',factor*100+'% zoom',await page.evaluate(()=>[innerWidth,innerHeight]),'and drawer navigation');
  } finally {
    await context.close();
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
