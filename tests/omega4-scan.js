'use strict';
// Optional independent scan of the final PDF pages. See docs/omega4/REGRESSION_REPORT.md.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { chromium } = require('playwright');
const { startIsolatedServer } = require('./lib/testEnv');

const employee = id => ({id, employeeCode:id, name:'Test Example', fullName:'Test Example',
  designation:'Security Guard', department:'Test Office', documents:{}, status:'Active'});
const id = 'VSA-9101';
const sheetIds = ['VSA-9201','VSA-9202','VSA-9203'];

function scan(pdf, expected, size=[210,297]) {
  const pages = JSON.parse(execFileSync('python3',[path.join(__dirname,'lib/scanPrintedCodes.py')],{input:pdf}));
  assert.equal(pages.length,expected.length,'Unexpected pagination');
  pages.forEach(({mm,codes},i)=>{
    assert.ok(mm.every((edge,j)=>Math.abs(edge-size[j])<0.3),'Unexpected paper size');
    const barcodes=[], qrs=[];
    for (const [format,text] of codes) {
      if (format==='QR Code') {
        const url = new URL(text);
        assert.equal(url.pathname,'/verification.html');
        qrs.push(url.searchParams.get('id'));
      } else {
        assert.equal(format,'Code 128');
        barcodes.push(text);
      }
    }
    assert.deepEqual(barcodes.sort(),expected[i].bars.slice().sort(),'Wrong or missing employee barcode');
    assert.deepEqual(qrs.sort(),expected[i].qr.slice().sort(),'Wrong or missing verification QR');
  });
}

async function browserPrint(page) {
  await page.waitForFunction(()=>window.printRequested);
  await page.evaluate(async()=>{
    window.printRequested=false;
    await document.fonts.ready;
    await Promise.all(Array.from(document.images).filter(img=>img.getClientRects().length && img.src)
      .map(img=>img.decode()));
  });
  return page.pdf({format:'A4', printBackground:true, preferCSSPageSize:true});
}

async function checkBrowser(page) {
  await page.evaluate(()=>{window.print=()=>{window.printRequested=true;};});
  await page.click('[data-view=id-cards]');
  await page.waitForSelector('#printable-id-single .theme-organic-wave');
  for (const layout of ['horizontal','vertical']) {
    // Exercise both standard artwork grids on an in-memory template, without saving settings.
    await page.evaluate(layout=>{
      const tpl=VSA_STATE.templates.find(t=>t.id===document.querySelector('#id-select-template').value);
      tpl.layout=layout;
      UICE_STATE.template=tpl;
    },layout);
    for (const side of ['front','back','duplex']) {
      await page.click('#btn-single-preview-'+side);
      await page.waitForFunction(({layout,side})=>{
        const root=document.querySelector('#printable-id-single');
        const cards=[...root.querySelectorAll('.visual-id-card-render')];
        return cards.length===(side==='duplex'?2:1) &&
          cards.every(c=>c.classList.contains('id-card-horizontal')===(layout==='horizontal')) &&
          !!root.querySelector('.luxury-mountain-back')===(side!=='front') &&
          !root.querySelector('.barcode-canvas-rendered,.qr-canvas-rendered');
      },{layout,side});
      await page.click('#btn-print-id-card');
      scan(await browserPrint(page),[{bars:side==='duplex'?[id,id]:[id],qr:side==='back'?[]:[id]}]);
      console.log('PASS browser',layout,side);
    }
    await page.evaluate(({layout,candidates})=>{
      printUiceSheet({layoutType:layout==='horizontal'?'8up':'9up',duplexMode:'back-only',candidates});
    },{layout,candidates:sheetIds.map(employee)});
    scan(await browserPrint(page),[{bars:sheetIds,qr:[]}]);
    console.log('PASS browser',layout,'sheet backs');
  }
}

async function run() {
  assert.equal(process.env.VSA_TEST_MODE,'1');
  assert.ok(!process.env.DATABASE_URL && !process.env.TEST_DATABASE_URL);
  const fixture=await startIsolatedServer({port:4389,seedDb:{employees:[employee(id)]}});
  let browser;
  try {
    browser=await chromium.launch({executablePath:process.env.CHROME_PATH});
    const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce',serviceWorkers:'block'});
    page.setDefaultTimeout(10000);
    await page.goto(fixture.baseUrl+'/login.html');
    await page.fill('#email',fixture.users[0].email);
    await page.fill('#password',fixture.passes.superAdmin);
    await page.press('#password','Enter');
    await page.waitForSelector('#view-dashboard');
    await checkBrowser(page);
  } finally {
    await browser?.close();
    await fixture.stop();
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
