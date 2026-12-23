/**
 * Focused verification suite for VSA-1526 Creator Edition QR verification.
 * Strictly isolated via VSA_TEST_MODE=1 using a temp JSON DB and temp photos.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const { spawn } = require('child_process');
const bcrypt = require('bcrypt');

const PORT = 3994;
const CDP_PORT = 9226;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const SCREENSHOT_PATH = process.env.CREATOR_SCREENSHOT_PATH || '';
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
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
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
      if (res.ok) return;
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Creator test server failed to start');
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
  return {
    send(method, params = {}) {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params }));
      });
    },
    on(method, fn) {
      if (!listeners.has(method)) listeners.set(method, []);
      listeners.get(method).push(fn);
    },
    async evaluate(expression) {
      const res = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (res.exceptionDetails) throw new Error(res.exceptionDetails.text || JSON.stringify(res.exceptionDetails));
      return res.result?.value;
    },
    async close() { try { ws.close(); } catch (_) {} }
  };
}

async function run() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-creator-'));
  const dbPath = path.join(tmpDir, 'db.json');
  const photosPath = path.join(tmpDir, 'photos.json');
  const chromeUserDir = path.join(tmpDir, 'chrome-prof');
  fs.mkdirSync(chromeUserDir, { recursive: true });

  const todayIso = new Date().toISOString().slice(0, 10);
  const adminPass = 'CreatorAdmin!99';
  const adminHash = await bcrypt.hash(adminPass, 6);

  const seedDb = {
    employees: [
      {
        id: 'VSA-1526',
        employeeCode: 'VSA-1526',
        name: 'Salim Bhat',
        fullName: 'Salim Bhat',
        fatherName: 'Private Father',
        department: 'Valley Security Service Agency',
        designation: 'Administrative Controller',
        status: 'Active',
        canonicalStatus: 'ACTIVE',
        joiningDate: todayIso,
        cardIssueDate: todayIso,
        cardValidity: 3,
        mobile: '6006495505',
        currentAddress: 'Nowgam Private Address',
        secureToken: 'tok-vsa-1526-valid',
        documents: { photo: '/api/employees/VSA-1526/photo', aadhaar: 'Verified', pan: 'Verified', policeVerification: 'Verified' }
      },
      {
        id: 'VSA-5001',
        employeeCode: 'VSA-5001',
        name: 'Regular Guard',
        fullName: 'Regular Guard',
        department: 'SKIMS SOURA',
        designation: 'Security Guard',
        status: 'Active',
        canonicalStatus: 'ACTIVE',
        joiningDate: todayIso,
        cardIssueDate: todayIso,
        cardValidity: 3,
        secureToken: 'tok-vsa-5001-valid',
        documents: { photo: '/api/employees/VSA-5001/photo', aadhaar: 'Verified', pan: 'Verified', policeVerification: 'Verified' }
      },
      {
        id: 'VSA-1526-EXP',
        employeeCode: 'VSA-1526-EXP',
        name: 'Salim Expired',
        department: 'HQ',
        designation: 'Admin',
        status: 'Active',
        canonicalStatus: 'ACTIVE',
        joiningDate: '2020-01-01',
        cardIssueDate: '2020-01-01',
        cardValidity: 1,
        secureToken: 'tok-vsa-1526-exp',
        documents: { photo: '/api/employees/VSA-1526-EXP/photo' }
      }
    ],
    id_cards: [],
    id_card_revocations: [],
    id_card_verifications: [
      { id: 1, cardId: null, employeeId: 'VSA-1526', verdict: 'VALID', tokenMatched: true, verifiedAt: new Date(Date.now() - 86400000 * 10).toISOString() },
      { id: 2, cardId: null, employeeId: 'VSA-1526', verdict: 'VALID', tokenMatched: true, verifiedAt: new Date(Date.now() - 86400000 * 5).toISOString() },
      { id: 3, cardId: null, employeeId: 'VSA-1526', verdict: 'VALID', tokenMatched: true, verifiedAt: new Date(Date.now() - 86400000 * 5).toISOString() },
      { id: 4, cardId: null, employeeId: 'VSA-1526', verdict: 'VALID', tokenMatched: true, verifiedAt: new Date(Date.now() - 86400000 * 2).toISOString() },
      { id: 5, cardId: null, employeeId: 'VSA-1526', verdict: 'VALID', tokenMatched: true, verifiedAt: new Date(Date.now() - 86400000 * 1).toISOString() }
    ],
    users: [
      { id: 1, email: 'admin@valleysecurity.in', password: adminHash, role: 'ADMIN', isActive: true, data: { name: 'Test Admin' } }
    ],
    settings: { departments: ['HQ'], designations: ['Admin'], manpowerTypes: ['Security Force'], site_enabled: true, initial_seeding_done: true }
  };

  let photoData = TINY_PNG_DATA_URI;
  const userPhoto = process.env.CREATOR_PREVIEW_PHOTO || '';
  if (userPhoto && fs.existsSync(userPhoto)) {
    photoData = 'data:image/png;base64,' + fs.readFileSync(userPhoto).toString('base64');
  }

  fs.writeFileSync(dbPath, JSON.stringify(seedDb, null, 2), 'utf8');
  fs.writeFileSync(photosPath, JSON.stringify({
    'VSA-1526': { photo: photoData, signature: '' },
    'VSA-5001': { photo: TINY_PNG_DATA_URI, signature: '' },
    'VSA-1526-EXP': { photo: TINY_PNG_DATA_URI, signature: '' }
  }), 'utf8');

  const serverProc = spawn('node', ['server.js'], {
    cwd: __dirname,
    env: {
      ...process.env,
      PORT: String(PORT),
      NODE_ENV: 'test',
      VSA_TEST_MODE: '1',
      VSA_TEST_DB_PATH: dbPath,
      VSA_TEST_PHOTOS_PATH: photosPath,
      VSA_CREATOR_EMPLOYEE_ID: 'VSA-1526',
      JWT_SECRET: 'creator-test-jwt-secret-0123456789'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let chromeProc = null;
  let cdp = null;

  try {
    await waitForHealth();

    // (a) Valid VSA-1526 token returns creatorEdition + real count + real SHA-256 ref + zero PII
    const r1 = await fetch(`${BASE_URL}/api/verify-card?id=VSA-1526&token=tok-vsa-1526-valid`);
    const p1 = await r1.json();
    check(
      r1.status === 200 && p1.verdict === 'VALID' && p1.creatorEdition?.edition === '№ 001' &&
      /^[0-9A-F]{4}-[0-9A-F]{4}$/.test(p1.creatorEdition?.shaFingerprint || '') &&
      p1.creatorEdition?.verifiedScans >= 6 && Array.isArray(p1.creatorEdition?.dailyScans) &&
      p1.creatorEdition.dailyScans.length === 36,
      'Valid VSA-1526 returns creatorEdition with real SHA-256 ref and scan stats (36-day buckets)'
    );
    const serialized = JSON.stringify(p1);
    check(
      !serialized.includes('6006495505') && !serialized.includes('Nowgam') && !serialized.includes('Private Father'),
      'Explicit PII fields (mobile, address, fatherName) absent from VSA-1526 response'
    );

    // (b) Forged / missing token denied with zero creatorEdition
    const rBad = await fetch(`${BASE_URL}/api/verify-card?id=VSA-1526&token=wrong-token`);
    const pBad = await rBad.json();
    check(rBad.status === 401 && !pBad.creatorEdition, 'Forged token for VSA-1526 returns 401 with zero creatorEdition');

    const rMiss = await fetch(`${BASE_URL}/api/verify-card?id=VSA-1526`);
    const pMiss = await rMiss.json();
    check(rMiss.status === 401 && !pMiss.creatorEdition, 'Missing token for VSA-1526 returns 401 with zero creatorEdition');

    // (d) Other valid employee never receives creatorEdition
    const rOther = await fetch(`${BASE_URL}/api/verify-card?id=VSA-5001&token=tok-vsa-5001-valid`);
    const pOther = await rOther.json();
    check(rOther.status === 200 && pOther.verdict === 'VALID' && !pOther.creatorEdition, 'Regular employee VSA-5001 receives zero creatorEdition');

    // Real Chrome CDP mobile render + screenshot + modal test
    const chromePath = findChromeExecutable();
    if (!chromePath) throw new Error('Chrome/Edge not found');
    chromeProc = spawn(chromePath, [
      '--headless=new', '--disable-gpu', '--no-sandbox',
      `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${chromeUserDir}`, 'about:blank'
    ], { stdio: 'ignore' });

    let targets = null;
    for (let i = 0; i < 30; i++) {
      try {
        targets = await httpGetJson(`http://127.0.0.1:${CDP_PORT}/json`);
        if (Array.isArray(targets) && targets.length > 0) break;
      } catch (_) {}
      await new Promise((r) => setTimeout(r, 200));
    }
    cdp = await createCdpClient((targets.find((t) => t.type === 'page') || targets[0]).webSocketDebuggerUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });

    const runtimeErrors = [];
    cdp.on('Runtime.exceptionThrown', (p) => runtimeErrors.push(p.exceptionDetails?.text || 'error'));

    await cdp.send('Page.navigate', { url: `${BASE_URL}/verification.html?id=VSA-1526&token=tok-vsa-1526-valid` });
    let loaded = false;
    for (let i = 0; i < 40; i++) {
      const ok = await cdp.evaluate("Boolean(document.querySelector('.cs-shell') && document.querySelector('.cs-portrait-frame img')?.complete)");
      if (ok) { loaded = true; break; }
      await new Promise((r) => setTimeout(r, 150));
    }
    await new Promise((r) => setTimeout(r, 350));

    const metrics = await cdp.evaluate(`({
      creatorMode: document.body.classList.contains('creator-mode'),
      overflowX: document.documentElement.scrollWidth - window.innerWidth,
      firstName: document.querySelector('.cs-split-left')?.innerText || '',
      bpCells: document.querySelectorAll('.cs-bp-cell').length,
      logoLoaded: (document.querySelector('.cs-shield-btn img')?.naturalWidth || 0) > 0,
      photoLoaded: (document.querySelector('.cs-portrait-frame img')?.naturalWidth || 0) > 0,
      certText: document.querySelector('.cs-cert-card')?.innerText || ''
    })`);
    check(loaded && metrics.creatorMode && metrics.firstName.toUpperCase() === 'SALIM' && metrics.certText.toUpperCase().includes('OFFICIAL VERIFICATION RESOLVED'), 'Browser renders Swiss Synthesis Creator Edition for valid VSA-1526');
    check(metrics.overflowX <= 1, `No horizontal overflow on 390px phone (delta=${metrics.overflowX}px)`);
    check(metrics.bpCells === 4 && metrics.logoLoaded && metrics.photoLoaded, 'VSA shield, portrait photo, and 4 blueprint cells rendered cleanly');

    if (SCREENSHOT_PATH) {
      const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
      fs.mkdirSync(path.dirname(SCREENSHOT_PATH), { recursive: true });
      fs.writeFileSync(SCREENSHOT_PATH, Buffer.from(shot.data, 'base64'));
      console.log(`  INFO: Saved screenshot to ${SCREENSHOT_PATH}`);

      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 660, height: 1080, deviceScaleFactor: 2, mobile: false });
      await new Promise((r) => setTimeout(r, 250));
      const dShot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
      const dPath = SCREENSHOT_PATH.replace(/\.png$/i, '_desktop.png');
      fs.writeFileSync(dPath, Buffer.from(dShot.data, 'base64'));
      console.log(`  INFO: Saved desktop screenshot to ${dPath}`);
    }

    // Modal open + Escape close
    await cdp.evaluate("document.getElementById('creator-verified-trigger').click()");
    const modalOpen = await cdp.evaluate("Boolean(document.getElementById('creator-record-modal')?.innerText.toUpperCase().includes('OFFICIAL CARD RECORD'))");
    check(modalOpen, 'Clicking Official Verification Resolved certificate opens Official Card Record modal');
    await cdp.evaluate("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))");
    const modalClosed = await cdp.evaluate("!document.getElementById('creator-record-modal')");
    check(modalClosed, 'Pressing Escape closes Official Card Record modal');

    // Other employee renders standard emerald card (not creator-mode)
    await cdp.send('Page.navigate', { url: `${BASE_URL}/verification.html?id=VSA-5001&token=tok-vsa-5001-valid` });
    let regOk = false;
    for (let i = 0; i < 30; i++) {
      const txt = await cdp.evaluate("document.getElementById('portal-content')?.innerText || ''");
      if (txt.toUpperCase().includes('ACTIVE GUARD (VERIFIED)')) { regOk = true; break; }
      await new Promise((r) => setTimeout(r, 150));
    }
    const stillCreator = await cdp.evaluate("document.body.classList.contains('creator-mode')");
    check(regOk && !stillCreator, 'Regular employee VSA-5001 renders standard guard screen (no creator-mode)');

    // (c) Revoked VSA-1526 hides creatorEdition immediately
    const loginRes = await fetch(`${BASE_URL}/api/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@valleysecurity.in', password: adminPass })
    });
    const cookie = (loginRes.headers.get('set-cookie') || '').match(/auth_token=([^;]+)/)?.[0] || '';
    const revRes = await fetch(`${BASE_URL}/api/employees/VSA-1526/revoke-card`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: BASE_URL },
      body: JSON.stringify({ reasonCode: 'ADMIN_REVOKED', reasonDetails: 'Creator revocation test' })
    });
    check(revRes.status === 200, 'Admin can revoke VSA-1526 card');
    const afterRev = await (await fetch(`${BASE_URL}/api/verify-card?id=VSA-1526&token=tok-vsa-1526-valid`)).json();
    check(afterRev.verdict === 'REVOKED' && !afterRev.creatorEdition, 'Revoked VSA-1526 hides creatorEdition immediately');

    check(runtimeErrors.length === 0, `Zero uncaught runtime errors (found ${runtimeErrors.length})`);
  } finally {
    if (cdp) await cdp.close();
    if (chromeProc && !chromeProc.killed) chromeProc.kill();
    if (serverProc && !serverProc.killed) serverProc.kill();
    await new Promise((r) => setTimeout(r, 300));
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 }); } catch (_) {}
  }

  console.log(`\nCreator Edition Summary: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error('Fatal:', err);
  process.exit(1);
});
