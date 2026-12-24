/**
 * Verification Suite: Full Employee Directory Loading (limit=5000),
 * Page-Limit Switching, Directory Filter Isolation, Cross-View Full Pools,
 * Lazy Global Search, Multi-Token Matching, and XSS Safety.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const vm = require('vm');
const { spawn } = require('child_process');
const bcrypt = require('bcrypt');

const ROOT = __dirname;
const TEST_PORT = 3998;
const CDP_PORT = 9230;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;

const TINY_PNG_DATA_URI =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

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

async function waitForHealth(maxAttempts = 40) {
  for (let i = 0; i < maxAttempts; i++) {
    try {
      const res = await fetch(`${BASE_URL}/api/health`);
      if (res.ok) return await res.json();
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Test server failed to become healthy within timeout');
}

function findChromeExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe'
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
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
      const desc = res.exceptionDetails.exception?.description || res.exceptionDetails.text || JSON.stringify(res.exceptionDetails);
      throw new Error(desc);
    }
    return res.result ? res.result.value : undefined;
  }

  async function close() {
    try { ws.close(); } catch (_) {}
  }

  return { send, on, evaluate, close };
}

function buildSeedEmployees(total = 60) {
  const list = [];
  const today = new Date().toISOString().slice(0, 10);
  for (let i = 1; i <= total; i++) {
    const num = 1000 + i;
    const isEven = i % 2 === 0;
    let status = 'Active';
    if (i === total) status = 'Pending';
    if (i === total - 2) status = 'Archived';

    const name = i === total - 1
      ? 'Aamir <img src=x onerror=window.__xss=1> Khan'
      : `Guard ${String(i).padStart(2, '0')} ${isEven ? 'Wani' : 'Dar'}`;

    list.push({
      id: `VSA-${num}`,
      name,
      fatherName: `Guardian ${i}`,
      designation: i % 3 === 0 ? 'Supervisor' : 'Security Guard',
      department: isEven ? 'SKIMS' : 'NIFT',
      manpowerType: 'Unarmed Guard',
      workLocation: isEven ? 'Soura Campus' : 'Ompora Campus',
      district: isEven ? 'Srinagar' : 'Budgam',
      state: 'Jammu & Kashmir',
      mobile: `+91 99061-${String(10000 + i)}`,
      dob: '1993-04-12',
      joiningDate: today,
      cardIssueDate: today,
      cardValidity: 1,
      status,
      isArchived: status === 'Archived',
      duplicateFlag: false,
      secureToken: `tok-${num}`,
      documents: {
        photo: `/api/employees/VSA-${num}/photo`,
        signature: `/api/employees/VSA-${num}/signature`,
        aadhaar: 'Verified',
        pan: 'Verified',
        policeVerification: 'Verified'
      }
    });
  }
  return list;
}

function runStaticAndUnitChecks() {
  console.log('\n[Unit & Static Checks]');
  const indexHtml = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');

  check(
    indexHtml.includes('<option value="50" selected>50 / page</option>') &&
      indexHtml.includes('<option value="5000">All (One Page)</option>'),
    'index.html defaults #dir-page-limit to 50 / page while retaining 5000 (All / One Page)'
  );
  check(
    indexHtml.includes('id="global-search"') &&
      /id="global-search"[^>]*autocomplete="off"[^>]*spellcheck="false"/.test(indexHtml),
    'index.html disables autocomplete & spellcheck on #global-search'
  );
  check(
    /id="emp-filter-search"[^>]*autocomplete="off"[^>]*spellcheck="false"/.test(indexHtml),
    'index.html disables autocomplete & spellcheck on #emp-filter-search'
  );
  check(
    /id="id-search-employee"[^>]*autocomplete="off"[^>]*spellcheck="false"/.test(indexHtml),
    'index.html disables autocomplete & spellcheck on #id-search-employee'
  );
  check(
    /id="rec-search-employee"[^>]*autocomplete="off"[^>]*spellcheck="false"/.test(indexHtml),
    'index.html disables autocomplete & spellcheck on #rec-search-employee'
  );
  const bundle = indexHtml.match(/<script defer src="app\.js\?v=(\d+\.\d+)"><\/script>/);
  check(bundle && Number(bundle[1]) >= 35, 'index.html defers the versioned dashboard bundle (at least v35.0)');
  check(
    appJs.includes('function getEmployeePool()') &&
      appJs.includes('function matchesEmployeeSearchTokens(emp, query)'),
    'app.js defines getEmployeePool() and matchesEmployeeSearchTokens()'
  );
  check(
    appJs.includes('VSA_STATE.directoryEmployees') &&
      appJs.includes('VSA_STATE.allEmployeesPool'),
    'app.js isolates directoryEmployees from allEmployeesPool'
  );

  // Extract and unit-test matchesEmployeeSearchTokens in an isolated VM
  const fnMatch = appJs.match(/function matchesEmployeeSearchTokens\(emp, query\)\s*\{[\s\S]*?\n\}/);
  check(Boolean(fnMatch), 'Extracted matchesEmployeeSearchTokens() cleanly');
  if (fnMatch) {
    const sandbox = {};
    vm.runInNewContext(fnMatch[0], sandbox);
    const fn = sandbox.matchesEmployeeSearchTokens;
    const sample = {
      id: 'VSA-1055',
      name: 'Tariq Ahmad Mir',
      designation: 'Security Guard',
      department: 'SKIMS Soura',
      mobile: '+91 99061-10055',
      district: 'Srinagar',
      state: 'Jammu & Kashmir'
    };
    check(fn(sample, '') === true, 'Empty search matches any employee');
    check(fn(sample, 'tariq skims') === true, 'Multi-token out-of-order search matches across fields');
    check(fn(sample, '9906110055') === true, 'Compact phone search strips spaces/dashes/plus');
    check(fn(sample, 'tariq jammu nonexistent') === false, 'Mismatched extra token fails cleanly');
    check(fn(null, 'tariq') === false, 'Null employee handled safely without throwing');
  }
}

async function runBrowserE2E() {
  console.log('\n[Isolated Browser E2E Verification]');
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-dir-pool-'));
  const tempDbPath = path.join(tempDir, 'db.json');
  const tempPhotosPath = path.join(tempDir, 'photos.json');
  const chromeUserDir = path.join(tempDir, 'chrome-profile');
  fs.mkdirSync(chromeUserDir, { recursive: true });

  const adminPassword = 'PoolVerify#2026!';
  const adminHash = await bcrypt.hash(adminPassword, 10);
  const seedEmployees = buildSeedEmployees(60);
  const seedPhotos = {};
  seedEmployees.forEach((e) => {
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
        email: 'adminpool@valleysecurity.in',
        name: 'Pool Admin',
        role: 'SUPER_ADMIN',
        password: adminHash,
        active: true,
        createdAt: new Date().toISOString()
      }
    ],
    deployment_projects: [],
    notifications: [],
    audit_logs: [],
    cardRenewals: [],
    employee_addresses: [],
    employee_assignments: [],
    employee_status_history: [],
    employee_audit_logs: [],
    duplicate_review_flags: []
  };

  fs.writeFileSync(tempDbPath, JSON.stringify(initialDb, null, 2));
  fs.writeFileSync(tempPhotosPath, JSON.stringify(seedPhotos, null, 2));

  const childEnv = {
    ...process.env,
    PORT: String(TEST_PORT),
    VSA_TEST_MODE: '1',
    VSA_TEST_DB_PATH: tempDbPath,
    VSA_TEST_PHOTOS_PATH: tempPhotosPath,
    JWT_SECRET: 'pool-isolated-secret-key-at-least-32-chars',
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
    const chromePath = findChromeExecutable();
    if (!chromePath) throw new Error('No Chromium/Chrome/Edge executable found');

    chromeProc = spawn(chromePath, [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${chromeUserDir}`,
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

    await cdp.send('Page.navigate', { url: `${BASE_URL}/login.html` });
    await new Promise((r) => setTimeout(r, 1500));
    const loginResult = await cdp.evaluate(`
      (async () => {
        const res = await fetch('/api/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'adminpool@valleysecurity.in', password: '${adminPassword}' })
        });
        const data = await res.json();
        if (data.user) sessionStorage.setItem('currentUser', JSON.stringify(data.user));
        return { ok: res.ok, status: res.status, hasUser: Boolean(data.user), error: data.error || null };
      })()
    `);
    if (!loginResult?.ok) {
      throw new Error('Test login failed: ' + JSON.stringify(loginResult));
    }

    requestedUrls.length = 0;
    await cdp.send('Page.navigate', { url: `${BASE_URL}/` });

    // Wait for dashboard KPI load (all 60 seeded employees)
    let dashReady = false;
    let lastStatText = '';
    for (let i = 0; i < 40; i++) {
      lastStatText = await cdp.evaluate("document.getElementById('stat-total-employees')?.textContent?.trim() || ''");
      if (lastStatText === '60') { dashReady = true; break; }
      await new Promise((r) => setTimeout(r, 200));
    }
    if (!dashReady) {
      const diag = await cdp.evaluate("({ href: window.location.href, hasGlobalSearch: Boolean(document.getElementById('global-search')), stat: document.getElementById('stat-total-employees')?.textContent })");
      console.error('  DIAG dashReady failed:', JSON.stringify(diag), 'exceptions:', runtimeExceptions);
    }
    check(dashReady, `Dashboard loaded 60 total employees on startup (got '${lastStatText}')`);

    // 1. Global search lazy-loading BEFORE visiting directory or selector views
    await cdp.evaluate(`
      (() => {
        const g = document.getElementById('global-search');
        g.value = 'VSA-1058';
        g.dispatchEvent(new Event('input', { bubbles: true }));
      })()
    `);
    let globalHtml = '';
    for (let i = 0; i < 30; i++) {
      globalHtml = await cdp.evaluate("document.getElementById('search-results-dropdown')?.innerHTML || ''");
      if (globalHtml.includes('VSA-1058')) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    check(globalHtml.includes('VSA-1058'), 'Global Search lazily loads full pool and finds VSA-1058 from dashboard');

    // Check XSS escaping in Global Search using VSA-1059
    await cdp.evaluate(`
      (() => {
        const g = document.getElementById('global-search');
        g.value = 'VSA-1059';
        g.dispatchEvent(new Event('input', { bubbles: true }));
      })()
    `);
    let xssGlobal = { hasId: false, hasEscapedTag: false, xssRan: false };
    for (let i = 0; i < 20; i++) {
      xssGlobal = await cdp.evaluate(`({
        hasId: (document.getElementById('search-results-dropdown')?.textContent || '').includes('VSA-1059'),
        hasEscapedTag: /&lt;img/i.test(document.getElementById('search-results-dropdown')?.innerHTML || ''),
        xssRan: typeof window.__xss !== 'undefined'
      })`);
      if (xssGlobal.hasId) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    check(xssGlobal.hasId && xssGlobal.hasEscapedTag && !xssGlobal.xssRan, 'Global Search escapes HTML/XSS payloads safely');

    // 2. Navigate to Directory -> defaults to limit=50 and renders first 50 non-pending cards on Page 1 / 2
    requestedUrls.length = 0;
    await cdp.evaluate("window.location.hash = 'employees';");
    let dirCardsDefault = 0;
    let dirIndicatorDefault = '';
    for (let i = 0; i < 30; i++) {
      dirIndicatorDefault = await cdp.evaluate("document.getElementById('dir-page-indicator')?.textContent?.trim() || ''");
      dirCardsDefault = await cdp.evaluate("document.querySelectorAll('#employees-card-grid .directory-card').length");
      if (dirCardsDefault === 50 && dirIndicatorDefault === 'Page 1 / 2') break;
      await new Promise((r) => setTimeout(r, 150));
    }
    const dirLimitVal = await cdp.evaluate("document.getElementById('dir-page-limit')?.value");
    check(dirLimitVal === '50', `Directory #dir-page-limit defaults to '50' (got '${dirLimitVal}')`);
    check(
      requestedUrls.some((u) => u.includes('/api/employees') && u.includes('limit=50')),
      'Directory fetches /api/employees with limit=50 by default'
    );
    check(dirCardsDefault === 50 && dirIndicatorDefault === 'Page 1 / 2', `Directory renders first 50 non-pending guards on '${dirIndicatorDefault}' (got ${dirCardsDefault})`);

    // 3. Test #dir-page-limit switching to 25/page -> Next -> All (5000)
    await cdp.evaluate(`
      (() => {
        const sel = document.getElementById('dir-page-limit');
        sel.value = '25';
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      })()
    `);
    let dirCards25 = 0;
    let dirInd25 = '';
    for (let i = 0; i < 25; i++) {
      dirInd25 = await cdp.evaluate("document.getElementById('dir-page-indicator')?.textContent?.trim() || ''");
      dirCards25 = await cdp.evaluate("document.querySelectorAll('#employees-card-grid .directory-card').length");
      if (dirCards25 === 25 && dirInd25 === 'Page 1 / 3') break;
      await new Promise((r) => setTimeout(r, 150));
    }
    check(dirCards25 === 25 && dirInd25 === 'Page 1 / 3', `Changing #dir-page-limit=25 switches to '${dirInd25}' with ${dirCards25} cards`);

    await cdp.evaluate("document.getElementById('btn-dir-next')?.click();");
    let dirIndP2 = '';
    for (let i = 0; i < 25; i++) {
      dirIndP2 = await cdp.evaluate("document.getElementById('dir-page-indicator')?.textContent?.trim() || ''");
      if (dirIndP2 === 'Page 2 / 3') break;
      await new Promise((r) => setTimeout(r, 150));
    }
    check(dirIndP2 === 'Page 2 / 3', `Clicking Next advances to '${dirIndP2}'`);

    await cdp.evaluate(`
      (() => {
        const sel = document.getElementById('dir-page-limit');
        sel.value = '5000';
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      })()
    `);
    let dirCardsAll = 0;
    let dirIndicatorAll = '';
    for (let i = 0; i < 25; i++) {
      dirIndicatorAll = await cdp.evaluate("document.getElementById('dir-page-indicator')?.textContent?.trim() || ''");
      dirCardsAll = await cdp.evaluate("document.querySelectorAll('#employees-card-grid .directory-card').length");
      if (dirCardsAll === 59 && dirIndicatorAll === 'Page 1 / 1') break;
      await new Promise((r) => setTimeout(r, 150));
    }
    check(dirCardsAll === 59 && dirIndicatorAll === 'Page 1 / 1', `Switching #dir-page-limit=5000 renders all 59 non-pending guards on '${dirIndicatorAll}' (got ${dirCardsAll})`);

    // 4. Filter Directory to ONLY 'VSA-1001' via form submit -> verify directory is 1 row while selector pool stays >= 60
    await cdp.evaluate(`
      (() => {
        document.getElementById('emp-filter-search').value = 'VSA-1001';
        const form = document.getElementById('employees-criteria-form');
        if (form) form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      })()
    `);
    let filteredCount = 0;
    for (let i = 0; i < 25; i++) {
      filteredCount = await cdp.evaluate("document.querySelectorAll('#employees-card-grid .directory-card').length");
      if (filteredCount === 1) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    const poolAfterDirFilter = await cdp.evaluate(`({
      dirLen: Array.isArray(VSA_STATE.directoryEmployees) ? VSA_STATE.directoryEmployees.length : -1,
      poolLen: typeof getEmployeePool === 'function' ? getEmployeePool().length : -1,
      stateEmpLen: Array.isArray(VSA_STATE.employees) ? VSA_STATE.employees.length : -1
    })`);
    check(
      filteredCount === 1 && poolAfterDirFilter.dirLen === 1 && poolAfterDirFilter.poolLen >= 60 && poolAfterDirFilter.stateEmpLen >= 60,
      `Directory filter shows 1 card without truncating getEmployeePool() (${poolAfterDirFilter.poolLen}) or VSA_STATE.employees (${poolAfterDirFilter.stateEmpLen})`
    );

    // 5. Switch to ID Card Studio AFTER narrow directory filter -> full pool + multi-token search + batch targeting
    await cdp.evaluate("window.location.hash = 'id-cards';");
    let idOptionCount = 0;
    for (let i = 0; i < 25; i++) {
      idOptionCount = await cdp.evaluate("document.querySelectorAll('#id-select-employee option[value^=\"VSA-\"]').length");
      if (idOptionCount >= 60) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    check(idOptionCount >= 60, `ID Card Studio #id-select-employee keeps full pool (${idOptionCount} guards) despite directory filter`);

    await cdp.evaluate(`
      (() => {
        const s = document.getElementById('id-search-employee');
        s.value = '55 Dar';
        s.dispatchEvent(new Event('input', { bubbles: true }));
      })()
    `);
    await new Promise((r) => setTimeout(r, 150));
    const idMultiMatch = await cdp.evaluate(`({
      found1055: Array.from(document.querySelectorAll('#id-select-employee option')).some(o => o.value === 'VSA-1055'),
      batchFilteredCount: typeof resolveBatchTargetGuards === 'function' ? resolveBatchTargetGuards('filtered').length : -1,
      batchAllApprovedCount: typeof resolveBatchTargetGuards === 'function' ? resolveBatchTargetGuards('all-approved').length : -1
    })`);
    check(idMultiMatch.found1055, 'ID Card Studio multi-token search ("55 Dar") finds VSA-1055 outside directory filter');
    check(
      idMultiMatch.batchAllApprovedCount === 58 && idMultiMatch.batchFilteredCount === 1,
      `resolveBatchTargetGuards() uses full pool (all-approved=${idMultiMatch.batchAllApprovedCount}, filtered=${idMultiMatch.batchFilteredCount})`
    );

    // 6. Switch to Employee Record AFTER narrow directory filter -> full pool + quick search
    await cdp.evaluate("window.location.hash = 'emp-record';");
    let recOptionCount = 0;
    for (let i = 0; i < 25; i++) {
      recOptionCount = await cdp.evaluate("document.querySelectorAll('#rec-select-employee option[value^=\"VSA-\"]').length");
      if (recOptionCount >= 60) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    check(recOptionCount >= 60, `Employee Record #rec-select-employee keeps full pool (${recOptionCount} guards)`);

    await cdp.evaluate(`
      (() => {
        const s = document.getElementById('rec-search-employee');
        s.value = 'VSA-1058';
        s.dispatchEvent(new Event('input', { bubbles: true }));
      })()
    `);
    await new Promise((r) => setTimeout(r, 150));
    const recMatch = await cdp.evaluate("Array.from(document.querySelectorAll('#rec-select-employee option')).some(o => o.value === 'VSA-1058')");
    check(recMatch, 'Employee Record quick search finds VSA-1058 outside directory filter');

    // 7. Switch to Templates -> full pool preserved in UICE preview selector & getEmployeePool()
    await cdp.evaluate("window.location.hash = 'templates';");
    let uiceOptCount = 0;
    for (let i = 0; i < 20; i++) {
      uiceOptCount = await cdp.evaluate("document.querySelectorAll('#uice-preview-emp-select option[value^=\"VSA-\"]').length");
      if (uiceOptCount >= 60) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    const templatesPoolLen = await cdp.evaluate("typeof getEmployeePool === 'function' ? getEmployeePool().length : -1");
    check(
      templatesPoolLen >= 60 && uiceOptCount >= 60,
      `Templates view retains full employee pool (${templatesPoolLen}) and preview selector options (${uiceOptCount})`
    );
    check(
      await cdp.evaluate("typeof window.__xss === 'undefined'"),
      'Zero XSS execution across all visited views and selectors'
    );

    check(runtimeExceptions.length === 0, `Zero uncaught browser runtime exceptions (found ${runtimeExceptions.length})`);
  } finally {
    if (cdp) await cdp.close();
    if (chromeProc && !chromeProc.killed) chromeProc.kill();
    if (serverProc && !serverProc.killed) serverProc.kill();
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch (_) {}
  }
}

(async () => {
  try {
    runStaticAndUnitChecks();
    await runBrowserE2E();
  } catch (err) {
    console.error('Fatal verification error:', err);
    failed++;
  }
  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
})();
