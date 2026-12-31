# Cross-browser review · 31 December 2026

**Three application defects were reproduced and fixed on the review branch.**
The application changes are verified locally. This review is limited to GitHub
and synthetic tests. No production release, hosting change or
database migration on retained data was authorized or performed in this pass.

[Review branch](https://github.com/bhatsalim001-ship-it/valley-security-system1/tree/omega/cross-browser-review) ·
[Changes from main](https://github.com/bhatsalim001-ship-it/valley-security-system1/compare/bbb27e4...omega/cross-browser-review) ·
[Verified application commit](https://github.com/bhatsalim001-ship-it/valley-security-system1/commit/9b3911a31b77e45252f80a5646511dceab34edd7)

The owner requested continuation from the other account. The baseline is
the [PR #9 merge](https://github.com/bhatsalim001-ship-it/valley-security-system1/commit/bbb27e494205c44b75592ed39b3413700b7f63a0).
Its first parent 96ddb25 includes the platform work through OMEGA-057.
Its tree matches 33b70b3, which contains the OMEGA-058 public pages.
The new branch preserves both histories. No earlier draft was reapplied.

## Findings since bbb27e4

The three P1 application findings correspond to tasks 061–063. Count each
row once. The additional test infrastructure change in 060 and this report
are excluded. Previous reviews had different baselines and are reported
separately below.

| Feature | Original issue | Change | Evidence | Status |
| --- | --- | --- | --- | --- |
| Bulk card PDFs | Requests could wait behind 15 cards and their backs | Check elapsed time between faces while retaining the existing progress callbacks | [21c90bf](https://github.com/bhatsalim001-ship-it/valley-security-system1/commit/21c90bf) and [timing comparison](PERFORMANCE.md) | Verified locally |
| Staff dashboard | Firefox clipped two group labels at 320 px | Give each control enough width and wrap groups onto additional rows | [a56ec48](https://github.com/bhatsalim001-ship-it/valley-security-system1/commit/a56ec48), three engines, 14 widths, two orientations | Verified locally |
| Registration camera | A pending lens change could reopen the camera after Cancel | Discard late responses, stop tracks and detach the preview on exit or failed switch | [9b3911a](https://github.com/bhatsalim001-ship-it/valley-security-system1/commit/9b3911a), three engines with generated frames | Verified in simulation |

The [recovery fixture](https://github.com/bhatsalim001-ship-it/valley-security-system1/commit/ca3aec6)
now uses password-authenticated loopback TCP without a Unix socket.
There are no new runtime dependencies, environment variables, permissions,
schema changes, card formats or QR URL changes.

## Verification

- The 43-command sweep passed on repeat. The last registration edit was
  followed by targeted browser and database repeats, build, lint and the
  acceptance, bulk and phase 11 tests. See [test results](TEST_RESULTS.md).
- The 500-card test recorded a 932 ms maximum health and job-status probe
  before the fix. The next runs recorded 151, 206 and 175 ms. The local
  CR80 sample took longer overall under shared load. Hosted capacity still requires
  separate measurement.
- Chromium, Firefox and WebKit exercised the homepage, six public routes,
  dashboard, login and logout, staff workflows, digital print geometry and
  camera lifecycle. The consent logic ran separately with no network.
- Chromium measured 345 view, width and theme cases and 46 extended axe
  scans. No monitored overflow, broken images, captured script errors or
  automated violations were reported. Manual assistive technology remains open.
- All 16 automatic QR and barcode raster checks passed. Physical stock,
  duplex registration and device camera performance still need real hardware.
- Isolated PostgreSQL recovery verified 1,460 hashes, startup over TLS,
  a matched document and PDF, and one record after simultaneous registration.

## Release decision and continuation

Seven acceptance checks remain open. The P0 item is hosted persistence and
restore (050). Five P1 items cover physical printing, providers, devices,
business approval and search verification (051–054 and 059). The P2 item
is hosted capacity (055). Their status reflects missing acceptance evidence. Keep the review branch separate from auto-deploying main.

Read [recovery](RECOVERY.md), [current progress](PROGRESS.json) and
[next steps](NEXT_STEPS.md). Compare the review branch with GitHub before
continuing. After separate authorization, begin 050 with a staged restore
using matched synthetic data and private volumes. See the [configuration
and acceptance checklist](DEPLOYMENT.md), [database procedure](DATABASE.md)
and [search plan](../../SEO-IMPLEMENTATION.md). Do not initiate a rollout
from this report.

---

## Historical handover through OMEGA-049

The following report describes an earlier checkout. Its branch and release
instructions are superseded by the current review above.

**Subsequent incident.** Render auto-deployed fc50b7c and rejected
PUBLIC_ORIGIN during startup. The retry on 4d8da98 passed that check and
stopped on KILL_SWITCH_KEY. See [current state](PROJECT_STATE.md) and
[OMEGA-057 recovery](DEPLOYMENT.md) for the newer code and rollout status.

**Source verified in isolation. Production remains on hold.** The recovered
Valley Verify application keeps the existing Express, PostgreSQL and local
JSON architecture. This pass resumed the saved designer export work, repaired
the remaining batch and storage problems found during review and exercised
the restored application with synthetic records. No production database,
physical printer or external recipient was used.

The working branch is [omega/full-platform-upgrade](https://github.com/bhatsalim001-ship-it/valley-security-system1/tree/omega/full-platform-upgrade).
The owner requested publication to [main](https://github.com/bhatsalim001-ship-it/valley-security-system1/tree/main).
[8259934](https://github.com/bhatsalim001-ship-it/valley-security-system1/commit/8259934)
is the last application change. [5ed8fce](https://github.com/bhatsalim001-ship-it/valley-security-system1/commit/5ed8fcee6c23d860226c7e5e4ea168376ebba510)
is the remotely verified checkpoint before this documentation handover.
Check the latest tips with [RECOVERY](RECOVERY.md). Earlier Omega4 evidence
and the other account's work are preserved.

## What changed

At baseline 7b3e3ed, the release build failed on structured data, typography
and a required directory check failed, and the test browser needed a compatible
launcher. Subsequent investigation found inconsistent selection, stale employee
actions, partial writes, incomplete reports and printing risks. By the recovery
point 3b88b9f most earlier fixes were already integrated. That revision still
used cached employees for designer ZIPs and could treat unknown status as
active in server batches. The latest changes are in the
[comparison](https://github.com/bhatsalim001-ship-it/valley-security-system1/compare/3b88b9f...8259934).

The [work ledger](TASK_TRACKER.md) tracks **43 resolved groups of findings**
through OMEGA-048. It includes 9 P0, 32 P1 and 2 P2 groups. Each repair row
counts once, including the separate PWA repair after PR #8. Excluded are
001, 002, 004, 008, 022 and 046 for setup, baseline, inventory, asset transfer
and recovery rehearsal. A row may cover several symptoms. This is a count
of recorded repair groups, not a count of every individual defect. The
handover and open release checks are separate.

| Feature | Original issue | Change | Evidence | Status |
| --- | --- | --- | --- | --- |
| Build and dependencies | JSON-LD, font and directory checks failed | Validate scripts, assets, structured data, native and local modules | 003, 043 and clean install | Verified locally |
| Employee approvals | Ambiguous selection could affect unrelated people | Explicit scope, transactional transitions and counted outcomes | 005, 018 and omega-status | Verified on both stores |
| Projects and onboarding | Invitation failures could lose project context | Resolve the invitation and serialize duplicate submissions | 007, 012, 046, 047 and project suites | Verified with synthetic identities |
| Profiles and directory | Stale edits, incomplete pages and premature success | Revision checks, staged writes, retry, isolated dialogs and complete summary lists | 013, 014, 028–034 | Verified locally |
| Documents | A concurrent replacement could supersede a review | Check version and expected state, preserve old content | 019 and omega-documents | Verified on both stores |
| Dashboard | Counts, error states and drill-downs disagreed | Current counts, retry, keyboard controls and linked filters | 006, 011, 024–026 and omega-dashboard | Verified locally |
| Reports | DOM-based CSV could be stale or empty | Fresh masked projection, audit, paged preview and batched reads | 027, 047 and omega-reports | Verified on both stores |
| Staff access | Stale sessions and private diagnostic payloads | Account-wide cleanup, retry and redacted categories | 016, 021 and security suite | Verified locally |
| Card identity | Preview and stored employee could disagree | Check revision, status, archived flags and current permissions | 031, 035, 037, 045 | Verified locally |
| Designer and ZIP | Wrong design, stale names and partial archives | Use selected design, current records and complete output only | 036, 038–041, 045, 048 | Verified in Chromium |
| A4, PDF and QR | Overflow, incorrect duplex pairing and ambiguous partial failures | Bound layouts, mirror slots, validate jobs and check file hashes | 009, 020, 041, 048 and 16 scan cases | Digital checks passed |
| Portrait studio | Camera, crop and approval regression risk | Rechecked stream shutdown, crop, focus return and portrait upload | omega4-camera and portrait studio | Synthetic camera only |
| Home, mobile and offline | Navigation overlap, missing first-visit worker and clipped labels | Wrapping, keyboard retry, complete worker bundle, metadata and text-fit tests | 017, 023, 044, 048 | Chromium checked |
| Storage | Interrupted writes could mix employee and photo revisions | Pair journal, guarded reuse of historical IDs and stopped-copy drills | 012, 042, 046–047 | Local restore passed |
| Deployment | Missing volumes, unsafe configuration and incomplete ledger checks | Explicit preflight, exact schema checks and documented rollback | 010, 015, 043 | Staging required |

The [source inventory](SOURCE_INVENTORY.md) maps eight HTML files including
the site ownership file, nine staff views and 693 static controls. The
[route map](ROUTE_INVENTORY.md) covers 107 Express declarations. See the
[permission matrix](SECURITY_REVIEW.md), [workflow map](FEATURE_INVENTORY.md)
and [design notes](DESIGN_SYSTEM.md). Dynamic states and third-party interfaces
are not fully represented by static counts.

## Review and evidence

The discovery pass used history, the original brief, source and baseline
failures. The repair pass covered the operational workflows and their failure
paths. A separate reviewer checked the integrated changes and identified
mismatched indexed status, template selection, unresolved photo references
and release ledger validation. Those findings were repaired and retested.
A clean clone and visual inspection then exposed the clipped orientation
control. See [test results](TEST_RESULTS.md) for precise scope, prerequisites
and the checks to repeat. Raw captures and private test logs stay outside Git.

- All 43 standard commands passed. The additional 42 safe-runner executions
  passed during integration, with layout, PostgreSQL and recovery checked
  separately. Phase 11 passed 73 checks. The live Gemini test was skipped.
  Both npm audits reported zero known advisories at the time of the check.
- The eight journeys in section 29 of the brief were covered across related
  suites. Phase 11, registration and document tests cover intake and review.
  Card, print, approval and QR suites cover issuance and revocation. Editor,
  conflict and dashboard tests cover changes. Bulk, project and designation
  tests cover filtered work and assignments. Session and recovery tests cover
  expiry, logout, interrupted writes and retries. Some transitions were
  exercised separately. Physical issuance and external identity still need
  acceptance.
- Chromium passed 345 width and theme cases, 46 extended axe scans and 200%
  and 400% zoom navigation. No monitored overflow or axe violation remained.
  Automated checks cannot establish full accessibility. Firefox and WebKit
  installation failed with HTTP 403. Earlier session results for those
  engines are historical.
- The [benchmark record](PERFORMANCE.md) shows the earlier 10,000-employee
  analytics median moving from 92.2 to 52.0 ms and 50,000-row report generation
  moving from 177.0 to 142.3 ms with identical output. There was no consistent
  heap saving. Synthetic print stress processed 500 of 500, then 997 of 1,000
  with three expected exclusions. Local timings do not predict hosted capacity.
- A stopped PostgreSQL copy and restored tree matched 1,458 file hashes.
  Login, audit count, ownership, media, signed documents, PDFs and the next
  identifier survived. Two restored web processes accepted a duplicate
  application only once. The local JSON journal also passed interruption
  and recovery checks. The [database guide](DATABASE.md) distinguishes
  these drills from provider recovery.

## Release decision and next action

The [release checklist](DEPLOYMENT.md) and [open risks](KNOWN_ISSUES.md)
specify one P0 hosting and recovery gate, four P1 acceptance gates and one
P2 capacity check. **Start with OMEGA-050.** Obtain a separate, authorized
staging target with persistent private storage. Restore the database and
matched files, verify the ledger and run the preflight before traffic. The
free Render template has no persistent disk. Verify actual host settings.
There are no new SQL migrations. Migrations 001–005 require a reviewed
base schema and matching ledger. No migration ran against retained data.

Use Node 24, a managed PostgreSQL URL, exact HTTPS origin, trusted proxy
setting, separate strong secrets and persistent private paths as specified
in the [README](../../README.md) and [configuration example](../../.env.example).
Confirm business rules for status, exceptional reprints, deletion versus
retention, provider consent, recovery objectives and license obligations.
Follow the documented physical, external and device checks. For higher
volumes, prioritize durable job recovery and measure selector and CSV memory
under concurrent hosted load. Keep the current release and matched backup
available until the owner accepts the new deployment.
