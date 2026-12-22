'use strict';
// Optional browser companion to omega4-layout.js. Requires Playwright on NODE_PATH.
const assert = require('node:assert/strict');
const { chromium, firefox, webkit } = require('playwright');
const { startIsolatedServer } = require('./lib/testEnv');
async function run(){
  assert.equal(process.env.VSA_TEST_MODE,'1');
  assert.ok(!process.env.DATABASE_URL && !process.env.TEST_DATABASE_URL);
  const fixture = await startIsolatedServer({port:4373,seedDb:{employees:[
    {name:'Sam Example',id:'VSA-9401',employeeCode:'VSA-9401',department:'Test Office',designation:'Security Guard',status:'Active',documents:{}}
  ]}});
  let browser;
  try {
    const engine=process.env.OMEGA_BROWSER || 'chromium';
    const browserType={chromium,firefox,webkit}[engine];
    assert.ok(browserType,'Choose chromium, firefox or webkit');
    browser=await browserType.launch(engine==='chromium'?{executablePath:process.env.CHROME_PATH}:{});
    console.log(engine,browser.version());
    const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'});
    page.setDefaultTimeout(7500);
    const errors=[];
    page.on('pageerror',error=>errors.push(error.name));
    const focused=sel=>page.waitForFunction(s=>document.activeElement.matches(s),sel);
    const visible=sel=>page.locator(sel).first().waitFor({state:'visible'});
    await page.goto(fixture.baseUrl+'/login.html');
    await page.click('button[type=submit]');
    assert.equal(await page.locator('#email').evaluate(e=>e.validity.valueMissing),true);
    await page.fill('#email',fixture.users[0].email);
    await page.fill('#password',fixture.passes.superAdmin);
    await page.press('#password','Enter');
    await visible('#view-dashboard');
    await page.waitForSelector('.sidebar-overlay',{state:'attached'});
    await page.setViewportSize({width:320,height:720});
    await visible('#btn-sidebar-toggle');
    await page.press('#btn-sidebar-toggle','Enter');
    await focused('.sidebar .nav-item.active');
    await page.keyboard.press('Escape');
    await focused('#btn-sidebar-toggle');
    await page.click('#btn-sidebar-toggle');
    await page.click('[data-view=employees]');
    await visible('#view-employees');
    assert.equal(await page.getAttribute('[data-view=employees]','aria-current'),'page');
    await page.fill('#global-search','Sam Example');
    await visible('#search-results-dropdown button');
    await page.press('#global-search','ArrowDown');
    await focused('#search-results-dropdown button');
    await page.keyboard.press('Escape');
    await focused('#global-search');
    await page.fill('#global-search','');
    await page.setViewportSize({width:1440,height:900});
    await page.click('[data-view=dashboard]');
    // A hash change is asynchronous. Confirm the target is on screen and focused
    // so Enter cannot land on the previous view's navigation link.
    await visible('#view-dashboard');
    await visible('#stat-card-active');
    await page.focus('#stat-card-active');
    await focused('#stat-card-active');
    await page.keyboard.press('Enter');
    await visible('#view-employees');
    await focused('#emp-filter-search');
    assert.equal(await page.inputValue('#emp-filter-status'),'Active');
    await page.click('#btn-view-list');
    await visible('#employees-list-table-container');
    await page.click('[data-view=dashboard]');
    await visible('#view-dashboard');
    await page.click('[data-view=id-cards]');
    await visible('#id-employees-list-box .id-checklist-item-info');
    await page.press('#id-employees-list-box .id-checklist-item-info','Space');
    await focused('#id-employees-list-box .id-checklist-item-info');
    assert.equal(await page.locator('.id-checklist-item-checkbox:checked').count(),0);
    for(const side of ['back','duplex','front']) {
      await page.click('#btn-single-preview-'+side);
      await page.waitForFunction(s=>document.querySelector('#btn-single-preview-'+s).classList.contains('btn-primary'),side);
    }
    const dims = () => page.locator('#printable-id-single .visual-id-card-render').first().evaluate(e=>[e.offsetWidth,e.offsetHeight]);
    const original=await dims();
    assert.ok(original.every(n=>n>0));
    for(const width of [320,390,768,1024,1440]){
      await page.setViewportSize({width,height:820});
      assert.deepEqual(await dims(),original);
    }
    console.log('Standard HTML preview width and height across five widths',original);
    await page.click('[data-view=emp-record]');
    await visible('#view-emp-record');
    await visible('#rec-employees-list-box .id-checklist-item-info');
    await page.focus('#rec-employees-list-box .id-checklist-item-info');
    await focused('#rec-employees-list-box .id-checklist-item-info');
    await page.keyboard.press('Enter');
    await page.waitForFunction(()=>document.getElementById('rec-name').textContent==='Sam Example');
    await focused('#rec-employees-list-box .id-checklist-item-info');
    await page.click('[data-view=reports]');
    await visible('#view-reports');
    await page.selectOption('#rep-type','active');
    await page.click('.reports-btn-compile');
    await visible('.reports-preview-card');
    await page.click('[data-view=settings]');
    await visible('#view-settings');
    await page.click('.logout-btn');
    await visible('.vsa-dialog');
    await page.getByRole('button',{name:'Logout',exact:true}).last().click();
    await visible('#login-form');
    assert.deepEqual(errors,[]);
    console.log('PASS: validation, login, navigation, search, metrics, list, previews, reports, settings and logout');
  } finally {
    await browser?.close();
    await fixture.stop();
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
