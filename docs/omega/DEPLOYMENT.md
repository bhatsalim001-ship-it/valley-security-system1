# Release hold

Use README production gates. render.yaml runs npm install then node server.js and
checks /api/health. Its declared variables omit PUBLIC_ORIGIN and dedicated
VSA_DOCS_DIR and VSA_BULK_ARTIFACTS_DIR mounts. Configure an exact HTTPS origin,
trusted proxy boundary, managed DATABASE_URL and separate JWT_SECRET and
KILL_SWITCH_KEY. Keep storage outside public and verify permissions and persistence.
SOURCE_INVENTORY.md lists references, including optional providers and test-only names.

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
