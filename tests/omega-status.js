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
  const fixture = await startIsolatedServer({ port: 4465 });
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
    const viewer = await loginApi(baseUrl, users[4].email, passes.viewer);
    async function send(path, body, code = 200, session = staff, method = 'POST') {
      const res = await fetch(baseUrl + '/api/' + path, {
        method, headers: session.headers, body: JSON.stringify(body)
      });
      assert.equal(res.status, code, path + ' returned ' + res.status + ', expected ' + code);
      return res.json();
    }
    const site = (await send('deployment-projects', {
      name: 'Approval fixture', location: 'Test district', department: 'Test unit'
    }, 201)).project.id;
    const approve = 'deployment-projects/' + site + '/bulk-approve';
    const bulk = 'employees/bulk-status';
    const create = async (name, assigned = true) => (await send('employees', {
      name, status: 'Pending', department: 'Test unit', designation: 'Guard',
      ...(assigned && { deployment_project_id: site })
    }, 201)).id;
    const a = await create('First Example'), b = await create('Second Example');
    const other = await create('Outside Example', false);
    const selected = [a, b, other];
    const snapshot = async () => {
      if (pg) {
        const rows = (await pg.query(`SELECT e.id, e.data->>'status' AS status,
            e.data->>'verificationStatus' AS verification, c.status AS card,
            e.canonical_status, e.verification_status, e.status AS column_status,
            e.is_archived, e.record_version,
            (SELECT count(*) FROM employee_status_history h WHERE h.employee_id=e.id) AS history,
            (SELECT count(*) FROM employee_audit_logs l WHERE l.employee_id=e.id) AS audit,
            (SELECT count(*) FROM activity_notifications n WHERE n.employee_id=e.id) AS notices
          FROM employees e JOIN id_cards c ON c.employee_id=e.id ORDER BY e.id`)).rows;
        for (const r of rows) {
          assert.equal(r.status, r.column_status);
          assert.equal(r.verification, r.verification_status);
          assert.equal(r.canonical_status, r.status.toUpperCase());
        }
        return rows;
      }
      const db = read();
      const count = (name, id) => (db[name] || []).filter(r => (r.employeeId || r.employee_id) === id).length;
      return db.employees.map(r => ({
        id: r.id, status: r.status, verification: r.verificationStatus,
        card: db.id_cards.find(c => c.employeeId === r.id).status, is_archived: r.isArchived,
        history: count('employee_status_history', r.id), audit: count('employee_audit_logs', r.id),
        notices: count('notifications', r.id)
      }));
    };
    const before = await snapshot();
    assert.equal(before.length, 3);
    await send(approve, { employeeIds: [a] }, 403, viewer);
    for (const employeeIds of [[], null, a, [' '], [{}], Array(501).fill(a)]) {
      await send(approve, { employeeIds }, 400);
    }
    await send(approve, { employeeId: a }, 400);
    await send(approve, undefined, 400);
    for (const status of [' ', ['Active'], null, {}]) {
      await send(bulk, { employeeIds: [a], status }, 400);
      await send('employees/' + a, { status }, 400, staff, 'PUT');
    }
    assert.deepEqual(await snapshot(), before);
    console.log('PASS invalid selections, invalid states and denied approval leave all candidates unchanged');

    if (pg) {
      // Deliberately refuse the final journal write on this throwaway database only.
      await pg.query(`ALTER TABLE audit_logs ADD CONSTRAINT omega_refuse
        CHECK (action NOT IN ('DEPLOYMENT_BULK_APPROVED','EMPLOYEE_BULK_STATUS','EMPLOYEE_ARCHIVED','EMPLOYEE_UPDATED')) NOT VALID`);
      for (const [path, body] of [[approve, { employeeIds: selected }],
        [bulk, { employeeIds: selected, status: 'Active' }], ['employees/' + a + '/archive', {}]]) {
        await send(path, body, 500);
        assert.deepEqual(await snapshot(), before, 'partial write in ' + path);
      }
      await send('employees/' + a, { status: 'Active' }, 500, staff, 'PUT');
      assert.deepEqual(await snapshot(), before, 'partial profile edit');
      await pg.query('ALTER TABLE audit_logs DROP CONSTRAINT omega_refuse');
      console.log('PASS PostgreSQL rollback of employee, history, audit, cards and notifications');
    } else {
      const { changeEmployeeStatus } = require('../lib/statusChanges');
      for (const projectId of [site, null]) {
        let writes = 0;
        await assert.rejects(changeEmployeeStatus({
          usePostgres: false, readLocalDb: read, writeLocalDb: staged => {
            writes++;
            assert.equal(staged.id_cards.find(c => c.employeeId === a).status, 'ACTIVE');
            assert.ok(staged.employee_status_history.some(h => h.employeeId === a && h.toStatus === 'Active'));
            assert.equal(staged.audit_logs[0].action, projectId ? 'DEPLOYMENT_BULK_APPROVED' : 'EMPLOYEE_BULK_STATUS');
            throw Error('fixture store full');
          }
        }, { employeeIds: selected, projectId, status: 'Active' }), /fixture store full/);
        assert.equal(writes, 1);
        assert.deepEqual(await snapshot(), before);
      }
      console.log('PASS JSON one staged write and no partial state on write refusal');
    }
    const race = await Promise.all([1, 2].map(() => send(approve, { employeeIds: [other, a, a] })));
    assert.deepEqual(race.map(r => r.count).sort(), [0, 1]);
    assert.deepEqual(race.flatMap(r => r.approvedIds), [a]);
    const after = await snapshot();
    const state = (list, id) => list.find(r => r.id === id);
    for (const id of [other, b]) assert.deepEqual(state(after, id), state(before, id));
    const active = state(after, a);
    assert.equal(active.verification, 'VERIFIED');
    assert.equal(active.card, 'ACTIVE');
    assert.equal(+active.notices, +state(before, a).notices + 1);
    for (const key of ['audit', 'history']) assert.equal(+active[key], +state(before, a)[key] + 1);
    console.log('PASS overlapping project approvals count exactly one transition and exclude other sites');

    const rejected = await send(bulk, { employeeIds: selected, status: 'Rejected', pendingProjectId: site });
    assert.equal(rejected.count, 1);
    const current = await snapshot();
    assert.equal(state(current, b).verification, 'REJECTED');
    assert.deepEqual(state(current, other), state(before, other));
    assert.deepEqual(state(current, a), active);
    assert.equal((await send(approve, {})).count, 0);
    const last = await create('Last Example');
    assert.deepEqual((await send(approve, {})).approvedIds, [last]);
    await send('employees/' + a + '/archive', { reason: 'Fixture archive' });
    const archived = state(await snapshot(), a);
    assert.equal(archived.is_archived, true);
    assert.equal(archived.verification, 'PENDING');
    assert.equal((await send(bulk, { employeeIds: [other, other, 'missing'], status: 'Active' })).count, 1);
    assert.equal(state(await snapshot(), other).card, 'ACTIVE');
    console.log('PASS scoped rejection, intentional whole-project approval, archival and exact count');
  } finally {
    if (pg) await pg.end();
    await fixture.stop();
  }
}

run().catch(err => { console.error(err); process.exitCode = 1; });
