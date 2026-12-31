'use strict';
// Run through safe_test_runner with Playwright on NODE_PATH. No live staff or services.
const assert = require('node:assert/strict');
const { launchOmegaBrowser } = require('./lib/omegaBrowser');
const { startIsolatedServer } = require('./lib/testEnv');

async function run() {
  assert.equal(process.env.VSA_TEST_MODE, '1');
  assert.ok(!process.env.DATABASE_URL && !process.env.TEST_DATABASE_URL);
  const employees = ['Pending','Active','Active','Rejected','Inactive'].map((status, i) => ({
    name: 'Example Staff ' + i, id: 'VSA-950' + i, status, documents: {}, joiningDate: '2026-01-01',
    department: i === 1 ? 'East Gate' : 'Legacy Office', designation: 'Security Guard',
    district: 'Test District', state: 'Test State', workLocation: 'Test Gate'
  }));
  const fixture = await startIsolatedServer({ port: 4478, seedDb: { employees } });
  let browser;
  try {
    browser = await launchOmegaBrowser();
    const page = await browser.newPage({ reducedMotion: 'reduce', serviceWorkers: 'block' });
    const errors = [];
    page.on('pageerror', error => errors.push(error.name));
    page.setDefaultTimeout(8000);
    const ready = () => page.waitForSelector('#view-dashboard[data-state=ready]');
    const unavailable = async () => {
      await page.waitForSelector('#view-dashboard[data-state=error]');
      assert.equal(await page.isVisible('#stat-card-total'), false);
      assert.equal(await page.isVisible('#qa-register-new'), true);
      assert.equal(await page.isVisible('#pending-approval-alert'), false);
      assert.equal(await page.innerText('#dashboard-refresh'), 'Try again');
      assert.equal(await page.locator('#recent-employees-table [data-id]').count(), 0);
      assert.match(await page.textContent('#notifications-popover-body'), /unavailable/);
    };
    const drill = async (selector, total) => {
      const response = page.waitForResponse(r => r.url().includes('/api/employees?page='));
      await page.press(selector, 'Enter');
      assert.equal((await (await response).json()).total, total);
      await page.waitForSelector('#view-employees');
      await page.waitForFunction(n => VSA_STATE.directoryPagination.total === n, total);
      assert.equal(new URL(page.url()).hash, '#employees');
    };
    let mode = 'outage';
    let saved;
    await page.route('**/api/analytics/overview', async route => {
      if (mode === 'outage') return route.fulfill({ status: 503 });
      if (mode === 'offline') return route.abort();
      if (mode === 'incomplete') return route.fulfill({ json: { ...saved, cards: {} } });
      if (mode === 'empty') {
        const zero = obj => Object.fromEntries(Object.entries(obj).map(([k,v]) => [k,Array.isArray(v) ? [] : 0]));
        return route.fulfill({ json: {
          ...saved, kpis: zero(saved.kpis), cards: zero(saved.cards), documents: zero(saved.documents),
          bulkJobs: zero(saved.bulkJobs), breakdowns: zero(saved.breakdowns), alerts: [], recentEmployees: []
        } });
      }
      const response = await route.fetch();
      saved = await response.json();
      return route.fulfill({ response });
    });
    await page.goto(fixture.baseUrl + '/login.html');
    await page.fill('#email', fixture.users[0].email);
    await page.fill('#password', fixture.passes.superAdmin);
    await page.click('#login-form button[type=submit]');
    await unavailable();
    mode = 'ok';
    await page.press('#dashboard-refresh', 'Enter');
    await ready();
    const actual = await page.locator('.stats-grid .stat-card-value').allTextContents();
    assert.deepEqual(actual, ['5', '2', String(saved.kpis.expiredOrExpiring), '40%']);
    assert.equal(await page.textContent('#status-inactive'), '1');
    assert.equal(await page.textContent('#status-suspended'), '0');
    assert.match(await page.innerText('#pending-approval-alert'), /1 pending/);
    for (mode of ['incomplete', 'offline']) {
      await page.click('#dashboard-refresh');
      await unavailable();
      mode = 'ok';
      await page.click('#dashboard-refresh');
      await ready();
    }
    console.log('PASS 503, incomplete payload and transport failure clear stale data, retry restores server totals');

    // Simulate a delayed response body that finishes even after cancellation.
    await page.evaluate(async () => {
      const original = window.fetch;
      let release, started;
      const waiting = new Promise(resolve => { started = resolve; });
      window.fetch = async (...args) => {
        if (args[0] !== '/api/analytics/overview') return original(...args);
        window.fetch = original;
        return { ok: true, json: () => new Promise(resolve => { release = resolve; started(); }) };
      };
      const first = refreshDashboardAnalytics();
      await waiting;
      await refreshDashboardAnalytics();
      release(null);
      await first;
    });
    await ready();
    assert.equal(await page.innerText('#stat-total-employees'), '5');
    console.log('PASS superseded request cannot replace a newer dashboard');

    const widths = [320,360,375,390,412,430,768,820,1024,1280,1366,1440,1920,2560];
    for (const width of widths) {
      for (const height of [Math.max(812, width + 100), Math.min(900, width - 10)]) {
        await page.setViewportSize({ width, height });
        const issues = await page.evaluate(async () => {
          await document.fonts.ready;
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          const problems = [];
          if (document.documentElement.scrollWidth > innerWidth) problems.push('viewport');
          const selector = '.main-header, #view-dashboard, .dashboard-card, #view-dashboard .stat-card, .dashboard-sync, .chart-bar-group, .analytics-dim-btn';
          for (const el of document.querySelectorAll(selector)) {
            if (el.getClientRects().length && el.scrollWidth > el.clientWidth + 2) problems.push(el.id || el.className);
          }
          for (const el of document.querySelectorAll('#dashboard-refresh, #review-submissions, .analytics-dim-btn, button.chart-bar-group, .stats-grid [role=button]')) {
            const box = el.getBoundingClientRect();
            if (box.width < 44 || box.height < 44 || box.left < 0 || box.right > innerWidth + 1) problems.push(el.id || el.className);
          }
          return problems;
        });
        if (width === 320 && height === 812 && process.env.OMEGA_DASHBOARD_CAPTURE) {
          await page.locator('#analytics-dimension-tabs').screenshot({ path: process.env.OMEGA_DASHBOARD_CAPTURE });
        }
        assert.deepEqual(issues, [], width + '×' + height + ' ' + JSON.stringify(issues));
      }
    }
    console.log('PASS dashboard controls and overflow at 14 widths in both orientations');

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.click('#review-submissions');
    await page.waitForSelector('.btn-inbox-approve[data-id="VSA-9500"]');
    await page.click('#btn-close-inbox-modal');
    await drill('#stat-card-total', 5);
    assert.equal(await page.inputValue('#emp-filter-status'), 'all');
    await page.click('#btn-criteria-reset');
    await page.waitForFunction(() => VSA_STATE.directoryPagination.total === 3);
    await page.goBack();
    await ready();
    await drill('#stat-card-active', 2);
    assert.equal(await page.inputValue('#emp-filter-status'), 'Active');
    await page.evaluate(() => { document.getElementById('emp-filter-card-status').value = 'expiring'; });
    await page.goBack();
    await ready();
    for (const dim of ['state','district','location','designation','status','department']) {
      await page.press('.analytics-dim-btn[data-dim=' + dim + ']', 'Space');
      assert.equal(await page.getAttribute('.analytics-dim-btn[aria-pressed=true]', 'data-dim'), dim);
      assert.ok(await page.locator('button.chart-bar-group').count());
    }
    await drill('button.chart-bar-group[data-value="Legacy Office"]', 4);
    assert.equal(await page.inputValue('#emp-filter-department'), 'Legacy Office');
    assert.equal(await page.inputValue('#emp-filter-card-status'), '');
    await page.goBack();
    await ready();
    await drill('#view-dashboard .nav-shortcut', 5);
    assert.equal(await page.inputValue('#emp-filter-department'), '');
    console.log('PASS review, total, reset, active, historical department, all personnel and browser Back');
    mode = 'empty';
    await page.goBack();
    await ready();
    await page.waitForFunction(() => document.getElementById('stat-total-employees').textContent === '0');
    assert.equal(await page.innerText('#stat-active-rate'), '—');
    assert.match(await page.innerText('#recent-employees-table'), /No records/);
    assert.equal(await page.isVisible('#pending-approval-alert'), false);
    assert.deepEqual(errors, []);
    console.log('PASS empty records show no invented percentage, pending alert or personnel');
  } finally {
    await browser?.close();
    await fixture.stop();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
