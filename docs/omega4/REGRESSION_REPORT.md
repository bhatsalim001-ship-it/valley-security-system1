# Regression evidence

## Baseline

Isolated local JSON storage, synthetic records, Node 24.24.0, npm 11.21.3. npm ci completed. Lint, build, test (24), test:security (84), test:audit (40 JSON), test:print (single, A4, front default, back, duplex, orientation, queued job) and test:phase2 through test:phase11 passed. Phase counts in order were 51, 52, 34, 45, 21, 23, 28, 26, phase 10 acceptance passed, 73. Counts across suites overlap.

First pass failed in phases 3, 4, 5, 8 and 11 because /usr/bin/chromium pointed at an absent executable. Phase 9 requires an existing gitignored employee_images folder. Reruns used a working CHROME_PATH to Chromium 158 and an empty directory in the disposable checkout. No assertions edited. No production DB, migrations, live services or physical printers used.

Optional layout capture needs playwright and axe-core in a separate QA install on NODE_PATH, a working CHROME_PATH and OMEGA_CAPTURE set to a new absolute folder outside the repository. Run node scripts/safe_test_runner.js tests/omega4-layout.js. The harness visits only its own fixture, blocks the worker to measure source independently and records desktop axe findings, per-width overflow, visible image failures and console errors. Stock phase tests cover worker behavior. Review nested overflow separately from root scroll.

## Final checks on the redesigned interface

The project ran against disposable JSON fixtures only. The final application code is at 11bd6d3. The full npm run was repeated after the print isolation change. A check passing means its assertions passed in the described environment.

|Check|Result|
|---|---|
|npm ci, npm run lint, npm run build|Passed. Release validator checked 76 JS files on the last build, seven inline scripts, ten package assets and native module loading.|
|npm test, npm run test:security, npm run test:audit|Passed 24, 84 and 40 respectively. The audit used JSON mode.|
|npm run test:print|Passed CR80 and A4 single, front, back, two-sided, orientation, page order and queued defaults.|
|npm run test:phase2 through test:phase5|Passed 51, 52, 34 and 45 checks.|
|npm run test:phase6 through test:phase9|Passed 29, 30, 28 and 26 checks. Repeated phases 6 and 7 on the reference with working Chromium also passed 29 and 30. The earlier lower totals omitted browser coverage.|
|npm run test:phase10, npm run test:phase11|Acceptance suite passed and phase 11 passed 73 checks including a 22-step employee lifecycle and 16-step design workflow.|
|Standalone files through scripts/safe_test_runner.js|Passed verify_portrait_studio.test.js (25), verify_phase2_deployment_ui.test.js (61), verify_phase3_onboarding_portal.test.js (66), verify_phase6_designer_interface.test.js (20), verify_phase7_print_pipeline.test.js (21), verify_directory_pagination_and_pool.test.js (32), verify_batch_print_project.test.js (11 individual passes, despite an outdated 10 in its closing text) and verify_project_designations.test.js (12).|
|Optional OMEGA checks|Contract inventory, interactions, layout, navigation sample and print comparison ran successfully. See limitations and the existing barcode warning below.|

## Feature preservation

P numbers refer to npm phase targets. The evidence mixes source, browser and server checks. Partial means specific behavior remains unverified.

