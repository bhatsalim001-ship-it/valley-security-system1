# Valley Verify · Project Omega

Valley Security's Express application manages employees, projects, onboarding,
documents, badges and public verification. The owner requested an end-to-end
audit, repairs, modernization, validation and durable handover. The original work is on
`omega/full-platform-upgrade`. For the organic search review, resume
`omega/organic-search-visibility` and read [SEO-IMPLEMENTATION.md](../../SEO-IMPLEMENTATION.md).
The existing Render service auto-deploys main.
Check [deployment recovery](DEPLOYMENT.md) before any push to main.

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
See [results](TEST_RESULTS.md) for additional checks.

If interrupted, follow [recovery](RECOVERY.md). Compare evidence and changed
files since the last verified commit before picking the first pending action.
