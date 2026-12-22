# Valley Security System · transformation report

**Decision on 22 December 2026** — Keep [PR #5](https://github.com/bhatsalim001-ship-it/valley-security-system1/pull/5) in draft for human review. Digital barcode scans passed. Physical print and manual device checks remain release conditions. No merge or deployment.

## Scope and result

Work started from main at `f7934f4ab848f58ae8dd9b992a081a519a0ee321` on `omega4-premium-ui-ux-transformation`. Application code through `f230cc9` covers nine authenticated views in two themes and five standalone pages. The [baseline](UI_UX_BASELINE.md) maps entry points, users, dependencies, dialogs and functional risks. [Design conventions](DESIGN_SYSTEM.md) explain the palette, typography, spacing, breakpoints, motion and fixed output constraints. The historical design specification remains available for comparison.

The most frequent operational problems in the reference were a crowded header, a duplicate role, tight filters, small controls, low-contrast light panels and previews that did not fit narrow screens. A separate print comparison found that printing an employee record after a card preview could include someone else's card. This was reproduced on the original revision and corrected in the branch.

|Area|Implementation|Files under public/|
|---|---|---|
|Foundation|Use the existing local font and brand assets, shared colors, form states, target sizes and reduced motion. Limit the dedicated admin sheet to screens.|accessibility.css, obsidian.css, index.html|
|Navigation|Display the signed-in account once. Separate search on narrow screens. Support Escape, keyboard suggestions, focus return, current view, skip link and return from KPI shortcuts.|app.js, index.html, obsidian.css|
|Operations|Reflow dashboard panels, analytics tabs, employee cards and list, staff registration, deployment controls, reports, settings and feedback. Keep totals, filters and permissions intact. Download reports with a UTF-8 Blob so a # in a value cannot truncate a file.|app.js, index.html, obsidian.css|
|Specialist tools|Separate card preview from batch selection. Make employee, card and letterhead areas keyboard accessible. Wrap studio controls and retain fixed artwork coordinates.|app.js, index.html, obsidian.css|
|Public interfaces|Restyle administrator access, self-registration, verification, photo invitation and offline recovery. Add camera and crop dialog focus handling. Preserve existing cancel and submission handlers.|login.html, register.html, verification.html, upload-photo.html, offline.html, accessibility.css|
|Caching|Use the versioned screen assets, deferred app.js v33.0, styles.css v27.0, obsidian.css v5 and worker generation v30. Include shared public styling in precache. Retain sensitive request exclusions.|index.html, sw.js and the public pages|
|Print privacy|Limit record mode to the selected form, suppress the staff selector and screen-only buttons, and keep signature lines together.|styles.css, index.html|
|Browser card printing|Fit standard artwork to existing physical cells. Preserve screen sizes, portrait rotation, QR dimensions, front barcode size and mirrored columns.|app.js, styles.css|

The only server-side change is in services/cardPdfRenderer.js. It uses the existing JsBarcode dependency to draw decodable vector patterns. The old renderer drew the bits of each character without a barcode format. No changes to routes, permissions, SQL, migrations, package files, deployment configuration or tracking. No production accounts or employee data were used.

## Other changed files

- Eleven optional tests/omega4-*.js scripts cover markup contracts, interactions, layout, navigation, print bounds, record isolation, decoded scans, signed upload and CSV workflows, service workers, zoom and synthetic camera capture. tests/lib/scanPrintedCodes.py decodes rendered pages using QA-only packages.
- The existing verify_directory_pagination_and_pool.test.js now checks the actual deferred v33.0 script instead of the former v30.0 path. The assertion remains mandatory.
- docs/omega4/ contains BRIEF.md, PROGRESS.md, UI_UX_BASELINE.md, DESIGN_SYSTEM.md, REGRESSION_REPORT.md, VISUAL_REVIEW.md and this report. The evidence directory preserves the historical measurements alongside layout-156.csv, navigation-156.csv and print-repaired.json. Masked comparisons are kept private. The image index and reproduction instructions are in [visual review](VISUAL_REVIEW.md).

## Verification

The [regression matrix](REGRESSION_REPORT.md) lists commands, scope and exceptions. All 16 npm targets and eight standalones passed with the recorded reruns. The separate PostgreSQL audit passed 40 checks against a disposable local cluster. A bulk-job health probe exceeded its 500 ms threshold once at 509 ms under parallel QA load. The unchanged test passed in isolation with a 342 ms maximum. The worker upgrade, 200% and 400% native zoom, signed invitation, four CSV comparisons and synthetic camera capture passed in Chromium. The interaction and print geometry checks also passed in Firefox and WebKit.

Across [276 Chromium 156 samples](evidence/layout-156.csv), monitored panel overflow fell from 62 cases to zero. Ten selected axe rules at 1440 px found 169 affected node occurrences across 23 states on main and zero on the branch. These scoped results do not establish screen reader compatibility or full accessibility conformance.

## Print findings

- **Employee records.** The two-person record test failed on main with three pages containing both people. On the branch Chromium generated a single A4 page for the intended synthetic employee. WebKit's print-media record element was 8 CSS px narrower. Safari pagination needs review.
- **Browser cards.** The old default back barcode measured 0 × 36 CSS px in print media. It now measures 102.712 × 22.961 in Chromium. The previously clipped front QR and barcode fit within the artwork. The screen card stays 500 × 320 in landscape. The [print measurements](evidence/print-repaired.json) preserve the 86 × 54 mm direct frame. Standard designer sheets use their existing 85.6 × 54 mm cells.
- **Independent decoding.** ZXing-C++ decoded rasterized 300 dpi samples for the two orientations, direct front, back and combined output, browser back-only and mirrored 8-up and 9-up sheets, downloaded CR80 duplex cards and a mirrored 8-up A4 PDF. The mirrored samples matched three IDs to their corresponding front QR columns. A separate vector comparison showed unchanged default front pixels and back changes confined to the bars.
- **Compatibility.** Code 128, Code 39 and EAN-13 template samples decoded. Invalid combinations now stop PDF generation with a sanitized error. Check custom templates, especially numeric EAN-13, before bulk use. This change avoids silently issuing unreadable codes. Arbitrary sizes, colors, long values and physical drivers remain unverified.

## Performance and cost

|Admin assets|Reference bytes|Branch bytes|Reference gzip|Branch gzip|
|---|---:|---:|---:|---:|
|Combined stylesheets|247,339|297,408|41,365|52,569|
|app.js|1,251,877|1,256,482|245,870|247,146|

Node gzip per file gives an increase of 11,204 compressed bytes across styles.css, accessibility.css and obsidian.css and 1,276 bytes in app.js. The sign-in landscape is an existing 101,562-byte local asset. No runtime package or remote font was added. The large existing script and accumulated CSS overrides remain maintenance costs.

The [new timing sample](evidence/navigation-156.csv) includes six desktop runs per tree on Chromium 156 with one synthetic employee. The first three ran on main then the branch. The next three ran on the branch then main. Median sign-in to dashboard was 798 → 677.5 ms, directory 100.5 → 90 ms, employee record 83.5 → 77.5 ms and templates 201.5 → 202.5 ms. **The ID card view took longer** at 258 → 311.5 ms. Both batches showed this direction. Profile card initialization and preview rendering on a representative device before further optimization. These times include automation, route visibility, fonts and two frames. They exclude some asynchronous work. The [previous sample](evidence/navigation.csv) used a different browser build and runtime.

Median cumulative script time at the end of the sequence was 168.0 → 133.8 ms and layout time 170.4 → 127.3 ms. Used JS heap at that instant rose from 11.42 to 16.15 MB. A separate three-run check with Chromium HeapProfiler.collectGarbage before Performance.getMetrics measured 4.915 → 4.939 MB. A single heap reading depends on collection timing. Long-session retention, production performance, reliable per-route Web Vitals and Lighthouse scores remain unverified.

## Release checks and rollback

1. Keep PR #5 in draft. Run the [physical acceptance checklist](REGRESSION_REPORT.md#physical-acceptance-checklist) on test stock before issuing cards. Verify QR and barcode readability, dimensions, margins, mirrored registration, flip edge and long records. Browser combined preview places both faces side by side. Downloaded duplex CR80 files use two pages.
2. Confirm screen reader behavior, phone camera permissions, rotation, upload interruption, installed-device worker updates, Safari pagination and custom templates. Use authorized disposable systems for further provider and load testing.
3. Leaving the branch out of a release preserves main. If needed, revert the affected commits on a separate review branch. Preserve record isolation and real barcode encoding or use independently verified replacements. Update HTML references and worker generation together, test an existing client and repeat decoding and physical checks. No database rollback or data migration is involved.