|Feature|Baseline behavior|UI dependency|Proposed change|Test|Result|
|---|---|---|---|---|---|
|Authentication and logout|Validate, open session, redirect and confirm exit|login-form, logout, confirmation|Clarify fields and identity|Interactions, security, audit|Passed locally. External Google login unverified.|
|Permissions and storage|Server enforces roles, signed reads and session expiry|User widget, gated admin panels|Remove duplicate visible role placeholder|Security, audit, P7–9, P11|Passed tested gates. No change to auth or storage code.|
|Routing, theme and search|Hash routes, saved theme, suggestions|Drawer, global-search, theme toggle|Active state, keyboard selection, Escape and focus return|Interactions, layout, P11|Passed including tapping the drawer and returning to the same hash.|
|Notifications, prompts and dialogs|Alerts, pending submissions, confirmation, history|Popover, modal containers, buttons|Reflow and focus states|P3–8, P11, interactions|Alerts open and Escape closes. Logout, duplicate and template dialogs passed. Partial coverage of nested prompts and toasts.|
|Dashboard and analytics|Summary counts, breakdowns and drill-down|KPI IDs, six dimension tabs, filter handlers|Reflow, Enter and Space activation|P3, P8, interactions|Passed active status and district drill-down, totals and chart switching.|
|Directory and profiles|Filter paged results and open profiles|Criteria form, grid, list, paging|Named inputs, wrapped search and action controls|P3, P11, directory and interactions|Passed search, list switch, next page, duplicate resolution and history.|
|Employee create, edit, status and archive|Preserve nested data, status history and duplicates|Employee form and profile actions|Title, field groups, responsive inputs|P2–3, P5, P11|Passed mixed API and browser lifecycle, partial update, suspension and archive. All manual edit paths were not replayed.|
|Private documents and media|Upload, verify, retain versions and access restrictions|Document tab, file inputs, status controls|Larger controls, legible feedback|P7, P11, portrait tests|Passed Chromium upload, rejection, history and verification. Live OCR provider unverified.|
|Deployment projects|Filter, share, approve candidates and archive|Projects, QR and candidate dialogs|Reflow summaries and empty state|Deployment and designation checks, layout, P11|Passed project API checks and route checks. Partial UI coverage of approval and sharing.|
|Public onboarding|Project and general submissions, photo, consent|Registration form, camera, crop and state panels|Readability, keyboard close and focus|Onboarding, P11, crop inspection|Passed synthetic submissions and crop dismissal. Real cameras and permission prompts outstanding.|
|Photo invitation|Token-gated picture selection and upload|Upload actions and progress message|Clearer instructions, feedback and invalid state|Layout, portrait tests, P11|Partial. Missing-ticket screen checked. Successful signed invitation on a real device outstanding.|
|ID selection and lifecycle|Select, preview, renew, replace and revoke|Checklist, sides, date and action controls|Separate preview focus and batch selection|Interactions, P4–6, P11|Passed Space preview with zero selected rows, side switches, replacement, revocation and filtered batch.|
|Templates and customization|Create, arrange, save, reload, version, export|Visual canvas, tools, preset and history dialogs|Wrap toolbars, preserve coordinates|Designer, P4 and P11|Passed front and back editing, dimensions, resize, restore, version and portrait export. All preset combinations unverified.|
|Single PDF, print and QR|Front by default, back and both optional|Side controls, renderer and print sheets|Screen surround and unprinted toolbar|Print, P4–5, P11, geometry|PDF checks and QR decode passed. Direct browser barcode warning below.|
|Batch and sheets|Filter, queue, report partial failures, download|Selection, bulk modal, progress and jobs|Stack controls and allow preview scrolling|P6, batch and pipeline checks|Passed. A 500-entry fixture produced 490 successes and 10 expected failures, 124 A4 pages and a valid QR for the last rendered entry. Browser batch succeeded 14/14.|
|Public card verification|Show masked verdicts and expiration state|portal-content, headings and messages|Refine hierarchy and wrapping|P5 and P11|Valid, suspended, malformed and revoked card flows passed in the fixture.|
|Employee record|Filter, select and print official form|Checklist, preview and letterhead|Keyboard scrolling and print isolation|Interactions, print comparison and record-print|Selection, print bounds and two-person isolation passed. Physical alignment pending.|
|Reports and downloads|Choose scope, compile and export CSV|Filter and preview cards, export button|Group filters, emphasize compile|Interactions, contracts|Active report selected and preview shown. CSV contents and every filter permutation unverified.|
|Settings and administration|Profile, export, provider, classifications, roles, audit, jobs|Gated panels and action buttons|Readable panels and focused fields|P8, P9, layout|Role creation, audit and job filters passed in fixtures. Live provider, backup and restore not exercised.|
|Offline and service worker|Allowlisted public cache, sensitive calls fail closed, retry|Worker, retry and home button|Refresh static cache and clarify recovery|P9 and layout|Cache restrictions and page render passed. Installed-device update and actual network handover unverified.|

## Employee record privacy check

Chromium’s direct Print Preview originally drew the prior ID card and the staff selector before the selected record. A separate test chooses one synthetic employee for a both-side preview, then a different employee for the record. It uses both application print buttons, intercepts the native print request and reads Chromium’s A4 PDF in memory. The new test fails against the reference. The record had three pages and included the previous name. On the branch, it has one page for the selected employee, includes the HR signature label, and excludes the other employee and screen controls. The layout still permits additional pages for longer content.

