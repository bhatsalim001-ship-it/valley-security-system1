'use strict';
const security = require('../../lib/security');

// Shared by the isolated server and the real migration rehearsal.
module.exports = async function fixtureBase(pool) {
  const { url } = security.resolveDatabaseUrlForRuntime();
  if (process.env.VSA_TEST_MODE !== '1' || process.env.VSA_EMPTY_FIXTURE !== '1' ||
      !url || process.env.DATABASE_URL) throw Error('Isolated PostgreSQL only.');
  const expected = new URL(url).pathname.slice(1);
  const { rows } = await pool.query('SELECT current_database() AS name, current_schema() AS schema');
  if (rows[0].name !== expected || rows[0].schema !== 'public') throw Error('Unexpected fixture database.');
  const empty = await pool.query("SELECT COUNT(*) AS n FROM pg_tables WHERE schemaname='public'");
  if (Number(empty.rows[0].n) !== 0) throw new Error('Requires a fresh, empty test database.');
  await pool.query(`
    CREATE TABLE IF NOT EXISTS employees (
      id TEXT PRIMARY KEY,
      data JSONB NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS employee_photos (
      employee_id TEXT PRIMARY KEY,
      photo TEXT,
      signature TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS clients (
      id SERIAL PRIMARY KEY,
      name TEXT UNIQUE NOT NULL,
      data JSONB NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS templates (
      id TEXT PRIMARY KEY,
      data JSONB NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS deployment_projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT UNIQUE NOT NULL,
      data JSONB NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      data JSONB,
      is_active BOOLEAN DEFAULT TRUE,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT TRUE`);

  await security.initSecuritySchema(pool);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value JSONB NOT NULL
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS server_errors (
      id SERIAL PRIMARY KEY,
      timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      message TEXT,
      stack TEXT
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS card_renewals (
      id SERIAL PRIMARY KEY,
      employee_id TEXT NOT NULL,
      employee_name TEXT NOT NULL,
      department TEXT,
      renewal_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      validity_years INT NOT NULL,
      fee NUMERIC NOT NULL,
      notes TEXT
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS activity_notifications (
      id SERIAL PRIMARY KEY,
      type TEXT NOT NULL,
      employee_id TEXT NOT NULL,
      employee_name TEXT NOT NULL,
      department TEXT,
      message TEXT NOT NULL,
      is_read BOOLEAN DEFAULT FALSE,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_activity_notifications_created ON activity_notifications (created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_activity_notifications_is_read ON activity_notifications (is_read);
    CREATE INDEX IF NOT EXISTS idx_card_renewals_emp_id ON card_renewals (employee_id);
    CREATE INDEX IF NOT EXISTS idx_employee_photos_updated ON employee_photos (updated_at);
    CREATE INDEX IF NOT EXISTS idx_employees_status ON employees (((data->>'status')));
    CREATE INDEX IF NOT EXISTS idx_employees_dept ON employees (((data->>'department')));
    CREATE INDEX IF NOT EXISTS idx_deployment_projects_slug ON deployment_projects (slug);
    CREATE INDEX IF NOT EXISTS idx_deployment_projects_created ON deployment_projects (created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_employees_project_id ON employees (((data->>'deployment_project_id')));
  `);
};
