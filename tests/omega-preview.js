'use strict';
// Exercise real selection and export handlers. Keep print requests and generated files in memory.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startIsolatedServer } = require('./lib/testEnv');

const employees = ['Avery','Robin','Jordan','Morgan'].map((first,i) => ({
  id:'VSA-928'+i, employeeCode:'VSA-928'+i, name:first+' Example', fullName:first+' Example',
  department:'Example', designation:'Guard', status:'Active', documents:{}
}));
const [a,b,c,d] = employees;

async function exercise(browser, fixture, kind) {
  const card = kind === 'id';
  const stage = card ? '#printable-id-single' : '#printable-letterhead';
  const print = card ? '#btn-print-id-card' : '#btn-print-employee-record';
  const page = await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce',serviceWorkers:'block'});
  page.setDefaultTimeout(8500);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', dialog => dialog.dismiss());
  try {
    await page.goto(fixture.baseUrl+'/login.html');
    await page.fill('#email',fixture.users[0].email);
    await page.fill('#password',fixture.passes.superAdmin);
    await page.press('#password','Enter');
    await page.waitForSelector('#view-dashboard');
    await page.evaluate(() => {
      window.exportsSeen = [];
      window.print = () => window.exportsSeen.push('print');
      HTMLAnchorElement.prototype.click = function () { window.exportsSeen.push(this.download); };
    });
    const choose = emp => page.click('#'+kind+'-employees-list-box [data-id="'+emp.id+'"] .id-checklist-item-info');
    const ready = emp => page.waitForFunction(([stage,name]) =>
      document.querySelector(stage).innerText.toLowerCase().includes(name.toLowerCase()), [stage,emp.name]);
    let pdfRequests = 0;
    if (card) {
      await page.route('**/api/cards/export-pdf', route => {
        pdfRequests++;
        return route.fulfill({status:503,json:{error:'Unexpected PDF request'}});
      });
    } else {
      const placeholder = '/api/employees/default-avatar.svg';
      await page.route('**/api/employees/'+a.id, route =>
        route.fulfill({json:{...a,documents:{photo:placeholder,signature:placeholder}}}));
    }
    let attempts = 0;
    await page.route('**/api/employees/'+b.id, route => {
      attempts++;
      if (attempts === 1) return route.fulfill({status:503,json:{error:'Synthetic outage'}});
      if (attempts === 2) return route.fulfill({json:a});
      return route.continue();
    });
    await page.click('[data-view='+(card?'id-cards':'emp-record')+']');
    await choose(a);
    await ready(a);
    if (!card) assert.equal(await page.locator('#rec-photo[src], #rec-signature-img[src]').count(),2);
    const failed = page.waitForResponse(r => r.url().endsWith('/'+b.id) && r.status()===503);
    await choose(b);
    await (await failed).finished();
    await page.click(print);
    if (card) {
      await page.evaluate(() => downloadIdCardImage());
      await page.evaluate(() => downloadSingleCardPdf());
      assert.equal(pdfRequests,0);
    }
    const before = await page.evaluate(() => window.exportsSeen);
    console.log(kind, 'after failed change, prior employee visible',/avery/i.test(await page.innerText(stage)), 'exports',before);
    assert.deepEqual(before,[]);
    assert.doesNotMatch(await page.innerText(stage), /avery|VSA-9280/i);
    if (!card) assert.equal(await page.locator('#rec-photo[src], #rec-signature-img[src]').count(),0);
    const retry = '#'+kind+'-preview-retry';
    await page.click(retry);
    await page.waitForFunction(id => !document.querySelector(id).hidden, retry);
    assert.equal(attempts,2);
    assert.doesNotMatch(await page.innerText(stage),/avery|robin/i);
    await page.click(retry);
    await ready(b);
    await page.click(print);
    await page.waitForFunction(()=>window.exportsSeen.includes('print'));
    assert.deepEqual(await page.evaluate(() => window.exportsSeen),['print']);
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));

    const held = Promise.withResolvers();
    const started = page.waitForRequest('**/api/employees/'+c.id);
    await page.route('**/api/employees/'+c.id, async route => {
      await held.promise;
      await route.continue();
    });
    await choose(c);
    await started;
    assert.doesNotMatch(await page.innerText(stage),/robin|VSA-9281/i);
    await page.click(print);
    await choose(d);
    await ready(d);
    held.resolve();
    await page.waitForFunction(id => VSA_STATE.employeesById.get(id)?._isFullRecord,c.id);
    assert.doesNotMatch(await page.innerText(stage),/jordan|VSA-9282/i);
    assert.equal(await page.getAttribute(stage,'data-print-employee'),d.id);
    assert.deepEqual(await page.evaluate(() => window.exportsSeen),['print']);
    if (card) {
      await page.evaluate(() => {
        window.html2canvas = () => new Promise(resolve => {
          window.finishCapture = () => resolve(document.createElement('canvas'));
        });
        window.capture = downloadIdCardImage();
      });
      await page.waitForFunction(() => typeof window.finishCapture === 'function');
      await choose(a);
      await ready(a);
      await page.evaluate(async () => { window.finishCapture(); await window.capture; });
      assert.deepEqual(await page.evaluate(() => window.exportsSeen),['print']);
      await page.evaluate(async () => {
        window.html2canvas = async () => document.createElement('canvas');
        await downloadIdCardImage();
      });
      assert.deepEqual(await page.evaluate(() => window.exportsSeen),['print','VSA_ID_Card_'+a.id+'.png']);

      const endpoint = '**/api/cards/export-pdf';
      await page.unroute(endpoint);
      const releasePdf = Promise.withResolvers();
      await page.route(endpoint, async route => {
        await releasePdf.promise;
        await route.continue();
      }, {times:1});
      const sent = page.waitForRequest(endpoint);
      await page.click('#btn-download-id-pdf');
      const body = (await sent).postDataJSON();
      assert.equal(body.employeeId,a.id);
      assert.equal(Object.hasOwn(body,'employee'),false);
      await choose(d);
      await ready(d);
      releasePdf.resolve();
      await page.waitForSelector('#btn-download-id-pdf:enabled');
      assert.deepEqual(await page.evaluate(()=>window.exportsSeen),['print','VSA_ID_Card_'+a.id+'.png']);
      await page.click('#btn-download-id-pdf');
      await page.waitForFunction(()=>window.exportsSeen.length===3);
      const filename = await page.evaluate(()=>window.exportsSeen.at(-1));
      assert.ok(filename.startsWith(d.id+'_') && filename.endsWith('.pdf'));
      console.log('PASS switched PDF cancelled and current server PDF downloaded with an ID-only employee reference');
    }
    await page.fill('#'+kind+'-search-employee','no-such-employee');
    assert.equal(await page.inputValue('#'+kind+'-select-employee'),'');
    assert.equal(await page.getAttribute(stage,'data-print-employee'),null);
    assert.doesNotMatch(await page.innerText(stage),/avery|morgan/i);
    assert.deepEqual(errors,[]);
    console.log('PASS',kind,'failed and mismatched responses, retry, late arrival, export and filter');
  } finally { await page.close(); }
}

async function run() {
  assert.equal(process.env.VSA_TEST_MODE,'1');
  assert.ok(!process.env.DATABASE_URL && !process.env.TEST_DATABASE_URL);
  const fixture = await startIsolatedServer({port:4387,seedDb:{employees}});
  let browser;
  try {
    browser = await chromium.launch({executablePath:process.env.CHROME_PATH});
    const results = await Promise.allSettled(['rec','id'].map(kind=>exercise(browser,fixture,kind)));
    for (const result of results) if (result.status==='rejected') throw result.reason;
  } finally { await browser?.close(); await fixture.stop(); }
}
run().catch(e => {console.error(e); process.exitCode=1;});
