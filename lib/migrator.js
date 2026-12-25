/**
 * Versioned, Idempotent, Transactional SQL Migration Runner (`P2-01`)
 * Tracks applied schema versions and SHA-256 checksums in `schema_migrations`.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const DEFAULT_MIGRATIONS_DIR = path.join(__dirname, '..', 'migrations');
const MIGRATION_LOCK_ID = 8421002;

function sha256(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function discoverMigrations(migrationsDir = DEFAULT_MIGRATIONS_DIR) {
  if (!fs.existsSync(migrationsDir)) return [];
  const files = fs.readdirSync(migrationsDir)
    .filter((f) => /^\d+_.*\.up\.sql$/i.test(f))
    .sort((a, b) => Number(a.split('_')[0]) - Number(b.split('_')[0]));
  const versions = files.map(file => Number(file.split('_')[0]));
  if (!versions.every(Number.isSafeInteger) || new Set(versions).size !== versions.length) {
    throw new Error('Invalid or duplicate migration version');
  }

  return files.map((file) => {
    const version = file.split('_')[0];
    const name = file.replace(/\.up\.sql$/i, '');
    const downFile = `${name}.down.sql`;
    const upPath = path.join(migrationsDir, file);
    const downPath = path.join(migrationsDir, downFile);
    const upSql = fs.readFileSync(upPath, 'utf8');
    const downSql = fs.existsSync(downPath) ? fs.readFileSync(downPath, 'utf8') : null;
    return {
      version,
      name,
      upPath,
      downPath: fs.existsSync(downPath) ? downPath : null,
      checksum: sha256(upSql),
      upSql,
      downSql
    };
  });
}

async function ensureMigrationsTable(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      checksum TEXT NOT NULL,
      applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
}

// The installed history must be an unbroken prefix of this release.
async function checkedLedger(client, migrations) {
  const { rows } = await client.query('SELECT version, name, checksum FROM schema_migrations');
  const installed = new Map(rows.map(row => [row.version, row]));
  for (const migration of migrations.slice(0, rows.length)) {
    const row = installed.get(migration.version);
    if (!row) throw new Error('Unknown or out-of-order migration history');
    if (row.checksum !== migration.checksum) {
      throw new Error('Migration checksum mismatch for version ' + migration.version);
    }
  }
  if (rows.length > migrations.length) throw new Error('Unknown migration history');
  return installed;
}

// Startup must be read-only and exact. A prefix is valid only for migrateUp.
async function verifyInstalledRelease(pool, migrationsDir = DEFAULT_MIGRATIONS_DIR) {
  const expected = discoverMigrations(migrationsDir);
  if (!expected.length) throw new Error('Missing release migrations.');
  const installed = await checkedLedger(pool, expected);
  if (installed.size !== expected.length) throw new Error('Unapplied migrations. Review schema offline.');
}

async function migrateUp(pool, { migrationsDir = DEFAULT_MIGRATIONS_DIR, logger = console } = {}) {
  if (!pool) return { applied: [], skipped: [] };
  const migrations = discoverMigrations(migrationsDir);
  if (migrations.length === 0) return { applied: [], skipped: [] };

  const client = await pool.connect();
  const applied = [];
  const skipped = [];

  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)', [MIGRATION_LOCK_ID]);
    const schemaChk = await client.query('SELECT current_schema() AS cur');
    if (!schemaChk.rows[0]?.cur) {
      await client.query('SET LOCAL search_path TO public');
    }
    await ensureMigrationsTable(client);

    const installed = await checkedLedger(client, migrations);
    for (const mig of migrations) {
      if (installed.has(mig.version)) {
        skipped.push(mig.version);
        continue;
      }

      try {
        await client.query(mig.upSql);
        await client.query(
          'INSERT INTO schema_migrations (version, name, checksum) VALUES ($1, $2, $3)',
          [mig.version, mig.name, mig.checksum]
        );
        applied.push(mig.version);
        logger.log(`✅ Applied SQL migration ${mig.name} (${mig.checksum.slice(0, 12)})`);
      } catch (migErr) {
        throw new Error(`Migration ${mig.name} failed & rolled back cleanly: ${migErr.message}`);
      }
    }

    await client.query('COMMIT');
    return { applied, skipped };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function migrateDown(pool, targetVersion, { migrationsDir = DEFAULT_MIGRATIONS_DIR, logger = console } = {}) {
  if (!pool) throw new Error('Database pool required for rollback');
  const migrations = discoverMigrations(migrationsDir);
  const mig = migrations.find((m) => m.version === String(targetVersion));
  if (!mig) throw new Error(`Unknown migration version: ${targetVersion}`);
  if (!mig.downSql) throw new Error(`Migration ${mig.name} has no reversible .down.sql file`);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)', [MIGRATION_LOCK_ID]);
    await ensureMigrationsTable(client);
    const installed = await checkedLedger(client, migrations);
    if (!installed.has(mig.version)) {
      await client.query('COMMIT');
      return { rolledBack: false, reason: 'Not currently applied' };
    }

    if (migrations[installed.size - 1].version !== mig.version) {
      throw new Error('Only the latest applied migration can be rolled back');
    }
    try {
      await client.query(mig.downSql);
      await client.query('DELETE FROM schema_migrations WHERE version = $1', [mig.version]);
      await client.query('COMMIT');
      logger.log(`↩️ Rolled back SQL migration ${mig.name}`);
      return { rolledBack: true, version: mig.version, name: mig.name };
    } catch (downErr) {
      throw new Error(`Rollback ${mig.name} failed: ${downErr.message}`);
    }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function getMigrationStatus(pool, { migrationsDir = DEFAULT_MIGRATIONS_DIR } = {}) {
  const migrations = discoverMigrations(migrationsDir);
  if (!pool) return { migrations: [], applied: [] };
  const client = await pool.connect();
  try {
    const ledger = await client.query("SELECT to_regclass('schema_migrations') IS NOT NULL AS present");
    const rows = ledger.rows[0].present
      ? (await client.query('SELECT version, name, checksum, applied_at FROM schema_migrations ORDER BY version ASC')).rows
      : [];
    const byVer = new Map(rows.map((r) => [r.version, r]));
    return {
      migrations: migrations.map((m) => ({
        version: m.version,
        name: m.name,
        applied: byVer.has(m.version),
        checksumMatches: byVer.has(m.version) ? byVer.get(m.version).checksum === m.checksum : null,
        appliedAt: byVer.get(m.version)?.applied_at || null,
        hasRollback: Boolean(m.downSql)
      }))
    };
  } finally {
    client.release();
  }
}

module.exports = {
  DEFAULT_MIGRATIONS_DIR,
  discoverMigrations,
  verifyInstalledRelease,
  migrateUp,
  migrateDown,
  getMigrationStatus
};
