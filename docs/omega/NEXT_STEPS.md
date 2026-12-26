# OMEGA-057 · Confirm the Render retry

The existing host automatically deploys main. The owner approved a retry
after 4d8da98 exited on KILL_SWITCH_KEY. Compare the main SHA with the active
revision on Render and check the startup log and /api/health. See
[DEPLOYMENT](DEPLOYMENT.md) for the console, origin and storage warnings.
If emergency control is needed, arrange a separate random key with the
owner. Never request secret values in chat or paste them into Git.
If another error is present, preserve only its redacted message. The hosted
result is unverified. Do not trigger a second deployment to update the log.

## OMEGA-050 · Hosted staging acceptance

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
authorize further production rollouts. No additional source change is required
to reproduce the current isolated checks.
