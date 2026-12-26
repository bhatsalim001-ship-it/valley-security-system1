# Resume safely

For OMEGA-058 use `git fetch origin refs/heads/omega/organic-search-visibility:refs/remotes/origin/omega/organic-search-visibility`
and resume the SEO review branch. Keep local work and stashes intact.
Compare to main at 96ddb25 and follow [the report](../../SEO-IMPLEMENTATION.md).
The steps below apply to the earlier platform branch.

Use a fresh clone of https://github.com/bhatsalim001-ship-it/valley-security-system1
with `git clone --branch omega/full-platform-upgrade <url>` or inspect the existing
checkout with `git status -sb`, `git remote -v`, `git fetch origin`,
`git log -10 --oneline --decorate`, `git diff` and `git diff --cached`.
Preserve interrupted work separately before switching. Compare `git rev-parse HEAD`
to `git ls-remote origin refs/heads/omega/full-platform-upgrade`. Fast-forward only
on a clean, compatible branch. Investigate divergence, never force-push or reset.
Read START_HERE and compare PROGRESS.json to the log. Reproduce any unfinished
test on a disposable fixture, reconcile the tracker, commit logical batches,
push to the same branch and verify the SHA. See DEPLOYMENT for operational rollback.

For repositories fetched with a main-only refspec, run
`git fetch origin refs/heads/omega/full-platform-upgrade:refs/remotes/origin/omega/full-platform-upgrade`
before comparing history. The verified SHA in PROGRESS.json can be one
commit behind a documentation-only checkpoint. Inspect the intervening diff.
Shared commits and this ledger are the cross-account record. Local stashes
and chat-only instructions do not follow a fresh clone.

## Render recovery after the handover

The OMEGA-049 handover fc50b7c reached both branches and automatically
triggered a failed Render deployment. OMEGA-056 resolved origin validation.
The 4d8da98 retry stopped on KILL_SWITCH_KEY. OMEGA-057 implementation
e02e3c4 handles invalid optional keys by locking the emergency console.
Check the actual remote heads and Render revision before continuing.
Avoid pushing documentation alone to main because this triggers a rollout.

```sh
git fetch origin refs/heads/main:refs/remotes/origin/main refs/heads/omega/full-platform-upgrade:refs/remotes/origin/omega/full-platform-upgrade
git status -sb
git log --oneline --decorate -12
git ls-remote origin refs/heads/main refs/heads/omega/full-platform-upgrade
git diff --stat e02e3c4..HEAD
python3 scripts/omega-inventory.py --check
```

Read FINAL_REPORT.md and NEXT_STEPS.md. Resume at the first unmet gate.
Do not reinitialize retained data, apply historical SQL, deploy a service
or contact external recipients as part of recovery.
