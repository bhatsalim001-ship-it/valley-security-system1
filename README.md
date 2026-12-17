# Valley Verify | Local evaluation build

This is the repaired Express and PostgreSQL application from the supplied archive. The administrator interface is a static JavaScript application. Use this copy only for local evaluation and isolated staging until the production checks below are complete. No staff data, populated environment file, historical exports, account or production database comes with it.

## GitHub snapshot and printing update

Version 1.0.3 combines the earlier local repairs with the six differing application files from the supplied GitHub snapshot. Open audit-evidence/Comparison.md for the change summary, component hashes, retests and deployment cautions. This package supersedes version 1.0.2 for local testing.

Print jobs now default to the front side. Select Both Sides when printing a two-sided card. Existing API integrations that omit the side should explicitly request duplex for single cards or duplex-mirrored for A4 sheets and bulk jobs when both faces are required. Test alignment with a sample physical card before issuing badges.

## Start on a clean computer

Use Node.js 24 with npm. Testing used Linux, Node.js 24.24.0 and npm 11.21.3. Extract the ZIP to a new folder. Open a terminal in the folder containing package.json. Use a clean shell without a database URL, project environment variables or an existing .env file.

```sh
npm ci
npm run build
npm run init:local
npm start
```

Enter your own local administrator email and a new password when prompted. Input is hidden. Use at least 12 characters and at most 72 UTF-8 bytes. The setup creates one local SUPER_ADMIN with a bcrypt hash. It refuses to replace an existing store. Open http://127.0.0.1:3000 and sign in. Use synthetic records. Stop with Ctrl+C. After the first launch use only `npm start`. Without persistent secrets, restarting invalidates locally issued sessions and photo invitations. Windows users can run the npm commands in PowerShell. The optional batch launcher was inspected on Linux only.

Do not copy data or .env from the old archive into this directory. Keep original records in restricted, encrypted storage. Replace the exposed password and all bundled credentials at their issuers. Check staff access to the old archive and repositories.

## Verify a clean test copy

```sh
npm run lint
npm run build
npm test
npm run test:security
npm run test:audit
npm run test:print
npm run test:phase11
npm audit
```

Set CHROME_PATH to a compatible Chrome or Chromium executable for browser suites. Additional npm targets run from test:phase2 through test:phase10. The optional benchmark:phase12 creates up to 10,000 synthetic records and large PDF batches. Use adequate memory. All test commands should run from a clean copy without live settings. The npm test runner strips inherited provider variables. Keep raw test logs private.

The build validates JavaScript syntax, script and asset paths, dependencies and native modules. There is no compilation or TypeScript project. The audited files and fixture results are in audit-evidence. The route CSV lists visible middleware from declarations only. It cannot certify permissions.

### Isolated PostgreSQL replication

An operator can run `node tests/audit-regression.js` directly with NODE_ENV=test, VSA_TEST_MODE=1, VSA_EMPTY_FIXTURE=1 and TEST_DATABASE_URL pointing only to a new, empty disposable PostgreSQL cluster at 127.0.0.1, a database name starting with vsa_test_ and only sslmode=disable in the query. Use a throwaway local role and no live secrets. Leave DATABASE_URL unset. The script creates tables and writes and removes synthetic rows. The resulting database is a test fixture. It omits the legacy cleanup statements and does not create a production migration ledger. The separate pg_scale_bench.js uses temporary tables inside this test environment. Do not use these scripts for provisioning.

## Operational changes

- Plaintext logins are refused. Re-provision affected accounts offline with new passwords. A legacy admin receives ADMIN privileges. Check that an approved, active SUPER_ADMIN can sign in before cutover. The product has no self-service account recovery.
- Logout invalidates sessions for the account on other devices too. Employee QR codes are for verification only. Replace previous photo upload links with a new staff-issued invitation. It lasts 24 hours, is bound to one employee and is accepted only while the photo is missing. Treat it as private.
- HR and approved administrators manage status. Active, non-archived records map to VERIFIED, rejected records to REJECTED and other records to PENDING. Card expiry, suspension and revocation impose separate checks. Confirm this business rule with the agency before release.
- For retention, prefer archiving. Hard deletion can cascade to child records. Department, district, state, work location and deployment fields are available. A separate city catalogue is outside this version.
- Online restore is blocked for production and PostgreSQL. A portal export lacks a complete database, credential and file backup. Leave the development restore override disabled.

## Production release gates

1. Use a separate staging environment and rotated credentials in a managed secret store. Set NODE_ENV=production, DATABASE_URL, an exact HTTPS PUBLIC_ORIGIN, and distinct random JWT_SECRET and KILL_SWITCH_KEY values with at least 32 characters each. Validate the database CA chain. Keep TRUST_PROXY_HOPS=0 unless an authorized operator confirms exactly one trusted reverse proxy. Verify origin, TLS and secure cookies at that edge.
2. Provision restricted persistent volumes outside public for VSA_DOCS_DIR and VSA_BULK_ARTIFACTS_DIR. Test storage across restart. Apply malware screening, access policies, retention rules, encrypted backups and a documented recovery drill. Restrict database networking and grants. Inspect real RLS, schema exposure and API grants if a separate Supabase project exists.
3. Compare the schema and schema_migrations ledger with lib/migrator.js and versions 001 through 005. Preserve original line endings. Production startup requires exact checksums. No automatic bootstrap is included. Never populate a ledger to bypass a mismatch. The original migration 001 contains index removal and orphan cleanup. Obtain a reviewed plan with a restored backup and approval before any schema operation.
4. Review the existing render.yaml manually. It has no PUBLIC_ORIGIN or volume declaration. Check the fixed canonical host in public/verification.html, robots.txt and sitemap.xml against the actual host. Verify the actual printed QR destination. Confirm private responses are never cached and redact verification queries from logs.
5. Keep optional Google sign-in, Gemini and messaging providers disabled until data processing is approved and tested in staging. Verify access by role, proxy limits, backup recovery, devices, print accuracy, screen readers and field performance. Reconcile the historical status fields and possible duplicates manually. For more than one instance, move rate limits and control sessions to shared storage and coordinate caches and background jobs.
6. Release only after signed acceptance and a rollback rehearsal. Keep the last known good application and a tested backup together. If a staging smoke test fails, stop rollout, preserve logs without tokens, and restore the reviewed application build. Restore data only through an approved offline procedure.
