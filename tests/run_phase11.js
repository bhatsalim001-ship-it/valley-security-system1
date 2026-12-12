/**
 * Phase 11 Master E2E Suite Runner (P11-01)
 * Executes all 4 isolated integration & Headless Chromium E2E suites sequentially:
 *   1. phase11_ui_responsive.e2e.js     — Multi-page integrity, viewports (Desktop/Laptop/Tablet/Mobile), ARIA, notifications
 *   2. phase11_employee_lifecycle.e2e.js — All 22 employee lifecycle steps + CR80/A4 PDF + live QR decode -> verification -> revoke -> archive
 *   3. phase11_template_workflow.e2e.js  — All 16 template studio steps + immutable versioning + CR80 PDF/QR decode
 *   4. phase11_security_and_failure.e2e.js — All 20 failure, security abuse, concurrency, retry idempotency & scale scenarios
 *
 * Strictly protected by VSA_TEST_MODE=1 (isolated temp DBs & storage dirs; zero Neon production touches).
 */
const specUi = require('./phase11_ui_responsive.e2e');
const specEmp = require('./phase11_employee_lifecycle.e2e');
const specTpl = require('./phase11_template_workflow.e2e');
const specSec = require('./phase11_security_and_failure.e2e');

let passed = 0;
let failed = 0;

function check(cond, label) {
  if (cond) {
    passed++;
    console.log(`  PASS: ${label}`);
  } else {
    failed++;
    console.error(`  FAIL: ${label}`);
  }
}

(async () => {
  console.log('======================================================================');
  console.log('  PHASE 11 VERIFICATION: FULL E2E, CHROMIUM UI, PDF & SECURITY SUITE  ');
  console.log('======================================================================');

  for (const spec of [specUi, specEmp, specTpl, specSec]) {
    await spec.run({ check });
  }

  console.log('\n======================================================================');
  console.log(`PHASE 11 SUMMARY: ${passed} passed, ${failed} failed`);
  console.log('======================================================================');
  process.exit(failed === 0 ? 0 : 1);
})().catch((err) => {
  console.error('Fatal error in Phase 11 suite:', err);
  process.exit(1);
});
