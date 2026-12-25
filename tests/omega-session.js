'use strict';
// Optional Playwright check. Use the safe runner and a local browser with synthetic fixtures.
const assert = require('node:assert/strict');
const { chromium, firefox, webkit } = require('playwright');
const { startIsolatedServer, loginApi } = require('./lib/testEnv');

async function testSessions() {
  assert.equal(process.env.VSA_TEST_MODE,'1');
  assert.ok(!process.env.DATABASE_URL && !process.env.TEST_DATABASE_URL);
  const fixture = await startIsolatedServer({ port:4474, seedDb:{employees:[
    {id:'VSA-9988',name:'Synthetic Staff',status:'Active',documents:{}}
  ]}});
  const {baseUrl, users, passes} = fixture;
  let browser;
  try {
    const engine = process.env.OMEGA_BROWSER || 'chromium';
    browser = await ({chromium,firefox,webkit})[engine].launch(engine==='chromium' ? {executablePath:process.env.CHROME_PATH} : {});
    const context = await browser.newContext({ serviceWorkers:'block' });
    context.setDefaultTimeout(8000);
    const errors = [];
    context.on('page', page=>page.on('pageerror', err => errors.push(err.name)));
    const page = await context.newPage();
    const form = '#login-form [type=submit]';
    let meCalls=0;
    page.on('request', req => { if (req.url()===baseUrl+'/api/me') meCalls++; });
    async function signIn(target, index=0, password=passes.superAdmin) {
      await target.fill('#email', users[index].email);
      await target.fill('#password',password);
      await target.click(form);
      await target.waitForSelector('#view-dashboard');
      await target.waitForFunction(role=>document.querySelector('.user-role')?.textContent===role,users[index].role);
    }
    async function checkLogin(target) {
      await target.waitForURL(baseUrl+'/login.html');
      await target.waitForSelector(form);
      assert.equal(await target.inputValue('#password'),'');
      assert.equal(await target.locator('#view-dashboard').count(),0);
    }
    const checkStorage = async target => {
      const clean = await target.evaluate(()=>[sessionStorage,localStorage].every(store =>
        ['currentUser','vsa_user','vsa_gemini_api_key','vsa_last_employees_cache','vsa_staff_notice'].every(key=>store.getItem(key)===null)));
      assert.ok(clean, 'An old identity or private cache was retained in browser storage');
      assert.equal(await target.evaluate(()=>localStorage.getItem('vsa-theme')),'dark');
      assert.equal(await target.evaluate(()=>localStorage.getItem('other-site-preference')),'preserved');
    };
    const plantOldState = target => target.evaluate(()=>{
      localStorage.setItem('vsa-theme','dark');
      localStorage.setItem('other-site-preference','preserved');
      sessionStorage.setItem('currentUser','legacy');
      for (const k of ['vsa_user','vsa_gemini_api_key','vsa_last_employees_cache']) localStorage.setItem(k,'legacy');
    });

    const logout = async () => {
      await page.click('.logout-btn');
      await page.click('#vsa-dialog-confirm');
    };
    await page.goto(baseUrl+'/login.html');
    await plantOldState(page);
    let loginRequests = 0;
    page.on('request', req => { if (req.url()===baseUrl+'/api/login') loginRequests++; });
    await page.route('**/api/login', route => route.fulfill({status:200,json:{success:false}}), {times:1});
    await page.fill('#email',users[0].email);
    await page.fill('#password',passes.superAdmin);
    await page.evaluate(() => {
      const f = document.querySelector('#login-form');
      f.requestSubmit();
      f.requestSubmit();
    });
    await page.waitForSelector('#error-msg:visible');
    assert.equal(loginRequests,1);
    assert.equal(await page.isDisabled(form),false);
    await signIn(page);
    await checkStorage(page);
    assert.equal(meCalls,1,'Only one identity request needed at startup');
    console.log('PASS duplicate sign-in suppression, malformed response retry, one session lookup and no persisted staff identity');

    // Same-account session outside this browser context verifies account-wide revocation.
    const anotherDevice = await loginApi(baseUrl,users[0].email,passes.superAdmin);
    const otherTab = await context.newPage();
    await otherTab.goto(baseUrl+'/index.html');
    await otherTab.waitForSelector('#view-dashboard');
    await page.bringToFront();
    await page.click('.logout-btn');
    await page.click('#vsa-dialog-cancel');
    assert.equal(await page.isVisible('#view-dashboard'),true);
    await page.route('**/api/logout', route => route.abort('failed'),{times:1});
    await logout();
    await page.getByText(/Sign-out could not be confirmed/).waitFor();
    assert.equal(await page.isDisabled('.logout-btn'),false);
    assert.equal((await context.request.get(baseUrl+'/api/me')).status(),200);
    await plantOldState(page);
    await logout();
    await checkLogin(page);
    await checkLogin(otherTab);
    await checkStorage(page);
    assert.equal((await context.request.get(baseUrl+'/api/me')).status(),401);
    assert.equal((await fetch(baseUrl+'/api/me',{headers:anotherDevice.headers})).status,401);
    assert.match(await page.textContent('#success-msg'),/signed out/);
    await otherTab.close();
    console.log('PASS cancelled logout, interrupted logout retry, other tab exit and account-wide revocation');

    await page.route('**/api/me', route => route.fulfill({status:503,json:{success:false}}),{times:1});
    await signInFormOnly(page);
    await page.getByRole('button',{name:/check your session/}).click();
    await page.waitForFunction(() => window.VSA_STATE?.currentUser?.canonicalRole==='SUPER_ADMIN');
    assert.equal(await page.isVisible('#view-dashboard'),true);
    console.log('PASS a transient session startup failure retries without re-entering credentials');

    await page.click('[data-view=employees]');
    await page.waitForSelector('.directory-card');
    await plantOldState(page);
    await context.clearCookies();
    await page.evaluate(()=>fetch('/api/notifications').then(()=>{})).catch(error=>{
      if (!/navigation|destroyed|closed/i.test(error.message)) throw error;
    });
    await checkLogin(page);
    await checkStorage(page);
    assert.match(await page.textContent('#error-msg'),/expired/);
    await page.goBack();
    await page.waitForSelector(form);
    assert.equal(await page.locator('#view-employees').count(),0);
    console.log('PASS expiry from a protected request removes private state and history cannot restore employees');

    await signIn(page,4,passes.viewer);
    assert.equal(await page.isVisible('#btn-add-employee'),false);
    assert.equal(await page.evaluate(()=>fetch('/api/users').then(r=>r.status)),403);
    assert.equal(await page.isVisible('#view-dashboard'),true);
    assert.equal(await page.evaluate(()=>fetch('/api/verify-card?id=missing').then(r=>r.status)),401);
    assert.equal(await page.isVisible('#view-dashboard'),true);
    const replacement = await context.newPage();
    await replacement.goto(baseUrl+'/login.html');
    await signIn(replacement);
    await checkLogin(page);
    assert.match(await page.textContent('#error-msg'),/changed/);
    await replacement.close();
    console.log('PASS viewer access, role and public QR denials, account replacement in another tab');

    await page.addInitScript(() => {
      for (const name of ['localStorage','sessionStorage','BroadcastChannel']) {
        Object.defineProperty(window,name,{get(){ throw new DOMException('Unavailable','SecurityError'); }});
      }
    });
    await page.goto(baseUrl+'/login.html');
    await signIn(page);
    await logout();
    await checkLogin(page);
    assert.deepEqual(errors,[]);
    console.log('PASS cookie login and logout when web storage and cross-tab messaging are unavailable');

    async function signInFormOnly(target) {
      await target.fill('#email',users[0].email);
      await target.fill('#password',passes.superAdmin);
      await target.click(form);
    }
  } finally {
    await browser?.close();
    await fixture.stop();
  }
}
testSessions().catch(err=>{console.error(err);process.exitCode=1;});
