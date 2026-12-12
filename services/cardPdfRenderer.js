const PDFDocument = require('pdfkit');
const QRCode = require('qrcode');
const templatesLib = require('../lib/templates');

function formatDateDmy(rawDate) {
  let d = null;
  if (rawDate instanceof Date) {
    d = Number.isNaN(rawDate.getTime()) ? null : rawDate;
  } else if (rawDate) {
    const str = String(rawDate).trim();
    const dmy = str.match(/^(\d{2})[\/\-](\d{2})[\/\-](\d{4})$/);
    if (dmy) {
      d = new Date(`${dmy[3]}-${dmy[2]}-${dmy[1]}T00:00:00Z`);
    } else {
      d = new Date(str);
    }
  }
  if (!d || Number.isNaN(d.getTime())) d = new Date();
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = d.getUTCFullYear();
  return `${dd}-${mm}-${yyyy}`;
}

function resolveCardValidityDates(emp = {}, validityYears = 3, issueDate = null) {
  let issueObj = null;
  const rawIssue = issueDate || emp.cardIssueDate;
  if (rawIssue) {
    const dmy = String(rawIssue).trim().match(/^(\d{2})[\/\-](\d{2})[\/\-](\d{4})$/);
    issueObj = dmy ? new Date(`${dmy[3]}-${dmy[2]}-${dmy[1]}T00:00:00Z`) : new Date(rawIssue);
  }
  if (!issueObj || Number.isNaN(issueObj.getTime())) {
    issueObj = new Date();
  }
  const years = Math.max(1, Math.min(10, parseInt(validityYears || emp.cardValidity || 3, 10) || 3));
  const expObj = new Date(issueObj.getTime());
  expObj.setUTCFullYear(expObj.getUTCFullYear() + years);
  return {
    issueStr: formatDateDmy(issueObj),
    expiryStr: formatDateDmy(expObj),
    validityRange: `${formatDateDmy(issueObj)} - ${formatDateDmy(expObj)}`
  };
}

function buildVerificationUrl(emp = {}, baseUrl = 'https://valley-security-system1.onrender.com') {
  const cleanBase = String(baseUrl || 'https://valley-security-system1.onrender.com').replace(/\/+$/, '');
  const id = encodeURIComponent(emp.id || '');
  const tok = encodeURIComponent(emp.secureToken || '');
  return `${cleanBase}/verification.html?id=${id}${tok ? `&token=${tok}` : ''}`;
}

function resolveCardTokens(text, emp = {}, validityYears = 3, issueDate = null) {
  if (!text) return '';
  const { issueStr, expiryStr, validityRange } = resolveCardValidityDates(emp, validityYears, issueDate);
  const fullName = String(emp.name || emp.fullName || 'Employee Name').trim();
  const map = {
    emp_name: fullName,
    name: fullName,
    emp_id: emp.id || 'VSA-0000',
    id: emp.id || 'VSA-0000',
    father_name: emp.fatherName || emp.guardianName || '-',
    relation_type: emp.relationType || 'Father',
    designation: emp.designation || 'Security Guard',
    department: emp.department || '-',
    mobile: emp.mobile || '-',
    blood_group: emp.bloodGroup || '-',
    dob: emp.dob ? formatDateDmy(emp.dob) : '-',
    joining_date: emp.joiningDate ? formatDateDmy(emp.joiningDate) : '-',
    issue_date: issueStr,
    valid_until: expiryStr,
    expiry_date: expiryStr,
    validity: validityRange,
    address: emp.currentAddress || emp.permanentAddress || '-',
    work_location: emp.workLocation || emp.clientLocation || '-',
    district: emp.district || '-',
    state: emp.state || '-'
  };

  return String(text).replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key) => {
    const k = String(key).toLowerCase();
    return map[k] !== undefined ? String(map[k]) : '';
  });
}

