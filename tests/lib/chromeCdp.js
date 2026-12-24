/**
 * Shared Headless Chromium CDP & Vector PDF/QR Verification Harness (Phase 11)
 * Zero external Playwright binary download required; drives real Google Chrome / Edge via CDP,
 * inspects generated PDFs via pdf-parse, and decodes QR codes directly from rasterized PDF pages.
 */
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');
const { PDFParse } = require('pdf-parse');

function findChromeExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe'
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function httpGetJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => {
        try { resolve(JSON.parse(body)); } catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

async function waitForHealth(baseUrl, maxAttempts = 50) {
  for (let i = 0; i < maxAttempts; i++) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return await res.json();
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Test server at ${baseUrl} failed health check within timeout`);
}

async function createCdpPage(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });

  let nextId = 1;
  const pending = new Map();
  const listeners = new Map();

  ws.addEventListener('message', (evt) => {
    const msg = JSON.parse(String(evt.data));
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      else resolve(msg.result);
    } else if (msg.method && listeners.has(msg.method)) {
      listeners.get(msg.method).forEach((fn) => fn(msg.params));
    }
  });

  function send(method, params = {}) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }

  function on(method, fn) {
    if (!listeners.has(method)) listeners.set(method, []);
    listeners.get(method).push(fn);
  }

  await send('Page.enable');
  await send('Runtime.enable');
  await send('DOM.enable');
  await send('Network.enable');

  const runtimeErrors = [];
  const consoleErrors = [];
  const server5xxUrls = [];
  const optionalAi503Urls = [];

  on('Runtime.exceptionThrown', (p) => {
    const desc = p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || 'Uncaught exception';
    runtimeErrors.push(desc);
  });
  on('Runtime.consoleAPICalled', (p) => {
    if (p.type === 'error') {
      const msg = (p.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
      if (msg) consoleErrors.push(msg);
    }
  });
  on('Network.responseReceived', (p) => {
    if (p.response && p.response.status >= 500) {
      const url = String(p.response.url || '');
      if (p.response.status === 503 && url.includes('/api/ai/dashboard-insights')) {
        optionalAi503Urls.push(`${p.response.status} ${url}`);
      } else {
        const target=new URL(url);
        console.error('5xx',p.response.status,target.hostname,target.pathname);
        server5xxUrls.push(`${p.response.status} ${target.pathname}`);
      }
    }
  });

  async function evaluate(expression) {
    const res = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || JSON.stringify(res.exceptionDetails));
    }
    return res.result ? res.result.value : undefined;
  }

  async function setViewport({ width = 1440, height = 900, mobile = false } = {}) {
    await send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile
    });
  }

  async function goto(url, { waitSelector = null, timeoutMs = 15000 } = {}) {
    await send('Page.navigate', { url });
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const ready = await evaluate(`
          (() => {
            if (document.readyState !== 'complete') return false;
            const sel = ${JSON.stringify(waitSelector)};
            return sel ? Boolean(document.querySelector(sel)) : true;
          })()
        `);
        if (ready) return;
      } catch (_) {}
      await new Promise((r) => setTimeout(r, 120));
    }
    throw new Error(`Timed out waiting for ${url} (selector=${waitSelector})`);
  }

  async function waitForSelector(selector, { visible = false, timeoutMs = 10000 } = {}) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const ok = await evaluate(`
          (() => {
            const el = document.querySelector(${JSON.stringify(selector)});
            if (!el) return false;
            if (!${Boolean(visible)}) return true;
            const st = getComputedStyle(el);
            return !el.classList.contains('hidden') && st.display !== 'none' && st.visibility !== 'hidden';
          })()
        `);
        if (ok) return true;
      } catch (_) {}
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`Timed out waiting for selector: ${selector}`);
  }

  async function waitForFunction(expr, { timeoutMs = 10000 } = {}) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const val = await evaluate(expr);
        if (val) return val;
      } catch (_) {}
      await new Promise((r) => setTimeout(r, 120));
    }
    throw new Error(`Timed out waiting for predicate: ${expr.slice(0, 120)}`);
  }

  async function click(selector) {
    await waitForSelector(selector);
    const clicked = await evaluate(`
      (() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return false;
        el.scrollIntoView({ block: 'center', inline: 'center' });
        el.click();
        return true;
      })()
    `);
    if (!clicked) throw new Error(`Failed to click ${selector}`);
  }

  async function fill(selector, value) {
    await waitForSelector(selector);
    const ok = await evaluate(`
      (() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return false;
        el.value = ${JSON.stringify(String(value ?? ''))};
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        el.dispatchEvent(new Event('blur', { bubbles: true }));
        return true;
      })()
    `);
    if (!ok) throw new Error(`Failed to fill ${selector}`);
  }

  async function select(selector, value) {
    await waitForSelector(selector);
    const ok = await evaluate(`
      (() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return false;
        el.value = ${JSON.stringify(String(value ?? ''))};
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return el.value === ${JSON.stringify(String(value ?? ''))};
      })()
    `);
    if (!ok) throw new Error(`Failed to select '${value}' in ${selector}`);
  }

  async function uploadFile(selector, filePath) {
    await waitForSelector(selector);
    const { root } = await send('DOM.getDocument', { depth: -1 });
    const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector });
    if (!nodeId) throw new Error(`Could not resolve DOM nodeId for upload selector: ${selector}`);
    await send('DOM.setFileInputFiles', { nodeId, files: [path.resolve(filePath)] });
    await evaluate(`
      (() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (el) el.dispatchEvent(new Event('change', { bubbles: true }));
      })()
    `);
  }

  async function textContent(selector) {
    return evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent?.trim() ?? ''`);
  }

  async function close() {
    try { ws.close(); } catch (_) {}
  }

  return {
    send,
    on,
    evaluate,
    setViewport,
    goto,
    waitForSelector,
    waitForFunction,
    click,
    fill,
    select,
    uploadFile,
    textContent,
    runtimeErrors,
    consoleErrors,
    server5xxUrls,
    optionalAi503Urls,
    close
  };
}

