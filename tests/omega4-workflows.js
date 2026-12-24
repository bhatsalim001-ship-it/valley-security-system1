'use strict';
// Real UI downloads and signed photo invitations in a disposable JSON fixture.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { chromium } = require('playwright');
const sharp = require('sharp');
const { startIsolatedServer,loginApi } = require('./lib/testEnv');

const employees=['Active','Inactive','Active'].map((status,i)=>({
  id:'VSA-930'+i, employeeCode:'VSA-930'+i, name:['Test, "One" #1','Two Example','Three Example'][i],
  department:i===2?'East':'West',designation:'Guard',joiningDate:'2026-01-02',
  status,documents:{},secureToken:'synthetic-test-value-'+i
}));

async function checkReports(page,fixture) {
  await page.goto(fixture.baseUrl+'/login.html');
  await page.fill('#email',fixture.users[0].email);
  await page.fill('#password',fixture.passes.superAdmin);
  await page.press('#password','Enter');
  await page.waitForSelector('#view-dashboard');
  await page.click('[data-view=reports]');
  for (const [type,department,selected] of [
    ['master','',[0,1,2]],['active','West',[0]],['inactive','West',[1]],['active','East',[2]]
  ]) {
    await page.selectOption('#rep-type',type);
    await page.selectOption('#rep-department',department);
    await page.click('.reports-btn-compile');
    await page.locator('#report-status').filter({hasText:'matching record'}).waitFor();
    const rows=await page.locator('#report-result-table tr').evaluateAll(rows=>
      rows.map(row=>Array.from(row.cells,cell=>cell.textContent)));
    assert.deepEqual(rows.slice(1).map(row=>row[1]).sort(),selected.map(i=>employees[i].id));
    assert.equal(rows[0][2],'Name');
    for(const i of selected) assert.equal(rows.find(row=>row[1]===employees[i].id)[2],employees[i].name);
    const download=page.waitForEvent('download');
    await page.click('#btn-export-csv');
    const file=await download;
    assert.match(file.suggestedFilename(),/^VSA_Operational_Report_\d{4}-\d{2}-\d{2}\.csv$/);
    const expected=rows.map(row=>row.map(field=>'"'+field.replaceAll('"','""')+'"').join(',')+'\r\n').join('');
    assert.equal(await fs.readFile(await file.path(),'utf8'),expected);
    await file.delete();
  }
  console.log('PASS filtered CSV contents, quoting and filenames');
}

async function checkInvitation(browser,fixture) {
  const staff=await loginApi(fixture.baseUrl,fixture.users[0].email,fixture.passes.superAdmin);
  const id=employees[2].id;
  const issue=await fetch(fixture.baseUrl+'/api/employees/'+id+'/photo-invitation',{
    method:'POST',headers:staff.headers,body:'{}'
  });
  assert.equal(issue.status,200);
  const {url}=await issue.json();
  assert.equal(new URL(url).origin,fixture.baseUrl);
  const page=await browser.newPage({viewport:{width:390,height:812},hasTouch:true,serviceWorkers:'block'});
  page.setDefaultTimeout(20000);
  await page.goto(url);
  await page.waitForSelector('#empDetails');
  assert.equal(page.url(),fixture.baseUrl+'/upload-photo.html');
  assert.equal(await page.textContent('#dispId'),id);
  const image=await sharp({create:{width:200,height:240,channels:3,background:'#40739a'}}).png().toBuffer();
  const chooser=page.waitForEvent('filechooser');
  await page.tap('#chooseBtn');
  await (await chooser).setFiles({buffer:image,mimeType:'image/png',name:'synthetic.png'});
  const saved=page.waitForResponse(res=>res.url()===fixture.baseUrl+'/api/upload-photo-by-token');
  await page.tap('#uploadBtn');
  assert.equal((await saved).status(),200);
  await page.waitForSelector('#msgBox.msg-success:has-text("Photo saved")');
  assert.equal(await page.isVisible('#chooseBtn'),false);
  await page.goto(url);
  await page.waitForSelector('#msgBox.msg-error');
  assert.equal(await page.isDisabled('#photoInput'),true);
  assert.equal(await page.isVisible('#empDetails'),false);
  console.log('PASS signed photo link, synthetic upload, address cleanup and consumed-link denial');
}

async function run() {
  assert.equal(process.env.VSA_TEST_MODE,'1');
  assert.ok(!process.env.DATABASE_URL && !process.env.TEST_DATABASE_URL);
  const fixture=await startIsolatedServer({port:4391,seedDb:{employees,departments:['West','East']}});
  let browser;
  try {
    browser=await chromium.launch({executablePath:process.env.CHROME_PATH});
    const page=await browser.newPage({reducedMotion:'reduce',serviceWorkers:'block'});
    page.setDefaultTimeout(10000);
    await checkInvitation(browser,fixture);
    await checkReports(page,fixture);
  } finally {
    await browser?.close();
    await fixture.stop();
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
