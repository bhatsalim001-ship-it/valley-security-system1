/**
 * Phase 1 Security, RBAC, Audit Logging & Takeover Protection Verification Suite
 * Runs strictly in VSA_TEST_MODE=1 with isolated temporary JSON DB/photos files.
 */
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const bcrypt = require('bcrypt');

const security = require('./lib/security');

const ROOT = __dirname;
const TEST_PORT = 3995;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const TINY_PNG_DATA_URI = `data:image/png;base64,${TINY_PNG_BASE64}`;

let passed = 0;
let failed = 0;

function check(condition, label) {
  if (condition) {
    console.log(`  ✅ PASS: ${label}`);
    passed++;
  } else {
    console.error(`  ❌ FAIL: ${label}`);
    failed++;
  }
}

async function waitForHealth(maxAttempts = 40) {
  for (let i = 0; i < maxAttempts; i++) {
    try {
      const res = await fetch(`${BASE_URL}/api/health`);
      if (res.ok) return await res.json();
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error('Test server failed to become healthy within timeout');
}

function extractAuthCookie(res) {
  const setCookie = res.headers.get('set-cookie') || '';
  const m = setCookie.match(/auth_token=([^;]+)/);
  return m ? m[1] : null;
}

async function runUnitChecks() {
  console.log('\n[Phase 1 Unit Checks] Testing lib/security.js...');

  // 1. Canonical Roles & Legacy normalization
  check(security.normalizeRole('admin') === 'SUPER_ADMIN', 'Legacy lowercase "admin" normalizes to SUPER_ADMIN');
  check(security.normalizeRole('ADMIN') === 'ADMIN', 'Uppercase ADMIN normalizes to ADMIN');
  check(security.normalizeRole('hr_manager') === 'HR', 'hr_manager normalizes to HR');
  check(security.normalizeRole('ID_CARD_OPERATOR') === 'ID_CARD_OPERATOR', 'ID_CARD_OPERATOR preserved');
  check(security.normalizeRole('unknown_role') === 'VIEWER', 'Unknown roles fail closed to VIEWER');
  check(security.hasPermission('SUPER_ADMIN', 'users:manage') === true, 'SUPER_ADMIN has users:manage');
  check(security.hasPermission('ADMIN', 'users:manage') === false, 'ADMIN does not have users:manage');
  check(security.hasPermission('VIEWER', 'employees:update') === false, 'VIEWER cannot update employees');

  // 2. Magic Byte Image Validation
  const realPngBuf = Buffer.from(TINY_PNG_BASE64, 'base64');
  check(security.validateImageMagicBytes(realPngBuf, 'image/png').valid === true, 'Valid PNG buffer accepted');
  const fakePngBuf = Buffer.from('<svg onload=alert(1)></svg>', 'utf8');
  check(security.validateImageMagicBytes(fakePngBuf, 'image/png').valid === false, 'Spoofed SVG/HTML bytes claiming image/png rejected');
  const jpegBytes = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(16, 0)]);
  check(security.validateImageMagicBytes(jpegBytes, 'image/jpeg').valid === true, 'Valid JPEG header accepted');
  check(security.validateImageMagicBytes(jpegBytes, 'image/png').valid === false, 'MIME mismatch (JPEG bytes claiming PNG) rejected');
  check(security.validateImageMagicBytes(Buffer.alloc(6 * 1024 * 1024), 'image/png').valid === false, 'Oversized image (>5MB) rejected');

  // 3. PII Masking & Log Redaction
  const rawEmp = {
    id: 'EMP-1',
    name: 'Test Guard',
    aadhaarNo: '123456789012',
    bankAccount: '987654321012',
    uanNo: '100200300400',
    esicNo: '5100200300',
    ifsc: 'SBIN0001234',
    salaryMonth: '22000'
  };
  const viewerMasked = security.maskEmployeeRecord(rawEmp, 'VIEWER', { includeFullSensitive: true });
  check(viewerMasked.aadhaarNo === 'XXXX-XXXX-9012', 'VIEWER receives last-4 masked Aadhaar');
  check(viewerMasked.bankAccount === 'XXXXXX1012', 'VIEWER receives last-4 masked bank account');
  check(viewerMasked.salaryMonth === undefined, 'VIEWER has salaryMonth stripped');

  const adminListMasked = security.maskEmployeeRecord(rawEmp, 'ADMIN', { includeFullSensitive: false });
  check(adminListMasked.aadhaarNo === 'XXXX-XXXX-9012', 'ADMIN directory listing masks Aadhaar by default');

  const adminFull = security.maskEmployeeRecord(rawEmp, 'ADMIN', { includeFullSensitive: true });
  check(adminFull.aadhaarNo === '123456789012', 'ADMIN explicit full-detail view retains sensitive Aadhaar');

  const redacted = security.redactForLog({ password: 'secret', apiKey: 'AIza123', img: TINY_PNG_DATA_URI, note: 'ok' });
  check(redacted.password === '[REDACTED]' && redacted.apiKey === '[REDACTED]', 'Sensitive keys redacted from log metadata');
  check(redacted.img.startsWith('[DATA_URI length='), 'Base64 data URI redacted from log metadata');

  // 4. Test DB Isolation Guard
  const isolated = security.resolveDatabaseUrlForRuntime({
    VSA_TEST_MODE: '1',
    NODE_ENV: 'test',
    DATABASE_URL: 'postgres://user:pass@ep-shiny-king-aosr4w3y-pooler.c-2.ap-southeast-1.aws.neon.tech/neondb'
  });
  check(isolated.url === '' && isolated.mode === 'isolated_test_fallback', 'VSA_TEST_MODE=1 blocks live Neon DB connection');
}

