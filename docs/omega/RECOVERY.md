# Resume safely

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

## Source and release handover

The final application change in this pass is 8259934. The verified
documentation checkpoint 5ed8fce includes that source. Fetch both explicit
refs, then inspect `git diff --stat 8259934..HEAD`. Only docs/omega changed
during the handover. If a later account changed the application, inspect
the new commits before relying on this test record. Check the latest remote
heads rather than assuming the implementation SHA names the final docs commit.

```sh
git fetch origin refs/heads/main:refs/remotes/origin/main refs/heads/omega/full-platform-upgrade:refs/remotes/origin/omega/full-platform-upgrade
git status -sb
git log --oneline --decorate -12
git ls-remote origin refs/heads/main refs/heads/omega/full-platform-upgrade
git diff --stat 8259934..HEAD
python3 scripts/omega-inventory.py --check
```

Read FINAL_REPORT.md and NEXT_STEPS.md. Resume at the first unmet gate.
Do not reinitialize retained data, apply historical SQL, deploy a service
or contact external recipients as part of recovery.
