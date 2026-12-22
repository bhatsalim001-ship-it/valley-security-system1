# Valley Obsidian · Precision Enterprise Edition

The main task, current person and next action take precedence over decoration. The institution keeps its own seal, type and Kashmir mountain artwork. The sidebar indicates location, the workspace carries the task and the signed-in user widget represents the session. Gold identifies the agency. Blue indicates actions and selection. Operational state has separate color and text.

## Design references

The following sources informed decisions, without imports or copied layouts.

- [Apple layout guidance](https://developer.apple.com/design/human-interface-guidelines/layout) informed safe-area margins and alignment between headings, controls and panels.
- [Fluent navigation guidance](https://fluent2.microsoft.design/components/web/react/core/nav/usage) informed keeping actions discoverable with keyboard and touch, with a labeled navigation region.
- [Linear interface refresh](https://linear.app/changelog/2026-03-12-ui-refresh) informed a common location for navigation, search and view controls.
- [Stripe dashboard search](https://docs.stripe.com/dashboard/search) informed making the scope of search explicit and keeping detailed filters with the directory.

## Screen palette

Definitions live in the screen section of public/accessibility.css. The .console rules in public/obsidian.css bridge the existing administrative aliases. Dark and light remain user-selected through vsa-theme. The standalone public pages keep their dark presentation. The studio canvas and artwork keep independent colors.

|Token after --os-|Dark|Light|Purpose|
|---|---|---|---|
|canvas|#0c1119|#f2f5f8|Workspace|
|panel|#131b27|#ffffff|Card, rail or dialog|
|raised|#192332|#f6f8fb|Input, header or inset|
|line / edge|#2b3748 / #677a92|#d9e1e9 / #8795a7|Divider / control boundary|
|ink|#f2f6fc|#162337|Main text|
|secondary|#c2cedd|#41536a|Labels|
|muted / disabled|#a1b1c6 / #96a6bd|#54647a / #617084|Metadata / inactive controls|
|action / pressed|#3866c1 / #264f9f|#2356ad / #173e82|Primary action with white text|
|focus / info|#8dc7ff / #a4caff|#125bba / #1a539f|Focus ring / accent text|
|selected / hover|#203856 / #1d2939|#e2eefc / #ecf2f8|Current or active / pointer|
|success|#52dbb1|#07654d|Active and verified|
|warning|#ffcb78|#894a08|Pending or attention|
|danger|#ff94a6|#ac243b|Destructive, suspended or error|
|gold|#dec187|#795821|Agency identity|

Calculated using relative sRGB luminance and (lighter + .05) / (darker + .05). Against the panel, ink / secondary / muted are 15.95 / 10.85 / 7.93 in dark and 15.79 / 7.86 / 6.03 in light. Success / warning / danger give 9.99 / 11.59 / 8.27 and 7.05 / 6.89 / 6.84 respectively. White over the two primary backgrounds gives 5.47 and 7.77. These are opaque token pairs. Check actual combinations, overlays and user-generated content separately.

## Implementation conventions

- Use local Plus Jakarta Sans for interface text. Keep the existing monospace identifiers and tabular KPI digits. Most controls and body text use 13–16 px, compact metadata 12 px, panel titles 15–18 px, view titles 19–24 px and large metrics 25–38 px. Preserve output font choices and template font settings.
- Space in 4 px steps with 12–16 px gaps and 14–24 px adaptive panel padding. Use 8 px control corners, 14 px panels and 16 px dialogs. Prefer subtle borders to stacked shadows. Keep destructive controls named and distinct.
- At 1290 px and below, condense account details. The 1023 px drawer restores focus to its toggle. Below 661 px, the action row, heading and search have separate rows. Content grids respond to their own available space. The 1280 px card breakpoint stacks the preview and controls. Scroll within tables or preview regions rather than scaling the art. Focusable previews support keyboard scrolling.
- Use native controls where possible. Preserve role gates, disabled states, required input flags, skip links and status announcements. Selection for a batch stays independent of keyboard preview. Target 44 px for coarse interactions. Toast and modal text should wrap. Use 120–160 ms color or opacity transitions, never scale modal controls on entry. Preserve reduced motion and forced color focus outlines.
- Do not add authentication exceptions for styling. All public screens load the shared stylesheet. Admin-specific styles load only via a screen link. Keep any new skin selectors outside card render trees, letterhead, QR code and UICE positioning. Update versioned asset URLs when their contents change.
- For output specifics use the executable implementation. The PDF standard is 85.60 × 53.98 mm, legacy browser print uses 86 × 54 mm, and the high-resolution 300 DPI raster target is 1011 × 638 px, or rotated. These paths must be checked separately. Preserve the historic master document as context.

## Record printing

In public/styles.css, record-print-active suppresses non-record views, staff selectors and preview headings. Keep the official fields and signature footer intact. Card preview tools use hidden visibility in print to preserve artwork layout. Verify with tests/omega4-record-print.js after changing preview wrappers.

## Card output

Keep fixed-coordinate artwork inside its physical wrapper. Direct browser cards use 86 × 54 mm. Standard designer sheet cells use 85.6 × 54 mm. Preserve portrait rotation, the quiet area around each code and the dimensions of printed QR marks. Keep nonstandard designer dimensions independent. The vector renderer uses JsBarcode modules in existing boxes. Test the payload with the chosen symbology. Invalid combinations can prevent export.

Use omega4-print.js for card bounds, omega4-scan.js for decoded output and the [physical checklist](REGRESSION_REPORT.md#physical-acceptance-checklist) for printer and driver acceptance. Comparing the old screen and print dimensions alone missed the original clipping.
