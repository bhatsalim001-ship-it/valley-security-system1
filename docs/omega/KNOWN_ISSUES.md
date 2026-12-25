# KNOWN_ISSUES

Local intake recovery covers process interruption under a single writer. Disk failure and PostgreSQL registration across multiple worker processes still need staging validation.
Local profile edits compensate ordinary media write errors. Only new public intake has process-interruption recovery. Stale edit detection compares server snapshots during save, not browser edit sessions.

CSV generation reads the complete filtered set into memory. Check resource
use with representative large datasets before rollout. Preview pages are
independent snapshots and can change if another operator modifies records.

A lost mutation reply can leave an unconfirmed selection for a record that
has since disappeared. Review the refreshed list and use Clear before
starting a new selection. Local JSON deletions and separate photo writes
still need interruption and multi-writer follow-up.

A staff registration opened before another reviewer approves it can still
submit a stale deletion. This reproduced with synthetic employees on both
stores. Block rollout pending OMEGA-033.
