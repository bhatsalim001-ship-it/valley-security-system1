/**
 * Phase 3 Complete Employee Management System Verification Suite (P3-01 & P3-02).
 * Tests server-side search/multi-filters, offset & keyset cursor pagination (<100ms),
 * summary-metrics & full relational profile endpoints, honest document verification states,
 * partial update photo preservation, archival, unified registration submission, and real headless
 * Chrome CDP UI behavior against an isolated VSA_TEST_MODE=1 server.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const bcrypt = require('bcrypt');

const employeesLib = require('./lib/employees');

const ROOT = __dirname;
const TEST_PORT = 3997;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const TINY_PNG_DATA_URI = `data:image/png;base64,${TINY_PNG_BASE64}`;

let passed = 0;
let failed = 0;

function check(condition, label) {
  if (condition) {
    console.log(`  PASS: ${label}`);
    passed++;
  } else {
    console.error(`  FAIL: ${label}`);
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
  throw new Error('Phase 3 test server failed to become healthy within timeout');
}

function extractAuthCookie(res) {
  const setCookie = res.headers.get('set-cookie') || '';
  const m = setCookie.match(/auth_token=([^;]+)/);
  return m ? m[1] : null;
}

function runUnitAndStaticChecks() {
  console.log('\n[Phase 3 Unit & Static Checks]');

  check(
    employeesLib.computeCardStatus({ status: 'Active', joiningDate: '2020-01-01', cardValidity: 1 }) === 'EXPIRED',
    'computeCardStatus detects EXPIRED card'
  );
  check(
    employeesLib.computeCardStatus({ status: 'Active', cardIssueDate: new Date().toISOString().slice(0, 10), cardValidity: 3 }) === 'VALID',
    'computeCardStatus detects VALID card'
  );
  const soonIssue = new Date();
  soonIssue.setFullYear(soonIssue.getFullYear() - 1);
  soonIssue.setDate(soonIssue.getDate() + 10);
  check(
    employeesLib.computeCardStatus({ status: 'Active', cardIssueDate: soonIssue.toISOString().slice(0, 10), cardValidity: 1 }) === 'EXPIRING_SOON',
    'computeCardStatus detects EXPIRING_SOON within 30 days'
  );
  check(
    employeesLib.isDocumentationComplete({ documents: { aadhaar: 'Pending Verification', pan: 'Pending Verification', policeVerification: 'Pending Verification' } }) === false,
    'isDocumentationComplete returns false for Pending Verification defaults'
  );
  check(
    employeesLib.isDocumentationComplete({ documents: { photo: '/api/employees/X/photo', aadhaar: 'Verified', pan: 'Uploaded', policeVerification: 'Verified' } }) === true,
    'isDocumentationComplete returns true when photo and core documents are Verified/Uploaded'
  );
  check(
    employeesLib.isDocumentationComplete({ documents: { aadhaar: 'Verified', pan: 'Uploaded', policeVerification: 'Verified' } }) === false,
    'isDocumentationComplete returns false when photo is missing'
  );

  const sampleList = [
    {
      id: 'VSA-2001',
      name: 'Imran Manzoor',
      department: 'SKIMS',
      designation: 'Security Guard',
      district: 'Srinagar',
      state: 'Jammu & Kashmir',
      workLocation: 'OPD Block',
      joiningDate: '2026-02-01',
      status: 'Active',
      isArchived: false,
      duplicateFlag: false,
      documents: { photo: '/api/employees/VSA-2001/photo', aadhaar: 'Verified', pan: 'Verified', policeVerification: 'Verified' }
    },
    {
      id: 'VSA-2002',
      name: 'Bilal Ahmad Rather',
      department: 'NIFT',
      designation: 'Supervisor',
      district: 'Budgam',
      state: 'Jammu & Kashmir',
      workLocation: 'Ompora Campus',
      joiningDate: '2025-05-10',
      status: 'Pending',
      isArchived: false,
      duplicateFlag: true,
      documents: { photo: '/api/employees/VSA-2002/photo', aadhaar: 'Pending Verification', pan: 'Pending Verification', policeVerification: 'Pending Verification' }
    }
  ];

  check(
    sampleList.filter(e => employeesLib.matchesEmployeeFilters(e, { district: 'srinagar', docComplete: 'complete' })).length === 1,
    'matchesEmployeeFilters filters by district + docComplete=complete'
  );
  check(
    sampleList.filter(e => employeesLib.matchesEmployeeFilters(e, { excludePending: true })).length === 1,
    'matchesEmployeeFilters excludePending=true excludes Pending'
  );
  check(
    sampleList.filter(e => employeesLib.matchesEmployeeFilters(e, { duplicateFlag: 'true', docComplete: 'incomplete' })).length === 1,
    'matchesEmployeeFilters filters by duplicateFlag=true + docComplete=incomplete'
  );

  const appJs = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
  const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');

  const fetchDataMatch = appJs.match(/async function fetchData\([\s\S]*?\n\}\s*\n/);
  const fetchDataBody = fetchDataMatch ? fetchDataMatch[0] : '';
  check(!fetchDataBody.includes('/api/summary-metrics'), 'Startup does not issue a separate summary request');
  check(!fetchDataBody.includes("fetch('/api/db')"), 'Frontend fetchData() no longer calls unbounded /api/db');

  const regSaveMatch = appJs.match(/async function saveEmployeeFromRegistration\([\s\S]*?\n\}\s*\n/);
  const regSaveBody = regSaveMatch ? regSaveMatch[0] : '';
  check(regSaveBody.includes('submitEmployeePayload('), 'saveEmployeeFromRegistration delegates to unified submitEmployeePayload()');
  check(!regSaveBody.includes("'Completed'") && !regSaveBody.includes("'Verified'"), 'saveEmployeeFromRegistration contains no hardcoded Completed/Verified doc overrides');
  check(!regSaveBody.includes("'Vikram Rathore'") && !regSaveBody.includes("'Security Force'"), 'saveEmployeeFromRegistration contains no hardcoded fake manager/manpowerType');
  check(!regSaveBody.includes('generateEmployeeId('), 'saveEmployeeFromRegistration omits client-side ID guessing on create');

  check(html.includes('id="emp-profile-modal"') && html.includes('id="dup-queue-modal"'), 'index.html includes #emp-profile-modal and #dup-queue-modal');
  check(html.includes('id="employees-pagination-bar"') && html.includes('id="btn-dir-next"'), 'index.html includes server-side pagination bar');
  check(html.includes('id="reg-aadhaar-check"') && html.includes('value="Pending Verification"'), 'index.html includes real document verification inputs defaulting to Pending Verification');
}

function buildSeedEmployees() {
  const list = [];
  const baseDate = new Date().toISOString().slice(0, 10);
  for (let i = 1; i <= 32; i++) {
    const num = 1000 + i;
    const isEven = i % 2 === 0;
    let status = 'Active';
    if (i === 31 || i === 32) status = 'Pending';
    if (i === 30) status = 'Archived';

    const expDate = new Date();
    expDate.setFullYear(expDate.getFullYear() - (i === 1 ? 5 : 0));

    list.push({
      id: `VSA-${num}`,
      name: `Employee ${String(i).padStart(2, '0')} ${isEven ? 'Wani' : 'Dar'}`,
      fatherName: `Guardian ${i}`,
      designation: i % 3 === 0 ? 'Supervisor' : 'Security Guard',
      department: isEven ? 'SKIMS' : 'NIFT',
      manpowerType: 'Unarmed Guard',
      workLocation: isEven ? 'Soura Campus' : 'Ompora Campus',
      district: isEven ? 'Srinagar' : 'Budgam',
      state: 'Jammu & Kashmir',
      mobile: `99061${String(10000 + i)}`,
      dob: '1993-04-12',
      joiningDate: i <= 15 ? '2026-02-15' : '2025-04-10',
      cardIssueDate: i === 1 ? '2020-01-01' : baseDate,
      cardValidity: 1,
      status,
      isArchived: status === 'Archived',
      duplicateFlag: i === 2,
      duplicateMatchIds: i === 2 ? ['VSA-1001'] : [],
      secureToken: `tok-${num}`,
      documents: {
        photo: `/api/employees/VSA-${num}/photo`,
        signature: `/api/employees/VSA-${num}/signature`,
        aadhaar: i <= 20 ? 'Verified' : 'Pending Verification',
        pan: i <= 20 ? 'Verified' : 'Pending Verification',
        policeVerification: i <= 20 ? 'Verified' : 'Pending Verification'
      }
    });
  }
  return list;
}

function httpGetJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch (err) { reject(err); }
      });
    }).on('error', reject);
  });
}

function findChromeExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe'
  ];
  return candidates.find(p => fs.existsSync(p)) || null;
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
      listeners.get(msg.method).forEach(fn => fn(msg.params));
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

async function runIntegrationAndBrowserChecks() {
  console.log('\n[Phase 3 Integration & Headless Chrome UI Checks] Booting isolated server...');
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-phase3-emp-'));
  const tempDbPath = path.join(tempDir, 'db.json');
  const tempPhotosPath = path.join(tempDir, 'photos.json');
  const chromeUserDir = path.join(tempDir, 'chrome-profile');
  fs.mkdirSync(chromeUserDir, { recursive: true });

  const adminPassword = 'Phase3Admin#2026!';
  const adminHash = await bcrypt.hash(adminPassword, 10);
  const seedEmployees = buildSeedEmployees();
  const seedPhotos = {};
  seedEmployees.forEach(e => {
    seedPhotos[e.id] = { photo: TINY_PNG_DATA_URI, signature: TINY_PNG_DATA_URI };
  });

  const initialDb = {
    employees: seedEmployees,
    clients: [],
    templates: [{ id: 'tpl-default', name: 'Default Card', layout: 'vertical' }],
    departments: ['SKIMS', 'NIFT'],
    designations: ['Security Guard', 'Supervisor'],
    manpowerTypes: ['Unarmed Guard'],
    users: [
      {
        id: 1,
        email: 'admin3@valleysecurity.in',
        name: 'Phase 3 Admin',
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
        id: 501,
        employeeId: 'VSA-1001',
        renewalDate: new Date().toISOString(),
        validityYears: 3,
        fee: 250,
        notes: 'Initial renewal'
      }
    ],
    employee_addresses: [],
    employee_assignments: [],
    employee_status_history: [],
    employee_audit_logs: [],
    duplicate_review_flags: [
      {
        id: 1,
        employeeId: 'VSA-1002',
        matchedEmployeeIds: ['VSA-1001'],
        signalTypes: ['MOBILE'],
        severity: 'MEDIUM',
        status: 'OPEN',
        createdAt: new Date().toISOString()
      }
    ]
  };

  fs.writeFileSync(tempDbPath, JSON.stringify(initialDb, null, 2));
  fs.writeFileSync(tempPhotosPath, JSON.stringify(seedPhotos, null, 2));

  const childEnv = {
    ...process.env,
    PORT: String(TEST_PORT),
    VSA_TEST_MODE: '1',
    VSA_TEST_DB_PATH: tempDbPath,
    VSA_TEST_PHOTOS_PATH: tempPhotosPath,
    JWT_SECRET: 'phase3-isolated-secret-key-at-least-32-chars',
    NODE_ENV: 'test'
  };
  delete childEnv.DATABASE_URL;

  const serverProc = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: childEnv,
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let chromeProc = null;
  let cdp = null;

  try {
    await waitForHealth();
    check(true, 'Isolated Phase 3 server started cleanly');

    const loginRes = await fetch(`${BASE_URL}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin3@valleysecurity.in', password: adminPassword })
    });
    const token = extractAuthCookie(loginRes);
    check(loginRes.status === 200 && Boolean(token), 'Authenticated as Super Admin');
    const authHeaders = {
      'Content-Type': 'application/json',
      Cookie: `auth_token=${token}`,
      Origin: BASE_URL
    };

    // 1. Summary Metrics
    const metricsRes = await fetch(`${BASE_URL}/api/employees/summary-metrics`, { headers: authHeaders });
    const metrics = await metricsRes.json();
    check(metricsRes.status === 200 && metrics.totalEmployees === 32, `GET /api/employees/summary-metrics returns exact total (expected 32, got ${metrics.totalEmployees})`);
    check(metrics.activeEmployees === 29 && metrics.pendingEmployees === 2 && metrics.archivedEmployees === 1, 'Summary metrics active/pending/archived breakdown accurate');
    check(metrics.duplicateFlagsOpen === 1, 'Summary metrics reports open duplicate flag count = 1');
    check(Array.isArray(metrics.filterOptions?.districts) && metrics.filterOptions.districts.includes('Srinagar'), 'Summary metrics exposes distinct filter options');

    // 2. Server-side multi-filter + pagination + cursor
    const p1Res = await fetch(`${BASE_URL}/api/employees?page=1&limit=10&excludePending=true&fields=summary`, { headers: authHeaders });
    const p1 = await p1Res.json();
    check(p1Res.status === 200 && p1.total === 30 && p1.totalPages === 3 && p1.employees.length === 10, 'Offset pagination page=1 limit=10 excludePending=true returns 10 of 30 rows across 3 pages');
    check(p1.queryTimeMs < 100, `Offset query completed well under 100ms (${p1.queryTimeMs}ms)`);
    check(!('aadhaarNo' in p1.employees[0]) && p1.employees[0].district === 'Budgam', 'fields=summary includes UI metadata while omitting full raw PII');

    const cursorRes = await fetch(`${BASE_URL}/api/employees?cursor=${encodeURIComponent(p1.nextCursor)}&limit=10&excludePending=true&fields=summary`, { headers: authHeaders });
    const p2Cursor = await cursorRes.json();
    const p1Ids = new Set(p1.employees.map(e => e.id));
    const overlap = p2Cursor.employees.filter(e => p1Ids.has(e.id));
    check(p2Cursor.employees.length === 10 && overlap.length === 0, 'Keyset cursor pagination returns next 10 disjoint rows');

    const multiFilterRes = await fetch(`${BASE_URL}/api/employees?department=SKIMS&district=Srinagar&dateFrom=2026-01-01&fields=summary&page=1&limit=25`, { headers: authHeaders });
    const multiFiltered = await multiFilterRes.json();
    check(multiFiltered.employees.length > 0 && multiFiltered.employees.every(e => e.department === 'SKIMS' && e.district === 'Srinagar'), 'Server multi-filter (department + district + dateFrom) filters accurately');

    const archFilterRes = await fetch(`${BASE_URL}/api/employees?status=Archived&page=1&limit=25`, { headers: authHeaders });
    const archFiltered = await archFilterRes.json();
    check(archFiltered.total === 1 && archFiltered.employees[0].id === 'VSA-1030', 'Archived status filter locates archived employee');

    // 3. Full Relational Profile
    const profRes = await fetch(`${BASE_URL}/api/employees/VSA-1001/profile`, { headers: authHeaders });
    const prof = await profRes.json();
    check(profRes.status === 200 && prof.employee?.id === 'VSA-1001', 'GET /api/employees/VSA-1001/profile returns employee profile');
    check(Array.isArray(prof.addresses) && prof.assignments.length >= 1 && prof.cardRenewals.length === 1, 'Relational profile hydrates addresses, assignments, and renewals');

    // 4. Honest Docs + Partial Photo Preservation + Archival
    const createRes = await fetch(`${BASE_URL}/api/employees`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        name: 'Shabir Ahmad Khan',
        fatherName: 'Example Person',
        dob: '1995-03-15',
        gender: 'Male',
        mobile: '9906887766',
        designation: 'Security Guard',
        department: 'SKIMS',
        joiningDate: '2026-03-01',
        currentAddress: 'Srinagar, J&K',
        documents: { photo: TINY_PNG_DATA_URI }
      })
    });
    const createdEmp = await createRes.json();
    check(createRes.status === 201 && Boolean(createdEmp.id), `POST /api/employees allocates ID (${createdEmp.id})`);
    check(createdEmp.documents.aadhaar === 'Pending Verification' && createdEmp.documents.policeVerification === 'Pending Verification', 'New employee docs default honestly to Pending Verification');

    const partialPutRes = await fetch(`${BASE_URL}/api/employees/${encodeURIComponent(createdEmp.id)}`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ documents: { aadhaar: 'Verified' } })
    });
    const updatedEmp = await partialPutRes.json();
    check(partialPutRes.status === 200 && updatedEmp.documents.aadhaar === 'Verified', 'Partial PUT updates Aadhaar doc verification status');
    check(String(updatedEmp.documents.photo || '').startsWith(`/api/employees/${createdEmp.id}/photo`), 'Partial PUT preserves photo URL without wipe');

    const photoFetch = await fetch(`${BASE_URL}/api/employees/${encodeURIComponent(createdEmp.id)}/photo`, { headers: authHeaders });
    check(photoFetch.status === 200 && (await photoFetch.arrayBuffer()).byteLength > 20, 'Stored PNG photo still intact after partial PUT');

    const archiveRes = await fetch(`${BASE_URL}/api/employees/${encodeURIComponent(createdEmp.id)}/archive`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ reason: 'Contract Completed' })
    });
    const archivedData = await archiveRes.json();
    check(archiveRes.status === 200 && archivedData.archived === true && archivedData.employee.isArchived === true, 'POST /api/employees/:id/archive archives employee safely');

    const archivedProfileRes = await fetch(`${BASE_URL}/api/employees/${encodeURIComponent(createdEmp.id)}/profile`, { headers: authHeaders });
    const archivedProfile = await archivedProfileRes.json();
    check(archivedProfile.statusHistory.some(h => h.canonical_status === 'INACTIVE' && h.reason === 'Contract Completed') && archivedProfile.employee.isArchived === true && archivedProfile.employee.documents.aadhaar === 'Verified', 'Archived record preserves documents and records status history');

    // 5. Real Headless Chrome CDP UI checks
    const chromePath = findChromeExecutable();
    if (!chromePath) {
      throw new Error('No Chromium/Chrome/Edge executable found for headless UI test');
    }
    chromeProc = spawn(chromePath, [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--remote-debugging-port=9229',
      `--user-data-dir=${chromeUserDir}`,
      'about:blank'
    ], { stdio: 'ignore' });

    let targets = null;
    for (let i = 0; i < 30; i++) {
      try {
        targets = await httpGetJson('http://127.0.0.1:9229/json');
        if (Array.isArray(targets) && targets.length > 0) break;
      } catch (_) {}
      await new Promise(r => setTimeout(r, 200));
    }
    const pageTarget = targets.find(t => t.type === 'page') || targets[0];
    cdp = await createCdpClient(pageTarget.webSocketDebuggerUrl);

    await cdp.send('Page.enable');
    await cdp.send('Network.enable');
    await cdp.send('Runtime.enable');

    const requestedUrls = [];
    const runtimeExceptions = [];
    cdp.on('Network.requestWillBeSent', (p) => {
      if (p.request?.url && p.request.url.startsWith(BASE_URL)) {
        requestedUrls.push(p.request.url.replace(BASE_URL, ''));
      }
    });
    cdp.on('Runtime.exceptionThrown', (p) => {
      runtimeExceptions.push(p.exceptionDetails?.text || 'Uncaught exception');
    });

    // Authenticate via /login.html so cookie + sessionStorage match production UI
    await cdp.send('Page.navigate', { url: `${BASE_URL}/login.html` });
    await new Promise(r => setTimeout(r, 1200));
    await cdp.evaluate(`
      (async () => {
        const res = await fetch('/api/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'admin3@valleysecurity.in', password: '${adminPassword}' })
        });
        const data = await res.json();
        sessionStorage.setItem('currentUser', JSON.stringify(data.user));
      })()
    `);

    requestedUrls.length = 0;
    await cdp.send('Page.navigate', { url: `${BASE_URL}/` });

    let dashReady = false;
    for (let i = 0; i < 30; i++) {
      const totalText = await cdp.evaluate("document.getElementById('stat-total-employees')?.textContent || ''");
      if (totalText.trim() === '33') { // 32 seeded + 1 archived created earlier
        dashReady = true;
        break;
      }
      await new Promise(r => setTimeout(r, 200));
    }
    check(dashReady, 'Browser Dashboard KPI #stat-total-employees loaded 33 employees from analytics overview');
    check(requestedUrls.filter(u => u.split('?')[0] === '/api/analytics/overview').length === 1 &&
      !requestedUrls.some(u => u.includes('/summary-metrics')), 'Browser startup requests exactly one analytics overview and no duplicate summary');
    check(!requestedUrls.includes('/api/db') && !requestedUrls.includes('/api/employees'), 'Browser startup avoids /api/db and unpaginated /api/employees');

    // Navigate to Employees view & test Pagination + Profile Modal + Duplicate Queue Modal
    await cdp.evaluate("window.location.hash = 'employees';");
    let cardCountDefault = 0;
    for (let i = 0; i < 25; i++) {
      cardCountDefault = await cdp.evaluate("document.querySelectorAll('#employees-card-grid .directory-card').length");
      if (cardCountDefault > 0) break;
      await new Promise(r => setTimeout(r, 150));
    }
    const defaultIndicator = await cdp.evaluate("document.getElementById('dir-page-indicator')?.textContent?.trim() || ''");
    check(defaultIndicator === 'Page 1 / 1' && cardCountDefault === 31, `Directory default limit=50 loads ${cardCountDefault} non-pending cards on '${defaultIndicator}'`);

    await cdp.evaluate(`
      (() => {
        const sel = document.getElementById('dir-page-limit');
        sel.value = '25';
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      })()
    `);
    let page1Indicator = '';
    let cardCountP1 = 0;
    for (let i = 0; i < 25; i++) {
      page1Indicator = await cdp.evaluate("document.getElementById('dir-page-indicator')?.textContent?.trim() || ''");
      cardCountP1 = await cdp.evaluate("document.querySelectorAll('#employees-card-grid .directory-card').length");
      if (page1Indicator === 'Page 1 / 2' && cardCountP1 === 25) break;
      await new Promise(r => setTimeout(r, 150));
    }
    check(page1Indicator === 'Page 1 / 2', `Directory shows server pagination indicator 'Page 1 / 2' at limit=25 (got '${page1Indicator}')`);
    check(cardCountP1 === 25, `Directory Page 1 renders 25 bounded cards at limit=25 (got ${cardCountP1})`);

    await cdp.evaluate("document.getElementById('btn-dir-next')?.click();");
    let page2Indicator = '';
    for (let i = 0; i < 25; i++) {
      page2Indicator = await cdp.evaluate("document.getElementById('dir-page-indicator')?.textContent?.trim() || ''");
      if (page2Indicator.includes('Page 2 /')) break;
      await new Promise(r => setTimeout(r, 150));
    }
    check(page2Indicator === 'Page 2 / 2', `Clicking Next loads '${page2Indicator}'`);

    // Open Profile modal & cycle tabs
    await cdp.evaluate("document.querySelector('.btn-profile-emp')?.click();");
    let profileTitle = '';
    for (let i = 0; i < 20; i++) {
      const hidden = await cdp.evaluate("document.getElementById('emp-profile-modal')?.classList.contains('hidden')");
      if (hidden === false) {
        profileTitle = await cdp.evaluate("document.getElementById('emp-profile-header-title')?.textContent || ''");
        if (profileTitle.includes('VSA-')) break;
      }
      await new Promise(r => setTimeout(r, 150));
    }
    check(profileTitle.includes('Employee Profile'), `Employee Profile Modal opens (${profileTitle})`);

    await cdp.evaluate("document.querySelector('.emp-profile-tab-btn[data-tab=\"documents\"]')?.click();");
    const hasDocSelect = await cdp.evaluate("Boolean(document.getElementById('profile-doc-aadhaar'))");
    check(hasDocSelect, 'Profile Modal Documents tab renders verification select controls');

    await cdp.evaluate("document.querySelector('.emp-profile-tab-btn[data-tab=\"history\"]')?.click();");
    const hasHistoryText = await cdp.evaluate("(document.getElementById('emp-profile-tab-content')?.textContent || '').includes('ID Card Renewals')");
    check(hasHistoryText, 'Profile Modal History tab renders status & card renewal sections');

    await cdp.evaluate("document.getElementById('btn-close-emp-profile')?.click();");

    // Open Duplicate Review Queue Modal & Resolve flag #1
    await cdp.evaluate("document.getElementById('btn-open-duplicates-modal')?.click();");
    let dupVisibleCount = 0;
    for (let i = 0; i < 20; i++) {
      dupVisibleCount = await cdp.evaluate("document.querySelectorAll('.btn-dup-resolve').length");
      if (dupVisibleCount > 0) break;
      await new Promise(r => setTimeout(r, 150));
    }
    check(dupVisibleCount >= 2, 'Duplicate Review Queue modal opens and displays open flag actions');

    await cdp.evaluate("document.querySelector('.btn-dup-resolve[data-resolution=\"RESOLVED\"]')?.click();");
    let badgeAfter = '';
    for (let i = 0; i < 20; i++) {
      badgeAfter = await cdp.evaluate("document.getElementById('dup-queue-badge')?.textContent || ''");
      if (badgeAfter === '0') break;
      await new Promise(r => setTimeout(r, 150));
    }
    check(badgeAfter === '0', 'Resolving duplicate flag in modal updates #dup-queue-badge to 0');

    check(runtimeExceptions.length === 0, `Zero uncaught browser runtime exceptions (found ${runtimeExceptions.length})`);
  } finally {
    if (cdp) await cdp.close();
    if (chromeProc && !chromeProc.killed) {
      try { chromeProc.kill(); } catch (_) {}
    }
    if (serverProc && !serverProc.killed) {
      try { serverProc.kill(); } catch (_) {}
    }
    await new Promise(r => setTimeout(r, 400));
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch (_) {}
  }
}

(async () => {
  try {
    runUnitAndStaticChecks();
    await runIntegrationAndBrowserChecks();
  } catch (err) {
    console.error('Unhandled test suite error:', err);
    failed++;
  }

  console.log(`\nPhase 3 Summary: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
})();
