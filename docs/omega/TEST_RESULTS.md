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

## Resumed baseline at 3792907

Clean detached worktree, Node 24.24.0, npm 11.21.3, Debian 13, no .env.
npm ci installed 265 packages. Ran 43 commands covering build, lint, all npm
test targets through phase 11 and each remaining root verify file via the safe
runner. The OS browser launcher had no executable. Phases 3, 4, 5, 8, 11,
creator and directory failed to connect to a browser. Re-ran these plus
phases 6 and 7 with a temporary Chromium 158.0.8127.0 executable. All
43 command outcomes then passed, including 73 phase 11 checks and 84 security
checks. Provider calls excluded. The audit also passed 40 checks on an empty
disposable PostgreSQL 17.12 loopback cluster using the modified fixture schema.

Playwright omega4-layout produced 276 samples, 23 screen/theme cases by 12 widths,
on the detached baseline. No root or monitored panel overflow, missing visible
images, captured console/page errors or violations of the ten desktop axe rules.
The landing page is outside this original sweep. Captures stay in private scratch.

## Recovery at 81258d9

Node 24.24.0, npm 11.21.3, no .env. Clean npm ci installed 265 packages.
Build, lint and test:audit passed. The audit passed 40 checks each on JSON and
a fresh disposable PostgreSQL 17.12 loopback cluster with the fixture schema.
The first new selection assertion in tests/omega-status.js failed on both
stores. A supplied empty selection returned 200 where a refusal was expected.
The subsequent transaction checks require the implementation.

## OMEGA-005 from d5c34ec
Node 24.22.3. Reproduced 200 instead of 400 on JSON and PostgreSQL 17.12.
After repair tests/omega-status.js passed on both via safe_test_runner and direct
empty loopback fixture respectively. Includes absent body, invalid selections,
concurrent approvals, scoped rejection, one notice, archive and injected write
failure. Release build, lint, security (84), audit JSON (40), phase 3 (52),
npm test (24), deployment projects and card approval sync (5) passed.
The bulk speed test initially looked for removed inline assignments. Updated
its route assertion for delegation and reran (19 passed). No live providers.

## OMEGA-006
tests/omega-directory.js passed JSON and disposable PostgreSQL 17.12. Chromium with OMEGA_BROWSER=1 and external Playwright passed fresh dashboard inbox and expiry drill-down. The first UI assertion targeted only table rows, corrected to include default card view. Build, lint and phase 3 (52) passed. Phase 8 initially failed launching Chromium, passed 28 with isolated container launcher. Count only Pending in the inbox. Pending Verification remains a separate directory status. Use the newest issued card ahead of legacy dates.

## OMEGA-007
tests/omega-registration.js passed on JSON and disposable PostgreSQL. Concurrent identical requests returned one success and one conflict. Confirmed one card, selected project, media compensation on JSON and journal failure rollback on PostgreSQL. Chromium delayed 404 test passed after targeting the actual custom alert. Safe runner onboarding portal 66, smart capture 67 and audit 40 passed. Build and lint passed. No cross-process load test or crash simulation.

## OMEGA-008
Ran scripts/omega-inventory.py then --check. Reproduced 682 controls across eight public HTML files and nine shell sections. Reviewed migration references and deployment gaps. Dynamic control behavior and restore drills are separate validation tasks.

## OMEGA-009
tests/omega-sheet.js parsed 28 A4 pages across seven layout and orientation pairs. Checked centered bounds and mirrored partial rows. test:print passed side order and invalid-layout HTTP 400 cases. Phase 6 passed 29 including 500-card jobs. Phase 7 documents passed 30. Build and lint passed. Physical calibration still requires printer testing.

## OMEGA-010
PostgreSQL 17.12 fresh and --legacy rehearsal passed using original migration SQL 001 through 005, read-only status, two simultaneous installers, repeat skip, rejection of non-latest rollback and synthetic checksum mismatch. Verified linked and orphan media, employee status and sequence floor. Post-extraction omega-status passed on PostgreSQL. Build and lint passed. Historical SQL unchanged.

## OMEGA-011
See PERFORMANCE.md. Isolated directory PostgreSQL, lint and build passed after the query change. The regression sweep during OMEGA-010 ran 43 commands including build/lint, all npm tests and remaining root verify scripts through safe_test_runner. 42 initially passed including 73 phase 11 checks. Phase 10 looked for inline SQL. Updated the static check for the shared fixture and verified the rerun. No live providers.

## OMEGA-012
tests/omega-intake-recovery.js stopped child processes before media, after media and after employee commit. Repeated recovery kept committed records and unrelated media intact. A conflicting replacement refused recovery without altering files. JSON omega-registration, onboarding portal (66), build and lint passed.

## OMEGA-013
omega-profile passed injected refusal with photo, duplicate flag, status and card rollback, plus overlapping edits returning one success and one conflict. omega-status passed PostgreSQL injected journal failure on PUT. JSON intake-recovery, status and registration passed. Audit 40 on each store. Phase 2 (51), phase 3 (52), phase 11 (73), build and lint passed.

## OMEGA-014
tests/omega-directory.js passed on JSON and PostgreSQL including literal wildcard searches, invalid filter refusal, separate pending states, legacy arrays and cursor traversal. Browser inbox and expiration navigation passed. Directory pool 32, phase 3 52, phase 9 26, security 84, lint and build passed.