function parseHexColor(color, fallback = '#0f172a') {
  if (!color || typeof color !== 'string') return fallback;
  const trimmed = color.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed;
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    return `#${trimmed[1]}${trimmed[1]}${trimmed[2]}${trimmed[2]}${trimmed[3]}${trimmed[3]}`;
  }
  return fallback;
}

function computeElementPdfBox(el, dims, bleedPt = 0) {
  const scaleX = dims.widthPt / dims.canvasWidthPx;
  const scaleY = dims.heightPt / dims.canvasHeightPx;
  const scaleFont = (scaleX + scaleY) / 2;

  const x = bleedPt + Number(el.x || 0) * scaleX;
  const y = bleedPt + Number(el.y || 0) * scaleY;
  const width = Math.max(2, Number(el.width || 40) * scaleX);
  const height = Math.max(2, Number(el.height || 20) * scaleY);

  return {
    id: el.id || '',
    type: el.type || '',
    x: Number(x.toFixed(4)),
    y: Number(y.toFixed(4)),
    width: Number(width.toFixed(4)),
    height: Number(height.toFixed(4)),
    xMm: Number(((x - bleedPt) / templatesLib.MM_TO_PT).toFixed(3)),
    yMm: Number(((y - bleedPt) / templatesLib.MM_TO_PT).toFixed(3)),
    widthMm: Number((width / templatesLib.MM_TO_PT).toFixed(3)),
    heightMm: Number((height / templatesLib.MM_TO_PT).toFixed(3)),
    scaleX,
    scaleY,
    scaleFont
  };
}

async function decodeImageBuffer(rawSrc, sharpFn = null) {
  if (!rawSrc || typeof rawSrc !== 'string') return null;
  if (!rawSrc.startsWith('data:image/') || rawSrc.startsWith('data:image/svg+xml')) return null;

  const match = rawSrc.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/);
  if (!match) return null;

  const subtype = match[1].toLowerCase();
  const rawBuf = Buffer.from(match[2], 'base64');
  if (subtype === 'png' || subtype === 'jpeg' || subtype === 'jpg') {
    if (!sharpFn) return rawBuf;
    try {
      return await sharpFn(rawBuf).png().toBuffer();
    } catch (_) {
      return rawBuf;
    }
  }
  if (sharpFn) {
    try {
      return await sharpFn(rawBuf).png().toBuffer();
    } catch (_) {
      return null;
    }
  }
  return null;
}

function drawCropMarks(doc, pageW, pageH, cardW, cardH, bleedPt) {
  if (bleedPt <= 0) return;
  const markLen = Math.min(bleedPt * 0.75, 10);
  const left = bleedPt;
  const top = bleedPt;
  const right = bleedPt + cardW;
  const bottom = bleedPt + cardH;

  doc.save().lineWidth(0.35).strokeColor('#0f172a');
  // Top-left
  doc.moveTo(0, top).lineTo(markLen, top).stroke();
  doc.moveTo(left, 0).lineTo(left, markLen).stroke();
  // Top-right
  doc.moveTo(pageW - markLen, top).lineTo(pageW, top).stroke();
  doc.moveTo(right, 0).lineTo(right, markLen).stroke();
  // Bottom-left
  doc.moveTo(0, bottom).lineTo(markLen, bottom).stroke();
  doc.moveTo(left, pageH - markLen).lineTo(left, pageH).stroke();
  // Bottom-right
  doc.moveTo(pageW - markLen, bottom).lineTo(pageW, bottom).stroke();
  doc.moveTo(right, pageH - markLen).lineTo(right, pageH).stroke();
  doc.restore();
}

function drawVectorQrCode(doc, text, box, opts = {}) {
  const qr = QRCode.create(String(text || 'https://valley-security-system1.onrender.com'), {
    errorCorrectionLevel: 'M'
  });
  const count = qr.modules.size;
  const pad = Math.min(box.width, box.height) * 0.08;
  const innerSize = Math.min(box.width, box.height) - pad * 2;
  const modSize = innerSize / count;
  const ox = box.x + (box.width - innerSize) / 2;
  const oy = box.y + (box.height - innerSize) / 2;

  doc.save();
  doc.rect(box.x, box.y, box.width, box.height).fill(parseHexColor(opts.background, '#ffffff'));
  const fg = parseHexColor(opts.color, '#000000');
  doc.fillColor(fg);
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (qr.modules.get(r, c)) {
        doc.rect(ox + c * modSize, oy + r * modSize, modSize + 0.05, modSize + 0.05).fill();
      }
    }
  }
  doc.restore();
}

