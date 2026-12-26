# Decisions
Use isolated synthetic stores only. Keep historical migrations and existing Omega4 reports intact. No production rollout.
Explicit JSON {} retains whole-project approval. Status-only updates leave assignments untouched. Local JSON assumes one writer process. Send provider alerts after commit.

Directory queries retain unpaginated arrays when pagination is omitted, the 5000
limit cap, and the afterId cursor alias. Reject invalid positive integers,
repeated pagination parameters, conflicting aliases, cursors with later offset pages, unknown
card or documentation filters, invalid calendar ranges, and searches beyond
the existing six-token PostgreSQL limit. Pending means Pending only.

## Dashboard snapshots

Only the most recent complete server response may populate the dashboard.
Discard failed snapshots, including names and notices. A valid empty dataset
shows zero records and an undefined active percentage. The default directory
still omits pending and rejected records. All statuses is an explicit selection
for the total, full list and grouped breakdowns. Reserved labels with no exact
directory equivalent are informational. Browser Back returns to the dashboard.

## OMEGA-027 · Employee reports

The dashboard exports all staff. The report form exports all current matches
for its selected filters, even from a later preview page. Inactive / Suspended
includes those two statuses only. Previously the filter included every
non-active record, including pending applicants. A fresh download can differ
from an earlier preview after another operator's changes. A 204 response
indicates no matching records. No empty or placeholder file is created.

## OMEGA-028 · Directory state

A fresh page summary determines the visible status even if full details were
cached. Page failures leave filters and selected IDs intact. Bulk controls
hide while results are unavailable. A note identifies selections outside the
visible page. The 5000 option is a page size, never a promise of all records.

## OMEGA-029 · Mutations

Directory status controls use the existing transactional status endpoint
for individual and multi-row changes. Bulk actions specify the actual
target, including suspension. Pending-only decisions retain separate
scoping in the inbox. A successful status or removal acknowledgement
returns only the IDs actually affected from the submitted set. Keep
unconfirmed selections for review, reload current records after a lost
reply and never issue a second write automatically.

## Single-employee previews

A selection is not proof that the matching record loaded. Clear both the
rendered details and export eligibility when the selection is lost. Only
the matching completed request may restore them. PNG capture also checks
the render generation after asynchronous work, even when a user returns
to the same employee. Explicit individual downloads outside the preview
retain their independent data loading.

## Registration edit preconditions

Staff with edit access receive a strong employee ETag on the detail GET.
The editor fetches fresh data on opening and returns that exact tag via
If-Match when saving or rejecting. Use the persisted row and role before
display transformations because not all writes update the timestamp.
The pendingOnly=true query requires a precondition and a currently eligible
pending registration. The existing profile transaction compares the original
row again. Conditional deletion compares the JSONB row at removal or uses
the local writer queue. Stale drafts stay visible until explicit reload.
Older clients can still make general updates or deletions with the existing
permissions. This is concurrency control, independent of authorization.

## Batch compatibility

No supported UI uses the former allowInactive override. A truthy string such
as 'false' bypassed eligibility. Both PDF handlers reject the override and
require IDs or an explicit filter. Use status 'all' to explicitly select the
whole roster, subject to current eligibility. Filters constrain supplied IDs.
Third-party callers should omit allowInactive and use downloadUrl rather than
a private filesystem path. Review any exceptional inactive reprint policy
separately with the owner.
## OMEGA-056 · Existing Render service

The fc50b7c deployment used dashboard settings. Render supplies an exact
service URL for public web services. Honor that URL only on Render and only
when PUBLIC_ORIGIN is absent or empty. Preserve the existing single proxy
hop for an older Render service unless explicitly overridden. Confirm the
edge before full release. Never use inbound Host headers for production links.

Keep the application available without accepting private files on a
temporary disk. Each missing mount setting disables only its file
operations. Preserve stored metadata and decline requests after checking
permissions. Invalid supplied paths, database configuration, signing
secrets and migration history still stop startup. Preflight requires both
private directories and an explicit Render proxy setting.

## OMEGA-057 · Emergency console isolation

A managed Render web service can run without the optional control console.
Apply the same eligibility rule to preflight and the console. If the trimmed
key is shorter than 32 characters or matches the trimmed JWT secret, never
present the login form, create a control session or authorize changes.
A distinct key is still required for recovery from an intentional shutdown.
Keep strict signing-key checks everywhere. Keep strict control key checks
for full preflight and other production hosts. Report the failing startup
stage with a fixed diagnostic category, never a raw database error.
