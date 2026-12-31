# Remaining release risks

An earlier hosted build exited at the emergency console configuration step.
The startup fix passed isolated tests. The current hosted revision, emergency
access and private file capabilities require separate confirmation.
The checks below still block a release decision. Priorities reflect potential
impact. A blocked check does not establish a defect on a live installation.

| ID | Priority | Risk and remaining evidence |
| --- | --- | --- |
| OMEGA-050 | P0 | Render's free plan lacks a persistent disk. Verify approved volumes, the actual release ledger, database TLS, trusted proxy, staff grants and managed restore. A local copy cannot establish these. |
| OMEGA-051 | P1 | Check physical stock, duplex alignment, actual-size printing, live-origin verification and phone or scanner reads. Generated PDFs and raster scans passed. |
| OMEGA-052 | P1 | Validate approved external providers, consent, configured recipients, account lifecycle and failure handling with separate test credentials. |
| OMEGA-053 | P1 | Chromium, Firefox and WebKit desktop tests passed. Verify mobile install, camera permission, physical lens switching and assistive technology on real devices. |
| OMEGA-054 | P1 | Confirm deployment policy, business rules, retention, third-party licensing, release approval and rollback ownership. |
| OMEGA-055 | P2 | Measure sustained workload, memory, storage and timeouts with representative data volumes and deployment concurrency. |
| OMEGA-059 | P1 | PR #9 is merged. Verify domain ownership, business details and real search results separately. |

## Operating limits

- Use a single JSON writer. The process-interruption tests do not cover disk
  failure. Preserve the journals with the data and media files. A cold
  PostgreSQL copy and a two-process submission test passed locally.
- CSV queries fetch 1,000 rows at a time on PostgreSQL. The final CSV and the
  selector's summary list still reside in memory. Preview pages are separate
  snapshots. Recompile after concurrent edits.
- Browser card reads span separate requests. Recheck eligibility immediately
  before issuing printed stock. A generated PDF cannot revoke a copy already
  printed or downloaded. Prefer server jobs for large rosters.
- Jobs persist status and artifacts but run in process. Check the job record
  after a lost reply or interrupted worker before retrying. Historical files
  without hashes need separate verification. There is no durable retry worker.
- The staff editor uses If-Match. Older clients that omit it rely on the
  comparison at persistence. Documents and images use separate update paths.
  Clear ambiguous selections after a lost mutation reply. Reject & Delete
  removes the pending registration. Inbox rejection preserves its history.
- A prior combined run timed out during portrait upload. Three isolated reruns
  and subsequent combined runs passed. No root cause was established.

Follow [the acceptance checklist](DEPLOYMENT.md) and [storage recovery](DATABASE.md).
