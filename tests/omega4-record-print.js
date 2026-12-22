'use strict';
// Run with safe_test_runner.js and Playwright on NODE_PATH. No files are saved.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { PDFParse } = require('pdf-parse');
const { startIsolatedServer } = require('./lib/testEnv');

async function printPages(page, button) {
  // Capture Chromium's printed document after the real button handler applies its print mode.
  await page.evaluate(()=>{ window.print = () => { window.printRequested = true; }; window.printRequested=false; });
  await page.click(button);
  await page.waitForFunction(()=>window.printRequested);
  await page.evaluate(()=>document.fonts.ready);
  const data=await page.pdf({format:'A4',printBackground:true,preferCSSPageSize:true});
  const parser=new PDFParse({data:new Uint8Array(data)});
  try {
    return (await parser.getText()).pages.map(p=>p.text.replace(/\s+/g,' '));
  } finally {
    await parser.destroy();
  }
}

async function run() {
  assert.equal(process.env.VSA_TEST_MODE,'1');
  assert.ok(!process.env.DATABASE_URL && !process.env.TEST_DATABASE_URL);
  const employees=['Avery Example','Robin Example'].map((name,i)=>({
    id:'VSA-921'+i,employeeCode:'VSA-921'+i,name,fullName:name,
    department:'Example',designation:'Guard',status:'Active',documents:{}
  }));
  const fixture=await startIsolatedServer({port:4379,seedDb:{employees}});
  let browser;
  try {
    browser=await chromium.launch({executablePath:process.env.CHROME_PATH});
    const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce',serviceWorkers:'block'});
    page.setDefaultTimeout(9000);
    await page.goto(fixture.baseUrl+'/login.html');
    await page.fill('#email',fixture.users[0].email);
    await page.fill('#password',fixture.passes.superAdmin);
    await page.press('#password','Enter');
    await page.waitForSelector('#view-dashboard');
    await page.click('[data-view=id-cards]');
    await page.click('#id-employees-list-box [data-id="VSA-9210"] .id-checklist-item-info');
    await page.click('#btn-single-preview-duplex');
    await page.waitForFunction(()=>document.querySelectorAll('#printable-id-single .visual-id-card-render').length===2 &&
      /avery example/i.test(document.getElementById('printable-id-single').innerText));
    const card=await printPages(page,'#btn-print-id-card');
    await page.click('[data-view=emp-record]');
    await page.click('#rec-employees-list-box [data-id="VSA-9211"] .id-checklist-item-info');
    await page.waitForFunction(()=>/robin example/i.test(document.getElementById('printable-letterhead').innerText));
    const record=await printPages(page,'#btn-print-employee-record');
    console.log('Record pages',record.length,'previous person present',/Avery|VSA-9210/i.test(record.join(' ')));
    assert.doesNotMatch(record.join(' '),/Avery|VSA-9210|Print Employee Record|Search Guard|Both Sides/i);
    assert.equal(record.length,1,'Example form must fit one A4 page');
    assert.match(record[0],/Robin Example/i);
    assert.match(record[0],/Employee Registration Form/i);
    assert.match(record[0],/Signature of HR/i);
    assert.match(card.join(' '),/Avery Example/i);
    assert.doesNotMatch(card.join(' '),/Robin Example|Front Side|Back Side|Both Sides|ID Card Preview/i);
    assert.equal(await page.evaluate(()=>document.body.classList.contains('record-print-active')),false);
    console.log('PASS: card controls excluded and selected record isolated in the printed PDF');
  } finally {
    await browser?.close();
    await fixture.stop();
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
