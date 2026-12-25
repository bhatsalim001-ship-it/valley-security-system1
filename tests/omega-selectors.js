'use strict';
// Complete multi-page browser selector checks with a synthetic store, never a live site.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require('playwright');
const { startIsolatedServer } = require('./lib/testEnv');

async function run() {
  assert.equal(process.env.VSA_TEST_MODE,'1');
  assert.ok(!process.env.DATABASE_URL && !process.env.TEST_DATABASE_URL);
  const employees = Array.from({length:501}, (_,i) => ({
    id:'VSA-' + (8100+i), name:'Fixture ' + i, status:'Active',
    designation:'Guard', department:'Test', documents:{}, joiningDate:'2026-01-01'
  }));
  const f = await startIsolatedServer({ port:4483, seedDb:{employees} });
  let browser;
  try {
    browser = await chromium.launch({executablePath:process.env.CHROME_PATH});
    const page = await browser.newPage({serviceWorkers:'block', reducedMotion:'reduce'});
    const errors = [];
    page.on('pageerror',e=>errors.push(e.name));
    page.setDefaultTimeout(15000);
    await page.goto(f.baseUrl + '/login.html');
    await page.fill('#email',f.users[4].email);
    await page.fill('#password',f.passes.viewer);
    await page.press('#password','Enter');
    await page.waitForSelector('#view-dashboard[data-state=ready]');
    const second = '**/api/employees?page=2&limit=500&fields=summary';
    const unavailable = () => page.route(second,r=>r.fulfill({status:503}), {times:1});
    const ids = () => page.evaluate(()=>getEmployeePool().map(emp=>emp.id));
    const ready = () => page.waitForFunction(()=>VSA_STATE.selectorLoaded);
    const store = rows=>{
      const db = JSON.parse(fs.readFileSync(f.dbPath));
      db.employees=rows;
      fs.writeFileSync(f.dbPath,JSON.stringify(db));
    };
    await unavailable();
    await page.fill('#global-search','VSA-8600');
    const retry = page.locator('#search-results-dropdown button').filter({hasText:'Try again'});
    await retry.waitFor();
    assert.deepEqual(await ids(),[]);
    assert.equal(await page.evaluate(()=>VSA_STATE.selectorLoaded),false);
    await retry.click();
    await ready();
    assert.equal((await ids()).length,501);
    await page.click('#search-results-dropdown button[data-id="VSA-8600"]');
    await page.waitForSelector('#emp-profile-modal:not(.hidden)');
    assert.equal(await page.isVisible('#view-emp-registration'),false);
    await page.click('#btn-close-emp-profile');
    console.log('PASS second-page failure publishes no partial search, retry finds last record and opens viewer profile');

    await page.evaluate(()=>invalidateEmployeeSelectors());
    await unavailable();
    await page.click('[data-view=id-cards]');
    await page.waitForSelector('#selector-retry');
    assert.equal(await page.isVisible('#view-id-cards'),false);
    await page.click('#selector-retry');
    await ready();
    await page.waitForSelector('#view-id-cards');
    assert.equal(await page.locator('#id-select-employee option').count(),502);
    await page.route(second,async r=>{
      const response=await r.fetch();
      const payload=await response.json();
      payload.employees[0].id='VSA-8100';
      await r.fulfill({json:payload});
    },{times:1});
    assert.equal(await page.evaluate(()=>ensureSummarySelectorPool(true)),null);
    await page.waitForSelector('#selector-retry');
    assert.deepEqual(await ids(),[]);
    await page.click('[data-view=dashboard]');
    await page.waitForSelector('#view-dashboard[data-state=ready]');
    assert.equal(await page.isVisible('#selector-recovery'),false);
    console.log('PASS failed and duplicate pages block stale card controls, retry and navigation work');

    // Resolve an old request after a fresh snapshot has removed a record.
    await page.evaluate(async () => {
      const original=window.fetch;
      let release, started;
      const waiting=new Promise(resolve=>{started=resolve;});
      window.fetch=async (...args)=>{
        if (!String(args[0]).includes('limit=500&')) return original(...args);
        window.fetch=original;
        const payload=await (await original(...args)).json();
        return {ok:true,json:()=>new Promise(resolve=>{release=()=>resolve(payload);started();})};
      };
      window.previousList=ensureSummarySelectorPool(true);
      await waiting;
      window.finishOldList=release;
    });
    store(employees.slice(1,4));
    await page.evaluate(async ()=>{
      await ensureSummarySelectorPool(true);
      window.finishOldList();
      await window.previousList;
    });
    assert.deepEqual(await ids(), ['VSA-8101','VSA-8102','VSA-8103']);
    assert.equal(await page.evaluate(()=>VSA_STATE.employeesById.has('VSA-8600')),false);
    assert.equal(await page.locator('#rec-select-employee option').count(),4);
    assert.equal(await page.locator('#uice-preview-emp-select option').count(),3);
    store([]);
    await page.evaluate(()=>ensureSummarySelectorPool(true));
    assert.deepEqual(await ids(),[]);
    assert.equal(await page.evaluate(()=>VSA_STATE.selectorLoaded),true);
    assert.equal(await page.locator('#uice-preview-emp-select option').count(),0);
    assert.equal(await page.locator('#rec-select-employee option').count(),1);
    assert.deepEqual(errors,[]);
    console.log('PASS delayed response cannot restore removed employees, empty list clears record and template options');
  } finally {
    await browser?.close();
    await f.stop();
  }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
