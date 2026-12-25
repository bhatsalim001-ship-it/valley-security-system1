'use strict';
// Synthetic JSON or a fresh isolated PostgreSQL store with VSA_EMPTY_FIXTURE=1.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { Client } = require('pg');
const { chromium } = require('playwright');
const { startIsolatedServer, loginApi } = require('./lib/testEnv');
const { resolveDatabaseUrlForRuntime } = require('../lib/security');

async function run() {
  assert.equal(process.env.VSA_TEST_MODE,'1');
  assert.ok(!process.env.DATABASE_URL);
  const { url } = resolveDatabaseUrlForRuntime();
  if (url) assert.equal(process.env.VSA_EMPTY_FIXTURE,'1');
  const pg = url ? new Client(url) : null;
  const fixture = await startIsolatedServer({ port: 4479 });
  const { baseUrl, dbPath, users, passes } = fixture;
  let browser;
  try {
    if (pg) {
      await pg.connect();
      for (const u of users) await pg.query('INSERT INTO users (email,password,data) VALUES ($1,$2,$3)',
        [u.email, u.password, { name: u.name, role: u.role, active: true }]);
    }
    const admin = await loginApi(baseUrl, users[0].email, passes.superAdmin);
    async function create(name, status) {
      const response = await fetch(baseUrl + '/api/employees', {
        method: 'POST', headers: admin.headers, body: JSON.stringify({
          name, status, department: 'Synthetic Department', designation: 'Guard', joiningDate: '2026-01-02'
        })
      });
      assert.equal(response.status, 201);
      return (await response.json()).id;
    }
    async function patchFixture(id, change) {
      if (pg) {
        const emp = (await pg.query('SELECT data FROM employees WHERE id=$1', [id])).rows[0].data;
        Object.assign(emp, change);
        await pg.query('UPDATE employees SET data=$2, status=$3, is_archived=$4, canonical_status=$5 WHERE id=$1',
          [id, emp, emp.status, !!emp.isArchived, emp.canonicalStatus]);
      } else {
        const db = JSON.parse(fs.readFileSync(dbPath));
        Object.assign(db.employees.find(row => row.id === id), change);
        fs.writeFileSync(dbPath, JSON.stringify(db));
      }
    }
    const pending = await create('Pending Example', 'Pending');
    await patchFixture(await create('Archived Example','Pending'), { isArchived: true });
    await patchFixture(await create('Conflicting Example','Pending'), { canonicalStatus: 'REJECTED' });
    await create('Incomplete Example', 'Pending Verification');
    const active = await create('Active Example', 'Active');
    const overview = await (await fetch(baseUrl + '/api/analytics/overview', { headers: admin.headers })).json();
    assert.equal(overview.kpis.totalEmployees, 5);
    assert.equal(overview.kpis.pendingEmployees, 1);
    console.log('PASS only the actionable, unarchived submission counts toward pending review');

    browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
    for (const [i, password, edit, cards, remove] of [
      [4, passes.viewer, false, false, false], [2, passes.hr, true, false, false],
      [1, passes.admin, true, true, true], [0, passes.superAdmin, true, true, true],
      [3, passes.op, false, true, false]
    ]) {
      const page = await browser.newPage({ serviceWorkers:'block', viewport:{ width:1440, height:900 } });
      page.setDefaultTimeout(10000);
      const errors = [];
      page.on('pageerror', error => errors.push(error.name));
      await page.goto(baseUrl + '/login.html');
      await page.fill('#email', users[i].email);
      await page.fill('#password', password);
      await page.press('#password', 'Enter');
      await page.waitForSelector('#view-dashboard[data-state=ready]');
      assert.equal(await page.isVisible('#qa-register-new'), edit);
      assert.equal(await page.isVisible('#qa-export-csv'), edit);
      assert.equal(await page.locator('.btn-recent-edit').count(), edit ? 5 : 0);
      assert.equal(await page.locator('.btn-recent-card').count(), cards ? 1 : 0);
      assert.equal(await page.innerText('#review-submissions'), edit ? 'Review submissions' : 'View submissions');
      await page.click('#review-submissions');
      await page.waitForSelector('.btn-inbox-view');
      assert.equal(await page.locator('.btn-inbox-view').count(), 1);
      assert.equal(await page.locator('.btn-inbox-view').getAttribute('data-id'), pending);
      assert.equal(await page.locator('.btn-inbox-approve').count(), edit ? 1 : 0);
      await page.click('#btn-close-inbox-modal');
      await page.click('#stat-card-total');
      await page.waitForSelector('.btn-profile-emp');
      const shown = selector => page.locator(selector + ':visible').count();
      assert.equal(await shown('.btn-edit-emp'), edit ? 5 : 0);
      assert.equal(await shown('.btn-delete-emp'), remove ? 5 : 0);
      assert.equal(await shown('.btn-generate-card-img'), cards ? 1 : 0);
      if (i === 3) {
        await page.goBack();
        await page.waitForSelector('#view-dashboard[data-state=ready]');
        const done = page.waitForEvent('download');
        await page.click('.btn-recent-card');
        const file = await done;
        assert.ok(file.suggestedFilename().endsWith(active + '.png'));
        assert.ok(fs.statSync(await file.path()).size > 1000);
        await file.delete();
        await patchFixture(active, { status:'Suspended', canonicalStatus:'SUSPENDED' });
        const notice = await page.evaluate(async id => {
          const messages = [];
          window.alert = message => messages.push(message);
          await downloadIndividualCardImage(id);
          return messages;
        }, active);
        assert.match(notice[0], /no longer eligible/);
        console.log('PASS fresh operator PNG and stale shortcut rejected after suspension');
      }
      assert.deepEqual(errors, []);
      await page.close();
      console.log('PASS dashboard, inbox and directory actions for ' + users[i].role);
    }
  } finally {
    await browser?.close();
    if (pg) await pg.end();
    await fixture.stop();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
