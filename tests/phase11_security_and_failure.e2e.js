const assert = require('node:assert/strict');
/**
 * Phase 11 / Spec 4: Failure Scenarios, Security Abuse, Concurrency,
 * Retry Idempotency & Large-Dataset Pagination Suite (§15.3).
 */
const fs = require('fs');
const path = require('path');
const { PDFParse } = require('pdf-parse');
const cardsLib = require('../lib/cards');
const cardPdfRenderer = require('../services/cardPdfRenderer');
const { startIsolatedServer, loginApi, TINY_PNG_BUF, TINY_PNG_DATA_URI, VALID_PDF_BUF } = require('./lib/testEnv');

const PORT = 3997;

function buildMultipartUpload({ fieldName = 'file', filename = 'doc.pdf', mime = 'application/pdf', buffer, fields = {} }) {
  const boundary = `----VsaP11Boundary${Date.now()}${Math.random().toString(16).slice(2, 8)}`;
  const chunks = [];
  for (const [k, v] of Object.entries(fields)) {
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  }
  chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${fieldName}"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n`));
  chunks.push(buffer);
  chunks.push(Buffer.from(`\r\n--${boundary}--\r\n`));
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    body: Buffer.concat(chunks)
  };
}

async function run({ check }) {
  console.log('\n[Phase 11 / Spec 4: Failure Scenarios, Concurrency, Security Abuse & Scale Edge Cases]');

  const now = new Date();
  const expiredIso = new Date(now.getTime() - 450 * 86400000).toISOString().slice(0, 10);
  const validIso = now.toISOString().slice(0, 10);

  // Seed 500 synthetic records (Step 20: large dataset) + targeted fixture guards for failure modes
  const seedEmployees = [
    {
      id: 'VSA-1150', employeeCode: 'VSA-1150', name: 'Valid Guard Photo', fullName: 'Valid Guard Photo',
      department: 'SKIMS', designation: 'Security Guard', mobile: '9419115000', status: 'Active',
      cardValidity: 3, cardIssueDate: validIso, joiningDate: validIso, secureToken: 'tok-p11-1150',
      documents: { photo: '/api/employees/VSA-1150/photo' }
    },
    {
      id: 'VSA-1151', employeeCode: 'VSA-1151', name: 'Missing Photo Guard', fullName: 'Missing Photo Guard',
      department: 'SKIMS', designation: 'Security Guard', mobile: '9419115001', status: 'Active',
      cardValidity: 3, cardIssueDate: validIso, joiningDate: validIso, secureToken: 'tok-p11-1151',
      documents: { photo: '' }
    },
    {
      id: 'VSA-1152', employeeCode: 'VSA-1152', name: 'Expired Card Guard', fullName: 'Expired Card Guard',
      department: 'IUST', designation: 'Supervisor', mobile: '9419115002', status: 'Active',
      cardValidity: 1, cardIssueDate: expiredIso, joiningDate: expiredIso, secureToken: 'tok-p11-1152',
      documents: { photo: '/api/employees/VSA-1152/photo' }
    },
    {
      id: 'VSA-1153', employeeCode: 'VSA-1153', name: 'Fired Inactive Guard', fullName: 'Fired Inactive Guard',
      department: 'NIFT', designation: 'Security Guard', mobile: '9419115003', status: 'Terminated',
      cardValidity: 3, cardIssueDate: validIso, joiningDate: validIso, secureToken: 'tok-p11-1153',
      documents: { photo: '/api/employees/VSA-1153/photo' }
    }
  ];
  for (let i = 1; i <= 500; i++) {
    const id = `VSA-7${String(i).padStart(3, '0')}`;
    seedEmployees.push({
      id,
      employeeCode: id,
      name: `Scale Synthetic Guard ${i}`,
      fullName: `Scale Synthetic Guard ${i}`,
      department: i % 2 === 0 ? 'SKIMS' : 'IUST',
      designation: 'Security Guard',
      mobile: `98007${String(i).padStart(5, '0')}`,
      status: 'Active',
      cardValidity: 3,
      cardIssueDate: validIso,
      joiningDate: validIso,
      secureToken: `tok-scale-${i}`,
      documents: { photo: '' }
    });
  }

  const server = await startIsolatedServer({
    port: PORT,
    seedDb: {
      employees: seedEmployees,
      id_cards: [
        {
          id: 1, cardUid: 'CARD-VSA-1152-01', employeeId: 'VSA-1152', cardNumber: 1,
          qrToken: 'tok-p11-1152', qrTokenHash: cardsLib.sha256Hex('tok-p11-1152'),
          status: 'ACTIVE', issuedAt: new Date(expiredIso).toISOString(),
          expiresAt: new Date(now.getTime() - 30 * 86400000).toISOString(), validityYears: 1
        }
      ]
    },
    seedPhotos: {
      'VSA-1150': { photo: TINY_PNG_DATA_URI, signature: '' },
      'VSA-1152': { photo: TINY_PNG_DATA_URI, signature: '' },
      'VSA-1153': { photo: TINY_PNG_DATA_URI, signature: '' }
    }
  });

  try {
    const [adminAuth, hrAuth, opAuth, viewerAuth] = await Promise.all([
      loginApi(server.baseUrl, 'admin11@valleysecurity.in', server.passes.admin),
      loginApi(server.baseUrl, 'hr11@valleysecurity.in', server.passes.hr),
      loginApi(server.baseUrl, 'op11@valleysecurity.in', server.passes.op),
      loginApi(server.baseUrl, 'viewer11@valleysecurity.in', server.passes.viewer)
    ]);

    // 1. Invalid employee data
    const [emptyNameRes, badStatusRes, arrayBodyRes] = await Promise.all([
      fetch(`${server.baseUrl}/api/employees`, { method: 'POST', headers: adminAuth.headers, body: JSON.stringify({ name: '   ' }) }),
      fetch(`${server.baseUrl}/api/employees`, { method: 'POST', headers: adminAuth.headers, body: JSON.stringify({ name: 'Bad State', status: 'BOGUS_STATE' }) }),
      fetch(`${server.baseUrl}/api/employees`, { method: 'POST', headers: adminAuth.headers, body: JSON.stringify(['invalid']) })
    ]);
    check(emptyNameRes.status === 400 && badStatusRes.status === 400 && arrayBodyRes.status === 400, 'Scenario 1: Invalid employee payloads (empty name, invalid status, non-object JSON) rejected with 400');

    // 2. Duplicate employee code & duplicate mobile non-destructive flagging
    const dupCodeRes = await fetch(`${server.baseUrl}/api/employees`, {
      method: 'POST',
      headers: adminAuth.headers,
      body: JSON.stringify({ id: 'VSA-1150', name: 'Attempt Duplicate Code' })
    });
    check(dupCodeRes.status === 409, 'Scenario 2a: Explicit duplicate employee code rejected with 409 Conflict');

    const dupMobilePub = await fetch(`${server.baseUrl}/api/public/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Same Phone Intake', mobile: '9419115000', photoBase64: TINY_PNG_DATA_URI })
    });
    const dupMobileData = await dupMobilePub.json();
    const orig1150 = await (await fetch(`${server.baseUrl}/api/employees/VSA-1150`, { headers: { Cookie: adminAuth.cookie } })).json();
    check(
      dupMobilePub.status === 200 && dupMobileData.employeeId !== 'VSA-1150' && orig1150.name === 'Valid Guard Photo',
      'Scenario 2b: Public registration duplicate mobile flags review queue cleanly without overwriting VSA-1150'
    );

    // 3. Missing photograph handling (single PDF graceful initial fallback vs strict bulk rejection)
    const noPhotoPdfRes = await fetch(`${server.baseUrl}/api/cards/export-pdf`, {
      method: 'POST',
      headers: adminAuth.headers,
      body: JSON.stringify({ employeeId: 'VSA-1151', side: 'front' })
    });
    const noPhotoPdfBuf = Buffer.from(await noPhotoPdfRes.arrayBuffer());
    check(noPhotoPdfRes.status === 200 && noPhotoPdfBuf.subarray(0, 7).toString('ascii').startsWith('%PDF-1.'), 'Scenario 3: Single card export handles missing photo gracefully via initial avatar');

    // 4. Oversized photograph (>5MB image rejected cleanly; >10MB JSON returns 413)
    const bigFakePngUri = `data:image/png;base64,${Buffer.alloc(5.2 * 1024 * 1024, 0x41).toString('base64')}`;
    const bigPhotoRes = await fetch(`${server.baseUrl}/api/employees`, {
      method: 'POST',
      headers: adminAuth.headers,
      body: JSON.stringify({ name: 'Oversize Photo Guard', documents: { photo: bigFakePngUri } })
    });
    const hugeJsonRes = await fetch(`${server.baseUrl}/api/employees`, {
      method: 'POST',
      headers: adminAuth.headers,
      body: JSON.stringify({ name: 'Huge Body', padding: 'X'.repeat(10.5 * 1024 * 1024) })
    });
    check(bigPhotoRes.status === 400 && hugeJsonRes.status === 413, `Scenario 4: Oversized photo rejected (${bigPhotoRes.status}) & >10MB JSON rejected (${hugeJsonRes.status})`);

    // 5. Unsupported document types (EXE as .pdf, SVG script as .png, PNG as .pdf)
    const exeBuf = Buffer.concat([Buffer.from('MZ\x90\x00\x03\x00\x00\x00', 'binary'), Buffer.from('PE_PAYLOAD')]);
    const svgBuf = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    const mpExe = buildMultipartUpload({ filename: 'malware.pdf', mime: 'application/pdf', buffer: exeBuf, fields: { categoryCode: 'aadhaar' } });
    const mpSvg = buildMultipartUpload({ filename: 'xss.png', mime: 'image/png', buffer: svgBuf, fields: { categoryCode: 'aadhaar' } });
    const mpMismatch = buildMultipartUpload({ filename: 'pic.pdf', mime: 'application/pdf', buffer: TINY_PNG_BUF, fields: { categoryCode: 'aadhaar' } });
    const [exeRes, svgRes, misRes] = await Promise.all([
      fetch(`${server.baseUrl}/api/employees/VSA-1150/documents`, { method: 'POST', headers: { Cookie: hrAuth.cookie, Origin: server.baseUrl, 'Content-Type': mpExe.contentType }, body: mpExe.body }),
      fetch(`${server.baseUrl}/api/employees/VSA-1150/documents`, { method: 'POST', headers: { Cookie: hrAuth.cookie, Origin: server.baseUrl, 'Content-Type': mpSvg.contentType }, body: mpSvg.body }),
      fetch(`${server.baseUrl}/api/employees/VSA-1150/documents`, { method: 'POST', headers: { Cookie: hrAuth.cookie, Origin: server.baseUrl, 'Content-Type': mpMismatch.contentType }, body: mpMismatch.body })
    ]);
    check(exeRes.status === 400 && svgRes.status === 400 && misRes.status === 400, 'Scenario 5: EXE-as-PDF, SVG-as-PNG, and PNG-as-PDF all rejected via magic bytes (400)');

    // 6. Corrupted PDF rejected cleanly with CORRUPTED_PDF
    const corruptPdfBuf = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Truncated true\nGARBAGE_NO_EOF', 'ascii');
    const mpCorrupt = buildMultipartUpload({ filename: 'broken.pdf', mime: 'application/pdf', buffer: corruptPdfBuf, fields: { categoryCode: 'aadhaar' } });
    const corruptRes = await fetch(`${server.baseUrl}/api/employees/VSA-1150/documents`, {
      method: 'POST',
      headers: { Cookie: hrAuth.cookie, Origin: server.baseUrl, 'Content-Type': mpCorrupt.contentType },
      body: mpCorrupt.body
    });
    const corruptData = await corruptRes.json();
    check(corruptRes.status === 400 && corruptData.code === 'CORRUPTED_PDF', 'Scenario 6: Truncated/corrupted PDF lacking %%EOF rejected with 400 CORRUPTED_PDF');

    // 7. Missing template rejected clearly (sync 404 & async job FAILED)
    const missingTplSync = await fetch(`${server.baseUrl}/api/cards/export-pdf`, {
      method: 'POST',
      headers: adminAuth.headers,
      body: JSON.stringify({ employeeId: 'VSA-1150', templateId: 'tpl-nonexistent-p11', side: 'front' })
    });
    const missingTplSheet = await fetch(`${server.baseUrl}/api/cards/export-sheet-pdf`, {
      method: 'POST',
      headers: adminAuth.headers,
      body: JSON.stringify({ employeeIds: ['VSA-1150'], templateId: 'tpl-nonexistent-p11' })
    });
    check(missingTplSync.status === 404 && missingTplSheet.status === 404, 'Scenario 7: Explicit nonexistent templateId rejected cleanly (404)');

    // 8. Invalid dynamic template token degrades cleanly without "undefined" or crash
    const invalidTokenPdf = await cardPdfRenderer.renderEmployeeCardPdf({
      employee: { id: 'VSA-1150', name: 'Valid Guard Photo', secureToken: 'tok-p11-1150' },
      template: {
        id: 'tpl-invalid-tok',
        name: 'Invalid Token Test',
        layout: 'horizontal',
        layouts: {
          horizontal: {
            width: 500, height: 320,
            elements: [
              { id: 'e1', type: 'custom-text', x: 20, y: 20, width: 220, height: 30, zIndex: 5, properties: { text: 'SAFE:{{nonexistent_field_xyz}}:OK' } }
            ],
            backElements: []
          }
        }
      },
      side: 'front',
      baseUrl: server.baseUrl
    });
    const invalidTokParsed = await new PDFParse({ data: new Uint8Array(invalidTokenPdf.buffer) }).getText();
    check(
      invalidTokParsed.text.includes('SAFE::OK') && !invalidTokParsed.text.includes('undefined'),
      'Scenario 8: Invalid dynamic field resolves safely to empty string without undefined or crash'
    );

    // 9, 10, 11. QR manipulation, Expired card, Revoked card
    const [tamperedVer, malformedIdVer, tamperedLegacy, expiredVer] = await Promise.all([
      fetch(`${server.baseUrl}/api/verify-card?id=VSA-1150&token=tampered-qr-xyz`).then((r) => r.json()),
      fetch(`${server.baseUrl}/api/verify-card?id=${encodeURIComponent('BAD!@#ID')}&token=tampered-qr-xyz`).then((r) => r.json()),
      fetch(`${server.baseUrl}/api/employees/VSA-1150?token=tampered-qr-xyz`),
      fetch(`${server.baseUrl}/api/verify-card?id=VSA-1152&token=tok-p11-1152`).then((r) => r.json())
    ]);
    await fetch(`${server.baseUrl}/api/employees/VSA-1150/revoke-card`, {
      method: 'POST',
      headers: adminAuth.headers,
      body: JSON.stringify({ reasonCode: 'STOLEN' })
    });
    const revokedVer = await (await fetch(`${server.baseUrl}/api/verify-card?id=VSA-1150&token=tok-p11-1150`)).json();
    check(
      tamperedVer.verdict === 'UNAUTHORIZED' && malformedIdVer.verdict === 'INVALID_ID' &&
      tamperedLegacy.status === 401 && expiredVer.verdict === 'EXPIRED' &&
      revokedVer.verdict === 'REVOKED' && !revokedVer.guard?.photo,
      `Scenarios 9-11: Tampered QR -> ${tamperedVer.verdict}/401, Malformed -> ${malformedIdVer.verdict}, Expired -> ${expiredVer.verdict}, Revoked -> ${revokedVer.verdict}`
    );

    // 12 & 13. Unauthorized document access, employee modification & untrusted CSRF Origin
    const mpValid = buildMultipartUpload({ filename: 'police_v1.pdf', mime: 'application/pdf', buffer: VALID_PDF_BUF, fields: { categoryCode: 'policeVerification' } });
    const upOk = await (await fetch(`${server.baseUrl}/api/employees/VSA-1150/documents`, {
      method: 'POST',
      headers: { Cookie: hrAuth.cookie, Origin: server.baseUrl, 'Content-Type': mpValid.contentType },
      body: mpValid.body
    })).json();
    const docUid = upOk.document?.docUid;
    const expSigned = await (await fetch(`${server.baseUrl}/api/documents/${encodeURIComponent(docUid)}/signed-url?ttl=1`, {
      headers: { Cookie: hrAuth.cookie }
    })).json();
    await new Promise((r) => setTimeout(r, 1300));

    const [unauthDoc, viewerDoc, opDoc, staticStorage, expDocDl, viewerPostEmp, opPutEmp, csrfBlocked] = await Promise.all([
      fetch(`${server.baseUrl}/api/employees/VSA-1150/documents`),
      fetch(`${server.baseUrl}/api/employees/VSA-1150/documents`, { headers: { Cookie: viewerAuth.cookie } }),
      fetch(`${server.baseUrl}/api/employees/VSA-1150/documents`, { headers: { Cookie: opAuth.cookie } }),
      fetch(`${server.baseUrl}/storage/private_documents/${encodeURIComponent(docUid)}.pdf`),
      fetch(`${server.baseUrl}${expSigned.signedUrl}`),
      fetch(`${server.baseUrl}/api/employees`, { method: 'POST', headers: viewerAuth.headers, body: JSON.stringify({ name: 'Hacker' }) }),
      fetch(`${server.baseUrl}/api/employees/VSA-1150`, { method: 'PUT', headers: opAuth.headers, body: JSON.stringify({ name: 'Tampered' }) }),
      fetch(`${server.baseUrl}/api/employees`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: adminAuth.cookie, Origin: 'https://evil.example.com' },
        body: JSON.stringify({ name: 'CSRF Probe' })
      })
    ]);
    check(
      unauthDoc.status === 401 && viewerDoc.status === 403 && opDoc.status === 403 &&
      staticStorage.status === 404 && expDocDl.status === 403 &&
      viewerPostEmp.status === 403 && opPutEmp.status === 403 && csrfBlocked.status === 403,
      'Scenarios 12-13: Unauth/RBAC doc blocking, static /storage 404, expired signed URL 403, unauthorized writes 403 & CSRF 403'
    );

    // 16 & 17. Background worker failure (missing template / all-invalid) & Partial bulk failure isolation
    const failBulkRes = await (await fetch(`${server.baseUrl}/api/bulk-jobs`, {
      method: 'POST',
      headers: adminAuth.headers,
      body: JSON.stringify({ employeeIds: ['VSA-1150'], templateId: 'tpl-nonexistent-worker-fail', requirePhoto: true })
    })).json();
    const partialBulkRes = await (await fetch(`${server.baseUrl}/api/bulk-jobs`, {
      method: 'POST',
      headers: adminAuth.headers,
      body: JSON.stringify({ employeeIds: ['VSA-1150', 'VSA-1151', 'VSA-1153', 'VSA-999999'], requirePhoto: true })
    })).json();

    let failJob = null, partialJob = null;
    for (let i = 0; i < 40; i++) {
      failJob = (await (await fetch(`${server.baseUrl}/api/bulk-jobs/${failBulkRes.job.id}`, { headers: { Cookie: adminAuth.cookie } })).json()).job;
      partialJob = (await (await fetch(`${server.baseUrl}/api/bulk-jobs/${partialBulkRes.job.id}`, { headers: { Cookie: adminAuth.cookie } })).json()).job;
      if (['FAILED', 'COMPLETED', 'COMPLETED_WITH_ERRORS'].includes(failJob?.status) &&
          ['FAILED', 'COMPLETED', 'COMPLETED_WITH_ERRORS'].includes(partialJob?.status)) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    check(failJob?.status === 'FAILED' && Boolean(failJob?.errorMessage), 'Scenario 16: Worker failure (missing template) fails job cleanly without crashing server');
    check(
      partialJob?.status === 'COMPLETED_WITH_ERRORS' &&
      partialJob.succeededItems === 1 &&
      partialJob.failedItems === 3 &&
      Array.isArray(partialJob.failures) && partialJob.failures.length === 3,
      `Scenario 17: Partial bulk batch isolated 3 failures (missing photo, terminated, not found) & succeeded 1 (${partialJob?.status})`
    );

    // 18. Concurrent employee registrations (15 Admin + 10 Public = 25 unique sequential VSA-XXXX codes)
    const [concAdmin, concPub] = await Promise.all([
      Promise.all(Array.from({ length: 15 }, (_, i) =>
        fetch(`${server.baseUrl}/api/employees`, {
          method: 'POST',
          headers: adminAuth.headers,
          body: JSON.stringify({ name: `Conc Admin ${i}`, mobile: `97001100${String(i).padStart(2, '0')}` })
        }).then((r) => r.json())
      )),
      Promise.all(Array.from({ length: 10 }, (_, i) =>
        fetch(`${server.baseUrl}/api/public/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: `Conc Public ${i}`, mobile: `97002200${String(i).padStart(2, '0')}`, photoBase64: TINY_PNG_DATA_URI })
        }).then((r) => r.json())
      ))
    ]);
    const allConcIds = [...concAdmin.map((x) => x.id), ...concPub.map((x) => x.employeeId)].filter(Boolean);
    check(allConcIds.length === 25 && new Set(allConcIds).size === 25, `Scenario 18: 25 concurrent admin+public registrations yielded 25 unique IDs`);

    // 19. Concurrent ID card PDF exports & Retry idempotency (no duplicate cards/templates)
    const concPdfRes = await Promise.all(
      Array.from({ length: 8 }, () =>
        fetch(`${server.baseUrl}/api/cards/export-pdf`, {
          method: 'POST',
          headers: adminAuth.headers,
          body: JSON.stringify({ employeeId: 'VSA-1152', side: 'front' })
        }).then(async (r) => ({ status: r.status, len: (await r.arrayBuffer()).byteLength }))
      )
    );
    const idempEmp = { id: 'VSA-7001', name: 'Scale Synthetic Guard 1', status: 'Active', secureToken: 'tok-scale-1' };
    const idempDb = JSON.parse(fs.readFileSync(server.dbPath, 'utf8'));
    await cardsLib.issueInitialCardIfMissing({ usePostgres: false, readLocalDb: () => idempDb, writeLocalDb: () => {} }, idempEmp, { dbRef: idempDb });
    await cardsLib.issueInitialCardIfMissing({ usePostgres: false, readLocalDb: () => idempDb, writeLocalDb: () => {} }, idempEmp, { dbRef: idempDb });
    const cardsFor7001 = (idempDb.id_cards || []).filter((c) => c.employeeId === 'VSA-7001');

    const tplRetryPay = { id: 'tpl-retry-p11', name: 'Retry Idempotent Template', layout: 'horizontal' };
    await fetch(`${server.baseUrl}/api/templates`, { method: 'POST', headers: adminAuth.headers, body: JSON.stringify(tplRetryPay) });
    await fetch(`${server.baseUrl}/api/templates`, { method: 'POST', headers: adminAuth.headers, body: JSON.stringify(tplRetryPay) });
    const allTpls = await (await fetch(`${server.baseUrl}/api/templates`, { headers: { Cookie: adminAuth.cookie } })).json();
    const retryMatches = allTpls.filter((t) => t.id === 'tpl-retry-p11');
    check(
      concPdfRes.every((r) => r.status === 200 && r.len > 500) && cardsFor7001.length === 1 && retryMatches.length === 1,
      'Scenario 19: 8 concurrent PDF renders succeeded & retries produced 0 duplicate id_cards or templates'
    );

    // 20. Large dataset pagination & search latency (500+ rows bounded cleanly)
    const t0 = Date.now();
    const pageRes = await fetch(`${server.baseUrl}/api/employees?page=1&limit=24&search=Scale`, { headers: { Cookie: adminAuth.cookie } });
    const pageMs = Date.now() - t0;
    const pageData = await pageRes.json();
    check(
      pageRes.status === 200 && Array.isArray(pageData.employees) && pageData.employees.length === 24 && pageData.total === 500 && pageMs < 1000,
      `Scenario 20: 500+ dataset paginated to 24 rows (total=${pageData.total}) in ${pageMs}ms`
    );

    // 15. Storage interruption: missing private doc binary & missing bulk artifact fail cleanly with 404 JSON
    const privateDocFiles = fs.readdirSync(server.docsDir);
    privateDocFiles.forEach((f) => fs.rmSync(path.join(server.docsDir, f), { recursive: true, force: true }));
    assert.equal(Object.hasOwn(partialJob, 'artifactPath'), false);
    fs.rmSync(path.join(server.bulkDir, path.basename(partialJob.artifactFilename)), { force: true });
    const [missingDocFile, missingBulkDl] = await Promise.all([
      fetch(`${server.baseUrl}/api/documents/${encodeURIComponent(docUid)}/file`, { headers: { Cookie: hrAuth.cookie } }),
      fetch(`${server.baseUrl}/api/bulk-jobs/${encodeURIComponent(partialJob.id)}/download`, { headers: { Cookie: adminAuth.cookie } })
    ]);
    check(
      missingDocFile.status === 404 && missingBulkDl.status === 404,
      'Scenario 15: Missing storage files on disk return clean HTTP 404 without crashing server'
    );

    // 14. Database interruption & syntax error recovery
    const malformedJson = await fetch(`${server.baseUrl}/api/employees`, {
      method: 'POST',
      headers: adminAuth.headers,
      body: '{"badJson": '
    });
    const malformedTxt = await malformedJson.text();
    const dbBackup = fs.readFileSync(server.dbPath, 'utf8');
    fs.writeFileSync(server.dbPath, '{ CORRUPT_DB_INTERRUPTION');
    await new Promise((r) => setTimeout(r, 50));
    const duringCorrupt = await fetch(`${server.baseUrl}/api/employees?page=1&limit=5`, { headers: { Cookie: adminAuth.cookie } });
    fs.writeFileSync(server.dbPath, dbBackup);
    const afterRestoreHealth = await fetch(`${server.baseUrl}/api/health`);
    check(
      malformedJson.status === 400 && !malformedTxt.includes('at ') &&
      duringCorrupt.status < 500 && afterRestoreHealth.status === 200,
      'Scenario 14: Malformed JSON (400, no stack leak) & interrupted/corrupt DB recovers cleanly without crash'
    );
  } finally {
    await server.stop();
  }
}

module.exports = { run };