## OMEGA-015
omega-shutdown.js reproduced immediate SIGTERM exit before the change. After repair the same signal during an 80-employee export produced 10 parseable PDF pages, persisted 80 successes and exited with code zero on JSON and isolated PostgreSQL. Lint, build, phase 6 (29), phase 11 (73) and print checks passed.

## OMEGA-016 and 017
The 43-command sweep passed 42 commands initially. Phase 14 expected the last of
two search terms to win. Restored that behavior while keeping repeated pagination
invalid. npm test then passed 24/24. Directory probes passed both stores and browser.
Build and lint reran successfully. tests/omega-diagnostics.js checked synthetic
registration stdout and stderr plus representative error objects. Gemini wiring
10/10 static checks. No live provider traffic.

Chromium 156.0.8078.79 ran tests/omega4-layout.js over 276 samples (23 screen/theme
cases × 12 widths). Zero captured errors, broken visible images, root or monitored
panel overflow and zero violations of the ten selected desktop axe rules. Separate
tests/omega-home.js initially reproduced brand overlap at 320px. After the fix,
12 widths passed, including axe WCAG A/AA tags at 320, 390 and 1440 plus keyboard
skip navigation. Automated scans cannot certify manual screen-reader behavior.

## Cross-account recovery from e8c6d4e

Clean Node 24.24.0 checkout. Rechecked the 27 commits since d5c34ec against
the branch history and the byte-identical master brief. npm ci, build and lint
passed. omega-status passed on JSON and a fresh disposable PostgreSQL 17.12
database. omega-directory passed JSON and Chromium 158 navigation. Main already
contained PR 7 at 3f8178d. Its only additional changes were the six icon-related
files from 2c2d1a9. After carrying these forward, the staged tree matched main
exactly before documentation edits. Confirmed 192 and 512 pixel square PNGs,
seven ICO sizes and the omega4-worker update from v26 to v31 with offline
styles, private request refusal and online recovery. No production access.

For the final branch patch, kept Omega's server file with one added exact-path
check for the two new icon paths. tests/omega-icons.js confirms unauthenticated
icon bytes, manifest sizes and the staff redirect. One worker replay missed the
offline stylesheet. Three consecutive reruns passed. Investigate intermittent
cache readiness during the PWA pass.

## OMEGA-018 · Confirm onboarding decisions and preserve filtered, pending-only batches

Started from f6992c8, including the changes made on the other account.
Node 24.24.0, clean npm ci, build and lint. Of 43 baseline commands, 42
passed immediately. Phase 6 measured a 527 ms maximum health probe while
other work was active. Track the isolated rerun separately.

OMEGA_BROWSER=1 with tests/omega-inbox.js through the safe runner and a
disposable PostgreSQL 17.12 store passed with Chromium. Covered permissions,
concurrent decisions, stale and wrong-department batches, retained rejection
history, rejected-only deletion and simulated 503 recovery. Rechecked after
moving the buttons under each mobile record. Inspected the synthetic 390px
capture and checked 320px fit. Approve All Visible applies to at most the
100 records shown, with page navigation available for larger queues.

## OMEGA-019 · Protect the active document and its review during replacement

With OMEGA_DOC_BROWSER=1, tests/omega-documents.js passed through the
safe runner on JSON and a fresh PostgreSQL 17.12 fixture. Chromium
refreshed a stale category review without an extra profile write.
Verified role denial, invalid dates, previous bytes and profile on failure,
overlapping changes, stale version refusal and superseded file access.
Simulated loss of the commit acknowledgement retained the published bytes.
Legacy callers may omit the new precondition. An uncertain database commit
needs a manual comparison of document rows and private files before cleanup.

The isolated baseline rerun of npm run test:phase6 passed 29/29 checks.

## OMEGA-020 · Validate current browser print selections and release temporary sheets

tests/omega-browser-print.js passed seven synthetic Chromium cases. Empty
or stale selections cancel the whole job. Nine employees kept mirrored
front/back order on a partial second sheet. Directory duplex and checklist
front-only jobs remained separate. Mismatched detail, superseded jobs and
synchronous afterprint passed. Inspected six generated synthetic A4 pages.
Browser sheets refresh employee details in groups of six. This adds requests
for large sheets. Use server exports for large batches. Printer registration
and OS print dialog behavior still need physical testing.

## OMEGA-021 · Clear stale staff sessions and support retry during temporary outages

tests/omega-session.js passed six synthetic workflows in each of Chromium,
Firefox and WebKit. Covered duplicate and malformed sign-in, interrupted
sign-out, cross-tab revocation and account replacement, startup retry, expired
protected requests and Back, role denials and blocked storage. Existing
account-wide logout remains in force. Google OAuth was not exercised.

## OMEGA-023 · Require a complete public offline bundle before worker activation

The old worker could activate with a missing stylesheet and saved HTML marked
private. Worker v32 requires all five public essentials, skips private and
redirected responses, limits cache keys and awaits writes. Only the dedicated
offline retry page can be stored as HTML. tests/omega4-worker.js passed in
Chromium from v26 once and v31 twice (set OMEGA_WORKER_FROM=31). Confirmed
both icons, offline CSS, private API denial, excluded pages and reconnection.
npm run test:phase9 passed 26 checks. No change to the official artwork.

