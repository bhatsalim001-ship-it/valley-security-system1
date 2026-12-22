'use strict';
// Optional, local-only route timing and zoom-equivalent checks. Values include automation overhead.
const { chromium } = require('playwright');
const { startIsolatedServer } = require('./lib/testEnv');
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');

const screens = ['register','verification','upload-photo','offline','login'];
const routes = ['dashboard','employees','deployments','emp-registration','id-cards','templates','emp-record','reports','settings'];

async function main() {
  assert.equal(process.env.VSA_TEST_MODE,'1');
  assert.ok(!process.env.DATABASE_URL && !process.env.TEST_DATABASE_URL);
  const fixture = await startIsolatedServer({port:4375,seedDb:{employees:[
    {name:'Test Example', id:'VSA-9721',employeeCode:'VSA-9721',designation:'Guard',
      department:'Test Office',status:'Active',documents:{}}
  ]}});
  let browser;
  try {
    browser=await chromium.launch({executablePath:process.env.CHROME_PATH});
    const times={}, costs=[], errors=[];
    for (const [width,height,scale,large] of [
      [1440,900,1,false],[1440,900,1,false],[1440,900,1,false],
      [720,450,2,false],[360,225,4,false],[390,812,1,true]
    ]) {
      const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:scale,
        reducedMotion:'reduce',serviceWorkers:'block'});
      page.setDefaultTimeout(8000);
      page.on('pageerror',e=>errors.push(e.name));
      const client=await page.context().newCDPSession(page);
      await client.send('Performance.enable');
      async function check(name,action,selector) {
        const t=performance.now();
        await action();
        await page.waitForSelector(selector);
        await page.evaluate(async()=>{
          await document.fonts.ready;
          await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
        });
        if(width===1440) (times[name]??=[]).push(Math.round(performance.now()-t));
        // Approximate larger text, excluding fixed-size card/document artwork.
        if(large) await page.evaluate(()=>{
          const sizes=[...document.querySelectorAll('body *')].filter(el=>el instanceof HTMLElement &&
            el.getClientRects().length && !el.closest('.printable-letterhead,.visual-id-card-render,#uice-canvas') &&
            !el.hasAttribute('data-qa-expanded') && (el.matches('input,textarea,select') ||
              [...el.childNodes].some(n=>n.nodeType===3 && n.textContent.trim())))
            .map(el=>[el,parseFloat(getComputedStyle(el).fontSize)]);
          for(const [el,size] of sizes){
            el.setAttribute('data-qa-expanded','1');
            el.style.setProperty('font-size',size*1.25+'px','important');
          }
        });
        await page.waitForTimeout(125);
        const spill=await page.evaluate(()=>[...document.querySelectorAll('html,body,main,.main-content,.main-header,.app-view,.form-container')]
          .filter(el=>el.getClientRects().length && el.scrollWidth>el.clientWidth+2)
          .map(el=>[el.id||el.tagName,el.scrollWidth-el.clientWidth]));
        if(spill.length) console.log('Spill',name,width,JSON.stringify(spill));
      }
      for(const s of screens) await check(s,()=>page.goto(fixture.baseUrl+'/'+s+'.html'),'body');
      await page.fill('#email',fixture.users[0].email);
      await page.fill('#password',fixture.passes.superAdmin);
      for(const s of routes) await check(s,()=>s==='dashboard' ? page.press('#password','Enter') :
        page.evaluate(view=>{location.hash=view;},s),'#view-'+s);
      if(width===1440){
        const {metrics}=await client.send('Performance.getMetrics');
        costs.push(Object.fromEntries(metrics.filter(m=>['ScriptDuration','LayoutDuration','JSHeapUsedSize'].includes(m.name))
          .map(m=>[m.name,m.value])));
      }
      await page.close();
    }
    assert.deepEqual(errors,[]);
    console.log('Durations in ms',JSON.stringify(times));
    console.log('Chromium metrics',JSON.stringify(costs));
  } finally {
    await browser?.close();
    await fixture.stop();
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
