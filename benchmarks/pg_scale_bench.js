// Synthetic measurements on temporary tables in an explicit local test fixture only.
const fs = require('fs');
const path = require('path');
const { performance } = require('perf_hooks');

const ROOT = path.resolve(__dirname, '..');
const { Pool } = require(path.join(ROOT, 'node_modules', 'pg'));

function median(arr) {
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return Number((s.length % 2 === 0 ? (s[m - 1] + s[m]) / 2 : s[m]).toFixed(2));
}

async function main() {
  if (process.env.NODE_ENV !== 'test' || process.env.VSA_TEST_MODE !== '1' || !process.env.TEST_DATABASE_URL) {
    throw Error('A disposable loopback TEST_DATABASE_URL is required.');
  }
  const {url}=require('../lib/security').resolveDatabaseUrlForRuntime();
  const pool = new Pool({ connectionString:url, max:1 });
  const schemaName='pg_temp';
  const client=await pool.connect();
  try {
    const pgVer=(await client.query('SHOW server_version')).rows[0].server_version;
    console.log('PostgreSQL fixture version',pgVer);
    await client.query(`
      BEGIN;
      CREATE TEMP TABLE employees (LIKE public.employees INCLUDING CONSTRAINTS INCLUDING INDEXES);
      CREATE TEMP TABLE employee_addresses (
        id INTEGER PRIMARY KEY,
        employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
        address_type TEXT NOT NULL,
        address_line TEXT,
        district TEXT,
        state TEXT,
        pincode TEXT,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX idx_p12_addr_emp ON employee_addresses (employee_id);
      CREATE TEMP TABLE id_cards (
        id INTEGER PRIMARY KEY,
        card_uid TEXT NOT NULL,
        employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
        card_number INT NOT NULL,
        qr_token TEXT NOT NULL,
        qr_token_hash TEXT NOT NULL,
        status TEXT NOT NULL,
        issued_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        expires_at TIMESTAMP
      );
      CREATE INDEX idx_p12_cards_emp_num ON id_cards (employee_id, card_number DESC);
      CREATE INDEX idx_p12_cards_token_hash ON id_cards (qr_token_hash);
      COMMIT;
    `);

    const tiers = [100, 500, 1000, 2000, 5000, 10000];
    const results = [];
    let currentInserted = 0;

    for (const targetCount of tiers) {
      // Top up synthetic rows strictly in schemaName using generate_series (zero PII, zero public table access)
      if (targetCount > currentInserted) {
        const startIdx = currentInserted + 1;
        await client.query('BEGIN');
        await client.query(`SET LOCAL search_path TO pg_temp, pg_catalog`);
        await client.query(
          `INSERT INTO employees (id, employee_code, full_name, father_or_guardian_name, department, designation, mobile_normalized, work_location, status, canonical_status, is_archived, duplicate_flag, duplicate_match_ids, record_version, secure_token, created_at, updated_at, data)
           SELECT
             'P12-' || LPAD(g::text, 5, '0'),
             'P12-' || LPAD(g::text, 5, '0'),
             'Bench Guard ' || LPAD(g::text, 5, '0'),
             'Guardian ' || g,
             (ARRAY['SKIMS','IUST','NIFT','AIIMS','Airport'])[1 + (g % 5)],
             CASE WHEN g % 5 = 0 THEN 'Security Supervisor' ELSE 'Security Guard' END,
             '9850' || LPAD(g::text, 6, '0'),
             'Gate ' || (1 + (g % 4)),
             'Active',
             'ACTIVE',
             FALSE,
             FALSE,
             '[]'::jsonb,
             1,
             'tok-pg-' || g,
             NOW(),
             NOW(),
             jsonb_build_object(
               'id', 'P12-' || LPAD(g::text, 5, '0'),
               'name', 'Bench Guard ' || LPAD(g::text, 5, '0'),
               'department', (ARRAY['SKIMS','IUST','NIFT','AIIMS','Airport'])[1 + (g % 5)],
               'designation', CASE WHEN g % 5 = 0 THEN 'Security Supervisor' ELSE 'Security Guard' END,
               'district', (ARRAY['Srinagar','Budgam','Pulwama','Anantnag','Baramulla'])[1 + (g % 5)],
               'state', 'Jammu & Kashmir',
               'status', 'Active',
               'mobile', '9850' || LPAD(g::text, 6, '0')
             )
           FROM generate_series($1::int, $2::int) AS g`,
          [startIdx, targetCount]
        );
        await client.query(
          `INSERT INTO employee_addresses (id, employee_id, address_type, address_line, district, state, pincode)
           SELECT g, 'P12-' || LPAD(g::text, 5, '0'), 'current', 'Sector ' || g, 'Srinagar', 'Jammu & Kashmir', '190001'
           FROM generate_series($1::int, $2::int) AS g`,
          [startIdx, targetCount]
        );
        await client.query(
          `INSERT INTO id_cards (id, card_uid, employee_id, card_number, qr_token, qr_token_hash, status)
           SELECT g, 'CARD-P12-' || LPAD(g::text, 5, '0') || '-01', 'P12-' || LPAD(g::text, 5, '0'), 1, 'tok-pg-' || g, md5('tok-pg-' || g), 'ACTIVE'
           FROM generate_series($1::int, $2::int) AS g`,
          [startIdx, targetCount]
        );
        await client.query('COMMIT');

        await client.query(`ANALYZE ${schemaName}.employees`);
        await client.query(`ANALYZE ${schemaName}.employee_addresses`);
        await client.query(`ANALYZE ${schemaName}.id_cards`);
        currentInserted = targetCount;
      }

      const measureSql = async (sql, params = [], runs = 5) => {
        const times = [];
        for (let r = 0; r < runs; r++) {
          const t0 = performance.now();
          await client.query('BEGIN TRANSACTION READ ONLY');
          await client.query(`SET LOCAL search_path TO pg_temp, pg_catalog`);
          await client.query(sql, params);
          await client.query('COMMIT');
          times.push(performance.now() - t0);
        }
        return median(times);
      };

      const targetId = `P12-${String(Math.floor(targetCount * 0.75)).padStart(5, '0')}`;
      const ftsListMs = await measureSql(
        `SELECT data FROM employees WHERE to_tsvector('simple', COALESCE(id,'') || ' ' || COALESCE(full_name,'') || ' ' || COALESCE(father_or_guardian_name,'') || ' ' || COALESCE(designation,'') || ' ' || COALESCE(department,'') || ' ' || COALESCE(mobile_normalized,'') || ' ' || COALESCE(work_location,'')) @@ plainto_tsquery('simple', $1) ORDER BY id ASC LIMIT 24`,
        [targetId]
      );
      const keysetMs = await measureSql(
        `SELECT data FROM employees WHERE id > $1 ORDER BY id ASC LIMIT 24`,
        [`P12-${String(Math.floor(targetCount * 0.5)).padStart(5, '0')}`]
      );
      const profileMs = await measureSql(
        `SELECT e.data, c.card_uid, c.status, a.district FROM employees e LEFT JOIN id_cards c ON c.employee_id = e.id LEFT JOIN employee_addresses a ON a.employee_id = e.id WHERE e.id = $1`,
        [targetId]
      );
      const qrVerifyMs = await measureSql(
        `SELECT e.id, e.status, c.card_uid, c.status AS card_status FROM employees e JOIN id_cards c ON c.employee_id = e.id WHERE e.id = $1 AND c.qr_token_hash = md5($2)`,
        [targetId, `tok-pg-${Math.floor(targetCount * 0.75)}`]
      );
      const analyticsGroupMs = await measureSql(
        `SELECT department, COUNT(*)::int AS total, COUNT(*) FILTER (WHERE status = 'Active')::int AS active FROM employees GROUP BY department`
      );

      let explain10k = null;
      if (targetCount === 10000) {
        const runExplain = async (sql, params = [], writeMode = false) => {
          await client.query(writeMode ? 'BEGIN' : 'BEGIN TRANSACTION READ ONLY');
          await client.query(`SET LOCAL search_path TO pg_temp, pg_catalog`);
          const ex = await client.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${sql}`, params);
          await client.query(writeMode ? 'ROLLBACK' : 'COMMIT');
          const p = ex.rows[0]?.['QUERY PLAN']?.[0];
          return {
            executionTimeMs: Number((p?.['Execution Time'] || 0).toFixed(3)),
            planningTimeMs: Number((p?.['Planning Time'] || 0).toFixed(3)),
            nodeType: p?.Plan?.['Node Type'] || null
          };
        };

        explain10k = {
          ftsSearch: await runExplain(
            `SELECT data FROM employees WHERE to_tsvector('simple', COALESCE(id,'') || ' ' || COALESCE(full_name,'') || ' ' || COALESCE(father_or_guardian_name,'') || ' ' || COALESCE(designation,'') || ' ' || COALESCE(department,'') || ' ' || COALESCE(mobile_normalized,'') || ' ' || COALESCE(work_location,'')) @@ plainto_tsquery('simple', $1) ORDER BY id ASC LIMIT 24`,
            [targetId]
          ),
          keysetPage: await runExplain(
            `SELECT data FROM employees WHERE id > $1 ORDER BY id ASC LIMIT 24`,
            ['P12-05000']
          ),
          profileJoin: await runExplain(
            `SELECT e.data, c.card_uid, c.status, a.district FROM employees e LEFT JOIN id_cards c ON c.employee_id = e.id LEFT JOIN employee_addresses a ON a.employee_id = e.id WHERE e.id = $1`,
            [targetId]
          ),
          qrVerify: await runExplain(
            `SELECT e.id, e.status, c.card_uid, c.status AS card_status FROM employees e JOIN id_cards c ON c.employee_id = e.id WHERE e.id = $1 AND c.qr_token_hash = md5($2)`,
            [targetId, `tok-pg-${Math.floor(targetCount * 0.75)}`]
          ),
          analyticsGroup: await runExplain(
            `SELECT department, COUNT(*)::int AS total, COUNT(*) FILTER (WHERE status = 'Active')::int AS active FROM employees GROUP BY department`
          ),
          singleInsert: await runExplain(
            `INSERT INTO employees (id, employee_code, full_name, department, designation, status, canonical_status, is_archived, duplicate_flag, duplicate_match_ids, record_version, secure_token, data) VALUES ('P12-99999', 'P12-99999', 'Temp Insert Guard', 'SKIMS', 'Security Guard', 'Active', 'ACTIVE', FALSE, FALSE, '[]'::jsonb, 1, 'tok-temp-99999', '{}'::jsonb)`,
            [],
            true
          )
        };
      }

      const row = { targetCount, ftsSearchMs: ftsListMs, keysetPageMs: keysetMs, profileJoinMs: profileMs, qrVerifyMs, analyticsGroupMs, ...(explain10k ? { explain10k } : {}) };
      results.push(row);
      console.log(`  [PG ${String(targetCount).padStart(5, ' ')} rows] fts=${ftsListMs}ms keyset=${keysetMs}ms profile=${profileMs}ms qr=${qrVerifyMs}ms analytics=${analyticsGroupMs}ms`);
    }

    if (process.env.PHASE12_PG_OUT_JSON) {
      fs.writeFileSync(path.resolve(process.env.PHASE12_PG_OUT_JSON), JSON.stringify({ pgVersion: pgVer, results }, null, 2));
    }
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release(true);
    await pool.end();
  }
}
main().catch((err)=>{ console.error('Local benchmark stopped.',err.message);process.exitCode=1; });