## OMEGA-024 · Use the staff session for recent employee portraits on the dashboard

The new assertion in tests/omega-directory.js failed before the change.
On JSON and PostgreSQL 17.12 a synthetic viewer subsequently received a
recent employee portrait without a query credential. Image fetch succeeded
with the staff session and returned 401 without it. Chromium dashboard
drill-down and the pending queue passed on both stores. Existing public card
verification and issued QR URLs were left unchanged.

## OMEGA-025 · Dashboard recovery and responsive checks

Recovered seven commits through 9e7ad06. Rechecked build, lint, inbox,
documents, browser print, session, icons, worker and directory before edits.
On the old dashboard, a synthetic 503 left a 0% gauge and loading messages.
Five records opened a directory with three. Both reproduced in Chromium.

- Run tests/omega-dashboard.js through scripts/safe_test_runner.js with
  Playwright and CHROME_PATH. Covered 503, aborted network, incomplete data,
  late response, retry, empty dataset, six breakdown controls, history,
  matching directory totals, filter reset and pending inbox. Tested controls
  and overflow in both orientations at 320, 360, 375, 390, 412, 430, 768,
  820, 1024, 1280, 1366, 1440, 1920 and 2560 CSS pixels.
- Chromium 156.0.8078.79. tests/omega4-layout.js measured 23 page or theme
  states at those widths plus the existing 480px case. All 345 measurements
  were clear of detected overflow, broken images and page or console errors.
  Ten selected axe rules at 1440px had no violations. omega-home passed
  15 widths and three automated accessibility scans. This is partial coverage.
- omega-directory passed on JSON and a new loopback PostgreSQL 17.12 fixture
  with the browser enabled. omega4-interactions, omega-session, omega-inbox,
  omega4-workflows, omega-browser-print and omega4-record-print passed.
  omega4-print passed twice with matching card geometry using separate
  OMEGA_PRINT_FILE paths and the first as OMEGA_PRINT_REFERENCE on the second.
  Set OMEGA_BROWSER=1 only for opt-in tests such as omega-directory. Named
  browser harnesses take chromium or the default.
- All 43 standard commands passed across the run and focused reruns. Three
  obsolete source checks initially failed. Phase 3 now checks one actual
  overview request and no summary fetch (52 passed), phase 4 checks selection
  by ID, slug fallback and conflicting ID exclusion (34 passed), and the
  pagination and pool test checks a deferred versioned bundle (32 passed).
  Phase 11 initially clicked before the template handler was ready. The
  button now waits for binding and the CDP helper waits for loaded data.
  Phase 11 passed on retry and again after the fix (73). Phase 8 passed 28.
  Build, lint and the refreshed 686-control inventory check passed.

## OMEGA-026 · Role actions and pending review

tests/omega-actions.js passed in Chromium with isolated JSON and a fresh
PostgreSQL 17.12 database. One of five records was reviewable. Archived,
conflicting and pending verification rows were excluded without losing
them from total records. Checked dashboard, inbox and directory controls
for each of the five roles. The operator downloaded an active fixture PNG
and the same shortcut refused a new download after suspension. Build,
lint, security, phases 3 and 8, omega-status, omega-dashboard, omega-directory,
omega-inbox and omega-browser-print also passed on the local test store.

## OMEGA-027 · Employee preview and CSV

Run tests/omega-reports.js with Playwright and CHROME_PATH using the safe
runner, or with a new empty loopback test database per the isolation rules.
JSON and PostgreSQL 17.12 passed with 103 synthetic records across two pages.
Verified 401/403, malformed and repeated filters, scoped status and department,
mobile and category masking, private responses, neutralized spreadsheet cells,
quoted values, audit count, empty 204, 503 recovery, all rows on first use,
a record changed after preview and no unfiltered employee selector request.
The original browser workflow also checked CSV filenames and exact bytes.
Build, lint, main suite, security, audit, print, phases 2–11 and 27 remaining
root verification scripts passed in a single 43-command run. The inventory
check now counts 688 static controls. No schema changes.

After final wording and export control changes, repeated build, lint,
reports on both stores, CSV workflows, dashboard, all five roles, keyboard
interactions, 200% and 400% zoom, record PDF and session tests. All passed.
The 345-case sweep again had no measured overflows, broken images, captured
errors or violations of the ten selected rules at the sampled desktop width.

## OMEGA-028 · Directory recovery

tests/omega-directory-recovery.js passed in Chromium on 28 synthetic employees.
Checked pending, pending verification and rejected labels on both layouts,
a 503 on page two, view changes during failure, preserved selection and
off-page count, transport failure, malformed data, 400 validation, retry,
out-of-order response bodies, stale cached status, empty search and reload.
tests/omega-directory.js passed on isolated JSON and PostgreSQL with browser
checks. Build, lint, phase 3, phase 8, pagination/pool, bulk actions,
interactions, dashboard, role actions, inbox, session and browser print passed.
Static inventory now has 689 controls.

## OMEGA-029 · Directory write confirmation

