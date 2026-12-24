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
