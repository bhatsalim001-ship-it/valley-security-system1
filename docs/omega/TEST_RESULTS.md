# Validation log

## Original 7b3e3ed

Node 24.22.3 / npm 11.19.1 on Debian 13, two CPU quota. Clean npm ci
using a writable npm cache. 265 packages installed, npm audit reported zero
advisories. The default home cache was unwritable. No .env or live data.

- Release build failed at the new home.html JSON-LD. Lint passed.
- Ran all 16 test targets including lint/build, npm test, security, audit,
  print and phases 2–11 plus every additional root verify script via
  scripts/safe_test_runner.js. Phase 8 failed starting Chromium and passed
  with a local container launcher (28). Phase 9 failed on the absent
  employee_images directory and passed after creating it (26). The other
  test targets passed. Typography failed 1 of 40. Gemini live calls skipped
  by design. See below for reruns.
- Isolated audit passed 40 checks on JSON and 40 on PostgreSQL 17.12 using
  a disposable, empty loopback database. Use postgresql:// as the URL scheme.
  No production ledger change. Phase 11 passed 73.
- Chromium 156.0.8078.79, tests/omega4-layout.js on the baseline, 276 samples
  (23 screen/theme combinations × 12 widths). No reported page errors, root
  or monitored panel overflow, broken visible images or desktop violations of
  the ten selected axe rules. Home was outside that sweep.
- Build now validates JSON separately. Typography 40/40, creator edition 14/14
  and phase 9 26/26 passed after the font and directory repairs.
