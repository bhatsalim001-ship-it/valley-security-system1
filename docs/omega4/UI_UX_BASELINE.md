# Valley Verify · baseline, 22 December 2026

Source: main at f7934f4ab848f58ae8dd9b992a081a519a0ee321. The GitHub tree and Git blob IDs were used to reconstruct and verify application, assets, tests, scripts and deployment files for isolated execution. No production access. The design reference folder and the historic master spec are descriptive, not test evidence. The older 335-ID and 140-test sign-off does not describe this revision.

## Architecture and constraints

- Node 24.24.0, npm 11.21.3, lockfile, static Express server with hashed script policy, session and role guards. Render starts server.js. Public paths are allowlisted. Use the shared, already permitted accessibility.css entry for screen-only refinements. Update the existing service worker asset generation. Never broaden access to static assets or API caching.
- index.html provides the workspace. app.js owns VSA_STATE, delegated events, hash routing, live templates, HTML export, modals and data loading. firm-config.js injects brand and letterhead. Local font CSS and package browserAssets supply icons, QR, barcodes, canvas, cropper and ZIP. portrait-studio.js uses local segmentation assets. The static ownership verification file has no UI.
- formProcessor.js normalizes scanned data. lib handles roles, records, analytics, caching, cards, templates and migrations. Five migration pairs cover schema, templates, verification, bulk and documents. Services implement storage, queued work and PDF output. Leave SQL, API, generated files, official print wording, remote font consent and provider configuration alone. The scale benchmarks are opt-in. No database or benchmark needed for layout review.
- Standard card dimensions in lib/templates.js are 85.60 × 53.98 mm or rotated. In app.js the 300 DPI raster path uses 1011 × 638 px or rotated. Custom templates, bleed, sheets, mirrored duplex and record letterhead have separate paths. Keep fixed coordinates and allow keyboard scrolling around oversized artwork. Preserve default front only. Do not substitute the rounded values from MASTER.md.

## Screen and risk map

The admin rows use /index.html# followed by the route. Role permissions govern all actions. The initial shell links eight views. Employee registration is also routable. Observations are from source, Chromium and isolated fixtures.

|Entry and user|Task, data, dependent hooks|Baseline issue, small screen or accessibility risk and preservation target|
|---|---|---|
|/ or login.html · staff|login-form, email, password, loading, error, success, conditional Google sign-in, /api/login and /api/auth|Small footer, glow and competing alarm treatments. Keep password autofill, error announcements, pending and redirect states.|
|Shell · signed-in team|nav-item/data-view → handleHashRoute → switchToView, global-search, user-widget, theme, inbox, notification popover, logout|Duplicate static HR profile alongside actual user. Header overflows by 54 px at 320. Offscreen links focusable. Keep identity, role, Escape, search, skip and logout confirmation.|
|dashboard · operators|analytics overview, pending submissions, four stat IDs, analytics-dimension-tabs, SVG distribution and gauge, alerts, lifecycle, docs, recent table and quick actions|Review button collides at 390. View spills by 238 px at 1024. Click-only metrics. Keep calculations and filter actions.|
|employees · authorised staff|employees-criteria-form → renderEmployeeDirectory, cards/list, pagination, bulk selection/actions, profile, duplicate resolution|Five unlabeled visible selectors in fixture. Narrow filters and tiny targets. Preserve both render paths, statuses, archive, history and selected IDs.|
|emp-registration · HR|add/edit query, employee-registration-form, scans, classification selectors, portrait, files, validation and save|Previous heading remains. Mobile document groups and inputs need reflow. Keep field names, mandatory fields, unsaved data and OCR mapping.|
|deployments · managers|deployment-projects, search/status, KPIs, project form, candidates, approvals, QR and share links|Repeated long title, fixed summaries, narrow header. Keep project slug, selections, empty and populated actions.|
|id-cards · card operator|ensureSummarySelectorPool, checklist, loadIdCardDetails, templates, side buttons, dates, PDFs and batch jobs|Six unlabeled checkboxes. Preview spills with inaccessible left edge. Preserve front/back/both, QR, print and export geometry.|
|templates · designers|template pool, classic form, UICE stage, layers, tools, zoom, versions, preset library, key drawer, proof/export|Dense commands, low contrast surfaces and small controls. Keep drag, shortcuts, transforms, custom sizing and approval flows.|
|emp-record · staff|rec filters, profile list, selection, A4 preview, official record print|Unfocusable scroll list, 18 px excess width at 320. Isolate paper from chrome.|
|reports · staff|report-filter-form, type, department, compile, snapshot, CSV|Filter and empty preview lack surface separation. Retain export, horizontal table access and source totals.|
|settings · admins|profile, JSON export, classifications, provider controls, RBAC users, audits, system status, backups|73 px view overflow at 320. Preserve gated panels and destructive warnings.|
|register.html · applicant|project query, public classifications, registration-form, three groups, consent, cropper, errors and success|Dense uppercase fields, competing accents. Keep submission, photo, project gate and rejection handling.|
|verification.html · card holder or public|portal-content, verification payload, instructions, loading, verdict, failure and masked values|Small footer and long identifiers. Preserve permitted fields, restricted and revoked states.|
|upload-photo.html · invitee|employee by token, choose/capture, portrait processing, upload by token and msgBox|Small instructions, invalid ticket and progress feedback. Keep token checks and file restrictions.|
|offline.html · disconnected user|cached fallback, retry HEAD and online event, status and home|Animated status competes with recovery. Keep retry state and app link. Avoid promising offline writes.|

## Dependencies and states

Run `node tests/omega4-contracts.js` to emit the sortable inventory. Compare using a pristine checkout as the argument. Baseline literal occurrences across index, login, register, upload, verification and offline respectively: 893, 14, 70, 10, 5 and 2 IDs. Admin has 345 data attributes, 60 inline actions. Script scan found 1,826 selectors, 355 event registrations, 115 API references, 30 dynamic ID literals and 98 named loaders/renderers. This is a static signal, not a parser for computed expressions. Storage includes vsa-theme, vsa_user, currentUser and cleanup of prior cached keys. Do not copy session values into the DOM.

The 20 admin dialogs group into projects (project, candidates, QR), people (employee, cropper, inbox, onboarding preview, profile, duplicate queue), operations (department audit, renewal, lifecycle action, bulk jobs), studio (custom dimensions, export, versions, sheet, batch, archetypes) and developer. Public registration has its own cropper. Also inspect promise confirmation and prompt, dismissible toast, notification panel, sidebar shade, global search suggestions, key drawer, hidden pending banner, dynamic status chips, progress, offline state, no results, disabled controls, OCR overlays, loading skeletons, error recovery and empty content. Dialog stacking, focus return and async redraws require runtime checks.

## Baseline evidence and sequence

All 16 npm checks passed after environment repair. See REGRESSION_REPORT.md for rerun details. Chromium 158, reduced motion, local synthetic data, cold public navigations and a shared logged-in page. 15 states × 12 widths, 30 captures. No outer page overflow, visible broken images or logged errors. Nested workspace overflow was real. Selected axe checks found 11 missing labels, two unfocusable regions and nine low-contrast light dashboard nodes. Prioritize workspace geometry and navigation, then operational controls, print-safe studios, standalone pages and full retest. Inspect before/after captures in VISUAL_REVIEW.md when available.
