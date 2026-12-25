/**
 * Isolated Test Server & Fixture Environment Helper (Phase 11)
 * Enforces VSA_TEST_MODE=1 with temp DB JSON, photos JSON, private docs dir, and bulk artifacts dir.
 * Never connects to production Neon DATABASE_URL.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const bcrypt = require('bcrypt');
const { waitForHealth } = require('./chromeCdp');

const ROOT = path.resolve(__dirname, '..', '..');
const TINY_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const TINY_PNG_BUF = Buffer.from(TINY_PNG_B64, 'base64');
const TINY_PNG_DATA_URI = `data:image/png;base64,${TINY_PNG_B64}`;

const VALID_PDF_BUF = Buffer.from(
  '%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>\nendobj\nxref\n0 4\n0000000000 65535 f \ntrailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n180\n%%EOF\n',
  'ascii'
);

async function createSeedUsers() {
  const passes = {
    superAdmin: 'P11Super!999',
    admin: 'P11Admin!999',
    hr: 'P11Hr!999',
    op: 'P11Op!999',
    viewer: 'P11Viewer!999'
  };
  const [superHash, adminHash, hrHash, opHash, viewerHash] = await Promise.all([
    bcrypt.hash(passes.superAdmin, 4),
    bcrypt.hash(passes.admin, 4),
    bcrypt.hash(passes.hr, 4),
    bcrypt.hash(passes.op, 4),
    bcrypt.hash(passes.viewer, 4)
  ]);

  const users = [
    { id: 1, name: 'Phase11 Super Admin', email: 'super11@valleysecurity.in', password: superHash, role: 'SUPER_ADMIN', active: true },
    { id: 2, name: 'Phase11 Admin', email: 'admin11@valleysecurity.in', password: adminHash, role: 'ADMIN', active: true },
    { id: 3, name: 'Phase11 HR', email: 'hr11@valleysecurity.in', password: hrHash, role: 'HR', active: true },
    { id: 4, name: 'Phase11 Operator', email: 'op11@valleysecurity.in', password: opHash, role: 'ID_CARD_OPERATOR', active: true },
    { id: 5, name: 'Phase11 Viewer', email: 'viewer11@valleysecurity.in', password: viewerHash, role: 'VIEWER', active: true }
  ];
  return { passes, users };
}

async function startIsolatedServer({ port, seedDb = null, seedPhotos = null, extraEnv = {} }) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-phase11-'));
  const dbPath = path.join(tmpDir, 'db.json');
  const photosPath = path.join(tmpDir, 'photos.json');
  const docsDir = path.join(tmpDir, 'private_docs');
  const bulkDir = path.join(tmpDir, 'bulk_artifacts');
  const chromeUserDir = path.join(tmpDir, 'chrome_prof');
  fs.mkdirSync(docsDir, { recursive: true });
  fs.mkdirSync(bulkDir, { recursive: true });

  const { passes, users } = await createSeedUsers();
  const baseDb = seedDb || {};
  const fullDb = {
    employees: baseDb.employees || [],
    templates: baseDb.templates || [],
    users: baseDb.users || users,
    audit_logs: baseDb.audit_logs || [],
    notifications: baseDb.notifications || [],
    deployment_projects: baseDb.deployment_projects || [],
    departments: baseDb.departments || ['SKIMS', 'IUST', 'NIFT'],
    designations: baseDb.designations || ['Security Guard', 'Supervisor', 'Lady Guard'],
    manpowerTypes: baseDb.manpowerTypes || ['Skilled', 'Semi-Skilled'],
    id_cards: baseDb.id_cards || [],
    id_card_revocations: baseDb.id_card_revocations || [],
    id_card_verifications: baseDb.id_card_verifications || [],
    cardRenewals: baseDb.cardRenewals || [],
    employee_documents: baseDb.employee_documents || [],
    bulk_operations: baseDb.bulk_operations || [],
    duplicate_review_flags: baseDb.duplicate_review_flags || []
  };
  fs.writeFileSync(dbPath, JSON.stringify(fullDb, null, 2));
  fs.writeFileSync(photosPath, JSON.stringify(seedPhotos || {}, null, 2));

  const env = {
    ...process.env,
    VSA_TEST_MODE: '1',
    NODE_ENV: 'test',
    PORT: String(port),
    VSA_TEST_DB_PATH: dbPath,
    VSA_TEST_PHOTOS_PATH: photosPath,
    VSA_DOCS_DIR: docsDir,
    VSA_BULK_ARTIFACTS_DIR: bulkDir,
    ...extraEnv
  };
  delete env.DATABASE_URL;

  const baseUrl = `http://127.0.0.1:${port}`;
  const serverProc = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let stderrBuf = '';
  serverProc.stderr.on('data', (d) => { stderrBuf += d.toString(); });

  try {
    await waitForHealth(baseUrl);
  } catch (err) {
    try { serverProc.kill('SIGKILL'); } catch (_) {}
    throw new Error(`${err.message}\nServer stderr:\n${stderrBuf}`);
  }

  return {
    baseUrl,
    tmpDir,
    dbPath,
    photosPath,
    docsDir,
    bulkDir,
    chromeUserDir,
    passes,
    users,
    serverProc,
    async stop() {
      try { serverProc.kill('SIGTERM'); } catch (_) {}
      await new Promise((r) => setTimeout(r, 300));
      try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 80 }); } catch (_) {}
    }
  };
}

async function loginApi(baseUrl, email, password) {
  const res = await fetch(`${baseUrl}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password })
  });
  const data = await res.json();
  const cookieHeader = res.headers.get('set-cookie') || '';
  const m = cookieHeader.match(/auth_token=([^;]+)/);
  if (!res.ok || !m) throw new Error(`API login failed for ${email}: ${res.status}`);
  return {
    cookie: `auth_token=${m[1]}`,
    user: data.user,
    headers: {
      'Content-Type': 'application/json',
      Cookie: `auth_token=${m[1]}`,
      Origin: baseUrl
    }
  };
}

module.exports = {
  createSeedUsers,
  TINY_PNG_B64,
  TINY_PNG_BUF,
  TINY_PNG_DATA_URI,
  VALID_PDF_BUF,
  startIsolatedServer,
  loginApi
};
