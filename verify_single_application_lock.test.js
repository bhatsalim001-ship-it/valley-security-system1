/**
 * Verification Suite: One-Application-Per-Person & Anti-Spam Protection
 * Covers server device/cookie/nonce/identity locks, concurrent spam race mutex,
 * mobile-oracle safety check, and real headless Chrome repeat-visit lock.
 */
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { startIsolatedServer, loginApi, TINY_PNG_DATA_URI } = require('./tests/lib/testEnv');
const { launchHeadlessChrome } = require('./tests/lib/chromeCdp');

const TEST_PORT = 3997;
const CDP_PORT = 9234;

let passed = 0;
let failed = 0;

function check(cond, label) {
  if (cond) {
    console.log(`  PASS: ${label}`);
    passed++;
  } else {
    console.error(`  FAIL: ${label}`);
    failed++;
  }
}

async function main() {
  console.log('\n=== Single-Application & Anti-Spam Verification Tests ===');

  const env = await startIsolatedServer({
    port: TEST_PORT,
    seedDb: {
      deployment_projects: [
        {
          id: 'PRJ-KU-LOCK',
          name: 'Kashmir University Campus Deployment',
          slug: 'kashmir-university',
          status: 'Active',
          data: {
            clientName: 'University of Kashmir',
            department: 'Kashmir University Campus',
            designation: 'Sanitation Worker',
            allowedDesignations: ['Sanitation Worker', 'Helper'],
            allowedDesignationsExplicit: true
          }
        }
      ]
    }
  });

  let browser = null;
  try {
    const auth = await loginApi(env.baseUrl, 'admin11@valleysecurity.in', env.passes.admin);

    // 1. First legitimate submission
    const res1 = await fetch(`${env.baseUrl}/api/public/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Riyaz Ahmad Khan',
        mobile: '9810001122',
        dob: '1994-05-10',
        guardianName: 'Bashir Ahmad Khan',
        designation: 'Sanitation Worker',
        deploymentProjectSlug: 'kashmir-university',
        clientDeviceId: 'device_token_000123456',
        submissionNonce: 'nonce_token_000123456',
        photoBase64: TINY_PNG_DATA_URI
      })
    });
    const d1 = await res1.json();
    const lockCookie = (res1.headers.get('set-cookie') || '').match(/vsa_reg_lock=([^;]+)/)?.[1];
    check(res1.status === 200 && d1.success === true && Boolean(d1.employeeId), `First application succeeded (${d1.employeeId})`);
    check(Boolean(lockCookie), 'Server issued HttpOnly vsa_reg_lock cookie');

    // 2. Duplicate nonce rejected
    const resNonce = await fetch(`${env.baseUrl}/api/public/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Someone Else',
        mobile: '9810009999',
        dob: '1990-01-01',
        submissionNonce: 'nonce_token_000123456',
        photoBase64: TINY_PNG_DATA_URI
      })
    });
    const dNonce = await resNonce.json();
    check(resNonce.status === 409 && dNonce.code === 'ALREADY_APPLIED', `Reused submissionNonce rejected 409 (${dNonce.code})`);

    // 3. Same clientDeviceId rejected with 409 + receipt
    const resDev = await fetch(`${env.baseUrl}/api/public/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Another Alias',
        mobile: '9810008888',
        dob: '1991-02-02',
        clientDeviceId: 'device_token_000123456',
        photoBase64: TINY_PNG_DATA_URI
      })
    });
    const dDev = await resDev.json();
    check(
      resDev.status === 409 && dDev.code === 'ALREADY_APPLIED' && dDev.receipt?.employeeId === d1.employeeId,
      `Same clientDeviceId rejected 409 with verified receipt (${dDev.receipt?.employeeId})`
    );

    // 4. Same signed cookie (cleared clientDeviceId) rejected 409
    const resCookie = await fetch(`${env.baseUrl}/api/public/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: `vsa_reg_lock=${lockCookie}`
      },
      body: JSON.stringify({
        name: 'Cleared Storage Alias',
        mobile: '9810007777',
        dob: '1993-03-03',
        photoBase64: TINY_PNG_DATA_URI
      })
    });
    const dCookie = await resCookie.json();
    check(resCookie.status === 409 && dCookie.code === 'ALREADY_APPLIED', 'Same HttpOnly vsa_reg_lock cookie rejected 409');

    // 5. Incognito repeat by same person (same Name + DOB, new phone) rejected 409 without PII leak
    const resNameDob = await fetch(`${env.baseUrl}/api/public/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: '  riyaz   ahmad khan ',
        mobile: '9810006666',
        dob: '1994-05-10',
        photoBase64: TINY_PNG_DATA_URI
      })
    });
    const dNameDob = await resNameDob.json();
    check(resNameDob.status === 409 && dNameDob.code === 'ALREADY_APPLIED' && !dNameDob.receipt, 'Same Name + DOB rejected 409 without leaking PII receipt');

    // 6. Incognito repeat by same person (same Name + Mobile) rejected 409
    const resNameMob = await fetch(`${env.baseUrl}/api/public/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Riyaz Ahmad Khan',
        mobile: '+91 9810001122',
        dob: '1995-09-09',
        photoBase64: TINY_PNG_DATA_URI
      })
    });
    check(resNameMob.status === 409, 'Same Name + Mobile rejected 409');

    // 7. Incognito repeat (same Mobile + DOB) rejected 409
    const resMobDob = await fetch(`${env.baseUrl}/api/public/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Riyaz A Khan',
        mobile: '9810001122',
        dob: '1994-05-10',
        photoBase64: TINY_PNG_DATA_URI
      })
    });
    check(resMobDob.status === 409, 'Same Mobile + DOB rejected 409');

    // 8. Concurrent spam burst (5 simultaneous requests for same applicant -> only 1 succeeds)
    const burst = await Promise.all(
      Array.from({ length: 5 }, (_, idx) =>
        fetch(`${env.baseUrl}/api/public/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: 'Mudasir Jan Peer',
            mobile: '9822334455',
            dob: '1996-07-08',
            clientDeviceId: 'burst_device_1234567890',
            submissionNonce: `burst_nonce_${idx}_1234567890`,
            photoBase64: TINY_PNG_DATA_URI
          })
        }).then((r) => r.status)
      )
    );
    const burstOkCount = burst.filter((s) => s === 200).length;
    const burstBlockedCount = burst.filter((s) => s === 409).length;
    check(burstOkCount === 1 && burstBlockedCount === 4, `Concurrent spam burst yielded 1 accepted and 4 blocked (got ${burst.join(',')})`);

    // 9. Single-field mobile probe with different name + different DOB still queues without oracle leak
    const resOracleSafe = await fetch(`${env.baseUrl}/api/public/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Completely Different Person',
        mobile: '9810001122',
        dob: '1988-01-01',
        photoBase64: TINY_PNG_DATA_URI
      })
    });
    check(resOracleSafe.status === 200, 'Different name & DOB sharing a phone number still queues cleanly (no mobile oracle)');

    // 10. Real Headless Chrome browser E2E lock
    browser = await launchHeadlessChrome({
      cdpPort: CDP_PORT,
      userDataDir: env.chromeUserDir,
      viewport: { width: 430, height: 900 }
    });
    const page = browser.page;

    const samplePortraitPath = path.join(env.tmpDir, 'lock_sample.png');
    await sharp({
      create: { width: 120, height: 160, channels: 3, background: { r: 60, g: 120, b: 190 } }
    }).png().toFile(samplePortraitPath);

    await page.goto(`${env.baseUrl}/register.html?project=kashmir-university`, {
      waitSelector: '#registration-form'
    });
    await page.waitForFunction(`document.querySelector('#guard-designation')?.options?.length === 2`);

    await page.fill('#guard-name', 'Fayaz Ahmad Sofi');
    await page.fill('#guard-guardian', 'Ghulam Nabi Sofi');
    await page.fill('#guard-dob', '1992-04-14');
    await page.select('#guard-blood', 'B+');
    await page.fill('#guard-mobile', '9855667788');
    await page.fill('#guard-address', 'Naseem Bagh, Srinagar');
    await page.uploadFile('#file-input-field', samplePortraitPath);
    await page.waitForSelector('#cropper-modal.active', { timeoutMs: 8000 });
    await page.waitForFunction(`document.querySelector('#cropper-modal')?.dataset.cropperReady === '1'`, { timeoutMs: 8000 });
    await page.click('#btn-save-cropped');
    await page.waitForFunction(`Boolean(base64PhotoData)`, { timeoutMs: 8000 });
    await page.click('#btn-submit-form');

    await page.waitForSelector('#view-success-panel.active', { timeoutMs: 12000 });
    const submittedId = await page.textContent('#success-receipt-id');
    const lockNote = await page.textContent('#single-submission-lock-note');
    const hasResetBtn = await page.evaluate(`Boolean(document.querySelector('button[onclick*="resetRegistrationForm"]'))`);
    check(Boolean(submittedId && submittedId.startsWith('VSA-')), `Browser submitted first application (${submittedId})`);
    check(lockNote.includes('One Application Per Person'), 'Success screen displays single-application lock banner');
    check(hasResetBtn === false, 'Repeat-submit button ("Submit Another Profile") removed from success screen');

    // Reload page -> form is immediately locked on "Application Already Submitted"
    await page.goto(`${env.baseUrl}/register.html?project=kashmir-university`, {
      waitSelector: '#view-success-panel.active'
    });
    const reloadTitle = await page.textContent('#success-panel-title');
    const formDisplay = await page.evaluate(`getComputedStyle(document.getElementById('view-form-panel')).display`);
    check(reloadTitle === 'Application Already Submitted' && formDisplay === 'none', `Reload locks repeat form (${reloadTitle}, form display=${formDisplay})`);

    // Even if user wipes localStorage, HttpOnly vsa_reg_lock cookie + backend still reject repeat submission
    await page.evaluate(`localStorage.clear();`);
    await page.goto(`${env.baseUrl}/register.html?project=kashmir-university`, {
      waitSelector: '#registration-form'
    });
    await page.fill('#guard-name', 'Fayaz Spam Retry');
    await page.fill('#guard-guardian', 'Ghulam Nabi Sofi');
    await page.fill('#guard-dob', '1990-01-01');
    await page.select('#guard-blood', 'O+');
    await page.fill('#guard-mobile', '9855667799');
    await page.fill('#guard-address', 'Srinagar');
    await page.uploadFile('#file-input-field', samplePortraitPath);
    await page.waitForSelector('#cropper-modal.active', { timeoutMs: 8000 });
    await page.waitForFunction(`document.querySelector('#cropper-modal')?.dataset.cropperReady === '1'`, { timeoutMs: 8000 });
    await page.click('#btn-save-cropped');
    await page.waitForFunction(`Boolean(base64PhotoData)`, { timeoutMs: 8000 });
    await page.click('#btn-submit-form');

    await page.waitForSelector('#view-success-panel.active', { timeoutMs: 10000 });
    const cookieRestoreId = await page.textContent('#success-receipt-id');
    check(cookieRestoreId === submittedId, `After localStorage.clear(), server cookie blocked spam and restored ${cookieRestoreId}`);

    // Verify DB contains only ONE record for Fayaz Ahmad Sofi
    const listRes = await fetch(`${env.baseUrl}/api/employees?limit=100`, { headers: auth.headers });
    const listData = await listRes.json();
    const emps = Array.isArray(listData) ? listData : (listData.employees || []);
    const fayazMatches = emps.filter((e) => (e.name || '').includes('Fayaz'));
    check(fayazMatches.length === 1, `Database contains strictly 1 application for Fayaz (count=${fayazMatches.length})`);
    check(page.runtimeErrors.length === 0, `Zero browser runtime errors (${page.runtimeErrors.length})`);
  } finally {
    if (browser) await browser.shutdown();
    await env.stop();
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
