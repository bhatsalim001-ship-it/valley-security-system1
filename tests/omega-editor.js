'use strict';
// Browser-only staff registration checks. All writes and scans stay in this fixture.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startIsolatedServer } = require('./lib/testEnv');

async function run() {
  assert.equal(process.env.VSA_TEST_MODE,'1');
  assert.ok(!process.env.DATABASE_URL && !process.env.TEST_DATABASE_URL);
  const employees = ['Jordan','Morgan','Casey','Alex'].map((first,index) => ({
    id:'VSA-943'+index,employeeCode:'VSA-943'+index,name:first+' Example',fullName:first+' Example',
    department:'Example',designation:'Guard',status:index===0?'Pending':'Inactive',
    documents:index===0?{photo:'/api/employees/default-avatar.svg'}:{}
  }));
  const [a,b,c,d] = employees;
  const fixture = await startIsolatedServer({port:4388,seedDb:{employees}});
  let browser;
  try {
    browser = await chromium.launch({executablePath:process.env.CHROME_PATH});
    const page = await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce',serviceWorkers:'block'});
    page.setDefaultTimeout(8000);
    const errors = [];
    const writes = [];
    page.on('pageerror',err => errors.push(err.message));
    page.on('dialog',dialog => dialog.dismiss());
    await page.goto(fixture.baseUrl+'/login.html');
    await page.fill('#email',fixture.users[0].email);
    await page.fill('#password',fixture.passes.superAdmin);
    await page.press('#password','Enter');
    await page.waitForSelector('#view-dashboard');
    const edit = emp => page.evaluate(id => {location.hash = 'emp-registration?mode=edit&id='+id;},emp.id);
    const ready = emp => page.waitForFunction(id =>
      document.getElementById('reg-emp-id').value===id && !!document.getElementById('reg-name').offsetWidth,emp.id);
    const submit = () => page.evaluate(() => {
      // Bypass HTML constraints to exercise the actual submit handler while edits are unavailable.
      document.getElementById('employee-registration-form').dispatchEvent(new SubmitEvent('submit',{cancelable:true}));
    });
    const held = Promise.withResolvers();
    const saved = Promise.withResolvers();
    let attempts = 0;
    await page.route('**/api/employees/*',async route => {
      const req = route.request();
      if (req.method()!=='GET') {
        writes.push({id:req.url().split('/').pop(),method:req.method(),data:req.postDataJSON()});
        await saved.promise;
        return route.fulfill({json:d});
      }
      if (req.url().endsWith('/'+b.id)) {
        attempts++;
        if (attempts===1) return route.fulfill({status:503,json:{error:'Unavailable'}});
        if (attempts===2) return route.fulfill({json:a});
      }
      if (req.url().endsWith('/'+c.id)) {
        await held.promise;
        return route.fulfill({json:c});
      }
      return route.continue();
    });
    await page.route('**/api/employees', route => {
      if (route.request().method()==='GET') return route.continue();
      writes.push({method:'POST'});
      return route.fulfill({status:400,json:{}});
    });
    await edit(a);
    await ready(a);
    await page.waitForSelector('#btn-reg-reject');
    const failed = page.waitForResponse(r => r.url().endsWith('/'+b.id) && r.status()===503);
    await edit(b);
    await (await failed).finished();
    console.log('After failed edit, retained ID',await page.inputValue('#reg-emp-id'),'reject visible',await page.isVisible('#btn-reg-reject'));
    assert.equal(await page.inputValue('#reg-emp-id'),'');
    assert.equal(await page.inputValue('#reg-name'),'');
    assert.equal(await page.locator('#reg-photo-preview img').count(),0);
    assert.equal(await page.isVisible('#btn-reg-reject'),false);
    await submit();
    await page.click('#reg-load-retry');
    await page.waitForSelector('#reg-load-retry');
    assert.equal(attempts,2);
    assert.equal(await page.inputValue('#reg-emp-id'),'');
    await page.click('#reg-load-retry');
    await ready(b);
    assert.equal(await page.inputValue('#reg-name'),b.name);
    console.log('PASS failed lookup clears pending actions, media and ID, mismatched retry blocked and valid retry ready');

    const delayed = page.waitForRequest('**/api/employees/'+c.id);
    await edit(c);
    await delayed;
    await submit();
    assert.equal(await page.isVisible('#btn-reg-save'),false);
    await edit(d);
    await ready(d);
    held.resolve();
    await page.waitForFunction(id => VSA_STATE.employeesById.get(id)?._isFullRecord,c.id);
    assert.equal(await page.inputValue('#reg-emp-id'),d.id);
    assert.equal(await page.inputValue('#reg-name'),d.name);
    assert.deepEqual(writes,[]);
    console.log('PASS late details cannot replace a subsequent edit or cause a write');

    await edit(a);
    await ready(a);
    await page.evaluate(() => {
      window.vsaConfirm = () => new Promise(resolve => {window.finishConfirm=resolve;});
    });
    await page.click('#btn-reg-reject');
    await page.waitForFunction(() => !!window.finishConfirm);
    await edit(d);
    await ready(d);
    await page.evaluate(() => window.finishConfirm(true));
    await edit(a);
    await ready(a);
    await page.evaluate(() => { window.vsaConfirm=async()=>true; });
    await page.fill('#reg-name','');
    await page.click('#btn-reg-approve');
    await edit(d);
    await ready(d);
    assert.deepEqual(writes,[]);
    await page.evaluate(() => {
      const save = window.submitEmployeePayload;
      window.submitEmployeePayload = (...args) => (window.saveFinished = save(...args));
    });
    const put = page.waitForRequest(r => r.method()==='PUT');
    await submit();
    await put;
    await submit();
    await page.click('#btn-back-to-list');
    await page.waitForSelector('#view-employees');
    await edit(b);
    await ready(b);
    saved.resolve();
    await page.evaluate(() => window.saveFinished);
    assert.equal(writes.length,1);
    assert.equal(writes[0].id,d.id);
    assert.equal(writes[0].data.name,d.name);
    assert.equal(writes[0].data.status,'Inactive');
    assert.equal(await page.inputValue('#reg-emp-id'),b.id);
    assert.equal(await page.isVisible('#reg-name'),true);
    console.log('PASS stale confirmation, invalid approval, duplicate save and late response after navigation');

    const sample = Buffer.from(await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 120;
      canvas.height = 160;
      canvas.getContext('2d').fillRect(0,0,120,160);
      return canvas.toDataURL().split(',')[1];
    }), 'base64');
    const image = {name:'sample.png',mimeType:'image/png',buffer:sample};
    const scan = Promise.withResolvers();
    await page.route('**/api/employees/scan-form',async route => {
      await scan.promise;
      await route.fulfill({json:{success:true,data:{name:'Stale Scan',photo:'data:image/png;base64,'+sample.toString('base64')}}});
    });
    const scanning = page.waitForRequest('**/api/employees/scan-form');
    await page.setInputFiles('#form-scan-file-input',image);
    await scanning;
    await edit(d);
    await ready(d);
    const scanned = page.waitForResponse('**/api/employees/scan-form');
    scan.resolve();
    await (await scanned).finished();
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.equal(await page.inputValue('#reg-name'),d.name);
    assert.equal(await page.locator('#reg-photo-preview img').count(),0);
    assert.equal(await page.isVisible('#form-scanning-overlay'),false);

    await page.evaluate(() => {
      const read = FileReader.prototype.readAsDataURL;
      FileReader.prototype.readAsDataURL = function(file) {
        FileReader.prototype.readAsDataURL = read;
        window.finishSignature = () => new Promise(resolve => {
          this.addEventListener('loadend',()=>resolve());
          read.call(this,file);
        });
      };
    });
    await page.setInputFiles('#reg-signature',image);
    await edit(b);
    await ready(b);
    await page.evaluate(()=>window.finishSignature());
    assert.equal(await page.locator('#reg-signature-preview img').count(),0);
    assert.equal(await page.getAttribute('#reg-signature','data-image-data'),null);
    await page.setInputFiles('#reg-signature',image);
    await page.waitForSelector('#reg-signature-preview img');

    await page.evaluate(() => {
      window.removePortraitBackground = src => new Promise(resolve => {window.completeBackground=()=>resolve(src);});
    });
    await page.setInputFiles('#reg-photo',image);
    await page.waitForFunction(()=>!!activeCropper?.ready);
    await page.click('#btn-save-cropped');
    await page.waitForSelector('#reg-photo-preview img');
    await page.waitForFunction(()=>!!window.completeBackground);
    await edit(d);
    await ready(d);
    await page.evaluate(()=>window.completeBackground());
    assert.equal(await page.locator('#reg-photo-preview img').count(),0);
    assert.equal(await page.getAttribute('#reg-photo','data-image-data'),null);
    console.log('PASS late form scan, file read and portrait cleanup cannot populate another employee');

    await page.evaluate(() => {location.hash='emp-registration?mode=edit';});
    await page.waitForSelector('#reg-load-status:not(:empty)');
    assert.equal(await page.isVisible('#btn-reg-save'),false);
    await submit();
    await page.evaluate(() => {location.hash='emp-registration';});
    await page.waitForSelector('#btn-reg-save');
    assert.equal(await page.inputValue('#reg-emp-id'),'');
    assert.equal(await page.inputValue('#reg-name'),'');
    assert.equal(writes.length,1);
    assert.deepEqual(errors,[]);
    console.log('PASS missing edit ID blocks create, explicit new registration opens cleanly');
  } finally {await browser?.close(); await fixture.stop();}
}
run().catch(err=>{console.error(err);process.exitCode=1;});