The old non-bulk CSS restored the card view even in record mode, and only recognized an obsolete form wrapper. A scoped print rule in public/styles.css excludes the other views, controls and header. It removes decorative chrome, reduces the outer vertical padding and keeps the signature footer together. The side toggle stays in the same layout position but becomes invisible on printed ID pages. Official wording and form data did not change.

In a separate local comparison, Playwright printed the same sample using print backgrounds and CSS page size. PyMuPDF rasterized the A4 area below the first 100 pt (rectangle 0,100 to 595,842) at 144 dpi. Front, back and both-side card areas matched the original pixels exactly. The upper toolbar area intentionally changed. Both sides in **browser preview** appear beside each other on a single sheet. This is a separate path from the two-page vector PDF. Only the selected samples were compared. Temporary PDFs, raw logs and screenshots are excluded from Git.

## Investigations and residual risk

- An opening transition temporarily reduced the measured height of a target to 43.7 px. Removing the scale effect restored stable hit targets. Repeated phase checks passed. A mobile overlay intercepted pointer actions during early validation. The drawer layer and focus behavior were corrected and retested by keyboard and actual pointer click. In-app navigation back to an unchanged hash was also retested.
- Two interaction reruns timed out while sending Enter immediately after changing hash routes. The harness could address a control before the target view became visible. It now verifies visibility and focus before pressing Enter and checks that the selected name actually appears in the record. Three consecutive runs passed with the stronger assertions. The two-person print check passed again.
- The old standalone directory test looked for app.js?v=30.0. It now requires the full deferred v31.0 script tag after cache versioning. Existing checks remain. The new contract scanner initially matched prose as a form attribute. It now scopes field matching to tags. No lost literal hook from the reference was detected. Computed selectors still require browser coverage.
- See [layout.csv](evidence/layout.csv). At 1440 px, ten selected axe rules across 23 states found 143 contrast, 22 label and four keyboard-scroll node occurrences on the baseline, zero on this branch. Counts include repeats across themes. Tested rules cover contrast, labels, buttons, links, selects, ARIA values and permitted attributes, scroll focus, image alternatives and nested controls. Axe findings and panel overflow require reviewing the output. The layout script asserts on root overflow, broken images and console/page errors. No full conformance claim.
- [Before](evidence/print-before.json) and [after](evidence/print-after.json) use the same default synthetic card. The HTML screen card remained 500 × 320 CSS px at five widths. Under print media it measured 325.031 × 204.094 CSS px, about 86 × 54 mm. Front QR was 54 × 54 on screen and 49.125 × 49.125 in print. Sampling too early during a media switch gave unstable QR measurements. Waiting for fonts and 400 ms stabilized both reference and branch. The letterhead on screen reflowed from 692 × 1249 to 752 × 1233, while the print-media element remained 1016 × 1034 CSS px in both. Element bounds alone cannot verify pagination or margins.
- **Release hold for browser printing.** On both revisions the default back barcode canvas measured 158 × 36 px on screen and **0 × 36 px** in Chromium print emulation for back and duplex. Equality with the baseline preserves a potential existing defect. Verify the actual print path using synthetic front, back, duplex, portrait, landscape, bulk and letterhead samples. Check barcode and QR scans, margins, text, photos, page breaks, flip edge and physical scale. Record the printer and driver. Investigate separately before live issuance. PDF results alone cannot resolve this concern.
- Hardware, screen readers, other browser engines, actual browser zoom, PostgreSQL, external integrations, exhaustive artwork comparisons and production behavior remain unverified. No known failing automated assertions remain in the runs listed above.

## Reproduction

Use disposable checkouts, Node 24, the lockfile, an empty employee_images directory and a working CHROME_PATH. Keep database connection variables unset. Install Playwright 1.62.1 and axe-core 4.14.1 outside the application and expose them on NODE_PATH for the optional checks. Work from the repository root. Run `node tests/omega4-contracts.js /path/to/reference`. For each other omega4 script use `node scripts/safe_test_runner.js tests/omega4-interactions.js`, substituting the requested filename. Run one server at a time. For comparisons, copy the optional tests into the disposable reference only. Give the layout script a fresh OMEGA_CAPTURE directory per run. Give the print script a new OMEGA_PRINT_FILE path on each run and set OMEGA_PRINT_REFERENCE to the first output on the second run. Keep raw captures, logs and temporary files out of Git.

