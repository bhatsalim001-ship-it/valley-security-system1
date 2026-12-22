'use strict';
// Run through scripts/safe_test_runner.js on each revision with a fresh OMEGA_PRINT_FILE.
// Copy this test into the pristine disposable checkout to record its reference first.
// Supply OMEGA_PRINT_REFERENCE on the second run. No credentials or payloads recorded.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { startIsolatedServer } = require('./lib/testEnv');

async function measure() {
  assert.equal(process.env.VSA_TEST_MODE, '1');
  assert.ok(!process.env.DATABASE_URL && !process.env.TEST_DATABASE_URL);
  const out = process.env.OMEGA_PRINT_FILE;
  assert.ok(out && !fs.existsSync(out), 'Choose a new OMEGA_PRINT_FILE path');
  const fixture = await startIsolatedServer({port:4388,seedDb:{employees:[
    {name:'Test Example',id:'VSA-9101',employeeCode:'VSA-9101',designation:'Security Guard',
      department:'Test Office',documents:{},status:'Active'}
  ]}});
  let browser;
  try {
    browser=await chromium.launch({executablePath:process.env.CHROME_PATH});
    const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce',serviceWorkers:'block'});
    page.setDefaultTimeout(8000);
    await page.goto(fixture.baseUrl+'/login.html');
    await page.fill('#email',fixture.users[0].email);
    await page.fill('#password',fixture.passes.superAdmin);
    await page.click('#login-form button');
    await page.waitForSelector('#view-dashboard');
    const geometry={}, warnings=[];
    await page.click('[data-view=id-cards]');
    await page.waitForSelector('#printable-id-single .visual-id-card-render');
    for(const side of ['front','back','duplex']){
      await page.click('#btn-single-preview-'+side);
      await page.waitForFunction(n=>document.querySelectorAll('#printable-id-single .visual-id-card-render').length===n,side==='duplex'?2:1);
      await page.evaluate(()=>document.fonts.ready);
      await page.waitForTimeout(300);
      for(const media of ['screen','print']){
        await page.emulateMedia({media});
        // Chromium applies the media switch and CSS transitions asynchronously.
        await page.waitForTimeout(400);
        await page.evaluate(()=>document.fonts.ready);
        const boxes=await page.evaluate(()=>[...document.querySelectorAll(
          '#printable-id-single .visual-id-card-render,#printable-id-single canvas'
        )].map(el=>{
          const { width,height }=el.getBoundingClientRect();
          return [el.classList.contains('visual-id-card-render')?'card':el.className,
            Number(width.toFixed(3)),Number(height.toFixed(3))];
        }));
        assert.ok(boxes.some(([name,w,h])=>name==='card' && w>0 && h>0));
        for(const [name,w,h] of boxes) if(!w||!h) warnings.push({media,side,name,w,h});
        geometry[side+'-'+media]=boxes;
      }
      await page.emulateMedia({media:'screen'});
    }
    await page.click('[data-view=emp-record]');
    await page.click('#rec-employees-list-box .id-checklist-item');
    await page.waitForTimeout(250);
    const recordScreen=await page.locator('#printable-letterhead').evaluate(el=>[el.offsetWidth,el.offsetHeight]);
    await page.evaluate(()=>document.body.classList.add('record-print-active'));
    await page.emulateMedia({media:'print'});
    await page.waitForTimeout(400);
    geometry.recordPrint=await page.locator('#printable-letterhead').evaluate(el=>[el.offsetWidth,el.offsetHeight]);
    assert.ok(geometry.recordPrint.every(n=>n>0));
    fs.writeFileSync(out,JSON.stringify({geometry,recordScreen,warnings},null,2)+'\n',{flag:'wx'});
    if(warnings.length) console.warn('Review zero-sized elements before printing',warnings);
    if(process.env.OMEGA_PRINT_REFERENCE) {
      const baseline=JSON.parse(fs.readFileSync(process.env.OMEGA_PRINT_REFERENCE,'utf8'));
      // The responsive record viewport may reflow. All card and physical print boxes must match.
      assert.deepEqual(geometry,baseline.geometry);
      console.log('Card and print box comparison matched. Screen letterhead',baseline.recordScreen,'to',recordScreen);
    }
  } finally {
    await browser?.close();
    await fixture.stop();
  }
}
measure().catch(e=>{console.error(e);process.exitCode=1;});
