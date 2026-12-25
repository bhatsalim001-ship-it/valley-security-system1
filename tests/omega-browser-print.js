'use strict';
// Run via the safe test runner with Playwright and a local Chromium executable.
// All PDF output stays in memory. No operating system printer is opened.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { PDFParse } = require('pdf-parse');
const { startIsolatedServer } = require('./lib/testEnv');

async function inspectPdf(page, expected) {
  await page.waitForFunction(() => window.printRequested);
  await page.evaluate(() => { window.printRequested = false; });
  const data = await page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true });
  const pdf = new PDFParse({ data: new Uint8Array(data) });
  try {
    const { pages } = await pdf.getText();
    assert.equal(pages.length, expected.length, 'Unexpected printed page count');
    for (const [index, ids] of expected.entries()) {
      const printed = new Set(pages[index].text.match(/VSA-9\d{3}/g) || []);
      assert.deepEqual([...printed].sort(), [...ids].sort(), 'Unexpected employee on page ' + (index + 1));
    }
  } finally { await pdf.destroy(); }
  await page.waitForFunction(() => !document.body.matches('.bulk-print-active, .uice-sheet-print-active') &&
    ['printable-id-bulk', 'printable-uice-sheet'].every(id => {
      const el = document.getElementById(id);
      return el.classList.contains('hidden') && !el.childElementCount;
    }));
}

