'use strict';
// Run through safe_test_runner or against a new empty loopback fixture per README.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { Client } = require('pg');
const { startIsolatedServer, loginApi } = require('./lib/testEnv');
const { resolveDatabaseUrlForRuntime } = require('../lib/security');

async function run() {
  assert.equal(process.env.VSA_TEST_MODE, '1');
  assert.ok(!process.env.DATABASE_URL);
  const { url } = resolveDatabaseUrlForRuntime();
  if (url) assert.equal(process.env.VSA_EMPTY_FIXTURE, '1');
  const fixture = await startIsolatedServer({ port: 4466 });
  const { users, passes, baseUrl, dbPath } = fixture;
  const pg = url ? new Client(url) : null;
  const read = () => JSON.parse(fs.readFileSync(dbPath));
  try {
    if (pg) {
      await pg.connect();
      for (const u of users) {
        await pg.query('INSERT INTO users (email,password,data) VALUES ($1,$2,$3)',
          [u.email, u.password, { role: u.role, name: u.name, active: true }]);
      }
    }
    const staff = await loginApi(baseUrl, users[2].email, passes.hr);
    const get = async path => {
      const response = await fetch(baseUrl + '/api/' + path, { headers: staff.headers });
      assert.equal(response.status, 200, path);
      return response.json();
    };
    const create = async (name, status, joiningDate = '2026-01-01') => {
      const response = await fetch(baseUrl + '/api/employees', {
        method: 'POST', headers: staff.headers,
        body: JSON.stringify({ name, status, joiningDate, department: 'Test', designation: 'Guard' })
      });
      assert.equal(response.status, 201);
      return (await response.json()).id;
    };
    const waiting = await create('Waiting Example', 'Pending');
    await create('Verification Example', 'Pending Verification');
    const soon = await create('Renewal Example', 'Active');
    const renewed = await create('Renewed Example', 'Active', '2015-01-01');
    await create('Inactive Example', 'Inactive', '2015-01-01');
    const dates = [[soon, 7], [renewed, 120]];
    for (const [id, days] of dates) {
      const expiry = new Date(Date.now() + days * 86400000).toISOString();
      if (pg) {
        await pg.query("UPDATE id_cards SET status='ACTIVE', expires_at=$1 WHERE employee_id=$2", [expiry, id]);
      } else {
        const db = read();
        const card = db.id_cards.find(c => c.employeeId === id);
        Object.assign(card, { status: 'ACTIVE', expiresAt: expiry });
        fs.writeFileSync(dbPath, JSON.stringify(db));
      }
    }
    const { kpis, cards } = await get('analytics/overview');
    assert.equal(kpis.pendingEmployees, 1);
    assert.equal(kpis.expiredOrExpiring, 1);
    assert.equal(cards.expiringSoonCards, 1);
    const list = await get('employees?fields=summary&page=1&limit=10&status=Active&cardStatus=expiring');
    assert.equal(list.total, kpis.expiredOrExpiring);
    assert.deepEqual(list.employees.map(e => e.id), [soon]);
    assert.equal(list.employees[0].cardStatus, 'EXPIRING_SOON');
    const active = await get('employees?fields=summary&page=1&limit=10&status=Active');
    assert.equal(active.employees.find(e => e.id === renewed).cardStatus, 'VALID');
    console.log('PASS pending count, issued expiry, renewed card and active-only drill-down');
    if (process.env.OMEGA_BROWSER === '1') {
      const browser = await require('playwright').chromium.launch({ executablePath: process.env.CHROME_PATH });
      try {
        const page = await browser.newPage({ serviceWorkers: 'block' });
        page.setDefaultTimeout(6000);
        await page.goto(baseUrl + '/login.html');
        await page.fill('#email', users[0].email);
        await page.fill('#password', passes.superAdmin);
        await page.click('#login-form button[type=submit]');
        await page.waitForSelector('#view-dashboard');
        await page.click('#btn-header-inbox');
        await page.waitForSelector(`.btn-inbox-approve[data-id="${waiting}"]`);
        assert.equal(await page.locator('.btn-inbox-approve').count(), 1);
        await page.click('#btn-close-inbox-modal');
        await page.click('#stat-card-expirations');
        await page.waitForSelector('#view-employees');
        assert.equal(await page.inputValue('#emp-filter-status'), 'Active');
        assert.equal(await page.inputValue('#emp-filter-card-status'), 'expiring');
        await page.waitForFunction(id => {
          const rows = document.querySelectorAll('#employees-list-tbody tr, #employees-card-grid .directory-card');
          return rows.length === 1 && rows[0].textContent.includes(id);
        }, soon);
        console.log('PASS Chromium inbox and expiration drill-down from fresh dashboard');
      } finally {
        await browser.close();
      }
    }
  } finally {
    if (pg) await pg.end();
    await fixture.stop();
  }
}

run().catch(err => { console.error(err); process.exitCode = 1; });
