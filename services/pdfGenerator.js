/**
 * Server-Side Print-Ready Batch Vector PDF Engine (Phase 6: P6-02)
 * Supports single CR80 PDFs (`242.65 x 153.01 pt` / custom mm) and
 * multi-up ISO A4 (`595.28 x 841.89 pt`) front/back duplex-mirrored print sheets with crop marks.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const PDFDocument = require('pdfkit');
const templatesLib = require('../lib/templates');
const employeesLib = require('../lib/employees');
const { BoundedLruCache } = require('../lib/cache');
const cardPdfRenderer = require('./cardPdfRenderer');

const A4_WIDTH_PT = templatesLib.mmToPt(210);   // 595.2756 pt
const A4_HEIGHT_PT = templatesLib.mmToPt(297);  // 841.8898 pt
const YIELD_INTERVAL = 15;

function validateEmployeeForBatchPdf(emp, { requirePhoto = false, allowInactive = false } = {}) {
  const reasons = [];
  if (!emp || typeof emp !== 'object') {
    return { valid: false, reasons: ['INVALID_RECORD'] };
  }
  const id = String(emp.id || emp.employeeId || '').trim();
  if (!id || !/^[A-Za-z0-9_-]{3,40}$/.test(id)) {
    reasons.push('MISSING_OR_INVALID_ID');
  }
  const name = String(emp.name || emp.fullName || '').trim();
  if (!name || name.length < 2) {
    reasons.push('MISSING_NAME');
  }
  if (!allowInactive) {
    const norm = employeesLib.normalizeEmployeeStatus(emp.status || 'Active');
    const canonical = norm.valid ? norm.canonicalStatus : 'ACTIVE';
    if (emp.isArchived || ['TERMINATED', 'REJECTED', 'INACTIVE', 'SUSPENDED'].includes(canonical)) {
      reasons.push(`INACTIVE_STATUS:${emp.status || canonical}`);
    }
  }
  if (requirePhoto) {
    const hasPhoto = Boolean(emp.photoDataUri || emp.documents?.photo || emp.photo);
    if (!hasPhoto) {
      reasons.push('MISSING_PHOTO');
    }
  }
  return { valid: reasons.length === 0, reasons };
}

function computeA4SheetGeometry(layoutType = '8up', cardDims = { widthPt: 242.65, heightPt: 153.01 }) {
  const layout = String(layoutType || '8up').toLowerCase();
  let cols = 2;
  let rows = 4;
  if (layout === '10up') { cols = 2; rows = 5; }
  else if (layout === '9up') { cols = 3; rows = 3; }
  else if (layout === '4up') { cols = 2; rows = 2; }
  else if (layout === '1up') { cols = 1; rows = 1; }

  const slotW = cardDims.widthPt;
  const slotH = cardDims.heightPt;
  const colGapPt = cols > 1 ? Math.max(6, Math.min(18, (A4_WIDTH_PT - cols * slotW) / (cols + 1))) : 0;
  const rowGapPt = rows > 1 ? Math.max(6, Math.min(18, (A4_HEIGHT_PT - rows * slotH) / (rows + 1))) : 0;

  const gridW = cols * slotW + Math.max(0, cols - 1) * colGapPt;
  const gridH = rows * slotH + Math.max(0, rows - 1) * rowGapPt;

  const marginLeftPt = Math.max(10, (A4_WIDTH_PT - gridW) / 2);
  const marginTopPt = Math.max(12, (A4_HEIGHT_PT - gridH) / 2);

  return {
    layoutType: layout,
    cols,
    rows,
    capacity: cols * rows,
    colGapPt,
    rowGapPt,
    marginLeftPt,
    marginTopPt
  };
}

function drawSlotCropMarks(doc, x, y, w, h) {
  const len = 6;
  const gap = 2;
  doc.save().lineWidth(0.35).strokeColor('#334155');
  // Top-left
  doc.moveTo(x - gap - len, y).lineTo(x - gap, y).stroke();
  doc.moveTo(x, y - gap - len).lineTo(x, y - gap).stroke();
  // Top-right
  doc.moveTo(x + w + gap, y).lineTo(x + w + gap + len, y).stroke();
  doc.moveTo(x + w, y - gap - len).lineTo(x + w, y - gap).stroke();
  // Bottom-left
  doc.moveTo(x - gap - len, y + h).lineTo(x - gap, y + h).stroke();
  doc.moveTo(x, y + h + gap).lineTo(x, y + h + gap + len).stroke();
  // Bottom-right
  doc.moveTo(x + w + gap, y + h).lineTo(x + w + gap + len, y + h).stroke();
  doc.moveTo(x + w, y + h + gap).lineTo(x + w, y + h + gap + len).stroke();
  doc.restore();
}

function drawSheetCrosshairs(doc, pageW, pageH) {
  const points = [
    [pageW / 2, 10],
    [pageW / 2, pageH - 10],
    [10, pageH / 2],
    [pageW - 10, pageH / 2]
  ];
  doc.save().lineWidth(0.45).strokeColor('#0f172a');
  for (const [cx, cy] of points) {
    doc.circle(cx, cy, 3.5).stroke();
    doc.moveTo(cx - 5.5, cy).lineTo(cx + 5.5, cy).stroke();
    doc.moveTo(cx, cy - 5.5).lineTo(cx, cy + 5.5).stroke();
  }
  doc.restore();
}

/**
 * Computes long-edge duplex mirrored slot index on back pages (mirrors columns within each row).
 */
