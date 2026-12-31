# Render startup and release checks

The existing Render service **automatically deploys main**. The owner
confirmed this with the failed fc50b7c rollout. The service ran npm install
and Node 26.15.1. The reviewed render.yaml settings did not take effect on
that service. Even a documentation push can trigger a new rollout. Confirm
authorization before changing main. Continue the current local review on
omega/cross-browser-review.

## Recovering from the KILL_SWITCH_KEY exit

The 4d8da98 build passed origin validation and stopped on the emergency
console key. The error covers both a short value and reuse of JWT_SECRET.
There is no need to disclose either key to diagnose this error.

With OMEGA-057 the managed Render runtime keeps the console locked if its
key is missing, short or shared with the session signer. A warning saying
"Emergency console disabled" is expected in this state. The service still
reads and honors the saved site status. A site intentionally disabled by
an administrator stays disabled after a restart. The console cannot
restore it until a valid separate key is configured.

To enable the console, open the web service's Environment settings and
set KILL_SWITCH_KEY to a new, independently generated random secret of
at least 32 characters. Store it in the authorized password manager.
If the console is unused, remove its key and document alternate access.
Coordinate saving and deploying with the release owner. Keep JWT_SECRET
private. If the same secret was previously shared with console operators,
arrange a separate signing-key rotation that accounts for session expiry.
Preflight and non-Render production startup still reject invalid nonempty keys.

If the next startup fails, the log identifies the step. Check connection
and TLS settings first for connection errors. For migration, column or
settings errors, verify the expected database, schema, grants and ledger
on an authorized staging restore. Never bypass checks or run migrations
against live data to clear a startup error.

## Recovering from the PUBLIC_ORIGIN exit

1. Check the deployment revision. The fc50b7c build succeeded and the server
   exited before database initialization. OMEGA-056 restores the built-in
   Render origin at startup. An explicit PUBLIC_ORIGIN must contain just
   the HTTPS scheme, host and optional port, for example
   `https://staff.example.org`. Remove paths, credentials, queries, wildcards
   and fragments. For a custom domain set the exact approved address.
2. To use the default Render domain, leave PUBLIC_ORIGIN unset on a public
   service where Render supplies RENDER=true and a valid RENDER_EXTERNAL_URL.
   The service uses that address for generated links. Invalid nonempty values
   still stop startup. Check the actual QR destination before printing.
   The older Render runtime default is one trusted proxy hop. Confirm the
   network boundary and set TRUST_PROXY_HOPS explicitly to 0 or 1.
3. Without a private mount setting, this Render runtime logs a warning and
   returns HTTP 503 for the affected file operations. VSA_DOCS_DIR controls
   vault uploads, signed links and downloads. VSA_BULK_ARTIFACTS_DIR controls
   saved PDF jobs and downloads. Metadata and immediate sheet export remain
   available. The free plan has ephemeral storage. Never use a temporary
   directory for private files. Restore matching data on approved persistent
   storage before enabling these operations. Invalid configured paths still
   prevent startup. Full preflight checks both directories.
4. Check Render for the intended Git revision, the ready message and a
   successful health check. HTTP 200 on /api/health only confirms application
   and database availability. A previous revision can still be serving traffic.
   If startup fails, preserve the first redacted error and the revision.
   Never share secret values or database URLs.

## Full staging acceptance

Build with Node 24 and `npm ci --omit=dev` followed by `npm run build`.
Set NODE_ENV=production, an exact HTTPS PUBLIC_ORIGIN, explicit
TRUST_PROXY_HOPS, managed DATABASE_URL, a strong JWT_SECRET and an optional
distinct KILL_SWITCH_KEY. Document emergency access if disabled. Restore
VSA_DOCS_DIR and VSA_BULK_ARTIFACTS_DIR to separate absolute private
directories outside public, mode 0700 on POSIX. Check existing references
before changing any mount. Run `node scripts/check-release.js --production`
as the service account. It verifies settings and paths without contacting
the database. Startup requires the full matching migration ledger. Start
with `node server.js` and check /api/health through the trusted edge.

Before release rehearse restore in staging, verify checksums and administrator access,
test registration, documents, QR and physical duplex printing, then obtain owner approval.
On failure stop rollout and writes, preserve redacted diagnostics and restore the prior
compatible build. Reconcile schema and external files using DATABASE.md before any
approved data restore. Do not automatically apply down migrations.

SIGTERM and SIGINT stop new requests, close the HTTP listener, wait for accepted
PDF jobs and release the PostgreSQL pool. The web process sets a 30-second
shutdown deadline. Give the platform more than 30 seconds before forced kill.
An interrupted or timed-out job requires artifact and state review before retry.
This process-local queue has no durable automatic restart.

