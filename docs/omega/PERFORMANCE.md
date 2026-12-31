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

## OMEGA-047 · Master employee CSV

Run `node --expose-gc benchmarks/omega-reports.js` on a fresh empty
loopback fixture as in DATABASE.md. The same harness also runs against
fef3f6e when copied into that checkout. Node 24.22.3, PostgreSQL 17.12,
one connection, 50,000 masked employees, one warmup, five measured
exports per revision. Runs were sequential with other test suites idle.
Times cover the query and CSV serialization, excluding HTTP and audit.

| Implementation | Minimum ms | Median ms | Maximum ms | Median heap delta MiB |
| --- | ---: | ---: | ---: | ---: |
| fef3f6e | 155.7 | 177.0 | 195.0 | 39.91 |
| OMEGA-047 | 126.3 | 142.3 | 185.3 | 40.33 |

Each CSV was 4,488,992 bytes with identical SHA-256. The cursor limits
a single fetch to 1,000 rows and closes before audit, including a one-client
pool. The process still buffers the final file to avoid sending a partial
export or sending data before audit succeeds. The heap delta is a before
and after sample excluding external buffers. It does not measure peak
memory and showed no consistent saving. Test actual production volumes
and concurrent exports in staging.

## OMEGA-049 · Scale and print stress

`npm run benchmark:phase12` passed on Node 24 with a disposable JSON store
and headless Chromium. Tiers covered 100, 500, 1,000, 2,000, 5,000 and 10,000
employees. At 10,000 rows the warm list median was 4.72 ms, search 13.49 ms,
profile 2.10 ms, creation 304.46 ms, document upload 81.52 ms, card PDF
59.22 ms and QR verification 73.11 ms. Reported server RSS was 290.1 MB.
Early tiers overlapped the end of the regression run.

With synthetic portraits, 500 of 500 cards completed in 3.41 s. A separate
1,000-row submission produced 997 accepted cards across 250 duplex A4
pages in 6.43 s. The three intentional exclusions were missing media,
terminated status and a nonexistent employee. Median concurrent list latency
was 206.88 ms during the larger job. Browser evaluation took 2.57 ms at the
median. No duplicate cards appeared. The deliberately missing template
produced a failed job. These figures describe this local machine and fixture.

## OMEGA-061 · Time between requests during PDF generation

The server previously yielded after 15 records, even on duplex sheets where
the reverse faces did not count toward that interval. It now checks elapsed
time after each face and gives pending I/O a turn after roughly 20 ms.
The next turn must still wait for the current face to finish. A slow face,
PDF completion or a busy host can exceed this duration. The progress
callback remains on the original 15-record interval and at completion.

Use Node 24 and `node scripts/safe_test_runner.js benchmarks/omega-pdf-scheduling.js`.
To compare, copy the same benchmark into a disposable checkout of bbb27e4
with identical dependencies. Alternate the two builds across five trials.
A 10 ms timer records the longest gap between callbacks including the tail
through completion. Each run renders 80 synthetic duplex cards in memory
and checks page counts, byte counts and progress. The table gives medians
across five runs per build while unrelated local browser tasks were running.

| Output | Pages | Largest timer gap before / after (ms) | Total time before / after (ms) |
| --- | ---: | ---: | ---: |
| A4 sheet | 20 | 290 / 127 | 832 / 790 |
| CR80 single | 160 | 157 / 52 | 616 / 768 |

The scheduling change improved responsiveness in this sample. CR80 took
longer overall under shared load. Do not infer a throughput gain. In the
separate phase 6 HTTP test, the slowest paired health and job-status probe
was 932 ms before and 151 ms after. Both samples overlapped other work.
The synthetic harness and the real service have different workloads.
