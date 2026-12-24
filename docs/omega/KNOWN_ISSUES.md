# KNOWN_ISSUES

Local intake recovery covers process interruption under a single writer. Disk failure and PostgreSQL registration across multiple worker processes still need staging validation.
Local profile edits compensate ordinary media write errors. Only new public intake has process-interruption recovery. Stale edit detection compares server snapshots during save, not browser edit sessions.

The dashboard CSV shortcut currently serializes the last report table, which
can be blank or stale. OMEGA-027 will address report data and export scope.
