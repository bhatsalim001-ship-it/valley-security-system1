/**
 * Focused regression test: approving a Pending employee promotes PENDING id_cards -> ACTIVE
 * without rotating qr_token, updates verificationStatus -> VERIFIED, preserves expired cards as EXPIRED,
 * and leaves unrelated Pending employees untouched.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const bcrypt = require('bcrypt');
const cardsLib = require('./lib/cards');

const PORT = 4196;
const BASE = `http://127.0.0.1:${PORT}`;

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return;
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Test server failed to start');
}

async function run() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-card-sync-'));
  const dbPath = path.join(tmp, 'db.json');
  const hash = await bcrypt.hash('TestPass!12345', 10);
  fs.writeFileSync(dbPath, JSON.stringify({
    users: [{ id: 'u-admin', email: 'admin@test.local', password: hash, name: 'Admin', role: 'super_admin', active: true }],
    employees: [],
    deployment_projects: [{ id: 'PRJ-KU', name: 'KU Test Project', department: 'UNIVERSITY OF KASHMIR', active: true }],
    departments: ['UNIVERSITY OF KASHMIR'],
    designations: ['Security Guard'],
    manpowerTypes: ['Security'],
    templates: []
  }));

  const srv = spawn(process.execPath, ['server.js'], {
    cwd: __dirname,
    env: { ...process.env, PORT: String(PORT), NODE_ENV: 'test', VSA_TEST_MODE: '1', VSA_TEST_DB_PATH: dbPath, JWT_SECRET: 'card-sync-secret-at-least-32-chars!' },
    stdio: 'pipe'
  });

  try {
    await waitForServer();
    const loginRes = await fetch(`${BASE}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: BASE },
      body: JSON.stringify({ email: 'admin@test.local', password: 'TestPass!12345' })
    });
    assert.strictEqual(loginRes.status, 200, 'login 200');
    const cookie = (loginRes.headers.getSetCookie?.() || [loginRes.headers.get('set-cookie')]).filter(Boolean).map(c => c.split(';')[0]).join('; ');
    const h = { Cookie: cookie, Origin: BASE, 'Content-Type': 'application/json' };

    const createPending = async (name, extra = {}) => {
      const r = await fetch(`${BASE}/api/employees`, {
        method: 'POST',
        headers: h,
        body: JSON.stringify({ name, department: 'UNIVERSITY OF KASHMIR', designation: 'Security Guard', status: 'Pending', ...extra })
      });
      assert.strictEqual(r.status, 201, `create pending ${name}`);
      return await r.json();
    };

    const empPut = await createPending('Put Guard');
    const empBulk = await createPending('Bulk Guard');
    const empProj = await createPending('Proj Guard', { deployment_project_id: 'PRJ-KU' });
    const empStayPending = await createPending('Still Pending Guard');

    const verify = async (emp) => (await fetch(`${BASE}/api/verify-card?id=${encodeURIComponent(emp.id)}&token=${encodeURIComponent(emp.secureToken)}`)).json();

    // Baseline: all 4 start PENDING_VERIFICATION
    for (const e of [empPut, empBulk, empProj, empStayPending]) {
      const v = await verify(e);
      assert.strictEqual(v.verdict, 'PENDING_VERIFICATION', `${e.id} baseline PENDING_VERIFICATION`);
    }

    // 1. PUT /api/employees/:id -> Active
    const putRes = await fetch(`${BASE}/api/employees/${empPut.id}`, { method: 'PUT', headers: h, body: JSON.stringify({ status: 'Active' }) });
    assert.strictEqual(putRes.status, 200);
    const putJson = await putRes.json();
    assert.strictEqual(putJson.verificationStatus, 'VERIFIED', 'PUT promotes verificationStatus');
    assert.strictEqual(putJson.secureToken, empPut.secureToken, 'PUT preserves qr token');
    const vPut = await verify(empPut);
    assert.strictEqual(vPut.verdict, 'VALID', 'PUT promoted QR scans VALID');
    assert.strictEqual(vPut.valid, true);

    // 2. POST /api/employees/bulk-status -> Active
    const bsRes = await fetch(`${BASE}/api/employees/bulk-status`, { method: 'POST', headers: h, body: JSON.stringify({ employeeIds: [empBulk.id], status: 'Active' }) });
    assert.strictEqual(bsRes.status, 200);
    const bulkProfile = await (await fetch(`${BASE}/api/employees/${empBulk.id}`, { headers: h })).json();
    assert.strictEqual(bulkProfile.verificationStatus, 'VERIFIED', 'bulk-status promotes verificationStatus');
    const vBulk = await verify(empBulk);
    assert.strictEqual(vBulk.verdict, 'VALID', 'bulk-status promoted QR scans VALID');

    // 3. POST /api/deployment-projects/:id/bulk-approve
    const baRes = await fetch(`${BASE}/api/deployment-projects/PRJ-KU/bulk-approve`, { method: 'POST', headers: h, body: JSON.stringify({ employeeIds: [empProj.id] }) });
    assert.strictEqual(baRes.status, 200);
    const vProj = await verify(empProj);
    assert.strictEqual(vProj.verdict, 'VALID', 'bulk-approve promoted QR scans VALID');

    // 4. Unapproved employee remains PENDING_VERIFICATION
    const vStay = await verify(empStayPending);
    assert.strictEqual(vStay.verdict, 'PENDING_VERIFICATION', 'still-pending guard stays PENDING_VERIFICATION');

    // 5. Expired PENDING card promotes to EXPIRED (never falsely ACTIVE)
    let memDb = {
      id_cards: [
        { id: 1, employeeId: 'VSA-EXP', status: 'PENDING', expiresAt: '2020-01-01T00:00:00.000Z' },
        { id: 2, employeeId: 'VSA-FUT', status: 'PENDING', expiresAt: '2030-01-01T00:00:00.000Z' }
      ]
    };
    const count = await cardsLib.activatePendingCardsForEmployees(
      { usePostgres: false, pool: null, readLocalDb: () => memDb, writeLocalDb: (d) => { memDb = d; } },
      ['VSA-EXP', 'VSA-FUT']
    );
    assert.strictEqual(count, 2);
    assert.strictEqual(memDb.id_cards[0].status, 'EXPIRED');
    assert.strictEqual(memDb.id_cards[1].status, 'ACTIVE');

    console.log('PASS: verify_card_approval_sync (all 5 approval/expiry checks passed)');
  } finally {
    try { srv.kill(); } catch (_) {}
    await new Promise((r) => setTimeout(r, 200));
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
  }
}

run().catch((e) => { console.error(e); process.exit(1); });
