'use strict';
// Shared by the isolated public-site and staff workflow suites. Install the
// required Playwright browsers separately from the production dependencies.
const assert = require('node:assert/strict');
const { chromium, firefox, webkit } = require('playwright');

async function launchOmegaBrowser() {
  const engine = process.env.OMEGA_BROWSER || 'chromium';
  const type = new Map([['chromium', chromium], ['firefox', firefox], ['webkit', webkit]]).get(engine);
  assert.ok(type, 'Set OMEGA_BROWSER to chromium, firefox or webkit');
  const browser = await type.launch(engine === 'chromium' ? { executablePath: process.env.CHROME_PATH } : {});
  console.log(engine, browser.version());
  return browser;
}

module.exports = { launchOmegaBrowser };
