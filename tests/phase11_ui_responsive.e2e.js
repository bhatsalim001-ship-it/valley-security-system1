/**
 * Phase 11 (and Phase 10 UI Exit Gate) Spec 1:
 * Multi-Page Integrity, Responsive Viewport Matrix (Desktop/Laptop/Tablet/Mobile),
 * Touch Targets, Mobile Sidebar ARIA, Notifications Popover, Broken Images & Zero Runtime Errors.
 */
const fs = require('fs');
const path = require('path');
const { launchHeadlessChrome, loginInBrowser } = require('./lib/chromeCdp');
const { startIsolatedServer, TINY_PNG_DATA_URI } = require('./lib/testEnv');

const PORT = 3994;
const CDP_PORT = 9231;

async function run({ check }) {
  console.log('\n[Phase 11 / Spec 1: UI/UX, Responsive Viewports, Accessibility & Page Integrity]');
  const todayIso = new Date().toISOString().slice(0, 10);
  const expiredIso = new Date(Date.now() - 400 * 86400000).toISOString().slice(0, 10);

  const server = await startIsolatedServer({
    port: PORT,
    seedDb: {
      employees: [
        {
          id: 'VSA-1101',
          employeeCode: 'VSA-1101',
          name: 'Tariq Ahmad Dar',
          fullName: 'Tariq Ahmad Dar',
          designation: 'Security Guard',
          department: 'SKIMS',
          mobile: '9419001101',
          status: 'Active',
          cardValidity: 1,
          cardIssueDate: expiredIso,
          joiningDate: expiredIso,
          secureToken: 'tok-ui-1101',
          documents: { photo: '/api/employees/VSA-1101/photo', aadhaar: 'Verified', policeVerification: 'Verified', pan: 'Pending Verification' }
        },
        {
          id: 'VSA-1102',
          employeeCode: 'VSA-1102',
          name: 'Pending Onboarding Guard',
          fullName: 'Pending Onboarding Guard',
          designation: 'Supervisor',
          department: 'IUST',
          mobile: '9419001102',
          status: 'Pending',
          cardValidity: 3,
          cardIssueDate: todayIso,
          joiningDate: todayIso,
          secureToken: 'tok-ui-1102',
          documents: { photo: '/api/employees/VSA-1102/photo' }
        }
      ]
    },
    seedPhotos: {
      'VSA-1101': { photo: TINY_PNG_DATA_URI, signature: '' },
      'VSA-1102': { photo: TINY_PNG_DATA_URI, signature: '' }
    }
  });

  let browser = null;
  try {
    // Static hygiene gates across all public pages
    const publicDir = path.resolve(__dirname, '..', 'public');
    const htmlAndJs = fs.readdirSync(publicDir)
      .filter((f) => /\.(html|js|css)$/.test(f))
      .map((f) => ({ name: f, body: fs.readFileSync(path.join(publicDir, f), 'utf8') }));

    const hasAida = htmlAndJs.some((f) => f.body.includes('aida-public'));
    check(!hasAida, 'Zero ephemeral external aida-public URLs remain across public/ assets');

    const appJsBody = htmlAndJs.find((f) => f.name === 'app.js')?.body || '';
    const hasNativeDialogs = /\b(confirm|prompt)\s*\(/.test(appJsBody.replace(/\bui_prompt\s*\(/g, ''));
    check(!hasNativeDialogs, 'Zero blocking native confirm()/prompt() calls remain in public/app.js');

    browser = await launchHeadlessChrome({ cdpPort: CDP_PORT, userDataDir: server.chromeUserDir });
    const { page } = browser;

    // 1. Standalone pages load cleanly with zero broken images
    for (const [pgPath, waitSel] of [
      ['/login.html', '#login-form'],
      ['/register.html', '#guard-name'],
      [`/verification.html?id=VSA-1101&token=tok-ui-1101`, '#portal-content'],
      ['/upload-photo.html', 'body'],
      ['/offline.html', 'body']
    ]) {
      await page.goto(`${server.baseUrl}${pgPath}`, { waitSelector: waitSel });
      const brokenImgs = await page.evaluate(`
        Array.from(document.querySelectorAll('img'))
          .filter(i => i.getAttribute('src') && !i.getAttribute('src').startsWith('data:') && i.offsetParent !== null)
          .filter(i => !i.complete || i.naturalWidth === 0)
          .map(i => i.getAttribute('src'))
      `);
      check(Array.isArray(brokenImgs) && brokenImgs.length === 0, `Page ${pgPath} loads with zero broken visible images`);
    }

    // 2. Authenticate into Admin SPA & inspect Desktop (1440x900) & Laptop (1280x800)
    await loginInBrowser(page, server.baseUrl, {
      email: 'super11@valleysecurity.in',
      password: server.passes.superAdmin,
      hashView: 'dashboard'
    });

    for (const vp of [
      { label: 'Desktop 1440x900', width: 1440, height: 900, mobile: false },
      { label: 'Laptop 1280x800', width: 1280, height: 800, mobile: false },
      { label: 'Tablet 768x1024', width: 768, height: 1024, mobile: false }
    ]) {
      await page.setViewport(vp);
      await new Promise((r) => setTimeout(r, 150));
      const layoutState = await page.evaluate(`
        ({
          overflowPx: document.documentElement.scrollWidth - window.innerWidth,
          brokenVisibleImgs: Array.from(document.querySelectorAll('img'))
            .filter(i => i.getAttribute('src') && i.offsetParent !== null && (!i.complete || i.naturalWidth === 0))
            .map(i => i.getAttribute('src'))
        })
      `);
      check(
        layoutState.overflowPx <= 16 && layoutState.brokenVisibleImgs.length === 0,
        `${vp.label}: no horizontal blowout (delta=${layoutState.overflowPx}px) & zero broken images`
      );
    }

    // 3. Notifications popover workflow + Escape keyboard restore
    await page.setViewport({ width: 1440, height: 900, mobile: false });
    await page.waitForFunction(`!document.getElementById('header-notifications-dot')?.classList.contains('hidden')`, { timeoutMs: 8000 });
    const bellHeight = await page.evaluate(`Math.round(document.getElementById('btn-header-notifications')?.getBoundingClientRect().height || 0)`);
    check(bellHeight >= 40, `Header notifications button renders accessible hit target (${bellHeight}px)`);

    await page.click('#btn-header-notifications');
    const popOpen = await page.evaluate(`
      ({
        open: !document.getElementById('notifications-popover')?.classList.contains('hidden'),
        ariaExp: document.getElementById('btn-header-notifications')?.getAttribute('aria-expanded'),
        itemsCount: document.querySelectorAll('#notifications-popover-body .notifications-popover-item').length
      })
    `);
    check(
      popOpen.open && popOpen.ariaExp === 'true' && popOpen.itemsCount >= 1,
      `Header notifications popover opens with aria-expanded=true & ${popOpen.itemsCount} live alert item(s)`
    );

    await page.evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    const popClosed = await page.evaluate(`
      ({
        closed: document.getElementById('notifications-popover')?.classList.contains('hidden'),
        ariaExp: document.getElementById('btn-header-notifications')?.getAttribute('aria-expanded')
      })
    `);
    check(popClosed.closed && popClosed.ariaExp === 'false', 'Escape dismisses notifications popover and resets aria-expanded=false');

    // 4. Mobile viewport (390x844) sidebar toggle + ARIA sync
    await page.setViewport({ width: 390, height: 844, mobile: true });
    await new Promise((r) => setTimeout(r, 200));
    const toggleMetrics = await page.evaluate(`
      (() => {
        const b = document.getElementById('btn-sidebar-toggle');
        const r = b ? b.getBoundingClientRect() : { width: 0, height: 0 };
        return { w: Math.round(r.width), h: Math.round(r.height), ariaExp: b?.getAttribute('aria-expanded') };
      })()
    `);
    check(toggleMetrics.h >= 44 && toggleMetrics.w >= 44 && toggleMetrics.ariaExp === 'false', `Mobile 390x844 sidebar toggle meets >=44px target (${toggleMetrics.w}x${toggleMetrics.h}px) & aria-expanded=false`);

    await page.click('#btn-sidebar-toggle');
    const mobOpen = await page.evaluate(`
      ({
        sidebarOpen: document.querySelector('.sidebar')?.classList.contains('open'),
        ariaExp: document.getElementById('btn-sidebar-toggle')?.getAttribute('aria-expanded')
      })
    `);
    check(mobOpen.sidebarOpen && mobOpen.ariaExp === 'true', 'Mobile sidebar toggle opens navigation drawer & sets aria-expanded=true');

    await page.click('#btn-sidebar-toggle');
    const mobClosed = await page.evaluate(`
      ({
        sidebarOpen: document.querySelector('.sidebar')?.classList.contains('open'),
        ariaExp: document.getElementById('btn-sidebar-toggle')?.getAttribute('aria-expanded')
      })
    `);
    check(!mobClosed.sidebarOpen && mobClosed.ariaExp === 'false', 'Mobile sidebar second toggle closes drawer & resets aria-expanded=false');

    // 5. Navigation across primary SPA tabs (no reload, zero errors)
    await page.setViewport({ width: 1440, height: 900, mobile: false });
    for (const view of ['employees', 'deployments', 'id-cards', 'templates', 'settings', 'dashboard']) {
      await page.click(`.nav-item[data-view="${view}"]`);
      const visible = await page.waitForSelector(`#view-${view}:not(.hidden)`, { visible: true, timeoutMs: 5000 }).catch(() => null);
      check(Boolean(visible), `SPA navigation switches cleanly to #view-${view}`);
    }

    const consoleFiltered = page.consoleErrors.filter((m) => !m.includes('favicon'));
    check(
      page.runtimeErrors.length === 0 && consoleFiltered.length === 0 && page.server5xxUrls.length === 0,
      `Zero uncaught runtime/console/5xx errors across all pages & viewports (runtime=${page.runtimeErrors.length}, console=${consoleFiltered.length}, 5xx=${page.server5xxUrls.length})`
    );
  } finally {
    if (browser) await browser.shutdown();
    await server.stop();
  }
}

module.exports = { run };
