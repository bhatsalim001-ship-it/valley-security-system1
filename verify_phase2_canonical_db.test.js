/**
 * Phase 2 Canonical Database Reconstruction, Normalization, Duplicate Detection,
 * Concurrency Sequence Allocation, Partial Update Photo Preservation & Safe Archival Test Suite.
 * Runs strictly in VSA_TEST_MODE=1 with isolated temporary JSON DB/photos files.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const bcrypt = require('bcrypt');

const employeesLib = require('./lib/employees');

const ROOT = __dirname;
const TEST_PORT = 3996;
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
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Phase 2 test server failed to become healthy within timeout');
}

function extractAuthCookie(res) {
  const setCookie = res.headers.get('set-cookie') || '';
  const m = setCookie.match(/auth_token=([^;]+)/);
  return m ? m[1] : null;
}

async function runUnitChecks() {
  console.log('\n[Phase 2 Unit Checks] Testing lib/employees.js normalization, statuses, deep merge & duplicates...');

  // 1. All synonym normalizations -> canonical fields without losing custom fields
  const norm = employeesLib.normalizeEmployeePayload({
    employeeId: 'VSA-2001',
    employeeName: 'Tariq Ahmad Mir',
    guardianName: 'Abdul Rahim Mir',
    phone: '+91 99060-12345',
    aadhaarNumber: '1234 5678 9012',
    joinDate: '2026-01-15',
    uanNumber: '100900800700',
    ipno: '5100900800',
    salary: '18500',
    postingLocation: 'SKIMS Soura',
    bankDetails: {
      accountNumber: '001122334455',
      bankName: 'J&K Bank',
      ifsc: 'jaka0srinag'
    },
    dateOfBirth: '1994-05-12',
    address: 'Bemina, Srinagar',
    customLegacyTag: 'preserve-me'
  });

  check(norm.id === 'VSA-2001' && norm.employeeCode === 'VSA-2001', 'Synonym employeeId maps to id & employeeCode');
  check(norm.name === 'Tariq Ahmad Mir' && norm.fullName === 'Tariq Ahmad Mir', 'Synonym employeeName maps to name & fullName');
  check(norm.fatherName === 'Abdul Rahim Mir' && norm.fatherOrGuardianName === 'Abdul Rahim Mir', 'Synonym guardianName maps cleanly');
  check(norm.mobileNormalized === '9906012345', 'Mobile normalizes to last 10 digits');
  check(norm.aadhaarNo === '123456789012', 'Synonym aadhaarNumber maps to 12-digit aadhaarNo');
  check(norm.joiningDate === '2026-01-15', 'Synonym joinDate maps to joiningDate');
  check(norm.uanNo === '100900800700', 'Synonym uanNumber maps to uanNo');
  check(norm.esicNo === '5100900800', 'Synonym ipno maps to esicNo');
  check(norm.salaryMonth === '18500', 'Synonym salary maps to salaryMonth');
  check(norm.workLocation === 'SKIMS Soura', 'Synonym postingLocation maps to workLocation');
  check(norm.bankAccount === '001122334455' && norm.bankName === 'J&K Bank' && norm.ifscCode === 'JAKA0SRINAG', 'Nested bankDetails maps to top-level canonical bank fields');
  check(norm.dob === '1994-05-12', 'Synonym dateOfBirth maps to dob');
  check(norm.permanentAddress === 'Bemina, Srinagar' && norm.currentAddress === 'Bemina, Srinagar', 'Address falls back to permanentAddress & currentAddress');
  check(norm.customLegacyTag === 'preserve-me', 'Unknown original fields preserved non-destructively');

  // 2. Status mapping & invalid status rejection
  check(employeesLib.normalizeEmployeeStatus('Active').canonicalStatus === 'ACTIVE', 'Active -> ACTIVE');
  check(employeesLib.normalizeEmployeeStatus('Pending Verification').canonicalStatus === 'PENDING', 'Pending Verification -> PENDING');
  check(employeesLib.normalizeEmployeeStatus('Documents Incomplete').canonicalStatus === 'DOCUMENTS_INCOMPLETE', 'Documents Incomplete -> DOCUMENTS_INCOMPLETE');
  check(employeesLib.normalizeEmployeeStatus('Fired').canonicalStatus === 'TERMINATED', 'Fired -> TERMINATED');
  check(employeesLib.normalizeEmployeeStatus('Left').canonicalStatus === 'INACTIVE', 'Left -> INACTIVE');
  const archivedStatus = employeesLib.normalizeEmployeeStatus('Archived');
  check(archivedStatus.valid && archivedStatus.canonicalStatus === 'INACTIVE' && archivedStatus.isArchived === true, 'Archived -> INACTIVE + isArchived=true');
  check(employeesLib.normalizeEmployeeStatus('INVALID_STATUS_XYZ').valid === false, 'Invalid status rejected');

  let badStatusThrew = false;
  try {
    employeesLib.normalizeEmployeePayload({ name: 'X', status: 'NOT_A_REAL_STATUS' });
  } catch (e) {
    badStatusThrew = e.statusCode === 400;
  }
  check(badStatusThrew, 'normalizeEmployeePayload throws 400 error on invalid status');

  // 3. Deep document merge (partial PUT protection)
  const mergedDocsKeep = employeesLib.mergeEmployeeDocuments(
    { photo: '/api/employees/VSA-1001/photo', signature: '/api/employees/VSA-1001/signature', aadhaar: 'Pending' },
    { aadhaar: 'Verified' },
    {}
  );
  check(mergedDocsKeep.photo === '/api/employees/VSA-1001/photo' && mergedDocsKeep.signature === '/api/employees/VSA-1001/signature', 'Partial documents update preserves photo & signature URLs');
  check(mergedDocsKeep.aadhaar === 'Verified', 'Partial documents update updates supplied document field');

  const mergedDocsExplicitClear = employeesLib.mergeEmployeeDocuments(
    { photo: '/api/employees/VSA-1001/photo' },
    { aadhaar: 'Verified' },
    { deletePhoto: true }
  );
  check(mergedDocsExplicitClear.photo === '', 'Explicit deletePhoto=true clears photo intentionally');

  // 4. Multi-signal duplicate engine
  const existingPool = [
    {
      id: 'VSA-1001',
      name: 'Fayaz Ahmad Dar',
      mobile: '9906554433',
      aadhaarNo: '999988887777',
      dob: '1992-03-04'
    }
  ];
  const mobDup = employeesLib.evaluateDuplicateMatches({ id: 'VSA-1002', name: 'Other', mobile: '+91-9906554433' }, existingPool, 'VSA-1002');
  check(mobDup.duplicateFlag && mobDup.signalTypes.includes('MOBILE') && mobDup.severity === 'MEDIUM', 'Duplicate engine detects normalized 10-digit mobile match');

  const aadhaarDup = employeesLib.evaluateDuplicateMatches({ id: 'VSA-1003', name: 'Other', aadhaarNo: '9999-8888-7777' }, existingPool, 'VSA-1003');
  check(aadhaarDup.duplicateFlag && aadhaarDup.signalTypes.includes('AADHAAR') && aadhaarDup.severity === 'HIGH', 'Duplicate engine flags normalized Aadhaar match as HIGH severity');

  const nameDobDup = employeesLib.evaluateDuplicateMatches({ id: 'VSA-1004', fullName: '  fayaz   ahmad dar ', dob: '1992-03-04' }, existingPool, 'VSA-1004');
  check(nameDobDup.duplicateFlag && nameDobDup.signalTypes.includes('FULL_NAME_DOB') && nameDobDup.severity === 'HIGH', 'Duplicate engine detects normalized fullName + DOB match');

  const excludeSelf = employeesLib.evaluateDuplicateMatches({ id: 'VSA-1001', fullName: 'Fayaz Ahmad Dar', dob: '1992-03-04', mobile: '9906554433', aadhaarNo: '999988887777' }, existingPool, 'VSA-1001');
  check(excludeSelf.duplicateFlag === false, 'Duplicate engine ignores self via excludeId');
}

async function runIntegrationChecks() {
  console.log('\n[Phase 2 Integration Checks] Booting isolated server...');
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-phase2-db-'));
  const tempDbPath = path.join(tempDir, 'db.json');
  const tempPhotosPath = path.join(tempDir, 'photos.json');

  const adminPassword = 'Phase2Admin#2026!';
  const adminHash = await bcrypt.hash(adminPassword, 10);

  const initialDb = {
    employees: [
      {
        id: 'VSA-1460',
        name: 'Mushtaq Ahmad Lone',
        fatherName: 'Ghulam Nabi Lone',
        designation: 'Security Guard',
        department: 'NIFT',
        mobile: '9906778899',
        aadhaarNo: '444455556666',
        dob: '1991-08-20',
        status: 'Active',
        secureToken: 'tok-vsa-1460',
        documents: {
          photo: '/api/employees/VSA-1460/photo',
          signature: '/api/employees/VSA-1460/signature',
          aadhaar: 'Verified',
          policeVerification: 'Pending'
        }
      }
    ],
    clients: [],
    templates: [{ id: 'tpl-office', name: 'office', layout: 'horizontal' }],
    departments: ['NIFT', 'IUST'],
    designations: ['Security Guard', 'Supervisor'],
    manpowerTypes: ['Unarmed Guard'],
    users: [
      {
        id: 1,
        email: 'super@valleysecurity.in',
        name: 'Phase 2 Super Admin',
        role: 'SUPER_ADMIN',
        password: adminHash,
        active: true,
        createdAt: new Date().toISOString()
      }
    ],
    deployment_projects: [],
    notifications: [],
    audit_logs: [],
    cardRenewals: [
      {
        id: 1,
        employeeId: 'VSA-1460',
        renewalDate: '2026-01-01',
        validityYears: 3,
        fee: 200
      }
    ]
  };

  const initialPhotos = {
    'VSA-1460': {
      photo: TINY_PNG_DATA_URI,
      signature: TINY_PNG_DATA_URI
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

  try {
    const health = await waitForHealth();
    check(health.status === 'ok', 'Isolated Phase 2 test server healthy');

    const loginRes = await fetch(`${BASE_URL}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'super@valleysecurity.in', password: adminPassword })
    });
    const cookie = extractAuthCookie(loginRes);
    check(loginRes.status === 200 && Boolean(cookie), 'Authenticated SUPER_ADMIN cookie issued');

    const authHeaders = {
      'Content-Type': 'application/json',
      'Cookie': `auth_token=${cookie}`,
      'Origin': BASE_URL
    };

    // 1. 20 concurrent registrations must yield 20 unique sequential VSA-* IDs with zero collisions/overwrites
    const concurrentBodies = Array.from({ length: 20 }, (_, i) => ({
      fullName: `Concurrent Guard ${i + 1}`,
      fatherOrGuardianName: `Father ${i + 1}`,
      mobile: `9800100${String(i).padStart(3, '0')}`,
      department: 'NIFT',
      designation: 'Security Guard',
      aadhaarNumber: `50001000${String(i).padStart(4, '0')}`,
      joinDate: '2026-04-01'
    }));

    const concurrentResponses = await Promise.all(
      concurrentBodies.map((body) =>
        fetch(`${BASE_URL}/api/employees`, {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify(body)
        }).then(async (r) => ({ status: r.status, data: await r.json() }))
      )
    );

    const allCreated201 = concurrentResponses.every((r) => r.status === 201 && r.data && r.data.id);
    const createdIds = concurrentResponses.map((r) => r.data.id);
    const uniqueIds = new Set(createdIds);
    const seqNumbers = createdIds.map((id) => parseInt(id.replace('VSA-', ''), 10)).sort((a, b) => a - b);

    check(allCreated201, 'All 20 concurrent POST /api/employees registrations succeeded with 201');
    check(uniqueIds.size === 20, `20 concurrent registrations produced 20 distinct IDs (got ${uniqueIds.size})`);
    check(seqNumbers[0] === 1461 && seqNumbers[19] === 1480, `Atomic sequential numbering starts cleanly at VSA-1461..VSA-1480 (got ${seqNumbers[0]}..${seqNumbers[seqNumbers.length - 1]})`);

    // 2. Partial PUT update MUST preserve existing photo & signature
    const partialPutRes = await fetch(`${BASE_URL}/api/employees/VSA-1460`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({
        designation: 'Senior Supervisor',
        documents: { policeVerification: 'Verified' }
      })
    });
    const partialPutData = await partialPutRes.json();
    check(partialPutRes.status === 200, 'Partial PUT /api/employees/VSA-1460 returns 200');
    check(partialPutData.designation === 'Senior Supervisor', 'Partial PUT updated designation');
    check(
      partialPutData.documents &&
      partialPutData.documents.photo.startsWith('/api/employees/VSA-1460/photo') &&
      partialPutData.documents.signature.startsWith('/api/employees/VSA-1460/signature'),
      'Partial PUT with omitted photo/signature preserves photo and signature URLs'
    );

    const photoAfterPut = await fetch(`${BASE_URL}/api/employees/VSA-1460/photo`, { headers: { 'Cookie': `auth_token=${cookie}` } });
    check(photoAfterPut.status === 200, 'Existing photo binary remains intact after partial PUT');

    // 3. Invalid status rejection on PUT
    const badPutStatus = await fetch(`${BASE_URL}/api/employees/VSA-1460`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ status: 'UNKNOWN_INVALID_STATE' })
    });
    check(badPutStatus.status === 400, 'PUT /api/employees/:id rejects invalid status with 400');

    // 4. Multi-signal duplicate creation flags employee & populates duplicate review queue without blocking/overwriting
    const dupCreateRes = await fetch(`${BASE_URL}/api/employees`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        fullName: 'Mushtaq Ahmad Lone',
        dob: '1991-08-20',
        mobile: '9906778899',
        aadhaarNumber: '444455556666',
        department: 'NIFT',
        designation: 'Security Guard'
      })
    });
    const dupCreateData = await dupCreateRes.json();
    check(dupCreateRes.status === 201, 'Multi-signal duplicate POST creates distinct employee record (non-destructive)');
    check(dupCreateData.duplicateFlag === true && dupCreateData.duplicateMatchIds.includes('VSA-1460'), 'Created record carries duplicateFlag=true & matches VSA-1460');

    // 5. Duplicate review queue listing + resolution
    const queueRes = await fetch(`${BASE_URL}/api/employees/duplicates?status=OPEN`, { headers: authHeaders });
    const queueData = await queueRes.json();
    check(queueRes.status === 200 && queueData.success && queueData.flags.length >= 1, 'GET /api/employees/duplicates returns OPEN flags cleanly');
    const createdFlag = queueData.flags.find((f) => f.employeeId === dupCreateData.id);
    check(
      Boolean(createdFlag && createdFlag.signalTypes.includes('AADHAAR') && createdFlag.signalTypes.includes('MOBILE') && createdFlag.signalTypes.includes('FULL_NAME_DOB')),
      'Duplicate review flag records all triggered signals (AADHAAR, MOBILE, FULL_NAME_DOB)'
    );

    const resolveRes = await fetch(`${BASE_URL}/api/employees/duplicates/${createdFlag.id}/resolve`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ status: 'DISMISSED', resolutionNote: 'Verified distinct person despite legacy record overlap' })
    });
    const resolveData = await resolveRes.json();
    check(resolveRes.status === 200 && resolveData.success && resolveData.flag.status === 'DISMISSED', 'POST /api/employees/duplicates/:flagId/resolve transitions flag to DISMISSED');

    const resolvedEmpRes = await fetch(`${BASE_URL}/api/employees/${dupCreateData.id}`, { headers: authHeaders });
    const resolvedEmp = await resolvedEmpRes.json();
    check(resolvedEmp.duplicateFlag === false, 'Clearing last OPEN flag sets employee duplicateFlag=false');

    // 6. Safe Archival preserves documents, photos, card renewals & history
    const archiveRes = await fetch(`${BASE_URL}/api/employees/VSA-1460/archive`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ reason: 'Contract Completed' })
    });
    const archiveData = await archiveRes.json();
    check(archiveRes.status === 200 && archiveData.archived === true, 'POST /api/employees/VSA-1460/archive succeeds');
    check(
      archiveData.employee.isArchived === true &&
      archiveData.employee.status === 'Inactive' &&
      archiveData.employee.canonicalStatus === 'INACTIVE',
      'Archived employee marked isArchived=true, status=Inactive, canonicalStatus=INACTIVE'
    );
    check(
      archiveData.employee.documents && archiveData.employee.documents.photo.includes('/api/employees/VSA-1460/photo'),
      'Archived employee preserves photo URL reference'
    );

    const archivedPhotoCheck = await fetch(`${BASE_URL}/api/employees/VSA-1460/photo`, { headers: { 'Cookie': `auth_token=${cookie}` } });
    check(archivedPhotoCheck.status === 200, 'Archived employee photo binary remains accessible (non-destructive)');

    const persistedDb = JSON.parse(fs.readFileSync(tempDbPath, 'utf8'));
    const statusHistoryVsa1460 = (persistedDb.employee_status_history || []).filter((h) => h.employeeId === 'VSA-1460');
    check(
      statusHistoryVsa1460.some((h) => h.canonicalStatus === 'INACTIVE' && h.reason === 'Contract Completed'),
      'Archival recorded transition in employee_status_history'
    );
    check(
      Array.isArray(persistedDb.cardRenewals) && persistedDb.cardRenewals.some((r) => r.employeeId === 'VSA-1460'),
      'Archived employee cardRenewals history preserved intact'
    );
  } finally {
    serverProc.kill('SIGTERM');
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

(async () => {
  console.log('==================================================================');
  console.log('VSA PHASE 2 CANONICAL SCHEMA & EMPLOYEE ENGINE VERIFICATION SUITE');
  console.log('==================================================================');
  await runUnitChecks();
  await runIntegrationChecks();
  console.log('\n==================================================================');
  console.log(`PHASE 2 RESULTS: ${passed} passed, ${failed} failed`);
  console.log('==================================================================');
  process.exit(failed > 0 ? 1 : 0);
})().catch((err) => {
  console.error('Phase 2 test suite crashed:', err);
  process.exit(1);
});
