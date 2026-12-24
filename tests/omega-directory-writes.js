'use strict';
// Test the real controls and transactional status endpoint with disposable records only.
const assert = require('node:assert/strict');
const { Client } = require('pg');
const { chromium } = require('playwright');
const { resolveDatabaseUrlForRuntime } = require('../lib/security');
const { startIsolatedServer, loginApi } = require('./lib/testEnv');

async function run() {
  assert.equal(process.env.VSA_TEST_MODE,'1');
  assert.ok(!process.env.DATABASE_URL);
  const { url } = resolveDatabaseUrlForRuntime();
  if (url) assert.equal(process.env.VSA_EMPTY_FIXTURE,'1');
  const pg = url ? new Client(url) : null;
  const f = await startIsolatedServer({port:4482});
  const { users, passes, baseUrl } = f;
  let browser;
  try {
    if (pg) {
      await pg.connect();
      const user = users[0];
      await pg.query('INSERT INTO users (email,password,data) VALUES ($1,$2,$3)',
        [user.email,user.password,{role:user.role,name:user.name,active:true}]);
    }
    const { headers } = await loginApi(baseUrl,users[0].email,passes.superAdmin);
    const root = baseUrl + '/api/employees';
    const create = async name => {
      const result = await fetch(root,{headers,method:'POST',body:JSON.stringify({
        name, department:'Test',designation:'Guard',status:'Active', joiningDate:'2026-01-02'
      })});
      assert.equal(result.status,201);
      return (await result.json()).id;
    };
    const read = async () => (await (await fetch(root+'?fields=summary',{headers})).json()).map(r=>[r.id,r.status]);
    const a=await create('First Fixture'), b=await create('Second Fixture'), c=await create('Third Fixture');
    browser = await chromium.launch({executablePath:process.env.CHROME_PATH});
    const page=await browser.newPage({serviceWorkers:'block',viewport:{width:1440,height:900}});
    const errors=[], calls=[];
    page.on('pageerror',error=>errors.push(error.name));
    page.on('request',request=>{
      if (request.url().startsWith(root) && request.method()!=='GET') calls.push(request.method());
    });
    page.setDefaultTimeout(9000);
    await page.goto(baseUrl+'/login.html');
    await page.fill('#email',users[0].email);
    await page.fill('#password',passes.superAdmin);
    await page.press('#password','Enter');
    await page.click('#stat-card-total');
    const row = id => '.directory-status-select[data-id="'+id+'"]';
    const choose = id => '.directory-select-item[data-id="'+id+'"]';
    const remove = id => '.btn-delete-emp[data-id="'+id+'"]';
    const feedback = async text => {
      await page.locator('#directory-write-feedback').filter({hasText:text}).waitFor();
      await page.waitForFunction(()=>!document.getElementById('view-employees').inert);
    };
    await page.waitForSelector(row(a));
    let release;
    const gate = new Promise(resolve=>{release=resolve;});
    await page.route('**/api/employees/bulk-status', async route=>{
      await gate;
      await route.fulfill({status:503, json:{error:'Fixture unavailable'}});
    },{times:1});
    await page.selectOption(row(a),'Suspended');
    await page.locator('#directory-write-feedback').filter({hasText:'Saving'}).waitFor();
    assert.equal(await page.inputValue(row(a)), 'Active');
    await page.evaluate(id=>updateEmployeeStatus(id,'Suspended'),a);
    assert.equal(calls.length,1);
    release();
    await feedback('Could not confirm');
    assert.equal(await page.inputValue(row(a)),'Active');
    await page.selectOption(row(a),'Suspended');
    await feedback('to Suspended');
    assert.equal(await page.inputValue(row(a)),'Suspended');
    assert.equal(new Map(await read()).get(a),'Suspended');
    console.log('PASS blocked duplicate submission, 503 leaves active record unchanged, retry waits for confirmation');

    await page.check(choose(a));
    await page.check(choose(b));
    await page.click('#btn-bulk-approve');
    await page.click('#vsa-dialog-cancel');
    assert.equal(calls.length,2);
    assert.equal((await fetch(root+'/'+b,{method:'DELETE',headers})).status,200);
    await page.click('#btn-bulk-approve');
    await page.click('#vsa-dialog-confirm');
    await feedback('Confirmed 1 of 2');
    assert.deepEqual(await page.evaluate(()=>VSA_STATE.selectedEmployeeIds),[b]);
    assert.equal(await page.inputValue(row(a)), 'Active');
    assert.equal(await page.locator(row(b)).count(),0);
    await page.click('#btn-bulk-clear');
    console.log('PASS cancelled operation and concurrent removal leave only unconfirmed IDs selected');

    await page.click(remove(c));
    await page.click('#vsa-dialog-cancel');
    assert.equal(calls.length,3);
    await page.route('**/api/employees/'+c,r=>r.fulfill({status:200,json:{success:true,employeeId:a}}),{times:1});
    await page.click(remove(c));
    await page.click('#vsa-dialog-confirm');
    await feedback('Could not confirm');
    assert.equal(await page.inputValue(row(c)),'Active');
    await page.click(remove(c));
    await page.click('#vsa-dialog-confirm');
    await feedback('Deleted employee');
    assert.equal(await page.locator(row(c)).count(),0);
    assert.deepEqual(await read(),[[a,'Active']]);
    console.log('PASS cancelled delete, mismatched acknowledgement and confirmed single deletion');

    await page.check(choose(a));
    await page.click('#btn-bulk-reject');
    assert.match(await page.innerText('#vsa-dialog-message'), /Suspended/);
    await page.click('#vsa-dialog-confirm');
    await feedback('to Suspended');
    assert.equal(await page.inputValue(row(a)),'Suspended');
    await page.check(choose(a));
    await page.route('**/api/employees/bulk-delete',async route=>{
      await route.fetch(); // Response lost after the real deletion.
      await route.abort();
    },{times:1});
    await page.click('#btn-bulk-delete');
    await page.click('#vsa-dialog-confirm');
    await feedback('Could not confirm');
    assert.deepEqual(await read(),[]);
    assert.equal(await page.locator('.directory-card').count(),0);
    assert.equal(calls.length,7);
    assert.deepEqual(errors,[]);
    console.log('PASS suspend label, no automatic retry after lost delete reply and authoritative empty directory');
  } finally {
    await browser?.close();
    if (pg) await pg.end();
    await f.stop();
  }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