## Continuation print investigation

Reproduced on 2d1144b with the same synthetic VSA-9101 fixture. Chromium 156 on Linux matched the prior omega4-print.js reference. The default landscape artwork uses a 500 × 320 grid. The print stylesheet constrains the outside to 86 × 54 mm while the back details still start at x=312 CSS px with a 16 px right inset. No width remains inside the border. The front QR extended below the frame and the front barcode extended beyond its right edge. Portrait used a different class for the back, leaving it at screen size, and the front barcode sat below the clipping boundary.

A4 PDFs from the browser print button and CR80 files from the isolated export endpoint were rasterized at 300 dpi with PyMuPDF and scanned with ZXing-C++ 3.2.2. Neither landscape browser face yielded a scan. The portrait front yielded a QR only. The oversized portrait back yielded Code 128. The vector export yielded front QR codes in both orientations but no back barcode. Its renderer drew individual character bits without a barcode symbology. Page count, text and bounding boxes alone missed these defects.

### Browser print repair

For the Organic Wave front and Luxury Mountain back, the wrapper now reserves the physical space and the complete fixed artwork scales into it. The direct and project paths retain 86 × 54 mm or its rotation. The designer sheet uses its existing 85.6 × 54 mm grid. Reserved QR widths are 13 mm landscape and 12 mm portrait. The CSS compensates for the scale on the front barcode. The back barcode now occupies its original design slot. No changes to screen artwork, stored templates, payloads, PNG capture or page grid settings.

The [repaired geometry](evidence/print-repaired.json) retains the screen and record measurements. The landscape print frame is 325.039 × 204.094 CSS px. Scale calculation and layout rounding differ by under 0.01 px from the old outer dimensions and QR size. Back and combined barcodes are 102.712 × 22.961 CSS px. The harness now rejects missing, zero-size or clipped codes. Compare new runs to print-repaired.json. The historical print-before.json and print-after.json intentionally retain the defect.

Chromium A4 output from the real print buttons passed 300 dpi decoding for front, back and combined in both orientations. Combined pages decoded two copies of the fixture ID and one verification QR. Three distinct back IDs decoded on each of the designer's 8-up and 9-up sheets. The separate two-person record test and npm run test:print passed. No physical printer used.

Run the optional tests/omega4-scan.js through scripts/safe_test_runner.js with Playwright on NODE_PATH and python3 on PATH. For the independent PDF scan, install PyMuPDF 1.26.6, Pillow 13.0.0 and zxing-cpp 3.2.2 in a separate QA environment. The helper reads in-memory synthetic PDFs only. Browser and PDF-tool dependencies are outside the application.

### Vector PDF repair

The independent scan failed on ddd156f with a missing Code 128 value. services/cardPdfRenderer.js now uses the existing JsBarcode object renderer for module data, joins adjacent black modules into vector rectangles and reserves quiet zones within the original box. It supports the designer's Code 128, Code 39 and EAN-13 choices. Invalid format or payload combinations reject PDF generation with a data-free renderer error. Review custom templates before bulk use, particularly numeric-only EAN-13. Removing the old pseudo-bars means an invalid setting can now prevent an export.

The expanded tests/omega4-scan.js passed landscape and portrait CR80 duplex export, three distinct employees on a mirrored A4 sheet, all three custom formats and invalid EAN-13 rejection. The original front QR and the back Code 128 decoded to the intended ID. A 300 dpi pixel comparison on the default fixture found identical fronts. Back differences were confined to the bars at x=658–941, y=317–376 landscape and x=143–492, y=687–755 portrait. Lint and npm run test:print passed. Phase 6 passed 21 checks including 490 successful entries, ten expected failures, 124 A4 pages and last-entry QR verification against the local server.

### Drawer, photo and CSV checks

