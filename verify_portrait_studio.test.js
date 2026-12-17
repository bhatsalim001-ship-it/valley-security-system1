/**
 * Verification Suite: AI Portrait Background Removal (White) & Quality Enhancement
 * Covers unit checks on public/portrait-studio.js + live headless Chrome E2E on
 * /register.html (project link) and /upload-photo.html (token link) + sharp pixel audit.
 */
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const studio = require('./public/portrait-studio');
const { startIsolatedServer, loginApi } = require('./tests/lib/testEnv');
const { launchHeadlessChrome } = require('./tests/lib/chromeCdp');

const TEST_PORT = 3995;
const CDP_PORT = 9233;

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

async function createSyntheticDarkRoomPortraitPng(outPath) {
  const width = 240;
  const height = 320;
  const raw = Buffer.alloc(width * height * 3);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 3;
      const dxHead = (x - 120) / 48;
      const dyHead = (y - 115) / 62;
      const dxShoulders = (x - 120) / 86;
      const dyShoulders = (y - 265) / 95;
      const inHead = dxHead * dxHead + dyHead * dyHead <= 1;
      const inShoulders = y >= 170 && dxShoulders * dxShoulders + dyShoulders * dyShoulders <= 1;

      if (inHead) {
        // Dimly lit face with high-contrast eye/brow features so Laplacian & exposure respond
        const isEye = (y >= 95 && y <= 106) && ((x >= 96 && x <= 108) || (x >= 132 && x <= 144));
        const base = isEye ? 26 : 64 + ((x + y) % 7);
        raw[idx] = Math.min(255, base + 12);
        raw[idx + 1] = Math.min(255, base + 4);
        raw[idx + 2] = Math.max(0, base - 2);
      } else if (inShoulders) {
        // Dark navy uniform with subtle stripes
        const stripe = (x % 12 < 6) ? 38 : 48;
        raw[idx] = stripe;
        raw[idx + 1] = stripe + 8;
        raw[idx + 2] = stripe + 22;
      } else {
        // Colored room wall background (teal/blue)
        raw[idx] = 28;
        raw[idx + 1] = 104;
        raw[idx + 2] = 178;
      }
    }
  }

  await sharp(raw, { raw: { width, height, channels: 3 } }).png().toFile(outPath);
  return { width, height, centerBaselineLum: 66 };
}

function meanPixelRgb(raw, width, x, y) {
  const idx = (y * width + x) * 3;
  return { r: raw[idx], g: raw[idx + 1], b: raw[idx + 2] };
}

function luma(rgb) {
  return 0.299 * rgb.r + 0.587 * rgb.g + 0.114 * rgb.b;
}