function mirrorGridSlotsForBackPage(cardsSlice, cols, rows) {
  const cap = cols * rows;
  const slots = new Array(cap).fill(null);
  for (let i = 0; i < Math.min(cardsSlice.length, cap); i++) {
    const r = Math.floor(i / cols);
    const c = i % cols;
    const mirroredCol = cols - 1 - c;
    slots[r * cols + mirroredCol] = cardsSlice[i];
  }
  return slots;
}

/**
 * Generates an authoritative multi-card CR80 or multi-up A4 print-ready vector PDF.
 * Yields periodically so 500+ card jobs do not starve concurrent requests.
 */
async function generateBulkCardsPdf({
  employees = [],
  template = {},
  outputMode = 'a4-sheet',      // 'a4-sheet' | 'cr80-single'
  layoutType = null,            // '8up' | '9up' | '10up' | '4up' | '1up'
  duplexMode = 'duplex-mirrored', // 'duplex-mirrored' | 'front-only' | 'back-only'
  validityYears = null,
  issueDate = null,
  baseUrl = 'https://valley-security-system1.onrender.com',
  includeBleed = false,
  cropMarks = true,
  crosshairs = true,
  orientation = null,
  sharpFn = null,
  outputPath = null,
  onProgress = null
} = {}) {
  const tpl = templatesLib.normalizeUnifiedTemplate(template);
  const resolvedLayout = layoutType || ((orientation || tpl.layout) === 'vertical' ? '9up' : '8up');
  const inferredSheetOrientation = resolvedLayout === '9up'
    ? 'vertical'
    : (resolvedLayout === '8up' || resolvedLayout === '10up' ? 'horizontal' : tpl.layout);
  const resolvedOrientation = orientation || (outputMode === 'a4-sheet' ? inferredSheetOrientation : tpl.layout);
  const dims = templatesLib.resolveTemplateDimensions(tpl, resolvedOrientation);
  const layoutObj = (tpl.layouts && tpl.layouts[dims.orientation]) || templatesLib.buildDefaultUnifiedLayouts(tpl)[dims.orientation];
  const bleedPt = (outputMode === 'cr80-single' && includeBleed) ? templatesLib.mmToPt(3) : 0;
  const cardValidity = validityYears || tpl.defaultValidityYears || 3;

  const doc = new PDFDocument({
    autoFirstPage: false,
    compress: true,
    info: {
      Title: `VSA Bulk ID Cards (${outputMode === 'a4-sheet' ? 'A4 Print Sheet' : 'CR80 Batch'})`,
      Author: 'Valley Security Service Agency Pvt Ltd.',
      Creator: 'VSA Unified Card PDF Engine v6'
    }
  });

  const hash = crypto.createHash('sha256');
  let byteCount = 0;
  const chunks = [];
  let fileStream = null;
  if (outputPath) {
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fileStream = fs.createWriteStream(outputPath);
  }

  const donePromise = new Promise((resolve, reject) => {
    doc.on('data', (c) => {
      byteCount += c.length;
      hash.update(c);
      if (!fileStream) chunks.push(c);
    });
    doc.on('error', reject);
    if (fileStream) {
      fileStream.on('error', reject);
      fileStream.on('finish', resolve);
      doc.pipe(fileStream);
    } else {
      doc.on('end', resolve);
    }
  });

  const assetCache = new BoundedLruCache({ maxEntries: 64, maxBytes: 16 * 1024 * 1024 });
  let pageCount = 0;

  try {
    if (outputMode === 'cr80-single') {
      const sides = duplexMode === 'front-only' ? ['front'] : (duplexMode === 'back-only' ? ['back'] : ['front', 'back']);
      for (let i = 0; i < employees.length; i++) {
        const emp = employees[i];
        for (const side of sides) {
          await cardPdfRenderer.renderCardFace(doc, {
            emp,
            tpl,
            layoutObj,
            dims,
            side,
            bleedPt,
            cropMarks: Boolean(cropMarks && bleedPt > 0),
            validityYears: emp.cardValidity || cardValidity,
            issueDate: issueDate || emp.cardIssueDate || null,
            baseUrl,
            sharpFn,
            assetCache
          });
          pageCount++;
        }
        if ((i + 1) % YIELD_INTERVAL === 0) {
          if (typeof onProgress === 'function') await onProgress(i + 1, employees.length);
          await new Promise((r) => setImmediate(r));
        }
      }
    } else {
      const geom = computeA4SheetGeometry(resolvedLayout, dims);
      let renderedCards = 0;

      for (let startIdx = 0; startIdx < employees.length; startIdx += geom.capacity) {
        const slice = employees.slice(startIdx, startIdx + geom.capacity);

        const renderA4FacePage = async (slots, side) => {
          doc.addPage({ size: [A4_WIDTH_PT, A4_HEIGHT_PT], margin: 0 });
          pageCount++;
          if (crosshairs) {
            drawSheetCrosshairs(doc, A4_WIDTH_PT, A4_HEIGHT_PT);
          }
          for (let slotIdx = 0; slotIdx < slots.length; slotIdx++) {
            const emp = slots[slotIdx];
            if (!emp) continue;
            const r = Math.floor(slotIdx / geom.cols);
            const c = slotIdx % geom.cols;
            const x = geom.marginLeftPt + c * (dims.widthPt + geom.colGapPt);
            const y = geom.marginTopPt + r * (dims.heightPt + geom.rowGapPt);

            await cardPdfRenderer.renderCardFace(doc, {
              emp,
              tpl,
              layoutObj,
              dims,
              side,
              bleedPt: 0,
              cropMarks: false,
              validityYears: emp.cardValidity || cardValidity,
              issueDate: issueDate || emp.cardIssueDate || null,
              baseUrl,
              sharpFn,
              offsetXPt: x,
              offsetYPt: y,
              skipAddPage: true,
              assetCache
            });
            if (cropMarks) {
              drawSlotCropMarks(doc, x, y, dims.widthPt, dims.heightPt);
            }
            if (side === 'front' || duplexMode === 'back-only') {
              renderedCards++;
              if (renderedCards % YIELD_INTERVAL === 0) {
                if (typeof onProgress === 'function') await onProgress(renderedCards, employees.length);
                await new Promise((r) => setImmediate(r));
              }
            }
          }
        };

        if (duplexMode === 'front-only' || duplexMode === 'duplex-mirrored') {
          await renderA4FacePage(slice, 'front');
        }
        if (duplexMode === 'back-only') {
          const backSlots = mirrorGridSlotsForBackPage(slice, geom.cols, geom.rows);
          await renderA4FacePage(backSlots, 'back');
        } else if (duplexMode === 'duplex-mirrored') {
          const backSlots = mirrorGridSlotsForBackPage(slice, geom.cols, geom.rows);
          await renderA4FacePage(backSlots, 'back');
        }
      }
    }

    if (typeof onProgress === 'function') {
      await onProgress(employees.length, employees.length);
    }

    doc.end();
    await donePromise;
  } catch (err) {
    if (fileStream) {
      try { fileStream.destroy(); } catch (_) {}
    }
    throw err;
  } finally {
    assetCache.clear();
  }

  return {
    buffer: fileStream ? null : Buffer.concat(chunks),
    outputPath: outputPath || null,
    byteLength: byteCount,
    sha256: hash.digest('hex'),
    pageCount,
    outputMode,
    layoutType: resolvedLayout,
    orientation: dims.orientation,
    cardStandard: dims.cardStandard,
    pageWidthPt: outputMode === 'a4-sheet' ? Number(A4_WIDTH_PT.toFixed(2)) : Number((dims.widthPt + bleedPt * 2).toFixed(2)),
    pageHeightPt: outputMode === 'a4-sheet' ? Number(A4_HEIGHT_PT.toFixed(2)) : Number((dims.heightPt + bleedPt * 2).toFixed(2))
  };
}

module.exports = {
  A4_WIDTH_PT,
  A4_HEIGHT_PT,
  validateEmployeeForBatchPdf,
  computeA4SheetGeometry,
  mirrorGridSlotsForBackPage,
  generateBulkCardsPdf
};