async function launchHeadlessChrome({ cdpPort, userDataDir, viewport = { width: 1440, height: 900 } }) {
  const chromeExe = findChromeExecutable();
  if (!chromeExe) {
    throw new Error('Google Chrome / Edge executable not found for headless browser E2E.');
  }
  fs.mkdirSync(userDataDir, { recursive: true });
  const chromeProc = spawn(chromeExe, [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--no-first-run',
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${userDataDir}`,
    `--window-size=${viewport.width},${viewport.height}`,
    'about:blank'
  ], { stdio: 'ignore' });

  let targets = null;
  for (let i = 0; i < 40; i++) {
    try {
      targets = await httpGetJson(`http://127.0.0.1:${cdpPort}/json`);
      if (Array.isArray(targets) && targets.length > 0) break;
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 200));
  }
  if (!targets || targets.length === 0) {
    try { chromeProc.kill('SIGKILL'); } catch (_) {}
    throw new Error(`Chrome CDP failed to start on port ${cdpPort}`);
  }
  const pageTarget = targets.find((t) => t.type === 'page') || targets[0];
  const page = await createCdpPage(pageTarget.webSocketDebuggerUrl);
  await page.setViewport(viewport);

  return {
    chromeProc,
    page,
    async shutdown() {
      await page.close();
      try { chromeProc.kill('SIGKILL'); } catch (_) {}
      await new Promise((r) => setTimeout(r, 250));
    }
  };
}

