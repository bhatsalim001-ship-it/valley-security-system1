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
