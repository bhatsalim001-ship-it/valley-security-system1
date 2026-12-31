# Valley Verify · Project Omega

Valley Security's Express application manages employees, projects, onboarding,
documents, badges and public verification. The owner requested an end-to-end
audit, repairs, modernization, validation and durable handover. Resume on
`omega/cross-browser-review`. This branch starts from bbb27e4, the PR #9
merge on main. It includes the previous platform and organic search branches.
Keep this review on GitHub and local fixtures only. Main auto-deploys.
See [the search report](../../SEO-IMPLEMENTATION.md) for the public pages.

Read [state](PROJECT_STATE.md), [progress](PROGRESS.json), [next steps](NEXT_STEPS.md),
[tracker](TASK_TRACKER.md) and the [complete brief](MASTER_PROMPT.md) first.
Read [the handover](FINAL_REPORT.md) for the review outcome. The tracker
separates verified work from pending release checks. Earlier [Omega4 results](../omega4/PROGRESS.md) are historical.

Use a clean checkout with Node 24, no .env, no inherited database or provider
settings and synthetic records only. Run `npm ci`, `npm run build`, then for
interactive use `npm run init:local` once and `npm start` on loopback port 3000.
See [README](../../README.md) for setup. For tests skip initialization, set
CHROME_PATH to Chromium and run `npm run lint`, `npm test`, `npm run test:security`,
`npm run test:audit`, `npm run test:print` and each test:phase2 through test:phase11.
See [results](TEST_RESULTS.md) for additional checks, including the local cross-browser matrix.

If interrupted, follow [recovery](RECOVERY.md). Compare evidence and changed
files since the last verified commit before picking the first pending action.
