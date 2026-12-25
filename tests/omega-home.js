'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startIsolatedServer } = require('./lib/testEnv');

async function run() {
  assert.equal(process.env.VSA_TEST_MODE, '1');
  assert.ok(!process.env.DATABASE_URL && !process.env.TEST_DATABASE_URL);
  const f = await startIsolatedServer({ port: 4470 });
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
    const page = await browser.newPage({ reducedMotion: 'reduce', serviceWorkers: 'block' });
    const failures = [];
    page.on('pageerror', error => failures.push(error.name));
    const response = await page.goto(f.baseUrl + '/');
    assert.equal(response.status(), 200);
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(require('axe-core').source);
    for (const width of [320, 360, 375, 390, 412, 430, 480, 768, 820, 1024, 1280, 1366, 1440, 1920, 2560]) {
      await page.setViewportSize({ width, height: 900 });
      const issues = await page.evaluate(async () => {
        const problems = [];
        const logo = document.querySelector('.brand-text strong').getBoundingClientRect();
        const nav = document.querySelector('.nav').getBoundingClientRect();
        if (logo.right > nav.left && logo.bottom > nav.top && logo.top < nav.bottom) problems.push('navigation overlap');
        if (document.documentElement.scrollWidth > innerWidth) problems.push('page overflow');
        if ([...document.images].some(img => !img.naturalWidth)) problems.push('broken image');
        if ([320, 390, 1440].includes(innerWidth)) {
          const report = await window.axe.run({ runOnly: { type: 'tag', values: ['wcag2a','wcag2aa','wcag21a','wcag21aa'] } });
          for (const item of report.violations) problems.push([item.id, item.nodes.map(n => n.target)]);
        }
        return problems;
      });
      if (issues.length) failures.push({ width, issues });
    }
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute('href')), '#main');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.activeElement.id === 'main');
    // Simulate enlarged text independently of page zoom. Preserve the current
    // breakpoint's font sizes so this catches both wrapping and clipping.
    for (const width of [320, 375, 390, 430]) {
      await page.setViewportSize({ width, height: 800 });
      const issues = await page.evaluate(() => {
        const sizes = [...document.querySelectorAll('body *')].filter(el => el.getClientRects().length &&
          [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()))
          .map(el => [el, parseFloat(getComputedStyle(el).fontSize), el.style.fontSize]);
        for (const [el, size] of sizes) el.style.fontSize = size * 1.25 + 'px';
        const brand = document.querySelector('.brand-text strong').getBoundingClientRect();
        const nav = document.querySelector('.nav').getBoundingClientRect();
        const overlap = brand.right > nav.left && brand.bottom > nav.top && brand.top < nav.bottom;
        const overflow = document.documentElement.scrollWidth > innerWidth;
        for (const [el, , original] of sizes) el.style.fontSize = original;
        return { overlap, overflow };
      });
      if (issues.overlap || issues.overflow) failures.push({ width, issues });
    }
    assert.deepEqual(failures, []);
    console.log('PASS public home, 15 widths, Chromium layout and three axe scans');
  } finally {
    await browser?.close();
    await f.stop();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