Firefox 153 opened the drawer at 320 px but left keyboard focus on the toggle. A focus trace showed the active link was still hidden. Deferring by one frame did not repair it. Removed a legacy transition on every property and disabled inherited visibility transitions inside the reduced-motion drawer. The full tests/omega4-interactions.js fixture passed on Chromium 156 and Firefox 153 with reduced motion, including Enter, Escape, pointer navigation and sign-out. Set OMEGA_BROWSER=firefox for Playwright Firefox. The previous Chromium runs had missed this engine-specific timing issue.

The new tests/omega4-workflows.js issues a real signed invitation from a test administrator. A separate touch-enabled 390 px context loaded it, removed the ticket from the address bar, chose and saved a synthetic PNG, then rejected link reuse. The file came from an automated chooser. No physical camera was connected.

The test also reproduced CSV truncation at the first # in a quoted name. The old data URL treated the suffix as a fragment. The export now downloads a UTF-8 Blob and revokes its object URL. Filename, quoting, CRLF and column selection remain intact. The master list and three active/inactive and department cases matched the selected records and displayed cells byte for byte in Chromium.

### Follow-up verification on 6711a50

Repeated npm ci, lint, build, test, security, audit, print and phases 2–11 plus all eight supplementary suites listed above. Chromium did not expose the phase 8 test target in the restricted runner. The phase 6 and 7 totals initially omitted browser checks. Rerunning the unchanged scripts with a working headless process yielded 29, 30 and 28 passes for phases 6–8. The remaining totals matched the earlier full run. The README's separate PostgreSQL audit passed 40 checks on a new loopback PostgreSQL 17.12 cluster. It was shut down and the temporary fixture removed.

The previous worker from 2d1144b was installed on a temporary loopback origin and updated in place by tests/omega4-worker.js. Chromium removed the old cache, served the new stylesheet offline, returned 503 for the private API without caching it, showed offline recovery on a protected navigation and returned to login on reconnection. This uses a real browser worker with simulated network loss and an initially stubbed shell. Use a full Git clone. tests/omega4-zoom.js sets native zoom in fresh profiles, verifies pixel ratio and viewport and checks all 14 pages or routes. Both 200% (720 × 406) and 400% (360 × 203) passed the monitored overflow checks and drawer navigation.

The 276-layout rerun on Chromium 156 found 62 reference samples with nested overflow and zero on the branch. The earlier Chromium 158 reference reported 64. Both runs counted 169 reference axe node occurrences and zero on the branch for the same ten rules. No root overflow, broken visible images, console errors or page exceptions were reported. The navigation and text-enlargement harness passed. An extended designer print probe found that the front of the mirrored 8-up and 9-up sheets still cropped the QR region outside the paper frame. The earlier designer checks covered backs only.

### Mirrored designer output

The fixed-grid class emitted by generateUiceCardHtml marks 500 × 320 and rotated 320 × 500 layouts. The print wrapper now fits these faces into the original sheet cells and leaves canvas sizing to the QR element's own artwork. Other designer dimensions do not receive the class. The test now decodes both pages and uses horizontal code locations to verify that a back lands in the mirrored column for its matching front ID.

In the initial 8-up and 9-up captures no front QR was readable and three back barcodes per page decoded. After the repair all three QR codes and all three back barcodes decoded in each sample and mirrored correctly. The equivalent vector 8-up and both back-only browser sheets passed too. This tests three populated slots, not printer feed or physical alignment.

### Camera and final rechecks

The new tests/omega4-camera.js found dismissed controls still visible to keyboard navigation and lost focus after a camera capture opened the cropper. In public/register.html, inactive overlays now leave the tab order and both dialogs share the original opener. A 390 px Chromium context with a synthetic camera passed Enter, Escape, focus restoration, stream shutdown, snapshot and opening a 480 × 640 portrait in the cropper. The test cancels the crop. It grants permission only on the temporary fixture. Hardware permission prompts and device rotation still need review.

After the designer change, all 16 npm targets and eight standalone suites were exercised again. Phase 6 failed one 500 ms responsiveness limit at 509 ms while raster scans ran in parallel. With the same assertion, a separate run passed 29 checks with eight health probes and a 342 ms peak. The concurrency observation remains relevant for load testing. After the camera change, lint, build (81 JS files, seven inline scripts, ten package assets and native module loading), phase 9 (26), onboarding (66), camera, v26 to v30 worker migration, native zoom and the full layout run passed.
