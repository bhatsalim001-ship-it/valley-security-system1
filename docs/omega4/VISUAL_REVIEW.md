# Visual review · 22 December 2026

## Comparison sheets

The six before/after sheets are in the private review package `Valley-UI-comparisons.zip`. The repository is public. The screenshots are kept out of Git. Each row pairs the reference on the left with this branch on the right. Desktop sheets scale down a 1440 × 900 viewport. Mobile uses 390 × 812. The records are synthetic. Dark masks protect attribution, contact fields, letterhead, signatures and encoded marks. They are capture overlays and will not appear in the app.

|Desktop and mobile references|Rows from top to bottom|
|---|---|
|operations-1440.jpg and operations-390.jpg|Dashboard dark, dashboard light, directory, deployments, staff registration|
|studio-1440.jpg and studio-390.jpg|ID cards, visual templates, employee record, reports, settings|
|public-1440.jpg and public-390.jpg|Sign-in, self-registration, verification without an ID, upload without a ticket, offline recovery|

To recreate the images in a separate session, use the [regression setup](REGRESSION_REPORT.md#reproduction) and copy the current tests/omega4-layout.js into a disposable checkout of f7934f4. Run it on each tree with a separate empty OMEGA_CAPTURE path. Pair corresponding `screen-width.jpg` files. The dashboard light capture uses the name `light`. OMEGA_QUICK=1 produces the subset used in these sheets. Full mode checks both themes on all nine admin screens. Review every capture for unintended personal information before sharing.

## Findings

The strongest change is in the workspace header. At 320 px, the reference header extended 54 px beyond its container. Search now has a line of its own, with the account and drawer controls above it. The reference displayed a static role next to the actual user. Only the signed-in account now appears. At 1024 px the dashboard layout used to exceed its panel width. The action banner now wraps, the six analytics tabs fit and the status gauge retains its proportions. At 1440 px more of the document and lifecycle panels appears above the fold.

The directory's filters still occupy significant vertical space on phones. Keeping every field available makes the first result farther down. Long tables and fixed paper or card previews deliberately scroll inside labeled regions. The visual designer remains a precision tool with the best experience on larger screens. At 390 px the login form gives priority to email, password and sign-in. Wide login layouts use local mountain art. Upload and verification explain missing input without disclosing a record.

[Layout results](evidence/layout.csv) cover 23 states × 12 widths. The five public pages have one presentation each. Nine authenticated views each have dark and light results. Both versions had zero outer overflow, zero visible broken images and no logged console or page errors in these captures. The reference had excess width over 2 px in a monitored container in 64 cases, versus zero after. These measurements exclude intentional inner scrolling. They cannot detect every clipped child, field or menu. All 169 selected axe node occurrences were resolved in the measured states. Blank axe cells denote an untested width. The initial baseline waited two frames after resizing. The final capture added 85 ms for settling.

Widths in CSS pixels were 320, 360, 375, 390, 430, 480, 768, 1024, 1280, 1440, 1920 and 2560. The tablet cases used 768 × 1024 portrait and 1024 × 768 landscape. A separate check used 720 × 450 and 360 × 225 with device scale 2 and 4 respectively, representing the available area after zooming a 1440 × 900 screen. Another raised visible interface text by 25% at 390 px. None showed monitored container overflow on the branch. These approximations do not replace the browser zoom control, text-only zoom, orientation changes on hardware or assistive technology.

## Screen assessments

Scores are reviewer judgments out of ten using the paired images, [measured navigation](evidence/navigation.csv) and [workflow evidence](REGRESSION_REPORT.md). They measure this sample. No screen received an exceptional rating of 10. A 9 means strong evidence within the sampled task, 8 means minor compromises, 7 means noticeable constraints or incomplete validation and 6 means a material open question. Accessibility remains provisional without a screen reader. Performance judges local time to show the view and the cost of its content. Timings are medians of three attempts, include browser automation and stop before some asynchronous work. They cannot establish production speed.

|Screen|Hierarchy|Type|Space|Consistency|Usability|Access|Reflow|Interaction|Performance|Preservation|Reason for deductions and supporting evidence|
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
|Sign-in|9|9|9|9|9|8|9|8|8|8|105 ms. Clear validation and short-screen fields. External identity flow untested.|
|Dashboard and shell|9|8|9|9|9|8|9|9|7|9|345 ms including local sign-in. Strong drill-down. Dense chart labels and startup script still warrant attention.|
|Employee directory|8|8|8|9|8|8|8|9|9|9|70 ms. Search, focus, profile and paging passed. Many filters precede the first result on a phone.|
|Employee details|8|8|8|9|8|8|8|8|9|8|56 ms. Clear scan and entry sections. Long form, partial direct edit coverage.|
|Deployments|8|8|8|9|8|8|8|7|9|8|40 ms. Clear empty state and action. Approval API covered more extensively than the drawer.|
|ID cards|8|8|8|8|8|8|8|9|7|6|155 ms. Side switching and selection passed. Print-emulated back barcode width remains zero on both revisions.|
|Templates|8|7|7|8|7|7|7|8|7|9|142 ms. Editing and versions tested. Dense multi-row toolbar, precision dragging and fixed canvas remain challenging on mobile.|
|Employee record|8|8|8|8|8|8|8|8|8|7|71 ms vs 55 ms locally. Two-person isolation and paper bounds checked. Physical alignment pending.|
|Reports|8|8|9|9|8|8|8|8|9|7|88 ms. Active report preview exercised. Full export and wide real-world datasets unverified.|
|Settings|8|8|8|9|8|8|8|8|9|8|71 ms. Admin panels and filters passed. Dense role matrix and live provider workflows need review.|
|Self-registration|9|8|8|9|8|8|8|8|7|8|225 ms. Crop and submission evidence. Camera and long-form recovery on hardware outstanding.|
|Verification|9|9|9|9|9|8|9|8|8|9|104 ms. Multiple verdicts and masked values checked. Screen reader countdown needs review.|
|Photo invitation|8|8|9|9|8|7|9|6|8|6|87 ms for missing ticket. Clear error. Signed success path and interrupted transfer need device testing.|
|Offline|9|8|9|9|8|8|9|7|8|7|89 ms for standalone page. Clear retry options. Real installed-app reconnection pending.|

## Five review perspectives

1. **Visual design.** The adjusted dark and light palettes, typography, blue controls and consistent borders reduce competing emphasis. Gold remains in the institutional mark. Light settings accounted for 68 contrast occurrences in the expanded baseline, prompting a second pass across the whole theme. The studio toolbar is the densest remaining surface.
2. **Daily operations.** Search, active-guard drill-down, the same-hash return to the dashboard and selection independent of preview were checked with a keyboard. Keep the full directory filter set. A future usability session should compare task time on a real phone with a populated project.
3. **Accessibility.** Named selectors, keyboard-scrollable previews, dialog cancellation, larger targets, reduced motion and restored focus address observed barriers. The review found and corrected a drawer overlay intercepting taps. Verify screen reader names, announcement timing, modal return paths and canvas control alternatives manually.
4. **Architecture.** Screen-specific styles keep the workspace separate from artwork. A dedicated print rule excludes the previously viewed card from employee records. Existing IDs, rendering callbacks, user state and handlers remain. A long legacy stylesheet and inline styles still constrain selector specificity. Watch computed colors and controls when modifying generated markup.
5. **Release engineering.** Automated suites and measured boxes support a draft for review. Retain the release hold until physical samples, the legacy barcode warning, accessibility, installed-worker updates and outstanding device workflows are reviewed. No merge or deployment is part of this change.
