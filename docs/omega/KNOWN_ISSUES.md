# KNOWN_ISSUES

Local intake recovery covers process interruption under a single writer. Disk failure and PostgreSQL registration across multiple worker processes still need staging validation.
Local profile edits compensate ordinary media write errors. Only new public intake has process-interruption recovery. The staff registration editor checks the revision from opening the form. Older clients that omit If-Match still rely on the comparison during persistence.

CSV generation reads the complete filtered set into memory. Check resource
use with representative large datasets before rollout. Preview pages are
independent snapshots and can change if another operator modifies records.

A lost mutation reply can leave an unconfirmed selection for a record that
has since disappeared. Review the refreshed list and use Clear before
starting a new selection. Local JSON deletions and separate photo writes
still need interruption and multi-writer follow-up.

OMEGA-033 closed the stale rejection in the staff editor. The existing
Reject & Delete action removes a pending registration, while the inbox
uses a rejection status and history. Keep these distinct workflows visible
to operators. Conditional writes cover the employee row. Separately stored
documents and images have their own update paths.

Single-card PDF export can still use a cached employee after deletion.
Hold release for OMEGA-035 and remaining export path review.
