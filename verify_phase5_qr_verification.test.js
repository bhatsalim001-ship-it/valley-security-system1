/**
 * Phase 5 Verification Suite (P5-01 & P5-02):
 * Authoritative ID Cards Ledger, Revocation, Lost-Card Replacement,
 * Non-PII QR Verification Verdicts, Rate Limiting & Headless Chrome UI.
 *
 * Strictly isolated: enforces VSA_TEST_MODE=1 with temp JSON DB & temp media.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const crypto = require('crypto');
const bcrypt = require('bcrypt');
const { spawn } = require('child_process');

const cardsLib = require('./lib/cards');

const PORT = 3993;
const CDP_PORT = 9225;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const TINY_PNG_DATA_URI =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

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
  throw new Error('Phase 5 test server failed to become healthy within timeout');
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

async function loginRole(email, password) {
  const res = await fetch(`${BASE_URL}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password })
  });
  const cookieHeader = res.headers.get('set-cookie') || '';
  const match = cookieHeader.match(/auth_token=([^;]+)/);
  const data = await res.json();
  return { ok: res.ok && Boolean(match), cookie: match ? `auth_token=${match[1]}` : '', user: data.user };
}

function assertNoPrivatePii(payload, label) {
  const text = JSON.stringify(payload || {});
  const leaks = [];
  if (text.includes('123456789012')) leaks.push('aadhaar');
  if (text.includes('998877665544')) leaks.push('bankAccount');
  if (text.includes('9876543210')) leaks.push('mobile');
  if (text.includes('SBIN0001234')) leaks.push('ifsc');
  if (text.includes('ABCDE1234F')) leaks.push('pan');
  if (text.includes('24000')) leaks.push('salary');
  if (text.includes('Secret Street')) leaks.push('address');
  if (payload?.guard && ('aadhaarNo' in payload.guard || 'mobile' in payload.guard || 'bankAccount' in payload.guard || 'secureToken' in payload.guard)) {
    leaks.push('sensitiveKey');
  }
  check(leaks.length === 0, `${label} leaks zero private PII (${leaks.join(',') || 'clean'})`);
}

async function runUnitAndStaticChecks() {
  console.log('\n[Phase 5 Unit & Static Checks]');

  check(cardsLib.isValidEmployeeIdSyntax('VSA-5001') === true, 'isValidEmployeeIdSyntax accepts valid VSA-5001');
  check(cardsLib.isValidEmployeeIdSyntax('EMP_GUARD_99') === true, 'isValidEmployeeIdSyntax accepts underscore IDs');
  check(cardsLib.isValidEmployeeIdSyntax('') === false, 'isValidEmployeeIdSyntax rejects empty ID');
  check(cardsLib.isValidEmployeeIdSyntax('../etc/passwd') === false, 'isValidEmployeeIdSyntax rejects path traversal chars');
  check(cardsLib.isValidEmployeeIdSyntax('bad$id!') === false, 'isValidEmployeeIdSyntax rejects special symbols');

  const todayIso = new Date().toISOString().slice(0, 10);
  const activeInit = cardsLib.resolveInitialCardDatesAndStatus({ status: 'Active', cardIssueDate: todayIso, cardValidity: 3 });
  check(activeInit.status === 'ACTIVE', 'resolveInitialCardDatesAndStatus marks future card ACTIVE');

  const expInit = cardsLib.resolveInitialCardDatesAndStatus({ status: 'Active', cardIssueDate: '2020-01-01', cardValidity: 2 });
  check(expInit.status === 'EXPIRED', 'resolveInitialCardDatesAndStatus retires expired card accurately as EXPIRED');

  const pendInit = cardsLib.resolveInitialCardDatesAndStatus({ status: 'Pending Verification', cardIssueDate: todayIso, cardValidity: 3 });
  check(pendInit.status === 'PENDING', 'resolveInitialCardDatesAndStatus marks pending guard card as PENDING');

  const appJs = fs.readFileSync(path.join(__dirname, 'public', 'app.js'), 'utf8');
  const verifyHtml = fs.readFileSync(path.join(__dirname, 'public', 'verification.html'), 'utf8');
  const indexHtml = fs.readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8');

  check(!appJs.includes('valleysolutions.in'), 'DEF-IDC-04: stale valleysolutions.in fallback removed from public/app.js');
  check(verifyHtml.includes('/api/verify-card?id='), 'verification.html queries authoritative /api/verify-card endpoint');
  check(
    indexHtml.includes('id="btn-profile-replace-card"') && indexHtml.includes('id="btn-profile-revoke-card"'),
    'index.html includes Replace Lost/Damaged and Revoke Card UI controls'
  );
  check(
    indexHtml.includes('id="modal-card-lifecycle-action"') && indexHtml.includes('id="renewal-rotate-token"'),
    'index.html includes accessible card action modal and optional QR token rotation toggle'
  );
}

async function runApiAndBrowserChecks() {
  console.log('\n[Phase 5 API & Headless Chrome CDP Checks] Booting isolated VSA_TEST_MODE=1 server...');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-phase5-'));
  const dbPath = path.join(tmpDir, 'db.json');
  const photosPath = path.join(tmpDir, 'photos.json');
  const chromeUserDir = path.join(tmpDir, 'chrome-prof');
  fs.mkdirSync(chromeUserDir, { recursive: true });

  const adminPass = 'AdminPass!555';
  const opPass = 'OperatorPass!555';
  const viewerPass = 'ViewerPass!555';
  const todayIso = new Date().toISOString().slice(0, 10);

  const [adminHash, opHash, viewerHash] = await Promise.all([
    bcrypt.hash(adminPass, 6),
    bcrypt.hash(opPass, 6),
    bcrypt.hash(viewerPass, 6)
  ]);

  const seedDb = {
    employees: [
      {
        id: 'VSA-5001',
        employeeCode: 'VSA-5001',
        name: 'TARIQ AHMAD LONE',
        fullName: 'TARIQ AHMAD LONE',
        fatherName: 'GHULAM LONE',
        relationType: 'Father',
        department: 'SKIMS SOURA',
        designation: 'Security Guard',
        status: 'Active',
        canonicalStatus: 'ACTIVE',
        bloodGroup: 'B+',
        joiningDate: todayIso,
        cardIssueDate: todayIso,
        cardValidity: 3,
        mobile: '9876543210',
        aadhaarNo: '123456789012',
        pan: 'ABCDE1234F',
        bankAccount: '998877665544',
        ifscCode: 'SBIN0001234',
        salaryMonth: '24000',
        currentAddress: '99 Secret Street Srinagar',
        secureToken: 'tok-vsa-5001-active',
        documents: { photo: '/api/employees/VSA-5001/photo', aadhaar: 'Verified', pan: 'Verified', policeVerification: 'Verified' }
      },
      {
        id: 'VSA-5002',
        employeeCode: 'VSA-5002',
        name: 'HILAL AHMAD DAR',
        fullName: 'HILAL AHMAD DAR',
        fatherName: 'ASSAD DAR',
        department: 'GMC SRINAGAR',
        designation: 'Security Supervisor',
        status: 'Active',
        canonicalStatus: 'ACTIVE',
        bloodGroup: 'O+',
        joiningDate: '2020-01-01',
        cardIssueDate: '2020-01-01',
        cardValidity: 2,
        mobile: '9876543210',
        aadhaarNo: '123456789012',
        bankAccount: '998877665544',
        secureToken: 'tok-vsa-5002-expired',
        documents: { photo: '/api/employees/VSA-5002/photo', aadhaar: 'Verified', pan: 'Verified', policeVerification: 'Verified' }
      },
      {
        id: 'VSA-5003',
        employeeCode: 'VSA-5003',
        name: 'ZUBAIR RASHID',
        fullName: 'ZUBAIR RASHID',
        department: 'SKIMS',
        designation: 'Security Guard',
        status: 'Pending Verification',
        canonicalStatus: 'PENDING',
        joiningDate: todayIso,
        cardIssueDate: todayIso,
        cardValidity: 3,
        secureToken: 'tok-vsa-5003-pending',
        documents: { photo: '/api/employees/VSA-5003/photo', aadhaar: 'Pending Verification', pan: 'Pending Verification', policeVerification: 'Pending Verification' }
      },
      {
        id: 'VSA-5004',
        employeeCode: 'VSA-5004',
        name: 'BASHIR AHMAD SHEIKH',
        fullName: 'BASHIR AHMAD SHEIKH',
        department: 'NIFT',
        designation: 'Security Guard',
        status: 'Fired',
        canonicalStatus: 'TERMINATED',
        joiningDate: todayIso,
        cardIssueDate: todayIso,
        cardValidity: 3,
        secureToken: 'tok-vsa-5004-fired',
        documents: { photo: '/api/employees/VSA-5004/photo', aadhaar: 'Verified', pan: 'Verified', policeVerification: 'Verified' }
      }
    ],
    templates: [],
    clients: [],
    deployment_projects: [],
    cardRenewals: [],
    users: [
      { id: 1, email: 'admin5@valleysecurity.in', password: adminHash, role: 'ADMIN', isActive: true, data: { name: 'Phase5 Admin' } },
      { id: 2, email: 'op5@valleysecurity.in', password: opHash, role: 'ID_CARD_OPERATOR', isActive: true, data: { name: 'Phase5 Operator' } },
      { id: 3, email: 'viewer5@valleysecurity.in', password: viewerHash, role: 'VIEWER', isActive: true, data: { name: 'Phase5 Viewer' } }
    ],
    settings: {
      departments: ['SKIMS SOURA', 'GMC SRINAGAR', 'NIFT'],
      designations: ['Security Guard', 'Security Supervisor'],
      manpowerTypes: ['Security Force'],
      site_enabled: true,
      initial_seeding_done: true
    }
  };

  fs.writeFileSync(dbPath, JSON.stringify(seedDb, null, 2), 'utf8');
  fs.writeFileSync(
    photosPath,
    JSON.stringify({
      'VSA-5001': { photo: TINY_PNG_DATA_URI, signature: TINY_PNG_DATA_URI },
      'VSA-5002': { photo: TINY_PNG_DATA_URI, signature: TINY_PNG_DATA_URI },
      'VSA-5003': { photo: TINY_PNG_DATA_URI, signature: '' },
      'VSA-5004': { photo: TINY_PNG_DATA_URI, signature: '' }
    }),
    'utf8'
  );

  const serverProc = spawn('node', ['server.js'], {
    cwd: __dirname,
    env: {
      ...process.env,
      PORT: String(PORT),
      NODE_ENV: 'test',
      VSA_TEST_MODE: '1',
      VSA_TEST_DB_PATH: dbPath,
      VSA_TEST_PHOTOS_PATH: photosPath,
      JWT_SECRET: 'phase5-jwt-test-secret-0123456789'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let chromeProc = null;
  let cdp = null;

  try {
    await waitForHealth();
    const adminLogin = await loginRole('admin5@valleysecurity.in', adminPass);
    const opLogin = await loginRole('op5@valleysecurity.in', opPass);
    const viewerLogin = await loginRole('viewer5@valleysecurity.in', viewerPass);
    check(adminLogin.ok && opLogin.ok && viewerLogin.ok, 'Authenticated ADMIN, ID_CARD_OPERATOR, and VIEWER roles');

    const headersFor = (cookie) => ({
      'Content-Type': 'application/json',
      Cookie: cookie,
      Origin: BASE_URL
    });

    // 1. Test ALL 7 authoritative verdicts + unauthorized tamper
    const vValidRes = await fetch(`${BASE_URL}/api/verify-card?id=VSA-5001&token=tok-vsa-5001-active`);
    const vValid = await vValidRes.json();
    check(
      vValidRes.status === 200 && vValid.valid === true && vValid.verdict === 'VALID' && vValid.card?.cardUid === 'CARD-VSA-5001-01',
      'GET /api/verify-card returns VALID (200) for active non-expired guard & card'
    );
    assertNoPrivatePii(vValid, 'VALID payload');

    const vExpiredRes = await fetch(`${BASE_URL}/api/verify-card?id=VSA-5002&token=tok-vsa-5002-expired`);
    const vExpired = await vExpiredRes.json();
    check(
      vExpiredRes.status === 200 && vExpired.valid === false && vExpired.verdict === 'EXPIRED' && !vExpired.guard?.photo,
      'GET /api/verify-card returns EXPIRED (valid=false, no active photo) for expired card'
    );
    assertNoPrivatePii(vExpired, 'EXPIRED payload');

    const vPendingRes = await fetch(`${BASE_URL}/api/verify-card?id=VSA-5003&token=tok-vsa-5003-pending`);
    const vPending = await vPendingRes.json();
    check(
      vPendingRes.status === 200 && vPending.valid === false && vPending.verdict === 'PENDING_VERIFICATION',
      'GET /api/verify-card returns PENDING_VERIFICATION for unverified guard'
    );

    const vInactiveRes = await fetch(`${BASE_URL}/api/verify-card?id=VSA-5004&token=tok-vsa-5004-fired`);
    const vInactive = await vInactiveRes.json();
    check(
      vInactiveRes.status === 200 && vInactive.valid === false && vInactive.verdict === 'INACTIVE_EMPLOYEE',
      'GET /api/verify-card returns INACTIVE_EMPLOYEE for Fired/inactive guard'
    );

    const vInvalidIdRes = await fetch(`${BASE_URL}/api/verify-card?id=${encodeURIComponent('bad$id!')}&token=abc`);
    const vInvalidId = await vInvalidIdRes.json();
    check(
      vInvalidIdRes.status === 400 && vInvalidId.verdict === 'INVALID_ID',
      'GET /api/verify-card rejects malformed ID with 400 INVALID_ID'
    );

    const vNotFoundRes = await fetch(`${BASE_URL}/api/verify-card?id=VSA-999999&token=abc`);
    const vNotFound = await vNotFoundRes.json();
    check(
      vNotFoundRes.status === 401 && vNotFound.verdict === 'UNAUTHORIZED' && !vNotFound.guard,
      'GET /api/verify-card conceals unknown IDs using the same 401 response'
    );

    const vTamperRes = await fetch(`${BASE_URL}/api/verify-card?id=VSA-5001&token=forged-tamper-token`);
    const vTamper = await vTamperRes.json();
    check(
      vTamperRes.status === 401 && vTamper.verdict === 'UNAUTHORIZED',
      'GET /api/verify-card rejects forged token with 401 UNAUTHORIZED'
    );

    // 2. RBAC verification on replace/revoke
    check(
      (await fetch(`${BASE_URL}/api/employees/VSA-5001/replace-card`, {
        method: 'POST',
        headers: headersFor(viewerLogin.cookie),
        body: JSON.stringify({ reasonCode: 'LOST' })
      })).status === 403,
      'VIEWER blocked from replacing ID card (403)'
    );
    check(
      (await fetch(`${BASE_URL}/api/employees/VSA-5001/revoke-card`, {
        method: 'POST',
        headers: headersFor(opLogin.cookie),
        body: JSON.stringify({ reasonCode: 'ADMIN_REVOKED' })
      })).status === 403,
      'ID_CARD_OPERATOR blocked from revoking ID card without cards:revoke (403)'
    );

    // 3. Lost Card Replacement workflow -> immediate old QR invalidation
    const replRes = await fetch(`${BASE_URL}/api/employees/VSA-5001/replace-card`, {
      method: 'POST',
      headers: headersFor(opLogin.cookie),
      body: JSON.stringify({ reasonCode: 'LOST', reasonDetails: 'Lost during night shift', validityYears: 3 })
    });
    const replData = await replRes.json();
    const card2Token = replData.card?.qrToken;
    check(
      replRes.status === 200 &&
        replData.success &&
        replData.card?.cardUid === 'CARD-VSA-5001-02' &&
        card2Token &&
        card2Token !== 'tok-vsa-5001-active',
      'POST /api/employees/VSA-5001/replace-card issues CARD-VSA-5001-02 with new QR token'
    );

    const scanOldAfterReplaceRes = await fetch(`${BASE_URL}/api/verify-card?id=VSA-5001&token=tok-vsa-5001-active`);
    const scanOldAfterReplace = await scanOldAfterReplaceRes.json();
    check(
      scanOldAfterReplaceRes.status === 200 &&
        scanOldAfterReplace.valid === false &&
        scanOldAfterReplace.verdict === 'REVOKED' &&
        scanOldAfterReplace.card?.replacedByCardUid === 'CARD-VSA-5001-02' &&
        !scanOldAfterReplace.guard?.photo,
      'Replaced old QR token immediately returns REVOKED referencing CARD-VSA-5001-02 with zero photo/PII'
    );
    assertNoPrivatePii(scanOldAfterReplace, 'REVOKED payload');

    check(
      (await fetch(`${BASE_URL}/api/employees/VSA-5001?token=tok-vsa-5001-active`)).status === 401 &&
        (await fetch(`${BASE_URL}/api/employees/VSA-5001/photo?token=tok-vsa-5001-active`)).status === 401,
      'Old replaced QR token immediately rejected with 401 on legacy employee lookup and photo route'
    );

    const scanCard2Res = await fetch(`${BASE_URL}/api/verify-card?id=VSA-5001&token=${encodeURIComponent(card2Token)}`);
    const scanCard2 = await scanCard2Res.json();
    check(
      scanCard2Res.status === 200 && scanCard2.valid === true && scanCard2.verdict === 'VALID' && scanCard2.card?.cardNumber === 2,
      'Replacement card #2 token verifies as VALID immediately'
    );

    // 4. Card Renewal of Expired VSA-5002 with rotateToken: true
    const renRes = await fetch(`${BASE_URL}/api/employees/VSA-5002/renew-card`, {
      method: 'POST',
      headers: headersFor(adminLogin.cookie),
      body: JSON.stringify({ validityYears: 2, renewalFee: 100, paymentMethod: 'UPI', rotateToken: true })
    });
    const renData = await renRes.json();
    const renewedToken = renData.card?.qrToken;
    check(
      renRes.status === 200 && renData.success && renewedToken && renewedToken !== 'tok-vsa-5002-expired',
      'POST /api/employees/VSA-5002/renew-card with rotateToken=true issues renewed card'
    );
    const verifyRenewed = await (await fetch(`${BASE_URL}/api/verify-card?id=VSA-5002&token=${encodeURIComponent(renewedToken)}`)).json();
    check(verifyRenewed.valid === true && verifyRenewed.verdict === 'VALID', 'Renewed VSA-5002 new QR verifies as VALID');
    const verifyOld5002 = await (await fetch(`${BASE_URL}/api/verify-card?id=VSA-5002&token=tok-vsa-5002-expired`)).json();
    check(verifyOld5002.valid === false && verifyOld5002.verdict === 'REVOKED', 'Old expired VSA-5002 token returns REVOKED after rotation');

    // 5. Explicit Admin Revocation of VSA-5001 active card #2
    const revRes = await fetch(`${BASE_URL}/api/employees/VSA-5001/revoke-card`, {
      method: 'POST',
      headers: headersFor(adminLogin.cookie),
      body: JSON.stringify({ reasonCode: 'ADMIN_REVOKED', reasonDetails: 'Security audit revoke test' })
    });
    const revData = await revRes.json();
    check(revRes.status === 200 && revData.revokedCard?.status === 'REVOKED', 'POST /api/employees/VSA-5001/revoke-card revokes CARD-VSA-5001-02');

    const scanRevokedCard2 = await (await fetch(`${BASE_URL}/api/verify-card?id=VSA-5001&token=${encodeURIComponent(card2Token)}`)).json();
    check(
      scanRevokedCard2.valid === false && scanRevokedCard2.verdict === 'REVOKED',
      'Revoked card #2 token immediately returns REVOKED on verification page API'
    );
    check(
      (await fetch(`${BASE_URL}/api/employees/VSA-5001/photo?token=${encodeURIComponent(card2Token)}`)).status === 401,
      'Revoked card #2 token immediately fails photo access with 401'
    );

    const cardsHistRes = await fetch(`${BASE_URL}/api/employees/VSA-5001/cards`, { headers: headersFor(adminLogin.cookie) });
    const cardsHist = await cardsHistRes.json();
    check(
      cardsHistRes.status === 200 &&
        Array.isArray(cardsHist.cards) && cardsHist.cards.length === 2 &&
        Array.isArray(cardsHist.revocations) && cardsHist.revocations.length >= 2 &&
        Array.isArray(cardsHist.verifications) && cardsHist.verifications.length >= 4 &&
        cardsHist.cards.every((c) => !('qrToken' in c)),
      'GET /api/employees/VSA-5001/cards returns card ledger, revocations, and verification logs without exposing qrToken'
    );

    // 6. Real Headless Chrome CDP Browser Verification
    const chromePath = findChromeExecutable();
    if (!chromePath) throw new Error('Chrome/Edge executable not found for headless verification');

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
    await cdp.send('Runtime.enable');

    const runtimeErrors = [];
    cdp.on('Runtime.exceptionThrown', (p) => {
      runtimeErrors.push(p.exceptionDetails?.text || 'Uncaught runtime exception');
    });

    // 6a. verification.html -> REVOKED badge on VSA-5001 old card
    await cdp.send('Page.navigate', { url: `${BASE_URL}/verification.html?id=VSA-5001&token=${encodeURIComponent(card2Token)}` });
    let revText = '';
    for (let i = 0; i < 30; i++) {
      revText = await cdp.evaluate("document.getElementById('portal-content')?.innerText || ''");
      if (revText.includes('CARD REVOKED')) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    check(revText.includes('CARD REVOKED') && revText.includes('CARD-VSA-5001-02'), 'Browser verification.html clearly displays REVOKED card alert & serial');

    // 6b. verification.html -> VALID badge + countdown on renewed VSA-5002
    await cdp.send('Page.navigate', { url: `${BASE_URL}/verification.html?id=VSA-5002&token=${encodeURIComponent(renewedToken)}` });
    let validText = '';
    for (let i = 0; i < 30; i++) {
      validText = await cdp.evaluate("document.getElementById('portal-content')?.innerText || ''");
      if (validText.toUpperCase().includes('ACTIVE GUARD (VERIFIED)') && validText.toUpperCase().includes('DAYS')) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    check(
      validText.toUpperCase().includes('ACTIVE GUARD (VERIFIED)') && validText.toUpperCase().includes('HILAL AHMAD DAR') && !validText.includes('123456789012'),
      'Browser verification.html renders VALID badge, live countdown, and masks sensitive PII'
    );

    // 6c. verification.html -> INVALID_ID on malformed ID
    await cdp.send('Page.navigate', { url: `${BASE_URL}/verification.html?id=bad$id!&token=abc` });
    let badIdText = '';
    for (let i = 0; i < 25; i++) {
      badIdText = await cdp.evaluate("document.getElementById('portal-content')?.innerText || ''");
      if (badIdText.includes('Invalid ID Format')) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    check(badIdText.includes('Invalid ID Format'), 'Browser verification.html renders Invalid ID Format for malformed ID');

    // 6d. Admin UI -> Employee Profile Modal Card Ledger & Replace Action
    await cdp.send('Page.navigate', { url: `${BASE_URL}/login.html` });
    await new Promise((r) => setTimeout(r, 700));
    await cdp.evaluate(`
      (async () => {
        const res = await fetch('/api/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'admin5@valleysecurity.in', password: '${adminPass}' })
        });
        const data = await res.json();
        sessionStorage.setItem('currentUser', JSON.stringify(data.user));
      })()
    `);
    await cdp.send('Page.navigate', { url: `${BASE_URL}/#directory` });
    let profileReady = false;
    for (let i = 0; i < 35; i++) {
      const exists = await cdp.evaluate("typeof openEmployeeProfile === 'function'");
      if (exists) {
        profileReady = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    check(profileReady, 'Admin app.js hydrated openEmployeeProfile cleanly');

    await cdp.evaluate("openEmployeeProfile('VSA-5001', 'history')");
    let histTabHtml = '';
    for (let i = 0; i < 30; i++) {
      histTabHtml = await cdp.evaluate("document.getElementById('emp-profile-tab-content')?.innerHTML || ''");
      if (histTabHtml.includes('CARD-VSA-5001-02')) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    const replaceBtnHeight = await cdp.evaluate("document.getElementById('btn-profile-replace-card')?.getBoundingClientRect().height || 0");
    const revokeBtnHeight = await cdp.evaluate("document.getElementById('btn-profile-revoke-card')?.getBoundingClientRect().height || 0");
    check(
      histTabHtml.includes('Issued ID Cards Ledger') &&
        histTabHtml.includes('ID Card Revocations') &&
        histTabHtml.includes('Recent QR Verification Scans'),
      'Employee Profile History tab displays Issued Cards Ledger, Revocations & QR Scan Logs'
    );
    check(
      replaceBtnHeight >= 44 && revokeBtnHeight >= 44,
      `Replace (${replaceBtnHeight}px) and Revoke (${revokeBtnHeight}px) buttons meet >=44px touch target`
    );

    // Trigger Replace Lost/Damaged Card through Admin modal in Chrome
    await cdp.evaluate(`
      document.getElementById('btn-profile-replace-card').click();
      document.getElementById('card-action-reason-code').value = 'DAMAGED';
      document.getElementById('card-action-reason-details').value = 'Chrome CDP UI replacement';
      document.getElementById('btn-submit-card-action').click();
    `);
    let card3Seen = false;
    for (let i = 0; i < 30; i++) {
      const txt = await cdp.evaluate("document.getElementById('emp-profile-tab-content')?.innerHTML || ''");
      if (txt.includes('CARD-VSA-5001-03')) {
        card3Seen = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    check(card3Seen, 'Submitting Card Action Modal issues CARD-VSA-5001-03 and refreshes Profile Ledger');
    check(runtimeErrors.length === 0, `Zero uncaught browser runtime exceptions (found ${runtimeErrors.length})`);

    // 7. Scan Rate Limiting Verification (must trigger HTTP 429 RATE_LIMITED beyond 30/min)
    let hitRateLimit = false;
    for (let i = 0; i < 35; i++) {
      const rlRes = await fetch(`${BASE_URL}/api/verify-card?id=VSA-5002&token=${encodeURIComponent(renewedToken)}`);
      if (rlRes.status === 429) {
        const rlBody = await rlRes.json().catch(() => ({}));
        if (rlBody.verdict === 'RATE_LIMITED') {
          hitRateLimit = true;
          break;
        }
      }
    }
    check(hitRateLimit, 'Excess QR verification bursts cleanly throttled with HTTP 429 RATE_LIMITED');
  } finally {
    if (cdp) await cdp.close();
    if (chromeProc && !chromeProc.killed) chromeProc.kill();
    if (serverProc && !serverProc.killed) serverProc.kill();
    await new Promise((r) => setTimeout(r, 350));
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 }); } catch (_) {}
  }
}

(async () => {
  try {
    await runUnitAndStaticChecks();
    await runApiAndBrowserChecks();
  } catch (err) {
    console.error('Fatal error in Phase 5 suite:', err);
    failed++;
  }
  console.log(`\nPhase 5 Summary: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
})();
