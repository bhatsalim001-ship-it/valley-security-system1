'use strict';
// Headless Chromium supplies synthetic frames. Never access a physical device.
const assert=require('node:assert/strict');
const { chromium }=require('playwright');
const { startIsolatedServer }=require('./lib/testEnv');

async function run() {
  assert.equal(process.env.VSA_TEST_MODE,'1');
  assert.ok(!process.env.DATABASE_URL && !process.env.TEST_DATABASE_URL);
  const fixture=await startIsolatedServer({port:4395});
  let browser;
  try {
    browser=await chromium.launch({executablePath:process.env.CHROME_PATH,
      args:['--use-fake-device-for-media-stream']});
    const context=await browser.newContext({viewport:{width:390,height:812},
      hasTouch:true,serviceWorkers:'block',reducedMotion:'reduce'});
    await context.grantPermissions(['camera'],{origin:fixture.baseUrl});
    const page=await context.newPage();
    page.setDefaultTimeout(15000);
    await page.goto(fixture.baseUrl+'/register.html');
    const opener=page.getByRole('button',{name:'Camera Selfie / Photo'});
    const opened=async()=>{
      await page.waitForSelector('#camera-modal.active .btn-camera-cancel:focus');
      await page.waitForFunction(()=>document.querySelector('#camera-stream-video').videoWidth>0);
      await page.evaluate(()=>{window.qaTrack=document.querySelector('#camera-stream-video').srcObject.getVideoTracks()[0];});
    };
    const closed=async()=>{
      await page.waitForFunction(()=>window.qaTrack.readyState==='ended');
      assert.equal(await page.isVisible('#camera-modal'),false);
    };
    await opener.press('Enter');
    await opened();
    await page.keyboard.press('Escape');
    await closed();
    assert.ok(await opener.evaluate(el=>el===document.activeElement),'Restore focus on camera dismissal');
    await opener.press('Enter');
    await opened();
    await page.tap('.btn-camera-snap');
    await page.waitForSelector('#cropper-modal.active #btn-cancel-cropper:focus');
    await closed();
    await page.waitForSelector('#cropper-modal[data-cropper-ready="1"]');
    assert.deepEqual(await page.locator('#cropper-target-image').evaluate(img=>[img.naturalWidth,img.naturalHeight]),[480,640]);
    await page.keyboard.press('Escape');
    await page.waitForSelector('#cropper-modal',{state:'hidden'});
    assert.ok(await opener.evaluate(el=>el===document.activeElement),'Restore original focus after camera to cropper');
    console.log('PASS synthetic camera, stream teardown, portrait crop, Escape and focus return');
  } finally {
    await browser?.close();
    await fixture.stop();
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
