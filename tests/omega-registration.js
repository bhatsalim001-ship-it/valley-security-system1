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
  const fixture = await startIsolatedServer({ port: 4467 });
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
    const createProject = async name => {
      const response = await fetch(baseUrl + '/api/deployment-projects', {
        method: 'POST', headers: staff.headers, body: JSON.stringify({ name, location: 'Test', department: 'Test' })
      });
      assert.equal(response.status, 201);
      return (await response.json()).project;
    };
    const first = await createProject('First location');
    const second = await createProject('Second location');
    if (process.env.OMEGA_BROWSER === '1') {
      const browser = await require('playwright').chromium.launch({ executablePath: process.env.CHROME_PATH });
      try {
        const page = await browser.newPage({ serviceWorkers: 'block' });
        page.setDefaultTimeout(5000);
        let release;
        const delayed = new Promise(resolve => { release = resolve; });
        await page.route('**/api/public/project-info/**', async route => {
          await delayed;
          await route.fulfill({ status: 404, json: {} });
        });
        await page.goto(baseUrl + '/register.html?project=missing');
        await page.evaluate(() => document.querySelector('#registration-form')
          .dispatchEvent(new Event('submit', { cancelable: true })));
        assert.equal(await page.getByText(/project could not be loaded/).count(), 0);
        release();
        await page.getByText(/project could not be loaded/).waitFor();
        console.log('PASS slow unavailable invitation cannot turn into general onboarding');
      } finally {
        await browser.close();
      }
    }
    const submit = (changes = {}) => fetch(baseUrl + '/api/public/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Example Person', mobile: '9000000001',
        deploymentProjectId: first.id, deploymentProjectSlug: first.slug, ...changes })
    });
    assert.equal((await submit({ deploymentProjectSlug: second.slug })).status, 400);
    assert.equal((await submit({ deploymentProjectId: '' })).status, 400);
    if (pg) {
      await pg.query("ALTER TABLE audit_logs ADD CONSTRAINT refuse_intake CHECK (action <> 'PUBLIC_REGISTER_CREATED') NOT VALID");
      assert.equal((await submit()).status, 500);
      for (const table of ['employees', 'id_cards', 'employee_status_history', 'employee_audit_logs']) {
        assert.equal((await pg.query('SELECT * FROM ' + table)).rowCount, 0);
      }
      await pg.query('ALTER TABLE audit_logs DROP CONSTRAINT refuse_intake');
    } else {
      const { saveLocalIntake } = require('../lib/localIntake');
      let photos = {}, writes = 0;
      const store = {
        journalPath: dbPath + ".intake", readLocalDb: read, readPhotosDb: () => photos, writePhotosDb: value => { photos = value; },
        writeLocalDb: () => { writes++; throw Error('Write rejected'); }
      };
      await assert.rejects(saveLocalIntake(store, { id: 'Example' }, 'fixture', async () => {}), /Write rejected/);
      assert.deepEqual(photos, {});
      assert.equal(writes, 1);
      assert.equal(read().employees.length, 0);
    }
    const attempts = await Promise.all([submit(), submit()]);
    assert.deepEqual(attempts.map(r => r.status).sort(), [200, 409]);
    assert.equal((await submit()).status, 409);
    const rows = pg ? (await pg.query('SELECT data FROM employees')).rows.map(row => row.data) : read().employees;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].deployment_project_id, first.id);
    assert.equal(rows[0].status, 'Pending');
    assert.equal(pg ? (await pg.query('SELECT id FROM id_cards')).rowCount : read().id_cards.length, 1);
    console.log('PASS project binding, refusal rollback, concurrent submission, repeat and single card');
  } finally {
    if (pg) await pg.end();
    await fixture.stop();
  }
}

run().catch(err => { console.error(err); process.exitCode = 1; });