tests/omega-directory-writes.js passed using isolated JSON and PostgreSQL
17.12. Simulated a delayed 503 with a duplicate submission, then verified
the successful retry from the employee API. Cancelled bulk status and
single delete operations sent no request. A concurrent removal yielded a
partial confirmation. Only the unconfirmed selection remained. An unrelated
ID in a deletion acknowledgement did not produce success. After a real
fixture deletion with a lost response, a fresh read showed an empty directory
and no second delete request. The bulk action regression had previously
matched an unrelated directory animation class when checking candidate
deletion. It now checks candidate confirmation and the scoped request.
The complete 43-command standard regression run passed again after these
changes, including phase 11 (73 checks). Inventory verification passed.

## OMEGA-030 · Shared employee lists

tests/omega-selectors.js used 501 synthetic employees. Verified a second-page
503, explicit search retry, last-record lookup, viewer profile routing,
a duplicated ID across pages, unavailable card controls, safe navigation
away, delayed replies after replacement, removals and a valid empty list.
The initial navigation assertion ran before the hash transition. Waiting
for dashboard readiness resolved that timing issue. Passed build, lint,
phases 3, 4, 6, 8, 11, pool/pagination and card approval checks. Browser
print, CSV workflows, directory writes and recovery, five-role actions,
interactions and record printing passed. Inventory now has 690 controls.

## OMEGA-031 · Employee record and card output

Before the fix a synthetic 503 left the previous employee visible in both
views. Chromium invoked print for that old record and created a PNG with
the new ID for the old card. With the repair, tests/omega-preview.js
observed no print, image or preview PDF request on failure. It covers
different IDs in responses, successful retries, delayed records, removed
photos and signatures, switching during PNG capture, normal image naming
and clearing the selection with search. Print and download interception
kept output in memory. Both views passed.

The one-page PDF text check, two matching card print runs, browser print,
selectors, session, five-role actions, directory writes and profile checks
passed. The layout run recorded 345 cases with no reported errors, overflow,
broken images or reported axe issues. All 43 standard commands passed.
Repeated build, lint, preview checks and phase 4 (34 passed) after the
last PDF guard and retry styling. Inventory verified with 692 controls.
No production data or physical printer used.

## OMEGA-032 · Staff editor and uploads

Opening an unavailable employee after a pending applicant retained the old
ID and Reject & Delete action. A delayed scan also replaced the next name.
Chromium now clears the previous ID, actions and photo on failure and
ignores mismatched and late data. tests/omega-editor.js passed retries,
late confirmations, invalid approvals, duplicate submissions, navigation
during a write, missing edit IDs, interrupted signature reads, late scan
data and delayed background removal after a real crop. Scan and background
responses were simulated. No provider received an image.

All 43 standard commands passed. Registration, inbox, selection, preview,
role actions, session, directory writes, record PDF, navigation, interactions
and workflows passed. The 345-case layout run reported no overflow, broken
images, errors or recorded axe findings. Inventory verified with 693 controls.
These checks cover browser state. A separate two-reviewer probe confirmed
that an approval followed by a stale pending deletion still returned 200 on
both JSON and PostgreSQL. See OMEGA-033 before rollout.

## OMEGA-033 · Competing registration decisions

On both disposable JSON and PostgreSQL fixtures, rejection of an already
approved registration returned 200 before repair. It now returns 412 and
leaves the approved record intact. tests/omega-edit-conflicts.js passed
missing and mismatched conditions, role denial, two simultaneous saves,
approval versus rejection, fresh approval and confirmed deletion. Each
race produced one winner. With OMEGA_BROWSER=1 both stores passed the
stale rejection and edit flow, draft preservation, reload, successful
save and approval through native validation. The first empty PostgreSQL
fixture lacked required department and designation options. Both setups
now add the same synthetic catalog through the classifications API.

All 43 standard commands passed along with editor, profile, status,
preview, session, directory writes, inbox, selectors, actions, documents,
registration and inventory checks. Database runs used empty loopback
fixtures. No schema or live data changes.

## OMEGA-034 · Profile actions and explicit card targets

Before repair an unavailable profile still displayed the previous name and
Revoke Card action. tests/omega-profile-dialog.js now passes failures,
mismatched responses, retry, late arrivals, dismissal, opening the correct
editor, old card filters and an unavailable target. No write occurred.
Document replacement and review including stale Chromium refresh
(OMEGA_DOC_BROWSER=1) passed on both stores. The PostgreSQL uncertain
commit fixture retained its bytes.

All 43 standard commands, profile dialog, selectors, editor, conflicts,
inbox, five-role actions, directory writes, preview, record and browser
printing, workflows, navigation, inventory and 345 layout cases passed.
OMEGA_BROWSER=1 selects the optional browser in some tests but is not a
valid engine name for omega4-interactions. Its corrected Chromium run
passed. A separate deleted-employee probe for OMEGA-035 returned 200 and
application/pdf on both stores when the browser supplied an old copy.

## OMEGA-035 · Single-card employee identity

tests/omega-card-export.js reproduced a PDF for a previously deleted row on
both JSON and PostgreSQL. Both stores now return 404 and reject mismatched,
missing, pending, suspended, archived and unauthorized requests. PDF text
contained the stored name instead of the old client copy. Browser selection
changes cancelled a delayed PDF. A fresh download sent an ID and succeeded.
All 16 in-memory QR and barcode checks in omega4-scan passed after installing
the missing optional zxing-cpp 3.2.2 decoder outside the repository.

