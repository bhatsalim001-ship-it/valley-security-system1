'use strict';
// Real profile, retry, edit and card shortcuts in a synthetic staff session.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startIsolatedServer } = require('./lib/testEnv');

async function run() {
  assert.equal(process.env.VSA_TEST_MODE,'1');
  assert.ok(!process.env.DATABASE_URL && !process.env.TEST_DATABASE_URL);
  const employees = ['Avery','Morgan','Jordan','Casey'].map((name,i)=>({
    id:'VSA-951'+i, employeeCode:'VSA-951'+i, name:name+' Example', fullName:name+' Example',
    department:'Example',designation:'Guard',status:'Active',documents:{}
  }));
  const [a,b,c,d] = employees;
  const fixture = await startIsolatedServer({port:4389,seedDb:{employees}});
  let browser;
  try {
    browser = await chromium.launch({executablePath:process.env.CHROME_PATH});
    const page = await browser.newPage({viewport:{width:1440,height:900},serviceWorkers:'block',reducedMotion:'reduce'});
    page.setDefaultTimeout(8000);
    const errors = [],writes = [];
    page.on('pageerror',err=>errors.push(err.message));
    await page.goto(fixture.baseUrl+'/login.html');
    await page.fill('#email',fixture.users[0].email);
    await page.fill('#password',fixture.passes.superAdmin);
    await page.press('#password','Enter');
    await page.waitForSelector('#view-dashboard');
    page.on('request',req=>{
      if (req.method()!=='GET' && req.url().includes('/api/employees/')) writes.push(req.method());
    });
    const open = emp=>page.evaluate(id=>openEmployeeProfile(id),emp.id);
    const modal = page.locator('#emp-profile-modal');
    const banner = page.locator('#emp-profile-banner');
    const name = page.locator('#emp-profile-name');
    const retry = page.locator('#profile-load-retry');
    const closed = async () => {
      assert.equal(await banner.isVisible(),false);
      assert.equal(await page.isVisible('#btn-profile-revoke-card'),false);
      assert.equal(await page.isVisible('.emp-profile-tab-btn'),false);
      assert.equal(await page.evaluate(()=>VSA_STATE.activeProfileState),null);
      assert.equal(await page.evaluate(()=>document.getElementById('btn-profile-edit').onclick),null);
      assert.doesNotMatch(await modal.textContent(),/Avery|VSA-9510/i);
    };
    let attempt = 0;
    await page.route('**/api/employees/'+b.id+'/profile',route=>{
      if (++attempt===1) return route.fulfill({status:503,json:{error:'Unavailable'}});
      if (attempt===2) return route.fulfill({json:{success:true,employee:a}});
      return route.continue();
    });
    await open(a);
    assert.equal(await name.innerText(),a.name);
    await page.click('#btn-close-emp-profile');
    await open(b);
    console.log('After failed profile, prior identity visible',/Avery/i.test(await modal.innerText()),
      'revoke visible',await page.isVisible('#btn-profile-revoke-card'));
    await closed();
    await retry.click();
    await retry.waitFor();
    assert.equal(attempt,2);
    await closed();
    await retry.click();
    await banner.waitFor();
    assert.equal(await name.innerText(),b.name);
    console.log('PASS unavailable and mismatched profiles remove prior actions, identity and tabs, retry succeeds');

    for (const close of [false,true]) {
      const held = Promise.withResolvers();
      const pattern = '**/api/employees/'+c.id+'/profile';
      await page.route(pattern,async route=>{
        await held.promise;
        await route.fulfill({json:{success:true,employee:c}});
      },{times:1});
      const started = page.waitForRequest(pattern);
      await page.evaluate(id=>{window.profilePending=openEmployeeProfile(id);},c.id);
      await started;
      await closed();
      if (close) await page.keyboard.press('Escape');
      else await open(d);
      held.resolve();
      await page.evaluate(()=>window.profilePending);
      if (close) {
        assert.equal(await modal.isVisible(),false);
        await closed();
      } else {
        assert.equal(await name.innerText(),d.name);
        await page.click('#btn-profile-edit');
        await page.waitForFunction(id=>document.getElementById('reg-emp-id').value===id,d.id);
      }
    }
    console.log('PASS delayed profile cannot overwrite the newer employee or reopen a dismissed dialog');

    await page.click('[data-view=id-cards]');
    await page.fill('#id-search-employee','Avery');
    await page.click('#id-employees-list-box [data-id="'+a.id+'"] .id-checklist-item-info');
    await page.waitForFunction(id=>document.getElementById('printable-id-single').dataset.printEmployee===id,a.id);
    await page.click('[data-view=employees]');
    await page.waitForSelector('#view-employees');
    await open(b);
    await page.click('#btn-profile-idcard');
    await page.waitForFunction(id=>document.getElementById('printable-id-single').dataset.printEmployee===id,b.id);
    assert.equal(await page.inputValue('#id-select-employee'),b.id);
    assert.doesNotMatch(await page.innerText('#printable-id-single'),/avery/i);
    const removed = {...d,id:'VSA-9519'};
    await page.route('**/api/employees/'+removed.id+'/profile',route=>route.fulfill({json:{success:true,employee:removed}}));
    await open(removed);
    await page.click('#btn-profile-idcard');
    await page.locator('#id-preview-status').filter({hasText:/unavailable/i}).waitFor();
    assert.equal(await page.inputValue('#id-select-employee'),'');
    assert.equal(await page.getAttribute('#printable-id-single','data-print-employee'),null);
    assert.deepEqual(writes,[]);
    assert.deepEqual(errors,[]);
    console.log('PASS card shortcut resets conflicting filters, missing employee never falls back to the first card');
  } finally {await browser?.close(); await fixture.stop();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
