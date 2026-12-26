# Phase 30 · Render startup recovery

The objective is safe acceptance of the recovered Valley Verify application.
Read [FINAL_REPORT](FINAL_REPORT.md) for the three review passes and
[TEST_RESULTS](TEST_RESULTS.md) for reproduction. The other account's work
and docs/omega4 history remain intact. The owner requested publication to main.

**OMEGA-056** follows the failed Render auto-deploy of fc50b7c on main.
The build succeeded. Startup rejected PUBLIC_ORIGIN before connecting to
PostgreSQL. The owner approved a main push and Render retry for this fix.
840f9ac is the verified implementation on omega/full-platform-upgrade.
Both production-mode starts passed on a disposable TLS PostgreSQL cluster.
Check the exact hosted revision and status separately. See [RECOVERY](RECOVERY.md).

**Verified locally through OMEGA-049.** Integrated employee, approval,
project, document, permission, dashboard, report, card, designer, print,
public website, worker and storage changes passed the recorded checks.
There were 43 standard passes, 42 additional runs, 13 isolated PostgreSQL
runs, both recovery drills, 345 layout cases, 46 extended axe scans and
16 digital scan cases. See the test record for scope and earlier failures.

**Partial or blocked.** Digital output still needs physical calibration.
The restored local cluster does not establish managed recovery. Live
integrations, actual production configuration, current Firefox and WebKit,
device accessibility and hosted scale are unverified. Full acceptance is open.
No new migration is pending in source. Production ledger state is unknown.
Retain the original 001–005 checksums and require a reviewed base schema.

**Next action.** Confirm the OMEGA-056 deploy and active storage options.
OMEGA-050 requires an approved staging target with a matched
database and private file snapshot. Follow [NEXT_STEPS](NEXT_STEPS.md).
No production migration or additional rollout is authorized by this retry.
