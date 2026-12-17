/**
 * Verification Suite: Per-Project Allowed Designations & Kashmir University Restriction
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const bcrypt = require('bcrypt');

const ROOT = __dirname;
const TEST_PORT = 3994;
const CDP_PORT = 9232;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;

const TINY_PNG_DATA_URI =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

let passed = 0;
let failed = 0;

function check(cond, label) {
  if (cond) {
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
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('Test server failed to start');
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
  ws.addEventListener('message', (evt) => {
    const msg = JSON.parse(String(evt.data));
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      else resolve(msg.result);
    }
  });

  function send(method, params = {}) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async function evaluate(expression) {
    const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Eval error');
    }
    return res.result ? res.result.value : undefined;
  }

  async function close() {
    try { ws.close(); } catch (_) {}
  }

  return { send, evaluate, close };
}

async function main() {
  console.log('\n[Per-Project Designations & Kashmir University Verification]');
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-proj-desig-'));
  const tempDbPath = path.join(tempDir, 'db.json');
  const tempPhotosPath = path.join(tempDir, 'photos.json');
  const chromeUserDir = path.join(tempDir, 'chrome-profile');
  fs.mkdirSync(chromeUserDir, { recursive: true });

  const adminPassword = 'ProjDesig#2026!';
  const adminHash = await bcrypt.hash(adminPassword, 10);

  const initialDb = {
    employees: [],
    clients: [],
    templates: [{ id: 'tpl-default', name: 'Default Card', layout: 'horizontal' }],
    departments: ['Kashmir University', 'SKIMS Soura', 'NIFT'],
    designations: ['Security Guard', 'Supervisor', 'Sanitation Worker', 'Helper'],
    manpowerTypes: ['Unarmed Guard'],
    users: [
      {
        id: 1,
        email: 'adminproj@valleysecurity.in',
        name: 'Proj Admin',
        role: 'SUPER_ADMIN',
        password: adminHash,
        active: true,
        createdAt: new Date().toISOString()
      }
    ],
    deployment_projects: [
      {
        id: 'proj_ku_legacy',
        name: 'Kashmir University Registration 2026',
        slug: 'kashmir-university',
        data: {
          clientName: 'University of Kashmir',
          location: 'Hazratbal, Srinagar',
          department: 'Kashmir University',
          designation: 'Security Guard',
          targetGuards: 80,
          status: 'Active'
        }
      },
      {
        id: 'proj_skims_std',
        name: 'SKIMS Security 2026',
        slug: 'skims-security-2026',
        data: {
          clientName: 'SKIMS Soura',
          location: 'Srinagar',
          department: 'SKIMS Soura',
          designation: 'Security Guard',
          targetGuards: 40,
          status: 'Active'
        }
      }
    ],
    notifications: [],
    audit_logs: []
  };

  fs.writeFileSync(tempDbPath, JSON.stringify(initialDb, null, 2));
  fs.writeFileSync(tempPhotosPath, JSON.stringify({}, null, 2));

  const childEnv = {
    ...process.env,
    PORT: String(TEST_PORT),
    VSA_TEST_MODE: '1',
    VSA_TEST_DB_PATH: tempDbPath,
    VSA_TEST_PHOTOS_PATH: tempPhotosPath,
    JWT_SECRET: 'proj-desig-secret-key-at-least-32-chars',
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

    // 1. Public API checks
    const kuInfoRes = await fetch(`${BASE_URL}/api/public/project-info/kashmir-university`);
    const kuInfo = await kuInfoRes.json();
    check(
      kuInfoRes.ok &&
        JSON.stringify(kuInfo.allowedDesignations) === JSON.stringify(['Sanitation Worker', 'Helper']) &&
        kuInfo.designation === 'Sanitation Worker',
      'Kashmir University project-info resolves ONLY ["Sanitation Worker", "Helper"]'
    );

    const skimsInfoRes = await fetch(`${BASE_URL}/api/public/project-info/skims-security-2026`);
    const skimsInfo = await skimsInfoRes.json();
    check(
      skimsInfoRes.ok && Array.isArray(skimsInfo.allowedDesignations) && skimsInfo.allowedDesignations.length === 0,
      'Standard SKIMS project keeps unrestricted allowedDesignations: []'
    );

    // 2. Backend enforcement on /api/public/register
    const rejectRes = await fetch(`${BASE_URL}/api/public/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Aarif Lone',
        mobile: '9906001122',
        department: 'Kashmir University',
        designation: 'Security Guard',
        deploymentProjectSlug: 'kashmir-university',
        photoBase64: TINY_PNG_DATA_URI
      })
    });
    check(rejectRes.status === 400, `POST /api/public/register rejects disallowed designation on Kashmir Uni (status ${rejectRes.status})`);

    const acceptSwRes = await fetch(`${BASE_URL}/api/public/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Aarif Lone',
        mobile: '9906001123',
        department: 'Kashmir University',
        designation: 'sanitation worker',
        deploymentProjectSlug: 'kashmir-university',
        photoBase64: TINY_PNG_DATA_URI
      })
    });
    const acceptSw = await acceptSwRes.json();
    check(acceptSwRes.ok && acceptSw.success, 'POST /api/public/register accepts Sanitation Worker on Kashmir Uni');

    const acceptHelperRes = await fetch(`${BASE_URL}/api/public/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Zahoor Dar',
        mobile: '9906001124',
        department: 'Kashmir University',
        designation: 'Helper',
        deploymentProjectSlug: 'kashmir-university',
        photoBase64: TINY_PNG_DATA_URI
      })
    });
    const acceptHelper = await acceptHelperRes.json();
    check(acceptHelperRes.ok && acceptHelper.success, 'POST /api/public/register accepts Helper on Kashmir Uni');

    // 3. Create custom project with explicit allowedDesignations via authenticated Admin API
    const loginRes = await fetch(`${BASE_URL}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'adminproj@valleysecurity.in', password: adminPassword })
    });
    const cookie = (loginRes.headers.get('set-cookie') || '').match(/auth_token=([^;]+)/)?.[1];
    check(loginRes.ok && Boolean(cookie), 'Authenticated as Super Admin');

    const createCustomRes = await fetch(`${BASE_URL}/api/deployment-projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: `auth_token=${cookie}` },
      body: JSON.stringify({
        name: 'Airport Screening 2026',
        clientName: 'AAI Srinagar',
        targetGuards: 25,
        allowedDesignations: ['Supervisor', 'Helper']
      })
    });
    const customCreated = await createCustomRes.json();
    check(
      createCustomRes.status === 201 &&
        JSON.stringify(customCreated.project?.allowedDesignations) === JSON.stringify(['Supervisor', 'Helper']),
      'POST /api/deployment-projects saves custom allowedDesignations'
    );

    // 4. Real Chrome UI checks on public/register.html
    const chromePath = findChromeExecutable();
    if (!chromePath) throw new Error('Chrome/Edge executable not found');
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
    cdp = await createCdpClient((targets.find((t) => t.type === 'page') || targets[0]).webSocketDebuggerUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');

    // Open Kashmir University registration link in browser
    await cdp.send('Page.navigate', { url: `${BASE_URL}/register.html?project=kashmir-university` });
    let kuOptions = [];
    let lockBadgeDisplay = '';
    for (let i = 0; i < 30; i++) {
      const state = await cdp.evaluate(`(() => {
        const badgeEl = document.getElementById('designation-lock-badge');
        return {
          opts: Array.from(document.querySelectorAll('#guard-designation option')).map(o => o.value),
          badge: badgeEl ? getComputedStyle(badgeEl).display : 'missing'
        };
      })()`);
      kuOptions = state.opts;
      lockBadgeDisplay = state.badge;
      if (kuOptions.length === 2 && kuOptions[0] === 'Sanitation Worker' && lockBadgeDisplay !== 'none' && lockBadgeDisplay !== 'missing') break;
      await new Promise((r) => setTimeout(r, 150));
    }
    check(
      JSON.stringify(kuOptions) === JSON.stringify(['Sanitation Worker', 'Helper']) && lockBadgeDisplay !== 'none' && lockBadgeDisplay !== 'missing',
      `Browser #guard-designation on ?project=kashmir-university shows ONLY ["Sanitation Worker", "Helper"] with lock badge (got ${JSON.stringify(kuOptions)}, badge=${lockBadgeDisplay})`
    );

    // Trigger resetRegistrationForm() and verify options stay restricted
    await cdp.evaluate("if (typeof resetRegistrationForm === 'function') resetRegistrationForm();");
    await new Promise((r) => setTimeout(r, 150));
    const kuAfterReset = await cdp.evaluate("Array.from(document.querySelectorAll('#guard-designation option')).map(o => o.value)");
    check(
      JSON.stringify(kuAfterReset) === JSON.stringify(['Sanitation Worker', 'Helper']),
      'Resetting registration form preserves Kashmir University 2-designation lock'
    );

    // Open custom Airport Screening project -> shows ONLY ["Supervisor", "Helper"]
    await cdp.send('Page.navigate', { url: `${BASE_URL}/register.html?project=${encodeURIComponent(customCreated.project.slug)}` });
    let customOptions = [];
    for (let i = 0; i < 30; i++) {
      customOptions = await cdp.evaluate("Array.from(document.querySelectorAll('#guard-designation option')).map(o => o.value)");
      if (JSON.stringify(customOptions) === JSON.stringify(['Supervisor', 'Helper'])) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    check(
      JSON.stringify(customOptions) === JSON.stringify(['Supervisor', 'Helper']),
      `Browser custom project renders ONLY ["Supervisor", "Helper"] (got ${JSON.stringify(customOptions)})`
    );

    // Open standard project link in browser -> unrestricted full list
    await cdp.send('Page.navigate', { url: `${BASE_URL}/register.html?project=skims-security-2026` });
    let skimsOptions = [];
    for (let i = 0; i < 30; i++) {
      skimsOptions = await cdp.evaluate("Array.from(document.querySelectorAll('#guard-designation option')).map(o => o.value)");
      if (skimsOptions.includes('Security Guard') && skimsOptions.includes('Supervisor')) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    check(
      skimsOptions.includes('Security Guard') && skimsOptions.length >= 4,
      `Standard project retains full designation list in browser (${JSON.stringify(skimsOptions)})`
    );

    // Open general /register.html (no project param) -> unrestricted full list
    await cdp.send('Page.navigate', { url: `${BASE_URL}/register.html` });
    let walkinOptions = [];
    for (let i = 0; i < 25; i++) {
      walkinOptions = await cdp.evaluate("Array.from(document.querySelectorAll('#guard-designation option')).map(o => o.value)");
      if (walkinOptions.includes('Security Guard') && walkinOptions.includes('Supervisor')) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    check(
      walkinOptions.includes('Security Guard') && walkinOptions.length >= 4,
      `General /register.html retains full designation list (${JSON.stringify(walkinOptions)})`
    );
  } finally {
    if (cdp) await cdp.close();
    if (chromeProc && !chromeProc.killed) chromeProc.kill();
    if (serverProc && !serverProc.killed) serverProc.kill();
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch (_) {}
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
