'use strict';
// Run directly with the empty loopback fixture settings in README.
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const migrator = require('../lib/migrator');
const { resolveDatabaseUrlForRuntime } = require('../lib/security');
const fixtureBase = require('./lib/fixtureBase');

async function run() {
  assert.equal(process.env.VSA_TEST_MODE, '1');
  assert.equal(process.env.VSA_EMPTY_FIXTURE, '1');
  assert.ok(!process.env.DATABASE_URL);
  const { url, mode } = resolveDatabaseUrlForRuntime();
  assert.equal(mode, 'test_postgres');
  const pool = new Pool({ connectionString: url, max: 3 });
  try {
    await fixtureBase(pool);
    const status = await migrator.getMigrationStatus(pool);
    const versions = status.migrations.map(m => m.version);
    assert.deepEqual(versions.slice(0, 5), ['001', '002', '003', '004', '005']);
    assert.ok(status.migrations.every(m => !m.applied && m.checksumMatches === null));
    assert.equal((await pool.query("SELECT to_regclass('schema_migrations') AS ledger")).rows[0].ledger, null);
    await assert.rejects(migrator.verifyInstalledRelease(pool, __dirname), /Missing release migrations/);
    const legacy = process.argv.includes('--legacy');
    if (legacy) {
      await pool.query('INSERT INTO employees(id,data) VALUES ($1,$2)', ['VSA-2050', {
        name: 'Sample Person', status: 'Pending', department: 'Example'
      }]);
      await pool.query("INSERT INTO employee_photos(employee_id,photo) VALUES ('VSA-2050','linked'),('VSA-3000','orphan')");
    }
    const runs = await Promise.all([migrator.migrateUp(pool), migrator.migrateUp(pool)]);
    assert.deepEqual(runs.flatMap(r => r.applied), versions);
    assert.deepEqual(runs.flatMap(r => r.skipped), versions);
    assert.deepEqual((await migrator.migrateUp(pool)).skipped, versions);
    await migrator.verifyInstalledRelease(pool);
    await pool.query("INSERT INTO schema_migrations(version,name,checksum) VALUES ('9999','synthetic','future')");
    await assert.rejects(migrator.verifyInstalledRelease(pool), /Unknown migration/);
    await pool.query("DELETE FROM schema_migrations WHERE version='9999'");
    const after = await migrator.getMigrationStatus(pool);
    assert.ok(after.migrations.every(m => m.applied && m.checksumMatches));
    assert.equal((await pool.query("SELECT to_regclass('idx_deployment_projects_slug') AS redundant")).rows[0].redundant, null);
    await assert.rejects(migrator.migrateDown(pool, versions[0]), /latest applied/);
    // Corrupt only the synthetic ledger and verify neither direction accepts it.
    const last = versions.at(-1);
    const checksum = migrator.discoverMigrations().at(-1).checksum;
    await pool.query("UPDATE schema_migrations SET checksum='fixture' WHERE version=$1", [last]);
    assert.equal((await migrator.getMigrationStatus(pool)).migrations.at(-1).checksumMatches, false);
    await assert.rejects(migrator.verifyInstalledRelease(pool), /checksum mismatch/);
    await assert.rejects(migrator.migrateUp(pool), /checksum mismatch/);
    await assert.rejects(migrator.migrateDown(pool, last), /checksum mismatch/);
    await pool.query('UPDATE schema_migrations SET checksum=$1 WHERE version=$2', [checksum, last]);
    assert.deepEqual((await migrator.migrateUp(pool)).skipped, versions);
    if (legacy) {
      const row = (await pool.query("SELECT full_name, canonical_status FROM employees WHERE id='VSA-2050'")).rows[0];
      assert.deepEqual(row, { full_name: 'Sample Person', canonical_status: 'PENDING' });
      assert.deepEqual((await pool.query('SELECT photo FROM employee_photos')).rows, [{ photo: 'linked' }]);
      assert.deepEqual((await pool.query('SELECT photo FROM orphaned_employee_photos_archive')).rows, [{ photo: 'orphan' }]);
      assert.ok(Number((await pool.query("SELECT nextval('employee_code_seq') AS id")).rows[0].id) > 3000);
    }
    console.log('PASS', legacy ? 'legacy and orphan retention' : 'fresh base', 'read-only status, concurrent install, repeat and ledger');
  } finally {
    await pool.end();
  }
}

run().catch(error => { console.error(error.message); process.exitCode = 1; });