function drawVectorBarcode(doc, value, box, opts = {}) {
  const text = String(value || 'VSA-0000');
  const bg = parseHexColor(opts.background, '#ffffff');
  const fg = parseHexColor(opts.lineColor, '#0f172a');
  const labelH = Math.min(10, box.height * 0.28);
  const padX = Math.max(2, box.width * 0.05);
  const padY = 2;
  const barAreaW = box.width - padX * 2;
  const barAreaH = Math.max(6, box.height - labelH - padY * 2);

  doc.save();
  doc.rect(box.x, box.y, box.width, box.height).fill(bg);

  // Deterministic bit sequence encoding value for visual barcode parity
  const bits = [];
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    for (let b = 6; b >= 0; b--) {
      bits.push((code >> b) & 1);
    }
    bits.push(0);
  }
  const barCount = Math.max(24, bits.length);
  const barW = barAreaW / barCount;
  doc.fillColor(fg);
  for (let i = 0; i < barCount; i++) {
    const bit = bits[i % bits.length];
    if (bit || i === 0 || i === 2 || i === barCount - 1 || i === barCount - 3) {
      doc.rect(box.x + padX + i * barW, box.y + padY, Math.max(0.5, barW * 0.72), barAreaH).fill();
    }
  }

  doc.font('Courier-Bold').fontSize(Math.max(5.5, labelH * 0.85)).fillColor(fg);
  doc.text(text, box.x, box.y + box.height - labelH, {
    width: box.width,
    align: 'center',
    lineBreak: false
  });
  doc.restore();
}

function drawFittedText(doc, text, box, { font = 'Helvetica-Bold', preferredPt = 10, minPt = 5.5, color = '#0f172a', align = 'left', lineBreak = false } = {}) {
  let size = Math.max(minPt, preferredPt);
  doc.save();
  doc.font(font).fillColor(parseHexColor(color, '#0f172a'));
  if (!lineBreak) {
    while (size > minPt) {
      doc.fontSize(size);
      if (doc.widthOfString(text) <= box.width - 2) break;
      size -= 0.5;
    }
    doc.fontSize(size);
    doc.text(text, box.x, box.y + Math.max(0, (box.height - size) * 0.25), {
      width: box.width,
      height: box.height,
      align,
      lineBreak: false,
      ellipsis: true
    });
  } else {
    doc.fontSize(size);
    doc.text(text, box.x, box.y, {
      width: box.width,
      height: box.height,
      align,
      lineGap: 1.2
    });
  }
  doc.restore();
}

async function decodeImageCached(dataUri, sharpFn, assetCache) {
  if (!dataUri || typeof dataUri !== 'string') return null;
  if (assetCache && assetCache.has(dataUri)) return assetCache.get(dataUri);
  const buf = await decodeImageBuffer(dataUri, sharpFn);
  if (assetCache) assetCache.set(dataUri, buf);
  return buf;
}

