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
then run read-only checks before considering a cutover. Local intake compensates a
failed second write but cannot protect against process loss between renames.

PostgreSQL staging requires a consistent database backup plus corresponding external
document and job artifact volumes. Check schema_migrations against the original
001–005 files using lib/migrator.js. The fixture bootstrap is test-only. A successful
fixture is not evidence that a historical production ledger is compatible.
