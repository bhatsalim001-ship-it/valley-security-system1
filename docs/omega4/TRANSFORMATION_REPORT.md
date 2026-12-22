# Valley Security System · transformation report

**Decision on 22 December 2026** — Submit for human review. Keep the release on hold for direct browser printing, physical samples and manual checks. No merge or deployment.

## Scope and result

Work started from main at `f7934f4ab848f58ae8dd9b992a081a519a0ee321` on `omega4-premium-ui-ux-transformation`. Application code through `11bd6d3` covers nine authenticated views in two themes and five standalone pages. The [baseline](UI_UX_BASELINE.md) maps entry points, users, dependencies, dialogs and functional risks. [Design conventions](DESIGN_SYSTEM.md) explain the palette, typography, spacing, breakpoints, motion and fixed output constraints. The historical design specification remains available for comparison.

The most frequent operational problems in the reference were a crowded header, a duplicate role, tight filters, small controls, low-contrast light panels and previews that did not fit narrow screens. A separate print comparison found that printing an employee record after a card preview could include someone else's card. This was reproduced on the original revision and corrected in the branch.

|Area|Implementation|Files under public/|
|---|---|---|
|Foundation|Use the existing local font and brand assets, shared colors, form states, target sizes and reduced motion. Limit the dedicated admin sheet to screens.|accessibility.css, obsidian.css, index.html|
|Navigation|Display the signed-in account once. Separate search on narrow screens. Support Escape, keyboard suggestions, focus return, current view, skip link and return from KPI shortcuts.|app.js, index.html, obsidian.css|
|Operations|Reflow dashboard panels, analytics tabs, employee cards and list, staff registration, deployment controls, reports, settings and feedback. Keep totals, filters and permissions intact.|app.js, index.html, obsidian.css|
|Specialist tools|Separate card preview from batch selection. Make employee, card and letterhead areas keyboard accessible. Wrap studio controls and retain fixed artwork coordinates.|app.js, index.html, obsidian.css|
|Public interfaces|Restyle administrator access, self-registration, verification, photo invitation and offline recovery. Add camera and crop dialog focus handling. Preserve existing cancel and submission handlers.|login.html, register.html, verification.html, upload-photo.html, offline.html, accessibility.css|
|Caching|Use the versioned screen assets, deferred app.js v31.0, styles.css v24.0 and worker generation v26. Include shared public styling in precache. Retain sensitive request exclusions.|index.html, sw.js and the public pages|
|Print privacy|Limit record mode to the selected form, suppress the staff selector and screen-only buttons, and keep signature lines together. Preserve card artwork bounds and PDF generation.|styles.css, index.html|

No server, SQL, migrations, services, package files, deployment configuration, tracking or new third-party runtime assets were added or modified. No production accounts or employee data were used.

## Other changed files

- The six optional checks in tests/ are omega4-contracts.js, omega4-interactions.js, omega4-layout.js, omega4-navigation.js, omega4-print.js and omega4-record-print.js.
- The existing verify_directory_pagination_and_pool.test.js now checks the actual deferred v31.0 script instead of the former v30.0 path. The assertion remains mandatory.
- docs/omega4/ contains BRIEF.md, PROGRESS.md, UI_UX_BASELINE.md, DESIGN_SYSTEM.md, REGRESSION_REPORT.md, VISUAL_REVIEW.md and this report. The evidence directory contains layout.csv, navigation.csv, print-before.json and print-after.json. Masked comparisons are kept private. The image index and reproduction instructions are in [visual review](VISUAL_REVIEW.md).

## Verification

The [regression matrix](REGRESSION_REPORT.md) lists commands, coverage and exceptions. All 16 npm targets, including lint, build, print, security and audit, passed along with eight standalone suites. Browser checks used isolated Chromium and synthetic records. Monitored inner overflow went from 64 of 276 samples to zero. Ten selected axe rules reported 169 affected node occurrences across 23 desktop states before the work and zero afterward. This is a scoped result. There was no screen reader certification.

The two-person record-print test failed on the original revision with three pages containing both people. After the fix, Chromium produced a single A4 page for the intended employee. The same card region on front, back and combined preview pages matched the original at 144 dpi. Vector PDF tests, bulk jobs and the QR round-trip passed. A pre-existing direct print barcode warning is still open.

## Performance and cost

|Admin assets|Reference bytes|Branch bytes|Reference gzip|Branch gzip|
|---|---:|---:|---:|---:|
|Combined stylesheets|247,339|293,911|41,365|51,664|
|app.js|1,251,877|1,256,098|245,870|246,956|

Measurements use the file sizes and Node gzip per file, with no server or CDN assumptions. The added CSS costs 10,299 compressed bytes and JavaScript costs 1,086. The wide sign-in screen uses an existing 101,562-byte local landscape. No new remote font or runtime library was introduced. The large existing script and accumulated stylesheet overrides remain maintenance costs.

The [timing sample](evidence/navigation.csv) compares three local desktop runs per tree with one synthetic record before the final print-only correction. The harness waits for navigation or route visibility, document fonts and two frames. It includes automation overhead and does not wait for every asynchronous operation. Medians include sign-in to dashboard 406 → 345 ms, directory 69 → 70 ms, templates 139 → 142 ms and employee record 55 → 71 ms. The record increase deserves another look under real load. One run used a warm process or file cache at different times from another. Small differences provide little evidence of changes to user-perceived speed.

Chromium Performance.getMetrics sampled after the same route sequence gave median cumulative script time 84.6 → 69.2 ms, layout time 119.3 → 78.9 ms and used JS heap about 11.56 → 11.52 MB. One separate local dashboard observation before the first resize showed an LCP candidate of 420 → 340 ms and accumulated non-input shift of 0.071 → 0.051. The initial dashboard shares its document with later routes. Those later values do not give per-route Web Vitals. Reliable INP, production CWV, sustained memory behavior in the client and Lighthouse scores were not established.

## Release checks and rollback

1. Keep the PR in draft. Verify real print samples before issuing cards. The back barcode canvas in the sampled legacy print path measured zero width on both revisions. Browser “Both Sides” places faces beside each other. Test actual barcode and QR scans, orientation, margins and duplex behavior separately from PDF download. Check long records, signatures and page breaks.
2. Confirm keyboard and screen reader behavior, browser zoom, real touch and camera flows, authenticated photo invitations, CSV content, installed-worker upgrade and the other supported engines. Run any PostgreSQL checks only against a disposable authorized database.
3. While the work remains unmerged, leaving the branch out of a release preserves main. To withdraw a change, revert the relevant commits on a separate review branch and rerun the same checks. Preserve the record isolation fix or apply an independently reviewed equivalent when reverting design work. Keep HTML, CSS and JS references synchronized, use a fresh cache generation and test an existing installed client. No data migration or database rollback is involved.
