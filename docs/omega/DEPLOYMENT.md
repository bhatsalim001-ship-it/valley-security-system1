# Release hold

Render configuration is a review template. Automatic deployment is off in
the template. Existing service settings must be verified separately. The
free plan has no persistent disk. Do not start production on ephemeral
storage. See the README release gates before enabling traffic.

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
approved data restore. Do not automatically apply down migrations. No rollout or
production restore has been performed.

SIGTERM and SIGINT stop new requests, close the HTTP listener, wait for accepted
PDF jobs and release the PostgreSQL pool. The web process sets a 30-second
shutdown deadline. Give the platform more than 30 seconds before forced kill.
An interrupted or timed-out job requires artifact and state review before retry.
This process-local queue has no durable automatic restart.
