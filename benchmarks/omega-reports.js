'use strict';
// Use the isolated loopback settings and an empty database from docs/omega/DATABASE.md.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { Pool } = require('pg');
const { resolveDatabaseUrlForRuntime } = require('../lib/security');
const reports = require('../lib/employeeReports');
const migrator = require('../lib/migrator');
const fixtureBase = require('../tests/lib/fixtureBase');

async function run() {
  const {url,mode} = resolveDatabaseUrlForRuntime();
  assert.equal(mode,'test_postgres');
  assert.ok(!process.env.DATABASE_URL && process.env.VSA_EMPTY_FIXTURE === '1' && global.gc);
  const pool = new Pool({connectionString:url,max:1});
  try {
    await fixtureBase(pool);
    await migrator.migrateUp(pool);
    await pool.query(`INSERT INTO employees (id, data)
      SELECT 'VSA-' || i, jsonb_build_object('id','VSA-' || i,'name','Fixture ' || i, 'department','North',
        'designation','Guard','mobile','0000001234','status','Active','category','Synthetic')
      FROM generate_series(10001,60000) i`);
    const ctx = {usePostgres:true,pool};
    const filters = {type:'master', department:'North',page:1};
    const results=[];
    let hash;
    for (let round=0;round<6;round++) {
      global.gc();
      const heap = process.memoryUsage().heapUsed;
      const start = performance.now();
      const report = await reports.employeeReport(ctx,filters,true,true);
      const csv = report.csv ?? reports.reportCsv(report);
      const elapsed = performance.now()-start;
      const delta = process.memoryUsage().heapUsed-heap;
      const bytes = Buffer.from(csv);
      const digest = createHash('sha256').update(bytes).digest('hex');
      if (hash) assert.equal(digest,hash);
      hash = digest;
      const text = bytes.toString();
      assert.equal(text.split('\r\n').length,50002);
      assert.ok(text.includes('"50000","VSA-60000"') && text.includes('XXXXXX1234') && !text.includes('0000001234'));
      if (round) results.push({ms:+elapsed.toFixed(1),heapMiB:+(delta/1048576).toFixed(2),bytes:bytes.length});
    }
    console.log('PASS 50,000 masked rows',hash,results);
  } finally {await pool.end();}
}
run().catch(e=>{console.error(e.message);process.exitCode=1;});