async function run() {
  assert.equal(process.env.VSA_TEST_MODE, '1');
  assert.ok(!process.env.DATABASE_URL && !process.env.TEST_DATABASE_URL);
  const employees = Array.from({ length: 11 }, (_, i) => ({
    id: 'VSA-' + (9900 + i), name: 'Example ' + i,
    designation: 'Guard', department: 'Example', status: 'Active', documents: {}
  }));
  const fixture = await startIsolatedServer({ port: 4473, seedDb: { employees } });
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', err => errors.push(err.name));
    page.setDefaultTimeout(10000);
    await page.goto(fixture.baseUrl + '/login.html');
    await page.fill('#email', fixture.users[0].email);
    await page.fill('#password', fixture.passes.superAdmin);
    await page.press('#password', 'Enter');
    await page.waitForSelector('#view-dashboard');
    await page.click('[data-view=id-cards]');
    await page.waitForSelector('#id-employees-list-box [data-id="VSA-9910"]');
    await page.evaluate(() => {
      window.print = () => { window.printRequested = true; };
      VSA_STATE.selectedEmployeeIds = ['VSA-9910'];
      const tpl = VSA_STATE.templates.find(t => t.id === document.querySelector('#id-select-template').value);
      UICE_STATE.template = tpl;
      UICE_STATE.orientation = 'horizontal';
      UICE_STATE.previewEmp = getEmployeePool()[0];
    });
    await page.evaluate(() => {
      const saved = UICE_STATE.template;
      UICE_STATE.template = {id:'other-design',layout:'vertical'};
      openUiceBatchModal();
      try {
        if (currentBatchTemplate() !== saved || batchPdfDesign().templateId !== saved.id ||
            batchOrientation(currentBatchTemplate()) !== saved.layout) throw Error('Wrong checklist template');
      } finally {
        UICE_STATE.template = saved;
        closeUiceBatchModal();
      }
    });
    console.log('PASS checklist batch uses its own template and orientation after a different designer selection');
    assert.deepEqual(await page.evaluate(() => resolveBatchTargetGuards('selected').map(e => e.id)), []);
    await page.evaluate(() => {
      VSA_STATE.activeDeploymentProjectId = 'new-site';
      VSA_STATE.deploymentProjects = [{ id: 'new-site' }];
      VSA_STATE.activeProjectCandidates = [{ id: 'VSA-9910', deployment_project_id: 'old-site' }];
    });
    assert.equal(await page.evaluate(() => resolveBatchTargetGuards('project').length), 0);
    await page.evaluate(async () => {
      await printUiceSheet({ source: 'selected' });
      await printUiceSheet({ candidates: [] });
      VSA_STATE.activeProjectCandidates = [{ id: 'VSA-9910', deployment_project_id: 'new-site' }];
      await printUiceSheet({ source: 'project' }); // fresh detail no longer belongs
      await startUiceBatchExport({ target: 'selected', format: 'a4-sheet' });
    });
    assert.equal(await page.evaluate(() => !!window.printRequested), false);
    assert.equal(await page.locator('#printable-uice-sheet .visual-id-card-render').count(), 0);
    console.log('PASS empty checklist, empty explicit candidates and stale project cannot print unrelated employees');

    const ids = employees.slice(0, 9).map(e => e.id);
    for (const id of ids) await page.check('#id-employees-list-box input[data-id="' + id + '"]');
    await page.evaluate(() => printUiceSheet({ source: 'selected', layoutType: '8up', duplexMode: 'duplex-mirrored' }));
    await page.waitForFunction(() => window.printRequested);
    const slots = await page.evaluate(() => [...document.querySelectorAll('.uice-print-sheet-page')].map(sheet =>
      [...sheet.querySelectorAll('.uice-sheet-card-cell')].map(cell => {
        const qr = cell.querySelector('[data-qr-val]');
        if (qr) return new URL(qr.dataset.qrVal).searchParams.get('id');
        return cell.querySelector('[data-barcode-val]')?.dataset.barcodeVal || null;
      })));
    const empty = Array(7).fill(null);
    assert.deepEqual(slots, [ids.slice(0, 8), [1,0,3,2,5,4,7,6].map(i => ids[i]),
      [ids[8], ...empty], [null, ids[8], ...empty.slice(1)]]);
    await inspectPdf(page, [ids.slice(0, 8), ids.slice(0, 8), ids.slice(8), ids.slice(8)]);
    console.log('PASS mirrored two-sheet job retains ordered front/back pairs and partial last row');

    await page.click('#btn-id-bulk-print');
    await inspectPdf(page, [ids.slice(0, 8), ids.slice(8)]);
    console.log('PASS checklist print excludes preview and directory selection and defaults to front only');

    await page.evaluate(async () => {
      setDirectoryBulkCardSurface('duplex');
      await triggerBulkPrint();
    });
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#printable-id-bulk .print-page')]
      .map(sheet => Array.from(sheet.children, cell => !!cell.querySelector('[data-barcode-val]')).indexOf(true))),
    [0, 1]);
    await inspectPdf(page, [['VSA-9910'], ['VSA-9910']]);
    console.log('PASS directory duplex prints only the directory employee on opposite columns');

    await page.evaluate(async () => {
      const selected=currentBatchTemplate();
      const old=selected.name;
      const pending=printUiceSheet({source:'selected'});
      try {
        selected.name='Changed while loading';
        await pending;
      } finally { selected.name=old; }
    });
    assert.equal(await page.evaluate(() => window.printRequested), false);
    console.log('PASS changed design cancels a pending browser sheet');
    await page.route('**/api/employees/VSA-9901', route => route.fulfill({ json: employees[10] }));
    await page.evaluate(async () => {
      await triggerIdBulkPrint();
      await printUiceSheet({ source: 'selected' });
    });
    assert.equal(await page.evaluate(() => window.printRequested), false);
    assert.equal(await page.locator('#printable-id-bulk > *, #printable-uice-sheet > *').count(), 0);
    await page.unroute('**/api/employees/VSA-9901');
    console.log('PASS mismatched detail response cancels the entire job');

    await page.evaluate(async () => {
      const pending = printUiceSheet({ source: 'selected' });
      await printUiceSheet({ candidates: [{ id: 'VSA-9909' }], layoutType: '1up' });
      await pending;
    });
    await inspectPdf(page, [['VSA-9909']]);
    console.log('PASS newer print request supersedes a pending sheet');

    await page.evaluate(() => {
      window.print = () => {
        window.syncPrintCount = (window.syncPrintCount || 0) + 1;
        window.dispatchEvent(new Event('afterprint'));
      };
      printUiceSheet({ source: 'selected' });
    });
    await page.waitForFunction(() => window.syncPrintCount === 1);
    assert.equal(await page.locator('#printable-uice-sheet > *').count(), 0);
    assert.equal(await page.locator('body.uice-sheet-print-active').count(), 0);
    assert.deepEqual(errors, []);
    console.log('PASS synchronous afterprint releases all temporary sheet content');
  } finally {
    await browser?.close();
    await fixture.stop();
  }
}
run().catch(err => { console.error(err); process.exitCode = 1; });
