# PostgreSQL overview benchmark

Run `node benchmarks/omega-analytics.js` under the isolated fixture settings in
DATABASE.md with a new database for each run. The benchmark creates 10,000 active
employees with one replaced and one active card each. It verifies 1,000 due
employees, 20,000 cards and five matching alerts. After two warmups it records
11 end-to-end getAnalyticsOverview calls against loopback PostgreSQL 17.12.
This excludes HTTP and browser rendering.

| Code | Queries per call | Min ms | Median ms | Max ms |
| --- | ---: | ---: | ---: | ---: |
| 452a451 | 22 | 82.8 | 92.2 | 102.6 |
| OMEGA-011 | 21 | 48.2 | 52.0 | 54.7 |

The second comparison ran sequentially after the regression suite finished using
the same benchmark and separate fresh databases. The initial baseline overlapped
other tests and had a higher median, so it was excluded. Latest-card selection now
uses the unique employee and card-number pair. A window count before LIMIT shares
the result with the alert list. This local sample does not predict production latency.

## OMEGA-030 · Selector requests

Global search, cards, employee records and templates share one in-flight
load. Validate 500-row pages, totals, IDs and termination before replacing
the list. A valid empty list stays loaded. This removes the silent 20-page
cutoff and stale merge. The client still retains a complete summary list
in memory. Benchmark large deployments before rollout and consider remote
search for larger rosters. Each page is a separate read, so unchanged counts
do not guarantee a transactionally consistent cross-page snapshot.