async function loginInBrowser(page, baseUrl, { email, password, hashView = 'dashboard' }) {
  const res = await fetch(`${baseUrl}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password })
  });
  const data = await res.json();
  const cookieHeader = res.headers.get('set-cookie') || '';
  const m = cookieHeader.match(/auth_token=([^;]+)/);
  if (!res.ok || !m || !data.user) {
    throw new Error(`Failed to authenticate ${email}: status=${res.status}`);
  }

  await page.goto(`${baseUrl}/login.html`, { waitSelector: '#login-form' });
  await page.evaluate(`sessionStorage.setItem('currentUser', ${JSON.stringify(JSON.stringify(data.user))});`);
  await page.send('Network.setCookie', {
    name: 'auth_token',
    value: m[1],
    url: baseUrl,
    httpOnly: true,
    path: '/'
  });
  await page.goto(`${baseUrl}/#${hashView}`, { waitSelector: '#view-viewport' });
  // The initial placeholder is not a loaded record count. Empty accounts are valid.
  await page.waitForFunction(`document.getElementById('view-dashboard')?.dataset.state === 'ready' &&
    VSA_STATE._initialFetchDone`, { timeoutMs: 12000 });
  return { user: data.user, cookie: `auth_token=${m[1]}` };
}

/**
 * Inspects a real generated PDF buffer using pdf-parse:
 * - Verifies %PDF-1. header, page count, dimensions (pt), extracted text
 * - Renders page 1 PNG screenshot at scale 4 and decodes QR code via jsQR inside Chrome
 */
async function inspectPdfAndDecodeQr(pdfBuffer, page, { pageIndex = 0, qrWaitTimeoutMs = 8000 } = {}) {
  const buf = Buffer.isBuffer(pdfBuffer) ? pdfBuffer : Buffer.from(pdfBuffer);
  const rawPrefix = buf.subarray(0, 16).toString('ascii');
  if (!rawPrefix.startsWith('%PDF-1.')) {
    throw new Error(`Invalid PDF header: ${rawPrefix}`);
  }

  const parser = new PDFParse({ data: new Uint8Array(buf) });
  try {
    const info = await parser.getInfo({ parsePageInfo: true });
    const textRes = await parser.getText();
    const shotRes = await parser.getScreenshot({ scale: 4 });
    const targetPage = shotRes.pages[pageIndex] || shotRes.pages[0];
    if (!targetPage || !targetPage.dataUrl) {
      throw new Error(`No rendered PNG screenshot returned for PDF page ${pageIndex + 1}`);
    }

    // Ensure window.jsQR is available on the active page (lazy-loaded on demand via VSA_LOAD_LIB)
    await page.evaluate(`(async () => { if (typeof window.jsQR !== 'function' && typeof window.VSA_LOAD_LIB === 'function') { await window.VSA_LOAD_LIB('jsqr'); } })()`);
    await page.waitForFunction(`typeof window.jsQR === 'function'`, { timeoutMs: qrWaitTimeoutMs });
    const decodedQr = await page.evaluate(`
      (async () => {
        return new Promise((resolve) => {
          const img = new Image();
          img.onload = () => {
            const canvas = document.createElement('canvas');
            canvas.width = img.naturalWidth || img.width;
            canvas.height = img.naturalHeight || img.height;
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(img, 0, 0);
            const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const full = window.jsQR(imgData.data, imgData.width, imgData.height, { inversionAttempts: 'attemptBoth' });
            if (full && full.data) return resolve(full.data);
            // Scan overlapping tiles in case multi-up A4 page contains multiple small QRs
            const cols = 4, rows = 4;
            const tw = Math.floor(canvas.width / 2), th = Math.floor(canvas.height / 2);
            for (let r = 0; r < rows; r++) {
              for (let c = 0; c < cols; c++) {
                const sx = Math.min(canvas.width - tw, Math.floor((c * canvas.width) / cols));
                const sy = Math.min(canvas.height - th, Math.floor((r * canvas.height) / rows));
                const tile = ctx.getImageData(sx, sy, tw, th);
                const hit = window.jsQR(tile.data, tile.width, tile.height, { inversionAttempts: 'attemptBoth' });
                if (hit && hit.data) return resolve(hit.data);
              }
            }
            resolve(null);
          };
          img.onerror = () => resolve(null);
          img.src = ${JSON.stringify(targetPage.dataUrl)};
        });
      })()
    `);

    return {
      byteLength: buf.length,
      pages: info.pages || [],
      pageCount: info.total || (info.pages ? info.pages.length : 0),
      text: textRes.text || '',
      screenshotWidth: targetPage.width,
      screenshotHeight: targetPage.height,
      decodedQr
    };
  } finally {
    await parser.destroy().catch(() => {});
  }
}

module.exports = {
  findChromeExecutable,
  waitForHealth,
  launchHeadlessChrome,
  loginInBrowser,
  inspectPdfAndDecodeQr
};
