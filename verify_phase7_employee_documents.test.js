/**
 * Phase 7 Verification Suite (P7-01):
 * Private Employee Document Vault, Magic-Byte File Validation (EXE-as-PDF rejection),
 * Non-Destructive Replacement Version History, Short-Lived Signed URLs & Expiry/Tamper Defense,
 * Status Lifecycle (UPLOADED, VERIFIED, REJECTED, EXPIRED, MISSING, PENDING_REVIEW),
 * RBAC Enforcement (401/403), and Headless Chrome CDP Profile Documents UI.
 *
 * Strictly isolated: runs under VSA_TEST_MODE=1 with temp JSON DB, photos, & private docs dir.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');
const bcrypt = require('bcrypt');

const documentStorage = require('./services/documentStorage');

const PORT = 3991;
const CDP_PORT = 9227;
const BASE_URL = `http://127.0.0.1:${PORT}`;

const TINY_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const TINY_PNG_BUF = Buffer.from(TINY_PNG_B64, 'base64');
const TINY_PNG_DATA_URI = `data:image/png;base64,${TINY_PNG_B64}`;

const SAMPLE_PDF_V1_BUF = Buffer.from(
  '%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n',
  'ascii'
);
const FAKE_EXE_AS_PDF_BUF = Buffer.concat([Buffer.from('MZ\x90\x00\x03\x00\x00\x00', 'binary'), Buffer.from('THIS_PROGRAM_CANNOT_BE_RUN_IN_DOS_MODE')]);
const FAKE_SVG_AS_PNG_BUF = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', 'utf8');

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
  throw new Error('Phase 7 test server failed to become healthy within timeout');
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

async function runUnitChecks() {
  console.log('\n[Phase 7 Unit & Magic-Byte Checks]');

  const docsDir = documentStorage.resolveDocumentsDir();
  check(!docsDir.includes(`${path.sep}public`), `Private storage dir stays outside public static root (${docsDir})`);

  // Magic-byte validator tests
  const exeAsPdf = documentStorage.validateDocumentFileBuffer(FAKE_EXE_AS_PDF_BUF, {
    originalFilename: 'police_clearance.pdf',
    declaredMime: 'application/pdf'
  });
  check(exeAsPdf.valid === false && exeAsPdf.code === 'EXECUTABLE_MAGIC_BYTES', 'EXE renamed to .pdf rejected by magic-byte inspector');

  const pngAsPdf = documentStorage.validateDocumentFileBuffer(TINY_PNG_BUF, {
    originalFilename: 'spoofed.pdf',
    declaredMime: 'application/pdf'
  });
  check(pngAsPdf.valid === false && ['MIME_MAGIC_MISMATCH', 'EXTENSION_MAGIC_MISMATCH'].includes(pngAsPdf.code), 'PNG disguised with .pdf / application/pdf rejected for MIME/extension mismatch');

  const svgDisguised = documentStorage.validateDocumentFileBuffer(FAKE_SVG_AS_PNG_BUF, {
    originalFilename: 'xss.png',
    declaredMime: 'image/png'
  });
  check(svgDisguised.valid === false && svgDisguised.code === 'HTML_SVG_REJECTED', 'SVG/HTML active script payload rejected');

  const tooBig = documentStorage.validateDocumentFileBuffer(Buffer.alloc(11 * 1024 * 1024, 0x25), {
    originalFilename: 'huge.pdf',
    declaredMime: 'application/pdf',
    maxSizeBytes: 10 * 1024 * 1024
  });
  check(tooBig.valid === false && tooBig.code === 'FILE_TOO_LARGE', 'Oversized >10MB file rejected cleanly');

  const pdfOk = documentStorage.validateDocumentFileBuffer(SAMPLE_PDF_V1_BUF, {
    originalFilename: 'clearance.pdf',
    declaredMime: 'application/pdf'
  });
  check(pdfOk.valid === true && pdfOk.detectedFormat === 'pdf' && pdfOk.detectedMime === 'application/pdf' && pdfOk.sha256.length === 64, 'Valid %PDF-1.4 file accepted with SHA-256');

  const pngOk = documentStorage.validateDocumentFileBuffer(TINY_PNG_BUF, {
    originalFilename: 'aadhaar.png',
    declaredMime: 'image/png'
  });
  check(pngOk.valid === true && pngOk.detectedFormat === 'png' && pngOk.detectedMime === 'image/png', 'Valid PNG raster document accepted');

  // Signed token creation, verification, tamper, and expiry checks
  const secret = 'phase7-unit-hmac-secret-32chars!';
  const signed = documentStorage.createSignedDownloadToken({
    docUid: 'DOC-UNIT-1',
    employeeId: 'VSA-7001',
    versionNumber: 2,
    ttlSeconds: 120,
    signingSecret: secret
  });
  const okSig = documentStorage.verifySignedDownloadToken(signed.token, { docUid: 'DOC-UNIT-1', signingSecret: secret });
  check(okSig.valid === true && okSig.payload.v === 2, 'HMAC signed download token verifies valid payload');

  const wrongDoc = documentStorage.verifySignedDownloadToken(signed.token, { docUid: 'DOC-OTHER', signingSecret: secret });
  check(wrongDoc.valid === false && wrongDoc.reason === 'DOC_UID_MISMATCH', 'Signed URL bound strictly to target docUid');

  const tampered = `${signed.token.slice(0, -4)}ffff`;
  const badSig = documentStorage.verifySignedDownloadToken(tampered, { docUid: 'DOC-UNIT-1', signingSecret: secret });
  check(badSig.valid === false && badSig.reason === 'INVALID_SIGNATURE', 'Tampered HMAC signature rejected');

  const expiredSig = documentStorage.createSignedDownloadToken({
    docUid: 'DOC-UNIT-1',
    employeeId: 'VSA-7001',
    ttlSeconds: -10,
    signingSecret: secret
  });
  const expCheck = documentStorage.verifySignedDownloadToken(expiredSig.token, { docUid: 'DOC-UNIT-1', signingSecret: secret });
  check(expCheck.valid === false && expCheck.reason === 'SIGNED_URL_EXPIRED', 'Expired signed URL token rejected cleanly');

  check(
    ['UPLOADED', 'VERIFIED', 'REJECTED', 'EXPIRED', 'MISSING', 'PENDING_REVIEW'].every((s) => documentStorage.normalizeDocumentStatus(s) === s),
    'All 6 canonical document lifecycle statuses supported'
  );
}

async function runIntegrationAndUiChecks() {
  console.log('\n[Phase 7 HTTP Integration, RBAC, Versioning & Chrome CDP Checks]');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-phase7-test-'));
  const dbPath = path.join(tmpDir, 'data.json');
  const photosPath = path.join(tmpDir, 'photos.json');
  const docsDir = path.join(tmpDir, 'private_docs');
  fs.mkdirSync(docsDir, { recursive: true });

  const adminPass = 'Phase7Admin!999';
  const hrPass = 'Phase7Hr!999';
  const opPass = 'Phase7Op!999';
  const viewerPass = 'Phase7Viewer!999';
  const [adminHash, hrHash, opHash, viewerHash] = await Promise.all([
    bcrypt.hash(adminPass, 4),
    bcrypt.hash(hrPass, 4),
    bcrypt.hash(opPass, 4),
    bcrypt.hash(viewerPass, 4)
  ]);

  const todayIso = new Date().toISOString().slice(0, 10);
  const seedDb = {
    employees: [
      {
        id: 'VSA-7001',
        employeeCode: 'VSA-7001',
        name: 'Fayaz Ahmad Mir',
        fullName: 'Fayaz Ahmad Mir',
        fatherName: 'Ghulam Mir',
        department: 'SKIMS SOURA',
        designation: 'Security Supervisor',
        status: 'Active',
        canonicalStatus: 'ACTIVE',
        joiningDate: todayIso,
        cardIssueDate: todayIso,
        cardValidity: 3,
        secureToken: 'tok-p7-7001',
        documents: {
          photo: '/api/employees/VSA-7001/photo',
          aadhaar: 'Pending Verification',
          pan: 'Pending Verification',
          policeVerification: 'Pending Verification'
        }
      }
    ],
    templates: [],
    clients: [],
    deployment_projects: [],
    employee_documents: [],
    users: [
      { id: 1, email: 'admin7@valleysecurity.in', password: adminHash, role: 'ADMIN', isActive: true, data: { name: 'Phase7 Admin' } },
      { id: 2, email: 'hr7@valleysecurity.in', password: hrHash, role: 'HR', isActive: true, data: { name: 'Phase7 HR' } },
      { id: 3, email: 'op7@valleysecurity.in', password: opHash, role: 'ID_CARD_OPERATOR', isActive: true, data: { name: 'Phase7 Op' } },
      { id: 4, email: 'viewer7@valleysecurity.in', password: viewerHash, role: 'VIEWER', isActive: true, data: { name: 'Phase7 Viewer' } }
    ],
    settings: {
      departments: ['SKIMS SOURA'],
      designations: ['Security Supervisor'],
      manpowerTypes: ['Security Force'],
      site_enabled: true,
      initial_seeding_done: true
    }
  };

  fs.writeFileSync(dbPath, JSON.stringify(seedDb, null, 2), 'utf8');
  fs.writeFileSync(photosPath, JSON.stringify({ 'VSA-7001': { photo: TINY_PNG_DATA_URI, signature: '' } }), 'utf8');

  const serverProc = spawn('node', ['server.js'], {
    cwd: __dirname,
    env: {
      ...process.env,
      PORT: String(PORT),
      NODE_ENV: 'test',
      VSA_TEST_MODE: '1',
      VSA_TEST_DB_PATH: dbPath,
      VSA_TEST_PHOTOS_PATH: photosPath,
      VSA_DOCS_DIR: docsDir,
      JWT_SECRET: 'phase7-jwt-test-secret-0123456789'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let chromeProc = null;
  let cdp = null;

  try {
    await waitForHealth();
    const [adminLogin, hrLogin, opLogin, viewerLogin] = await Promise.all([
      loginRole('admin7@valleysecurity.in', adminPass),
      loginRole('hr7@valleysecurity.in', hrPass),
      loginRole('op7@valleysecurity.in', opPass),
      loginRole('viewer7@valleysecurity.in', viewerPass)
    ]);
    check(adminLogin.ok && hrLogin.ok && opLogin.ok && viewerLogin.ok, 'Authenticated ADMIN, HR, ID_CARD_OPERATOR, and VIEWER roles');

    const headersFor = (cookie) => ({
      'Content-Type': 'application/json',
      Cookie: cookie,
      Origin: BASE_URL
    });

    // 1. Unauthenticated access must fail 401
    const unauthList = await fetch(`${BASE_URL}/api/employees/VSA-7001/documents`);
    const unauthFile = await fetch(`${BASE_URL}/api/documents/DOC-ANY/file`);
    check(unauthList.status === 401 && unauthFile.status === 401, 'Unauthenticated document list & raw file URLs return 401');

    // 2. Unauthorized VIEWER & ID_CARD_OPERATOR roles must fail 403
    const viewerList = await fetch(`${BASE_URL}/api/employees/VSA-7001/documents`, { headers: { Cookie: viewerLogin.cookie } });
    const opUpload = await fetch(`${BASE_URL}/api/employees/VSA-7001/documents`, {
      method: 'POST',
      headers: headersFor(opLogin.cookie),
      body: JSON.stringify({ categoryCode: 'policeVerification', filename: 'pv.pdf', contentBase64: SAMPLE_PDF_V1_BUF.toString('base64') })
    });
    const viewerProfRes = await fetch(`${BASE_URL}/api/employees/VSA-7001/profile`, { headers: { Cookie: viewerLogin.cookie } });
    const viewerProf = await viewerProfRes.json();
    check(
      viewerList.status === 403 && opUpload.status === 403 && Array.isArray(viewerProf.employeeDocuments) && viewerProf.employeeDocuments.length === 0,
      'VIEWER and ID_CARD_OPERATOR blocked from private document endpoints (403) & omitted from /profile'
    );

    // 3. Reject EXE renamed to .pdf on live HTTP endpoint (both JSON and Multipart)
    const exeJsonRes = await fetch(`${BASE_URL}/api/employees/VSA-7001/documents`, {
      method: 'POST',
      headers: headersFor(hrLogin.cookie),
      body: JSON.stringify({
        categoryCode: 'policeVerification',
        filename: 'clearance_trojan.pdf',
        mimeType: 'application/pdf',
        contentBase64: FAKE_EXE_AS_PDF_BUF.toString('base64')
      })
    });
    const exeJsonBody = await exeJsonRes.json();
    check(exeJsonRes.status === 400 && exeJsonBody.code === 'EXECUTABLE_MAGIC_BYTES', 'POST /documents rejects EXE renamed to .pdf (400 EXECUTABLE_MAGIC_BYTES)');

    // 4. HR uploads authentic v1 PDF via multipart/form-data
    const fd = new FormData();
    fd.append('categoryCode', 'policeVerification');
    fd.append('notes', 'CID J&K Police Verification');
    fd.append('expiresAt', '2028-12-31');
    fd.append('file', new Blob([SAMPLE_PDF_V1_BUF], { type: 'application/pdf' }), 'clearance_v1.pdf');

    const upV1Res = await fetch(`${BASE_URL}/api/employees/VSA-7001/documents`, {
      method: 'POST',
      headers: { Cookie: hrLogin.cookie, Origin: BASE_URL },
      body: fd
    });
    const upV1Data = await upV1Res.json();
    const doc1 = upV1Data.document;
    check(
      upV1Res.status === 201 &&
        doc1?.versionNumber === 1 &&
        doc1?.isCurrent === true &&
        doc1?.status === 'UPLOADED' &&
        doc1?.detectedFormat === 'pdf' &&
        !('storagePath' in doc1) &&
        Boolean(upV1Data.signedUrl),
      `HR uploaded Police Verification v1 PDF cleanly (${doc1?.docUid}, no internal storagePath leaked)`
    );

    // Static web server cannot access private storage directly
    const staticLeakRes = await fetch(`${BASE_URL}/storage/private_documents/VSA-7001/${doc1?.docUid}.pdf`);
    check(staticLeakRes.status === 404, 'Static web root cannot access private document storage directly (404)');

    // Signed URL download works cleanly with private headers; VIEWER without sig is 403; tampered sig is 403
    const signedDlRes = await fetch(`${BASE_URL}${upV1Data.signedUrl}`);
    const signedDlBuf = Buffer.from(await signedDlRes.arrayBuffer());
    check(
      signedDlRes.status === 200 &&
        signedDlRes.headers.get('content-type')?.includes('application/pdf') &&
        signedDlRes.headers.get('x-content-type-options') === 'nosniff' &&
        signedDlRes.headers.get('cache-control')?.includes('no-store') &&
        Buffer.compare(signedDlBuf, SAMPLE_PDF_V1_BUF) === 0,
      'Short-lived signed download URL streams exact v1 PDF bytes with nosniff & private no-store headers'
    );

    const viewerRawFile = await fetch(`${BASE_URL}/api/documents/${encodeURIComponent(doc1.docUid)}/file`, {
      headers: { Cookie: viewerLogin.cookie }
    });
    const tamperedDlRes = await fetch(`${BASE_URL}${upV1Data.signedUrl}00`);
    const expiredSigRes = await fetch(`${BASE_URL}/api/documents/${encodeURIComponent(doc1.docUid)}/signed-url?ttl=1`, {
      headers: { Cookie: hrLogin.cookie }
    });
    const expSigData = await expiredSigRes.json();
    await new Promise((r) => setTimeout(r, 1500));
    const afterExpRes = await fetch(`${BASE_URL}${expSigData.signedUrl}`);
    check(
      viewerRawFile.status === 403 && tamperedDlRes.status === 403 && afterExpRes.status === 403,
      'Raw VIEWER (403), tampered sig (403), and expired 1s signed URL (403) all fail closed'
    );

    // 5. Non-destructive replacement upload v2 (PNG) preserves v1 history cleanly
    const upV2Res = await fetch(`${BASE_URL}/api/employees/VSA-7001/documents`, {
      method: 'POST',
      headers: headersFor(hrLogin.cookie),
      body: JSON.stringify({
        categoryCode: 'policeVerification',
        filename: 'clearance_v2.png',
        mimeType: 'image/png',
        contentBase64: TINY_PNG_DATA_URI
      })
    });
    const upV2Data = await upV2Res.json();
    const doc2 = upV2Data.document;

    const listRes = await fetch(`${BASE_URL}/api/employees/VSA-7001/documents`, { headers: { Cookie: hrLogin.cookie } });
    const listData = await listRes.json();
    const v1Hist = listData.documents.find((d) => d.docUid === doc1.docUid);
    const v2Curr = listData.documents.find((d) => d.docUid === doc2.docUid);
    check(
      upV2Res.status === 201 &&
        doc2?.versionNumber === 2 &&
        doc2?.isCurrent === true &&
        v1Hist && v1Hist.isCurrent === false && v1Hist.replacedByDocId === doc2.id && v1Hist.originalFilename === 'clearance_v1.pdf' &&
        v2Curr && v2Curr.isCurrent === true &&
        listData.currentDocuments.length === 1,
      'Replacement v2 preserves v1 metadata, replacedByDocId link & prior signed file cleanly'
    );

    // Confirm superseded v1 signed URL still retrieves original v1 PDF bytes
    const v1SignedMeta = await (await fetch(`${BASE_URL}/api/documents/${encodeURIComponent(doc1.docUid)}/signed-url`, { headers: { Cookie: adminLogin.cookie } })).json();
    const v1HistoricBytes = Buffer.from(await (await fetch(`${BASE_URL}${v1SignedMeta.signedUrl}`)).arrayBuffer());
    check(Buffer.compare(v1HistoricBytes, SAMPLE_PDF_V1_BUF) === 0, 'Superseded v1 binary artifact remains intact & retrievable via audit signed URL');

    // 6. Status transitions across VERIFIED, REJECTED, EXPIRED, PENDING_REVIEW, MISSING
    const verRes = await fetch(`${BASE_URL}/api/documents/${encodeURIComponent(doc2.docUid)}/status`, {
      method: 'PATCH',
      headers: headersFor(hrLogin.cookie),
      body: JSON.stringify({ status: 'VERIFIED' })
    });
    const rejRes = await fetch(`${BASE_URL}/api/documents/${encodeURIComponent(doc2.docUid)}/status`, {
      method: 'PATCH',
      headers: headersFor(hrLogin.cookie),
      body: JSON.stringify({ status: 'REJECTED', rejectionReason: 'Stamp blurry' })
    });
    const expStRes = await fetch(`${BASE_URL}/api/documents/${encodeURIComponent(doc2.docUid)}/status`, {
      method: 'PATCH',
      headers: headersFor(hrLogin.cookie),
      body: JSON.stringify({ status: 'EXPIRED' })
    });
    const missRes = await fetch(`${BASE_URL}/api/employees/VSA-7001/documents/aadhaar/status`, {
      method: 'POST',
      headers: headersFor(hrLogin.cookie),
      body: JSON.stringify({ status: 'MISSING' })
    });
    check(
      verRes.status === 200 && (await verRes.json()).document?.status === 'VERIFIED' &&
        rejRes.status === 200 && (await rejRes.json()).document?.rejectionReason === 'Stamp blurry' &&
        expStRes.status === 200 && (await expStRes.json()).document?.status === 'EXPIRED' &&
        missRes.status === 200 && (await missRes.json()).document?.status === 'MISSING',
      'PATCH /status & category status endpoints handle VERIFIED, REJECTED (with reason), EXPIRED, MISSING cleanly'
    );

    // 7. Headless Chrome CDP UI checks on Employee Profile Modal -> Documents Tab
    const chromeExe = findChromeExecutable();
    if (!chromeExe) {
      console.log('  INFO: Chrome/Edge binary not found; skipping CDP UI subchecks.');
    } else {
      const fakeExePath = path.join(tmpDir, 'bad_upload.pdf');
      const goodPngPath = path.join(tmpDir, 'valid_scan.png');
      fs.writeFileSync(fakeExePath, FAKE_EXE_AS_PDF_BUF);
      fs.writeFileSync(goodPngPath, TINY_PNG_BUF);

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
        await cdp.send('DOM.enable');

        await cdp.send('Page.navigate', { url: `${BASE_URL}/login.html` });
        await new Promise((r) => setTimeout(r, 700));
        await cdp.evaluate(`
          (async () => {
            const res = await fetch('/api/login', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ email: 'hr7@valleysecurity.in', password: '${hrPass}' })
            });
            const data = await res.json();
            sessionStorage.setItem('currentUser', JSON.stringify(data.user));
          })()
        `);

        await cdp.send('Page.navigate', { url: `${BASE_URL}/#directory` });
        let profileFnReady = false;
        for (let i = 0; i < 35; i++) {
          if (await cdp.evaluate("typeof openEmployeeProfile === 'function'")) {
            profileFnReady = true;
            break;
          }
          await new Promise((r) => setTimeout(r, 200));
        }
        check(profileFnReady, 'Headless Chrome loaded admin portal & openEmployeeProfile');

        await cdp.evaluate("openEmployeeProfile('VSA-7001', 'documents')");
        let docVaultReady = false;
        for (let i = 0; i < 25; i++) {
          docVaultReady = await cdp.evaluate("Boolean(document.getElementById('btn-doc-upload') && document.getElementById('doc-vault-list'))");
          if (docVaultReady) break;
          await new Promise((r) => setTimeout(r, 150));
        }
        check(docVaultReady, 'Profile Documents tab rendered Document Vault & Upload UI cleanly');

        // UI/UX >= 44px touch targets audit
        const heights = await cdp.evaluate(`
          ({
            cat: document.getElementById('doc-upload-category')?.getBoundingClientRect().height || 0,
            file: document.getElementById('doc-upload-file')?.getBoundingClientRect().height || 0,
            btn: document.getElementById('btn-doc-upload')?.getBoundingClientRect().height || 0,
            verify: document.querySelector('.btn-doc-verify')?.getBoundingClientRect().height || 0,
            signed: document.querySelector('.btn-doc-signed-view')?.getBoundingClientRect().height || 0
          })
        `);
        check(
          heights.cat >= 44 && heights.file >= 44 && heights.btn >= 44 && heights.verify >= 44 && heights.signed >= 44,
          `Phase 7 UI controls satisfy >=44px touch targets (cat=${heights.cat}px, file=${heights.file}px, upload=${heights.btn}px, verify=${heights.verify}px, signed=${heights.signed}px)`
        );

        // Helper to set file input via CDP DOM.setFileInputFiles
        const docNode = await cdp.send('DOM.getDocument', { depth: -1 });
        const inputNode = await cdp.send('DOM.querySelector', {
          nodeId: docNode.root.nodeId,
          selector: '#doc-upload-file'
        });
        await cdp.send('DOM.setFileInputFiles', { nodeId: inputNode.nodeId, files: [fakeExePath] });
        await cdp.evaluate(`
          document.getElementById('doc-upload-category').value = 'policeVerification';
          document.getElementById('btn-doc-upload').click();
        `);
        let rejectMsg = '';
        for (let i = 0; i < 25; i++) {
          rejectMsg = await cdp.evaluate("document.getElementById('doc-vault-feedback')?.innerText || ''");
          if (rejectMsg.includes('MZ/PE executable') || rejectMsg.includes('magic-byte')) break;
          await new Promise((r) => setTimeout(r, 150));
        }
        check(
          rejectMsg.includes('MZ/PE executable'),
          `Chrome UI displays clear magic-byte rejection message for disguised EXE (${rejectMsg})`
        );

        // Now upload real valid PNG via UI -> becomes v3 Current, v2 & v1 remain in list -> Verify -> OK
        const docNode2 = await cdp.send('DOM.getDocument', { depth: -1 });
        const inputNode2 = await cdp.send('DOM.querySelector', {
          nodeId: docNode2.root.nodeId,
          selector: '#doc-upload-file'
        });
        await cdp.send('DOM.setFileInputFiles', { nodeId: inputNode2.nodeId, files: [goodPngPath] });
        await cdp.evaluate(`
          document.getElementById('doc-upload-category').value = 'policeVerification';
          document.getElementById('doc-upload-notes').value = 'Chrome UI v3 upload';
          document.getElementById('btn-doc-upload').click();
        `);
        let v3Visible = false;
        for (let i = 0; i < 30; i++) {
          const listTxt = await cdp.evaluate("document.getElementById('doc-vault-list')?.innerText || ''");
          if (listTxt.includes('v3 Current') && listTxt.includes('v2 Superseded') && listTxt.includes('v1 Superseded')) {
            v3Visible = true;
            break;
          }
          await new Promise((r) => setTimeout(r, 150));
        }
        check(v3Visible, 'Chrome UI shows v3 Current plus v2 & v1 Superseded version history in Document Vault');

        // Verify v3 in Chrome UI
        await cdp.evaluate(`
          document.querySelector('.btn-doc-verify')?.click();
        `);
        let verifiedShown = false;
        for (let i = 0; i < 25; i++) {
          const firstRow = await cdp.evaluate("document.querySelector('.doc-vault-row')?.innerText || ''");
          if (firstRow.includes('VERIFIED')) {
            verifiedShown = true;
            break;
          }
          await new Promise((r) => setTimeout(r, 150));
        }
        check(verifiedShown, 'Chrome UI Verify button transitions uploaded v3 document to VERIFIED');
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
  console.log('  PHASE 7 VERIFICATION: PRIVATE DOCUMENT VAULT ENGINE ');
  console.log('======================================================');
  await runUnitChecks();
  await runIntegrationAndUiChecks();
  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
})();