## Acceptance checklist for the release owner

Keep staging separate from production. Use only synthetic records for smoke
checks and disposable provider accounts. Capture dates, build SHA, device and
provider versions, redacted results, reviewer and a rollback decision for each
gate. Recheck the existing host's deployment policy before any main push.

1. **Hosting and recovery.** Verify the mounted directories, service identity,
   backups, restore point and recovery time as in [DATABASE](DATABASE.md).
   Use a supported managed restore in a separate network. Preserve the old
   release. Check the existing ledger and base schema before allowing a new
   process to serve. Do not edit old migration SQL or populate missing ledger
   entries to make the application start.
2. **Edge and access.** Run the environment preflight, then boot the exact
   release. Confirm the approved public origin, TLS certificate chain, scheme,
   proxy hop count, secure cookie attributes and private response headers
   through the real edge. Exercise administrator, HR, operator, viewer and
   anonymous access against [the permission table](SECURITY_REVIEW.md).
   Check role change, expired login, logout, browser Back and another tab.
3. **Files and recovery.** In staging, create an employee with a synthetic
   portrait and two document versions, issue a small PDF batch, capture hashes
   and restart. Check the employee, current and superseded downloads, QR URL,
   PDF hash and audit trail again. Rehearse a failed upload and a stopped
   worker. Verify held jobs before resubmitting. Confirm antivirus handling,
   retention, access logs and private backup encryption with the operator.
4. **External integrations.** Confirm which integrations are contracted.
   With a test Google OAuth client, exercise sign-in, denial and sign-out on
   the approved origin. With explicit data-sharing consent and an isolated
   Gemini credential, submit a synthetic form and portrait, compare fields and
   crop, then verify outage and quota handling and manual entry. Use only
   explicitly authorized test recipients for Telegram and CallMeBot. Verify
   one delivery, provider rejection and redacted logs. Keep disabled services
   disabled. No live credentials or delivery attempts were used in this review.
5. **Printing.** Create a small uniquely numbered roster spanning a partial
   final sheet. Print CR80 and A4 at actual size with scaling disabled, both
   orientations and both faces. Check the physical card against the stock
   specification, cut lines, bleed, edge clearance, mirrored slots and front
   to back alignment against the printer's tolerance. Scan every QR and barcode
   with a real phone and intended scanner. Verify employee and official HTTPS
   host. Revoke and reissue a sample and confirm the old code fails. Retain a
   signed calibration record without tokens or employee data.
6. **Browsers and accessibility.** On a trusted machine with Playwright
   Firefox and WebKit installed, set OMEGA_BROWSER to each engine and run
   seo.js, omega-home.js, omega-dashboard.js, omega-session.js,
   omega4-interactions.js, omega4-print.js and omega-camera-lifecycle.js
   using the safe runner. The camera test uses synthetic canvas frames.
   Give each print run a new OMEGA_PRINT_FILE. Verify actual iOS and
   Android installation, update, offline visit, reconnect, photo permission
   denial and camera release. Test keyboard-only sign-in and recovery, dialog
   dismissal, reading order, validation announcements and dashboard controls
   with a screen reader. Test enlarged text and device rotation on both themes.
7. **Owner review.** Confirm the active status rule, reject versus delete,
   retention policy, official domain, legal text and third-party distribution
   obligations in the README. Confirm capacity and alerts with representative
   synthetic loads. Record explicit release approval before changing traffic.

## Post-release and troubleshooting

After an authorized rollout verify the deployed revision and repeat the health,
access, signed-file and QR smoke checks on controlled test data. Monitor server
errors, latency, pool saturation, volume usage and stuck jobs. Roll back on
unauthorized access, incorrect identity, missing files or rising failures.
Stop writes, preserve the exact failing revision and redacted events, verify
the old release against the ledger and mount versions, then switch back only
when compatible. If data has changed, reconcile later writes before an approved
matched restore. Record the incident and retest the affected journey.

| Symptom | First action |
| --- | --- |
| Startup exits or health returns 503 | Check preflight, TLS, database reachability, migration files and the ledger. Do not bypass the guard. |
| ZIP or PDF refused | Refresh the roster, check status and archived flags in both representations, then save the chosen design. |
| Batch status unclear | Inspect Bulk Jobs before retrying. Check private storage and recorded hashes. Never serve an unverified replacement. |
| Local checksum disagreement | Stop the single writer and preserve both files and all journals. Follow DATABASE.md offline. |
| Offline page after reconnect | Check the trusted origin and connectivity, retry and confirm that the worker can retrieve its required public assets. Check the last save before resubmitting. |
