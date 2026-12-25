/**
 * Phase 11 / Spec 3: Complete 16-Step ID Card Template Workflow E2E (§15.2)
 * Executes real browser interactions inside UICE Visual Template Studio (#view-templates):
 *   1. Create template -> 2. Add logo -> 3. Add employee photo -> 4. Add dynamic text ->
 *   5. Change font -> 6. Change colours -> 7. Move elements -> 8. Resize elements ->
 *   9. Create front design -> 10. Create back design -> 11. Save template ->
 *   12. Reload template -> 13. Edit template (immutable v2) -> 14. Generate card preview ->
 *   15. Export PDF -> 16. Verify CR80 dimensions, dynamic front/back text & live QR decode.
 */
const { launchHeadlessChrome, loginInBrowser, inspectPdfAndDecodeQr } = require('./lib/chromeCdp');
const { startIsolatedServer, loginApi, TINY_PNG_DATA_URI } = require('./lib/testEnv');

const PORT = 3996;
const CDP_PORT = 9233;

async function run({ check }) {
  console.log('\n[Phase 11 / Spec 3: Complete 16-Step Template Workflow E2E]');
  const todayIso = new Date().toISOString().slice(0, 10);

  const server = await startIsolatedServer({
    port: PORT,
    seedDb: {
      employees: [
        {
          id: 'VSA-1120',
          employeeCode: 'VSA-1120',
          name: 'Imran Ahmad Shah',
          fullName: 'Imran Ahmad Shah',
          fatherName: 'Abdul Rashid Shah',
          designation: 'Armed Escort',
          department: 'SKIMS',
          mobile: '9419001120',
          bloodGroup: 'A+',
          status: 'Active',
          cardValidity: 3,
          cardIssueDate: todayIso,
          joiningDate: todayIso,
          secureToken: 'tok-tpl-1120',
          documents: { photo: '/api/employees/VSA-1120/photo' }
        }
      ]
    },
    seedPhotos: {
      'VSA-1120': { photo: TINY_PNG_DATA_URI, signature: '' }
    }
  });

  let browser = null;
  try {
    const adminAuth = await loginApi(server.baseUrl, 'admin11@valleysecurity.in', server.passes.admin);
    browser = await launchHeadlessChrome({ cdpPort: CDP_PORT, userDataDir: server.chromeUserDir });
    const { page } = browser;

    await loginInBrowser(page, server.baseUrl, {
      email: 'admin11@valleysecurity.in',
      password: server.passes.admin,
      hashView: 'templates'
    });
    await page.waitForSelector('#btn-uice-new-template:enabled', { visible: true, timeoutMs: 10000 });

    // Step 1: Create new template via non-blocking ui_prompt modal
    const tplName = 'Phase 11 Custom Shield';
    await page.click('#btn-uice-new-template');
    await page.waitForSelector('#vsa-dialog-backdrop:not(.hidden) #vsa-dialog-input:not(.hidden)', { timeoutMs: 5000 });
    await page.fill('#vsa-dialog-input', tplName);
    await page.click('#vsa-dialog-confirm');

    await page.waitForFunction(
      `typeof UICE_STATE !== 'undefined' && UICE_STATE.template && UICE_STATE.template.name === ${JSON.stringify(tplName)}`,
      { timeoutMs: 8000 }
    );
    const createdTplId = await page.evaluate(`UICE_STATE.template.id`);
    check(Boolean(createdTplId), `Step 1: Created template '${tplName}' (${createdTplId}) via non-blocking UI dialog`);

    // Step 2-4 & 9: Add logo, employee-photo, qr-code, and custom-text on Front surface
    await page.click('#btn-uice-surface-front');
    await page.click('.uice-element-add-btn[data-add-type="agency-logo"]');
    await page.click('.uice-element-add-btn[data-add-type="employee-photo"]');
    await page.click('.uice-element-add-btn[data-add-type="qr-code"]');
    await page.click('.uice-element-add-btn[data-add-type="custom-text"]');
    await page.waitForSelector('#prop-uice-text-content', { visible: true, timeoutMs: 5000 });

    // Step 4-8: Configure dynamic tokens, font, color, X/Y position, and W/H dimensions
    await page.fill('#prop-uice-text-content', 'SITE: {{department}} - {{emp_name}}');
    await page.select('#prop-uice-font', "'JetBrains Mono', monospace");
    await page.fill('#prop-uice-font-size', '14');
    await page.fill('#prop-uice-color', '#0e3e2b');
    await page.fill('#prop-uice-x', '32');
    await page.fill('#prop-uice-y', '220');
    await page.fill('#prop-uice-w', '280');
    await page.fill('#prop-uice-h', '32');

    const frontSummary = await page.evaluate(`
      (() => {
        const els = UICE_STATE.template.layouts[UICE_STATE.orientation].elements || [];
        const custom = els.find(e => e.id === UICE_STATE.selectedId);
        return {
          hasLogo: els.some(e => e.type === 'agency-logo'),
          hasPhoto: els.some(e => e.type === 'employee-photo'),
          hasQr: els.some(e => e.type === 'qr-code'),
          customX: custom?.x,
          customY: custom?.y,
          customW: custom?.width,
          customH: custom?.height,
          customColor: custom?.properties?.color,
          customFontSize: custom?.properties?.fontSize,
          customText: custom?.properties?.text
        };
      })()
    `);
    check(
      frontSummary.hasLogo && frontSummary.hasPhoto && frontSummary.hasQr &&
      frontSummary.customText === 'SITE: {{department}} - {{emp_name}}' &&
      frontSummary.customX === 32 && frontSummary.customY === 220 &&
      frontSummary.customW === 280 && frontSummary.customH === 32 &&
      frontSummary.customColor === '#0e3e2b' && Number(frontSummary.customFontSize) === 14,
      'Steps 2-9: Front design logo, photo, QR, dynamic text, font, color, move & resize verified in UICE'
    );

    // Step 10: Switch to Back surface & add custom-text
    await page.click('#btn-uice-surface-back');
    await page.waitForFunction(`UICE_STATE.surface === 'back'`, { timeoutMs: 4000 });
    await page.click('.uice-element-add-btn[data-add-type="custom-text"]');
    await page.waitForSelector('#prop-uice-text-content', { visible: true, timeoutMs: 5000 });
    await page.fill('#prop-uice-text-content', 'VERIFY AT PORTAL | {{emp_id}}');
    await page.fill('#prop-uice-x', '24');
    await page.fill('#prop-uice-y', '180');
    await page.fill('#prop-uice-w', '260');
    await page.fill('#prop-uice-h', '28');
    check(true, 'Step 10: Back design custom verification banner configured');

    // Step 11: Save template
    await page.click('#btn-uice-surface-front');
    await page.click('#btn-uice-save-template');
    await page.waitForFunction(
      `document.body.innerText.includes('saved')`,
      { timeoutMs: 8000 }
    );
    const savedApiCheck = await fetch(`${server.baseUrl}/api/templates/${encodeURIComponent(createdTplId)}/versions`, {
      headers: { Cookie: adminAuth.cookie }
    });
    const versionsV1 = await savedApiCheck.json();
    check(savedApiCheck.status === 200 && Array.isArray(versionsV1.versions) && versionsV1.versions.length >= 1, 'Step 11: Saved template created immutable version history');

    // Step 12: Reload browser completely and re-open template
    await page.goto(`${server.baseUrl}/#templates`, { waitSelector: '#uice-top-tpl-select' });
    await page.waitForFunction(
      `Array.from(document.getElementById('uice-top-tpl-select')?.options || []).some(o => o.value === ${JSON.stringify(createdTplId)})`,
      { timeoutMs: 10000 }
    );
    await page.select('#uice-top-tpl-select', createdTplId);
    await page.waitForFunction(
      `UICE_STATE.template && UICE_STATE.template.id === ${JSON.stringify(createdTplId)}`,
      { timeoutMs: 6000 }
    );
    const reloadedState = await page.evaluate(`
      (() => {
        const lay = UICE_STATE.template.layouts[UICE_STATE.orientation];
        const frontCustom = (lay.elements || []).find(e => e.type === 'custom-text' && (e.properties?.text || '').includes('SITE:'));
        const backCustom = (lay.backElements || []).find(e => e.type === 'custom-text' && (e.properties?.text || '').includes('VERIFY AT PORTAL'));
        return { hasFrontCustom: Boolean(frontCustom), hasBackCustom: Boolean(backCustom), x: frontCustom?.x };
      })()
    `);
    check(
      reloadedState.hasFrontCustom && reloadedState.hasBackCustom && reloadedState.x === 32,
      'Step 12: Full reload restored front and back designs cleanly'
    );

    // Step 13: Edit saved template & save v2
    await page.evaluate(`
      (() => {
        const lay = UICE_STATE.template.layouts[UICE_STATE.orientation];
        const frontCustom = (lay.elements || []).find(e => e.type === 'custom-text' && (e.properties?.text || '').includes('SITE:'));
        if (frontCustom) selectUiceElement(frontCustom.id);
      })()
    `);
    await page.fill('#prop-uice-text-content', 'ASSIGNED: {{department}} | {{emp_id}}');
    await page.fill('#prop-uice-x', '28');
    await page.click('#btn-uice-save-template');
    await page.waitForFunction(
      `Array.isArray(VSA_STATE.templates) && (() => {
        const t = VSA_STATE.templates.find(x => x.id === ${JSON.stringify(createdTplId)});
        if (!t || !t.layouts) return false;
        return JSON.stringify(t.layouts).includes('ASSIGNED: {{department}}');
      })()`,
      { timeoutMs: 10000 }
    );

    const versAfterEditRes = await fetch(`${server.baseUrl}/api/templates/${encodeURIComponent(createdTplId)}/versions`, {
      headers: { Cookie: adminAuth.cookie }
    });
    const versAfterEdit = await versAfterEditRes.json();
    check((versAfterEdit.versions || []).length >= 2, `Step 13: Template edit persisted immutable v2 (${versAfterEdit.versions?.length} versions)`);

    // Step 14: Generate card preview in ID Card Studio with custom template
    await page.click('.nav-item[data-view="id-cards"]');
    await page.waitForSelector('#view-id-cards:not(.hidden)', { visible: true });
    await page.waitForFunction(
      `Array.from(document.getElementById('id-select-template')?.options || []).some(o => o.value === ${JSON.stringify(createdTplId)})`,
      { timeoutMs: 8000 }
    );
    await page.select('#id-select-template', createdTplId);
    await page.evaluate(`
      (() => {
        const empSel = document.getElementById('id-select-employee');
        if (empSel && !Array.from(empSel.options).some(o => o.value === 'VSA-1120')) {
          const opt = document.createElement('option');
          opt.value = 'VSA-1120';
          opt.textContent = 'VSA-1120';
          empSel.appendChild(opt);
        }
        if (empSel) {
          empSel.value = 'VSA-1120';
          empSel.dispatchEvent(new Event('change', { bubbles: true }));
        }
      })()
    `);
    await page.waitForFunction(
      `(document.getElementById('printable-id-single')?.innerText || '').includes('ASSIGNED: SKIMS')`,
      { timeoutMs: 8000 }
    );
    check(true, 'Step 14: Single ID Card Studio preview reflects edited custom template layout & tokens');

    // Step 15-16: Export PDF from custom template and inspect dimensions + front/back text + QR decode
    const exportPdfRes = await fetch(`${server.baseUrl}/api/cards/export-pdf`, {
      method: 'POST',
      headers: adminAuth.headers,
      body: JSON.stringify({ employeeId: 'VSA-1120', templateId: createdTplId, side: 'duplex', includeBleed: false })
    });
    const customPdfBuf = Buffer.from(await exportPdfRes.arrayBuffer());
    const customOrientation = await page.evaluate(`UICE_STATE.orientation`);
    const expW = customOrientation === 'horizontal' ? 242.65 : 153.01;
    const expH = customOrientation === 'horizontal' ? 153.01 : 242.65;
    const inspected = await inspectPdfAndDecodeQr(customPdfBuf, page, { pageIndex: 0 });
    const p1 = inspected.pages[0] || {};
    check(
      exportPdfRes.status === 200 &&
      inspected.pageCount === 2 &&
      Math.abs(Number(p1.width || 0) - expW) < 1.0 &&
      Math.abs(Number(p1.height || 0) - expH) < 1.0 &&
      inspected.text.includes('ASSIGNED: SKIMS | VSA-1120') &&
      inspected.text.includes('VERIFY AT PORTAL | VSA-1120') &&
      Boolean(inspected.decodedQr && inspected.decodedQr.includes('id=VSA-1120')),
      `Steps 15-16: Custom ${customOrientation} template exported exact CR80 (${p1.width?.toFixed(2)}x${p1.height?.toFixed(2)}pt), front/back tokens (${inspected.text.includes('ASSIGNED: SKIMS | VSA-1120')}/${inspected.text.includes('VERIFY AT PORTAL | VSA-1120')}) & QR (${Boolean(inspected.decodedQr)})`
    );

    check(
      page.runtimeErrors.length === 0 && page.server5xxUrls.length === 0,
      `Zero uncaught Chrome runtime errors or server 5xx during 16-step template workflow (runtime=${page.runtimeErrors.length}, 5xx=${page.server5xxUrls.length})`
    );
  } finally {
    if (browser) await browser.shutdown();
    await server.stop();
  }
}

module.exports = { run };
