/**
 * Phase 4 ID Card Generation Engine Verification Suite (P4-01 & P4-02).
 * Verifies unified template schema & immutable design versioning, Sharp inline
 * asset compression, server vector PDF CR80/custom mm generation & ratio parity,
 * duplicate helper cleanup, DEF-IDC-01 project filtering, cropper aspect resolution,
 * and headless Chrome CDP E2E behavior under VSA_TEST_MODE=1.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const bcrypt = require('bcrypt');
const sharp = require('sharp');
const { PDFParse } = require('pdf-parse');

const templatesLib = require('./lib/templates');
const cardPdfRenderer = require('./services/cardPdfRenderer');

const ROOT = __dirname;
const TEST_PORT = 3998;
const CDP_PORT = 9230;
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

async function createLargeRandomPngDataUri(width = 720, height = 720) {
  const svg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0e3e2b"/><stop offset="100%" stop-color="#009688"/></linearGradient></defs>` +
    `<rect width="${width}" height="${height}" rx="80" fill="url(#g)"/>` +
    `<circle cx="${width / 2}" cy="${height / 2}" r="${Math.floor(width * 0.28)}" fill="#ffffff" fill-opacity="0.22"/>` +
    `</svg>`
  );
  const buf = await sharp(svg).png({ compressionLevel: 0 }).toBuffer();
  return `data:image/png;base64,${buf.toString('base64')}`;
}

async function waitForHealth(maxAttempts = 40) {
  for (let i = 0; i < maxAttempts; i++) {
    try {
      const res = await fetch(`${BASE_URL}/api/health`);
      if (res.ok) return await res.json();
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Phase 4 test server failed to become healthy within timeout');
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

async function runUnitAndStaticChecks() {
  console.log('\n[Phase 4 Unit & Static Checks]');

  // 1. Dimensions & CR80 precision
  const cr80H = templatesLib.resolveTemplateDimensions({ layout: 'horizontal' }, 'horizontal');
  check(cr80H.cardStandard === 'CR80' && cr80H.widthMm === 85.6 && cr80H.heightMm === 53.98, 'CR80 landscape resolves to 85.60 x 53.98 mm');
  check(Math.abs(cr80H.widthPt - 242.6456) < 0.05 && Math.abs(cr80H.heightPt - 153.014) < 0.05, `CR80 landscape PDF points exact (${cr80H.widthPt} x ${cr80H.heightPt} pt)`);

  const cr80V = templatesLib.resolveTemplateDimensions({ layout: 'vertical' }, 'vertical');
  check(cr80V.cardStandard === 'CR80_PORTRAIT' && cr80V.widthMm === 53.98 && cr80V.heightMm === 85.6, 'CR80 portrait resolves to 53.98 x 85.60 mm');

  const customDim = templatesLib.resolveTemplateDimensions({
    layout: 'horizontal',
    layouts: { horizontal: { width: 400, height: 600, elements: [] }, vertical: { width: 320, height: 500, elements: [] } }
  }, 'horizontal');
  check(customDim.cardStandard === 'CUSTOM' && customDim.widthMm > 60 && customDim.heightMm > 90, `Custom canvas (400x600) computes physical mm (${customDim.widthMm} x ${customDim.heightMm} mm)`);

  // 2. Classic -> Unified normalization & checksum determinism
  const unified = templatesLib.normalizeUnifiedTemplate({
    id: 'tpl-classic-mig',
    name: 'Classic Unwrapped',
    layout: 'horizontal',
    headerBgColor: '#1e3a8a',
    accentColor: '#0284c7'
  });
  check(
    unified.isVisualTemplate === true &&
      Array.isArray(unified.layouts?.horizontal?.elements) && unified.layouts.horizontal.elements.length >= 6 &&
      Array.isArray(unified.layouts?.horizontal?.backElements) && unified.layouts.horizontal.backElements.length >= 4 &&
      Array.isArray(unified.layouts?.vertical?.elements) && unified.layouts.vertical.elements.length >= 6,
    'normalizeUnifiedTemplate elevates Classic template to full dual-orientation UICE layouts + back face'
  );

  const hashA = templatesLib.computeTemplateChecksum(unified);
  const hashB = templatesLib.computeTemplateChecksum(JSON.parse(JSON.stringify(unified)));
  check(hashA === hashB && hashA.length === 64, 'computeTemplateChecksum produces deterministic SHA-256');

  // 3. Sharp inline asset compression (root + duplicated logoPreset nodes)
  const bigLogo = await createLargeRandomPngDataUri(720, 720);
  check(bigLogo.length > 120 * 1024, `Generated oversized synthetic PNG fixture (${bigLogo.length} bytes > 120KB)`);
  const bloatedTpl = templatesLib.normalizeUnifiedTemplate({
    id: 'tpl-bloat-unit',
    name: 'Bloated Unit',
    layout: 'horizontal',
    logo: bigLogo
  });
  const compRes = await templatesLib.compressTemplateInlineAssets(bloatedTpl, sharp);
  check(
    compRes.compressedBytes < compRes.originalBytes && compRes.compressedBytes < 120 * 1024,
    `compressTemplateInlineAssets shrunk multi-node inline PNG (${compRes.originalBytes}B -> ${compRes.compressedBytes}B)`
  );
  check(
    String(compRes.template.logo || '').startsWith('data:image/png;base64,'),
    'Compressed template retains valid PNG data URI'
  );

  // 4. PDF box parity & Vector PDF generation (front, duplex, bleed)
  const photoBox = cardPdfRenderer.computeElementPdfBox({ x: 22, y: 82, width: 106, height: 132 }, cr80H, 0);
  const xRatioCanvas = 22 / 500;
  const xRatioPdf = photoBox.x / cr80H.widthPt;
  const wRatioCanvas = 106 / 500;
  const wRatioPdf = photoBox.width / cr80H.widthPt;
  check(
    Math.abs(xRatioCanvas - xRatioPdf) < 0.0005 && Math.abs(wRatioCanvas - wRatioPdf) < 0.0005,
    'computeElementPdfBox maintains sub-millimeter 1:1 WYSIWYG ratio parity'
  );

  const sampleEmp = {
    id: 'VSA-9001',
    name: 'Tariq Ahmad Lone',
    fatherName: 'Ghulam Nabi Lone',
    designation: 'Security Supervisor',
    department: 'SKIMS Soura',
    mobile: '9419001122',
    bloodGroup: 'B+',
    cardIssueDate: '2026-01-15',
    cardValidity: 3,
    secureToken: 'tok-phase4-verify'
  };

  const frontRes = await cardPdfRenderer.renderEmployeeCardPdf({
    employee: { ...sampleEmp, photoDataUri: TINY_PNG_DATA_URI, signatureDataUri: TINY_PNG_DATA_URI },
    template: { ...unified, logo: TINY_PNG_DATA_URI },
    side: 'front',
    sharpFn: sharp
  });
  const frontPdfBuf = frontRes.buffer;
  const frontParser = new PDFParse({ data: new Uint8Array(frontPdfBuf) });
  const frontParsed = await frontParser.getText();
  const frontRaw = frontPdfBuf.toString('latin1');
  check(
    frontRaw.startsWith('%PDF-1.') &&
      frontRes.pageCount === 1 &&
      frontParsed.total === 1 &&
      frontRaw.includes('242.6') &&
      frontRaw.includes('153.0') &&
      frontParsed.text.includes('TARIQ AHMAD LONE') &&
      frontParsed.text.includes('VSA-9001'),
    `renderEmployeeCardPdf('front') builds valid 1-page CR80 vector PDF with employee text`
  );

  const duplexRes = await cardPdfRenderer.renderEmployeeCardPdf({
    employee: { ...sampleEmp, photoDataUri: TINY_PNG_DATA_URI, signatureDataUri: TINY_PNG_DATA_URI },
    template: { ...unified, logo: TINY_PNG_DATA_URI },
    side: 'duplex',
    includeBleed: true,
    cropMarks: true,
    sharpFn: sharp
  });
  const duplexPdfBuf = duplexRes.buffer;
  const duplexParser = new PDFParse({ data: new Uint8Array(duplexPdfBuf) });
  const duplexParsed = await duplexParser.getText();
  const duplexRaw = duplexPdfBuf.toString('latin1');
  check(
    duplexRes.pageCount === 2 &&
      duplexParsed.total === 2 &&
      duplexRaw.includes('259.6') && // 242.65 + 2*3mm(17.01pt) bleed
      duplexParsed.text.includes('TERMS & CONDITIONS'),
    `renderEmployeeCardPdf('duplex', includeBleed=true) emits 2-page PDF with 3mm bleed MediaBox & back face`
  );

  // 5. Frontend static contract checks (DEF-QA-01, DEF-IDC-01, Cropper aspect)
  const appJs = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
  const fmtCount = (appJs.match(/function formatDateDDMMYYYY\(/g) || []).length;
  const printFnCount = (appJs.match(/function triggerIDCardPrint\(/g) || []).length;
  check(fmtCount === 1 && printFnCount === 1, `DEF-QA-01 duplicate helper cleanup verified (formatDate=${fmtCount}, triggerPrint=${printFnCount})`);
  check(appJs.includes('function getTemplatePhotoAspectRatio()'), 'Cropper aspect helper getTemplatePhotoAspectRatio() defined cleanly');
  check(appJs.includes('async function downloadSingleCardPdf('), 'Browser vector PDF downloader downloadSingleCardPdf() defined');
}

async function runApiAndBrowserChecks() {
  console.log('\n[Phase 4 API & Headless Chrome CDP Checks] Booting isolated VSA_TEST_MODE=1 server...');
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-phase4-idc-'));
  const tempDbPath = path.join(tempDir, 'db.json');
  const tempPhotosPath = path.join(tempDir, 'photos.json');
  const chromeUserDir = path.join(tempDir, 'chrome-profile');
  fs.mkdirSync(chromeUserDir, { recursive: true });

  const adminPassword = 'Phase4Admin#2026!';
  const adminHash = await bcrypt.hash(adminPassword, 10);
  const bigLogo = await createLargeRandomPngDataUri(360, 360);

  const seedEmp = {
    id: 'VSA-4001',
    name: 'Fayaz Ahmad Mir',
    fullName: 'Fayaz Ahmad Mir',
    fatherName: 'Abdul Rashid Mir',
    designation: 'Armed Guard',
    department: 'SKIMS Soura',
    mobile: '9906112233',
    bloodGroup: 'O+',
    dob: '1992-05-10',
    joiningDate: '2025-01-01',
    cardValidity: 3,
    status: 'Active',
    deployment_project_slug: 'skims-soura-2026',
    deployment_project_id: 101,
    secureToken: 'tok-vsa-4001',
    documents: { photo: '/api/employees/VSA-4001/photo?v=1', signature: TINY_PNG_DATA_URI, aadhaar: 'Verified', pan: 'Verified', policeVerification: 'Verified' }
  };

  const initialDb = {
    employees: [seedEmp],
    clients: [],
    templates: [
      { id: 'tpl-default', name: 'Default CR80 Card', layout: 'horizontal', isDefault: true, headerBgColor: '#0e3e2b', accentColor: '#009688' },
      { id: 'tpl-bloat-api', name: 'Oversized Legacy Badge', layout: 'vertical', logo: bigLogo }
    ],
    departments: ['SKIMS Soura'],
    designations: ['Armed Guard'],
    manpowerTypes: ['Armed Guard'],
    users: [
      {
        id: 1,
        email: 'admin4@valleysecurity.in',
        name: 'Phase 4 Admin',
        role: 'SUPER_ADMIN',
        password: adminHash,
        active: true,
        createdAt: new Date().toISOString()
      }
    ],
    deployment_projects: [{ id: 101, name: 'SKIMS Soura 2026', slug: 'skims-soura-2026' }],
    notifications: [],
    audit_logs: []
  };

  fs.writeFileSync(tempDbPath, JSON.stringify(initialDb, null, 2));
  fs.writeFileSync(tempPhotosPath, JSON.stringify({ 'VSA-4001': { photo: TINY_PNG_DATA_URI, signature: TINY_PNG_DATA_URI } }, null, 2));

  const childEnv = {
    ...process.env,
    PORT: String(TEST_PORT),
    VSA_TEST_MODE: '1',
    VSA_TEST_DB_PATH: tempDbPath,
    VSA_TEST_PHOTOS_PATH: tempPhotosPath,
    JWT_SECRET: 'phase4-isolated-secret-key-at-least-32-chars',
    NODE_ENV: 'test'
  };
  delete childEnv.DATABASE_URL;

  const serverProc = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: childEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  let chromeProc = null;
  let cdp = null;

  try {
    await waitForHealth();
    const loginRes = await fetch(`${BASE_URL}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin4@valleysecurity.in', password: adminPassword })
    });
    const loginBody = await loginRes.json();
    const setCookie = loginRes.headers.get('set-cookie') || '';
    const tokenMatch = setCookie.match(/auth_token=([^;]+)/);
    check(loginRes.status === 200 && Boolean(tokenMatch), 'Authenticated against isolated Phase 4 server');
    const authHeaders = { 'Content-Type': 'application/json', Cookie: `auth_token=${tokenMatch[1]}` };

    // 1. GET /api/templates (normalized + optimized on init)
    const listRes = await fetch(`${BASE_URL}/api/templates`, { headers: authHeaders });
    const listData = await listRes.json();
    const bloatedAfter = listData.find((t) => t.id === 'tpl-bloat-api');
    check(
      listRes.status === 200 && Array.isArray(listData) && bloatedAfter && JSON.stringify(bloatedAfter).length < 90 * 1024,
      `GET /api/templates returns unified & asset-optimized templates (tpl-bloat-api ${JSON.stringify(bloatedAfter || {}).length} B < 90KB)`
    );

    // 2. Versioning lifecycle: create v1 -> no-op save stays v1 -> edit creates v2 -> restore v1 creates v3
    const createTplRes = await fetch(`${BASE_URL}/api/templates`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ id: 'tpl-p4-custom', name: 'Event Security Badge', layout: 'horizontal', headerBgColor: '#1e293b', accentColor: '#38bdf8' })
    });
    const v1Tpl = await createTplRes.json();
    check(createTplRes.status === 200 && v1Tpl.activeVersionNumber === 1, `POST /api/templates creates initial v1 (${v1Tpl.cardStandard})`);

    const noopRes = await fetch(`${BASE_URL}/api/templates`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify(v1Tpl)
    });
    const noopTpl = await noopRes.json();
    check(noopRes.status === 200 && noopTpl.activeVersionNumber === 1, 'Saving unchanged template reuses active v1 without spurious version bloat');

    const edited = JSON.parse(JSON.stringify(v1Tpl));
    edited.accentColor = '#f59e0b';
    edited.layouts.horizontal.width = 400;
    edited.layouts.horizontal.height = 600;
    const v2Res = await fetch(`${BASE_URL}/api/templates`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify(edited)
    });
    const v2Tpl = await v2Res.json();
    check(v2Res.status === 200 && v2Tpl.activeVersionNumber === 2 && v2Tpl.cardStandard === 'CUSTOM', `Editing template creates immutable v2 (${v2Tpl.widthMm}x${v2Tpl.heightMm}mm)`);

    const versRes = await fetch(`${BASE_URL}/api/templates/tpl-p4-custom/versions`, { headers: authHeaders });
    const versData = await versRes.json();
    const v1Record = (versData.versions || []).find((v) => v.versionNumber === 1);
    check(versRes.status === 200 && versData.versions.length === 2 && Boolean(v1Record), 'GET /api/templates/:id/versions returns 2 immutable versions');

    const restoreRes = await fetch(`${BASE_URL}/api/templates/tpl-p4-custom/restore-version`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ versionId: v1Record.id })
    });
    const restoreBody = await restoreRes.json();
    check(restoreRes.status === 200 && restoreBody.template?.accentColor === '#38bdf8' && restoreBody.template?.activeVersionNumber === 3, 'POST /restore-version creates active v3 from historical v1 without mutating v2');

    // 3. Duplicate, set-default, archive guards
    const dupRes = await fetch(`${BASE_URL}/api/templates/tpl-p4-custom/duplicate`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ name: 'Event Copy' })
    });
    const dupBody = await dupRes.json();
    check(dupRes.status === 201 && dupBody.template?.name === 'Event Copy' && dupBody.template?.activeVersionNumber === 1 && dupBody.template?.isDefault === false, 'POST /duplicate creates independent v1 template');

    const defRes = await fetch(`${BASE_URL}/api/templates/tpl-p4-custom/set-default`, { method: 'POST', headers: authHeaders });
    const defBody = await defRes.json();
    check(defRes.status === 200 && defBody.template?.isDefault === true, 'POST /set-default sets active default template');

    const archDefRes = await fetch(`${BASE_URL}/api/templates/tpl-p4-custom/archive`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ archived: true })
    });
    check(archDefRes.status === 400, 'Archiving active default template rejected cleanly with HTTP 400');

    await fetch(`${BASE_URL}/api/templates/tpl-default/set-default`, { method: 'POST', headers: authHeaders });
    const archOkRes = await fetch(`${BASE_URL}/api/templates/tpl-p4-custom/archive`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ archived: true })
    });
    check(archOkRes.status === 200 && (await archOkRes.json()).template?.isArchived === true, 'Archiving non-default template succeeds with HTTP 200');

    // 4. Authoritative Server Vector PDF export endpoint
    const pdfRes = await fetch(`${BASE_URL}/api/cards/export-pdf`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ employeeId: 'VSA-4001', templateId: 'tpl-default', side: 'duplex', includeBleed: false })
    });
    const pdfArrayBuf = await pdfRes.arrayBuffer();
    const pdfByteLen = pdfArrayBuf.byteLength;
    const apiPdfParser = new PDFParse({ data: new Uint8Array(pdfArrayBuf) });
    const apiPdfParsed = await apiPdfParser.getText();
    check(
      pdfRes.status === 200 &&
        String(pdfRes.headers.get('content-type') || '').includes('application/pdf') &&
        apiPdfParsed.total === 2 &&
        apiPdfParsed.text.includes('FAYAZ AHMAD MIR'),
      `POST /api/cards/export-pdf renders authentic 2-page PDF (${pdfByteLen} bytes)`
    );

    // 5. Real Headless Chrome CDP UI checks
    const chromePath = findChromeExecutable();
    if (!chromePath) throw new Error('Chrome/Edge executable not found for headless CDP check');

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
        requestedUrls.push(`${p.request.method} ${p.request.url.replace(BASE_URL, '')}`);
      }
    });
    cdp.on('Runtime.exceptionThrown', (p) => {
      runtimeExceptions.push(p.exceptionDetails?.text || 'Uncaught exception');
    });

    await cdp.send('Page.navigate', { url: `${BASE_URL}/login.html` });
    await new Promise((r) => setTimeout(r, 900));
    await cdp.evaluate(`
      (async () => {
        const res = await fetch('/api/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'admin4@valleysecurity.in', password: '${adminPassword}' })
        });
        const data = await res.json();
        sessionStorage.setItem('currentUser', JSON.stringify(data.user));
      })()
    `);

    await cdp.send('Page.navigate', { url: `${BASE_URL}/#templates` });
    let studioReady = false;
    for (let i = 0; i < 35; i++) {
      const badgeTxt = await cdp.evaluate("document.getElementById('lbl-uice-tpl-version')?.textContent || ''");
      if (badgeTxt.includes('mm)') && badgeTxt.includes('CR80')) {
        studioReady = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    check(studioReady, 'Browser Studio renders #lbl-uice-tpl-version badge with CR80 physical dimensions');

    // Check actual batch selection, including the case where a stale slug conflicts with an explicit ID.
    const selection = await cdp.evaluate(`(() => {
      const {activeDeploymentProjectId, deploymentProjects} = VSA_STATE;
      try {
        VSA_STATE.activeDeploymentProjectId = 'project-a';
        VSA_STATE.deploymentProjects = [{id:'project-a',slug:'alpha'}];
        const candidates = [
          {id:'explicit', deployment_project_id:'project-a'},
          {id:'legacy', deployment_project_slug:'alpha'},
          {id:'moved', deployment_project_id:'project-b', deployment_project_slug:'alpha'},
          {id:'unassigned'}
        ];
        const ids = resolveBatchTargetGuards('project', candidates).map(row => row.id);
        VSA_STATE.activeDeploymentProjectId = null;
        return [ids, resolveBatchTargetGuards('project', candidates).length];
      } finally {
        Object.assign(VSA_STATE, {activeDeploymentProjectId, deploymentProjects});
      }
    })()`);
    check(JSON.stringify(selection) === '[["explicit","legacy"],0]',
      'DEF-IDC-01 batch printing accepts matching ID or legacy slug and rejects moved, unrelated and unscoped rows');

    // Open Custom Dimensions modal & verify live mm update
    await cdp.evaluate("openUiceCustomDimModal(); const w = document.getElementById('uice-custom-width'); w.value = 320; document.getElementById('uice-custom-height').value = 500; w.dispatchEvent(new Event('input'));");
    const mmInfo = await cdp.evaluate("document.getElementById('uice-custom-mm-info')?.textContent || ''");
    check(mmInfo.includes('53.98 \u00d7 85.60'), `Custom dim modal displays live millimeter conversion (${mmInfo})`);
    await cdp.evaluate("closeUiceCustomDimModal();");

    // Open Versions modal
    await cdp.evaluate("document.getElementById('btn-tpl-versions')?.click();");
    let verListHtml = '';
    for (let i = 0; i < 15; i++) {
      verListHtml = await cdp.evaluate("document.getElementById('uice-versions-list')?.textContent || ''");
      if (verListHtml.includes('Version v1')) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    check(verListHtml.includes('Version v1'), 'Versions modal fetches and displays immutable v1 history');
    await cdp.evaluate("document.getElementById('btn-close-uice-versions')?.click();");

    // Switch to ID Cards view -> check touch target & trigger PDF export
    await cdp.send('Page.navigate', { url: `${BASE_URL}/#id-cards` });
    let idReady = false;
    for (let i = 0; i < 25; i++) {
      const hasCard = await cdp.evaluate("Boolean(document.querySelector('#printable-id-single .visual-id-card-render'))");
      if (hasCard) {
        idReady = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    const pdfBtnHeight = await cdp.evaluate("document.getElementById('btn-download-id-pdf')?.getBoundingClientRect()?.height || 0");
    check(idReady && pdfBtnHeight >= 44, `ID Card view renders visual card and accessible #btn-download-id-pdf (height=${pdfBtnHeight}px >= 44px)`);

    requestedUrls.length = 0;
    await cdp.evaluate("document.getElementById('btn-download-id-pdf')?.click();");
    let pdfReqSent = false;
    for (let i = 0; i < 20; i++) {
      if (requestedUrls.some((u) => u.includes('POST /api/cards/export-pdf'))) {
        pdfReqSent = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    check(pdfReqSent, 'Clicking #btn-download-id-pdf triggers live POST /api/cards/export-pdf request');
    check(runtimeExceptions.length === 0, `Zero uncaught browser runtime exceptions (found ${runtimeExceptions.length})`);
  } finally {
    if (cdp) await cdp.close();
    if (chromeProc && !chromeProc.killed) try { chromeProc.kill(); } catch (_) {}
    if (serverProc && !serverProc.killed) try { serverProc.kill(); } catch (_) {}
    await new Promise((r) => setTimeout(r, 400));
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch (_) {}
  }
}

(async () => {
  try {
    await runUnitAndStaticChecks();
    await runApiAndBrowserChecks();
  } catch (err) {
    console.error('Unhandled Phase 4 test error:', err);
    failed++;
  }
  console.log(`\nPhase 4 Summary: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
})();
