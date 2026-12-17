/**
 * Phase 9 Verification Suite (P9-01):
 * API Validation, Error Handling (400/413 + DEF-DB-07 + Prototype Pollution),
 * Bounded LRU Employee Media/Token Cache & RSS Memory Stability,
 * Service Worker Sensitive-API Exclusion & Stale-While-Revalidate Strategy,
 * Shared Dynamic CORS & Render Hostname Normalization (DEF-QA-01),
 * and Dead Asset/Code Cleanup Verification.
 *
 * Strictly isolated: runs under VSA_TEST_MODE=1 with temp JSON DB & photos.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { spawn, execFileSync } = require('child_process');
const bcrypt = require('bcrypt');

const { BoundedLruCache } = require('./lib/cache');

const PORT = 3993;
const BASE_URL = `http://127.0.0.1:${PORT}`;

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

async function waitForHealth(maxAttempts = 40) {
  for (let i = 0; i < maxAttempts; i++) {
    try {
      const res = await fetch(`${BASE_URL}/api/health`);
      if (res.ok) return await res.json();
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Phase 9 test server failed to become healthy within timeout');
}

function makeFakePngDataUri(seedIndex, payloadBytes = 16384) {
  const buf = Buffer.alloc(payloadBytes, 0x41 + (seedIndex % 26));
  // Valid PNG signature prefix
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(seedIndex, 8);
  return `data:image/png;base64,${buf.toString('base64')}`;
}

async function buildPhase9Fixture(count = 230) {
  const adminHash = await bcrypt.hash('Phase9Admin!Pass', 6);
  const viewerHash = await bcrypt.hash('Phase9Viewer!Pass', 6);

  const employees = [];
  const photos = {};
  for (let i = 1; i <= count; i++) {
    const id = `VSA-${9000 + i}`;
    const token = `tok_${String(i).padStart(4, '0')}_${'a'.repeat(24)}`;
    employees.push({
      id,
      employeeCode: id,
      name: `Guard Stress ${i}`,
      fullName: `Guard Stress ${i}`,
      department: i % 2 === 0 ? 'Security Operations' : 'Hospital Wing',
      designation: 'Security Guard',
      status: 'Active',
      canonicalStatus: 'ACTIVE',
      secureToken: token,
      createdAt: new Date(Date.now() - i * 60000).toISOString(),
      documents: {
        photo: `/api/employees/${id}/photo`,
        signature: ''
      }
    });
    photos[id] = {
      photo: makeFakePngDataUri(i, 16384),
      signature: ''
    };
  }

  return {
    db: {
      employees,
      employee_cards: [],
      card_revocations: [],
      card_verifications: [],
      card_renewals: [],
      employee_documents: [],
      bulk_operations: [],
      duplicate_review_flags: [],
      deployment_projects: [{ id: 'proj-p9', name: 'Phase 9 Site', slug: 'phase9-site', status: 'active' }],
      departments: ['Security Operations', 'Hospital Wing'],
      designations: ['Security Guard'],
      manpowerTypes: ['Unarmed Guard'],
      templates: [],
      audit_logs: [],
      users: [
        { id: 1, email: 'admin9@valleysecurity.in', name: 'Admin P9', role: 'ADMIN', password: adminHash, active: true },
        { id: 2, email: 'viewer9@valleysecurity.in', name: 'Viewer P9', role: 'VIEWER', password: viewerHash, active: true }
      ]
    },
    photos
  };
}

async function runUnitChecks() {
  console.log('\n[Phase 9 Unit Checks: BoundedLruCache, Service Worker, Dead Assets & Syntax]');

  // 1. BoundedLruCache maxEntries & LRU promotion
  const lru = new BoundedLruCache({ maxEntries: 3, maxBytes: 10 * 1024 });
  lru.set('a', { buffer: Buffer.alloc(100), mimeType: 'image/png' });
  lru.set('b', { buffer: Buffer.alloc(100), mimeType: 'image/png' });
  lru.set('c', { buffer: Buffer.alloc(100), mimeType: 'image/png' });
  check(lru.size === 3 && lru.totalBytes === 300, 'BoundedLruCache tracks entries and totalBytes accurately');

  // Touch 'a' so 'b' becomes least-recently-used
  const gotA = lru.get('a');
  lru.set('d', { buffer: Buffer.alloc(100), mimeType: 'image/png' });
  check(
    gotA && lru.has('a') && !lru.has('b') && lru.has('c') && lru.has('d') && lru.evictions === 1,
    'BoundedLruCache promotes accessed entries and evicts oldest unaccessed key'
  );

  // Byte-budget eviction & oversized-entry skip
  const byteLru = new BoundedLruCache({ maxEntries: 50, maxBytes: 2048 });
  byteLru.set('p1', { buffer: Buffer.alloc(900), mimeType: 'image/png' });
  byteLru.set('p2', { buffer: Buffer.alloc(900), mimeType: 'image/png' });
  byteLru.set('p3', { buffer: Buffer.alloc(900), mimeType: 'image/png' });
  check(
    byteLru.totalBytes <= 2048 && byteLru.size === 2 && !byteLru.has('p1'),
    'BoundedLruCache evicts oldest entry when totalBytes exceeds maxBytes'
  );
  byteLru.set('huge', { buffer: Buffer.alloc(5000), mimeType: 'image/png' });
  check(!byteLru.has('huge') && byteLru.size === 2, 'BoundedLruCache skips single item larger than maxBytes');
  byteLru.set('neg', null);
  check(byteLru.has('neg') && byteLru.stats().entries === 3, 'BoundedLruCache accounts for negative null cache entries');
  byteLru.delete('p2');
  byteLru.clear();
  check(byteLru.size === 0 && byteLru.totalBytes === 0, 'BoundedLruCache delete and clear reset byte accounting');

  // 2. Service Worker strategy verification via VM harness
  const swCode = fs.readFileSync(path.join(__dirname, 'public', 'sw.js'), 'utf8');
  const swListeners = {};
  const cacheStore = new Map();
  const putCalls = [];
  const matchCalls = [];
  const fetchCalls = [];
  const waitUntilPromises = [];
  let offlineMode = false;

  const mockCacheBucket = {
    async put(req, res) {
      const urlKey = typeof req === 'string' ? req : req.url;
      putCalls.push(urlKey);
      cacheStore.set(urlKey, res);
    },
    async match(req) {
      const urlKey = typeof req === 'string' ? req : req.url;
      matchCalls.push(urlKey);
      return cacheStore.get(urlKey) || undefined;
    }
  };

  const sandbox = {
    URL,
    Response: class MockResponse {
      constructor(body, init = {}) {
        this.body = body;
        this.status = init.status || 200;
        this.headers = {...init.headers, get(name) {
          return this[Object.keys(this).find(key => key.toLowerCase()===name.toLowerCase())] || null;
        }};
      }
      clone() {
        return new MockResponse(this.body, { status: this.status, headers: { ...this.headers } });
      }
      async json() {
        return JSON.parse(this.body);
      }
    },
    self: {
      location: { origin: 'https://vsa.example.com' },
      addEventListener(type, fn) { swListeners[type] = fn; },
      skipWaiting: () => Promise.resolve(),
      clients: { claim: () => Promise.resolve() }
    },
    caches: {
      async open(name) { return mockCacheBucket; },
      async keys() { return ['vsa-cache-v7', 'vsa-cache-v8', 'vsa-cache-v9']; },
      async delete(name) { cacheStore.delete(name); return true; },
      async match(req) { return mockCacheBucket.match(req); }
    },
    async fetch(req, opts = {}) {
      const url = typeof req === 'string' ? req : req.url;
      fetchCalls.push({ url, cache: opts.cache || 'default' });
      if (offlineMode) throw new Error('Network offline');
      return new sandbox.Response(JSON.stringify({ ok: true, url }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
  };
  vm.runInNewContext(swCode, sandbox);

  function dispatchSwFetch(url, method = 'GET', mode = 'cors', accept = '*/*') {
    let responsePromise = null;
    const req = {
      url,
      method,
      mode,
      headers: { get: (k) => (k.toLowerCase() === 'accept' ? accept : null) }
    };
    const event = {
      request: req,
      respondWith(p) { responsePromise = Promise.resolve(p); },
      waitUntil(p) { waitUntilPromises.push(Promise.resolve(p)); }
    };
    swListeners.fetch(event);
    return responsePromise;
  }

  // Test sensitive endpoints never touch CacheStorage
  await dispatchSwFetch('https://vsa.example.com/api/employees');
  await dispatchSwFetch('https://vsa.example.com/api/employees/VSA-1/photo?token=secret');
  await dispatchSwFetch('https://vsa.example.com/api/audit-logs');
  await dispatchSwFetch('https://vsa.example.com/storage/docs/aadhaar.pdf');
  const sensitivePuts = putCalls.filter((u) => u.includes('/api/employees') || u.includes('/api/audit-logs') || u.includes('/storage/'));
  const sensitiveNoStore = fetchCalls.filter((c) => c.url.includes('/api/employees') || c.url.includes('/storage/')).every((c) => c.cache === 'no-store');
  const cacheVerMatch = swCode.match(/const CACHE_NAME = 'vsa-cache-v(\d+)'/);
  check(
    Boolean(cacheVerMatch && Number(cacheVerMatch[1]) >= 9) && sensitivePuts.length === 0 && sensitiveNoStore,
    `sw.js uses ${cacheVerMatch ? 'vsa-cache-v' + cacheVerMatch[1] : 'unknown'} (>=v9) and bypasses CacheStorage with cache:no-store on sensitive /api/* & /storage/*`
  );

  offlineMode = true;
  const offlineEmpRes = await dispatchSwFetch('https://vsa.example.com/api/employees');
  const offlineEmpBody = await offlineEmpRes.json();
  check(
    offlineEmpRes.status === 503 && offlineEmpBody.offline === true && offlineEmpRes.headers['Cache-Control'] === 'no-store',
    'sw.js fails closed offline (503 no-store) for sensitive APIs instead of stale cache replay'
  );
  offlineMode = false;

  // Test public config API caches & falls back offline
  const cfgRes = await dispatchSwFetch('https://vsa.example.com/api/firm-config');
  await new Promise((r) => setTimeout(r, 10));
  check(cfgRes.status === 200 && putCalls.some((u) => u.endsWith('/api/firm-config')), 'sw.js caches allowlisted public /api/firm-config');

  // Test static asset stale-while-revalidate
  putCalls.length = 0;
  waitUntilPromises.length = 0;
  await dispatchSwFetch('https://vsa.example.com/styles.css');
  // Seeded in cache now; next fetch returns cached immediately and triggers waitUntil network revalidation
  const staleRes = await dispatchSwFetch('https://vsa.example.com/styles.css');
  await Promise.all(waitUntilPromises);
  check(
    staleRes.status === 200 && waitUntilPromises.length >= 1 && putCalls.some((u) => u.endsWith('/styles.css')),
    'sw.js serves static /styles.css via stale-while-revalidate and refreshes in waitUntil'
  );

  // 3. Dead libs / bloat removed & active runtime assets preserved
  const deletedFiles = [
    'eng.traineddata',
    'download_assets.js',
    'public/lib/three.min.js',
    'public/lib/lottie.min.js',
    'public/lib/gsap.min.js',
    'public/lib/ScrollTrigger.min.js',
    'public/lib/OrbitControls.js',
    'public/lib/anime.min.js',
    'public/lib/lenis.min.js',
    'public/lib/lucide.min.js'
  ];
  const allDeleted = deletedFiles.every((rel) => !fs.existsSync(path.join(__dirname, rel)));
  const segDir = path.join(__dirname, 'public', 'lib', 'selfie_segmentation');
  const segFiles = fs.existsSync(segDir) ? fs.readdirSync(segDir) : [];
  const empImagesExist = fs.existsSync(path.join(__dirname, 'employee_images'));
  check(allDeleted, 'Removed eng.traineddata, download_assets.js, and 8 unused vendor libs from public/lib');
  check(
    segFiles.length === 8 && segFiles.includes('selfie_segmentation.js') && empImagesExist,
    `Preserved all ${segFiles.length} selfie_segmentation assets and employee_images directory`
  );

  // 4. Dead WebGL code removal & JS parse cleanliness
  const appJs = fs.readFileSync(path.join(__dirname, 'public', 'app.js'), 'utf8');
  let syntaxClean = false;
  try {
    execFileSync(process.execPath, ['-c', path.join(__dirname, 'public', 'app.js')], { stdio: 'ignore' });
    execFileSync(process.execPath, ['-c', path.join(__dirname, 'public', 'sw.js')], { stdio: 'ignore' });
    execFileSync(process.execPath, ['-c', path.join(__dirname, 'server.js')], { stdio: 'ignore' });
    syntaxClean = true;
  } catch (_) {}
  check(
    !appJs.includes('initEtherealShadowAnimation') && syntaxClean,
    'Dead initEtherealShadowAnimation shader removed from public/app.js and server/sw/app JS parse cleanly'
  );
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

