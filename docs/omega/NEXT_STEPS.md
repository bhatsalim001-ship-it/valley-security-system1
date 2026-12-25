# OMEGA-050 · Hosted staging acceptance

Check both remote heads and any intervening changes with [RECOVERY](RECOVERY.md).
The next action is to verify a separate authorized staging target with a
managed PostgreSQL restore and persistent private document and job volumes.
The free Render plan in the blueprint lacks a persistent disk. Keep traffic
off until storage is mounted and the ledger, TLS, proxy, account permissions
and preflight have been verified. Use [DATABASE](DATABASE.md) and
[DEPLOYMENT](DEPLOYMENT.md). Do not initialize, migrate or deploy a live store.

Continue with OMEGA-051 through OMEGA-055 in [TASK_TRACKER](TASK_TRACKER.md).
Use approved synthetic identities, printer stock and provider test accounts.
Record redacted evidence and the actual tested revision. Mark a gate verified
only after its acceptance criteria are met. Update PROGRESS.json, PROJECT_STATE,
TEST_RESULTS and this file at each checkpoint. The owner must separately
authorize any production rollout. No additional source change is required
to reproduce the current isolated checks.
