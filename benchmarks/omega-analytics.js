'use strict';
// Run directly with a new, empty loopback fixture per docs/omega/DATABASE.md.
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const fixtureBase = require('../tests/lib/fixtureBase');
const { resolveDatabaseUrlForRuntime } = require('../lib/security');
const { getAnalyticsOverview } = require('../lib/analytics');

async function benchmark() {
  assert.equal(process.env.VSA_TEST_MODE, '1');
  const { url, mode } = resolveDatabaseUrlForRuntime();
  assert.equal(mode, 'test_postgres');
  const pool = new Pool({ connectionString: url, max: 4 });
  try {
    await fixtureBase(pool);
    await require('../lib/migrator').migrateUp(pool);
    await pool.query(`INSERT INTO employees(id,data,status,full_name)
      SELECT 'VSA-'||n, jsonb_build_object('id','VSA-'||n,'status','Active','name','Sample '||n),
             'Active','Sample '||n FROM generate_series(1,10000) n`);
    await pool.query(`INSERT INTO id_cards(card_uid,employee_id,qr_token,qr_token_hash,expires_at,status,card_number)
      SELECT 'fixture-'||n||'-'||v, 'VSA-'||n, 'example-'||n||'-'||v, 'fixture-'||n||'-'||v,
        NOW() + CASE WHEN v=1 OR n%10=0 THEN INTERVAL '7 days' ELSE INTERVAL '1 year' END,
        CASE WHEN v=1 THEN 'REPLACED' ELSE 'ACTIVE' END,v
      FROM generate_series(1,10000) n CROSS JOIN generate_series(1,2) v`);
    await pool.query('ANALYZE employees');
    await pool.query('ANALYZE id_cards');
    const durations = [];
    let queries = 0;
    const tracked = { query(...args) { queries++; return pool.query(...args); } };
    for (let i = 0; i < 13; i++) {
      queries = 0;
      const start = performance.now();
      const result = await getAnalyticsOverview({ usePostgres: true, pool: tracked });
      const elapsed = performance.now() - start;
      assert.equal(result.kpis.expiredOrExpiring, 1000);
      assert.equal(result.cards.totalIssued, 20000);
      assert.equal(result.alerts.length, 5);
      for (const alert of result.alerts) assert.match(alert.empId, /0$/);
      if (i >= 2) durations.push(elapsed);
    }
    durations.sort((a,b) => a-b);
    console.log('PASS 10000 employees, 20000 cards, 1000 due, 5 alerts',
      { queries, medianMs: durations[5].toFixed(1), minMs: durations[0].toFixed(1), maxMs: durations[10].toFixed(1) });
  } finally {
    await pool.end();
  }
}

benchmark().catch(err => { console.error(err.message); process.exitCode = 1; });
