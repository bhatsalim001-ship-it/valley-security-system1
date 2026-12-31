# Findings and evidence

See [the 31 December review](FINAL_REPORT.md) for the latest findings.
The following report covers the first repair pass. See TASK_TRACKER.md for commit
references and TEST_RESULTS.md for environment details and limitations.

| Observation | Change | Evidence |
| --- | --- | --- |
| Empty approval arrays selected all pending staff | Validate explicit selection and lock eligible rows | omega-status, both stores |
| Pending and expiry totals differed from actionable records | Separate review status and use latest issued dates | omega-directory, both stores and browser |
| Invitation lookup could silently fall back to general intake | Wait for context and check supplied identifiers | omega-registration, delayed 404 |
| Local intake could leave an orphan after interruption | Recover exact journal matches before serving | omega-intake-recovery, child exits |
| Profile flags could outlive a failed save | Stage flags, media and journal with stale-write checks | omega-profile and PostgreSQL omega-status |
| Incompatible grid could extend off the page | Check physical bounds before rendering | omega-sheet and print-sides |
| Migration status created a ledger | Read-only status and protected migration ordering | omega-migrations, fresh and legacy |
| Latest cards were queried twice | Share count with bounded alert list | PERFORMANCE.md |
| Accepted exports stopped on SIGTERM | Drain HTTP and queued work | omega-shutdown, both stores |
| Logs included private payloads | Limit diagnostic categories | omega-diagnostics |
| Brand overlapped navigation at 320px | Allow wrapping and keyboard bypass | omega-home |

Follow-up repairs are recorded in the ledger. Confirmed selections and failed
inbox writes now have browser regression coverage (OMEGA-018). The dashboard
previously displayed a zero gauge during outages and opened only three of five
records from the total card. Recovery, keyboard drill-down and exact all-status
navigation now have dedicated Chromium coverage (OMEGA-025).

OMEGA-026 verified staff actions across five roles. OMEGA-027 replaced exports
of stale or blank DOM tables with scoped, masked, audited CSV downloads.

Follow-up work covers 50,000-row CSV generation, two application workers,
local JSON and cold PostgreSQL recovery, saved card designs, browser and vector
output, and the public offline path. See FINAL_REPORT.md for the review,
KNOWN_ISSUES.md for remaining risks and DEPLOYMENT.md for release checks.
