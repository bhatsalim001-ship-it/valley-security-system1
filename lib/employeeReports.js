'use strict';

const { maskLast4 } = require('./security');

const PAGE_SIZE = 100;
const columns = {
  master: ['S.No', 'ID', 'Name', 'Designation', 'Joining Date', 'Department', 'Mobile Number', 'Category', 'Status'],
  active: ['S.No', 'ID', 'Name', 'Designation', 'Joining Date', 'Department', 'Mobile'],
  inactive: ['S.No', 'ID', 'Name', 'Designation', 'Joining Date', 'Mobile', 'Status']
};

// Parse the original parameters so duplicate or misspelled filters never silently widen an export.
function parseReportQuery(url, download) {
  const params = new URLSearchParams(url.slice(url.indexOf('?') + 1));
  const allowed = download ? ['type','department'] : ['type','department','page'];
  for (const key of params.keys()) {
    if (!allowed.includes(key) || params.getAll(key).length !== 1) return null;
  }
  const type = params.get('type');
  const department = params.get('department') || '';
  const page = params.get('page') ?? '1';
  if (!Object.hasOwn(columns, type) || department.length > 512 || /[\x00-\x1f]/.test(department) ||
      (department && !department.trim()) || !/^[1-9]\d{0,7}$/.test(page)) return null;
  return { type, department: department.trim(), page: Number(page) };
}

function project(emp, type, index, sensitive) {
  const fields = [String(index + 1), emp.id, emp.name || emp.fullName, emp.designation, emp.joiningDate];
  const mobile = maskLast4(emp.mobile || '', 'XXXXXX');
  if (type !== 'inactive') fields.push(emp.department || '-');
  fields.push(mobile);
  if (type === 'master') fields.push(sensitive ? emp.category : '');
  if (type !== 'active') fields.push(emp.status || 'Active');
  return fields.map(value => ['string','number'].includes(typeof value) ? String(value) : '');
}

// Keep a single snapshot while bounding the number of decoded PostgreSQL rows.
// Release the connection before audit and network I/O, including on pool size 1.
async function readCsvCursor(pool, sql, params, append) {
  const client = await pool.connect();
  let broken = false;
  try {
    await client.query('BEGIN READ ONLY');
    await client.query('DECLARE employee_report NO SCROLL CURSOR FOR ' + sql, params);
    for (;;) {
      const { rows } = await client.query('FETCH FORWARD 1000 FROM employee_report');
      append(rows);
      if (rows.length < 1000) break;
    }
    await client.query('COMMIT');
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { broken = true; }
    throw error;
  } finally {
    client.release(broken);
  }
}

async function employeeReport(ctx, filters, download, sensitive) {
  const { type, department, page } = filters;
  const offset = download ? 0 : (page - 1) * PAGE_SIZE;
  const statuses = type === 'master' ? null : type === 'active' ? ['Active'] : ['Inactive','Suspended'];
  let employees, total;
  const chunks = [];
  let written = 0;
  function append(rows) {
    const lines = rows.map(emp => csvLine(project(emp, type, written++, sensitive)));
    chunks.push(Buffer.from(lines.join('')));
  }
  if (download) chunks.push(Buffer.from(csvLine(columns[type])));
  if (ctx.usePostgres) {
    // One statement per snapshot. Do not retrieve portraits, credentials or document payloads.
    const sql = `
      SELECT id, COALESCE(NULLIF(data->>'name',''), data->>'fullName', full_name) AS name,
             COALESCE(data->>'designation', designation) AS designation,
             COALESCE(data->>'joiningDate', joining_date) AS "joiningDate",
             COALESCE(data->>'department', department) AS department,
             data->>'mobile' AS mobile, data->>'category' AS category,
             COALESCE(NULLIF(data->>'status',''), status, 'Active') AS status
             ${download ? '' : ', count(*) OVER () AS matches'}
      FROM employees
      WHERE ($1::text = '' OR btrim(COALESCE(data->>'department', department, '')) = $1)
        AND ($2::text[] IS NULL OR COALESCE(NULLIF(data->>'status',''), status, 'Active') = ANY($2))
      ORDER BY id COLLATE "C"`;
    if (download) {
      await readCsvCursor(ctx.pool, sql, [department, statuses], append);
      return { total:written, csv:Buffer.concat(chunks) };
    }
    const result = await ctx.pool.query(sql + ' LIMIT $3 OFFSET $4', [department, statuses, PAGE_SIZE, offset]);
    employees = result.rows;
    total = Number(employees[0]?.matches || 0);
  } else {
    const all = ctx.readLocalDb().employees.filter(emp =>
      (!department || String(emp.department || '').trim() === department) &&
      (!statuses || statuses.includes(emp.status || 'Active')));
    all.sort((a, b) => Buffer.compare(Buffer.from(a.id), Buffer.from(b.id)));
    total = all.length;
    if (download) {
      for (let i = 0; i < total; i += 1000) append(all.slice(i, i + 1000));
      return { total:written, csv:Buffer.concat(chunks) };
    }
    employees = all.slice(offset, offset + PAGE_SIZE);
  }
  if (!employees.length && offset) return null;
  return {
    headers: columns[type],
    rows: employees.map((emp, i) => project(emp, type, offset + i, sensitive)),
    total, page, pageSize: PAGE_SIZE
  };
}

function csvCell(value) {
  // CSV quoting alone does not stop spreadsheet clients from evaluating a cell.
  const text = /^[\s\u0000-\u001f]*[=+@\-]|^[\t\r\n]/u.test(value) ? "'" + value : value;
  return '"' + text.replaceAll('"', '""') + '"';
}

function csvLine(row) {
  return row.map(csvCell).join(',') + '\r\n';
}

function reportCsv(report) {
  return [report.headers, ...report.rows].map(csvLine).join('');
}

module.exports = { employeeReport, parseReportQuery, reportCsv };
