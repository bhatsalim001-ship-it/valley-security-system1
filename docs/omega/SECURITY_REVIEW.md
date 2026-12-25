# Role permissions and privacy

Derived from lib/security.js. A list of permissions on one route means any one is sufficient.
Role aliases normalize before evaluation. Unrecognized roles receive viewer scope.
Production restore remains disabled even for the administrator. The separate control
session is outside this matrix.

| Permission | SUPER_ADMIN | ADMIN | HR | ID_CARD_OPERATOR | VIEWER |
|---|---|---|---|---|---|
| ai:use | Yes | Yes | — | — | — |
| analytics:read | Yes | Yes | Yes | Yes | Yes |
| audit:read | Yes | Yes | — | — | — |
| cards:generate | Yes | Yes | — | Yes | — |
| cards:print | Yes | Yes | — | Yes | — |
| cards:renew | Yes | Yes | — | Yes | — |
| cards:revoke | Yes | Yes | — | — | — |
| classifications:read | Yes | Yes | Yes | Yes | Yes |
| classifications:write | Yes | Yes | Yes | — | — |
| db:export | Yes | — | — | — | — |
| db:import | Yes | — | — | — | — |
| deployments:approve | Yes | Yes | Yes | — | — |
| deployments:export | Yes | Yes | Yes | — | — |
| deployments:read | Yes | Yes | Yes | Yes | Yes |
| deployments:write | Yes | Yes | Yes | — | — |
| documents:read | Yes | Yes | Yes | — | — |
| documents:verify | Yes | Yes | Yes | — | — |
| documents:write | Yes | Yes | Yes | — | — |
| employees:create | Yes | Yes | Yes | — | — |
| employees:delete | Yes | Yes | — | — | — |
| employees:export | Yes | Yes | Yes | — | — |
| employees:read | Yes | Yes | Yes | Yes | Yes |
| employees:read_sensitive | Yes | Yes | Yes | — | — |
| employees:status | Yes | Yes | Yes | — | — |
| employees:update | Yes | Yes | Yes | — | — |
| settings:write | Yes | — | — | — | — |
| templates:delete | Yes | Yes | — | — | — |
| templates:read | Yes | Yes | Yes | Yes | Yes |
| templates:write | Yes | Yes | — | — | — |
| users:manage | Yes | — | — | — | — |

## Operational checks

- Compare ROUTE_INVENTORY to these grants when editing middleware. Test allowed and denied roles with the isolated security and audit suites.
- Sessions use signed cookies and server-side account state. Logout invalidates the account's sessions. Passwords use bcrypt. Review account provisioning, session expiry, same-origin enforcement and proxy configuration on isolated staging.
- Registration is pending until staff approval. Credential verification and photo invitations have different purposes. Verify valid, expired, rejected, suspended and revoked states. Never retain signed requests, credential queries, identity files or employee details in public evidence.
- Keep document and bulk output directories private. Validate backups, offline restore, retention, screening and edge log redaction before live use. Review provider consent and data flows separately. No live probing or provider testing is part of this review.

## OMEGA-016 operational logs
lib/diagnostics.js maps known failures to fixed categories. The route and process
error tables no longer store raw exceptions or stacks. Routine registration logs
retain the notification type only. Staff notifications and audit records are
separate business data with their own access and retention requirements.
Existing database logs were not changed. Retention and production log review remain.

## OMEGA-026 · Staff controls

Use the authenticated permission list to display shortcuts. Read-only staff
can still inspect the inbox and employee profiles. Recent and directory PNG
shortcuts require cards:generate and a freshly fetched active, unarchived
record with the expected ID. UI visibility supplements server checks.
See OMEGA-035 through OMEGA-048 for subsequent output checks and remaining physical validation.

## OMEGA-027 · Reports

Preview requires employees:read and download requires employees:export.
All report phones stay masked. Category is shown only to roles with
employees:read_sensitive. Server-side column projection excludes credentials,
photos and documents. CSV cells are quoted and spreadsheet formula prefixes
are neutralized. Audit metadata contains the report type, filter presence
and row count, without cell contents. Repeated, unknown or invalid filters
are rejected. The endpoints inherit private, no-store response headers.

## OMEGA-035 · Single-card vector output

The PDF endpoint requires cards:print, a matching stored employee ID, Active
status and no archival or conflicting canonical status. Both designer and
card preview send the ID without the employee payload. Older callers may
still provide employee.id as the reference. A preview-only placeholder or
deleted profile cannot issue a PDF through this route. The existing
template and print settings remain separate from identity selection.

## OMEGA-037 · Browser card actions

ID Cards checks the staff permissions on preview, print, PNG and PDF
actions. The browser compares the preview revision to a fresh detail
response before print and PNG. A changed or unavailable employee requires
a reload. This protects the application actions and is not a device policy
for screenshots or operating system printing. Designer and batch behavior is covered below.

## OMEGA-040 and OMEGA-041

ZIP generation uses current employee details and checks selection and design
again after compression. Server PDF batches now follow the single-card active
policy. Mixed batches preserve partial outcomes. Historical PDFs are snapshots,
so operators must recheck eligibility before reprinting. Authenticated job responses
omit disk paths. A download requires print permission, a job in a completed
state and a matching file in private storage. Verify the recorded size and
SHA-256 when available. Legacy artifacts lacking checksums require manual review.
