# Work ledger
ID | Priority | Status | Task and files | Acceptance | Notes and evidence | Commit
---|---|---|---|---|---|---
OMEGA-001 | P1 | VERIFIED | Recovery in AGENTS.md and docs/omega | Exact brief and remote branch | New branch from 7b3e3ed, byte comparison and matching git ls-remote | 9faaf64
OMEGA-002 | P1 | VERIFIED | Baseline in tests, package.json and server.js | Record actual results and inventory | TEST_RESULTS.md, original fixture | 7b3e3ed
OMEGA-003 | P1 | VERIFIED | Release check, public/verification.html and employee_images | Build and baseline failures resolved | Validate JSON-LD and local font, preserve empty folder. See TEST_RESULTS | 3792907
OMEGA-004 | P1 | VERIFIED | Resumed baseline and API inventory in docs/omega | Reconcile history, count routes, rerun suites | 105 declarations, 43 commands, isolated PostgreSQL and layout results in TEST_RESULTS | 81258d9
OMEGA-005 | P0 | VERIFIED | Status transactions in server.js and lib/employees.js | No partial approvals or incorrect selection | Exercise JSON and isolated PostgreSQL, including rollback | 5efa803
OMEGA-006 | P1 | VERIFIED | Directory and analytics in server.js, lib | Match actionable counts to actual records | Compare pending and expiring with issued cards | 148f8d9
OMEGA-007 | P1 | VERIFIED | Registration in server.js and public/register.html | Preserve selected project and avoid duplicate or partial intake | Isolated intake tests in TEST_RESULTS | 4aa377a
OMEGA-008 | P2 | VERIFIED | Screen, data and operational inventory in docs/omega | Map actual controls, stores, configuration and recovery | Inspect sources and reproduce counts | bc62247
OMEGA-009 | P1 | VERIFIED | A4 geometry in services/pdfGenerator.js | Emit only fitting layouts, preserve side order | Seven fitting geometry and PDF checks in TEST_RESULTS | f8d5eb6
OMEGA-010 | P1 | VERIFIED | Database parity in tests/lib/fixtureSchema.js, migrations and lib/migrator.js | Compare fixture against historical SQL, verify clean and repeatable install path | See TEST_RESULTS, isolated PostgreSQL | 6c9878d
OMEGA-011 | P2 | VERIFIED | PostgreSQL expiry metrics in lib/analytics.js | Measure and remove redundant latest-card reads | Synthetic comparison only | 6a1df53
OMEGA-012 | P1 | VERIFIED | Local intake recovery, lib/localIntake.js and server.js | Recover photo/store interruption without losing linked data | Child exits and conflict refusal in TEST_RESULTS | 3ccf999
OMEGA-013 | P1 | VERIFIED | Employee profile edits in server.js | Reject stale writes and roll back profile, duplicate flags, media and journal when persistence fails | See TEST_RESULTS for rollback and concurrency | d958119
OMEGA-014 | P1 | VERIFIED | Directory request validation in server.js | Validate pagination and filter inputs, preserve legacy calls and return consistent results across stores | Compare JSON and PostgreSQL | 925bbd3
OMEGA-015 | P1 | VERIFIED | Graceful shutdown in server.js and services/bulkJobs.js | Drain active requests and jobs before closing PostgreSQL with a bounded shutdown | Test with isolated processes | 3a9804f
OMEGA-016 | P1 | VERIFIED | Server diagnostics privacy in server.js, lib and services | Keep employee data, SQL details and provider messages out of routine logs | Validate with synthetic sentinels | 0b15332
OMEGA-017 | P2 | VERIFIED | Landing page mobile nav and skip link in public/home.html | No 320px collision and working keyboard skip | tests/omega-home.js, 12 widths | 8b7e0aa
OMEGA-018 | P1 | VERIFIED | Pending onboarding actions in public/app.js and server.js | Show only confirmed status changes, avoid stale approvals and partial bulk changes | JSON, PostgreSQL and Chromium review | 55ae3cf
OMEGA-019 | P1 | VERIFIED | Document version changes in services/documentStorage.js | Keep current version intact on failure | Both stores and stale reviews | 4fddb8f
OMEGA-020 | P1 | VERIFIED | Browser sheet selection in public/app.js | Print only intended records and clean up after print | Chromium print tests | c225693
OMEGA-021 | P1 | VERIFIED | Session lifecycle in public/app.js and login.html | Clear private state on sign-out and expiry | Browser recovery checks | 5a45792
OMEGA-022 | P2 | VERIFIED | Carry forward the official icon set | Match assets, exact public paths and worker v31 | File dimensions, staged tree identity and worker test | 2c2d1a9 source
OMEGA-023 | P1 | VERIFIED | Require a complete public offline bundle before worker activation | See TEST_RESULTS.md | Synthetic regression checks | 2d0f733
OMEGA-024 | P1 | VERIFIED | Use the staff session for recent employee portraits on the dashboard | See TEST_RESULTS.md | Synthetic regression checks | 9e7ad06
OMEGA-025 | P1 | VERIFIED | Recover dashboard metrics and open matching directory results in public/app.js, index.html and obsidian.css | Retry incomplete and failed loads, ignore late replies, exercise all 14 widths and print | omega-dashboard, layout, phases 3, 4, 8 and 11. See TEST_RESULTS | ab31494
OMEGA-026 | P1 | VERIFIED | Match staff actions and pending review to eligible records in lib/analytics.js, employees.js, statusChanges.js and public/app.js | Five roles, pending-only queue and fresh individual card data | omega-actions on both stores plus status, inbox and directory | 55f8e3f
OMEGA-027 | P1 | VERIFIED | Generate permission-checked employee reports from current data in server.js, lib/employeeReports.js and public/app.js | CSV on first dashboard use, filter-specific preview, no stale export or unauthorized downloads | omega-reports on JSON and PostgreSQL plus omega4-workflows | 8ae6fe5
OMEGA-028 | P1 | VERIFIED | Recover failed directory pages without showing stale staff in public/app.js, index.html and obsidian.css | Preserve filters and selection, show real statuses and reject late page results | omega-directory-recovery, omega-directory and browser suites | 6d94677
OMEGA-029 | P1 | VERIFIED | Confirm directory changes before acknowledging them in server.js, public/app.js and index.html | Verify returned IDs, partial batches, cancellations, duplicate clicks and lost responses | omega-directory-writes on both stores and bulk action regression | 8b1f21c
OMEGA-030 | P1 | VERIFIED | Replace incomplete or stale shared employee lists in public/app.js, index.html and obsidian.css | Reject partial or duplicate pages, enable retry, remove obsolete IDs | omega-selectors and card, template, report and directory regressions | 3dc446d
OMEGA-031 | P0 | VERIFIED | Bind record printing and card exports to the selected employee in public/app.js, index.html and obsidian.css | Clear old media and fields immediately, ignore late loads, allow retry and cancel a switched PNG capture | omega-preview, record and browser printing, 345 layout cases and standard suite | 1907214