The standard run passed 42 of 43 commands on the first attempt. The portrait
upload success message timed out once. Three isolated portrait reruns each
passed 25 checks without code changes. Preview, profile dialog, editor,
role actions, record PDF, browser sheets, print geometry, workflows and
inventory passed. Physical output remains unverified.

## OMEGA-036 · Browser PNG archive

The old browser download produced one ZIP when the second selected record
returned 503. In tests/omega-card-zip.js the repaired flow produces none
on that failure, wrong ID, suspension after preview, image rendering failure
or selection change. A real Chromium duplex capture produced exactly two
decodable PNG files for one selected employee. JSZip read the intercepted
in-memory Blob directly after the initial harness failed to fetch a blob
URL. The temporary capture node was removed and its object URL revoked.
Build, lint, phases 4, 6 and 8, actions, profile dialog, preview, server
PDF, browser print, print geometry, record printing, interactions and
inventory passed. This checkpoint covers the local browser ZIP action.

## OMEGA-037 · Browser card output

A Viewer saw five card output controls before repair. On Chromium the
Viewer and HR roles now see none in ID Cards and cannot invoke browser
card output from those handlers. ID Card Operator sees six. Test
omega-card-permissions passed current print and PNG, a changed name,
reload, suspension after preview, pending or suspended selection and
mixed-status sheet cancellation. All 43 standard commands passed including
portrait upload. Thirteen additional checks passed for preview, profile
dialog, checklist ZIP, browser print, record PDF, independent scans,
print geometry, selectors, role actions, interactions, editor, conflicts
and single-card PDF. Inventory verified. Directory ZIP remains separate
at this checkpoint. Its second-record failure produced one partial ZIP.

## OMEGA-038 · Directory card ZIP

Directory download still produced a partial archive on the second record
failure. Both sources now run the same capture checks in omega-card-zip.
Failed lookups, a wrong ID, suspension, failed rendering, a changed selection
and navigation away cancelled output. Both duplex captures preserved their
original archive names and contained exactly two decodable PNGs. The
directory run used the real checkbox, side selector and download button.
Build, lint, inventory, phases 3, 4, 6, 8, directory recovery and writes,
role actions, card permissions, preview and browser print passed.
The next designer probe found three output actions without a role guard.

## OMEGA-039 · Designer exports and main integration

The Viewer fixture initially exposed three designer export actions.
Chromium confirmed zero for Viewer and HR, three for Super Admin, and
blocked unauthorized export calls. The designer refused a suspended
employee, reloaded a changed name and discarded both sides after the
selection changed during the second capture. A real 300 DPI PNG decoded
at 638 by 1011 pixels in portrait or the reverse in landscape. The
server PDF used the selected employee ID without an employee payload.

Remote main at cd9085d failed Node syntax validation for public/sw.js
with an unexpected end of input. Removing the duplicate v31 section
restored the verified v32 file from e4543f8. Build, lint, inventory
(693 controls), omega-icons, omega4-worker with OMEGA_WORKER_FROM=31
and omega-designer-output passed on the integrated tree. The browser
verified offline styling, private request denial and online recovery.
The 43 standard regression logs predate the main integration.

## OMEGA-040 · Validate the designer ZIP against current employee data

The synthetic two-person duplex test reproduced the old name after a profile edit on 3b88b9f. After the repair all four filenames reflected the current records and the four decoded PNGs were each 638 × 1011 pixels in the selected orientation. A reversed selection, missing JSZip and later suspension each produced zero further downloads, released the capture node and restored the button. Viewer and HR actions remained unavailable. Chart drill-downs also use their visible label as the accessible name for the expanded accessibility pass.

## OMEGA-041 · Reject ineligible PDF rows and verify saved artifacts

Both stores rejected unscoped, unauthorized or malformed batches. One active employee rendered, with five excluded including a transfer. A changed byte caused HTTP 409. Status HTTP 503 released the browser button without downloading. Phase 6 passed 29 checks, including 490 accepted of 500, 124 pages, independent checksum and successful fixture verification, and a 14-person filtered browser job. Print defaults, sides and layout bounds passed.

## OMEGA-042 · Recover interrupted local employee and media updates

Passed omega-local-pair on a fresh synthetic JSON store. Eight forced exits across four publication boundaries, three diverging copies and two refused writes exercised recovery. A stopped copy restarted with the original administrator, active card owner, exact portrait and audit. The opt-in local import rejected missing rows, duplicate IDs and unresolved media and preserved users. Intake, registration, profile, edit conflicts, inbox, status and document checks also passed.

## OMEGA-043 · Validate production settings and require matching migration history

The production settings harness accepted the isolated configuration and rejected 37 unsafe configurations. All 40 audit checks passed. A production-only npm ci, dependency tree check and build succeeded in an isolated copy. Four direct invalid starts failed without printing the fixture keys. npm audit with and without development dependencies reported zero advisories. A missing local module reproduced an incomplete bundle, now detected at build. Verified read-only release checks on PostgreSQL 17 with fresh and legacy migrations 001–005. Empty source, unknown version and checksum drift are refused. No production migration, deployment or provisioning.

## OMEGA-044 · Enable public offline support and improve accessible navigation

