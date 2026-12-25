# Storage and recovery

See SOURCE_INVENTORY.md for table names and references by migration. Base employees
combine JSON data and query columns. Cross-check both before repairing a record.
001 links employees to photos, addresses, assignments, status history, audit and
duplicate review. 002 links template designs and versions. 003 links issued cards,
revocations and verification events. 004 tracks bulk jobs. 005 links employee files
to document categories and previous versions. Inspect cascade and set-null rules
before deletion. Prefer archive when retention is required.

Local db.json and photos.json use separate atomic replacements. Keep one writer
process. Stop writes before taking a matched backup. Restore both to a separate
directory, verify employee IDs, media references, card ownership and audit continuity,
then run read-only checks before considering a cutover. Back up db.json.intake if present.
This private journal records checksums and the new ID. On startup local intake
retains matching committed media or removes its own exact orphan only when
the employee database is unchanged. An ambiguous journal stops startup.
Preserve all files and inspect the backup offline. Do not discard the journal.
Process interruption recovery does not imply durability under disk failure.

PostgreSQL staging requires a consistent database backup plus corresponding external
document and job artifact volumes. Check schema_migrations against the original
001–005 files using lib/migrator.js. The fixture bootstrap is test-only. A successful
fixture is not evidence that a historical production ledger is compatible.

## Isolated migration rehearsal
Use the README isolated PostgreSQL settings with a unique empty vsa_test_ database
for each command. Run `node tests/omega-migrations.js`, then on a different empty
database run `node tests/omega-migrations.js --legacy`. Never target a retained
database. The test mutates synthetic ledger entries to exercise rejection.
The scripts require the base web tables, created only by tests/lib/fixtureBase.js
in this rehearsal. The ordinary test server instead runs fixtureSchema.js after
the same base, excluding index removal and orphan cleanup, without a real ledger.
Production needs an independently reviewed base schema before 001.

Check migration status and backups offline before a change. Stop on any missing,
unknown or mismatched version. Only the latest matching migration is eligible
for rollback. Down scripts can drop data. Prefer restoration from the reviewed
backup and verify sequence positions separately. No down script was run here.

## OMEGA-042 · Single-writer files

Stop the writer. Preserve exact bytes and restrictive access on db.json,
photos.json and any db.json.intake, db.json.pair and photos.json.pending.
Copy the private document and job volumes at the same point. Restore to a
new private location and verify checksums before starting. The web export
does not replace a full backup. Keep local import disabled for normal use.

The pair journal tracks old and new hashes for changes involving both files.
The employee database rename is the commit point. Recovery discards an
exact precommit media stage or publishes the matching committed stage.
On disagreement, preserve all files, stop writes and compare a matched copy
offline. Never delete a journal to unblock startup. New public intake still
recognizes its own journal. Codes linked to retained records remain reserved.

## OMEGA-046 · Disposable PostgreSQL recovery

With a non-root account, a private temporary directory and compatible
PostgreSQL binaries, set OMEGA_PG_BIN to the absolute directory containing
initdb, pg_ctl and postgres. Run
`node scripts/safe_test_runner.js tests/omega-pg-restore.js`.
Use free loopback ports 55451, 4548 and 4549. The harness creates a separate
password-protected cluster. It does not accept a connection to a preexisting
cluster. It uses a stopped copy and remounts it under the original paths,
including the documents and bulk volumes. The temporary user and records
are synthetic. The temporary tree is removed at exit.

For hosted recovery use a separate staging target and the provider's supported
snapshot or point-in-time restore. Record the cutoff, storage snapshots,
checksums, database engine and release commit. Disable writes and outbound
providers. Restore encrypted private volumes to the same paths and confirm
permissions. Check ledger versions and checksums, row counts, sequences,
employee and card ownership, audit continuity and document and job hashes
before administrator login. Exercise a synthetic employee and its signed
document and job downloads. Record downtime and the recovery point against
the owner's objectives. Retain the original service and a rollback plan until
the owner authorizes cutover. Never copy a running PostgreSQL data directory.
