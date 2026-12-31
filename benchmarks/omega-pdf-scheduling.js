'use strict';
// Run via scripts/safe_test_runner.js. No database, network or files are used.
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const { generateBulkCardsPdf } = require('../services/pdfGenerator');

async function run() {
  assert.equal(process.env.VSA_TEST_MODE, '1');
  assert.ok(!process.env.DATABASE_URL && !process.env.TEST_DATABASE_URL);
  const employees = Array.from({ length: 80 }, (_, index) => ({
    name: 'Sample ' + index, id: 'VSA-' + (1111 + index), status: 'Active', designation: 'Guard'
  }));
  for (const outputMode of ['a4-sheet', 'cr80-single']) {
    const gaps = [];
    const progress = [];
    const begin = performance.now();
    let last = begin;
    const probe = () => {
      const now = performance.now();
      gaps.push(now - last);
      last = now;
    };
    const timer = setInterval(probe, 10);
    let result;
    try {
      result = await generateBulkCardsPdf({
        employees, outputMode, orientation: 'horizontal', layoutType: '8up',
        baseUrl: 'https://example.invalid', duplexMode: 'duplex-mirrored',
        onProgress: count => progress.push(count)
      });
    } finally {
      clearInterval(timer);
      probe();
    }
    assert.equal(result.pageCount, outputMode === 'a4-sheet' ? 20 : 160);
    assert.equal(result.buffer.length, result.byteLength);
    assert.deepEqual(progress, [15, 30, 45, 60, 75, 80]);
    console.log(JSON.stringify({
      outputMode, pages: result.pageCount, durationMs: Math.round(last - begin),
      maxGapMs: Math.round(Math.max(...gaps)), intervals: gaps.length
    }));
  }
}

run().catch(error => { console.error(error.message); process.exitCode = 1; });