Chromium 156 inspected 345 page, width and theme combinations with no measured element or page overflow, broken images or captured errors. OMEGA_WCAG=1 produced 46 scans with WCAG tags at 320 and 1440 px. Three chart label mismatches in both themes and widths cleared after the accessible name fix. Home passed 15 widths, four additional text enlargement widths at 125%, three axe checks and skip navigation. Inspected narrow Home and Offline renders with contact details masked. Worker upgrades from v26, v31 and v32, first-visit anonymous registration, offline POST refusal and keyboard reconnection passed. A reconnect timing failure prompted a delayed MIME check and four successful repeats. Navigation, simulated camera stream shutdown and Chromium zoom at 200% and 400% passed. Real device and screen reader testing remain open.

## OMEGA-045 · Use the selected design version and reconcile card eligibility

Independent review found mismatched indexed status, a stale photo reference, the wrong template dropdown and unchecked migration history. The release guard was corrected in OMEGA-043. Browser and API tests now cover the three remaining findings. On PostgreSQL, changing only the status column, canonical status or archive flag blocked both vector routes and marked staff detail ineligible for browser actions. A missing design version was refused. Designer batches use the active saved version and reject layout edits until saved. The required photo check rejects an API URL without embedded media. Phases 6 and 11 passed 29 and 73 checks respectively.

## OMEGA-046 · Rehearse a cold PostgreSQL restore

Passed a stopped-cluster restore on PostgreSQL 17.12. The disposable fixture first installed migrations 001–005 through the actual migrator. The server started twice through the read-only ledger guard. The matched snapshot and restored tree each matched all 1,458 original file hashes. Verified audit count, administrator access, ID ownership, exact photo, document and job PDF bytes and a distinct next ID. The original directory stayed separate. This is a local physical copy using the same database binaries, not a managed database or production recovery drill.

## OMEGA-047 · Read PostgreSQL reports in batches and exercise concurrent intake

The 50,000-row benchmark produced matching file bytes with one connection. See PERFORMANCE.md. JSON and PostgreSQL report workflows passed. Forced cursor failure confirmed rollback and client release, including disposal when rollback fails. After cold recovery, two simultaneous submissions of the same application to different web processes returned 200 and 409. Exactly one employee and card were retained.

## OMEGA-048 · Keep the batch design and orientation tied to the current view

A clean install at e1f8333 passed 43 standard commands. Visual review at 390px found a clipped orientation label despite zero page overflow. The selector now fits all labels and the revised layout harness measures actual option text. The 345 cases including 46 WCAG tag scans passed again. A static comparison to 3b88b9f flagged fewer selector references in the offline status and batch template code. Restored immediate feedback during reconnect, ensured active card view selection and cancellation of stale sheets, then confirmed the original six-page comparison unchanged. Chromium exercised cross-view selection, a mid-load design edit, actual duplex ZIPs, reconnection and worker upgrade. All 16 independent raster and code checks for final browser and vector output passed.

## OMEGA-049 · Integrated review and reproduction

The final implementation is 8259934 on omega/full-platform-upgrade. Node
24.22.3, npm 11.19.1, Debian 13, Chromium 156.0.8078.79, Playwright 1.62.1
and PostgreSQL 17 were used with private synthetic stores. All test servers
used loopback. No live employee store, providers or deployment was used.

- A fresh clone at e1f8333 installed 265 packages with npm ci. The 43-command
  suite passed there and again on the final implementation. The suite comprises
  build, lint, test, test:security, test:audit, test:print, test:phase2 through
  test:phase11 and 27 other root verify scripts. Each additional script ran
  under scripts/safe_test_runner.js. Security passed 84, audit 40, QR 45,
  bulk 29 and phase 11 passed 73. The Gemini suite explicitly skips live calls.
  npm warned about future install-script approval for bcrypt. Native loading
  passed. No approvals or dependency versions were changed.
- 42 additional safe-runner invocations passed during integration. This count
  covers tests/omega*.js excluding layout, migrations and pg-restore, with
  omega4-print run twice. It includes an inventory-only contracts run. The
  separate comparison against 3b88b9f passed after the OMEGA-048 changes.
  Reran affected browser, offline, print, scan, report and restore paths
  after follow-up changes. Page comparisons cover six HTML documents.
- The full 345-case layout sweep with 46 extended axe scans passed, including
  the final text-fit check. Widths in CSS pixels were 320, 360, 375, 390,
  412, 430, 480, 768, 820, 1024, 1280, 1366, 1440, 1920 and 2560. The
  matrix covered five standalone pages and nine views in two themes.
  The separate Home check covered 15 widths. No monitored overflow,
  broken visible images, captured errors or axe violations were reported.
  Home, offline recovery, dashboard, card controls and the template toolbar
  were visually inspected. Captures with synthetic records remain outside
  Git. Regenerate them with the layout harness for a current comparison.
- This round used Chromium. The official Playwright browser downloads for
  Firefox and WebKit returned HTTP 403 on retry. OMEGA-021's cross-engine
  session results are historical. Current cross-engine coverage is open.
- 13 isolated PostgreSQL runs passed using separate fresh vsa_test_ databases
  for migrations (empty and legacy), actions, inbox, documents, registration,
  directory, directory-writes, edit-conflicts, reports, card-export, status
  and shutdown. The report and card suites also passed after their final
  changes. The independent stopped-cluster restore passed twice with the
  two-worker extension. The benchmark and 16 independent code scan outcomes
  are recorded in PERFORMANCE.md and OMEGA-048 above.