async function renderCardFace(doc, {
  emp,
  tpl,
  layoutObj,
  dims,
  side,
  bleedPt = 0,
  cropMarks = false,
  validityYears = 3,
  issueDate = null,
  baseUrl,
  sharpFn,
  offsetXPt = 0,
  offsetYPt = 0,
  skipAddPage = false,
  assetCache = null
}) {
  const pageW = dims.widthPt + bleedPt * 2;
  const pageH = dims.heightPt + bleedPt * 2;

  if (!skipAddPage) {
    doc.addPage({ size: [pageW, pageH], margin: 0 });
  }
  const hasOffset = offsetXPt !== 0 || offsetYPt !== 0;
  if (hasOffset) {
    doc.save();
    doc.translate(offsetXPt, offsetYPt);
  }
  const bg = layoutObj.background || {};
  const radius = Number(bg.borderRadius !== undefined ? bg.borderRadius : 14) * (dims.widthPt / dims.canvasWidthPx);
  const bgColor = parseHexColor(bg.color || tpl.backgroundColor, '#ffffff');
  const accentColor = parseHexColor(bg.accent || tpl.accentColor, '#009688');
  const headerBgColor = parseHexColor(bg.headerBg || tpl.headerBgColor, '#0e3e2b');

  // Card base + rounded clip
  doc.save();
  if (bleedPt > 0) {
    doc.rect(0, 0, pageW, pageH).fill(bgColor);
  }
  doc.roundedRect(bleedPt, bleedPt, dims.widthPt, dims.heightPt, radius).fill(bgColor);
  doc.roundedRect(bleedPt, bleedPt, dims.widthPt, dims.heightPt, radius).clip();

  const rawElements = side === 'back'
    ? (Array.isArray(layoutObj.backElements) && layoutObj.backElements.length > 0
      ? layoutObj.backElements
      : templatesLib.buildDefaultUnifiedLayouts(tpl)[dims.orientation].backElements)
    : (Array.isArray(layoutObj.elements) ? layoutObj.elements : []);

  const elements = [...rawElements]
    .filter((el) => el && el.visible !== false)
    .sort((a, b) => Number(a.zIndex || 1) - Number(b.zIndex || 1));

  const boxes = [];
  const verificationUrl = buildVerificationUrl(emp, baseUrl);
  const logoBuf = await decodeImageCached(tpl.logo, sharpFn, assetCache);
  const photoBuf = await decodeImageCached(emp.photoDataUri || emp.documents?.photo || emp.photo, sharpFn, assetCache);
  const sigBuf = await decodeImageCached(emp.signatureDataUri || emp.documents?.signature, sharpFn, assetCache);

  for (const el of elements) {
    const box = computeElementPdfBox(el, dims, bleedPt);
    boxes.push({ id: el.id, type: el.type, ...box });
    const p = el.properties || {};

    switch (el.type) {
      case 'svg-wave-top': {
        const c1 = parseHexColor(p.headerBgColor, headerBgColor);
        const c2 = parseHexColor(p.accentColor, accentColor);
        doc.save();
        doc.moveTo(box.x, box.y)
          .lineTo(box.x + box.width, box.y)
          .lineTo(box.x + box.width, box.y + box.height * 0.56)
          .bezierCurveTo(
            box.x + box.width * 0.72, box.y + box.height * 0.82,
            box.x + box.width * 0.32, box.y + box.height * 0.65,
            box.x, box.y + box.height * 0.94
          )
          .closePath()
          .fillOpacity(0.32)
          .fill(c2);
        doc.moveTo(box.x, box.y)
          .lineTo(box.x + box.width, box.y)
          .lineTo(box.x + box.width, box.y + box.height * 0.46)
          .bezierCurveTo(
            box.x + box.width * 0.7, box.y + box.height * 0.72,
            box.x + box.width * 0.28, box.y + box.height * 0.55,
            box.x, box.y + box.height * 0.85
          )
          .closePath()
          .fillOpacity(1)
          .fill(c1);
        doc.restore();
        break;
      }

      case 'svg-wave-bottom': {
        const c1 = parseHexColor(p.headerBgColor, headerBgColor);
        const c2 = parseHexColor(p.accentColor, accentColor);
        doc.save();
        doc.moveTo(box.x, box.y + box.height)
          .lineTo(box.x + box.width, box.y + box.height)
          .lineTo(box.x + box.width, box.y + box.height * 0.2)
          .bezierCurveTo(
            box.x + box.width * 0.72, box.y + box.height * 0.65,
            box.x + box.width * 0.42, box.y + box.height * 0.45,
            box.x + box.width * 0.2, box.y + box.height
          )
          .closePath()
          .fillOpacity(0.6)
          .fill(c2);
        doc.moveTo(box.x + box.width * 0.35, box.y + box.height)
          .lineTo(box.x + box.width, box.y + box.height)
          .lineTo(box.x + box.width, box.y + box.height * 0.35)
          .closePath()
          .fillOpacity(1)
          .fill(c1);
        doc.restore();
        break;
      }

      case 'shape': {
        const fill = parseHexColor(p.fill, headerBgColor);
        const bw = Number(p.borderWidth || 0) * box.scaleFont;
        const bc = parseHexColor(p.borderColor, accentColor);
        const br = Number(p.borderRadius || 0) * box.scaleFont;
        const opacity = p.opacity !== undefined ? Number(p.opacity) : 1;
        doc.save();
        if (p.fill !== 'transparent') {
          doc.fillOpacity(opacity).roundedRect(box.x, box.y, box.width, box.height, br).fill(fill);
        }
        if (bw > 0) {
          doc.lineWidth(bw).strokeOpacity(opacity).strokeColor(bc).roundedRect(box.x, box.y, box.width, box.height, br).stroke();
        }
        doc.restore();
        break;
      }

      case 'guilloche-pattern':
      case 'guilloche-waves': {
        const wc = parseHexColor(p.color, accentColor);
        doc.save().lineWidth(0.55).strokeOpacity(Number(p.opacity !== undefined ? p.opacity : 0.14)).strokeColor(wc);
        for (let i = 0; i < 4; i++) {
          const yOff = box.y + box.height * (0.38 + i * 0.12);
          doc.moveTo(box.x, yOff)
            .bezierCurveTo(box.x + box.width * 0.3, yOff - 12, box.x + box.width * 0.7, yOff + 12, box.x + box.width, yOff - 4)
            .stroke();
        }
        doc.restore();
        break;
      }

      case 'hologram-overlay': {
        doc.save();
        doc.circle(box.x + box.width / 2, box.y + box.height / 2, Math.min(box.width, box.height) * 0.45)
          .fillOpacity(0.18).fill('#38bdf8')
          .lineWidth(0.75).strokeOpacity(0.55).strokeColor('#a855f7').stroke();
        drawFittedText(doc, 'VERIFIED', { x: box.x, y: box.y + box.height * 0.32, width: box.width, height: box.height * 0.36 }, {
          font: 'Helvetica-Bold',
          preferredPt: 5.5,
          minPt: 3.5,
          color: '#0f172a',
          align: 'center'
        });
        doc.restore();
        break;
      }

      case 'microtext-line': {
        const raw = resolveCardTokens(p.text || 'VALLEY SECURITY OFFICIAL ID', emp, validityYears, issueDate);
        const repeated = `${raw} • ${raw} • ${raw}`;
        drawFittedText(doc, repeated, box, {
          font: 'Courier',
          preferredPt: Math.max(3.5, Number(p.fontSize || 4) * box.scaleFont),
          minPt: 3,
          color: p.color || '#64748b',
          align: 'left'
        });
        break;
      }

      case 'security-watermark': {
        const mark = resolveCardTokens(p.text || 'VALLEY SECURITY', emp, validityYears, issueDate);
        doc.save().fillOpacity(Number(p.opacity !== undefined ? p.opacity : 0.08));
        drawFittedText(doc, mark, box, {
          font: 'Helvetica-Bold',
          preferredPt: Number(p.fontSize || 16) * box.scaleFont,
          minPt: 6,
          color: p.color || accentColor,
          align: 'center'
        });
        doc.restore();
        break;
      }

      case 'agency-brand': {
        const rawTitle = resolveCardTokens(p.title || tpl.headerText || 'VALLEY SECURITY AGENCY', emp, validityYears, issueDate);
        const rawSub = resolveCardTokens(p.subtitle || tpl.subheaderText || 'SHAHIDGUNJ SRINAGAR', emp, validityYears, issueDate);
        const logoPt = Math.min(box.height * 0.86, Number(p.logoSize || 34) * box.scaleFont);
        const textX = box.x + logoPt + 6;
        const textW = Math.max(20, box.width - logoPt - 6);

        if (logoBuf) {
          try {
            doc.save();
            doc.roundedRect(box.x, box.y, logoPt, logoPt, 3).fill('#ffffff');
            doc.image(logoBuf, box.x + 1.5, box.y + 1.5, { fit: [logoPt - 3, logoPt - 3], align: 'center', valign: 'center' });
            doc.restore();
          } catch (_) {}
        } else {
          doc.save().roundedRect(box.x, box.y, logoPt, logoPt, 3).fill('#ffffff').restore();
          drawFittedText(doc, 'VSA', { x: box.x, y: box.y + logoPt * 0.2, width: logoPt, height: logoPt * 0.6 }, { font: 'Helvetica-Bold', preferredPt: logoPt * 0.4, color: headerBgColor, align: 'center' });
        }

        const titleColor = parseHexColor(p.color, '#ffffff');
        drawFittedText(doc, rawTitle.toUpperCase(), { x: textX, y: box.y, width: textW, height: box.height * 0.58 }, {
          font: 'Helvetica-Bold',
          preferredPt: Number(p.titleFontSize || 12) * box.scaleFont,
          minPt: 6,
          color: titleColor
        });
        drawFittedText(doc, rawSub.toUpperCase(), { x: textX, y: box.y + box.height * 0.56, width: textW, height: box.height * 0.4 }, {
          font: 'Helvetica',
          preferredPt: Number(p.subtitleFontSize || 6.5) * box.scaleFont,
          minPt: 4.5,
          color: titleColor
        });
        break;
      }

      case 'agency-logo': {
        if (logoBuf) {
          try {
            doc.image(logoBuf, box.x, box.y, { fit: [box.width, box.height], align: 'center', valign: 'center' });
          } catch (_) {}
        }
        break;
      }

      case 'employee-photo': {
        const shape = p.shape || 'rounded';
        const rPt = shape === 'circle' ? Math.min(box.width, box.height) / 2 : (shape === 'rounded' ? 6 * box.scaleFont : 0);
        const bw = Number(p.borderWidth || 2.5) * box.scaleFont;
        const bc = parseHexColor(p.borderColor, '#ffffff');

        doc.save();
        if (photoBuf) {
          if (shape === 'circle') {
            doc.circle(box.x + box.width / 2, box.y + box.height / 2, Math.min(box.width, box.height) / 2).clip();
          } else {
            doc.roundedRect(box.x, box.y, box.width, box.height, rPt).clip();
          }
          try {
            doc.image(photoBuf, box.x, box.y, { cover: [box.width, box.height], align: 'center', valign: 'center' });
          } catch (_) {}
          doc.restore();
        } else {
          doc.roundedRect(box.x, box.y, box.width, box.height, rPt).fill(headerBgColor);
          doc.restore();
          const initial = String(emp.name || '?').trim().charAt(0).toUpperCase() || '?';
          drawFittedText(doc, initial, { x: box.x, y: box.y + box.height * 0.25, width: box.width, height: box.height * 0.5 }, {
            font: 'Helvetica-Bold',
            preferredPt: box.height * 0.4,
            color: '#ffffff',
            align: 'center'
          });
        }

        doc.save().lineWidth(bw).strokeColor(bc);
        if (shape === 'circle') {
          doc.circle(box.x + box.width / 2, box.y + box.height / 2, Math.min(box.width, box.height) / 2).stroke();
        } else {
          doc.roundedRect(box.x, box.y, box.width, box.height, rPt).stroke();
        }
        doc.restore();
        break;
      }

      case 'employee-name': {
        const empName = String(emp.name || emp.fullName || 'EMPLOYEE NAME').toUpperCase();
        drawFittedText(doc, empName, box, {
          font: 'Helvetica-Bold',
          preferredPt: Number(p.fontSize || 16) * box.scaleFont,
          minPt: 7,
          color: p.color || '#0f172a',
          align: p.textAlign || 'left'
        });
        break;
      }

      case 'designation': {
        const desig = String(emp.designation || 'SECURITY GUARD').toUpperCase();
        drawFittedText(doc, desig, box, {
          font: 'Helvetica-Bold',
          preferredPt: Number(p.fontSize || 11) * box.scaleFont,
          minPt: 6,
          color: p.color || accentColor,
          align: p.textAlign || 'left'
        });
        break;
      }

      case 'badge-pill': {
        const label = resolveCardTokens(p.text || 'IDENTITY CARD', emp, validityYears, issueDate);
        if (p.background && p.background !== 'transparent') {
          doc.save().roundedRect(box.x, box.y, box.width, box.height, 4).fill(parseHexColor(p.background, accentColor)).restore();
        }
        drawFittedText(doc, label, box, {
          font: 'Helvetica-Bold',
          preferredPt: Number(p.fontSize || 10) * box.scaleFont,
          minPt: 5.5,
          color: p.color || '#ffffff',
          align: p.textAlign || 'center'
        });
        break;
      }

      case 'custom-text': {
        const txt = resolveCardTokens(p.text || '', emp, validityYears, issueDate);
        drawFittedText(doc, txt, box, {
          font: String(p.fontWeight || '') >= '600' || p.fontWeight === 'bold' ? 'Helvetica-Bold' : 'Helvetica',
          preferredPt: Number(p.fontSize || 10) * box.scaleFont,
          minPt: 5,
          color: p.color || '#0f172a',
          align: p.textAlign || 'left',
          lineBreak: true
        });
        break;
      }

      case 'details-table': {
        const { expiryStr } = resolveCardValidityDates(emp, validityYears, issueDate);
        const relPrefix = emp.relationType === 'Husband' ? 'W/O' : (emp.relationType === 'Guardian' ? 'C/O' : 'S/O');
        const rows = [
          ['ID No.', emp.id || '-'],
          [relPrefix, emp.fatherName || emp.guardianName || '-'],
          ['Dept.', emp.department || '-'],
          ['Phone', emp.mobile || '-'],
          ['Blood', emp.bloodGroup || '-'],
          ['Valid Upto', expiryStr]
        ];
        const fontSize = Math.max(4.8, Number(p.fontSize || 9.5) * box.scaleFont);
        const rowH = Math.min(fontSize * 1.45, box.height / rows.length);
        const labelW = Math.min(box.width * 0.42, Number(p.labelWidth || 70) * box.scaleX);
        const labelColor = parseHexColor(p.labelColor, '#475569');
        const valueColor = parseHexColor(p.valueColor, '#0f172a');

        rows.forEach(([k, v], idx) => {
          const ry = box.y + idx * rowH;
          doc.save().font('Helvetica-Bold').fontSize(fontSize).fillColor(labelColor);
          doc.text(`${k}:`, box.x, ry, { width: labelW, lineBreak: false, ellipsis: true });
          doc.font('Helvetica-Bold').fillColor(valueColor);
          doc.text(String(v), box.x + labelW + 2, ry, { width: Math.max(10, box.width - labelW - 2), lineBreak: false, ellipsis: true });
          doc.restore();
        });
        break;
      }

      case 'qr-code': {
        drawVectorQrCode(doc, verificationUrl, box, {
          background: p.background || '#ffffff',
          color: p.color || '#000000'
        });
        break;
      }

      case 'barcode': {
        const codeVal = resolveCardTokens(p.value || '{{emp_id}}', emp, validityYears, issueDate) || (emp.id || 'VSA-0000');
        drawVectorBarcode(doc, codeVal, box, {
          background: p.background || '#ffffff',
          lineColor: p.lineColor || '#0f172a'
        });
        break;
      }

      case 'signature': {
        const label = p.label || 'Authorised Signatory';
        const sigAreaH = Math.max(8, box.height - 9);
        if (sigBuf) {
          try {
            doc.image(sigBuf, box.x, box.y, { fit: [box.width, sigAreaH], align: 'center', valign: 'center' });
          } catch (_) {}
        } else {
          doc.save().lineWidth(1).strokeColor('#0f172a');
          doc.moveTo(box.x + box.width * 0.15, box.y + sigAreaH * 0.65)
            .bezierCurveTo(
              box.x + box.width * 0.35, box.y + sigAreaH * 0.15,
              box.x + box.width * 0.65, box.y + sigAreaH * 0.85,
              box.x + box.width * 0.85, box.y + sigAreaH * 0.4
            )
            .stroke()
            .restore();
        }
        drawFittedText(doc, label, { x: box.x, y: box.y + sigAreaH, width: box.width, height: 9 }, {
          font: 'Helvetica-Bold',
          preferredPt: 5.5,
          minPt: 4.5,
          color: '#334155',
          align: 'center'
        });
        break;
      }

      default:
        break;
    }
  }

  doc.restore();

  // Outer perimeter border matching UI border
  const borderWidthPt = Number(bg.borderWidth || 1.5) * 0.5;
  doc.save().lineWidth(borderWidthPt).strokeColor(accentColor);
  doc.roundedRect(bleedPt, bleedPt, dims.widthPt, dims.heightPt, radius).stroke();
  doc.restore();

  if (cropMarks && bleedPt > 0) {
    drawCropMarks(doc, pageW, pageH, dims.widthPt, dims.heightPt, bleedPt);
  }
  if (hasOffset) {
    doc.restore();
  }

  return {
    side,
    pageWidthPt: Number(pageW.toFixed(4)),
    pageHeightPt: Number(pageH.toFixed(4)),
    elementBoxes: boxes
  };
}

