'use strict';
// Real browser requests against synthetic records. Only error responses and races are simulated.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require('playwright');
const { startIsolatedServer } = require('./lib/testEnv');

async function run() {
  assert.equal(process.env.VSA_TEST_MODE, '1');
  assert.ok(!process.env.DATABASE_URL && !process.env.TEST_DATABASE_URL);
  const employees = Array.from({length:28}, (_,i) => ({
    id:'VSA-' + (9300+i), name:'Example ' + i, status:['Pending','Pending Verification','Rejected'][i] || 'Active',
    department:'Test', designation:'Guard', documents:{}
  }));
  const fixture = await startIsolatedServer({port:4481, seedDb:{employees}});
  let browser;
  try {
    browser = await chromium.launch({executablePath:process.env.CHROME_PATH});
    const page = await browser.newPage({serviceWorkers:'block',viewport:{width:1440,height:900}});
    const errors = [];
    page.on('pageerror', e=>errors.push(e.name));
    page.setDefaultTimeout(8000);
    await page.goto(fixture.baseUrl + '/login.html');
    await page.fill('#email',fixture.users[0].email);
    await page.fill('#password',fixture.passes.superAdmin);
    await page.press('#password','Enter');
    await page.waitForSelector('#view-dashboard[data-state=ready]');
    await page.click('#stat-card-total');
    const status = id => '.directory-status-select[data-id="VSA-' + id + '"]';
    const resultCount = n => page.waitForFunction(n => document.querySelectorAll('.directory-status-select').length === n, n);
    const fail = async () => {
      await page.waitForSelector('#directory-retry');
      assert.equal(await page.locator('.directory-status-select').count(),0);
      assert.equal(await page.isVisible('#bulk-action-banner'),false);
      assert.equal(await page.isDisabled('#btn-dir-next'),true);
      assert.equal(await page.isDisabled('#btn-dir-prev'),true);
      assert.equal(await page.textContent('#dir-page-summary'),'');
    };
    await resultCount(28);
    for (const mode of ['list','card']) {
      await page.click('#btn-view-' + mode);
      for (let i=0;i<3;i++) assert.equal(await page.inputValue(status(9300+i)), employees[i].status);
    }
    console.log('PASS pending, pending verification and rejected labels on cards and list');
    await page.selectOption('#dir-page-limit','25');
    await resultCount(25);
    await page.check('.directory-select-item[data-id="VSA-9303"]');
    await page.waitForSelector('#bulk-action-banner');
    await page.route('**/api/employees?page=2&*', r=>r.fulfill({status:503}), {times:1});
    await page.click('#btn-dir-next');
    await fail();
    await page.click('#btn-view-list');
    await fail();
    await page.click('#directory-retry');
    await resultCount(3);
    assert.equal(await page.innerText('#dir-page-indicator'), 'Page 2 / 2');
    assert.match(await page.innerText('#bulk-outside-count'), /1 outside/);
    await page.click('#btn-dir-prev');
    await resultCount(25);
    assert.ok(await page.isChecked('.directory-select-item[data-id="VSA-9303"]'));
    await page.click('#btn-bulk-clear');
    console.log('PASS failed page clears actions, retry keeps page and selection across display modes');
    for (const failure of ['offline','malformed','invalid']) {
      await page.route('**/api/employees?page=*', route => {
        if (failure === 'offline') return route.abort();
        return route.fulfill(failure === 'invalid' ? {status:400} : {json:{employees:[],total:28}});
      }, {times:1});
      await page.selectOption('#emp-filter-status','Pending');
      await fail();
      if (failure==='invalid') assert.match(await page.innerText('#directory-feedback'),/filters/);
      await page.click('#directory-retry');
      await resultCount(1);
      assert.equal(await page.inputValue(status(9300)), 'Pending');
      await page.selectOption('#emp-filter-status','all');
      await resultCount(25);
    }
    console.log('PASS network, malformed and invalid-filter failures recover without old rows');

    // The first fetch has returned its headers but the body finishes after the second request.
    await page.evaluate(async () => {
      const original = window.fetch;
      let release, started;
      const waiting = new Promise(resolve=>{started=resolve;});
      window.fetch = async (...args) => {
        if (!String(args[0]).startsWith('/api/employees?')) return original(...args);
        window.fetch = original;
        const payload = await (await original(...args)).json();
        return {ok:true, json:() => new Promise(resolve=>{release=()=>resolve(payload);started();})};
      };
      const first = renderEmployeeDirectory(2);
      await waiting;
      document.getElementById('emp-filter-status').value='Rejected';
      await renderEmployeeDirectory(1);
      release();
      await first;
    });
    assert.equal(await page.inputValue(status(9302)), 'Rejected');
    await page.evaluate(() => ensureEmployeeLoaded('VSA-9302'));
    const db = JSON.parse(fs.readFileSync(fixture.dbPath));
    Object.assign(db.employees[2], {status:'Suspended',canonicalStatus:'SUSPENDED'});
    fs.writeFileSync(fixture.dbPath,JSON.stringify(db));
    await page.selectOption('#emp-filter-status','Suspended');
    await page.waitForFunction(() => document.querySelector('.directory-status-select')?.value === 'Suspended');
    await page.selectOption('#emp-filter-status','Fired');
    await page.waitForSelector('#employees-list-tbody .placeholder-message');
    assert.equal(await page.isVisible('#directory-retry'),false);
    assert.equal(await page.textContent('#dir-page-indicator'),'Page 1 / 1');
    await page.reload();
    await page.waitForSelector('#view-employees');
    await page.waitForSelector('.directory-card');
    assert.equal(await page.inputValue('#emp-filter-status'),'');
    assert.deepEqual(errors,[]);
    console.log('PASS stale body discarded, fresh summary replaces cached status, empty results and direct directory startup');
  } finally {
    await browser?.close();
    await fixture.stop();
  }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
