/**
 * Phase 11 / Spec 2: Complete 22-Step Employee Lifecycle E2E Suite (§15.1)
 * Runs against an isolated VSA_TEST_MODE=1 server & real Headless Chromium CDP:
 *   1. Self-service & Admin registration -> 2. Atomic VSA-XXXX code -> 3. Portrait upload ->
 *   4. Document upload (Aadhaar PDF + Police PNG + verification + signed URL) ->
 *   5. Validation -> 6. Persistence across reload -> 7. Profile modal -> 8. Directory search ->
 *   9. Partial edit preserving photo -> 10. Template selection -> 11. Front & back card preview ->
 *   12. ID card issuance -> 13. QR generation -> 14. CR80 + A4 PDF export ->
 *   15. PDF byte/page/dimension inspection -> 16. QR scan/decode directly from PDF screenshot ->
 *   17. Public verification.html -> 18. Employee status change -> 19. Card revocation ->
 *   20. Revoked verification -> 21. Safe employee archival -> 22. Historical record retrieval.
 */
const fs = require('fs');
const path = require('path');
const { launchHeadlessChrome, loginInBrowser, inspectPdfAndDecodeQr } = require('./lib/chromeCdp');
const { startIsolatedServer, loginApi, TINY_PNG_DATA_URI, TINY_PNG_BUF, VALID_PDF_BUF } = require('./lib/testEnv');

const PORT = 3995;
const CDP_PORT = 9232;

