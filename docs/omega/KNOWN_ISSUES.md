# KNOWN_ISSUES

Local intake recovery covers process interruption under a single writer. Disk failure and PostgreSQL registration across multiple worker processes still need staging validation.
Local profile edits compensate ordinary media write errors. Only new public intake has process-interruption recovery. Stale edit detection compares server snapshots during save, not browser edit sessions.

CSV generation reads the complete filtered set into memory. Check resource
use with representative large datasets before rollout. Preview pages are
independent snapshots and can change if another operator modifies records.