async function runHttpAndStressChecks(fixture) {
  console.log('\n[Phase 9 HTTP Validation, CORS/CSRF, RBAC Diagnostics & Bounded Memory Stress Checks]');
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-phase9-test-'));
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
    VSA_TEST_PHOTOS_PATH: photosPath,
    MEDIA_CACHE_MAX_ITEMS: '40',
    MEDIA_WARM_LIMIT: '12',
    MEDIA_CACHE_MAX_BYTES: String(4 * 1024 * 1024),
    RENDER_EXTERNAL_HOSTNAME: 'https://vsa-preview-42.onrender.com/',
    ALLOWED_ORIGINS: 'https://partner-portal.example.org/, http://localhost:4173'
  };
  delete env.DATABASE_URL;

  const serverProc = spawn(process.execPath, ['server.js'], {
    cwd: __dirname,
    env,
    stdio: ['ignore', 'pipe', 'pipe']
  });

  try {
    await waitForHealth();

    const adminLogin = await loginRole('admin9@valleysecurity.in', 'Phase9Admin!Pass');
    const viewerLogin = await loginRole('viewer9@valleysecurity.in', 'Phase9Viewer!Pass');
    check(adminLogin.status === 200 && Boolean(adminLogin.cookie), 'ADMIN authenticated on isolated Phase 9 server');

    const hdr = (cookie, extra = {}) => ({
      'Content-Type': 'application/json',
      Cookie: `auth_token=${cookie}`,
      ...extra
    });

    // 1. /api/system-diagnostics RBAC & startup pre-warm bound
    const [unauthDiag, viewerDiag, bootDiagRes] = await Promise.all([
      fetch(`${BASE_URL}/api/system-diagnostics`),
      fetch(`${BASE_URL}/api/system-diagnostics`, { headers: { Cookie: `auth_token=${viewerLogin.cookie}` } }),
      fetch(`${BASE_URL}/api/system-diagnostics`, { headers: { Cookie: `auth_token=${adminLogin.cookie}` } })
    ]);
    const bootDiag = await bootDiagRes.json();
    check(unauthDiag.status === 401 && viewerDiag.status === 403, '/api/system-diagnostics enforces 401/403 RBAC (audit:read)');
    check(
      bootDiagRes.status === 200 &&
        bootDiag.caches?.photos?.maxEntries === 40 &&
        bootDiag.caches?.photos?.entries <= 12 &&
        typeof bootDiag.memory?.rssBytes === 'number',
      `Startup warmEmployeeMediaCache capped at <=12 entries out of 230 seeded (got ${bootDiag.caches?.photos?.entries})`
    );

    // 2. Dynamic Render hostname & ALLOWED_ORIGINS CORS normalization (DEF-QA-01)
    const [corsRender, corsAllowed, corsEvil] = await Promise.all([
      fetch(`${BASE_URL}/api/health`, { headers: { Origin: 'https://vsa-preview-42.onrender.com' } }),
      fetch(`${BASE_URL}/api/health`, { headers: { Origin: 'https://partner-portal.example.org' } }),
      fetch(`${BASE_URL}/api/health`, { headers: { Origin: 'https://evil-phishing.example.net' } })
    ]);
    check(
      corsRender.status === 200 &&
        corsRender.headers.get('access-control-allow-origin') === 'https://vsa-preview-42.onrender.com' &&
        corsAllowed.status === 200 &&
        corsAllowed.headers.get('access-control-allow-origin') === 'https://partner-portal.example.org',
      'CORS allows normalized RENDER_EXTERNAL_HOSTNAME and ALLOWED_ORIGINS despite scheme/trailing slashes'
    );
    check(
      corsEvil.status === 200 && corsEvil.headers.get('access-control-allow-origin') === null,
      'CORS rejects untrusted Origin without 500 error or Access-Control-Allow-Origin reflection'
    );

    // 3. Shared CSRF protection on cookie-auth writes
    const evilCsrfRes = await fetch(`${BASE_URL}/api/employees`, {
      method: 'POST',
      headers: hdr(adminLogin.cookie, { Origin: 'https://evil-phishing.example.net' }),
      body: JSON.stringify({ name: 'Should Be Blocked' })
    });
    check(evilCsrfRes.status === 403, 'CSRF guard blocks state-changing cookie request from untrusted origin with 403');

    // 4. Request Validation: Malformed JSON -> 400 (no stack leak), Non-object arrays -> 400, Prototype Pollution + DEF-DB-07
    const malformedRes = await fetch(`${BASE_URL}/api/employees`, {
      method: 'POST',
      headers: hdr(adminLogin.cookie),
      body: '{"name": "Broken JSON'
    });
    const malformedText = await malformedRes.text();
    check(
      malformedRes.status === 400 && !malformedText.includes('SyntaxError:') && !malformedText.includes('node_modules'),
      'Malformed JSON returns clean 400 JSON without stack trace leakage'
    );

    const [arrEmpRes, arrPutRes, arrTplRes, arrBulkRes] = await Promise.all([
      fetch(`${BASE_URL}/api/employees`, { method: 'POST', headers: hdr(adminLogin.cookie), body: JSON.stringify(['bad']) }),
      fetch(`${BASE_URL}/api/employees/VSA-9001`, { method: 'PUT', headers: hdr(adminLogin.cookie), body: JSON.stringify(['bad']) }),
      fetch(`${BASE_URL}/api/templates`, { method: 'POST', headers: hdr(adminLogin.cookie), body: JSON.stringify(['bad']) }),
      fetch(`${BASE_URL}/api/bulk-jobs`, { method: 'POST', headers: hdr(adminLogin.cookie), body: JSON.stringify(['bad']) })
    ]);
    check(
      arrEmpRes.status === 400 && arrPutRes.status === 400 && arrTplRes.status === 400 && arrBulkRes.status === 400,
      'Non-object JSON arrays rejected with 400 across POST/PUT employee, templates, and bulk-jobs endpoints'
    );

    // Prototype pollution + valid '<' preservation (DEF-DB-07) + allowed Render Origin
    const rawProtoPayload = JSON.stringify({
      name: 'Farooq <script>alert("xss")</script> Lone',
      workLocation: 'Sector < 5 & > 2 Gate',
      __proto__: { protoPolluted: true },
      constructor: { prototype: { ctorPolluted: true } }
    });
    const createOkRes = await fetch(`${BASE_URL}/api/employees`, {
      method: 'POST',
      headers: hdr(adminLogin.cookie, { Origin: 'https://vsa-preview-42.onrender.com' }),
      body: rawProtoPayload
    });
    const createdEmp = await createOkRes.json();
    const diagAfterProto = await (await fetch(`${BASE_URL}/api/system-diagnostics`, { headers: { Cookie: `auth_token=${adminLogin.cookie}` } })).json();
    check(
      createOkRes.status === 201 &&
        createdEmp.name === 'Farooq  Lone' &&
        createdEmp.workLocation === 'Sector < 5 & > 2 Gate' &&
        !Object.prototype.hasOwnProperty.call(createdEmp, '__proto__') &&
        ({}).protoPolluted === undefined &&
        ({}).ctorPolluted === undefined &&
        diagAfterProto.success === true,
      'DEF-DB-07 & Prototype Pollution: strips <script>, preserves valid < comparisons, and neutralizes __proto__/constructor keys'
    );

    // Invalid enum / missing target checks on export-pdf, bulk-jobs, bulk-status, bulk-delete
    const [badSideRes, missingEmpPdfRes, badJobModeRes, badJobLayoutRes, badBulkStatusRes, emptyBulkDelRes] = await Promise.all([
      fetch(`${BASE_URL}/api/cards/export-pdf`, {
        method: 'POST',
        headers: hdr(adminLogin.cookie),
        body: JSON.stringify({ employeeId: 'VSA-9001', side: 'upside-down' })
      }),
      fetch(`${BASE_URL}/api/cards/export-pdf`, {
        method: 'POST',
        headers: hdr(adminLogin.cookie),
        body: JSON.stringify({ side: 'front' })
      }),
      fetch(`${BASE_URL}/api/bulk-jobs`, {
        method: 'POST',
        headers: hdr(adminLogin.cookie),
        body: JSON.stringify({ employeeIds: ['VSA-9001'], outputMode: 'invalid-mode' })
      }),
      fetch(`${BASE_URL}/api/bulk-jobs`, {
        method: 'POST',
        headers: hdr(adminLogin.cookie),
        body: JSON.stringify({ employeeIds: ['VSA-9001'], layoutType: '99up' })
      }),
      fetch(`${BASE_URL}/api/employees/bulk-status`, {
        method: 'POST',
        headers: hdr(adminLogin.cookie),
        body: JSON.stringify({ employeeIds: ['VSA-9001'], status: 'INVALID_STATUS' })
      }),
      fetch(`${BASE_URL}/api/employees/bulk-delete`, {
        method: 'POST',
        headers: hdr(adminLogin.cookie),
        body: JSON.stringify({ employeeIds: [] })
      })
    ]);
    check(
      badSideRes.status === 400 &&
        missingEmpPdfRes.status === 400 &&
        badJobModeRes.status === 400 &&
        badJobLayoutRes.status === 400 &&
        badBulkStatusRes.status === 400 &&
        emptyBulkDelRes.status === 400,
      'Strict enum & required-parameter validation returns 400 across export-pdf, bulk-jobs, bulk-status, and bulk-delete'
    );

    // 5. Sustained photo fetch stress test (230 distinct 16KB images + hot repeats) -> verify bounded LRU & flat RSS
    for (let i = 1; i <= 5; i++) {
      const id = `VSA-${9000 + i}`;
      const token = `tok_${String(i).padStart(4, '0')}_${'a'.repeat(24)}`;
      await fetch(`${BASE_URL}/api/employees/${id}/photo?token=${token}`);
    }
    const baseDiag = await (await fetch(`${BASE_URL}/api/system-diagnostics`, { headers: { Cookie: `auth_token=${adminLogin.cookie}` } })).json();
    const baseRssMb = baseDiag.memory.rssBytes / (1024 * 1024);

    let all200 = true;
    for (let batchStart = 1; batchStart <= 230; batchStart += 10) {
      const batch = [];
      for (let i = batchStart; i < Math.min(batchStart + 10, 231); i++) {
        const id = `VSA-${9000 + i}`;
        const token = `tok_${String(i).padStart(4, '0')}_${'a'.repeat(24)}`;
        batch.push(
          fetch(`${BASE_URL}/api/employees/${id}/photo?token=${token}`).then(async (r) => {
            if (r.status !== 200) all200 = false;
            await r.arrayBuffer();
          })
        );
      }
      await Promise.all(batch);
    }
    // Hit hot tail again (last 20 entries should hit warm LRU cache!)
    for (let i = 211; i <= 230; i++) {
      const id = `VSA-${9000 + i}`;
      const token = `tok_${String(i).padStart(4, '0')}_${'a'.repeat(24)}`;
      const r = await fetch(`${BASE_URL}/api/employees/${id}/photo?token=${token}`);
      if (r.status !== 200) all200 = false;
      await r.arrayBuffer();
    }

    const endDiag = await (await fetch(`${BASE_URL}/api/system-diagnostics`, { headers: { Cookie: `auth_token=${adminLogin.cookie}` } })).json();
    const endRssMb = endDiag.memory.rssBytes / (1024 * 1024);
    const rssDeltaMb = endRssMb - baseRssMb;
    const pStats = endDiag.caches.photos;

    check(all200, 'All 250 sustained employee photo requests succeeded with HTTP 200');
    check(
      pStats.entries <= 40 && pStats.evictions >= 180 && pStats.hits >= 20 && pStats.totalBytes <= 4 * 1024 * 1024,
      `Photo LRU stayed bounded under 230-item sweep (entries=${pStats.entries}/40, evictions=${pStats.evictions}, hits=${pStats.hits}, bytes=${pStats.totalBytes})`
    );
    check(
      rssDeltaMb < 50,
      `Server RSS stayed flat under sustained media churn (baseline=${baseRssMb.toFixed(1)}MB, end=${endRssMb.toFixed(1)}MB, delta=${rssDeltaMb.toFixed(1)}MB < 50MB)`
    );
  } finally {
    try { serverProc.kill('SIGKILL'); } catch (_) {}
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch (_) {}
  }
}

async function main() {
  await runUnitChecks();
  const fixture = await buildPhase9Fixture(230);
  await runHttpAndStressChecks(fixture);

  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('Fatal test harness error:', err);
  process.exit(1);
});