async function runIntegrationChecks() {
  console.log('\n[Phase 1 Integration Checks] Booting isolated test server...');
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-phase1-sec-'));
  const tempDbPath = path.join(tempDir, 'db.json');
  const tempPhotosPath = path.join(tempDir, 'photos.json');

  const superPassword = 'SuperPass#2026!';
  const superHash = await bcrypt.hash(superPassword, 10);

  const initialDb = {
    employees: [
      {
        id: 'EMP-ACTIVE-001',
        name: 'Bilal Ahmad Rather',
        fatherName: 'Ghulam Mohammad Rather',
        designation: 'Security Guard',
        department: 'IUST',
        mobile: '9906111222',
        aadhaarNo: '123456789012',
        bankAccount: '987654321012',
        uanNo: '100200300400',
        esicNo: '5100200300',
        ifsc: 'SBIN0001234',
        salaryMonth: '25000',
        status: 'Active',
        secureToken: 'tok-active-001-secret',
        documents: {
          photo: '/api/employees/EMP-ACTIVE-001/photo',
          aadhaar: 'Verified',
          policeVerification: 'Verified'
        }
      }
    ],
    clients: [],
    templates: [
      {
        id: 'tpl-office',
        name: 'office',
        layout: 'horizontal'
      }
    ],
    departments: ['IUST', 'SKIMS'],
    designations: ['Security Guard', 'Supervisor'],
    manpowerTypes: ['Unarmed Guard'],
    users: [
      {
        id: 1,
        email: 'super@valleysecurity.in',
        name: 'Root Super Admin',
        role: 'SUPER_ADMIN',
        password: superHash,
        active: true,
        createdAt: new Date().toISOString()
      }
    ],
    deployment_projects: [],
    notifications: [],
    audit_logs: [],
    cardRenewals: []
  };

  const initialPhotos = {
    'EMP-ACTIVE-001': {
      photo: TINY_PNG_DATA_URI
    }
  };

  fs.writeFileSync(tempDbPath, JSON.stringify(initialDb, null, 2), 'utf8');
  fs.writeFileSync(tempPhotosPath, JSON.stringify(initialPhotos, null, 2), 'utf8');

  const childEnv = {
    ...process.env,
    VSA_TEST_MODE: '1',
    NODE_ENV: 'test',
    PORT: String(TEST_PORT),
    VSA_TEST_DB_PATH: tempDbPath,
    VSA_TEST_PHOTOS_PATH: tempPhotosPath
  };
  delete childEnv.DATABASE_URL;

  const serverProc = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: childEnv,
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let serverLogs = '';
  serverProc.stdout.on('data', (d) => { serverLogs += d.toString(); });
  serverProc.stderr.on('data', (d) => { serverLogs += d.toString(); });

  try {
    const health = await waitForHealth();
    check(health.status === 'ok', 'Test server /api/health returns ok');
    check(health.databaseMode === 'isolated_test_fallback', `Server runs in isolated_test_fallback (got ${health.databaseMode})`);

    // 1. Unauthenticated requests must fail 401
    const unauthEmps = await fetch(`${BASE_URL}/api/employees`);
    check(unauthEmps.status === 401, 'Unauthenticated GET /api/employees returns 401');
    const unauthUsers = await fetch(`${BASE_URL}/api/users`);
    check(unauthUsers.status === 401, 'Unauthenticated GET /api/users returns 401');
    const unauthPhoto = await fetch(`${BASE_URL}/api/employees/EMP-ACTIVE-001/photo`);
    check(unauthPhoto.status === 401, 'Unauthenticated GET /api/employees/:id/photo without token returns 401');

    // QR photo with valid secureToken succeeds and sets private cache-control
    const qrPhoto = await fetch(`${BASE_URL}/api/employees/EMP-ACTIVE-001/photo?token=tok-active-001-secret`);
    check(qrPhoto.status === 200, 'QR photo request with valid ?token= returns 200');
    check((qrPhoto.headers.get('cache-control') || '').includes('private'), 'Photo response uses Cache-Control: private');

    // 2. Real Login flow for SUPER_ADMIN
    const badLogin = await fetch(`${BASE_URL}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'super@valleysecurity.in', password: 'WrongPassword123!' })
    });
    check(badLogin.status === 401, 'Invalid password rejected with 401');

    const superLogin = await fetch(`${BASE_URL}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'super@valleysecurity.in', password: superPassword })
    });
    const superLoginData = await superLogin.json();
    const superCookie = extractAuthCookie(superLogin);
    check(superLogin.status === 200 && superLoginData.success && !!superCookie, 'SUPER_ADMIN logs in and receives HttpOnly auth_token cookie');
    check(superLoginData.user.role === 'SUPER_ADMIN', 'Login payload returns canonical SUPER_ADMIN role');

    const superHeaders = {
      'Content-Type': 'application/json',
      'Cookie': `auth_token=${superCookie}`,
      'Origin': BASE_URL
    };

    const meRes = await fetch(`${BASE_URL}/api/me`, { headers: { 'Cookie': `auth_token=${superCookie}` } });
    const meData = await meRes.json();
    check(meRes.status === 200 && meData.user.canonicalRole === 'SUPER_ADMIN', '/api/me returns authoritative SUPER_ADMIN role');

    // 3. Create users for all remaining 4 roles + password policy + self-lockout checks
    const shortPassRes = await fetch(`${BASE_URL}/api/users`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({ name: 'Weak Pass', email: 'weak@vsa.in', password: 'short', role: 'VIEWER' })
    });
    check(shortPassRes.status === 400, 'Creating user with <10 char password rejected with 400');

    const rolesToCreate = [
      { key: 'admin', name: 'Agency Admin', email: 'admin@valleysecurity.in', pass: 'AdminPass#2026!', role: 'ADMIN' },
      { key: 'hr', name: 'HR Manager', email: 'hr@valleysecurity.in', pass: 'HrPass#2026!', role: 'HR' },
      { key: 'op', name: 'Card Operator', email: 'operator@valleysecurity.in', pass: 'OpPass#2026!', role: 'ID_CARD_OPERATOR' },
      { key: 'viewer', name: 'Readonly Viewer', email: 'viewer@valleysecurity.in', pass: 'ViewPass#2026!', role: 'VIEWER' }
    ];

    const roleCookies = { super: superCookie };
    const createdUserIds = {};

    for (const u of rolesToCreate) {
      const cRes = await fetch(`${BASE_URL}/api/users`, {
        method: 'POST',
        headers: superHeaders,
        body: JSON.stringify({ name: u.name, email: u.email, password: u.pass, role: u.role })
      });
      const cData = await cRes.json();
      check(cRes.status === 201 && cData.user?.role === u.role, `SUPER_ADMIN created ${u.role} account`);
      createdUserIds[u.key] = cData.user.id;

      const lRes = await fetch(`${BASE_URL}/api/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: u.email, password: u.pass })
      });
      const ck = extractAuthCookie(lRes);
      check(lRes.status === 200 && !!ck, `${u.role} authenticated successfully via /api/login`);
      roleCookies[u.key] = ck;
    }

    // Self-lockout check
    const selfDemote = await fetch(`${BASE_URL}/api/users/1/role`, {
      method: 'PUT',
      headers: superHeaders,
      body: JSON.stringify({ role: 'VIEWER' })
    });
    check(selfDemote.status === 400, 'SUPER_ADMIN self-demotion blocked (400)');
    const selfDisable = await fetch(`${BASE_URL}/api/users/1/status`, {
      method: 'PUT',
      headers: superHeaders,
      body: JSON.stringify({ active: false })
    });
    check(selfDisable.status === 400, 'SUPER_ADMIN self-deactivation blocked (400)');

    // 4. CSRF Same-Origin Protection on cookie-authenticated POST
    const csrfBad = await fetch(`${BASE_URL}/api/employees/bulk-status`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Cookie': `auth_token=${superCookie}`,
        'Origin': 'https://evil-attacker.invalid'
      },
      body: JSON.stringify({ employeeIds: ['EMP-ACTIVE-001'], status: 'Suspended' })
    });
    check(csrfBad.status === 403, 'Cookie-auth POST with untrusted Origin rejected (403 CSRF guard)');

    // 5. Public Registration Duplicate Takeover Prevention
    const takeoverRes = await fetch(`${BASE_URL}/api/public/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Attacker Overwrite Name',
        mobile: '9906111222', // matches EMP-ACTIVE-001
        guardianName: 'Someone',
        dob: '1999-01-01',
        bloodGroup: 'O+',
        gender: 'Male',
        currentAddress: 'Hijack Addr',
        photoBase64: TINY_PNG_DATA_URI
      })
    });
    const takeoverData = await takeoverRes.json();
    check(takeoverRes.status === 200 && takeoverData.employeeId && takeoverData.employeeId !== 'EMP-ACTIVE-001', 'Public register allocates NEW pending ID instead of overwriting Active employee');
    check(takeoverData.duplicateFlag === undefined, 'Public register response does not leak mobile existence oracle to unauthenticated caller');

    const queuedEmpRes = await fetch(`${BASE_URL}/api/employees/${takeoverData.employeeId}`, { headers: { 'Cookie': `auth_token=${superCookie}` } });
    const queuedEmp = await queuedEmpRes.json();
    check(queuedEmp.duplicateFlag === true && Array.isArray(queuedEmp.duplicateMatchIds) && queuedEmp.duplicateMatchIds.includes('EMP-ACTIVE-001') && queuedEmp.status === 'Pending', 'Queued duplicate record stores duplicateFlag=true, duplicateMatchIds, and Pending status for admin triage');

    const origEmpRes = await fetch(`${BASE_URL}/api/employees/EMP-ACTIVE-001`, { headers: { 'Cookie': `auth_token=${superCookie}` } });
    const origEmp = await origEmpRes.json();
    check(origEmp.name === 'Bilal Ahmad Rather' && origEmp.status === 'Active', 'Original active employee remains untouched after duplicate public intake');

    // 6. Spoofed Magic Bytes rejection on /api/employees
    const spoofEmpRes = await fetch(`${BASE_URL}/api/employees`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({
        name: 'Spoof Photo Test',
        designation: 'Security Guard',
        documents: {
          photo: `data:image/png;base64,${Buffer.from('<?php echo "pwned"; ?>').toString('base64')}`
        }
      })
    });
    check(spoofEmpRes.status === 400, 'Spoofed non-image bytes uploaded as data:image/png rejected with 400');

    // 7. RBAC Matrix Checks across VIEWER, ID_CARD_OPERATOR, HR, ADMIN, SUPER_ADMIN
    const mkHdr = (ck) => ({ 'Content-Type': 'application/json', 'Cookie': `auth_token=${ck}`, 'Origin': BASE_URL });

    // VIEWER
    check((await fetch(`${BASE_URL}/api/employees`, { headers: mkHdr(roleCookies.viewer) })).status === 200, 'VIEWER can list employees');
    const viewerDetail = await (await fetch(`${BASE_URL}/api/employees/EMP-ACTIVE-001`, { headers: mkHdr(roleCookies.viewer) })).json();
    check(viewerDetail.aadhaarNo === 'XXXX-XXXX-9012' && viewerDetail.salaryMonth === undefined, 'VIEWER sees masked Aadhaar and no salary');
    check((await fetch(`${BASE_URL}/api/employees`, { method: 'POST', headers: mkHdr(roleCookies.viewer), body: JSON.stringify({ name: 'X' }) })).status === 403, 'VIEWER blocked from creating employee (403)');
    check((await fetch(`${BASE_URL}/api/employees/EMP-ACTIVE-001/renew-card`, { method: 'POST', headers: mkHdr(roleCookies.viewer), body: JSON.stringify({ validityYears: 2, renewalFee: 100 }) })).status === 403, 'VIEWER blocked from renewing ID card (403)');
    check((await fetch(`${BASE_URL}/api/users`, { headers: mkHdr(roleCookies.viewer) })).status === 403, 'VIEWER blocked from /api/users (403)');

    // ID_CARD_OPERATOR
    const opList = await (await fetch(`${BASE_URL}/api/employees`, { headers: mkHdr(roleCookies.op) })).json();
    check(Array.isArray(opList) && opList[0]?.aadhaarNo?.startsWith('XXXX-'), 'ID_CARD_OPERATOR directory listing masks Aadhaar');
    const opRenew = await fetch(`${BASE_URL}/api/employees/EMP-ACTIVE-001/renew-card`, {
      method: 'POST',
      headers: mkHdr(roleCookies.op),
      body: JSON.stringify({ validityYears: 2, renewalFee: 150, paymentMethod: 'Cash' })
    });
    check(opRenew.status === 200, 'ID_CARD_OPERATOR can renew ID cards (200)');
    check((await fetch(`${BASE_URL}/api/templates`, { method: 'POST', headers: mkHdr(roleCookies.op), body: JSON.stringify({ name: 'hacked' }) })).status === 403, 'ID_CARD_OPERATOR blocked from modifying templates (403)');
    check((await fetch(`${BASE_URL}/api/employees/EMP-ACTIVE-001`, { method: 'DELETE', headers: mkHdr(roleCookies.op) })).status === 403, 'ID_CARD_OPERATOR blocked from deleting employees (403)');

    // HR
    const hrCreate = await fetch(`${BASE_URL}/api/employees`, {
      method: 'POST',
      headers: mkHdr(roleCookies.hr),
      body: JSON.stringify({
        name: 'Sameer Ahmad',
        designation: 'Security Guard',
        department: 'SKIMS',
        mobile: '9419555666',
        status: 'Active'
      })
    });
    const hrCreatedData = await hrCreate.json();
    check(hrCreate.status === 201 && !!hrCreatedData.id, 'HR can create new employee (201)');

    // Status update preserving Fired / Left and rejecting bogus status
    const hrFired = await fetch(`${BASE_URL}/api/employees/bulk-status`, {
      method: 'POST',
      headers: mkHdr(roleCookies.hr),
      body: JSON.stringify({ employeeIds: [hrCreatedData.id], status: 'Fired' })
    });
    const hrFiredData = await hrFired.json();
    check(hrFired.status === 200 && hrFiredData.status === 'Fired', 'bulk-status preserves "Fired" instead of coercing to Active');

    const hrBogusStatus = await fetch(`${BASE_URL}/api/employees/bulk-status`, {
      method: 'POST',
      headers: mkHdr(roleCookies.hr),
      body: JSON.stringify({ employeeIds: [hrCreatedData.id], status: 'NotARealStatus' })
    });
    check(hrBogusStatus.status === 400, 'bulk-status rejects invalid status with 400');

    check((await fetch(`${BASE_URL}/api/employees/${hrCreatedData.id}`, { method: 'DELETE', headers: mkHdr(roleCookies.hr) })).status === 403, 'HR blocked from hard deleting employees (403)');
    check((await fetch(`${BASE_URL}/api/db`, { headers: mkHdr(roleCookies.hr) })).status === 403, 'HR blocked from full /api/db export (403)');
    check((await fetch(`${BASE_URL}/api/audit-logs`, { headers: mkHdr(roleCookies.hr) })).status === 403, 'HR blocked from /api/audit-logs (403)');

    // ADMIN
    const adminAudit = await fetch(`${BASE_URL}/api/audit-logs?limit=20`, { headers: mkHdr(roleCookies.admin) });
    check(adminAudit.status === 200, 'ADMIN can read /api/audit-logs (200)');
    const adminDel = await fetch(`${BASE_URL}/api/employees/${hrCreatedData.id}`, { method: 'DELETE', headers: mkHdr(roleCookies.admin) });
    check(adminDel.status === 200, 'ADMIN can delete test employee (200)');
    check((await fetch(`${BASE_URL}/api/db`, { headers: mkHdr(roleCookies.admin) })).status === 403, 'ADMIN blocked from /api/db full backup export (403)');
    check((await fetch(`${BASE_URL}/api/users`, { headers: mkHdr(roleCookies.admin) })).status === 403, 'ADMIN blocked from /api/users management (403)');
    check((await fetch(`${BASE_URL}/api/settings/gemini-key`, { method: 'POST', headers: mkHdr(roleCookies.admin), body: JSON.stringify({ apiKey: 'AIzaTest12345' }) })).status === 403, 'ADMIN blocked from modifying server Gemini key (403)');

    // SUPER_ADMIN
    const superDbRes = await fetch(`${BASE_URL}/api/db`, { headers: superHeaders });
    const superDbData = await superDbRes.json();
    check(superDbRes.status === 200 && Array.isArray(superDbData.users), 'SUPER_ADMIN can export /api/db (200)');
    check(superDbData.users.every((u) => !u.password && !u.passwordHash), 'Exported /api/db strips password hashes from users');

    // 8. Immediate Disabled-User Session Revocation Check
    const disableViewerRes = await fetch(`${BASE_URL}/api/users/${createdUserIds.viewer}/status`, {
      method: 'PUT',
      headers: superHeaders,
      body: JSON.stringify({ active: false })
    });
    check(disableViewerRes.status === 200, 'SUPER_ADMIN deactivated VIEWER account');
    const staleViewerEmps = await fetch(`${BASE_URL}/api/employees`, { headers: mkHdr(roleCookies.viewer) });
    check(staleViewerEmps.status === 401, 'Disabled VIEWER existing JWT immediately rejected with 401 on /api/employees');
    const staleViewerPhoto = await fetch(`${BASE_URL}/api/employees/EMP-ACTIVE-001/photo`, { headers: mkHdr(roleCookies.viewer) });
    check(staleViewerPhoto.status === 401, 'Disabled VIEWER existing JWT immediately rejected with 401 on employee photo');

    // 9. Audit Log Completeness & Sensitive-Data Redaction Check
    const finalAuditRes = await fetch(`${BASE_URL}/api/audit-logs?limit=100`, { headers: superHeaders });
    const finalAuditData = await finalAuditRes.json();
    const actions = new Set((finalAuditData.logs || []).map((l) => l.action));
    check(actions.has('AUTH_LOGIN_SUCCESS'), 'Audit log captured AUTH_LOGIN_SUCCESS');
    check(actions.has('USER_CREATED'), 'Audit log captured USER_CREATED');
    check(actions.has('PUBLIC_REGISTER_DUPLICATE_FLAG'), 'Audit log captured PUBLIC_REGISTER_DUPLICATE_FLAG');
    check(actions.has('CARD_RENEWED'), 'Audit log captured CARD_RENEWED');
    check(actions.has('EMPLOYEE_BULK_STATUS'), 'Audit log captured EMPLOYEE_BULK_STATUS');
    check(actions.has('EMPLOYEE_DELETED'), 'Audit log captured EMPLOYEE_DELETED');
    check(actions.has('DB_EXPORTED'), 'Audit log captured DB_EXPORTED');

    const serializedLogs = JSON.stringify(finalAuditData.logs || []);
    check(!serializedLogs.includes(superPassword), 'Audit logs contain ZERO plaintext passwords');
    check(!serializedLogs.includes('123456789012'), 'Audit logs contain ZERO full Aadhaar numbers');
    check(!serializedLogs.includes('data:image/'), 'Audit logs contain ZERO base64 image payloads');
  } finally {
    serverProc.kill('SIGTERM');
    fs.rmSync(tempDir, { recursive: true, force: true });
    if (failed > 0 && serverLogs) {
      console.error('\n--- Server Logs During Failed Run ---\n' + serverLogs.slice(-2000));
    }
  }
}

(async () => {
  console.log('====================================================================');
  console.log('🛡️ PHASE 1 SECURITY, RBAC, AUDIT & TAKEOVER VERIFICATION SUITE');
  console.log('====================================================================');
  try {
    await runUnitChecks();
    await runIntegrationChecks();
  } catch (err) {
    console.error('💥 Fatal test runner exception:', err);
    failed++;
  }

  console.log('\n====================================================================');
  console.log(`📊 PHASE 1 SECURITY RESULTS: ${passed} PASSED, ${failed} FAILED`);
  console.log('====================================================================');
  process.exit(failed > 0 ? 1 : 0);
})();
