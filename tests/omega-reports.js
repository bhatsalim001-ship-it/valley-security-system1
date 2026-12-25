'use strict';
// Use safe_test_runner for JSON, or a new empty loopback PostgreSQL fixture.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { Client } = require('pg');
const { chromium } = require('playwright');
const { startIsolatedServer, loginApi } = require('./lib/testEnv');
const { resolveDatabaseUrlForRuntime } = require('../lib/security');
const { reportCsv, employeeReport } = require('../lib/employeeReports');

async function run() {
  assert.equal(process.env.VSA_TEST_MODE,'1');
  assert.ok(!process.env.DATABASE_URL);
  for (const rollbackFails of [true,false]) {
    const events=[];
    const client = {
      async query(sql) {
        events.push(sql.split(' ')[0]);
        if (sql.startsWith('FETCH')) throw new Error('Interrupted read');
        if (rollbackFails && sql==='ROLLBACK') throw new Error('Connection lost');
      },
      release(discard) { events.push(discard ? 'discard' : 'release'); }
    };
    const ctx = {usePostgres:true,pool:{connect:async()=>client}};
    await assert.rejects(employeeReport(ctx,{type:'master',department:'',page:1},true,false),/Interrupted read/);
    assert.deepEqual(events,['BEGIN','DECLARE','FETCH','ROLLBACK',rollbackFails?'discard':'release']);
  }
  const { url } = resolveDatabaseUrlForRuntime();
  if (url) assert.equal(process.env.VSA_EMPTY_FIXTURE,'1');
  const pg = url ? new Client(url) : null;
  const employees = Array.from({length:103}, (_,i) => ({
    id: 'VSA-' + (9500+i), name: i === 0 ? ' =Example, "One"' : 'Fixture ' + i,
    department: i < 4 ? 'West & East' : 'North', designation:'Guard',
    status: ['Suspended','Inactive','Pending','Active'][i] || 'Active',
    mobile: '0000001234', category:'Synthetic Category', documents:{}, secureToken: 'SYNTHETIC_ONLY'
  }));
  const f = await startIsolatedServer({ port:4480, seedDb:{ employees } });
  const { baseUrl, users, passes } = f;
  let browser;
  try {
    if (pg) {
      await pg.connect();
      for (const user of users) await pg.query('INSERT INTO users (email,password,data) VALUES ($1,$2,$3)',
        [user.email,user.password,{role:user.role,name:user.name,active:true}]);
      await pg.query(`INSERT INTO employees (id, data, status, department)
        SELECT emp->>'id', emp, emp->>'status', emp->>'department' FROM jsonb_array_elements($1::jsonb) emp`,
      [JSON.stringify(employees)]);
    }
    const root = baseUrl + '/api/reports/employees';
    const session = async (i, pass) => (await loginApi(baseUrl,users[i].email,pass)).headers;
    const hr = await session(2,passes.hr);
    const viewer = await session(4,passes.viewer);
    const op = await session(3,passes.op);
    const get = (path, headers = hr) => fetch(root + path, { headers });
    assert.equal((await fetch(root + '/export?type=master')).status, 401);
    for (const headers of [viewer,op]) {
      assert.equal((await get('/export?type=master', headers)).status, 403);
      const masked = await (await get('?type=master',headers)).text();
      assert.match(masked, /XXXXXX1234/);
      assert.doesNotMatch(masked, /Synthetic Category|SYNTHETIC_ONLY|0000001234/);
    }
    for (const query of ['', '?type=other', '?type=master&page=1', '?type=master&department=%20',
      '?type=master&type=active', '?type=master&department=West&department=', '?type=active&dept=North']) {
      assert.equal((await get('/export' + query)).status,400,query);
    }
    assert.equal((await get('?type=master&page=3')).status,409);
    assert.equal((await get('/export?type=inactive&department=North')).status,204);
    assert.equal((await (await get('?type=inactive')).json()).total,2);
    const active = await (await get('?type=active&department=West%20%26%20East')).json();
    assert.deepEqual(active.rows.map(r=>r[1]),['VSA-9503']);
    const report = await (await get('?type=master&page=2')).json();
    assert.equal(report.total,103);
    assert.deepEqual(report.rows.map(r=>r.slice(0,2)),[['101','VSA-9600'],['102','VSA-9601'],['103','VSA-9602']]);
    const csv = await get('/export?type=master');
    assert.match(csv.headers.get('cache-control'),/private.*no-store/);
    assert.match(csv.headers.get('content-type'),/^text\/csv/);
    const text = await csv.text();
    assert.equal(text.split('\r\n').filter(Boolean).length,104);
    assert.ok(text.includes(`"' =Example, ""One"""`));
    assert.doesNotMatch(text,/SYNTHETIC_ONLY|0000001234/);
    assert.match(text,/XXXXXX1234/);
    for (const field of ['+Example','-Example',' =Example','@Example','\tExample','\nExample']) {
      assert.equal(reportCsv({headers:['Test'], rows:[[field]]}), '"Test"\r\n"\'' + field + '"\r\n');
    }
    const action = 'EMPLOYEE_REPORT_EXPORTED';
    const logs = pg ? (await pg.query('SELECT metadata FROM audit_logs WHERE action=$1',[action])).rows
      : JSON.parse(fs.readFileSync(f.dbPath)).audit_logs.filter(r=>r.action===action);
    assert.equal(logs.length,1);
    assert.equal(logs[0].metadata.rowCount,103);
    console.log('PASS permissions, scope, pagination, masking, CSV cells, no-store and one successful export audit');

    browser = await chromium.launch({ executablePath:process.env.CHROME_PATH });
    const page = await browser.newPage({ viewport:{width:1440,height:900}, serviceWorkers:'block' });
    const errors = [], requests = [], downloads = [];
    page.setDefaultTimeout(10000);
    page.on('pageerror',e=>errors.push(e.name));
    page.on('request',r=>{if (r.url().includes('/api/employees?')) requests.push(r.url());});
    page.on('download',d=>downloads.push(d));
    await page.goto(baseUrl+'/login.html');
    await page.fill('#email',users[2].email);
    await page.fill('#password',passes.hr);
    await page.press('#password','Enter');
    await page.waitForSelector('#view-dashboard[data-state=ready]');
    const download = async selector => {
      const next = page.waitForEvent('download');
      await page.click(selector);
      const file = await next;
      const contents = fs.readFileSync(await file.path(),'utf8');
      await file.delete();
      return contents;
    };
    await page.route('**/api/reports/employees/export?*',r=>r.fulfill({status:503}), {times:1});
    await page.click('#qa-export-csv');
    await page.locator('#dashboard-export-status').filter({hasText:'unavailable'}).waitFor();
    assert.equal(downloads.length,0);
    assert.equal(await download('#qa-export-csv'),text);
    await page.click('[data-view=reports]');
    await page.click('.reports-btn-compile');
    await page.locator('#report-status').filter({hasText:'Page 1 of 2'}).waitFor();
    assert.equal(await page.locator('#report-tbody tr').count(),100);
    await page.click('#report-next');
    await page.locator('#report-status').filter({hasText:'Page 2 of 2'}).waitFor();
    assert.equal(await page.locator('#report-tbody tr').count(),3);
    await page.route('**/api/reports/employees?*',r=>r.fulfill({status:503}), {times:1});
    await page.click('#report-prev');
    await page.locator('#report-status').filter({hasText:'Could not load'}).waitFor();
    assert.equal(await page.locator('#report-tbody tr').count(),0);
    assert.equal(await page.isVisible('#report-pagination'),false);
    await page.selectOption('#rep-department','West & East');
    await page.selectOption('#rep-type','active');
    assert.equal(await page.locator('#report-tbody tr').count(),0);
    await page.click('.reports-btn-compile');
    await page.waitForSelector('#report-tbody tr');
    assert.match(await page.innerText('#report-tbody'),/VSA-9503/);
    if (pg) await pg.query("UPDATE employees SET data=jsonb_set(data,'{name}',to_jsonb($1::text)) WHERE id=$2",['Updated Fixture','VSA-9503']);
    else {
      const db = JSON.parse(fs.readFileSync(f.dbPath));
      db.employees[3].name='Updated Fixture';
      fs.writeFileSync(f.dbPath,JSON.stringify(db));
    }
    const filtered = await download('#btn-export-csv');
    assert.match(filtered,/Updated Fixture/);
    assert.doesNotMatch(filtered,/VSA-9502|VSA-9504/);
    assert.equal(filtered.split('\r\n').filter(Boolean).length,2);
    await page.selectOption('#rep-type','inactive');
    await page.selectOption('#rep-department','North');
    await page.click('#btn-export-csv');
    await page.locator('#report-export-status').filter({hasText:'No matching records'}).waitFor();
    assert.equal(downloads.length,2);
    assert.deepEqual(requests, []);
    assert.deepEqual(errors, []);
    console.log('PASS fresh dashboard CSV, 503 retry, two preview pages, changed record, empty export and no selector prefetch');
  } finally {
    await browser?.close();
    if (pg) await pg.end();
    await f.stop();
  }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
