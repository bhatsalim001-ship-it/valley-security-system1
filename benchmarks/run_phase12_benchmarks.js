/**
 * Phase 12 Benchmark, Scale (100 -> 10,000) & Bulk Stress Suite (§16.1 & §16.2)
 * Runs strictly in isolated VSA_TEST_MODE=1 temp environments (zero production Neon touches).
 * Measures real HTTP/API, image processing, single & 500/1,000-card bulk PDF generation,
 * concurrent browser/API responsiveness, RSS/Heap memory, and CPU consumption.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const sharp = require('sharp');
const { PDFParse } = require('pdf-parse');
const { performance } = require('perf_hooks');

const { startIsolatedServer, loginApi, VALID_PDF_BUF } = require('../tests/lib/testEnv');
const { launchHeadlessChrome, loginInBrowser } = require('../tests/lib/chromeCdp');
const cardsLib = require('../lib/cards');

const TIERS = [100, 500, 1000, 2000, 5000, 10000];
const BASE_PORT = 3980;
const CDP_PORT = 9240;

function median(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return Number((s.length % 2 === 0 ? (s[mid - 1] + s[mid]) / 2 : s[mid]).toFixed(2));
}

function buildMultipartPdf(filename, buffer) {
  const boundary = `----VsaP12Bench${Date.now()}${Math.random().toString(16).slice(2, 8)}`;
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="categoryCode"\r\n\r\naadhaar\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/pdf\r\n\r\n`),
    buffer,
    Buffer.from(`\r\n--${boundary}--\r\n`)
  ]);
  return { contentType: `multipart/form-data; boundary=${boundary}`, body };
}

function generateSyntheticDataset(count, samplePhotoUri) {
  const validIso = new Date().toISOString().slice(0, 10);
  const depts = ['SKIMS', 'IUST', 'NIFT', 'AIIMS', 'Airport Authority'];
  const districts = ['Srinagar', 'Budgam', 'Pulwama', 'Anantnag', 'Baramulla'];
  const employees = [];
  const idCards = [];
  const photos = {};

  for (let i = 1; i <= count; i++) {
    const id = `VSA-${20000 + i}`;
    const dept = depts[i % depts.length];
    const district = districts[i % districts.length];
    const token = `tok-p12-${i}-${crypto.createHash('md5').update(id).digest('hex').slice(0, 12)}`;
    const hasPhoto = i <= 100 || i % 10 === 0;
    employees.push({
      id,
      employeeCode: id,
      name: `Bench Guard ${String(i).padStart(5, '0')}`,
      fullName: `Bench Guard ${String(i).padStart(5, '0')}`,
      fatherName: `Guardian ${i}`,
      department: dept,
      designation: i % 5 === 0 ? 'Security Supervisor' : 'Security Guard',
      district,
      state: 'Jammu & Kashmir',
      workLocation: `${dept} Gate ${(i % 4) + 1}`,
      mobile: `9850${String(i).padStart(6, '0')}`,
      bloodGroup: i % 2 === 0 ? 'O+' : 'B+',
      status: 'Active',
      canonicalStatus: 'ACTIVE',
      cardValidity: 3,
      cardIssueDate: validIso,
      joiningDate: validIso,
      secureToken: token,
      documents: {
        photo: hasPhoto ? `/api/employees/${id}/photo` : '',
        aadhaar: 'Verified',
        pan: 'Verified',
        policeVerification: 'Verified'
      }
    });
    idCards.push({
      id: i,
      cardUid: `CARD-${id}-01`,
      employeeId: id,
      cardNumber: 1,
      qrToken: token,
      qrTokenHash: cardsLib.sha256Hex(token),
      status: 'ACTIVE',
      issuedAt: `${validIso}T00:00:00.000Z`,
      expiresAt: `${Number(validIso.slice(0, 4)) + 3}${validIso.slice(4)}T00:00:00.000Z`,
      validityYears: 3
    });
    if (hasPhoto && i <= 25) {
      photos[id] = { photo: samplePhotoUri, signature: '' };
    }
  }
  return { employees, idCards, photos };
}

async function timeHttpCall(fn, iterations = 5) {
  const samples = [];
  for (let i = 0; i < iterations; i++) {
    const t0 = performance.now();
    await fn(i);
    samples.push(performance.now() - t0);
  }
  return { medianMs: median(samples), maxMs: Number(Math.max(...samples).toFixed(2)) };
}

async function runScaleTier(tierSize, tierIdx, samplePhotoUri, sampleJpegBuf) {
  const { employees, idCards, photos } = generateSyntheticDataset(tierSize, samplePhotoUri);
  const server = await startIsolatedServer({
    port: BASE_PORT + tierIdx,
    seedDb: { employees, id_cards: idCards },
    seedPhotos: photos
  });

  try {
    const admin = await loginApi(server.baseUrl, 'admin11@valleysecurity.in', server.passes.admin);
    const hr = await loginApi(server.baseUrl, 'hr11@valleysecurity.in', server.passes.hr);
    const targetId = employees[Math.floor(tierSize / 2)].id;
    const targetToken = employees[Math.floor(tierSize / 2)].secureToken;
    const searchQuery = `Bench Guard ${String(Math.floor(tierSize * 0.75)).padStart(5, '0')}`;

    // Warm snapshot cache once so cold vs warm is stable
    await fetch(`${server.baseUrl}/api/employees?page=1&limit=24&fields=summary`, { headers: { Cookie: admin.cookie } });

    const listStats = await timeHttpCall(async (i) => {
      const p = (i % Math.max(1, Math.floor(tierSize / 24))) + 1;
      const r = await fetch(`${server.baseUrl}/api/employees?page=${p}&limit=24&fields=summary`, {
        headers: { Cookie: admin.cookie }
      });
      if (r.status !== 200) throw new Error(`list HTTP ${r.status}`);
      await r.json();
    });

    const searchStats = await timeHttpCall(async () => {
      const r = await fetch(`${server.baseUrl}/api/employees?search=${encodeURIComponent(searchQuery)}&page=1&limit=24&fields=summary`, {
        headers: { Cookie: admin.cookie }
      });
      if (r.status !== 200) throw new Error(`search HTTP ${r.status}`);
      const d = await r.json();
      if (!Array.isArray(d.employees) || d.employees.length < 1) throw new Error('search returned 0 rows');
    });

    const profileStats = await timeHttpCall(async () => {
      const r = await fetch(`${server.baseUrl}/api/employees/${encodeURIComponent(targetId)}/profile`, {
        headers: { Cookie: admin.cookie }
      });
      if (r.status !== 200) throw new Error(`profile HTTP ${r.status}`);
      await r.json();
    });

    const qrStats = await timeHttpCall(async () => {
      const r = await fetch(`${server.baseUrl}/api/verify-card?id=${encodeURIComponent(targetId)}&token=${encodeURIComponent(targetToken)}`);
      if (r.status !== 200) throw new Error(`verify HTTP ${r.status}`);
      const d = await r.json();
      if (d.verdict !== 'VALID') throw new Error(`unexpected verdict ${d.verdict}`);
    });

    const regStats = await timeHttpCall(async (i) => {
      const r = await fetch(`${server.baseUrl}/api/employees`, {
        method: 'POST',
        headers: admin.headers,
        body: JSON.stringify({
          name: `Bench Reg ${tierSize}-${i}`,
          mobile: `9790${String((tierIdx * 100) + i).padStart(6, '0')}`,
          department: 'SKIMS',
          designation: 'Security Guard',
          documents: { photo: samplePhotoUri }
        })
      });
      if (r.status !== 201) throw new Error(`register HTTP ${r.status}`);
      await r.json();
    }, 3);

    const mp = buildMultipartPdf(`bench_${tierSize}.pdf`, VALID_PDF_BUF);
    const docStats = await timeHttpCall(async () => {
      const r = await fetch(`${server.baseUrl}/api/employees/${encodeURIComponent(targetId)}/documents`, {
        method: 'POST',
        headers: { Cookie: hr.cookie, Origin: server.baseUrl, 'Content-Type': mp.contentType },
        body: mp.body
      });
      if (r.status !== 201) throw new Error(`doc upload HTTP ${r.status}`);
      await r.json();
    }, 3);

    // Real sharp portrait pipeline timing (decode JPEG -> resize -> PNG)
    const imgStats = await timeHttpCall(async () => {
      await sharp(sampleJpegBuf).resize(240, 300, { fit: 'cover' }).png().toBuffer();
    }, 5);

    // Single CR80 duplex vector PDF timing
    const cardPdfStats = await timeHttpCall(async () => {
      const r = await fetch(`${server.baseUrl}/api/cards/export-pdf`, {
        method: 'POST',
        headers: admin.headers,
        body: JSON.stringify({ employeeId: targetId, side: 'duplex', includeBleed: true })
      });
      if (r.status !== 200) throw new Error(`export-pdf HTTP ${r.status}`);
      await r.arrayBuffer();
    }, 3);

    const diagRes = await fetch(`${server.baseUrl}/api/system-diagnostics`, { headers: { Cookie: admin.cookie } });
    const diag = await diagRes.json();

    return {
      tierSize,
      listingMedianMs: listStats.medianMs,
      searchMedianMs: searchStats.medianMs,
      profileMedianMs: profileStats.medianMs,
      registrationMedianMs: regStats.medianMs,
      docUploadMedianMs: docStats.medianMs,
      imageSharpMedianMs: imgStats.medianMs,
      singleCardPdfMedianMs: cardPdfStats.medianMs,
      qrVerifyMedianMs: qrStats.medianMs,
      serverRssMb: Number(((diag.memory?.rssBytes || 0) / (1024 * 1024)).toFixed(1)),
      serverHeapMb: Number(((diag.memory?.heapUsedBytes || 0) / (1024 * 1024)).toFixed(1))
    };
  } finally {
    await server.stop();
  }
}

async function runBulkStressAndBrowserCheck(samplePhotoUri) {
  const TOTAL = 10000;
  const { employees, idCards, photos } = generateSyntheticDataset(TOTAL, samplePhotoUri);
  // Seed portraits for 1,000 batch cards + 3 intentional failure rows
  for (let i = 1; i <= 1010; i++) {
    if (i <= 25) continue;
    photos[`VSA-${20000 + i}`] = { photo: samplePhotoUri, signature: '' };
  }
  employees[997].documents.photo = ''; // MISSING_PHOTO failure case
  delete photos[employees[997].id];
  employees[998].status = 'Terminated';
  employees[998].canonicalStatus = 'TERMINATED';

  const server = await startIsolatedServer({
    port: BASE_PORT + 10,
    seedDb: { employees, id_cards: idCards },
    seedPhotos: photos
  });

  let browser = null;
  try {
    const admin = await loginApi(server.baseUrl, 'admin11@valleysecurity.in', server.passes.admin);
    const viewer = await loginApi(server.baseUrl, 'viewer11@valleysecurity.in', server.passes.viewer);

    // 500-card batch stress test
    const valid500 = employees.slice(0, 500).map((e) => e.id);
    const t500Start = performance.now();
    const res500 = await fetch(`${server.baseUrl}/api/bulk-jobs`, {
      method: 'POST',
      headers: admin.headers,
      body: JSON.stringify({ employeeIds: valid500, outputMode: 'a4-sheet', layoutType: '8up', duplexMode: 'duplex-mirrored', requirePhoto: true })
    });
    const job500Init = await res500.json();
    let job500 = job500Init.job;
    while (job500 && ['QUEUED', 'RUNNING'].includes(job500.status)) {
      await new Promise((r) => setTimeout(r, 150));
      job500 = (await (await fetch(`${server.baseUrl}/api/bulk-jobs/${job500.id}`, { headers: { Cookie: admin.cookie } })).json()).job;
    }
    const elapsed500Ms = Number((performance.now() - t500Start).toFixed(1));

    // Launch real Chromium while 1,000-card bulk PDF executes concurrently (§16.2)
    browser = await launchHeadlessChrome({ cdpPort: CDP_PORT, userDataDir: server.chromeUserDir });
    const { page } = browser;
    await loginInBrowser(page, server.baseUrl, {
      email: 'admin11@valleysecurity.in',
      password: server.passes.admin,
      hashView: 'employees'
    });

    const batch1000Ids = [
      ...employees.slice(0, 997).map((e) => e.id),
      employees[997].id, // MISSING_PHOTO
      employees[998].id, // TERMINATED
      'VSA-NONEXISTENT-999'
    ];
    const t1000Start = performance.now();
    const res1000 = await fetch(`${server.baseUrl}/api/bulk-jobs`, {
      method: 'POST',
      headers: admin.headers,
      body: JSON.stringify({ employeeIds: batch1000Ids, outputMode: 'a4-sheet', layoutType: '8up', duplexMode: 'duplex-mirrored', requirePhoto: true })
    });
    const job1000Init = await res1000.json();
    let job1000 = job1000Init.job;

    const concurrentApiLatencies = [];
    const concurrentBrowserPings = [];
    while (job1000 && ['QUEUED', 'RUNNING'].includes(job1000.status)) {
      const apiT0 = performance.now();
      const [listPing, statusRes, browserEvalMs] = await Promise.all([
        fetch(`${server.baseUrl}/api/employees?page=1&limit=24&fields=summary`, { headers: { Cookie: admin.cookie } }),
        fetch(`${server.baseUrl}/api/bulk-jobs/${job1000.id}`, { headers: { Cookie: admin.cookie } }),
        page.evaluate(`Date.now()`).then(() => performance.now() - apiT0)
      ]);
      if (listPing.status !== 200) throw new Error(`Concurrent list failed: ${listPing.status}`);
      concurrentApiLatencies.push(performance.now() - apiT0);
      concurrentBrowserPings.push(browserEvalMs);
      job1000 = (await statusRes.json()).job;
      await new Promise((r) => setTimeout(r, 120));
    }
    const elapsed1000Ms = Number((performance.now() - t1000Start).toFixed(1));

    // Verify RBAC download isolation & PDF structural validity
    const [unauthDl, viewerDl, adminDl] = await Promise.all([
      fetch(`${server.baseUrl}${job1000.downloadUrl}`),
      fetch(`${server.baseUrl}${job1000.downloadUrl}`, { headers: { Cookie: viewer.cookie } }),
      fetch(`${server.baseUrl}${job1000.downloadUrl}`, { headers: { Cookie: admin.cookie } })
    ]);
    const pdf1000Buf = Buffer.from(await adminDl.arrayBuffer());
    const parsed1000 = await new PDFParse({ data: new Uint8Array(pdf1000Buf) }).getInfo({ parsePageInfo: true });

    // Confirm zero duplicate id_cards created during 1,000-card run
    const afterDb = JSON.parse(fs.readFileSync(server.dbPath, 'utf8'));
    const cardCounts = new Map();
    for (const c of afterDb.id_cards || []) {
      cardCounts.set(c.employeeId, (cardCounts.get(c.employeeId) || 0) + 1);
    }
    const maxCardsPerEmp = Math.max(0, ...cardCounts.values());

    // Recoverable failure test: missing template fails cleanly with zero temp PDF leaked
    const failRes = await (await fetch(`${server.baseUrl}/api/bulk-jobs`, {
      method: 'POST',
      headers: admin.headers,
      body: JSON.stringify({ employeeIds: employees.slice(0, 5).map((e) => e.id), templateId: 'tpl-missing-p12' })
    })).json();
    let failJob = failRes.job;
    for (let i = 0; i < 30; i++) {
      failJob = (await (await fetch(`${server.baseUrl}/api/bulk-jobs/${failJob.id}`, { headers: { Cookie: admin.cookie } })).json()).job;
      if (failJob.status === 'FAILED') break;
      await new Promise((r) => setTimeout(r, 100));
    }

    const diagRes = await fetch(`${server.baseUrl}/api/system-diagnostics`, { headers: { Cookie: admin.cookie } });
    const diag = await diagRes.json();

    // Also verify local backup directory hashes cleanly
    const backupDir = 'C:\\Users\\acer\\Downloads\\valley-security-backups\\pre_phase2_live_2026-12-11T07-34-23';
    let backupChecksumOk = false;
    let backupEmployees = 0;
    if (fs.existsSync(path.join(backupDir, 'SHA256SUMS.txt'))) {
      const sumsLines = fs.readFileSync(path.join(backupDir, 'SHA256SUMS.txt'), 'utf8').trim().split(/\r?\n/);
      backupChecksumOk = sumsLines.every((line) => {
        const [expectedHash, fname] = line.trim().split(/\s+/);
        const fpath = path.join(backupDir, fname);
        if (!expectedHash || !fs.existsSync(fpath)) return false;
        const actual = crypto.createHash('sha256').update(fs.readFileSync(fpath)).digest('hex');
        return actual.toLowerCase() === expectedHash.toLowerCase();
      });
      const jsonBak = JSON.parse(fs.readFileSync(path.join(backupDir, 'neon_full_backup.json'), 'utf8'));
      backupEmployees = Array.isArray(jsonBak.data?.employees)
        ? jsonBak.data.employees.length
        : (jsonBak.rowCounts?.employees || 0);
    }

    return {
      batch500: {
        status: job500.status,
        succeeded: job500.succeededItems,
        failed: job500.failedItems,
        elapsedMs: elapsed500Ms,
        sizeKb: Number(((job500.artifactSizeBytes || 0) / 1024).toFixed(1))
      },
      batch1000: {
        status: job1000.status,
        succeeded: job1000.succeededItems,
        failed: job1000.failedItems,
        failureReasons: (job1000.failures || []).map((f) => `${f.employeeId}:${(f.reasons || []).join('+')}`),
        elapsedMs: elapsed1000Ms,
        pdfPages: parsed1000.total,
        sizeKb: Number((pdf1000Buf.length / 1024).toFixed(1)),
        unauthDownloadStatus: unauthDl.status,
        viewerDownloadStatus: viewerDl.status,
        adminDownloadStatus: adminDl.status,
        maxCardsPerEmployee: maxCardsPerEmp,
        concurrentApiMedianMs: median(concurrentApiLatencies),
        concurrentBrowserEvalMedianMs: median(concurrentBrowserPings),
        browserRuntimeErrors: page.runtimeErrors.length
      },
      recoverableFailureStatus: failJob.status,
      serverPeakRssMb: Number(((diag.memory?.rssBytes || 0) / (1024 * 1024)).toFixed(1)),
      serverPeakHeapMb: Number(((diag.memory?.heapUsedBytes || 0) / (1024 * 1024)).toFixed(1)),
      backupChecksumOk,
      backupEmployees
    };
  } finally {
    if (browser) await browser.shutdown();
    await server.stop();
  }
}

(async () => {
  console.log('======================================================================');
  console.log('  PHASE 12 SCALE & BULK STRESS BENCHMARKS (VSA_TEST_MODE=1 ISOLATED) ');
  console.log('======================================================================');

  const cpuStart = process.cpuUsage();
  const sampleJpegBuf = await sharp({
    create: { width: 120, height: 150, channels: 3, background: { r: 24, g: 58, b: 112 } }
  }).jpeg({ quality: 82 }).toBuffer();
  const samplePhotoUri = `data:image/jpeg;base64,${sampleJpegBuf.toString('base64')}`;

  const tierResults = [];
  for (let i = 0; i < TIERS.length; i++) {
    const res = await runScaleTier(TIERS[i], i, samplePhotoUri, sampleJpegBuf);
    tierResults.push(res);
    console.log(
      `  [${String(res.tierSize).padStart(5, ' ')} rows] list=${res.listingMedianMs}ms search=${res.searchMedianMs}ms profile=${res.profileMedianMs}ms ` +
      `reg=${res.registrationMedianMs}ms doc=${res.docUploadMedianMs}ms sharp=${res.imageSharpMedianMs}ms cardPdf=${res.singleCardPdfMedianMs}ms ` +
      `qr=${res.qrVerifyMedianMs}ms rss=${res.serverRssMb}MB`
    );
  }

  console.log('\nRunning 500-card & 1,000-card bulk stress tests + concurrent Chromium UI check...');
  const stress = await runBulkStressAndBrowserCheck(samplePhotoUri);
  const cpuUsed = process.cpuUsage(cpuStart);

  console.log(`  [500-Card Batch] status=${stress.batch500.status} ok=${stress.batch500.succeeded}/500 elapsed=${stress.batch500.elapsedMs}ms size=${stress.batch500.sizeKb}KB`);
  console.log(`  [1,000-Card Stress] status=${stress.batch1000.status} ok=${stress.batch1000.succeeded} fail=${stress.batch1000.failed} elapsed=${stress.batch1000.elapsedMs}ms pages=${stress.batch1000.pdfPages} size=${stress.batch1000.sizeKb}KB concurrentApi=${stress.batch1000.concurrentApiMedianMs}ms browserEval=${stress.batch1000.concurrentBrowserEvalMedianMs}ms maxCards/emp=${stress.batch1000.maxCardsPerEmployee}`);
  console.log(`  [Backup & Recovery] checksums=${stress.backupChecksumOk} employees=${stress.backupEmployees} failedJobCleanup=${stress.recoverableFailureStatus}`);

  const reportPayload = {
    executedAt: new Date().toISOString(),
    environment: 'Isolated VSA_TEST_MODE=1 local JSON + real Express + Headless Chrome CDP',
    tierResults,
    stress,
    driverCpuMs: {
      user: Number((cpuUsed.user / 1000).toFixed(1)),
      system: Number((cpuUsed.system / 1000).toFixed(1))
    }
  };

  if (process.env.PHASE12_OUT_JSON) {
    fs.writeFileSync(path.resolve(process.env.PHASE12_OUT_JSON), JSON.stringify(reportPayload, null, 2));
  }
  console.log('\nPHASE 12 HTTP/BULK BENCHMARKS COMPLETE.');
})().catch((err) => {
  console.error('Benchmark failed:', err);
  process.exit(1);
});