async function main() {
  console.log('\n=== Portrait Studio AI White BG + Quality Enhancement Tests ===');

  // 1. Unit tests on public/portrait-studio.js
  const w = 100;
  const h = 120;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const inCenter = x >= 25 && x <= 75 && y >= 20 && y <= 105;
      rgba[idx] = inCenter ? 62 : 25;
      rgba[idx + 1] = inCenter ? 54 : 110;
      rgba[idx + 2] = inCenter ? 50 : 195;
      rgba[idx + 3] = 255;
    }
  }

  const mask = studio.computeFloodFillMask(rgba, w, h, 55);
  check(mask[0] === 0 && mask[w - 1] === 0, 'Flood-fill marks colored room corners as background (0)');
  check(mask[60 * w + 50] === 255, 'Flood-fill preserves center portrait subject as foreground (255)');

  const centerBeforeLum = luma({ r: rgba[(60 * w + 50) * 4], g: rgba[(60 * w + 50) * 4 + 1], b: rgba[(60 * w + 50) * 4 + 2] });
  const enhanced = studio.enhanceForegroundPortrait(rgba, mask, w, h);
  const centerAfterLum = luma({ r: rgba[(60 * w + 50) * 4], g: rgba[(60 * w + 50) * 4 + 1], b: rgba[(60 * w + 50) * 4 + 2] });
  check(enhanced && centerAfterLum > centerBeforeLum + 20, `Dark portrait foreground brightened cleanly (${centerBeforeLum.toFixed(1)} -> ${centerAfterLum.toFixed(1)})`);

  studio.compositeOnWhite(rgba, mask, w * h);
  check(rgba[0] === 255 && rgba[1] === 255 && rgba[2] === 255, 'Background pixels composited to pure white #FFFFFF');

  // Uniform white/beige safety guard test
  const uniformRgba = new Uint8ClampedArray(80 * 80 * 4);
  for (let i = 0; i < uniformRgba.length; i += 4) {
    uniformRgba[i] = 240;
    uniformRgba[i + 1] = 240;
    uniformRgba[i + 2] = 240;
    uniformRgba[i + 3] = 255;
  }
  const safeMask = studio.computeFloodFillMask(uniformRgba, 80, 80, 55);
  check(safeMask[40 * 80 + 40] === 255, 'Flood-fill safety guard aborts before erasing >82% uniform subject');

  // 2. Live server + headless Chrome E2E verification
  const LEGACY_RED_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const env = await startIsolatedServer({
    port: TEST_PORT,
    seedDb: {
      employees: [
        {
          id: 'VSA-9000',
          name: 'Legacy Red Placeholder Guard',
          fatherName: 'Ali Mohammad',
          mobile: '9800009000',
          dob: '1992-04-12',
          gender: 'Male',
          bloodGroup: 'B+',
          department: 'Kashmir University',
          designation: 'Helper',
          status: 'Pending',
          submittedVia: 'public_register',
          photoStatus: 'Available',
          secureToken: 'tok-red-9000',
          documents: { photo: '/api/employees/VSA-9000/photo' }
        },
        {
          id: 'VSA-9001',
          name: 'Existing Token Guard',
          fatherName: 'Abdul Samad',
          mobile: '9800009001',
          dob: '1991-03-15',
          gender: 'Male',
          bloodGroup: 'O+',
          department: 'Kashmir University',
          designation: 'Helper',
          status: 'Active',
          secureToken: 'tok-upload-9001',
          documents: { photo: '' }
        }
      ],
      deployment_projects: [
        {
          id: 'PRJ-KU-PHOTO',
          name: 'Kashmir University Sanitation & Helper Squad',
          slug: 'kashmir-university-photo-test',
          status: 'Active',
          data: {
            clientName: 'University of Kashmir',
            department: 'Kashmir University Campus',
            designation: 'Sanitation Worker',
            allowedDesignations: ['Sanitation Worker', 'Helper'],
            allowedDesignationsExplicit: true,
            targetGuards: 25
          }
        }
      ]
    },
    seedPhotos: {
      'VSA-9000': { photo: LEGACY_RED_PNG, signature: '' }
    }
  });

  let browser = null;
  try {
    const portraitFile = path.join(env.tmpDir, 'dark_room_portrait.png');
    await createSyntheticDarkRoomPortraitPng(portraitFile);

    const auth = await loginApi(env.baseUrl, 'admin11@valleysecurity.in', env.passes.admin);

    // A web-server restart must never mutate records. Old placeholders need operator review.
    const scrubbedEmpRes = await fetch(`${env.baseUrl}/api/employees/VSA-9000`, { headers: auth.headers });
    const scrubbedEmp = await scrubbedEmpRes.json();
    check(
      scrubbedEmp.photoStatus === 'Available' && !!scrubbedEmp.documents?.photo,
      `Startup preserved legacy 1x1 red placeholder PNG on VSA-9000 (photoStatus=${scrubbedEmp.photoStatus})`
    );
    const scrubbedPhotoRes = await fetch(`${env.baseUrl}/api/employees/VSA-9000/photo?token=tok-red-9000`);
    const scrubbedCt = scrubbedPhotoRes.headers.get('content-type') || '';
    check(scrubbedPhotoRes.status === 401 && scrubbedCt.includes('json'), 'Pending portrait denied to public QR');

    // 2.0b Direct API call without photo must NEVER write 1x1 red PNG
    const noPhotoApiRes = await fetch(`${env.baseUrl}/api/public/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'No Photo Api Candidate',
        mobile: '9800009099',
        dob: '1994-01-05',
        guardianName: 'Abdul Karim',
        designation: 'Helper',
        deploymentProjectSlug: 'kashmir-university-photo-test'
      })
    });
    const noPhotoApiJson = await noPhotoApiRes.json();
    const noPhotoEmpRes = await fetch(`${env.baseUrl}/api/employees/${noPhotoApiJson.employeeId}`, { headers: auth.headers });
    const noPhotoEmp = await noPhotoEmpRes.json();
    check(
      noPhotoApiRes.status === 200 && noPhotoEmp.photoStatus === 'Missing' && !noPhotoEmp.documents?.photo,
      `API register without photo records photoStatus=Missing & empty documents.photo (not 1x1 red PNG)`
    );

    // Launch real Chrome in compact mobile phone viewport (360x667)
    browser = await launchHeadlessChrome({
      cdpPort: CDP_PORT,
      userDataDir: env.chromeUserDir,
      viewport: { width: 360, height: 667 }
    });
    const page = browser.page;

    // 2A. Test /register.html?project=kashmir-university-photo-test on 360x667 mobile
    await page.goto(`${env.baseUrl}/register.html?project=kashmir-university-photo-test`, {
      waitSelector: '#registration-form'
    });
    await page.waitForFunction(`document.querySelector('#guard-designation')?.options?.length === 2`);

    await page.fill('#guard-name', 'Suhail Ahmad Lone');
    await page.fill('#guard-guardian', 'Ghulam Nabi Lone');
    await page.fill('#guard-dob', '1993-06-12');
    await page.select('#guard-blood', 'A+');
    await page.fill('#guard-mobile', '9812345690');
    await page.fill('#guard-address', 'Hazratbal, Srinagar');

    // Verify submit without photo is blocked on register.html
    await page.click('#btn-submit-form');
    await new Promise((r) => setTimeout(r, 250));
    const stillOnForm = await page.evaluate(`!document.getElementById('view-success-panel').classList.contains('active')`);
    check(stillOnForm, 'register.html blocks submission when no portrait photograph is attached');

    await page.uploadFile('#file-input-field', portraitFile);
    await page.waitForSelector('#cropper-modal.active', { timeoutMs: 8000 });
    await page.waitForFunction(`document.querySelector('#cropper-modal')?.dataset.cropperReady === '1'`, { timeoutMs: 8000 });

    const saveVisibility = await page.evaluate(`(() => {
      const r = document.querySelector('#btn-save-cropped').getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, winH: window.innerHeight, visible: r.top >= 0 && r.bottom <= window.innerHeight };
    })()`);
    check(
      saveVisibility.visible,
      `Mobile 360x667 Crop & Save Photo button stays visible in viewport (top=${Math.round(saveVisibility.top)}, bottom=${Math.round(saveVisibility.bottom)} <= ${saveVisibility.winH})`
    );

    await page.click('#btn-save-cropped');

    // Wait for VSAPortraitStudio completion on the badge & preview
    try {
      await page.waitForFunction(`(() => {
        const txt = document.querySelector('#photo-quality-badge-text')?.textContent || '';
        return txt.includes('AI White BG & Enhanced');
      })()`, { timeoutMs: 15000 });
    } catch (waitErr) {
      const diag = await page.evaluate(`({
        badgeText: document.querySelector('#photo-quality-badge-text')?.textContent,
        badgeClass: document.querySelector('#photo-quality-badge')?.className,
        cropperActive: document.querySelector('#cropper-modal')?.className,
        hasCropperGlobal: typeof window.Cropper,
        hasStudio: typeof window.VSAPortraitStudio,
        hasSelfieSeg: typeof window.SelfieSegmentation,
        previewSrcPrefix: (document.querySelector('#photo-preview-img')?.src || '').slice(0, 40)
      })`);
      console.error('CHROME DIAG:', diag, 'runtimeErrors:', page.runtimeErrors, 'consoleErrors:', page.consoleErrors);
      throw waitErr;
    }

    const regLastResult = await page.evaluate(`window.VSAPortraitStudio && window.VSAPortraitStudio.lastResult`);
    const regBadge = await page.textContent('#photo-quality-badge-text');
    console.log('    register.html AI result:', regLastResult, 'badge:', regBadge);
    check(regBadge.includes('AI White BG & Enhanced'), `register.html AI badge confirmed (${regBadge})`);

    await page.click('#btn-submit-form');
    await page.waitForSelector('#view-success-panel.active', { timeoutMs: 10000 });
    const regEmpId = await page.textContent('#success-receipt-id');
    check(Boolean(regEmpId && regEmpId.startsWith('VSA-')), `register.html submitted candidate ID=${regEmpId}`);

    // Fetch saved candidate record + stored photo from server
    const empRes = await fetch(`${env.baseUrl}/api/employees/${regEmpId}`, { headers: auth.headers });
    const empJson = await empRes.json();
    const photoUrl = empJson.documents?.photo || empJson.photo;
    check(Boolean(photoUrl), `Registered candidate has photo URL (${photoUrl})`);

    const storedPhotoRes = await fetch(env.baseUrl+photoUrl,{headers:auth.headers});
    check(storedPhotoRes.status === 200, 'Server serves stored portrait HTTP 200');
    const storedBuf = Buffer.from(await storedPhotoRes.arrayBuffer());
    const { data: storedRaw, info: storedMeta } = await sharp(storedBuf).removeAlpha().raw().toBuffer({ resolveWithObject: true });

    check(storedMeta.width === 300 && storedMeta.height === 400, `Stored registration portrait resized to 300x400 (got ${storedMeta.width}x${storedMeta.height})`);
    const cornerTL = meanPixelRgb(storedRaw, storedMeta.width, 4, 4);
    const cornerTR = meanPixelRgb(storedRaw, storedMeta.width, storedMeta.width - 5, 4);
    const centerPx = meanPixelRgb(storedRaw, storedMeta.width, Math.round(storedMeta.width / 2), Math.round(storedMeta.height * 0.42));
    const headPx = meanPixelRgb(storedRaw, storedMeta.width, Math.round(storedMeta.width / 2), Math.round(storedMeta.height * 0.35));
    const chestPx = meanPixelRgb(storedRaw, storedMeta.width, Math.round(storedMeta.width / 2), Math.round(storedMeta.height * 0.85));
    console.log('    stored pixels:', { cornerTL, cornerTR, headPx, centerPx, chestPx });
    check(cornerTL.r >= 235 && cornerTL.g >= 235 && cornerTL.b >= 235, `Stored registration top-left corner is white (${cornerTL.r},${cornerTL.g},${cornerTL.b})`);
    check(cornerTR.r >= 235 && cornerTR.g >= 235 && cornerTR.b >= 235, `Stored registration top-right corner is white (${cornerTR.r},${cornerTR.g},${cornerTR.b})`);
    check(luma(centerPx) > 76 && luma(centerPx) < 230, `Stored registration portrait center subject preserved & enhanced (luma=${luma(centerPx).toFixed(1)} vs dark baseline ~66)`);

    // 2A-bis: Verify Cropper fallback when activeCropper/window.Cropper is unavailable (CDN offline simulation)
    await page.evaluate(`localStorage.clear(); window.__origCropper = window.Cropper; window.Cropper = undefined;`);
    await page.goto(`${env.baseUrl}/register.html?project=kashmir-university-photo-test`, { waitSelector: '#registration-form' });
    await page.evaluate(`window.Cropper = undefined;`);
    await page.uploadFile('#file-input-field', portraitFile);
    await page.waitForSelector('#cropper-modal.active', { timeoutMs: 8000 });
    await page.click('#btn-save-cropped');
    await page.waitForFunction(`Boolean(base64PhotoData && base64PhotoData.startsWith('data:image/jpeg'))`, { timeoutMs: 12000 });
    check(true, 'Cover-crop fallback succeeds even when Cropper CDN is unavailable');

    // Use a real invitation issued by authorized staff.
    const inviteRes = await fetch(env.baseUrl+'/api/employees/VSA-9001/photo-invitation',{method:'POST',headers:auth.headers});
    const invitation = await inviteRes.json();
    check(inviteRes.status===200 && !!invitation.url,'Staff issued a photo invitation');
    await page.goto(invitation.url, {
      waitSelector: '#uploadBtn'
    });
    await page.waitForFunction(`!document.getElementById('photoInput').disabled`,{timeoutMs:5000});
    await page.uploadFile('#photoInput', portraitFile);
    await page.waitForFunction(`(() => {
      const btn = document.querySelector('#uploadBtn');
      const msg = document.querySelector('#msgBox')?.textContent || '';
      return btn && !btn.disabled && msg.includes('white') && msg.includes('enhanced');
    })()`, { timeoutMs: 12000 });
    const tokLastResult = await page.evaluate(`window.VSAPortraitStudio && window.VSAPortraitStudio.lastResult`);
    console.log('    upload-photo.html AI result:', tokLastResult);

    await page.click('#uploadBtn');
    await page.waitForFunction(`(document.querySelector('#msgBox')?.textContent || '').includes('saved successfully')`, { timeoutMs: 10000 });

    const tokPhotoRes = await fetch(`${env.baseUrl}/api/employees/VSA-9001/photo?token=tok-upload-9001`);
    check(tokPhotoRes.status === 200, 'Token photo upload persisted and served HTTP 200');
    const tokBuf = Buffer.from(await tokPhotoRes.arrayBuffer());
    const { data: tokRaw, info: tokMeta } = await sharp(tokBuf).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const tokCorner = meanPixelRgb(tokRaw, tokMeta.width, 4, 4);
    const tokCenter = meanPixelRgb(tokRaw, tokMeta.width, Math.round(tokMeta.width / 2), Math.round(tokMeta.height * 0.42));
    check(tokCorner.r >= 235 && tokCorner.g >= 235 && tokCorner.b >= 235, `upload-photo.html background turned white (${tokCorner.r},${tokCorner.g},${tokCorner.b})`);
    check(luma(tokCenter) > 76 && luma(tokCenter) < 230, `upload-photo.html subject preserved & enhanced (luma=${luma(tokCenter).toFixed(1)})`);

    check(page.runtimeErrors.length === 0, `Zero JS runtime errors in browser (got ${page.runtimeErrors.length})`);
    check(page.server5xxUrls.length === 0, `Zero server 5xx responses (got ${page.server5xxUrls.length})`);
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
