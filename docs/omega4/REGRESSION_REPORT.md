# Regression evidence

## Baseline

Isolated local JSON storage, synthetic records, Node 24.24.0, npm 11.21.3. npm ci completed. Lint, build, test (24), test:security (84), test:audit (40 JSON), test:print (single, A4, front default, back, duplex, orientation, queued job) and test:phase2 through test:phase11 passed. Phase counts in order were 51, 52, 34, 45, 21, 23, 28, 26, phase 10 acceptance passed, 73. Counts across suites overlap.

First pass failed in phases 3, 4, 5, 8 and 11 because /usr/bin/chromium pointed at an absent executable. Phase 9 requires an existing gitignored employee_images folder. Reruns used a working CHROME_PATH to Chromium 158 and an empty directory in the disposable checkout. No assertions edited. No production DB, migrations, live services or physical printers used.

Optional layout capture needs playwright and axe-core in a separate QA install on NODE_PATH, a working CHROME_PATH and OMEGA_CAPTURE set to a new absolute folder outside the repository. Run node scripts/safe_test_runner.js tests/omega4-layout.js. The harness visits only its own fixture, blocks the worker to measure source independently and records desktop axe findings, per-width overflow, visible image failures and console errors. Stock phase tests cover worker behavior. Review nested overflow separately from root scroll.
