/**
 * Phase 8 Verification Suite (P8-01):
 * Real SQL Dashboard KPIs, 6-Dimension Breakdowns (Department, Designation, District, State, Location, Status),
 * Card Issuance/Revocation/Verification/Renewal Metrics, Document Vault Compliance Summary,
 * Bulk Jobs Viewer, Filterable/Paginated Audit Logs, Roles Matrix, RBAC Gating, & Headless Chrome UI.
 *
 * Strictly isolated: runs under VSA_TEST_MODE=1 with temp JSON DB & photos.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const bcrypt = require('bcrypt');

const analyticsLib = require('./lib/analytics');

const PORT = 3992;
const CDP_PORT = 9228;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const TINY_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const TINY_PNG_DATA_URI = `data:image/png;base64,${TINY_PNG_B64}`;

let passed = 0;
let failed = 0;

function check(cond, label) {
  if (cond) {
    passed++;
    console.log(`  PASS: ${label}`);
  } else {
    failed++;
    console.error(`  FAIL: ${label}`);
  }
}

function findChromeExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe'
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function httpGetJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => {
        try { resolve(JSON.parse(body)); } catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

async function waitForHealth(maxAttempts = 40) {
  for (let i = 0; i < maxAttempts; i++) {
    try {
      const res = await fetch(`${BASE_URL}/api/health`);
      if (res.ok) return await res.json();
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Phase 8 test server failed to become healthy within timeout');
}

async function createCdpClient(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });

  let nextId = 1;
  const pending = new Map();
  const listeners = new Map();

  ws.addEventListener('message', (evt) => {
    const msg = JSON.parse(String(evt.data));
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      else resolve(msg.result);
    } else if (msg.method && listeners.has(msg.method)) {
      listeners.get(msg.method).forEach((fn) => fn(msg.params));
    }
  });

  function send(method, params = {}) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }

  function on(method, fn) {
    if (!listeners.has(method)) listeners.set(method, []);
    listeners.get(method).push(fn);
  }

  async function evaluate(expression) {
    const res = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.text || JSON.stringify(res.exceptionDetails));
    }
    return res.result ? res.result.value : undefined;
  }

  async function close() {
    try { ws.close(); } catch (_) {}
  }

  return { send, on, evaluate, close };
}

function buildPhase8FixtureDataset(hashes) {
  const employees = [];
  const idCards = [];
  const revocations = [];
  const verifications = [];
  const cardRenewals = [];
  const employeeDocuments = [];
  const bulkOperations = [];
  const photos = {};

  const depts = ['SKIMS', 'IUST', 'GMC Srinagar', 'NIT Srinagar'];
  const desigs = ['Security Guard', 'Supervisor', 'Lady Guard', 'Data Entry Operator'];
  const districts = ['Srinagar', 'Budgam', 'Pulwama', 'Baramulla'];
  const states = ['Jammu & Kashmir', 'Jammu & Kashmir', 'Jammu & Kashmir', 'Delhi'];
  const locations = ['Soura Campus', 'Awantipora', 'Karan Nagar', 'Hazratbal'];

  const now = new Date();
  const futureDate = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000).toISOString();
  const soonDate = new Date(now.getTime() + 10 * 24 * 60 * 60 * 1000).toISOString();
  const pastDate = new Date(now.getTime() - 40 * 24 * 60 * 60 * 1000).toISOString();

  // Create 32 employees (> default page limit 24 to prove zero client-slice estimation!)
  // 28 Active (20 valid cards, 3 expiring <=30d, 5 expired), 2 Pending, 1 Suspended, 1 Fired (Archived)
  for (let i = 1; i <= 32; i++) {
    const empId = `VSA-8${String(i).padStart(3, '0')}`;
    const idx = (i - 1) % 4;
    let status = 'Active';
    let isArchived = false;
    if (i === 29 || i === 30) status = 'Pending';
    if (i === 31) status = 'Suspended';
    if (i === 32) { status = 'Fired'; isArchived = true; }

    employees.push({
      id: empId,
      name: `Guard P8 ${String(i).padStart(2, '0')}`,
      fullName: `Guard P8 ${String(i).padStart(2, '0')}`,
      department: depts[idx],
      designation: desigs[idx],
      district: districts[idx],
      state: states[idx],
      workLocation: locations[idx],
      mobile: `9906800${String(i).padStart(3, '0')}`,
      joiningDate: '2025-01-10',
      status,
      isArchived,
      secureToken: `tok-p8-${i}`,
      documents: { photo: TINY_PNG_DATA_URI, aadhaar: i <= 25 ? 'Verified' : 'Pending', policeVerification: i <= 20 ? 'Verified' : 'Pending' }
    });
    photos[empId] = { photo: TINY_PNG_DATA_URI };

    if (i <= 20) {
      idCards.push({
        id: i, card_uid: `CRD-P8-${i}`, employee_id: empId, card_number: 1,
        status: 'ACTIVE', issued_at: now.toISOString(), expires_at: futureDate, validity_years: 3
      });
    } else if (i <= 23) {
      idCards.push({
        id: i, card_uid: `CRD-P8-${i}`, employee_id: empId, card_number: 1,
        status: 'ACTIVE', issued_at: now.toISOString(), expires_at: soonDate, validity_years: 1
      });
    } else if (i <= 28) {
      idCards.push({
        id: i, card_uid: `CRD-P8-${i}`, employee_id: empId, card_number: 1,
        status: 'EXPIRED', issued_at: pastDate, expires_at: pastDate, validity_years: 1
      });
    } else if (i === 31) {
      idCards.push({
        id: i, card_uid: `CRD-P8-${i}`, employee_id: empId, card_number: 1,
        status: 'REVOKED', issued_at: now.toISOString(), expires_at: futureDate, validity_years: 3
      });
      revocations.push({
        id: 1, card_id: i, employee_id: empId, reason_code: 'DISCIPLINARY_SUSPENSION',
        revoked_by: 'admin8@valleysecurity.in', revoked_at: now.toISOString()
      });
    } else if (i === 32) {
      idCards.push({
        id: i, card_uid: `CRD-P8-${i}`, employee_id: empId, card_number: 1,
        status: 'REPLACED', issued_at: now.toISOString(), expires_at: futureDate, validity_years: 3
      });
    }

    employeeDocuments.push({
      id: i,
      doc_uid: `DOC-P8-${i}`,
      employee_id: empId,
      category_code: i % 2 === 0 ? 'policeVerification' : 'aadhaar',
      version_number: 1,
      is_current: true,
      status: i <= 20 ? 'VERIFIED' : (i <= 28 ? 'PENDING_REVIEW' : (i <= 30 ? 'UPLOADED' : 'REJECTED'))
    });
  }

  verifications.push(
    { id: 1, card_id: 1, employee_id: 'VSA-8001', verdict: 'VALID', token_matched: true, verified_at: now.toISOString() },
    { id: 2, card_id: 2, employee_id: 'VSA-8002', verdict: 'VALID', token_matched: true, verified_at: now.toISOString() },
    { id: 3, card_id: 31, employee_id: 'VSA-8031', verdict: 'REVOKED', token_matched: true, verified_at: now.toISOString() }
  );
  cardRenewals.push({ id: 1, employee_id: 'VSA-8001', employee_name: 'Guard P8 01', department: 'SKIMS', validity_years: 3, fee: 250 });

  bulkOperations.push(
    {
      id: 'JOB-P8-OK-01', job_type: 'A4_MULTI_UP_VECTOR_PDF', status: 'COMPLETED',
      created_by: 'op8@valleysecurity.in', created_by_role: 'ID_CARD_OPERATOR',
      output_mode: 'a4-sheet', total_items: 20, processed_items: 20, succeeded_items: 20, failed_items: 0,
      failures: [], artifact_filename: 'VSA_A4_Print_Sheet_JOB-P8-OK-01.pdf',
      created_at: now.toISOString()
    },
    {
      id: 'JOB-P8-PARTIAL-02', job_type: 'CR80_BATCH_VECTOR_PDF', status: 'COMPLETED_WITH_ERRORS',
      created_by: 'admin8@valleysecurity.in', created_by_role: 'ADMIN',
      output_mode: 'cr80-single', total_items: 10, processed_items: 10, succeeded_items: 8, failed_items: 2,
      failures: [{ employeeId: 'VSA-8031', reasons: ['INACTIVE_STATUS'] }],
      artifact_filename: 'VSA_CR80_Batch_JOB-P8-PARTIAL-02.pdf',
      created_at: now.toISOString()
    }
  );

  return {
    db: {
      employees,
      id_cards: idCards,
      id_card_revocations: revocations,
      id_card_verifications: verifications,
      cardRenewals,
      employee_documents: employeeDocuments,
      bulk_operations: bulkOperations,
      duplicate_review_flags: [{ id: 1, employee_id: 'VSA-8029', status: 'OPEN' }],
      deployment_projects: [{ id: 'proj-p8', name: 'SKIMS Security Contract', slug: 'skims-security', status: 'active' }],
      departments: depts,
      designations: desigs,
      manpowerTypes: ['Unarmed Guard', 'Supervisor'],
      templates: [],
      audit_logs: [
        {
          id: 1, timestamp: now.toISOString(), admin_email: 'super8@valleysecurity.in',
          actor_role: 'SUPER_ADMIN', action: 'SYSTEM_BOOT_AUDIT', target_type: 'system',
          target_id: 'phase8', details: 'Baseline Phase 8 audit log event.'
        }
      ],
      users: [
        { id: 1, email: 'super8@valleysecurity.in', name: 'Super Admin P8', role: 'SUPER_ADMIN', password: hashes.superHash, active: true },
        { id: 2, email: 'admin8@valleysecurity.in', name: 'Admin P8', role: 'ADMIN', password: hashes.adminHash, active: true },
        { id: 3, email: 'hr8@valleysecurity.in', name: 'HR Manager P8', role: 'HR', password: hashes.hrHash, active: true },
        { id: 4, email: 'op8@valleysecurity.in', name: 'Card Op P8', role: 'ID_CARD_OPERATOR', password: hashes.opHash, active: true },
        { id: 5, email: 'viewer8@valleysecurity.in', name: 'Viewer P8', role: 'VIEWER', password: hashes.viewerHash, active: true }
      ]
    },
    photos
  };
}

async function runUnitChecks(fixtureDb) {
  console.log('\n[Phase 8 Unit Checks]');
  const ctx = {
    usePostgres: false,
    pool: null,
    readLocalDb: () => fixtureDb
  };
  const overview = await analyticsLib.getAnalyticsOverview(ctx);
  const summary = await analyticsLib.getSummaryMetrics(ctx);

  check(overview.kpis.totalEmployees === 32, `Analytics computes exact totalEmployees=32 (got ${overview.kpis.totalEmployees})`);
  check(overview.kpis.activeEmployees === 28 && overview.kpis.pendingEmployees === 2 && overview.kpis.suspendedEmployees === 1 && overview.kpis.terminatedEmployees === 1, 'Analytics computes exact active/pending/suspended/terminated counts');
  check(overview.kpis.expiredOrExpiring === 8, `Analytics counts active expired + expiring <=30d cards accurately (expected 8, got ${overview.kpis.expiredOrExpiring})`);

  const sumCount = (rows) => rows.reduce((acc, r) => acc + r.count, 0);
  check(
    sumCount(overview.breakdowns.department) === 32 &&
      sumCount(overview.breakdowns.designation) === 32 &&
      sumCount(overview.breakdowns.district) === 32 &&
      sumCount(overview.breakdowns.state) === 32 &&
      sumCount(overview.breakdowns.location) === 32 &&
      sumCount(overview.breakdowns.status) === 32,
    'All 6 breakdown dimensions conserve exact SUM(count) === totalEmployees (32)'
  );
  check(
    overview.cards.totalIssued === 30 &&
      overview.cards.activeCards === 23 &&
      overview.cards.expiringSoonCards === 3 &&
      overview.cards.expiredCards === 5 &&
      overview.cards.revokedCards === 1 &&
      overview.cards.replacedCards === 1 &&
      overview.cards.revocationsTotal === 1 &&
      overview.cards.verificationsTotal === 3 &&
      overview.cards.verificationsFlagged === 1 &&
      overview.cards.renewalsTotal === 1,
    'Card lifecycle, revocation, verification & renewal counts exact'
  );
  check(
    overview.documents.totalCurrent === 32 &&
      overview.documents.verified === 20 &&
      overview.documents.pendingReview === 8 &&
      overview.documents.uploaded === 2 &&
      overview.documents.rejected === 2,
    'Document vault status counts exact across all 32 current docs'
  );
  check(
    overview.bulkJobs.totalJobs === 2 &&
      overview.bulkJobs.completedJobs === 1 &&
      overview.bulkJobs.completedWithErrorsJobs === 1 &&
      overview.bulkJobs.totalCardsRendered === 28 &&
      overview.bulkJobs.totalCardFailures === 2,
    'Bulk operations summary totals match fixture jobs exactly'
  );
  check(summary.totalEmployees === 32 && summary.departmentBreakdown.length === 4, 'getSummaryMetrics aligns with getAnalyticsOverview');
}

async function loginRole(email, password) {
  const res = await fetch(`${BASE_URL}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password })
  });
  const data = await res.json();
  const setCookie = res.headers.get('set-cookie') || '';
  const m = setCookie.match(/auth_token=([^;]+)/);
  return { status: res.status, data, cookie: m ? m[1] : null };
}

async function runHttpAndBrowserChecks(fixture) {
  console.log('\n[Phase 8 HTTP RBAC, Audit Filtering & Headless Chrome Checks]');
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-phase8-test-'));
  const dbPath = path.join(tempDir, 'db.json');
  const photosPath = path.join(tempDir, 'photos.json');
  fs.writeFileSync(dbPath, JSON.stringify(fixture.db, null, 2));
  fs.writeFileSync(photosPath, JSON.stringify(fixture.photos, null, 2));

  const env = {
    ...process.env,
    VSA_TEST_MODE: '1',
    NODE_ENV: 'test',
    PORT: String(PORT),
    VSA_TEST_DB_PATH: dbPath,
    VSA_TEST_PHOTOS_PATH: photosPath
  };
  delete env.DATABASE_URL;

  const serverProc = spawn(process.execPath, ['server.js'], {
    cwd: __dirname,
    env,
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let chromeProc = null;
  let chromeUserDir = null;
  let cdp = null;

  try {
    await waitForHealth();

    // 1. Unauthenticated access must fail closed with 401
    const [unauthOv, unauthBulk, unauthAudit, unauthRoles] = await Promise.all([
      fetch(`${BASE_URL}/api/analytics/overview`),
      fetch(`${BASE_URL}/api/bulk-jobs`),
      fetch(`${BASE_URL}/api/audit-logs`),
      fetch(`${BASE_URL}/api/roles`)
    ]);
    check(
      unauthOv.status === 401 && unauthBulk.status === 401 && unauthAudit.status === 401 && unauthRoles.status === 401,
      'Unauthenticated requests to analytics, bulk-jobs, audit-logs, and roles return 401'
    );

    // 2. Authenticate all 5 roles
    const superLogin = await loginRole('super8@valleysecurity.in', 'SuperPass#888!');
    const adminLogin = await loginRole('admin8@valleysecurity.in', 'AdminPass#888!');
    const hrLogin = await loginRole('hr8@valleysecurity.in', 'HrPass#888!');
    const opLogin = await loginRole('op8@valleysecurity.in', 'OpPass#888!');
    const viewerLogin = await loginRole('viewer8@valleysecurity.in', 'ViewPass#888!');
    check(Boolean(superLogin.cookie && adminLogin.cookie && hrLogin.cookie && opLogin.cookie && viewerLogin.cookie), 'All 5 canonical roles authenticated cleanly');

    const hdr = (ck) => ({ 'Content-Type': 'application/json', Cookie: `auth_token=${ck}`, Origin: BASE_URL });

    // 3. Analytics Overview API accuracy & RBAC
    const viewerOvRes = await fetch(`${BASE_URL}/api/analytics/overview`, { headers: hdr(viewerLogin.cookie) });
    const viewerOv = await viewerOvRes.json();
    check(
      viewerOvRes.status === 200 &&
        viewerOv.kpis?.totalEmployees === 32 &&
        viewerOv.breakdowns?.district?.length === 4 &&
        viewerOv.cards?.revocationsTotal === 1 &&
        viewerOv.documents?.totalCurrent === 32,
      'GET /api/analytics/overview returns authoritative 32-employee breakdowns, card & doc aggregates'
    );

    // 4. RBAC on Bulk Jobs & Audit & Roles endpoints
    const [vBulk, hrBulk, opBulk, admBulk, admRoles, opAudit] = await Promise.all([
      fetch(`${BASE_URL}/api/bulk-jobs`, { headers: hdr(viewerLogin.cookie) }),
      fetch(`${BASE_URL}/api/bulk-jobs`, { headers: hdr(hrLogin.cookie) }),
      fetch(`${BASE_URL}/api/bulk-jobs?status=COMPLETED_WITH_ERRORS`, { headers: hdr(opLogin.cookie) }),
      fetch(`${BASE_URL}/api/bulk-jobs`, { headers: hdr(adminLogin.cookie) }),
      fetch(`${BASE_URL}/api/roles`, { headers: hdr(adminLogin.cookie) }),
      fetch(`${BASE_URL}/api/audit-logs`, { headers: hdr(opLogin.cookie) })
    ]);
    const opBulkData = await opBulk.json();
    check(vBulk.status === 403 && hrBulk.status === 403, 'VIEWER and HR blocked from /api/bulk-jobs admin viewer (403)');
    check(opBulk.status === 200 && admBulk.status === 200 && opBulkData.jobs?.length === 1 && opBulkData.jobs[0].id === 'JOB-P8-PARTIAL-02', 'ID_CARD_OPERATOR & ADMIN list bulk-jobs with ?status= filter cleanly');
    check(admRoles.status === 403 && opAudit.status === 403, 'ADMIN blocked from /api/roles (403) and ID_CARD_OPERATOR blocked from /api/audit-logs (403)');

    // 5. Filtered & paginated Audit Logs (SUPER_ADMIN / ADMIN)
    const audSearchRes = await fetch(`${BASE_URL}/api/audit-logs?action=AUTH_LOGIN_SUCCESS&search=viewer8&limit=10`, { headers: hdr(adminLogin.cookie) });
    const audSearch = await audSearchRes.json();
    check(
      audSearchRes.status === 200 &&
        Array.isArray(audSearch.availableActions) &&
        audSearch.availableActions.includes('AUTH_LOGIN_SUCCESS') &&
        audSearch.logs?.length === 1 &&
        audSearch.logs[0].admin_email === 'viewer8@valleysecurity.in',
      'GET /api/audit-logs supports ?action=, ?search=, pagination & availableActions'
    );

    // 6. Headless Chrome UI Checks (RBAC matrix across VIEWER -> OP -> ADMIN -> SUPER_ADMIN + Analytics interactions)
    const chromeExe = findChromeExecutable();
    if (!chromeExe) {
      throw new Error('No Chromium executable found for headless Phase 8 browser checks');
    }
    chromeUserDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-p8-chrome-'));
    chromeProc = spawn(chromeExe, [
      '--headless=new',
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${chromeUserDir}`,
      '--no-first-run',
      '--disable-gpu',
      '--window-size=1440,960',
      'about:blank'
    ], { stdio: 'ignore' });

    let targets = null;
    for (let i = 0; i < 30; i++) {
      try {
        targets = await httpGetJson(`http://127.0.0.1:${CDP_PORT}/json`);
        if (Array.isArray(targets) && targets.length > 0) break;
      } catch (_) {}
      await new Promise((r) => setTimeout(r, 200));
    }
    const pageTarget = targets.find((t) => t.type === 'page') || targets[0];
    cdp = await createCdpClient(pageTarget.webSocketDebuggerUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');

    const runtimeErrors = [];
    cdp.on('Runtime.exceptionThrown', (p) => {
      runtimeErrors.push(p.exceptionDetails?.text || 'Uncaught runtime exception');
    });

    async function loginAndOpen(email, password, hashView) {
      await cdp.send('Page.navigate', { url: `${BASE_URL}/login.html` });
      await new Promise((r) => setTimeout(r, 500));
      await cdp.evaluate(`
        (async () => {
          const r = await fetch('/api/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: '${email}', password: '${password}' })
          });
          const d = await r.json();
          sessionStorage.setItem('currentUser', JSON.stringify(d.user));
        })()
      `);
      await cdp.send('Page.navigate', { url: `${BASE_URL}/#${hashView}` });
      await new Promise((r) => setTimeout(r, 1200));
    }

    // 6A. VIEWER session -> Dashboard shows exact 32 (not 24-row page slice!), Settings hides admin panel cleanly
    await loginAndOpen('viewer8@valleysecurity.in', 'ViewPass#888!', 'settings');
    const viewerState = await cdp.evaluate(`
      ({
        totalDash: document.getElementById('stat-total-employees')?.textContent?.trim(),
        expiredDash: document.getElementById('stat-expired-ids')?.textContent?.trim(),
        adminHidden: document.getElementById('rbac-admin-panel')?.classList.contains('hidden'),
        dashBulkHidden: document.getElementById('btn-dash-bulk-jobs')?.classList.contains('hidden')
      })
    `);
    check(
      viewerState.totalDash === '32' && viewerState.expiredDash === '8',
      `Browser Dashboard renders SQL KPIs (total=${viewerState.totalDash}, expired=${viewerState.expiredDash}) rather than 24-row pagination slice`
    );
    check(viewerState.adminHidden === true && viewerState.dashBulkHidden === true, 'VIEWER Settings UI keeps RBAC admin panel & Bulk Jobs button hidden');

    // 6B. ID_CARD_OPERATOR session -> Settings shows ONLY Bulk Jobs card
    await loginAndOpen('op8@valleysecurity.in', 'OpPass#888!', 'settings');
    const opState = await cdp.evaluate(`
      ({
        adminHidden: document.getElementById('rbac-admin-panel')?.classList.contains('hidden'),
        usersHidden: document.getElementById('rbac-users-card')?.classList.contains('hidden'),
        rolesHidden: document.getElementById('rbac-roles-card')?.classList.contains('hidden'),
        auditHidden: document.getElementById('rbac-audit-card')?.classList.contains('hidden'),
        bulkHidden: document.getElementById('rbac-bulk-jobs-card')?.classList.contains('hidden'),
        dashBulkHidden: document.getElementById('btn-dash-bulk-jobs')?.classList.contains('hidden'),
        bulkText: document.getElementById('admin-bulk-jobs-list')?.innerText || ''
      })
    `);
    check(
      !opState.adminHidden && opState.usersHidden && opState.rolesHidden && opState.auditHidden && !opState.bulkHidden && !opState.dashBulkHidden && opState.bulkText.includes('JOB-P8-OK-01'),
      'ID_CARD_OPERATOR sees ONLY Bulk Print Jobs viewer while Users/Roles/Audit stay hidden'
    );

    // 6C. ADMIN session -> Audit Trail & Bulk Jobs visible, Users & Roles hidden
    await loginAndOpen('admin8@valleysecurity.in', 'AdminPass#888!', 'settings');
    const adminState = await cdp.evaluate(`
      ({
        usersHidden: document.getElementById('rbac-users-card')?.classList.contains('hidden'),
        rolesHidden: document.getElementById('rbac-roles-card')?.classList.contains('hidden'),
        auditHidden: document.getElementById('rbac-audit-card')?.classList.contains('hidden'),
        bulkHidden: document.getElementById('rbac-bulk-jobs-card')?.classList.contains('hidden')
      })
    `);
    check(adminState.usersHidden && adminState.rolesHidden && !adminState.auditHidden && !adminState.bulkHidden, 'ADMIN sees Audit Trail + Bulk Jobs while User/Role management stays hidden');

    // 6D. SUPER_ADMIN -> Dashboard 6-dimension tabs, card/doc KPIs, drilldown, plus all 4 Admin Console cards & filtering
    await loginAndOpen('super8@valleysecurity.in', 'SuperPass#888!', 'dashboard');
    const dashSnapshot = await cdp.evaluate(`
      (() => {
        const cardsActive = document.getElementById('kpi-cards-active')?.textContent?.trim();
        const docsVerified = document.getElementById('kpi-docs-verified')?.textContent?.trim();
        const bulkTotal = document.getElementById('kpi-bulk-total')?.textContent?.trim();
        const heights = Array.from(document.querySelectorAll('.analytics-dim-btn')).map(b => Math.round(b.getBoundingClientRect().height));
        const distBtn = document.querySelector('.analytics-dim-btn[data-dim="district"]');
        if (distBtn) distBtn.click();
        const chartTitle = document.getElementById('analytics-chart-title')?.textContent?.trim();
        const chartHtml = document.getElementById('distribution-chart-container')?.innerText || '';
        return { cardsActive, docsVerified, bulkTotal, heights, chartTitle, chartHtml };
      })()
    `);
    check(
      dashSnapshot.cardsActive === '23' && dashSnapshot.docsVerified === '20' && dashSnapshot.bulkTotal === '2',
      `Dashboard Card/Doc/Bulk SQL KPI panels render exact values (cards=${dashSnapshot.cardsActive}, docs=${dashSnapshot.docsVerified}, bulk=${dashSnapshot.bulkTotal})`
    );
    check(dashSnapshot.heights.length === 6 && dashSnapshot.heights.every((h) => h >= 44), `All 6 dimension switcher tabs meet >=44px touch targets (${dashSnapshot.heights.join(',')}px)`);
    check(dashSnapshot.chartTitle.includes('District') && dashSnapshot.chartHtml.includes('Srinagar'), 'Switching to District tab renders District-wise SQL breakdown');

    // Click Srinagar district bar to verify drilldown -> Employees filtered by district
    await cdp.evaluate(`
      const bar = document.querySelector('.chart-bar-group[data-value="Srinagar"]');
      if (bar) bar.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    `);
    await new Promise((r) => setTimeout(r, 700));
    const drillFilterVal = await cdp.evaluate("document.getElementById('emp-filter-district')?.value || ''");
    check(drillFilterVal === 'Srinagar', `Clicking District breakdown bar drills into Employees view filtered by district (${drillFilterVal})`);

    // Navigate to #settings as SUPER_ADMIN and test Users, Roles Matrix, Audit filter, and Bulk filter + >=44px targets
    await cdp.send('Page.navigate', { url: `${BASE_URL}/#settings` });
    let superAdminUi = null;
    for (let i = 0; i < 20; i++) {
      superAdminUi = await cdp.evaluate(`
        ({
          settingsVisible: !document.getElementById('view-settings')?.classList.contains('hidden'),
          usersHidden: document.getElementById('rbac-users-card')?.classList.contains('hidden'),
          rolesHidden: document.getElementById('rbac-roles-card')?.classList.contains('hidden'),
          auditHidden: document.getElementById('rbac-audit-card')?.classList.contains('hidden'),
          bulkHidden: document.getElementById('rbac-bulk-jobs-card')?.classList.contains('hidden'),
          rolesText: document.getElementById('rbac-roles-container')?.textContent || '',
          auditH: Math.round(document.getElementById('audit-filter-action')?.getBoundingClientRect().height || 0),
          bulkH: Math.round(document.getElementById('admin-bulk-filter-status')?.getBoundingClientRect().height || 0)
        })
      `);
      if (superAdminUi.settingsVisible && superAdminUi.rolesText.includes('ID_CARD_OPERATOR') && superAdminUi.rolesText.includes('cards:generate') && superAdminUi.auditH > 0 && superAdminUi.bulkH > 0) {
        break;
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    check(
      !superAdminUi.usersHidden && !superAdminUi.rolesHidden && !superAdminUi.auditHidden && !superAdminUi.bulkHidden &&
        superAdminUi.rolesText.includes('ID_CARD_OPERATOR') && superAdminUi.rolesText.includes('cards:generate'),
      'SUPER_ADMIN Settings displays all 4 Admin Console panels including live Roles Matrix permissions'
    );
    check(superAdminUi.auditH >= 44 && superAdminUi.bulkH >= 44, `Admin audit & bulk filter controls meet >=44px touch target (${superAdminUi.auditH}px, ${superAdminUi.bulkH}px)`);

    // Test creating user via Admin UI -> verify inline status banner & audit reload without blocking window.alert
    await cdp.evaluate(`
      document.getElementById('rbac-new-name').value = 'Phase8 Staff UI';
      document.getElementById('rbac-new-email').value = 'newp8staff@valleysecurity.in';
      document.getElementById('rbac-new-password').value = 'StaffPass#888!';
      document.getElementById('rbac-new-role').value = 'HR';
      document.getElementById('form-rbac-create-user').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    `);
    let statusBannerText = '';
    for (let i = 0; i < 15; i++) {
      statusBannerText = await cdp.evaluate("document.getElementById('rbac-admin-status')?.textContent || ''");
      if (statusBannerText.includes('newp8staff@valleysecurity.in')) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    check(statusBannerText.includes('newp8staff@valleysecurity.in'), `RBAC User creation updates accessible inline #rbac-admin-status (${statusBannerText})`);

    // Test Audit Log filter & Bulk Jobs status filter in UI
    await cdp.evaluate(`
      const act = document.getElementById('audit-filter-action');
      act.value = 'USER_CREATED';
      act.dispatchEvent(new Event('change', { bubbles: true }));
      const bulkSel = document.getElementById('admin-bulk-filter-status');
      bulkSel.value = 'FAILED';
      bulkSel.dispatchEvent(new Event('change', { bubbles: true }));
    `);
    await new Promise((r) => setTimeout(r, 500));
    const filterResult = await cdp.evaluate(`
      ({
        auditText: document.getElementById('rbac-audit-tbody')?.innerText || '',
        bulkText: document.getElementById('admin-bulk-jobs-list')?.innerText || ''
      })
    `);
    check(filterResult.auditText.includes('USER_CREATED') && filterResult.bulkText.includes('No matching bulk print jobs found.'), 'Audit action filter & Admin Bulk status filter update DOM cleanly from server');

    check(runtimeErrors.length === 0, `Zero uncaught Chrome runtime exceptions (${runtimeErrors.length})`);
  } finally {
    if (cdp) await cdp.close().catch(() => {});
    if (chromeProc) {
      try { chromeProc.kill('SIGKILL'); } catch (_) {}
      await new Promise((r) => setTimeout(r, 200));
    }
    try { serverProc.kill('SIGTERM'); } catch (_) {}
    try { fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 80 }); } catch (_) {}
    if (chromeUserDir) {
      try { fs.rmSync(chromeUserDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 80 }); } catch (_) {}
    }
  }
}

(async () => {
  console.log('======================================================');
  console.log('  PHASE 8 VERIFICATION: ANALYTICS & ADMIN CONSOLE     ');
  console.log('======================================================');
  try {
    const hashes = {
      superHash: await bcrypt.hash('SuperPass#888!', 4),
      adminHash: await bcrypt.hash('AdminPass#888!', 4),
      hrHash: await bcrypt.hash('HrPass#888!', 4),
      opHash: await bcrypt.hash('OpPass#888!', 4),
      viewerHash: await bcrypt.hash('ViewPass#888!', 4)
    };
    const fixture = buildPhase8FixtureDataset(hashes);
    await runUnitChecks(fixture.db);
    await runHttpAndBrowserChecks(fixture);
  } catch (err) {
    failed++;
    console.error('Fatal Phase 8 test exception:', err);
  }
  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
})();
