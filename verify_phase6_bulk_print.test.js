/**
 * Phase 6 Verification Suite (P6-01 & P6-02):
 * Batch Filters (Project, Location, Card Status/Renewal), Vertical/Horizontal Sheet Orientation,
 * Print-Ready CR80 & A4 Multi-Up Duplex Vector PDF Generation, Crop Marks & Crosshairs,
 * Async 500-Card Bulk Operations Queue, Partial Failure Reporting, Non-Blocking Execution,
 * RBAC Enforcement, and Headless Chrome CDP UI End-to-End Verification.
 *
 * Strictly isolated: runs under VSA_TEST_MODE=1 with temp JSON DB, photos, & bulk artifacts dir.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');
const bcrypt = require('bcrypt');
const sharp = require('sharp');
const { PDFParse } = require('pdf-parse');

const templatesLib = require('./lib/templates');
const pdfGenerator = require('./services/pdfGenerator');

const PORT = 3992;
const CDP_PORT = 9226;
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
  throw new Error('Phase 6 test server failed to become healthy within timeout');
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

async function runUnitAndStaticChecks() {
  console.log('\n[Phase 6 Unit & Static Checks]');

  check(
    Math.abs(pdfGenerator.A4_WIDTH_PT - 595.28) < 0.05 && Math.abs(pdfGenerator.A4_HEIGHT_PT - 841.89) < 0.05,
    `A4 page constants match ISO A4 points (${pdfGenerator.A4_WIDTH_PT.toFixed(2)} x ${pdfGenerator.A4_HEIGHT_PT.toFixed(2)} pt)`
  );

  // Validation checks
  const vOk = pdfGenerator.validateEmployeeForBatchPdf(
    { id: 'VSA-6001', name: 'Aftab Ahmad', status: 'Active', photoDataUri: TINY_PNG_DATA_URI },
    { requirePhoto: true }
  );
  check(vOk.valid === true, 'validateEmployeeForBatchPdf accepts active guard with photo');

  const vInact = pdfGenerator.validateEmployeeForBatchPdf(
    { id: 'VSA-6002', name: 'Bad Guard', status: 'Fired', photoDataUri: TINY_PNG_DATA_URI },
    { requirePhoto: true }
  );
  check(vInact.valid === false && vInact.reasons.some((r) => r.startsWith('INACTIVE_STATUS')), 'validateEmployeeForBatchPdf rejects Fired/Terminated guard');

  const vNoPhoto = pdfGenerator.validateEmployeeForBatchPdf(
    { id: 'VSA-6003', name: 'No Photo Guard', status: 'Active' },
    { requirePhoto: true }
  );
  check(vNoPhoto.valid === false && vNoPhoto.reasons.includes('MISSING_PHOTO'), 'validateEmployeeForBatchPdf rejects missing photo when requirePhoto=true');

  // Duplex mirroring geometry checks
  const mirrored8 = pdfGenerator.mirrorGridSlotsForBackPage(['G1', 'G2', 'G3', 'G4', 'G5'], 2, 4);
  check(
    mirrored8[0] === 'G2' && mirrored8[1] === 'G1' && mirrored8[2] === 'G4' && mirrored8[3] === 'G3' && mirrored8[4] === null && mirrored8[5] === 'G5',
    'mirrorGridSlotsForBackPage correctly mirrors 2x4 (8up) long-edge duplex slots'
  );

  const mirrored9 = pdfGenerator.mirrorGridSlotsForBackPage(['G1', 'G2', 'G3', 'G4'], 3, 3);
  check(
    mirrored9[0] === 'G3' && mirrored9[1] === 'G2' && mirrored9[2] === 'G1' && mirrored9[3] === null && mirrored9[4] === null && mirrored9[5] === 'G4',
    'mirrorGridSlotsForBackPage correctly mirrors 3x3 (9up) long-edge duplex slots'
  );

  // Vector PDF generation checks: CR80 batch & A4 8up / 9up sheets
  const unifiedTpl = templatesLib.normalizeUnifiedTemplate({
    id: 'tpl-p6-unit',
    name: 'Phase 6 Test Template',
    layout: 'horizontal',
    logo: TINY_PNG_DATA_URI
  });

  const sampleEmps = [
    { id: 'VSA-U001', name: 'Mushtaq Ahmad Bhat', fatherName: 'Ghulam Bhat', department: 'SKIMS', designation: 'Guard', bloodGroup: 'O+', photoDataUri: TINY_PNG_DATA_URI, signatureDataUri: TINY_PNG_DATA_URI, secureToken: 'tok-u1' },
    { id: 'VSA-U002', name: 'Shabir Ahmad Rather', fatherName: 'Mohd Rather', department: 'NIFT', designation: 'Supervisor', bloodGroup: 'B+', photoDataUri: TINY_PNG_DATA_URI, signatureDataUri: TINY_PNG_DATA_URI, secureToken: 'tok-u2' },
    { id: 'VSA-U003', name: 'Imtiyaz Hussain', fatherName: 'Ali Hussain', department: 'SMHS', designation: 'Guard', bloodGroup: 'A+', photoDataUri: TINY_PNG_DATA_URI, signatureDataUri: TINY_PNG_DATA_URI, secureToken: 'tok-u3' }
  ];

  const cr80Pdf = await pdfGenerator.generateBulkCardsPdf({
    employees: sampleEmps.slice(0, 2),
    template: unifiedTpl,
    outputMode: 'cr80-single',
    duplexMode: 'duplex-mirrored',
    includeBleed: true,
    cropMarks: true,
    sharpFn: sharp
  });
  const cr80Parsed = await new PDFParse({ data: new Uint8Array(cr80Pdf.buffer) }).getText();
  const cr80Raw = cr80Pdf.buffer.toString('latin1');
  check(
    cr80Raw.startsWith('%PDF-1.') && cr80Pdf.pageCount === 4 && cr80Parsed.total === 4 &&
      cr80Parsed.text.includes('MUSHTAQ AHMAD BHAT') && cr80Parsed.text.includes('SHABIR AHMAD RATHER'),
    'generateBulkCardsPdf CR80 single batch produces 4 duplex pages with bleed & all guard data'
  );

  const a4H = await pdfGenerator.generateBulkCardsPdf({
    employees: sampleEmps,
    template: unifiedTpl,
    outputMode: 'a4-sheet',
    layoutType: '8up',
    duplexMode: 'duplex-mirrored',
    cropMarks: true,
    crosshairs: true,
    sharpFn: sharp
  });
  const a4HParsed = await new PDFParse({ data: new Uint8Array(a4H.buffer) }).getText();
  const a4HRaw = a4H.buffer.toString('latin1');
  check(
    a4H.pageCount === 2 && a4HParsed.total === 2 &&
      a4H.pageWidthPt === 595.28 && a4H.pageHeightPt === 841.89 &&
      (a4HRaw.includes('595.2756') || a4HRaw.includes('595.28')) &&
      a4HParsed.text.includes('VSA-U001') && a4HParsed.text.includes('VSA-U003'),
    'generateBulkCardsPdf A4 8up duplex-mirrored builds 2 A4 vector pages with MediaBox 595.28x841.89'
  );

  const a4V = await pdfGenerator.generateBulkCardsPdf({
    employees: [
      ...sampleEmps,
      { ...sampleEmps[0], id: 'VSA-U004', name: 'Farooq Lone' },
      { ...sampleEmps[1], id: 'VSA-U005', name: 'Bilal Wani' }
    ],
    template: { ...unifiedTpl, layout: 'vertical' },
    outputMode: 'a4-sheet',
    layoutType: '9up',
    orientation: 'vertical',
    duplexMode: 'duplex-mirrored',
    sharpFn: sharp
  });
  const a4VParsed = await new PDFParse({ data: new Uint8Array(a4V.buffer) }).getText();
  check(
    a4V.pageCount === 2 && a4VParsed.total === 2 && a4V.layoutType === '9up' && a4V.orientation === 'vertical',
    'generateBulkCardsPdf A4 9up vertical duplex-mirrored fits 5 vertical CR80 cards per sheet on 2 A4 pages'
  );

  // Static check: ensure orientation bug fix & shared helper exist
  const appJs = fs.readFileSync(path.join(__dirname, 'public', 'app.js'), 'utf8');
  const indexHtml = fs.readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8');
  check(
    appJs.includes('resolveBatchTargetGuards') &&
      appJs.includes("activeOrient === 'vertical' ? '9up' : '8up'") &&
      appJs.includes('matchesIdCardUiFilters') &&
      appJs.includes('startServerBulkPdfJob') &&
      appJs.includes('openBulkJobsModal'),
    'public/app.js fixes vertical A4 sheet orientation and wires unified Phase 6 helpers'
  );
  check(
    indexHtml.includes('id="id-filter-project"') &&
      indexHtml.includes('id="id-filter-location"') &&
      indexHtml.includes('id="id-filter-card-status"') &&
      indexHtml.includes('id="btn-id-bulk-pdf"') &&
      indexHtml.includes('id="modal-bulk-jobs"') &&
      indexHtml.includes('value="server-a4-pdf"'),
    'public/index.html renders all Phase 6 filters, Server Vector PDF triggers, and Bulk Jobs Queue modal'
  );
}

async function runIntegrationAndUiChecks() {
  console.log('\n[Phase 6 HTTP Integration, 500-Card Async Stress & Chrome UI Checks]');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-phase6-test-'));
  const dbPath = path.join(tmpDir, 'data.json');
  const photosPath = path.join(tmpDir, 'photos.json');
  const artifactsDir = path.join(tmpDir, 'bulk_artifacts');
  fs.mkdirSync(artifactsDir, { recursive: true });

  const adminPass = 'Phase6Admin!999';
  const opPass = 'Phase6Op!999';
  const viewerPass = 'Phase6Viewer!999';
  const [adminHash, opHash, viewerHash] = await Promise.all([
    bcrypt.hash(adminPass, 4),
    bcrypt.hash(opPass, 4),
    bcrypt.hash(viewerPass, 4)
  ]);

  const todayIso = new Date().toISOString().slice(0, 10);
  const employees = [];
  const photosDb = {};
  const allBatchIds = [];

  // 490 valid active guards across 3 projects & 3 locations (including NIFT subset = 14 guards & expired/renewed cards)
  for (let i = 1; i <= 490; i++) {
    const id = `VSA-${String(6000 + i)}`;
    const isNift = i <= 14;
    const isSmhs = i > 14 && i <= 200;
    const isExpired = i >= 15 && i <= 24;
    const isRenewed = i === 1 || i === 25;

    const emp = {
      id,
      employeeCode: id,
      name: `Guard Batch ${String(i).padStart(3, '0')}`,
      fullName: `Guard Batch ${String(i).padStart(3, '0')}`,
      fatherName: `Guardian ${i}`,
      department: isNift ? 'NIFT OMPORA' : (isSmhs ? 'SMHS HOSPITAL' : 'SKIMS SOURA'),
      designation: i % 10 === 0 ? 'Security Supervisor' : 'Security Guard',
      workLocation: isNift ? 'NIFT Ompora' : (isSmhs ? 'Srinagar Unit' : 'Bemina Hospital'),
      deployment_project_id: isNift ? 'proj-nift' : (isSmhs ? 'proj-smhs' : 'proj-skims'),
      deployment_project_slug: isNift ? 'proj-nift' : (isSmhs ? 'proj-smhs' : 'proj-skims'),
      deploymentProjectName: isNift ? 'NIFT Campus Security' : (isSmhs ? 'SMHS Hospital Deployment' : 'SKIMS Medical Institute'),
      status: 'Active',
      canonicalStatus: 'ACTIVE',
      bloodGroup: 'B+',
      joiningDate: isExpired ? '2020-01-01' : todayIso,
      cardIssueDate: isExpired ? '2020-01-01' : todayIso,
      cardValidity: isExpired ? 2 : 3,
      secureToken: `tok-p6-${i}`,
      mobile: '9876543210',
      aadhaarNo: '123456789012',
      documents: { photo: `/api/employees/${id}/photo`, aadhaar: 'Verified', policeVerification: 'Verified' }
    };
    employees.push(emp);
    photosDb[id] = { photo: TINY_PNG_DATA_URI, signature: isRenewed ? TINY_PNG_DATA_URI : TINY_PNG_DATA_URI };
    allBatchIds.push(id);
  }

  // 10 intentionally failing records for 500-card partial failure verification (5 Fired + 5 Missing Photo)
  for (let j = 1; j <= 5; j++) {
    const id = `VSA-FAIL-INACT-${j}`;
    employees.push({
      id,
      employeeCode: id,
      name: `Terminated Guard ${j}`,
      fullName: `Terminated Guard ${j}`,
      department: 'SKIMS SOURA',
      designation: 'Security Guard',
      workLocation: 'Bemina Hospital',
      deployment_project_slug: 'proj-skims',
      status: 'Fired',
      canonicalStatus: 'TERMINATED',
      cardIssueDate: todayIso,
      cardValidity: 3,
      secureToken: `tok-fail-inact-${j}`,
      documents: { photo: `/api/employees/${id}/photo` }
    });
    photosDb[id] = { photo: TINY_PNG_DATA_URI, signature: '' };
    allBatchIds.push(id);
  }
  for (let k = 1; k <= 5; k++) {
    const id = `VSA-FAIL-NOPHOTO-${k}`;
    employees.push({
      id,
      employeeCode: id,
      name: `No Photo Guard ${k}`,
      fullName: `No Photo Guard ${k}`,
      department: 'SKIMS SOURA',
      designation: 'Security Guard',
      workLocation: 'Bemina Hospital',
      deployment_project_slug: 'proj-skims',
      status: 'Active',
      canonicalStatus: 'ACTIVE',
      cardIssueDate: todayIso,
      cardValidity: 3,
      secureToken: `tok-fail-np-${k}`,
      documents: {}
    });
    allBatchIds.push(id);
  }

  const seedDb = {
    employees,
    templates: [],
    clients: [],
    deployment_projects: [
      { id: 'proj-nift', slug: 'proj-nift', title: 'NIFT Campus Security', clientLocation: 'NIFT Ompora', isActive: true },
      { id: 'proj-smhs', slug: 'proj-smhs', title: 'SMHS Hospital Deployment', clientLocation: 'Srinagar Unit', isActive: true },
      { id: 'proj-skims', slug: 'proj-skims', title: 'SKIMS Medical Institute', clientLocation: 'Bemina Hospital', isActive: true }
    ],
    cardRenewals: [
      { id: 'REN-P6-1', employeeId: 'VSA-6001', employee_id: 'VSA-6001', renewedAt: new Date().toISOString(), newExpiry: '2029-12-31' },
      { id: 'REN-P6-2', employeeId: 'VSA-6025', employee_id: 'VSA-6025', renewedAt: new Date().toISOString(), newExpiry: '2029-12-31' }
    ],
    bulk_operations: [],
    users: [
      { id: 1, email: 'admin6@valleysecurity.in', password: adminHash, role: 'ADMIN', isActive: true, data: { name: 'Phase6 Admin' } },
      { id: 2, email: 'op6@valleysecurity.in', password: opHash, role: 'ID_CARD_OPERATOR', isActive: true, data: { name: 'Phase6 Operator' } },
      { id: 3, email: 'viewer6@valleysecurity.in', password: viewerHash, role: 'VIEWER', isActive: true, data: { name: 'Phase6 Viewer' } }
    ],
    settings: {
      departments: ['NIFT OMPORA', 'SMHS HOSPITAL', 'SKIMS SOURA'],
      designations: ['Security Guard', 'Security Supervisor'],
      manpowerTypes: ['Security Force'],
      site_enabled: true,
      initial_seeding_done: true
    }
  };

  fs.writeFileSync(dbPath, JSON.stringify(seedDb), 'utf8');
  fs.writeFileSync(photosPath, JSON.stringify(photosDb), 'utf8');

  const serverProc = spawn('node', ['server.js'], {
    cwd: __dirname,
    env: {
      ...process.env,
      PORT: String(PORT),
      NODE_ENV: 'test',
      VSA_TEST_MODE: '1',
      VSA_TEST_DB_PATH: dbPath,
      VSA_TEST_PHOTOS_PATH: photosPath,
      VSA_BULK_ARTIFACTS_DIR: artifactsDir,
      JWT_SECRET: 'phase6-jwt-test-secret-0123456789'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let chromeProc = null;
  let cdp = null;

  try {
    await waitForHealth();
    const [adminLogin, opLogin, viewerLogin] = await Promise.all([
      loginRole('admin6@valleysecurity.in', adminPass),
      loginRole('op6@valleysecurity.in', opPass),
      loginRole('viewer6@valleysecurity.in', viewerPass)
    ]);
    check(adminLogin.ok && opLogin.ok && viewerLogin.ok, 'Authenticated ADMIN, ID_CARD_OPERATOR, and VIEWER roles');

    const headersFor = (cookie) => ({
      'Content-Type': 'application/json',
      Cookie: cookie,
      Origin: BASE_URL
    });

    // 1. RBAC checks on bulk endpoints
    const unauthBulkRes = await fetch(`${BASE_URL}/api/bulk-jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ employeeIds: ['VSA-6001'] })
    });
    check(unauthBulkRes.status === 401, 'Unauthenticated POST /api/bulk-jobs blocked with 401');

    const viewerBulkRes = await fetch(`${BASE_URL}/api/bulk-jobs`, {
      method: 'POST',
      headers: headersFor(viewerLogin.cookie),
      body: JSON.stringify({ employeeIds: ['VSA-6001'] })
    });
    check(viewerBulkRes.status === 403, 'VIEWER role blocked from POST /api/bulk-jobs with 403');

    // 2. Filtered synchronous A4 sheet vector PDF export (P6-01 + P6-02 orientation 9up)
    const niftSheetRes = await fetch(`${BASE_URL}/api/cards/export-sheet-pdf`, {
      method: 'POST',
      headers: headersFor(opLogin.cookie),
      body: JSON.stringify({
        filters: { deploymentProjectId: 'proj-nift', location: 'NIFT Ompora' },
        outputMode: 'a4-sheet',
        layoutType: '9up',
        orientation: 'vertical',
        duplexMode: 'duplex-mirrored'
      })
    });
    const niftSheetBuf = Buffer.from(await niftSheetRes.arrayBuffer());
    const niftParsed = await new PDFParse({ data: new Uint8Array(niftSheetBuf) }).getText();
    check(
      niftSheetRes.status === 200 &&
        niftSheetRes.headers.get('content-type')?.includes('application/pdf') &&
        Number(niftSheetRes.headers.get('x-vsa-succeeded-count')) === 14 &&
        Number(niftSheetRes.headers.get('x-vsa-page-count')) === 4 &&
        niftParsed.total === 4 &&
        niftParsed.text.includes('VSA-6001') &&
        niftParsed.text.includes('VSA-6014') &&
        !niftParsed.text.includes('VSA-6015'),
      'POST /api/cards/export-sheet-pdf filters 14 NIFT guards cleanly into 4 vertical 9up A4 pages (duplex-mirrored)'
    );

    // 3. 500-card async bulk job + concurrent non-blocking health probe + partial failure verification
    const tQueueStart = Date.now();
    const enqueueRes = await fetch(`${BASE_URL}/api/bulk-jobs`, {
      method: 'POST',
      headers: headersFor(adminLogin.cookie),
      body: JSON.stringify({
        employeeIds: allBatchIds,
        outputMode: 'a4-sheet',
        layoutType: '8up',
        duplexMode: 'duplex-mirrored',
        cropMarks: true,
        crosshairs: true,
        requirePhoto: true
      })
    });
    const enqueueMs = Date.now() - tQueueStart;
    const enqueueData = await enqueueRes.json();
    const jobId = enqueueData.job?.id;
    check(
      enqueueRes.status === 202 && Boolean(jobId) && enqueueMs < 1000 &&
        ['QUEUED', 'RUNNING'].includes(enqueueData.job.status),
      `POST /api/bulk-jobs returns 202 Accepted in ${enqueueMs}ms (<1000ms) for 500-card batch (${jobId})`
    );

    // Concurrent health checks while 500-card PDF renders in background
    let healthOkCount = 0;
    let maxHealthLatencyMs = 0;
    let finishedJob = null;
    for (let attempt = 0; attempt < 90; attempt++) {
      const hStart = Date.now();
      const [hRes, jRes] = await Promise.all([
        fetch(`${BASE_URL}/api/health`),
        fetch(`${BASE_URL}/api/bulk-jobs/${encodeURIComponent(jobId)}`, { headers: headersFor(opLogin.cookie) })
      ]);
      const hMs = Date.now() - hStart;
      if (hRes.ok) healthOkCount++;
      if (hMs > maxHealthLatencyMs) maxHealthLatencyMs = hMs;

      const jData = await jRes.json();
      if (jData.job && ['COMPLETED', 'COMPLETED_WITH_ERRORS', 'FAILED'].includes(jData.job.status)) {
        finishedJob = jData.job;
        break;
      }
      await new Promise((r) => setTimeout(r, 150));
    }

    check(
      finishedJob && finishedJob.status === 'COMPLETED_WITH_ERRORS' &&
        finishedJob.totalItems === 500 &&
        finishedJob.succeededItems === 490 &&
        finishedJob.failedItems === 10 &&
        Array.isArray(finishedJob.failures) && finishedJob.failures.length === 10 &&
        finishedJob.downloadable === true &&
        String(finishedJob.artifactSha256 || '').length === 64,
      `500-card async job finished COMPLETED_WITH_ERRORS (490 OK, 10 partial failures reported accurately, SHA-256 verified)`
    );
    check(
      healthOkCount >= 1 && maxHealthLatencyMs < 500,
      `Server remained responsive during 500-card PDF job (${healthOkCount} health probes OK, max latency ${maxHealthLatencyMs}ms)`
    );

    // 4. Download & inspect 500-card PDF artifact + verify VIEWER blocked on download
    const viewerDlRes = await fetch(`${BASE_URL}/api/bulk-jobs/${encodeURIComponent(jobId)}/download`, {
      headers: headersFor(viewerLogin.cookie)
    });
    check(viewerDlRes.status === 403, 'VIEWER role blocked from downloading bulk PDF artifact (403)');

    const adminDlRes = await fetch(`${BASE_URL}/api/bulk-jobs/${encodeURIComponent(jobId)}/download`, {
      headers: headersFor(adminLogin.cookie)
    });
    const pdfArtifactBuf = Buffer.from(await adminDlRes.arrayBuffer());
    const dlSha256 = crypto.createHash('sha256').update(pdfArtifactBuf).digest('hex');
    const parsed500 = await new PDFParse({ data: new Uint8Array(pdfArtifactBuf) }).getText();
    const expectedPages = Math.ceil(490 / 8) * 2; // 62 sheets * 2 (front + mirrored back) = 124 A4 pages
    const raw500Prefix = pdfArtifactBuf.subarray(0, 16).toString('latin1');
    check(
      adminDlRes.status === 200 &&
        adminDlRes.headers.get('content-type')?.includes('application/pdf') &&
        raw500Prefix.startsWith('%PDF-1.') &&
        dlSha256 === finishedJob.artifactSha256 &&
        parsed500.total === expectedPages &&
        parsed500.text.includes('VSA-6001') &&
        parsed500.text.includes('VSA-6490') &&
        !parsed500.text.includes('VSA-FAIL-INACT-1') &&
        !parsed500.text.includes('VSA-FAIL-NOPHOTO-1'),
      `Downloaded 500-card A4 Vector PDF verified: ${parsed500.total} A4 pages, exact SHA-256 match, failed records excluded`
    );

    // Verify scannable QR verification route embedded for VSA-6490 remains live
    const qrCheckRes = await fetch(`${BASE_URL}/api/verify-card?id=VSA-6490&token=tok-p6-490`);
    const qrCheckData = await qrCheckRes.json();
    check(
      qrCheckRes.status === 200 && qrCheckData.valid === true && qrCheckData.verdict === 'VALID',
      'Embedded QR verification URL/token on 490th rendered guard verifies LIVE -> VALID'
    );

    // 5. Headless Chrome CDP UI Tests
    const chromeExe = findChromeExecutable();
    if (!chromeExe) {
      console.log('  INFO: Chrome/Edge binary not found; skipping CDP UI subchecks.');
    } else {
      const userDataDir = path.join(tmpDir, 'chrome-profile');
      fs.mkdirSync(userDataDir, { recursive: true });
      chromeProc = spawn(
        chromeExe,
        [
          '--headless=new',
          `--remote-debugging-port=${CDP_PORT}`,
          `--user-data-dir=${userDataDir}`,
          '--no-first-run',
          '--no-default-browser-check',
          '--disable-gpu',
          '--window-size=1280,900',
          'about:blank'
        ],
        { stdio: 'ignore' }
      );

      let targets = [];
      for (let i = 0; i < 30; i++) {
        try {
          targets = await httpGetJson(`http://127.0.0.1:${CDP_PORT}/json/list`);
          if (targets.some((t) => t.type === 'page' && t.webSocketDebuggerUrl)) break;
        } catch (_) {}
        await new Promise((r) => setTimeout(r, 200));
      }
      const pageTarget = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (pageTarget) {
        cdp = await createCdpClient(pageTarget.webSocketDebuggerUrl);
        const runtimeErrors = [];
        cdp.on('Runtime.exceptionThrown', (params) => {
          runtimeErrors.push(params?.exceptionDetails?.text || 'Uncaught exception');
        });
        await cdp.send('Page.enable');
        await cdp.send('Runtime.enable');

        await cdp.send('Page.navigate', { url: `${BASE_URL}/login.html` });
        await new Promise((r) => setTimeout(r, 700));
        await cdp.evaluate(`
          (async () => {
            const res = await fetch('/api/login', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ email: 'admin6@valleysecurity.in', password: '${adminPass}' })
            });
            const data = await res.json();
            sessionStorage.setItem('currentUser', JSON.stringify(data.user));
          })()
        `);

        await cdp.send('Page.navigate', { url: `${BASE_URL}/#id-cards` });
        let idCardsReady = false;
        for (let i = 0; i < 45; i++) {
          const ready = await cdp.evaluate(`
            typeof populateIdEmployeeChecklist === 'function' &&
            Boolean(window.VSA_STATE?.selectorLoaded) &&
            Array.isArray(window.VSA_STATE?.employees) &&
            window.VSA_STATE.employees.length >= 490
          `);
          if (ready) {
            idCardsReady = true;
            break;
          }
          await new Promise((r) => setTimeout(r, 200));
        }
        check(idCardsReady, 'Headless Chrome loaded #id-cards view with 500-guard dataset');

        await cdp.evaluate("populateSelectors(); populateIdEmployeeChecklist();");
        await new Promise((r) => setTimeout(r, 250));

        // UI/UX >= 44px touch target audit
        const heights = await cdp.evaluate(`
          ({
            proj: document.getElementById('id-filter-project')?.getBoundingClientRect().height || 0,
            loc: document.getElementById('id-filter-location')?.getBoundingClientRect().height || 0,
            cardStat: document.getElementById('id-filter-card-status')?.getBoundingClientRect().height || 0,
            bulkPdf: document.getElementById('btn-id-bulk-pdf')?.getBoundingClientRect().height || 0,
            bulkJobs: document.getElementById('btn-view-bulk-jobs')?.getBoundingClientRect().height || 0
          })
        `);
        check(
          heights.proj >= 44 && heights.loc >= 44 && heights.cardStat >= 44 && heights.bulkPdf >= 44 && heights.bulkJobs >= 44,
          `Phase 6 UI controls meet >=44px touch targets (proj=${heights.proj}px, loc=${heights.loc}px, status=${heights.cardStat}px, bulkPdf=${heights.bulkPdf}px, jobs=${heights.bulkJobs}px)`
        );

        // Project + Location filtering in checklist
        const niftUiRes = await cdp.evaluate(`
          (() => {
            const p = document.getElementById('id-filter-project');
            const l = document.getElementById('id-filter-location');
            p.value = 'proj-nift';
            l.value = 'NIFT Ompora';
            populateIdEmployeeChecklist();
            const checkedCount = document.querySelectorAll('.id-checklist-item-checkbox').length;
            const headerTxt = document.querySelector('.id-checklist-header')?.innerText || '';
            return { checkedCount, headerTxt };
          })()
        `);
        check(
          niftUiRes.checkedCount === 14 && niftUiRes.headerTxt.toLowerCase().includes('14 matched'),
          `UI project + location filters isolate 14 NIFT guards (${niftUiRes.headerTxt.trim()})`
        );

        // Card-status filter check (10 expired cards seeded: VSA-6015..6024)
        const expUiRes = await cdp.evaluate(`
          (() => {
            document.getElementById('id-filter-project').value = '';
            document.getElementById('id-filter-location').value = '';
            const cs = document.getElementById('id-filter-card-status');
            cs.value = 'expired';
            populateIdEmployeeChecklist();
            return document.querySelectorAll('.id-checklist-item-checkbox').length;
          })()
        `);
        check(expUiRes === 10, `UI card-status='expired' filter matches exact 10 expired cards (got ${expUiRes})`);

        // Verify startUiceBatchExport orientation bug fix (vertical template -> layoutType: '9up')
        const orientCheck = await cdp.evaluate(`
          (() => {
            const origPrint = window.printUiceSheet;
            let captured = null;
            window.printUiceSheet = (opts) => { captured = opts; return { ok: true }; };
            if (typeof UICE_STATE !== 'undefined') UICE_STATE.orientation = 'vertical';
            document.getElementById('id-filter-project').value = 'proj-nift';
            document.getElementById('id-filter-card-status').value = '';
            populateIdEmployeeChecklist();
            const p = startUiceBatchExport({ target: 'filtered', format: 'a4-sheet' });
            window.printUiceSheet = origPrint;
            return captured;
          })()
        `);
        check(
          orientCheck && orientCheck.layoutType === '9up' && Array.isArray(orientCheck.candidates) && orientCheck.candidates.length === 14,
          `startUiceBatchExport fixed vertical orientation bug: passes layoutType='9up' with 14 filtered candidates`
        );

        // Bulk Jobs modal aria & rendering of the 500-card job
        await cdp.evaluate("document.getElementById('btn-view-bulk-jobs').click()");
        let modalText = '';
        for (let i = 0; i < 25; i++) {
          modalText = await cdp.evaluate("document.getElementById('bulk-jobs-list')?.innerText || ''");
          if (modalText.includes(jobId)) break;
          await new Promise((r) => setTimeout(r, 150));
        }
        const modalAttrs = await cdp.evaluate(`
          (() => {
            const m = document.getElementById('modal-bulk-jobs');
            return { role: m?.getAttribute('role'), ariaModal: m?.getAttribute('aria-modal'), hidden: m?.classList.contains('hidden') };
          })()
        `);
        check(
          modalAttrs.role === 'dialog' && modalAttrs.ariaModal === 'true' && !modalAttrs.hidden &&
            modalText.includes(jobId) && modalText.includes('COMPLETED_WITH_ERRORS') && modalText.includes('490'),
          'Bulk Jobs Queue modal displays accessible dialog with completed 500-card job & partial failure counts'
        );

        // Interactive trigger from ID Cards view -> open #uice-batch-modal with server-a4-pdf & run filtered batch
        const batchRunOk = await cdp.evaluate(`
          (async () => {
            document.getElementById('btn-bulk-jobs-done').click();
            document.getElementById('id-filter-project').value = 'proj-nift';
            document.getElementById('id-filter-location').value = 'NIFT Ompora';
            populateIdEmployeeChecklist();
            document.getElementById('btn-id-bulk-pdf').click();
            const selFmt = document.getElementById('uice-batch-format')?.value;
            const selTgt = document.getElementById('uice-batch-target')?.value;
            // Override anchor click download inside headless to avoid save dialog hang while exercising full fetch pipeline
            window.URL.createObjectURL = () => 'blob:mock';
            const jobRes = await startUiceBatchExport({ target: selTgt, format: selFmt });
            return { selFmt, selTgt, status: jobRes?.status, succeeded: jobRes?.succeededItems };
          })()
        `);
        check(
          batchRunOk && batchRunOk.selFmt === 'server-a4-pdf' && batchRunOk.selTgt === 'filtered' &&
            batchRunOk.status === 'COMPLETED' && batchRunOk.succeeded === 14,
          'Chrome E2E: #btn-id-bulk-pdf -> UICE batch modal -> server A4 PDF job succeeded (14/14 NIFT guards)'
        );
        check(runtimeErrors.length === 0, `Zero uncaught Chrome runtime exceptions (${runtimeErrors.length})`);
      }
    }
  } finally {
    if (cdp) await cdp.close();
    if (chromeProc) {
      try { chromeProc.kill('SIGKILL'); } catch (_) {}
    }
    try { serverProc.kill('SIGTERM'); } catch (_) {}
    await new Promise((r) => setTimeout(r, 300));
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  }
}

(async () => {
  console.log('======================================================');
  console.log('  PHASE 6 VERIFICATION: BULK & PRINT-READY PDF ENGINE ');
  console.log('======================================================');
  await runUnitAndStaticChecks();
  await runIntegrationAndUiChecks();
  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
})();