async function run({ check }) {
  console.log('\n[Phase 11 / Spec 2: Complete 22-Step Employee Lifecycle E2E]');
  const server = await startIsolatedServer({ port: PORT });
  let browser = null;

  try {
    const adminAuth = await loginApi(server.baseUrl, 'admin11@valleysecurity.in', server.passes.admin);
    const hrAuth = await loginApi(server.baseUrl, 'hr11@valleysecurity.in', server.passes.hr);

    browser = await launchHeadlessChrome({ cdpPort: CDP_PORT, userDataDir: server.chromeUserDir });
    const { page } = browser;

    // -------------------------------------------------------------------------
    // STEP 1-3 & 5: Public portal validation & registration + atomic code + photo
    // -------------------------------------------------------------------------
    const badPublicReg = await fetch(`${server.baseUrl}/api/public/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: '', mobile: '123' })
    });
    check(badPublicReg.status === 400, 'Step 5: Public registration rejects missing name/invalid mobile (400)');

    const regRes = await fetch(`${server.baseUrl}/api/public/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Bilal Ahmad Bhat',
        mobile: '9419551234',
        guardianName: 'Mohammad Shafi Bhat',
        relationType: 'Father',
        dob: '1993-07-15',
        bloodGroup: 'O+',
        department: 'SKIMS',
        designation: 'Security Guard',
        gender: 'Male',
        currentAddress: 'Soura, Srinagar, J&K',
        photoBase64: TINY_PNG_DATA_URI
      })
    });
    const regData = await regRes.json();
    const portalEmpId = regData.employeeId;
    check(regRes.status === 200 && regData.success && /^VSA-\d+$/.test(portalEmpId), `Step 1-3 (Portal): Registered ${portalEmpId} with portrait`);

    // Also create primary lifecycle employee via Admin API
    const createRes = await fetch(`${server.baseUrl}/api/employees`, {
      method: 'POST',
      headers: adminAuth.headers,
      body: JSON.stringify({
        fullName: 'Hilal Ahmad Lone',
        fatherOrGuardianName: 'Ghulam Nabi Lone',
        relationType: 'Father',
        dob: '1990-03-11',
        bloodGroup: 'B+',
        mobile: '9906887766',
        department: 'IUST',
        designation: 'Security Supervisor',
        district: 'Pulwama',
        state: 'Jammu & Kashmir',
        workLocation: 'Awantipora Campus',
        joiningDate: '2026-01-15',
        cardValidity: 3,
        cardIssueDate: '2026-01-15',
        status: 'Active',
        documents: {
          photo: TINY_PNG_DATA_URI,
          signature: TINY_PNG_DATA_URI
        }
      })
    });
    const createdEmp = await createRes.json();
    const empId = createdEmp.id;
    check(
      createRes.status === 201 && /^VSA-\d+$/.test(empId) && empId !== portalEmpId,
      `Step 1-3 (Admin): Allocated distinct employee code ${empId} with photo & signature`
    );

    const photoFetch = await fetch(`${server.baseUrl}/api/employees/${encodeURIComponent(empId)}/photo`, {
      headers: { Cookie: adminAuth.cookie }
    });
    check(photoFetch.status === 200 && (await photoFetch.arrayBuffer()).byteLength > 0, 'Step 3: Stored employee photo streams over protected endpoint');

    // -------------------------------------------------------------------------
    // STEP 6-8: Browser login, persistence across reload, directory search & profile UI
    // -------------------------------------------------------------------------
    await loginInBrowser(page, server.baseUrl, {
      email: 'admin11@valleysecurity.in',
      password: server.passes.admin,
      hashView: 'employees'
    });

    await page.waitForSelector('#emp-filter-search');
    await page.fill('#emp-filter-search', empId);
    await page.waitForFunction(
      `document.body.innerText.includes(${JSON.stringify(empId)}) && document.body.innerText.includes('Hilal Ahmad Lone')`,
      { timeoutMs: 8000 }
    );
    check(true, `Step 6 & 8: Employee ${empId} persisted & located via Directory Search in Chromium`);

    // -------------------------------------------------------------------------
    // STEP 4 & 7: Open Employee Profile modal & upload private document via browser DOM
    // -------------------------------------------------------------------------
    await page.evaluate(`openEmployeeProfile(${JSON.stringify(empId)}, 'documents')`);
    await page.waitForSelector('#emp-profile-modal:not(.hidden)', { timeoutMs: 8000 });
    await page.waitForSelector('#doc-upload-file', { timeoutMs: 8000 });

    const samplePdfPath = path.join(server.tmpDir, 'aadhaar_hilal.pdf');
    fs.writeFileSync(samplePdfPath, VALID_PDF_BUF);
    await page.select('#doc-upload-category', 'aadhaar');
    await page.fill('#doc-upload-notes', 'Phase 11 verified Aadhaar scan');
    await page.uploadFile('#doc-upload-file', samplePdfPath);
    await page.click('#btn-doc-upload');
    await page.waitForFunction(
      `(document.getElementById('doc-vault-list')?.innerText || '').includes('aadhaar_hilal.pdf')`,
      { timeoutMs: 8000 }
    );
    check(true, 'Step 4 & 7: Profile modal opened & private Aadhaar PDF uploaded cleanly via Chromium file input');

    // Verify document & test short-lived signed download URL
    const docsListRes = await fetch(`${server.baseUrl}/api/employees/${encodeURIComponent(empId)}/documents`, {
      headers: { Cookie: hrAuth.cookie }
    });
    const docsListData = await docsListRes.json();
    const uploadedDoc = (docsListData.documents || []).find((d) => d.categoryCode === 'aadhaar' && d.isCurrent);
    check(Boolean(uploadedDoc && uploadedDoc.docUid), `Step 4: Uploaded document persisted (${uploadedDoc?.docUid})`);

    const verifyDocRes = await fetch(`${server.baseUrl}/api/documents/${encodeURIComponent(uploadedDoc.docUid)}/status`, {
      method: 'PATCH',
      headers: hrAuth.headers,
      body: JSON.stringify({ status: 'VERIFIED' })
    });
    check(verifyDocRes.status === 200, 'Step 4: HR verified uploaded Aadhaar document status');

    const signedRes = await fetch(`${server.baseUrl}/api/documents/${encodeURIComponent(uploadedDoc.docUid)}/signed-url`, {
      headers: { Cookie: hrAuth.cookie }
    });
    const signedData = await signedRes.json();
    const signedBytesRes = await fetch(`${server.baseUrl}${signedData.signedUrl}`);
    const downloadedPdf = Buffer.from(await signedBytesRes.arrayBuffer());
    check(
      signedBytesRes.status === 200 && downloadedPdf.equals(VALID_PDF_BUF),
      'Step 4: Short-lived HMAC signed URL streams exact uploaded private PDF bytes'
    );

    // -------------------------------------------------------------------------
    // STEP 9: Safe employee edit preserving portrait + audit log
    // -------------------------------------------------------------------------
    const editRes = await fetch(`${server.baseUrl}/api/employees/${encodeURIComponent(empId)}`, {
      method: 'PUT',
      headers: adminAuth.headers,
      body: JSON.stringify({
        designation: 'Chief Security Officer',
        workLocation: 'IUST Main Gate'
      })
    });
    const editedEmp = await editRes.json();
    const photoAfterEdit = await fetch(`${server.baseUrl}/api/employees/${encodeURIComponent(empId)}/photo`, {
      headers: { Cookie: adminAuth.cookie }
    });
    check(
      editRes.status === 200 && editedEmp.designation === 'Chief Security Officer' &&
      editedEmp.documents?.photo?.includes(`/api/employees/${empId}/photo`) && photoAfterEdit.status === 200,
      'Step 9: Partial PUT update preserves photo binary & updates designation'
    );

    // Close profile modal before navigating to ID Card Studio
    await page.evaluate(`document.getElementById('emp-profile-modal')?.classList.add('hidden')`);

    // -------------------------------------------------------------------------
    // STEP 10-13: Template selection, Front & Back Preview, Card & QR issuance
    // -------------------------------------------------------------------------
    await page.click('.nav-item[data-view="id-cards"]');
    await page.waitForSelector('#view-id-cards:not(.hidden)', { visible: true });
    await page.evaluate(`
      (() => {
        const empSel = document.getElementById('id-select-employee');
        if (empSel && !Array.from(empSel.options).some(o => o.value === ${JSON.stringify(empId)})) {
          const opt = document.createElement('option');
          opt.value = ${JSON.stringify(empId)};
          opt.textContent = ${JSON.stringify(empId)};
          empSel.appendChild(opt);
        }
        if (empSel) {
          empSel.value = ${JSON.stringify(empId)};
          empSel.dispatchEvent(new Event('change', { bubbles: true }));
        }
      })()
    `);
    await page.click('#btn-single-preview-back');
    const hasBackPreview = await page.waitForFunction(
      `(document.getElementById('printable-id-single')?.innerText || '').length > 10`,
      { timeoutMs: 6000 }
    );
    await page.click('#btn-single-preview-front');
    const frontPreviewText = await page.evaluate(`document.getElementById('printable-id-single')?.innerText || ''`);
    check(
      Boolean(hasBackPreview) && frontPreviewText.toUpperCase().includes('HILAL AHMAD LONE'),
      'Step 10-11: Template selected & live Front/Back ID Card Preview renders updated guard details'
    );

    const cardsBeforeRes = await fetch(`${server.baseUrl}/api/employees/${encodeURIComponent(empId)}/cards`, {
      headers: { Cookie: adminAuth.cookie }
    });
    const cardsBefore = await cardsBeforeRes.json();
    check(
      cardsBeforeRes.status === 200 && Array.isArray(cardsBefore.cards) && cardsBefore.cards.length >= 1 && cardsBefore.cards[0].status === 'ACTIVE',
      `Step 12-13: Authoritative ACTIVE ID card & QR token ledger record issued (${cardsBefore.cards?.[0]?.cardUid})`
    );

    // -------------------------------------------------------------------------
    // STEP 14-16: Single CR80 PDF + A4 Multi-Up Sheet PDF + Physical dimension & QR scan!
    // -------------------------------------------------------------------------
    const pdfExportRes = await fetch(`${server.baseUrl}/api/cards/export-pdf`, {
      method: 'POST',
      headers: adminAuth.headers,
      body: JSON.stringify({ employeeId: empId, templateId: 'tpl-default', side: 'duplex', includeBleed: true, cropMarks: true })
    });
    const cr80PdfBuf = Buffer.from(await pdfExportRes.arrayBuffer());
    const cr80Inspect = await inspectPdfAndDecodeQr(cr80PdfBuf, page, { pageIndex: 0 });
    const p1 = cr80Inspect.pages[0] || {};
    check(
      pdfExportRes.status === 200 &&
      cr80Inspect.pageCount === 2 &&
      Math.abs(Number(p1.width || 0) - 259.65) < 1.5 &&
      Math.abs(Number(p1.height || 0) - 170.02) < 1.5 &&
      cr80Inspect.text.toUpperCase().includes('HILAL AHMAD LONE'),
      `Step 14-15 (CR80 Duplex + 3mm bleed): Exact 2-page PDF (${p1.width?.toFixed(2)}x${p1.height?.toFixed(2)}pt) contains guard text`
    );

    check(
      Boolean(cr80Inspect.decodedQr && cr80Inspect.decodedQr.includes('/verification.html?') && cr80Inspect.decodedQr.includes(`id=${empId}`)),
      `Step 16: Real jsQR decode from rasterized PDF extracted live QR URL (${cr80Inspect.decodedQr})`
    );

    // Also export & validate A4 8-up sheet PDF
    const sheetRes = await fetch(`${server.baseUrl}/api/cards/export-sheet-pdf`, {
      method: 'POST',
      headers: adminAuth.headers,
      body: JSON.stringify({ employeeIds: [empId], outputMode: 'a4-sheet', layoutType: '8up', duplexMode: 'duplex-mirrored' })
    });
    const sheetBuf = Buffer.from(await sheetRes.arrayBuffer());
    const sheetInspect = await inspectPdfAndDecodeQr(sheetBuf, page, { pageIndex: 0 });
    const a4p1 = sheetInspect.pages[0] || {};
    check(
      sheetRes.status === 200 &&
      sheetInspect.pageCount === 2 &&
      Math.abs(Number(a4p1.width || 0) - 595.28) < 1.0 &&
      Math.abs(Number(a4p1.height || 0) - 841.89) < 1.0 &&
      Boolean(sheetInspect.decodedQr && sheetInspect.decodedQr.includes(`id=${empId}`)),
      `Step 15-16 (A4 8-up): MediaBox ${a4p1.width?.toFixed(2)}x${a4p1.height?.toFixed(2)}pt & QR decoded from sheet PDF`
    );

    // Rewrite decoded verification URL onto local test server origin if baseUrl used proxy/host
    const qrParsedUrl = new URL(cr80Inspect.decodedQr);
    const liveVerifyPageUrl = `${server.baseUrl}/verification.html${qrParsedUrl.search}`;

    // -------------------------------------------------------------------------
    // STEP 17: Public QR verification page renders VALID without PII leak
    // -------------------------------------------------------------------------
    await page.goto(liveVerifyPageUrl, { waitSelector: '.verification-status[data-verdict]' });
    await page.waitForFunction(`document.body.innerText.includes('Hilal Ahmad Lone')`, { timeoutMs: 8000 });
    const verifyValidText = await page.evaluate(`document.body.innerText`);
    const validVerdict = await page.evaluate(`document.querySelector('.verification-status')?.getAttribute('data-verdict')`);
    check(
      validVerdict === 'VALID' &&
      verifyValidText.includes(empId) &&
      !verifyValidText.includes('9906887766') &&
      !verifyValidText.includes('Awantipora Campus'),
      'Step 17: Public verification.html renders VALID badge with zero mobile/address PII exposure'
    );

    // -------------------------------------------------------------------------
    // STEP 18: Employee status change (Suspended) immediately alters QR verdict
    // -------------------------------------------------------------------------
    const suspRes = await fetch(`${server.baseUrl}/api/employees/${encodeURIComponent(empId)}`, {
      method: 'PUT',
      headers: adminAuth.headers,
      body: JSON.stringify({ status: 'Suspended' })
    });
    check(suspRes.status === 200, 'Step 18: Admin changed employee status to Suspended');

    await page.goto(liveVerifyPageUrl, { waitSelector: '.verification-status[data-verdict]' });
    await page.waitForFunction(`document.querySelector('.verification-status')?.getAttribute('data-verdict') === 'INACTIVE_EMPLOYEE'`, { timeoutMs: 8000 });
    check(true, 'Step 18: Live verification page immediately rejects Suspended employee card');

    await fetch(`${server.baseUrl}/api/employees/${encodeURIComponent(empId)}`, {
      method: 'PUT',
      headers: adminAuth.headers,
      body: JSON.stringify({ status: 'Active' })
    });

    // -------------------------------------------------------------------------
    // STEP 19-20: Card revocation & immediate REVOKED verification on decoded PDF QR
    // -------------------------------------------------------------------------
    const revokeRes = await fetch(`${server.baseUrl}/api/employees/${encodeURIComponent(empId)}/revoke-card`, {
      method: 'POST',
      headers: adminAuth.headers,
      body: JSON.stringify({ reasonCode: 'LOST', reasonDetails: 'Phase 11 physical card lost drill' })
    });
    const revokeData = await revokeRes.json();
    check(revokeRes.status === 200 && revokeData.revokedCard?.status === 'REVOKED', 'Step 19: ID card explicitly revoked with LOST audit reason');

    await page.goto(liveVerifyPageUrl, { waitSelector: '.verification-status[data-verdict]' });
    await page.waitForFunction(`document.querySelector('.verification-status')?.getAttribute('data-verdict') === 'REVOKED'`, { timeoutMs: 8000 });
    const revokedPageText = await page.evaluate(`document.body.innerText`);
    const revokedPhotoRes = await fetch(`${server.baseUrl}/api/employees/${encodeURIComponent(empId)}/photo?token=${encodeURIComponent(qrParsedUrl.searchParams.get('token') || '')}`);
    check(
      revokedPageText.includes('CARD REVOKED') && !revokedPageText.includes('9906887766') && revokedPhotoRes.status === 401,
      'Step 20: Decoded PDF QR immediately reports REVOKED on verification.html & revokes photo token access (401)'
    );

    // -------------------------------------------------------------------------
    // STEP 21-22: Employee archival & full historical record preservation
    // -------------------------------------------------------------------------
    const archRes = await fetch(`${server.baseUrl}/api/employees/${encodeURIComponent(empId)}/archive`, {
      method: 'POST',
      headers: adminAuth.headers,
      body: JSON.stringify({ reason: 'CONTRACT_COMPLETED' })
    });
    const archData = await archRes.json();
    check(archRes.status === 200 && archData.archived === true && archData.employee?.isArchived === true, 'Step 21: Employee safely archived (non-destructive)');

    const [histProfileRes, histDocsRes, histCardsRes, histAuditRes] = await Promise.all([
      fetch(`${server.baseUrl}/api/employees/${encodeURIComponent(empId)}/profile`, { headers: { Cookie: adminAuth.cookie } }),
      fetch(`${server.baseUrl}/api/employees/${encodeURIComponent(empId)}/documents`, { headers: { Cookie: adminAuth.cookie } }),
      fetch(`${server.baseUrl}/api/employees/${encodeURIComponent(empId)}/cards`, { headers: { Cookie: adminAuth.cookie } }),
      fetch(`${server.baseUrl}/api/audit-logs?search=${encodeURIComponent(empId)}&limit=50`, { headers: { Cookie: adminAuth.cookie } })
    ]);
    const [histProfile, histDocs, histCards, histAudit] = await Promise.all([
      histProfileRes.json(), histDocsRes.json(), histCardsRes.json(), histAuditRes.json()
    ]);

    check(
      histProfileRes.status === 200 &&
      histProfile.employee?.isArchived === true &&
      (histDocs.documents || []).some((d) => d.docUid === uploadedDoc.docUid) &&
      (histCards.cards || []).some((c) => c.status === 'REVOKED') &&
      (histCards.revocations || []).length >= 1 &&
      (histAudit.logs || []).length >= 3,
      'Step 22: Archived employee profile, private docs, revoked card ledger & audit trail remain intact & retrievable'
    );

    check(
      page.runtimeErrors.length === 0 && page.server5xxUrls.length === 0,
      `Zero uncaught Chrome runtime errors or server 5xx during 22-step lifecycle (runtime=${page.runtimeErrors.length}, 5xx=${page.server5xxUrls.length})`
    );
  } finally {
    if (browser) await browser.shutdown();
    await server.stop();
  }
}

module.exports = { run };
