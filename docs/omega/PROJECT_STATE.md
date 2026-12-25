# Cross-account continuation · phase 12

Recovered through 9e7ad06 on omega/full-platform-upgrade, including the
other account’s inbox, document version, print, session, icon, worker
and portrait changes. Preserve that history and the earlier Omega4 reports.
No code from the older unfinished inbox prototype is needed.

Latest verified implementation a8e3fd7 · OMEGA-034 · Isolate profile actions and preserve explicit card targets.
PROGRESS.json names the implementation commit. Check the subsequent
documentation commit against GitHub before continuing.

Next is OMEGA-035. Remove the client record fallback from single-card PDF export. A deleted synthetic employee still produced a PDF on both stores. Verify current records, inactive and absent employees and a late download after a selection change.

The work ledger records scoped checks. Phases 05–30 still require remaining
reviews and final validation. Production is on hold. No merge, deployment,
live providers, production migration, backup rehearsal or physical printer run.
