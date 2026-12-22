'use strict';
// Optional independent scan of the final PDF pages. See docs/omega4/REGRESSION_REPORT.md.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { chromium } = require('playwright');
const { renderEmployeeCardPdf } = require('../services/cardPdfRenderer');
const { startIsolatedServer, loginApi } = require('./lib/testEnv');

const employee = id => ({id, employeeCode:id, name:'Test Example', fullName:'Test Example',
  designation:'Security Guard', department:'Test Office', documents:{}, status:'Active'});
const id = 'VSA-9101';
const sheetIds = ['VSA-9201','VSA-9202','VSA-9203'];

function scan(pdf, expected, size=[210,297], columns=0) {
  const pages = JSON.parse(execFileSync('python3',[path.join(__dirname,'lib/scanPrintedCodes.py')],{input:pdf}));
  assert.equal(pages.length,expected.length,'Unexpected pagination');
  const frontColumns=new Map();
  pages.forEach(({mm,codes},i)=>{
    assert.ok(mm.every((edge,j)=>Math.abs(edge-size[j])<0.3),'Unexpected paper size');
    const barcodes=[], qrs=[];
    for (const [format,text,centerX] of codes) {
      if (format==='QR Code') {
        const url = new URL(text);
        assert.equal(url.pathname,'/verification.html');
        const employeeId=url.searchParams.get('id');
        qrs.push(employeeId);
        if (columns) frontColumns.set(employeeId,Math.floor(columns*centerX));
      } else {
        assert.equal(format,expected[i].format || 'Code 128');
        barcodes.push(text);
        if (columns) assert.equal(Math.floor(columns*centerX),columns-1-frontColumns.get(text),
          'Back must mirror its own front across the page');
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
  await page.click(`#id-employees-list-box [data-id="${id}"] .id-checklist-item-info`);
  await page.waitForSelector(`#printable-id-single .theme-organic-wave [data-barcode-val="${id}"]`);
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
    for (const duplexMode of ['back-only','duplex-mirrored']) {
      await page.evaluate(({layout,duplexMode,candidates})=>{
        printUiceSheet({layoutType:layout==='horizontal'?'8up':'9up',duplexMode,candidates});
      },{layout,duplexMode,candidates:sheetIds.map(employee)});
      const expected=[{bars:sheetIds,qr:[]}];
      if (duplexMode==='duplex-mirrored') expected.unshift({bars:[],qr:sheetIds});
      const columns=layout==='horizontal'?2:3;
      scan(await browserPrint(page),expected,[210,297],duplexMode==='duplex-mirrored'?columns:0);
      console.log('PASS browser',layout,duplexMode,'sheet');
    }
  }
}

async function checkVector(fixture) {
  const {headers}=await loginApi(fixture.baseUrl,fixture.users[0].email,fixture.passes.superAdmin);
  const download=async (endpoint,data)=>{
    const response=await fetch(fixture.baseUrl+'/api/cards/'+endpoint,{
      method:'POST',headers,body:JSON.stringify(data)
    });
    assert.equal(response.status,200);
    assert.match(response.headers.get('content-type'),/^application\/pdf/);
    return Buffer.from(await response.arrayBuffer());
  };
  for (const orientation of ['landscape','portrait']) {
    const pdf=await download('export-pdf',{employeeId:id,orientation,side:'duplex'});
    scan(pdf,[{bars:[],qr:[id]},{bars:[id],qr:[]}],
      orientation==='landscape'?[85.6,53.98]:[53.98,85.6]);
    console.log('PASS vector',orientation,'front and back');
  }
  const sheet=await download('export-sheet-pdf',{
    employeeIds:sheetIds,layoutType:'8up',duplexMode:'duplex-mirrored'
  });
  scan(sheet,[{bars:[],qr:sheetIds},{bars:sheetIds,qr:[]}],[210,297],2);
  console.log('PASS vector mirrored sheet');

  const custom = (format,value)=>renderEmployeeCardPdf({
    employee:employee(id),baseUrl:fixture.baseUrl,
    template:{layouts:{horizontal:{elements:[
      {type:'barcode',x:40,y:105,width:420,height:95,properties:{format,value}}
    ]}}}
  });
  for (const [format,value,symbology,decoded] of [
    ['CODE128','{{emp_id}}','Code 128',id],
    ['CODE39','TEAM-42','Code 39','TEAM-42'],
    ['EAN13','590123412345','EAN-13','5901234123457']
  ]) {
    const {buffer}=await custom(format,value);
    scan(buffer,[{format:symbology,bars:[decoded],qr:[]}],[85.6,53.98]);
    console.log('PASS vector template',format);
  }
  await assert.rejects(custom('EAN13',id),{message:'Invalid card barcode value for EAN13'});
}

async function run() {
  assert.equal(process.env.VSA_TEST_MODE,'1');
  assert.ok(!process.env.DATABASE_URL && !process.env.TEST_DATABASE_URL);
  const fixture=await startIsolatedServer({port:4389,seedDb:{employees:[id,...sheetIds].map(employee)}});
  let browser;
  try {
    await checkVector(fixture);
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
