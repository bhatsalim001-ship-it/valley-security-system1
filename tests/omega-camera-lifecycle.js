'use strict';
// Only use generated canvas frames. No permissions, real camera or upload.
const assert = require('node:assert/strict');
const { launchOmegaBrowser } = require('./lib/omegaBrowser');
const { startIsolatedServer } = require('./lib/testEnv');

async function run() {
  assert.equal(process.env.VSA_TEST_MODE, '1');
  assert.ok(!process.env.DATABASE_URL && !process.env.TEST_DATABASE_URL);
  const fixture = await startIsolatedServer({ port: 4526 });
  let browser;
  try {
    browser = await launchOmegaBrowser();
    const page = await browser.newPage({ viewport: { width: 390, height: 812 }, serviceWorkers: 'block' });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.name));
    await page.addInitScript(() => {
      const requests = window.cameraRequests = [];
      const fake = {
        getUserMedia: () => new Promise((resolve, reject) => {
          requests.push({
            deny() { reject(new DOMException('Test denial', 'NotAllowedError')); },
            supply() {
              const source = document.createElement('canvas');
              source.width = 640;
              source.height = 480;
              const ctx = source.getContext('2d');
              const stream = source.captureStream(10);
              this.track = stream.getVideoTracks()[0];
              const frame = () => {
                if (this.track.readyState === 'ended') return;
                ctx.fillStyle = '#23567a';
                ctx.fillRect(0, 0, source.width, source.height);
                requestAnimationFrame(frame);
              };
              frame();
              resolve(stream);
            }
          });
        })
      };
      Object.defineProperty(navigator, 'mediaDevices', { value: fake });
    });
    await page.goto(fixture.baseUrl + '/register.html');
    const opener = page.getByRole('button', { name: 'Camera Selfie / Photo' });
    const supply = async index => {
      await page.waitForFunction(i => !!window.cameraRequests[i], index);
      await page.evaluate(i => window.cameraRequests[i].supply(), index);
    };
    const open = async index => {
      await opener.press('Enter');
      await supply(index);
      await page.waitForSelector('#camera-modal.active .btn-camera-cancel:focus');
      await page.waitForFunction(() => document.querySelector('#camera-stream-video').readyState >= 2);
    };
    const released = async () => {
      assert.equal(await page.isVisible('#camera-modal'), false, 'A late stream must not reopen the camera');
      assert.ok(await page.evaluate(() => !document.querySelector('#camera-stream-video').srcObject &&
        window.cameraRequests.every(req => !req.track || req.track.readyState === 'ended')));
    };
    await open(0);
    await page.click('#btn-flip-camera');
    await page.click('.btn-camera-cancel');
    await supply(1);
    await released();
    await open(2);
    await page.click('#btn-flip-camera');
    await page.evaluate(() => window.cameraRequests[3].deny());
    await page.waitForSelector('#camera-modal', { state:'hidden' });
    await released();
    const notice = page.locator('#toast-container .toast-message');
    assert.equal(await notice.count(), 1);
    assert.match(await notice.innerText(), /permissions/i);
    await page.click('.toast-close');
    console.log('PASS late lens change discarded, denied camera closed and tracks released');

    await open(4);
    await page.click('.btn-camera-snap');
    await page.waitForSelector('#cropper-modal[data-cropper-ready="1"]');
    await released();
    assert.deepEqual(await page.locator('#cropper-target-image').evaluate(img => [img.naturalWidth, img.naturalHeight]), [480, 640]);
    await page.keyboard.press('Escape');
    await page.waitForSelector('#cropper-modal', { state:'hidden' });
    assert.ok(await opener.evaluate(el => el === document.activeElement));
    await open(5);
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await released();
    assert.deepEqual(errors, []);
    console.log('PASS portrait crop, keyboard focus and page exit release with synthetic video');
  } finally {
    await browser?.close();
    await fixture.stop();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
