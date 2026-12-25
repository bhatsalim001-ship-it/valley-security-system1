# Execution paths

Node 24 runs server.js. Express serves public pages and package assets mapped by
lib/browserAssets.js. The authenticated shell in public/index.html loads public/app.js.
Server routes apply authentication and lib/security.js permissions independently of
client visibility. See ROUTE_INVENTORY.md and SECURITY_REVIEW.md.

Employee reads use lib/employees.js and lib/analytics.js. Status operations go through
lib/statusChanges.js. JSON registration uses lib/localIntake.js. Staff writes use lib/localPair.js for coupled employee and media changes. Template
normalization lives in lib/templates.js. lib/cards.js owns issued cards and tokens.
services/pdfGenerator.js lays out sheets and services/cardPdfRenderer.js draws faces.
Browser printing is a separate path in public/app.js and public/styles.css.

services/bulkJobs.js schedules work with setImmediate inside the web process.
A restart can interrupt a job. Check persisted status and artifacts before retry.
No separate cron worker was found in the web entry point. Browser offline behavior
uses public/sw.js. Gemini processing, Google sign-in, Telegram and CallMeBot delivery
need separate provider validation. Never send synthetic checks to live recipients.

## Employee reports

lib/employeeReports.js reads a fresh JSON snapshot or a projected PostgreSQL
query for each request. Reports no longer need the card selector cache.
A preview page contains at most 100 rows, ordered by employee ID. CSV uses
the same column and filter definitions without a page limit. Only successful
nonempty report preparations reach the audit step. A recorded export does not prove that a user saved the download. Local audit writes share the
single-writer queue. A failed audit prevents the file response.
