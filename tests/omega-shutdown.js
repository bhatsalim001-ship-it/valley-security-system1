'use strict';
const { once } = require('node:events');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { PDFParse } = require('pdf-parse');
const { startIsolatedServer, loginApi } = require('./lib/testEnv');

async function run() {
  assert.equal(process.env.VSA_TEST_MODE, '1');
  assert.ok(!process.env.DATABASE_URL);
  const { url } = require('../lib/security').resolveDatabaseUrlForRuntime();
  if (url) assert.equal(process.env.VSA_EMPTY_FIXTURE, '1');
  const pg = url ? new (require('pg').Client)(url) : null;
  const employees = Array.from({ length: 80 }, (_, i) => ({
    id: 'VSA-' + (1001 + i), name: 'Sample Person ' + i, status: 'Active', department: 'Test',
    secureToken: 'sample-' + i, documents: {}
  }));
  const f = await startIsolatedServer({ port: 4468, seedDb: { employees } });
  try {
    if (pg) {
      await pg.connect();
      const user = f.users[0];
      await pg.query('INSERT INTO users (email,password,data) VALUES ($1,$2,$3)',
        [user.email, user.password, { role: user.role, name: user.name, active: true }]);
      await pg.query("INSERT INTO employees(id,data) SELECT row->>'id',row FROM jsonb_array_elements($1::jsonb) row",
        [JSON.stringify(employees)]);
    }
    const admin = await loginApi(f.baseUrl, f.users[0].email, f.passes.superAdmin);
    const response = await fetch(f.baseUrl + '/api/bulk-jobs', {
      method: 'POST', headers: admin.headers, body: JSON.stringify({
        employeeIds: employees.map(e => e.id), layoutType: '8up', requirePhoto: false
      })
    });
    assert.equal(response.status, 202);
    const { job } = await response.json();
    const read = async () => pg ? (await pg.query(
      'SELECT status, succeeded_items AS "succeededItems", artifact_path AS "artifactPath" FROM bulk_operations WHERE id=$1',
      [job.id])).rows[0] : JSON.parse(fs.readFileSync(f.dbPath)).bulk_operations.find(j => j.id === job.id);
    assert.ok(['QUEUED', 'RUNNING'].includes((await read()).status));
    const exit = once(f.serverProc, 'exit', { signal: AbortSignal.timeout(35000) });
    f.serverProc.kill('SIGTERM');
    assert.deepEqual(await exit, [0, null]);
    const saved = await read();
    assert.equal(saved.status, 'COMPLETED');
    assert.equal(saved.succeededItems, employees.length);
    const pdf = new PDFParse({ data: new Uint8Array(fs.readFileSync(saved.artifactPath)) });
    try {
      assert.equal((await pdf.getInfo()).total, 10);
    } finally {
      await pdf.destroy();
    }
    console.log('PASS SIGTERM during queued work preserves the completed 80-card, 10-page PDF');
  } finally {
    if (pg) await pg.end();
    await f.stop();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
