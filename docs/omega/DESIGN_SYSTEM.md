# Staff interface

The screen tokens live in public/accessibility.css. Both themes define
background, panel, raised surface, text, focus, line and state colors. Use
the existing --os-* tokens in public/obsidian.css for the staff console.
Keep physical card and print dimensions separate in public/styles.css.

The dashboard uses a compact status line, pending review action, four linked
totals and grouped detail cards. Tabular figures and plain labels accompany
color. At 1320px and below, totals form two columns. At 768px and below
detail cards stack. Group controls, chart rows, refresh and pending review
have a minimum 44px target. Buttons expose pressed state or accessible names.
The chart shows up to twelve groups. Labels wrap, counts stay visible and
bars scale against the largest count. Rows without an exact filter remain
plain text. Horizontal scrolling stays local to the recent records table.

Test both themes and empty, loading, populated and failure states. See
TEST_RESULTS for exact automated coverage. Manual screen-reader, real device
and printer checks remain open.

In Templates the orientation control can grow up to 232px inside the wrapping
command group. The layout check measures each label with the current font and
allows for padding and the native dropdown indicator. Check both themes after a
font change. Native control rendering may differ across platforms.

## Narrow grouping controls

On screens up to 768 px, each workforce grouping button reserves at least
8.5 em of preferred width. The six names fit in two columns at 320 px and
wrap when text is enlarged. A button may grow taller than the 44 px minimum.
Keep the selected state and the order of all six groupings.
