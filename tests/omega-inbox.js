'use strict';
// Use the safe runner for JSON, or the same empty, loopback-only fixture as omega-status.
// OMEGA_BROWSER=1 adds a real browser decision, an interrupted response and a retry.
const assert = require('node:assert/strict');
const { Client } = require('pg');
const { startIsolatedServer, loginApi } = require('./lib/testEnv');
const { resolveDatabaseUrlForRuntime } = require('../lib/security');

async function run() {
  assert.equal(process.env.VSA_TEST_MODE, '1');
  assert.ok(!process.env.DATABASE_URL);
  const { url } = resolveDatabaseUrlForRuntime();
  if (url) assert.equal(process.env.VSA_EMPTY_FIXTURE, '1');
  const pg = url ? new Client(url) : null;
  const fixture = await startIsolatedServer({port:4471});
  const {baseUrl, users, passes} = fixture;
  try {
    if (pg) {
      await pg.connect();
      for (const u of users) await pg.query('INSERT INTO users (email,password,data) VALUES ($1,$2,$3)',
        [u.email,u.password,{role:u.role,name:u.name,active:true}]);
    }
    const hr = await loginApi(baseUrl,users[2].email,passes.hr);
    const viewer = await loginApi(baseUrl,users[4].email,passes.viewer);
    const admin = await loginApi(baseUrl,users[0].email,passes.superAdmin);
    const api = (path, data, session = hr) => fetch(baseUrl + '/api/employees' + path, {
      method:data ? 'POST' : 'GET', headers:session.headers, body:JSON.stringify(data)
    });
    async function create(name, department = 'North') {
      const response = await api('', {name,department,status:'Pending',designation:'Guard'});
      assert.equal(response.status,201);
      return (await response.json()).id;
    }
    const a = await create('First Example'), b = await create('Second Example');
    const c = await create('Third Example','South');
    const decide = (ids, extra={}, session) => api('/bulk-status',
      {employeeIds:ids,status:'Active',pendingOnly:true,...extra},session);
    const read = async id => (await api('/'+id)).json();
    const remove = id => api('/bulk-delete',{employeeIds:[id],rejectedOnly:true},admin);
    assert.equal((await decide([a],{},viewer)).status,403);
    for (const invalid of [{pendingOnly:false},{pendingDepartment:''},{status:'Inactive'},
      {status:'Rejected'},{rejectionReason:'Wrong action'},{pendingProjectId:'fixture'}]) {
      assert.equal((await decide([a],invalid)).status,400);
    }
    assert.equal((await decide([a,c],{pendingDepartment:'North'})).status,409);
    assert.equal((await decide([a,'VSA-NOT-FOUND'])).status,409);
    assert.equal((await remove(a)).status,409);
    assert.equal((await read(a)).status,'Pending');
    if (pg) {
      await pg.query("ALTER TABLE audit_logs ADD CONSTRAINT fixture_fail CHECK (action <> 'EMPLOYEE_BULK_STATUS') NOT VALID");
      assert.equal((await decide([a,b])).status,500);
      assert.equal((await read(a)).status,'Pending');
      assert.equal((await pg.query("SELECT count(*)::int AS n FROM id_cards WHERE status='PENDING'")).rows[0].n,3);
      assert.equal((await pg.query("SELECT count(*)::int AS n FROM activity_notifications WHERE type='EMPLOYEE_UPDATED'")).rows[0].n,0);
      await pg.query('ALTER TABLE audit_logs DROP CONSTRAINT fixture_fail');
    }
    const overlap = await Promise.all([decide([a,b]),decide([a,b])]);
    assert.deepEqual(overlap.map(r=>r.status).sort(),[200,409]);
    assert.equal((await overlap.find(r=>r.ok).json()).count,2);
    assert.equal((await decide([b,c])).status,409);
    assert.equal((await read(c)).status,'Pending');
    assert.equal((await remove(b)).status,409);
    assert.equal((await read(b)).verificationStatus,'VERIFIED');
    const reason = 'Please replace the photo';
    assert.equal((await decide([c], {status:'Rejected', rejectionReason:reason})).status,200);
    const log = '?status=Rejected&fields=summary&inbox=true';
    const entry = (await (await api(log)).json())[0];
    assert.equal(entry.rejectionReason,reason);
    assert.match(entry.rejectionDate,/^\d{4}-\d{2}-\d{2}$/);
    assert.ok(!(await (await api(log,undefined,viewer)).text()).includes(reason));
    assert.equal((await remove(c)).status,200);
    console.log('PASS role checks, stale or overlapping batches, scope, rejection history and rejected-only removal');

    if (process.env.OMEGA_BROWSER === '1') {
      const first = await create('One Sample'), second = await create('Two Sample');
      const outside = await create('Other Sample','South');
      const browser = await require('playwright').chromium.launch({executablePath:process.env.CHROME_PATH});
      try {
        const page = await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'});
        page.setDefaultTimeout(9000);
        const errors = [];
        page.on('pageerror',e=>errors.push(e.name));
        await page.goto(baseUrl+'/login.html');
        await page.fill('#email',users[2].email);
        await page.fill('#password',passes.hr);
        await page.click('#login-form button[type=submit]');
        await page.waitForSelector('#view-dashboard');
        await page.click('#btn-header-inbox');
        await page.waitForSelector('.btn-inbox-approve');
        await page.selectOption('#inbox-filter-location','North');
        assert.equal(await page.locator('.btn-inbox-approve').count(),2);
        const calls = [];
        let release;
        const wait = new Promise(resolve=>{release=resolve;});
        await page.route('**/api/employees/bulk-status', async route=>{
          calls.push(route.request().postDataJSON());
          if (calls.length === 1) {
            await wait;
            return route.fulfill({status:503,json:{error:'Fixture unavailable'}});
          }
          return route.continue();
        });
        const confirm = () => page.click('#vsa-dialog-confirm');
        await page.click('#btn-approve-all');
        await confirm();
        await page.waitForSelector('#btn-approve-all:disabled');
        assert.equal(await page.locator('.btn-inbox-approve').count(),2);
        assert.equal(await page.locator('.toast-message').filter({hasText:/approved/i}).count(),0);
        release();
        await page.locator('#inbox-feedback').filter({hasText:'Could not confirm'}).waitFor();
        assert.equal((await read(first)).status,'Pending');
        assert.equal(await page.inputValue('#inbox-filter-location'),'North');
        await page.click('#btn-approve-all');
        await confirm();
        await page.locator('#inbox-feedback').filter({hasText:'2 applications approved'}).waitFor();
        assert.equal(calls.length,2);
        assert.deepEqual(calls[1].employeeIds.sort(),[first,second].sort());
        assert.equal((await read(first)).status,'Active');
        assert.equal((await read(outside)).status,'Pending');
        await page.setViewportSize({width:390,height:812});
        await page.selectOption('#inbox-filter-location','South');
        for (const width of [320,390]) {
          await page.setViewportSize({width,height:812});
          assert.equal(await page.evaluate(()=> {
            const wrapper = document.querySelector('#inbox-pending-section .table-responsive');
            const buttons = document.querySelectorAll('#inbox-pending-table-body button');
            return wrapper.scrollWidth <= wrapper.clientWidth + 1 && [...buttons].every(button => {
              const rect = button.getBoundingClientRect();
              return rect.x >= 0 && rect.right <= innerWidth;
            });
          }),true,'Mobile actions fit at ' + width);
        }
        if (process.env.INBOX_CAPTURE) await page.screenshot({path:process.env.INBOX_CAPTURE});
        await page.click('.btn-inbox-view');
        await page.click('#btn-preview-reject');
        await page.fill('#vsa-dialog-input',reason);
        await confirm();
        await page.locator('#inbox-feedback').filter({hasText:'1 application rejected'}).waitFor();
        await page.click('#tab-inbox-rejected');
        await page.getByText(reason,{exact:true}).waitFor();
        assert.equal(await page.locator('.btn-inbox-delete-log').count(),0);
        assert.equal((await read(outside)).rejectionReason,reason);
        assert.deepEqual(errors,[]);
        console.log('PASS browser confirmed writes only, 503 recovery, filtered retry and mobile rejection log');
      } finally { await browser.close(); }
    }
  } finally {
    if (pg) await pg.end();
    await fixture.stop();
  }
}

run().catch(err=>{ console.error(err); process.exitCode=1; });
