'use strict';
// Optional review harness. Use a disposable local install of playwright and axe-core.
// Never point this at an existing server. All accounts and records come from testEnv.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startIsolatedServer } = require('./lib/testEnv');

const widths = [1440, 320, 360, 375, 390, 412, 430, 480, 768, 820, 1024, 1280, 1366, 1920, 2560];
const targets = ['dashboard','employees','deployments','emp-registration','id-cards',
  'templates','emp-record','reports','settings'];
const size = width => ({width, height: width === 768 ? 1024 : width === 1024 ? 768 : width < 500 ? 812 : 900});
const output = process.env.OMEGA_CAPTURE;
const quick = process.env.OMEGA_QUICK === '1';
// Use OMEGA_WCAG=1 on a full run for the desktop and narrow-screen WCAG tag suite.
const wcag = process.env.OMEGA_WCAG === '1';

async function review() {
  assert.equal(process.env.VSA_TEST_MODE, '1');
  assert.ok(!quick || !wcag, 'The extended accessibility check requires a full run');
  assert.ok(!process.env.DATABASE_URL && !process.env.TEST_DATABASE_URL);
  assert.ok(output && path.isAbsolute(output), 'Set OMEGA_CAPTURE to an empty absolute output directory');
  fs.mkdirSync(output, {recursive:true});
  assert.equal(fs.readdirSync(output).length, 0);
  const employees = ['Alex Example','Sam Sample','Lee Test','Jamie Demo','Chris Example','Drew Test'].map((name,i)=>({
    name, fullName:name, id:'VSA-900'+i, employeeCode:'VSA-900'+i,
    designation:i === 1 ? 'Supervisor' : 'Security Guard', department:['Test Office','East Gate','Training Centre'][i%3],
    status:i === 5 ? 'Pending' : 'Active', documents:{}, cardValidity:3,
    joiningDate:'2026-01-01',cardIssueDate:'2026-01-01'
  }));
  const fixture = await startIsolatedServer({port:4371,seedDb:{employees}});
  let browser;
  try {
    browser = await chromium.launch({executablePath:process.env.CHROME_PATH});
    const page = await browser.newPage({viewport:size(1440),reducedMotion:'reduce',serviceWorkers:'block'});
    page.setDefaultTimeout(8000);
    const errors = [], results = [];
    page.on('pageerror', e => errors.push(e.name));
    page.on('console', m => { if(m.type()==='error') errors.push(m.text().slice(0,65)); });
    await page.addInitScript(()=>{
      window.layoutShift = 0;
      new PerformanceObserver(list=>{for(const e of list.getEntries())if(!e.hadRecentInput)window.layoutShift+=e.value;})
        .observe({type:'layout-shift', buffered:true});
      new PerformanceObserver(list=>{window.lastPaint=list.getEntries().at(-1).startTime;})
        .observe({type:'largest-contentful-paint', buffered:true});
    });
    const inspect = async name => {
      await page.evaluate(()=>document.fonts.ready);
      await page.waitForTimeout(200);
      for(const width of quick ? [1440,390,320,1024] : widths) {
        await page.setViewportSize(size(width));
        await page.waitForTimeout(85);
        await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
        const row = await page.evaluate(()=>{
          const visible = el=>el.getClientRects().length && getComputedStyle(el).visibility==='visible';
          const key = el=>el.id||el.className?.toString().slice(0,44)||el.tagName;
          const bad = [...document.querySelectorAll('.main-header,.main-content,.app-view,.view-viewport,.dashboard-card,.form-container,main,body,.modal-content')].filter(visible)
            .filter(el=>el.scrollWidth > el.clientWidth+2).map(el=>[key(el),el.scrollWidth-el.clientWidth]);
          const orientation=document.getElementById('uice-orientation-sel');
          if (orientation && visible(orientation)) {
            const style=getComputedStyle(orientation);
            const ctx=document.createElement('canvas').getContext('2d');
            ctx.font=style.fontWeight+' '+style.fontSize+' '+style.fontFamily;
            const textWidth=Math.max(...Array.from(orientation.options,o=>ctx.measureText(o.text).width));
            const available=orientation.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight)-18;
            if (textWidth>available) bad.push([orientation.id,Math.ceil(textWidth-available)]);
          }
          return {outer:document.documentElement.scrollWidth-innerWidth, bad,
            broken:[...document.images].filter(e=>e.getAttribute('src')&&visible(e)&&e.complete&&!e.naturalWidth).length,
            paint:window.lastPaint,shift:window.layoutShift,heap:performance.memory?.usedJSHeapSize};
        });
        if([1440,390].includes(width)){
          await page.screenshot({path:path.join(output,name+'-'+width+'.jpg'),quality:87,animations:'disabled',
            style:'.reg-form-header * { visibility:hidden !important; }',maskColor:'#263142',
            // Keep attribution, contact details, signatures and encoded marks out of review captures.
            mask:[page.locator([
              '.avatar-glow img', '.creator-badge-heading', '.creator-name', '.login-footer strong',
              '#verify-license-no', '#verify-footer-address', '.reg-form-header', '#settings-firm-address',
              '#settings-firm-license', '.visual-id-card-render canvas', '.visual-id-card-render img',
              '.visual-id-card-render svg[width="150"]'
            ].map(selector=>selector+':visible').join(','))]});
        }
        if(!quick && (width===1440 || (wcag && width===320))){
          if(!await page.evaluate(()=>!!window.axe)) await page.evaluate(require('axe-core').source);
          row.issues=await page.evaluate(async extended=>{
            const runOnly = extended
              ? {type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}
              : {type:'rule',values:['color-contrast','label','button-name','link-name','select-name','aria-valid-attr-value','aria-allowed-attr','scrollable-region-focusable','image-alt','nested-interactive']};
            const a=await window.axe.run({runOnly});
            return a.violations.map(v=>[v.id,v.nodes.length,v.nodes.map(n=>n.target.join(' '))]);
          },wcag);
        }
        results.push({name,width,...row});
      }
      console.log(name, results.filter(r=>r.name===name && r.outer>0).length,'outer overflows');
      await page.setViewportSize(size(1440));
    };
    for (const name of ['register','verification','upload-photo','offline','login']) {
      await page.goto(fixture.baseUrl+'/'+name+'.html');
      await inspect(name);
    }
    await page.fill('#email',fixture.users[0].email);
    await page.fill('#password',fixture.passes.superAdmin);
    await page.click('#login-form button[type=submit]');
    await page.waitForSelector('#view-dashboard');
    for (const view of targets) {
      await page.evaluate(v=>{ location.hash=v; },view);
      await page.waitForSelector('#view-'+view);
      await page.evaluate(()=>{document.querySelector('.main-content').scrollTop=0;window.scrollTo(0,0);});
      await inspect(view);
    }
    await page.click('[data-view=dashboard]');
    await page.click('#theme-toggle-btn');
    await inspect('light');
    if (!quick) {
      for (const view of targets.slice(1)) {
        await page.evaluate(v=>{location.hash=v;},view);
        await page.waitForSelector('#view-'+view);
        await page.evaluate(()=>{document.querySelector('.main-content').scrollTop=0;});
        await inspect('light-'+view);
      }
    }
    fs.writeFileSync(path.join(output,'measurements.json'), JSON.stringify({version:browser.version(),errors,results},null,2));
    assert.equal(results.filter(r=>r.outer>0||r.broken||r.bad.length).length,0,'Check measurements for overflow or broken images');
    assert.equal(results.filter(r=>r.issues?.length).length,0,'Check measurements for axe findings');
    assert.equal(errors.length,0,'Check captured console and page errors');
  } finally {
    await browser?.close();
    await fixture.stop();
  }
}
review().catch(error=>{console.error(error);process.exitCode=1;});