async function renderEmployeeCardPdf({
  employee = {},
  template = {},
  side = 'duplex',
  validityYears = 3,
  issueDate = null,
  baseUrl = 'https://valley-security-system1.onrender.com',
  includeBleed = false,
  cropMarks = false,
  orientation = null,
  sharpFn = null
} = {}) {
  const tpl = templatesLib.normalizeUnifiedTemplate(template);
  const dims = templatesLib.resolveTemplateDimensions(tpl, orientation || tpl.layout);
  const layoutObj = (tpl.layouts && tpl.layouts[dims.orientation]) || templatesLib.buildDefaultUnifiedLayouts(tpl)[dims.orientation];
  const bleedPt = includeBleed ? templatesLib.mmToPt(3) : 0;

  const doc = new PDFDocument({
    autoFirstPage: false,
    compress: true,
    info: {
      Title: `VSA ID Card - ${employee.id || employee.name || 'Badge'}`,
      Author: 'Valley Security Service Agency Pvt Ltd.',
      Creator: 'VSA Unified Card Engine v4'
    }
  });

  const chunks = [];
  const bufferPromise = new Promise((resolve, reject) => {
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const sides = side === 'duplex' ? ['front', 'back'] : [side === 'back' ? 'back' : 'front'];
  const renderedFaces = [];
  for (const s of sides) {
    const faceMeta = await renderCardFace(doc, {
      emp: employee,
      tpl,
      layoutObj,
      dims,
      side: s,
      bleedPt,
      cropMarks,
      validityYears: validityYears || tpl.defaultValidityYears || 3,
      issueDate,
      baseUrl,
      sharpFn
    });
    renderedFaces.push(faceMeta);
  }

  doc.end();
  const buffer = await bufferPromise;

  return {
    buffer,
    pageCount: sides.length,
    widthPt: dims.widthPt,
    heightPt: dims.heightPt,
    widthMm: dims.widthMm,
    heightMm: dims.heightMm,
    orientation: dims.orientation,
    cardStandard: dims.cardStandard,
    renderedFaces
  };
}

module.exports = {
  formatDateDmy,
  resolveCardValidityDates,
  buildVerificationUrl,
  resolveCardTokens,
  computeElementPdfBox,
  drawCropMarks,
  renderCardFace,
  renderEmployeeCardPdf
};
