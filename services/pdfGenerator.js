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
const { activeCardEmployee } = require('../lib/employees');
const { BoundedLruCache } = require('../lib/cache');
const cardPdfRenderer = require('./cardPdfRenderer');

const A4_WIDTH_PT = templatesLib.mmToPt(210);   // 595.2756 pt
const A4_HEIGHT_PT = templatesLib.mmToPt(297);  // 841.8898 pt
const PROGRESS_INTERVAL = 15;
const RENDER_SLICE_MS = 20;

function validateEmployeeForBatchPdf(emp, { requirePhoto = false } = {}) {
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
  if (!activeCardEmployee(emp)) {
    reasons.push('INACTIVE_STATUS:' + (emp.status || 'UNKNOWN'));
  }
  if (requirePhoto) {
    // A stale API URL is only a reference. The renderer needs embedded media.
    const photo = emp.photoDataUri || emp.documents?.photo || emp.photo;
    if (typeof photo !== 'string' || !/^data:image\/(?:jpeg|jpg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/i.test(photo)) {
      reasons.push('MISSING_PHOTO');
    }
  }
  return { valid: reasons.length === 0, reasons };
}

function sheetError(message) {
  return Object.assign(new RangeError(message), { code: 'INVALID_SHEET_LAYOUT' });
}

// Reserve 16pt for the edge crosshairs and 9pt for crop strokes between cards.
// Keep physical card size unchanged, even when the caller requests too many slots.
function fitAxis(page, size, count) {
  const free = page - size * count;
  if (!Number.isFinite(size) || size <= 0 || free < 32 + (count - 1) * 9) {
    throw sheetError('Cards do not fit this A4 layout. Choose fewer cards or change orientation.');
  }
  const gap = count === 1 ? 0 : Math.min(18, free / (count + 1), (free - 32) / (count - 1));
  return { gap, margin: (free - gap * (count - 1)) / 2 };
}

function computeA4SheetGeometry(layoutType = '8up', cardDims = { widthPt: 242.65, heightPt: 153.01 }) {
  const layout = String(layoutType).toLowerCase();
  const grids = { '1up': [1, 1], '4up': [2, 2], '8up': [2, 4], '9up': [3, 3], '10up': [2, 5] };
  if (!Object.hasOwn(grids, layout)) throw sheetError('Unsupported A4 layout.');
  const [cols, rows] = grids[layout];
  const { gap: colGapPt, margin: marginLeftPt } = fitAxis(A4_WIDTH_PT, cardDims.widthPt, cols);
  const { gap: rowGapPt, margin: marginTopPt } = fitAxis(A4_HEIGHT_PT, cardDims.heightPt, rows);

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
  duplexMode = 'front-only',    // 'duplex-mirrored' | 'front-only' | 'back-only'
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
  if (outputMode === 'a4-sheet' && orientation != null && !['horizontal', 'vertical'].includes(orientation)) {
    throw sheetError('Unsupported A4 orientation.');
  }
  const tpl = templatesLib.normalizeUnifiedTemplate(template);
  const resolvedLayout = layoutType ? String(layoutType).toLowerCase() : ((orientation || tpl.layout) === 'vertical' ? '9up' : '8up');
  const inferredSheetOrientation = resolvedLayout === '9up'
    ? 'vertical'
    : (resolvedLayout === '8up' || resolvedLayout === '10up' ? 'horizontal' : tpl.layout);
  const resolvedOrientation = orientation || (outputMode === 'a4-sheet' ? inferredSheetOrientation : tpl.layout);
  const dims = templatesLib.resolveTemplateDimensions(tpl, resolvedOrientation);
  const geom = outputMode === 'a4-sheet' ? computeA4SheetGeometry(resolvedLayout, dims) : null;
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
    fileStream = fs.createWriteStream(outputPath, { flags: 'wx', mode: 0o600 });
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

  // Opening or writing a volume can fail while the renderer is awaiting an image.
  // Observe the rejection immediately and propagate it when the PDF stream settles.
  donePromise.catch(() => {});
  const assetCache = new BoundedLruCache({ maxEntries: 64, maxBytes: 16 * 1024 * 1024 });
  let pageCount = 0;

  // A complex front or a full sheet of backs can take much longer than a
  // simple card. Bound uninterrupted work independently of progress writes.
  let nextYield = performance.now() + RENDER_SLICE_MS;
  async function servicePendingRequests() {
    if (performance.now() < nextYield) return;
    await new Promise(resolve => setImmediate(resolve));
    nextYield = performance.now() + RENDER_SLICE_MS;
  }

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
          await servicePendingRequests();
        }
        if ((i + 1) % PROGRESS_INTERVAL === 0 && typeof onProgress === 'function') {
          await onProgress(i + 1, employees.length);
        }
      }
    } else {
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
            await servicePendingRequests();
            if (side === 'front' || duplexMode === 'back-only') {
              renderedCards++;
              if (renderedCards % PROGRESS_INTERVAL === 0 && typeof onProgress === 'function') {
                await onProgress(renderedCards, employees.length);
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