- Verified all 107 route method/path pairs against the route inventory and
  checked the regenerated list of 693 static control declarations. Counts
  describe source coverage, not an assertion of exhaustive runtime behavior.

### Repeat with disposable data

Start from [README](../../README.md) and [the clean setup](START_HERE.md).
Use the safe runner for each extra test, e.g.
`node scripts/safe_test_runner.js tests/omega-browser-print.js`.
Run servers sequentially. Use an external QA installation of Playwright and
axe-core on NODE_PATH and point CHROME_PATH at Chromium. See the
[historical harness instructions](../omega4/REGRESSION_REPORT.md#reproduction)
for optional Python scan prerequisites. The scanner requires PyMuPDF, Pillow
and zxing-cpp. Use OMEGA_BROWSER=1 only for directory, inbox, registration
and edit-conflicts, and OMEGA_DOC_BROWSER=1 for documents. For browser engine
selection use the names listed in DEPLOYMENT.md.

Use a new absolute OMEGA_CAPTURE directory and OMEGA_WCAG=1 for the full
layout pass. Provide different OMEGA_PRINT_FILE paths and pass the first
as OMEGA_PRINT_REFERENCE to the second. Set OMEGA_WORKER_FROM to 26, 31
or 32 in a full clone. For static contract comparison use
`node tests/omega4-contracts.js /absolute/path/to/3b88b9f-checkout`.
Use [DATABASE](DATABASE.md) for PostgreSQL tests. Never repurpose any
retained application database or pass production settings to a test.

## OMEGA-056 · Render startup regression

The owner supplied the failed fc50b7c log. Render built with npm install
and Node 26.15.1. The process stopped at PUBLIC_ORIGIN validation. A
synthetic environment using the earlier Render template reproduced the
exit on Node 24.22.3. Setting the origin alone exposed proxy and directory
requirements locally. Only the first error was observed on the host.

At 840f9ac the 43 standard commands passed, including build, lint,
security, audit, print and phases 2–11. The release harness passed the
original 37 refusals plus Render checks for precedence, proxy settings,
missing and invalid mounts, secrets and strict preflight. Reproduce with
`node scripts/safe_test_runner.js tests/omega-release.js`.

For the additional cold restore test use a clean checkout without .env,
OpenSSL and PostgreSQL with TLS support. Set OMEGA_PG_BIN to the absolute
PostgreSQL bin directory. Run
`OMEGA_RENDER_SMOKE=1 node scripts/safe_test_runner.js tests/omega-pg-restore.js`.
Only a newly created loopback cluster is used. PostgreSQL 17 passed the
restore and two production-mode child starts with a disposable certificate
and verified TLS. Both passed health, secure login, rejection of an
untrusted origin and anonymous upload refusal. Without storage, authenticated
file operations returned 503, signed links and job download URLs were absent.
With synthetic private directories and a custom origin, the original
document bytes and saved PDF downloaded successfully. The workspace
network policy blocked public health requests. No hosted pass is claimed.

## OMEGA-057 · Emergency console and Render restart

Render built 4d8da98 and passed origin validation. The owner supplied the
first error showing KILL_SWITCH_KEY validation stopped the instance.
Reproduced both possible conditions with synthetic keys on Node 26.15.1.
The hosted secret was never inspected. An offline startup against a closed
loopback port confirmed the repaired process identifies the connection step.

All 43 standard commands passed. On Node 24.22.3 and Node 26.15.1, the safe
runner passed omega-release, omega-diagnostics and the OMEGA_RENDER_SMOKE=1
restore drill documented above. Five production-mode boots per version tested
missing, short, reused and separate keys, then a restart after a deliberate
site shutdown on the disposable PostgreSQL database. Invalid keys produced
no console cookie and no permission to set or toggle site state. Staff login
worked while the site was enabled. A valid key created a private control
session. A subsequent restart with an invalid key preserved the disabled site.
Captured output contained no fixture keys or database password. Hosted
deployment success remains unconfirmed.

## OMEGA-058 · Organic search

Baseline 96ddb25, application b91c921 on omega/organic-search-visibility.
See [SEO-IMPLEMENTATION.md](../../SEO-IMPLEMENTATION.md) for the full methods,
per-page results, operator steps and external limits. Lighthouse 13.9.1 with
Chromium 156, three local mobile runs per homepage, measured median LCP
4.36 s before and 1.13 s after. Transferred bytes fell from 774,345 to
138,609. No field performance, Google ranking or live verification is implied.

43 standard commands and 42 additional invocations passed. The dedicated
SEO test validated six documents, 17 local targets, XML, structured data,
enquiry links, 24 layouts, 12 axe scans, privacy and mocked analytics.
Compared the six-document UI contract against 96ddb25 and verified the v33
worker upgrade. Fixed AVIF MIME handling and mobile detail page margins.
The earlier worker fixture lacked a required versioned accessibility sheet,
and the raw contract scan missed the new rendered head. Corrected both
and retested. The portal retains its original card loading indicator.
URL checks through this workspace's proxy returned 403 before reaching the
official site. No direct Google account changes or live queries were made.

The clean production dependency build passed. The QA-only pdf-parse import
required the separate development package path for the TLS restore harness.
The rerun on Node 26.15.1 passed with an isolated cluster on loopback and
the unchanged production bundle. All data was synthetic.

## OMEGA-060 · Run the PostgreSQL recovery drill on authenticated loopback TCP

Started from the verified GitHub main commit bbb27e4. The prior head
96ddb25 is its first parent and the PR #9 tree matches 33b70b3. Used
a clean Node 24.24.0 install, npm ci and synthetic data. No earlier drafts
were carried over. The baseline passed 42 of 43 commands. Phase 6 recorded
932 ms during concurrent work and stopped after the download check.

The initial cold restore could not open a Unix socket in this environment.
The fixture now listens only on 127.0.0.1 with password authentication.
Run OMEGA_RENDER_SMOKE=1 with OMEGA_PG_BIN and the safe runner as in
DATABASE.md. PostgreSQL 17.12 passed recovery with 1,460 file hashes,
TLS startup, mounted and unmounted cases, console state across restarts,
and simultaneous intake creating one record and one card. Nine separate
fresh clusters passed migrations, status, documents, reports, inbox,
directory, edit conflicts, registration and shutdown. No live systems used.

## OMEGA-061 · Let pending requests run between expensive PDF faces

On the merged baseline, the concurrent 500-card run exceeded the existing
500 ms threshold. The repaired renderer passed 29/29 phase 6 checks with
28 successful probes, 490 valid records, 10 fixture failures, 124 A4 pages,
a matching file checksum and correct QR resolution. See PERFORMANCE.md
for five alternating timer trials per build and the observed throughput
tradeoff. Lint, build, print sides, seven fitting sheet combinations,
shutdown with an accepted export and browser selection checks passed.

## OMEGA-062 · Fit the dashboard group controls in Firefox and extend local three-engine coverage

QA installation outside the production dependencies. With OMEGA_BROWSER
set to chromium, firefox and webkit, run tests/seo.js, omega-home.js,
omega-dashboard.js, omega-session.js, omega4-interactions.js and
omega4-print.js through the safe runner. Set a fresh OMEGA_PRINT_FILE
for each print run. Chromium 158.0.8127.0, Firefox 162.0.1 and WebKit 27.2
passed these six scripts per engine after the Firefox correction.

Firefox at 320×812 initially clipped Department and Designation. Inspected
the corrected two-column captures in Firefox and WebKit. Confirmed controls
at 14 widths in two orientations, server failures and retries, keyboard
navigation, staff session changes, search, reports and print geometry.
Home passed 15 widths, 125% text enlargement at four widths and three axe
checks per browser. Each engine also exercised the six public pages across
24 layouts, 12 axe checks and 17 internal link targets.

The earlier consent test navigated to the official address with interception
and was stopped by automatic review. The replacement navigates to the local
fixture only. It verifies the inactive local tag in each browser and runs
the actual consent script in a network-free Node context with synthetic DOM
events for privacy preferences, opt-in, contact intent and withdrawal.
External tracking and real assistive technology remain untested.

## OMEGA-063 · Release stale camera streams after cancellation, denial or page exit

Reproduced in Chromium before the fix. Canceling a lens change before
the new stream arrived reopened the camera dialog. Camera requests now
have a sequence number and obsolete responses stop their tracks. Cancel,
page exit and a gallery crop detach the video source. A denied switch
closes the dialog and keeps the upload alternative available.

With OMEGA_BROWSER set to chromium, firefox and webkit, run
`node scripts/safe_test_runner.js tests/omega-camera-lifecycle.js`.
All three passed with generated canvas streams and no camera permission.
Checked delayed cancellation, denial feedback, track state, a 480 × 640
crop, Escape, focus return and page exit. Existing registration tests with
browser enabled passed on JSON and a fresh PostgreSQL store. Smart capture,
onboarding, signed upload, CSV, build and lint passed. Real devices remain
an owner acceptance step.

## OMEGA-064 · Reconcile the merged baseline, local regression results and release limitations

From bbb27e4 the baseline passed 42 of 43 standard commands. The repeat
sweep passed 43 of 43, including build, lint, security, audit, print,
phases 2–11 and all remaining root verify_*.test.js scripts through the
safe runner. The 500-card paired probe maximum on the sweep was 206 ms.
After the camera fix the affected registration checks were rerun. Further
repeats passed acceptance 24/24, phase 6 29/29 (175 ms maximum) and
phase 11 73/73. External services were excluded.

The integrated print, sheet, browser print, card export and designer tests
passed, including the 300 DPI ZIP, mirrored sides and cleanup. Scanning
passed 16/16 digital cases. Graceful shutdown and card export passed on
disposable PostgreSQL. The preflight harness refused all 37 negative cases.
Public entry, icons, and worker upgrades from 26, 31, 32 and 33 to 34
passed. The inventory matched all 693 static control declarations.

With OMEGA_WCAG=1 and a fresh absolute OMEGA_CAPTURE directory,
tests/omega4-layout.js measured 23 cases × 15 widths for 345 results.
There were zero observed page or monitored control overflows, broken
images or captured page errors, and zero violations across 46 extended
axe scans. Inspected light and dark mobile dashboard images and grouping
controls at 320 px. Retained no screenshots, raw test logs or personal
records in Git. The camera follow-up changed scripting only.

Latest verified application code is 9b3911a. Compare the tip against the
remote as in RECOVERY.md. The closing checkpoint changes documentation only.
