'use strict';

const assert = require('node:assert/strict');
const { PDFParse } = require('pdf-parse');
const pdf = require('../services/pdfGenerator');
const { resolveTemplateDimensions } = require('../lib/templates');

async function run() {
  for (const orientation of ['horizontal', 'vertical']) {
    const dims = resolveTemplateDimensions({}, orientation);
    for (const layoutType of ['1up', '4up', '8up', '9up', '10up']) {
      const count = parseInt(layoutType, 10);
      if (count > 4 && (count === 9) !== (orientation === 'vertical')) {
        assert.throws(() => pdf.computeA4SheetGeometry(layoutType, dims), { code: 'INVALID_SHEET_LAYOUT' });
        continue;
      }
      const g = pdf.computeA4SheetGeometry(layoutType, dims);
      assert.equal(g.capacity, count);
      for (const [n, size, gap, margin, page] of [
        [g.cols, dims.widthPt, g.colGapPt, g.marginLeftPt, pdf.A4_WIDTH_PT],
        [g.rows, dims.heightPt, g.rowGapPt, g.marginTopPt, pdf.A4_HEIGHT_PT]
      ]) {
        assert.ok(n === 1 || gap >= 9);
        assert.ok(margin >= 16 - 1e-6);
        assert.ok(Math.abs(2 * margin + n * size + (n - 1) * gap - page) < 1e-6);
      }
      const employees = Array.from({ length: count + 1 }, (_, i) => ({
        name: 'Sample ' + i, id: 'VSA-' + (1001 + i), status: 'Active', designation: 'Guard'
      }));
      const slots = pdf.mirrorGridSlotsForBackPage(employees.slice(count), g.cols, g.rows);
      assert.equal(slots[g.cols - 1], employees[count]);
      assert.equal(slots.filter(Boolean).length, 1);
      const result = await pdf.generateBulkCardsPdf({ employees, layoutType, orientation, duplexMode: 'duplex-mirrored' });
      const reader = new PDFParse({ data: new Uint8Array(result.buffer) });
      try {
        const info = await reader.getInfo({ parsePageInfo: true });
        assert.equal(info.total, 4);
        for (const page of info.pages) {
          assert.ok(Math.abs(page.width - pdf.A4_WIDTH_PT) < 0.01);
          assert.ok(Math.abs(page.height - pdf.A4_HEIGHT_PT) < 0.01);
        }
      } finally {
        await reader.destroy();
      }
      console.log('PASS', layoutType, orientation, 'bounds, mirrored last slot and four A4 PDF pages');
    }
  }
  for (const widthPt of [0, -1, Infinity, NaN, 600]) {
    assert.throws(() => pdf.computeA4SheetGeometry('1up', { widthPt, heightPt: 100 }), RangeError);
  }
}

run().catch(err => { console.error(err); process.exitCode = 1; });
