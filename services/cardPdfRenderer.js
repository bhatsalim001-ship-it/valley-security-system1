const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const QRCode = require('qrcode');
const JsBarcode = require('jsbarcode');
const templatesLib = require('../lib/templates');

const LOCAL_IMG_CACHE = new Map();
function loadLocalPublicImage(filename) {
  if (LOCAL_IMG_CACHE.has(filename)) return LOCAL_IMG_CACHE.get(filename);
  try {
    const buf = fs.readFileSync(path.join(__dirname, '..', 'public', 'img', filename));
    LOCAL_IMG_CACHE.set(filename, buf);
    return buf;
  } catch (_) {
    return null;
  }
}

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
  const minDim = el.type === 'shape' ? 0.25 : 2;
  const width = Math.max(minDim, Number(el.width || 40) * scaleX);
  const height = Math.max(minDim, Number(el.height || 20) * scaleY);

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
  const showLabel = opts.showLabel !== false;
  const labelH = showLabel ? Math.min(10, box.height * 0.28) : 0;
  const padY = Math.min(2, (box.height - labelH) * 0.2);
  const barAreaH = box.height - labelH - padY * 2;

  // The object renderer returns the same modules as the browser canvas,
  // including start, checksum and stop patterns. Keep the PDF fully vector.
  const format = String(opts.format || 'CODE128').toUpperCase();
  if (!['CODE128', 'CODE39', 'EAN13'].includes(format)) {
    throw new Error('Unsupported card barcode format');
  }
  const output = {};
  try {
    JsBarcode(output, text, { format, displayValue: false, margin: 0 });
  } catch {
    // JsBarcode's exception can contain the raw employee data.
    throw new Error(`Invalid card barcode value for ${format}`);
  }
  const modules = output.encodings.map(part => part.data).join('');
  const quiet = format === 'EAN13' ? 11 : 10;
  const unit = box.width / (modules.length + 2 * quiet);

  doc.save();
  doc.rect(box.x, box.y, box.width, box.height).fill(bg);
  // Draw contiguous bars as one path. Rounding individual modules or imposing
  // a minimum stroke width can merge adjacent bars on small cards.
  for (const run of modules.matchAll(/1+/g)) {
    doc.rect(box.x + (quiet + run.index) * unit, box.y + padY, run[0].length * unit, barAreaH);
  }
  doc.fill(fg);

  if (showLabel) {
    doc.font('Courier-Bold').fontSize(Math.max(5.5, labelH * 0.85)).fillColor(fg);
    doc.text(text, box.x, box.y + box.height - labelH, {
      width: box.width,
      align: 'center',
      lineBreak: false
    });
  }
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

function renderLuxuryMountainBackPdf(doc, { emp, tpl, dims, bleedPt = 0, validityYears = 3, issueDate = null, logoBuf = null }) {
  const isHoriz = dims.widthPt >= dims.heightPt;
  const cw = isHoriz ? 500 : 320;
  const ch = isHoriz ? 320 : 500;
  const sx = dims.widthPt / cw;
  const sy = dims.heightPt / ch;
  const sf = (sx + sy) / 2;
  const px = (x) => bleedPt + x * sx;
  const py = (y) => bleedPt + y * sy;

  const { issueStr, expiryStr } = resolveCardValidityDates(emp, validityYears, issueDate);
  const empId = String(emp.id || 'VSA-0000').trim();
  const bloodGroup = String(emp.bloodGroup || '-').trim() || '-';
  const headerTitle = String(tpl.headerText || 'VALLEY SECURITY AGENCY').replace(/\s+/g, ' ').trim().toUpperCase();
  const rawSub = String(tpl.subheaderText || 'SHAHIDGUNJ SRINAGAR 7889311608').replace(/\s+/g, ' ').trim().toUpperCase();
  const headerSub = rawSub.includes('7889311608') ? rawSub : `${rawSub} 7889311608`;

  const resolvedLogo = loadLocalPublicImage('vsa-logo.png') || logoBuf;
  const mountainBuf = loadLocalPublicImage('kashmir-mountains-back.png');
  const contactPhone = '7889311608';
  const contactEmail = 'vllscrtservice@gmail.com';
  const contactWeb = 'www.valleysecurityserviceagency.in';
  const terms = [
    'This ID card is the property of Valley Security Agency.',
    'It is valid only for official duties and authorized premises.',
    'The card must be worn visibly at all times while on duty.',
    'It is non-transferable and must be surrendered on cessation of employment.',
    'Loss or damage of the card must be reported immediately to the office.'
  ];

  // Crisp pure white base
  doc.save().rect(bleedPt, bleedPt, dims.widthPt, dims.heightPt).fill('#ffffff').restore();

  // Mountain + pine forest watermark band above footer
  if (mountainBuf) {
    try {
      const mH = isHoriz ? 62 * sy : 42 * sy;
      const mY = bleedPt + dims.heightPt - (isHoriz ? 32 * sy : 58 * sy) - mH;
      doc.save().fillOpacity(0.92).image(mountainBuf, bleedPt, mY, { width: dims.widthPt, height: mH }).restore();
    } catch (_) {}
  }

  // Top rose ribbon wave + rich crimson linear-gradient wave
  const waveBottomY = isHoriz ? 94 : 112;
  const waveRightY = isHoriz ? 59 : 86;
  const topRightY = isHoriz ? 51 : 78;
  const topLeftY = isHoriz ? 87 : 104;
  doc.save()
    .moveTo(px(0), py(0)).lineTo(px(cw), py(0)).lineTo(px(cw), py(waveRightY))
    .bezierCurveTo(px(cw * 0.72), py(waveRightY - 12), px(cw * 0.34), py(waveBottomY - 22), px(0), py(waveBottomY))
    .closePath().fillOpacity(0.82).fill('#f3b6b8').restore();

  const headerGrad = doc.linearGradient(px(0), py(0), px(cw), py(0));
  headerGrad.stop(0, '#7f0000').stop(0.55, '#a80000').stop(1, '#cc0f0f');
  doc.save()
    .moveTo(px(0), py(0)).lineTo(px(cw), py(0)).lineTo(px(cw), py(topRightY))
    .bezierCurveTo(px(cw * 0.7), py(topRightY - 12), px(cw * 0.32), py(topLeftY - 22), px(0), py(topLeftY))
    .closePath().fill(headerGrad).restore();

  // White rounded-bottom logo tab
  const tabX = isHoriz ? 16 : 12;
  const tabW = isHoriz ? 84 : 64;
  const tabH = isHoriz ? 74 : 64;
  doc.save().roundedRect(px(tabX), py(-8), tabW * sx, (tabH + 8) * sy, 10 * sf).fill('#ffffff').restore();
  if (resolvedLogo) {
    try {
      doc.image(resolvedLogo, px(tabX + 4), py(4), { fit: [(tabW - 8) * sx, (tabH - 8) * sy], align: 'center', valign: 'center' });
    } catch (_) {}
  }

  // Header brand title & subtitle (with exact mobile number 7889311608)
  const textX = isHoriz ? 108 : 84;
  const textW = (cw - textX - (isHoriz ? 14 : 10)) * sx;
  drawFittedText(doc, headerTitle, { x: px(textX), y: py(isHoriz ? 10 : 14), width: textW, height: (isHoriz ? 26 : 22) * sy }, {
    font: 'Times-Bold',
    preferredPt: (isHoriz ? (headerTitle.length > 26 ? 16 : 19.5) : 12.5) * sf,
    minPt: 6,
    color: '#ffffff',
    align: 'center'
  });
  drawFittedText(doc, headerSub, { x: px(textX), y: py(isHoriz ? 34 : 36), width: textW, height: 14 * sy }, {
    font: 'Times-Bold',
    preferredPt: (isHoriz ? (headerSub.length > 42 ? 8.3 : 10.2) : 7.2) * sf,
    minPt: 4.5,
    color: '#ffffff',
    align: 'center'
  });

  // Terms & Conditions gradient pill + 5 bullets
  const pillX = isHoriz ? 22 : 16;
  const pillY = isHoriz ? 96 : 118;
  const pillW = isHoriz ? 156 : 146;
  const pillH = 19;
  const pillGrad = doc.linearGradient(px(pillX), py(pillY), px(pillX + pillW), py(pillY));
  pillGrad.stop(0, '#7f0000').stop(1, '#c01010');
  doc.save().roundedRect(px(pillX), py(pillY), pillW * sx, pillH * sy, (pillH / 2) * sf).fill(pillGrad).restore();
  drawFittedText(doc, 'TERMS & CONDITIONS', { x: px(pillX), y: py(pillY + 1), width: pillW * sx, height: (pillH - 2) * sy }, {
    font: 'Helvetica-Bold',
    preferredPt: (isHoriz ? 10.2 : 9.6) * sf,
    minPt: 5.5,
    color: '#ffffff',
    align: 'center'
  });

  const bulletW = (isHoriz ? 255 : 276) * sx;
  let curY = pillY + 26;
  doc.save();
  for (const line of terms) {
    doc.rect(px(pillX + 1), py(curY + 2.5), 4.6 * sx, 4.6 * sy).fill('#991b1b');
    doc.font('Helvetica').fontSize((isHoriz ? 9 : 9.4) * sf).fillColor('#0f172a');
    const h = doc.heightOfString(line, { width: bulletW, lineGap: 0.6 });
    doc.text(line, px(pillX + 11), py(curY), { width: bulletW, lineGap: 0.6 });
    curY += (h / sy) + (isHoriz ? 4.2 : 5.5);
  }
  doc.restore();

  // Divider + Right column (horizontal) or stacked section (vertical)
  if (isHoriz) {
    doc.save().lineWidth(1.2 * sf).strokeColor('#b91c1c')
      .moveTo(px(298), py(96)).lineTo(px(298), py(224)).stroke().restore();
  } else {
    doc.save().lineWidth(1.2 * sf).strokeColor('#b91c1c')
      .moveTo(px(16), py(curY + 6)).lineTo(px(304), py(curY + 6)).stroke().restore();
  }

  const rx = isHoriz ? 312 : 34;
  let ry = isHoriz ? 98 : curY + 18;
  const rows = [
    ['Blood Group', bloodGroup],
    ['Date of Issue', issueStr],
    ['Valid Upto', expiryStr]
  ];
  const labelColW = isHoriz ? 72 : 84;
  for (const [k, v] of rows) {
    doc.save().font('Times-Bold').fontSize((isHoriz ? 10.6 : 11.2) * sf);
    doc.fillColor('#0f172a').text(k, px(rx), py(ry), { width: labelColW * sx, lineBreak: false });
    doc.fillColor('#0f172a').text(':', px(rx + labelColW), py(ry), { width: 10 * sx, align: 'center', lineBreak: false });
    doc.fillColor('#991b1b').text(v, px(rx + labelColW + 12), py(ry), { width: (cw - rx - labelColW - 22) * sx, lineBreak: false, ellipsis: true });
    doc.restore();
    ry += isHoriz ? 17 : 18;
  }

  // Dynamic vector barcode + crimson serif ID
  const bcW = (isHoriz ? 156 : 196) * sx;
  const bcH = (isHoriz ? 38 : 42) * sy;
  const bcX = isHoriz ? px(rx + 6) : bleedPt + (dims.widthPt - bcW) / 2;
  const bcY = py(ry + (isHoriz ? 6 : 8));
  drawVectorBarcode(doc, empId, { x: bcX, y: bcY, width: bcW, height: bcH }, {
    background: '#ffffff',
    lineColor: '#000000',
    showLabel: false
  });
  drawFittedText(doc, empId, { x: bcX, y: bcY + bcH + 1.5 * sy, width: bcW, height: 15 * sy }, {
    font: 'Times-Bold',
    preferredPt: (isHoriz ? 13.5 : 14) * sf,
    minPt: 7,
    color: '#991b1b',
    align: 'center'
  });

  // Footer contact strip with crisp red rounded-square vector icons
  const drawFooterIcon = (type, ix, iy, sz) => {
    doc.save();
    doc.roundedRect(ix, iy, sz, sz, sz * 0.22).fill('#991b1b');
    doc.strokeColor('#ffffff').fillColor('#ffffff').lineWidth(sz * 0.085);
    if (type === 'phone') {
      doc.moveTo(ix + sz * 0.3, iy + sz * 0.26)
        .lineTo(ix + sz * 0.44, iy + sz * 0.26)
        .lineTo(ix + sz * 0.48, iy + sz * 0.42)
        .lineTo(ix + sz * 0.39, iy + sz * 0.48)
        .quadraticCurveTo(ix + sz * 0.48, iy + sz * 0.62, ix + sz * 0.56, iy + sz * 0.62)
        .lineTo(ix + sz * 0.64, iy + sz * 0.54)
        .lineTo(ix + sz * 0.77, iy + sz * 0.62)
        .lineTo(ix + sz * 0.73, iy + sz * 0.75)
        .quadraticCurveTo(ix + sz * 0.42, iy + sz * 0.79, ix + sz * 0.27, iy + sz * 0.42)
        .closePath().fill('#ffffff');
    } else if (type === 'mail') {
      doc.rect(ix + sz * 0.2, iy + sz * 0.28, sz * 0.6, sz * 0.44).stroke();
      doc.moveTo(ix + sz * 0.2, iy + sz * 0.3).lineTo(ix + sz * 0.5, iy + sz * 0.54).lineTo(ix + sz * 0.8, iy + sz * 0.3).stroke();
    } else {
      const cx = ix + sz / 2;
      const cy = iy + sz / 2;
      const r = sz * 0.29;
      doc.circle(cx, cy, r).stroke();
      doc.ellipse(cx, cy, r * 0.48, r).stroke();
      doc.moveTo(cx - r, cy).lineTo(cx + r, cy).stroke();
    }
    doc.restore();
  };

  const fH = isHoriz ? 32 : 58;
  const fY = bleedPt + dims.heightPt - fH * sy;
  doc.save().fillOpacity(0.96).rect(bleedPt, fY, dims.widthPt, fH * sy).fill('#ffffff').restore();
  doc.save().lineWidth(0.4).strokeOpacity(0.14).strokeColor('#b91c1c').moveTo(bleedPt, fY).lineTo(bleedPt + dims.widthPt, fY).stroke().restore();

  const iconSz = 14.5 * sf;
  if (isHoriz) {
    const midY = fY + (fH * sy - iconSz) / 2;
    const textY = fY + (fH * sy - 9 * sf) / 2 + 0.5 * sf;
    // Phone
    drawFooterIcon('phone', px(14), midY, iconSz);
    doc.save().font('Helvetica-Bold').fontSize(9.8 * sf).fillColor('#0f172a').text(contactPhone, px(32), textY, { width: 70 * sx, lineBreak: false }).restore();
    // Divider 1
    doc.save().lineWidth(0.9 * sf).strokeColor('#b91c1c').moveTo(px(108), fY + 9 * sy).lineTo(px(108), fY + 23 * sy).stroke().restore();
    // Mail
    drawFooterIcon('mail', px(117), midY, iconSz);
    doc.save().font('Helvetica-Bold').fontSize(8.2 * sf).fillColor('#0f172a').text(contactEmail, px(135), textY + 0.5 * sf, { width: 136 * sx, lineBreak: false }).restore();
    // Divider 2
    doc.save().lineWidth(0.9 * sf).strokeColor('#b91c1c').moveTo(px(276), fY + 9 * sy).lineTo(px(276), fY + 23 * sy).stroke().restore();
    // Web
    drawFooterIcon('globe', px(285), midY, iconSz);
    doc.save().font('Helvetica-Bold').fontSize(8.1 * sf).fillColor('#0f172a').text(contactWeb, px(303), textY + 0.5 * sf, { width: 186 * sx, lineBreak: false }).restore();
  } else {
    const row1Y = fY + 10 * sy;
    drawFooterIcon('phone', px(20), row1Y, iconSz);
    doc.save().font('Helvetica-Bold').fontSize(9 * sf).fillColor('#0f172a').text(contactPhone, px(38), row1Y + 3 * sy, { width: 70 * sx, lineBreak: false }).restore();
    doc.save().lineWidth(0.9 * sf).strokeColor('#b91c1c').moveTo(px(106), row1Y + 2 * sy).lineTo(px(106), row1Y + 13 * sy).stroke().restore();
    drawFooterIcon('mail', px(116), row1Y, iconSz);
    doc.save().font('Helvetica-Bold').fontSize(8.2 * sf).fillColor('#0f172a').text(contactEmail, px(134), row1Y + 3 * sy, { width: 168 * sx, lineBreak: false }).restore();
    const row2Y = fY + 32 * sy;
    drawFooterIcon('globe', px(68), row2Y, iconSz);
    doc.save().font('Helvetica-Bold').fontSize(8.5 * sf).fillColor('#0f172a').text(contactWeb, px(86), row2Y + 3 * sy, { width: 190 * sx, lineBreak: false }).restore();
  }
}

function resolveExecutiveNavyBackCopy(tpl = {}) {
  const headerTitle = String(tpl.headerText || 'VALLEY SECURITY SERVICE AGENCY').replace(/\s+/g, ' ').trim().toUpperCase();
  const isVsa = /valley\s+security/i.test(headerTitle);
  const tagline = isVsa ? '24×7 PROTECTION • INTEGRATED SECURITY SOLUTIONS' : '';
  const rawSub = String(tpl.subheaderText || '').replace(/\s+/g, ' ').trim();
  const [rawAddr, rawPhone] = rawSub.includes('|') ? rawSub.split('|').map((s) => s.trim()) : [rawSub, ''];

  let addressLine1 = 'Nath Complex, Shaheed Gunj';
  let addressLine2 = 'Srinagar 190001, J&K';
  if (rawAddr && !/nath complex.*shaheed gunj.*srinagar.*190001/i.test(rawAddr)) {
    const parts = rawAddr.split(',').map((s) => s.trim()).filter(Boolean);
    if (parts.length >= 3) {
      addressLine1 = parts.slice(0, 2).join(', ');
      addressLine2 = parts.slice(2).join(', ');
    } else if (parts.length === 2) {
      addressLine1 = parts[0];
      addressLine2 = parts[1];
    } else {
      addressLine1 = rawAddr;
      addressLine2 = '';
    }
  }
  const phone = rawPhone || '+91 78893 11608';
  return { headerTitle, tagline, addressLine1, addressLine2, phone };
}

function renderExecutiveNavyBackPdf(doc, { tpl, dims, bleedPt, logoBuf }) {
  const isHoriz = dims.orientation !== 'vertical';
  const sx = dims.widthPt / dims.canvasWidthPx;
  const sy = dims.heightPt / dims.canvasHeightPx;
  const sf = Math.min(sx, sy);
  const px = (x) => bleedPt + x * sx;
  const py = (y) => bleedPt + y * sy;

  const crimson = '#b80d14';
  const inkDark = '#0b1526';
  const dividerCol = '#c5d0dc';
  const footerBg = '#e9eef3';
  const footerTopCol = '#d5dfe9';
  const footerDivCol = '#9aaab9';

  const { headerTitle, tagline, addressLine1, addressLine2, phone } = resolveExecutiveNavyBackCopy(tpl);
  const hasCustomLogo = Boolean(tpl && tpl.logo && tpl.logo !== 'preset-vsa-logo' && String(tpl.logo).startsWith('data:image/') && logoBuf);
  const resolvedLogo = hasCustomLogo ? logoBuf : (loadLocalPublicImage('vsa-logo.png') || logoBuf);
  const mountainBuf = loadLocalPublicImage('kashmir-mountains-center.png') || loadLocalPublicImage('kashmir-mountains-front.png');

  const drawVectorIcon = (kind, cx, cy, sz) => {
    const s = sz / 24;
    const ox = cx - 12 * s;
    const oy = cy - 12 * s;
    const tx = (v) => ox + v * s;
    const ty = (v) => oy + v * s;
    doc.save().strokeColor(crimson).fillColor(crimson).lineCap('round').lineJoin('round');

    if (kind === 'shield-star') {
      doc.lineWidth(2 * s)
        .moveTo(tx(12), ty(2.4))
        .lineTo(tx(4.2), ty(5.4))
        .lineTo(tx(4.2), ty(11.1))
        .bezierCurveTo(tx(4.2), ty(16.4), tx(7.5), ty(20.6), tx(12), ty(22.2))
        .bezierCurveTo(tx(16.5), ty(20.6), tx(19.8), ty(16.4), tx(19.8), ty(11.1))
        .lineTo(tx(19.8), ty(5.4))
        .closePath()
        .stroke();
      const starPts = [
        [12, 7.6], [13.35, 10.35], [16.4, 10.8], [14.2, 12.95], [14.72, 16.0],
        [12, 14.55], [9.28, 16.0], [9.8, 12.95], [7.6, 10.8], [10.65, 10.35]
      ];
      doc.moveTo(tx(starPts[0][0]), ty(starPts[0][1]));
      for (let i = 1; i < starPts.length; i++) doc.lineTo(tx(starPts[i][0]), ty(starPts[i][1]));
      doc.closePath().fill();
    } else if (kind === 'phone-ring' || kind === 'phone') {
      doc.save();
      if (kind === 'phone-ring') {
        doc.translate(-1.2 * s, 1.4 * s);
      }
      doc.lineWidth(2 * s)
        .moveTo(tx(19.2), ty(15.4))
        .lineTo(tx(16.7), ty(14.3))
        .bezierCurveTo(tx(16.0), ty(14.0), tx(15.2), ty(14.2), tx(14.7), ty(14.8))
        .lineTo(tx(13.8), ty(15.9))
        .bezierCurveTo(tx(11.4), ty(14.7), tx(9.3), ty(12.6), tx(8.1), ty(10.2))
        .lineTo(tx(9.2), ty(9.3))
        .bezierCurveTo(tx(9.8), ty(8.8), tx(10.0), ty(8.0), tx(9.7), ty(7.3))
        .lineTo(tx(8.6), ty(4.8))
        .bezierCurveTo(tx(8.2), ty(4.0), tx(7.3), ty(3.6), tx(6.5), ty(3.9))
        .lineTo(tx(4.6), ty(4.6))
        .bezierCurveTo(tx(3.8), ty(4.9), tx(3.4), ty(5.8), tx(3.6), ty(6.7))
        .bezierCurveTo(tx(4.9), ty(13.5), tx(10.5), ty(19.1), tx(17.3), ty(20.4))
        .bezierCurveTo(tx(18.2), ty(20.6), tx(19.1), ty(20.2), tx(19.4), ty(19.4))
        .lineTo(tx(20.1), ty(17.5))
        .bezierCurveTo(tx(20.4), ty(16.7), tx(20.0), ty(15.8), tx(19.2), ty(15.4))
        .closePath()
        .stroke();
      doc.restore();
      if (kind === 'phone-ring') {
        doc.lineWidth(2 * s)
          .moveTo(tx(13.4), ty(6.6)).lineTo(tx(14.5), ty(3.1)).stroke()
          .moveTo(tx(15.6), ty(8.3)).lineTo(tx(18.4), ty(5.5)).stroke()
          .moveTo(tx(17.0), ty(10.8)).lineTo(tx(20.5), ty(9.8)).stroke();
      }
    } else if (kind === 'qr-scan') {
      doc.lineWidth(2 * s);
      doc.moveTo(tx(3.2), ty(8.2)).lineTo(tx(3.2), ty(5.2)).quadraticCurveTo(tx(3.2), ty(3.2), tx(5.2), ty(3.2)).lineTo(tx(8.2), ty(3.2)).stroke();
      doc.moveTo(tx(15.8), ty(3.2)).lineTo(tx(18.8), ty(3.2)).quadraticCurveTo(tx(20.8), ty(3.2), tx(20.8), ty(5.2)).lineTo(tx(20.8), ty(8.2)).stroke();
      doc.moveTo(tx(20.8), ty(15.8)).lineTo(tx(20.8), ty(18.8)).quadraticCurveTo(tx(20.8), ty(20.8), tx(18.8), ty(20.8)).lineTo(tx(15.8), ty(20.8)).stroke();
      doc.moveTo(tx(8.2), ty(20.8)).lineTo(tx(5.2), ty(20.8)).quadraticCurveTo(tx(3.2), ty(20.8), tx(3.2), ty(18.8)).lineTo(tx(3.2), ty(15.8)).stroke();
      doc.lineWidth(1.65 * s);
      doc.roundedRect(tx(7.4), ty(7.4), 3.6 * s, 3.6 * s, 0.6 * s).stroke();
      doc.roundedRect(tx(13.0), ty(7.4), 3.6 * s, 3.6 * s, 0.6 * s).stroke();
      doc.roundedRect(tx(7.4), ty(13.0), 3.6 * s, 3.6 * s, 0.6 * s).stroke();
      doc.moveTo(tx(13.0), ty(13.0)).lineTo(tx(14.7), ty(13.0)).lineTo(tx(14.7), ty(14.7)).stroke();
      doc.moveTo(tx(16.6), ty(13.0)).lineTo(tx(16.6), ty(16.6)).lineTo(tx(13.0), ty(16.6)).stroke();
    } else if (kind === 'pin') {
      doc.lineWidth(2 * s)
        .moveTo(tx(12), ty(21.6))
        .bezierCurveTo(tx(7.6), ty(17.5), tx(5.2), ty(13.7), tx(5.2), ty(9.8))
        .bezierCurveTo(tx(5.2), ty(6.0), tx(8.2), ty(3.0), tx(12), ty(3.0))
        .bezierCurveTo(tx(15.8), ty(3.0), tx(18.8), ty(6.0), tx(18.8), ty(9.8))
        .bezierCurveTo(tx(18.8), ty(13.7), tx(16.4), ty(17.5), tx(12), ty(21.6))
        .closePath()
        .stroke();
      doc.lineWidth(1.9 * s).circle(tx(12), ty(9.8), 2.7 * s).stroke();
    }
    doc.restore();
  };

  // Pure white card canvas
  doc.save().rect(bleedPt, bleedPt, dims.widthPt, dims.heightPt).fill('#ffffff').restore();

  const headerH = isHoriz ? 62 : 76;
  const stripH = isHoriz ? 5.5 : 6;
  const footerH = isHoriz ? 59 : 88;
  const footerY = dims.canvasHeightPx - stripH - footerH;

  // Mountain + pine forest anchored flush above footer
  if (mountainBuf) {
    try {
      const mH = isHoriz ? 86 : 74;
      const mY = footerY - mH;
      doc.save().fillOpacity(0.92).image(mountainBuf, px(0), py(mY), { width: dims.widthPt, height: mH * sy }).restore();
    } catch (_) {}
  }

  // Crimson top banner
  doc.save().rect(px(0), py(0), dims.widthPt, headerH * sy).fill(crimson).restore();

  // Logo white box + vertical divider + agency title/tagline
  if (isHoriz) {
    const logoBoxX = 23;
    const logoBoxY = 7;
    const logoBoxW = 54;
    const logoBoxH = 48;
    doc.save().roundedRect(px(logoBoxX), py(logoBoxY), logoBoxW * sx, logoBoxH * sy, 1.5 * sf).fill('#ffffff').restore();
    if (resolvedLogo) {
      try {
        doc.image(resolvedLogo, px(logoBoxX + 3), py(logoBoxY + 2), {
          fit: [(logoBoxW - 6) * sx, (logoBoxH - 4) * sy],
          align: 'center',
          valign: 'center'
        });
      } catch (_) {}
    }
    doc.save().lineWidth(1.3 * sf).strokeColor('#ffffff').strokeOpacity(0.88)
      .moveTo(px(94), py(10)).lineTo(px(94), py(52)).stroke().restore();

    drawFittedText(doc, headerTitle, { x: px(109), y: py(14), width: 374 * sx, height: 22 * sy }, {
      font: 'Helvetica-Bold', fontSize: 18.2 * sf, minFontSize: 11 * sf, color: '#ffffff', align: 'left', lineBreak: false
    });
    if (tagline) {
      doc.save().font('Helvetica').fontSize(8.4 * sf).fillColor('#ffffff').fillOpacity(0.95)
        .text(tagline, px(110), py(37), { width: 372 * sx, characterSpacing: 0.75 * sf, lineBreak: false }).restore();
    }
  } else {
    const logoBoxX = 16;
    const logoBoxY = 14;
    const logoBoxW = 48;
    const logoBoxH = 48;
    doc.save().roundedRect(px(logoBoxX), py(logoBoxY), logoBoxW * sx, logoBoxH * sy, 2 * sf).fill('#ffffff').restore();
    if (resolvedLogo) {
      try {
        doc.image(resolvedLogo, px(logoBoxX + 3), py(logoBoxY + 2), {
          fit: [(logoBoxW - 6) * sx, (logoBoxH - 4) * sy],
          align: 'center',
          valign: 'center'
        });
      } catch (_) {}
    }
    doc.save().lineWidth(1.2 * sf).strokeColor('#ffffff').strokeOpacity(0.88)
      .moveTo(px(74), py(16)).lineTo(px(74), py(60)).stroke().restore();

    doc.save().font('Helvetica-Bold').fontSize(12.2 * sf).fillColor('#ffffff')
      .text(headerTitle, px(84), py(17), { width: 222 * sx, lineGap: 1.5 * sf, align: 'left' }).restore();
    if (tagline) {
      doc.save().font('Helvetica').fontSize(5.9 * sf).fillColor('#ffffff').fillOpacity(0.94)
        .text(tagline, px(84), py(52), { width: 222 * sx, characterSpacing: 0.35 * sf, lineBreak: false }).restore();
    }
  }

  // Main body: Cardholder Instructions
  const bodyPadX = isHoriz ? 22 : 18;
  const headingY = isHoriz ? 77 : 96;
  doc.save().font('Helvetica-Bold').fontSize((isHoriz ? 12.6 : 12.2) * sf).fillColor(crimson)
    .text('CARDHOLDER INSTRUCTIONS', px(bodyPadX), py(headingY), { width: (dims.canvasWidthPx - bodyPadX * 2) * sx, characterSpacing: 0.45 * sf, lineBreak: false }).restore();
  doc.save().rect(px(bodyPadX), py(headingY + (isHoriz ? 18 : 19)), (isHoriz ? 58 : 52) * sx, 2.5 * sy).fill(crimson).restore();

  const instructions = [
    { icon: 'shield-star', text: 'Use this card only for official duties.' },
    { icon: 'phone-ring', text: 'Report loss or theft to the agency immediately.' },
    { icon: 'qr-scan', text: 'Scan the QR code on the front to verify this card.' }
  ];

  const rowStartY = isHoriz ? 105 : 132;
  const rowStep = isHoriz ? 37 : 62;
  const iconSz = (isHoriz ? 23 : 24) * sf;
  const rowTextX = bodyPadX + (isHoriz ? 46 : 40);
  const rowTextW = dims.canvasWidthPx - rowTextX - bodyPadX;

  instructions.forEach((item, idx) => {
    const rY = rowStartY + idx * rowStep;
    const midY = py(rY + (isHoriz ? 14 : 21));
    drawVectorIcon(item.icon, px(bodyPadX + (isHoriz ? 17 : 14)), midY, iconSz);
    doc.save().font('Helvetica-Bold').fontSize((isHoriz ? 12.2 : 11.4) * sf).fillColor(inkDark);
    if (isHoriz) {
      doc.text(item.text, px(rowTextX), py(rY + 8.5), { width: rowTextW * sx, lineBreak: false });
    } else {
      doc.text(item.text, px(rowTextX), py(rY + 9), { width: rowTextW * sx, lineGap: 2.5 * sf });
    }
    doc.restore();
    if (idx < instructions.length - 1) {
      const divY = rY + rowStep - (isHoriz ? 4 : 9);
      doc.save().lineWidth(0.95 * sf).strokeColor(dividerCol)
        .moveTo(px(bodyPadX), py(divY)).lineTo(px(dims.canvasWidthPx - bodyPadX), py(divY)).stroke().restore();
    }
  });

  // Light slate footer band
  doc.save().rect(px(0), py(footerY), dims.widthPt, footerH * sy).fill(footerBg).restore();
  doc.save().lineWidth(0.8 * sf).strokeColor(footerTopCol)
    .moveTo(px(0), py(footerY)).lineTo(px(dims.canvasWidthPx), py(footerY)).stroke().restore();

  if (isHoriz) {
    // Left column: Return Address
    drawVectorIcon('pin', px(34), py(footerY + footerH / 2), 24 * sf);
    doc.save().font('Helvetica-Bold').fontSize(7.6 * sf).fillColor(crimson)
      .text('IF FOUND, PLEASE RETURN TO', px(56), py(footerY + 10.5), { width: 206 * sx, characterSpacing: 0.3 * sf, lineBreak: false }).restore();
    doc.save().font('Helvetica-Bold').fontSize(10.3 * sf).fillColor(inkDark)
      .text(addressLine1, px(56), py(footerY + 23), { width: 206 * sx, lineBreak: false }).restore();
    if (addressLine2) {
      doc.save().font('Helvetica-Bold').fontSize(10.3 * sf).fillColor(inkDark)
        .text(addressLine2, px(56), py(footerY + 36.5), { width: 206 * sx, lineBreak: false }).restore();
    }
    // Vertical divider
    doc.save().lineWidth(1.2 * sf).strokeColor(footerDivCol)
      .moveTo(px(273), py(footerY + 10)).lineTo(px(273), py(footerY + footerH - 10)).stroke().restore();
    // Right column: Agency Contact
    drawVectorIcon('phone', px(316), py(footerY + footerH / 2), 23 * sf);
    doc.save().font('Helvetica-Bold').fontSize(8.1 * sf).fillColor(crimson)
      .text('AGENCY CONTACT', px(340), py(footerY + 12.5), { width: 146 * sx, characterSpacing: 0.35 * sf, lineBreak: false }).restore();
    drawFittedText(doc, phone, { x: px(340), y: py(footerY + 25), width: 146 * sx, height: 22 * sy }, {
      font: 'Helvetica-Bold', fontSize: 15.2 * sf, minFontSize: 10.5 * sf, color: inkDark, align: 'left', lineBreak: false
    });
  } else {
    // Stacked footer for portrait card
    drawVectorIcon('pin', px(30), py(footerY + 23), 21 * sf);
    doc.save().font('Helvetica-Bold').fontSize(7.1 * sf).fillColor(crimson)
      .text('IF FOUND, PLEASE RETURN TO', px(50), py(footerY + 9), { width: 252 * sx, characterSpacing: 0.3 * sf, lineBreak: false }).restore();
    doc.save().font('Helvetica-Bold').fontSize(9.8 * sf).fillColor(inkDark)
      .text(addressLine1, px(50), py(footerY + 20.5), { width: 252 * sx, lineBreak: false }).restore();
    if (addressLine2) {
      doc.save().font('Helvetica-Bold').fontSize(9.8 * sf).fillColor(inkDark)
        .text(addressLine2, px(50), py(footerY + 32.5), { width: 252 * sx, lineBreak: false }).restore();
    }
    doc.save().lineWidth(0.95 * sf).strokeColor(footerDivCol)
      .moveTo(px(18), py(footerY + 48)).lineTo(px(dims.canvasWidthPx - 18), py(footerY + 48)).stroke().restore();
    drawVectorIcon('phone', px(30), py(footerY + 68), 20 * sf);
    doc.save().font('Helvetica-Bold').fontSize(7.1 * sf).fillColor(crimson)
      .text('AGENCY CONTACT', px(50), py(footerY + 55.5), { width: 252 * sx, characterSpacing: 0.3 * sf, lineBreak: false }).restore();
    drawFittedText(doc, phone, { x: px(50), y: py(footerY + 65.5), width: 252 * sx, height: 18 * sy }, {
      font: 'Helvetica-Bold', fontSize: 13.8 * sf, minFontSize: 10 * sf, color: inkDark, align: 'left', lineBreak: false
    });
  }

  // Bottom crimson trim strip
  doc.save().rect(px(0), py(dims.canvasHeightPx - stripH), dims.widthPt, stripH * sy).fill(crimson).restore();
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
  const isLuxBack = side === 'back' && templatesLib.isLuxuryMountainBackTemplate(tpl);
  const isExecNavyBack = side === 'back' && !isLuxBack && templatesLib.isExecutiveNavyBackTemplate(tpl);
  const bg = layoutObj.background || {};
  const radius = isExecNavyBack
    ? 12 * (dims.widthPt / dims.canvasWidthPx)
    : (isLuxBack ? 13 * (dims.widthPt / dims.canvasWidthPx) : Number(bg.borderRadius !== undefined ? bg.borderRadius : 14) * (dims.widthPt / dims.canvasWidthPx));
  const bgColor = (isLuxBack || isExecNavyBack) ? '#ffffff' : parseHexColor(bg.color || tpl.backgroundColor, '#ffffff');
  const accentColor = parseHexColor(bg.accent || tpl.accentColor, '#009688');
  const headerBgColor = parseHexColor(bg.headerBg || tpl.headerBgColor, '#0e3e2b');

  // Card base + rounded clip
  doc.save();
  if (bleedPt > 0) {
    doc.rect(0, 0, pageW, pageH).fill(bgColor);
  }
  doc.roundedRect(bleedPt, bleedPt, dims.widthPt, dims.heightPt, radius).fill(bgColor);
  doc.roundedRect(bleedPt, bleedPt, dims.widthPt, dims.heightPt, radius).clip();

  const logoBuf = await decodeImageCached(tpl.logo, sharpFn, assetCache);
  const boxes = [];
  if (isLuxBack) {
    renderLuxuryMountainBackPdf(doc, { emp, tpl, dims, bleedPt, validityYears, issueDate, logoBuf });
    boxes.push({ id: 'luxury-mountain-back', type: 'luxury-mountain-back', x: bleedPt, y: bleedPt, width: dims.widthPt, height: dims.heightPt });
  } else if (isExecNavyBack) {
    renderExecutiveNavyBackPdf(doc, { tpl, dims, bleedPt, logoBuf });
    boxes.push({ id: 'executive-navy-back', type: 'executive-navy-back', x: bleedPt, y: bleedPt, width: dims.widthPt, height: dims.heightPt });
  } else {
  const rawElements = side === 'back'
    ? (Array.isArray(layoutObj.backElements) && layoutObj.backElements.length > 0
      ? layoutObj.backElements
      : templatesLib.buildDefaultUnifiedLayouts(tpl)[dims.orientation].backElements)
    : (Array.isArray(layoutObj.elements) ? layoutObj.elements : []);

  const elements = [...rawElements]
    .filter((el) => el && el.visible !== false)
    .sort((a, b) => Number(a.zIndex || 1) - Number(b.zIndex || 1));

  const verificationUrl = buildVerificationUrl(emp, baseUrl);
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

      case 'svg-mountains': {
        const op = p.opacity !== undefined ? Number(p.opacity) : 0.17;
        const mx = (vx) => box.x + (vx / 700) * box.width;
        const my = (vy) => box.y + (vy / 110) * box.height;
        doc.save().fillOpacity(op);
        doc.moveTo(mx(0), my(105)).lineTo(mx(90), my(44)).lineTo(mx(132), my(72)).lineTo(mx(205), my(14))
          .lineTo(mx(268), my(76)).lineTo(mx(340), my(4)).lineTo(mx(405), my(75)).lineTo(mx(470), my(32))
          .lineTo(mx(525), my(78)).lineTo(mx(590), my(20)).lineTo(mx(700), my(105)).closePath().fill('#8295aa');
        doc.moveTo(mx(90), my(44)).lineTo(mx(109), my(58)).lineTo(mx(132), my(72)).lineTo(mx(205), my(14))
          .lineTo(mx(229), my(44)).lineTo(mx(213), my(38)).lineTo(mx(205), my(27)).lineTo(mx(192), my(44))
          .lineTo(mx(177), my(38)).lineTo(mx(151), my(66)).lineTo(mx(132), my(58)).lineTo(mx(118), my(63)).closePath().fill('#ffffff');
        doc.moveTo(mx(340), my(4)).lineTo(mx(369), my(49)).lineTo(mx(350), my(37)).lineTo(mx(340), my(19))
          .lineTo(mx(325), my(42)).lineTo(mx(310), my(34)).lineTo(mx(282), my(71)).lineTo(mx(268), my(64)).closePath().fill('#ffffff');
        doc.moveTo(mx(590), my(20)).lineTo(mx(615), my(58)).lineTo(mx(598), my(47)).lineTo(mx(590), my(31))
          .lineTo(mx(578), my(51)).lineTo(mx(560), my(44)).lineTo(mx(525), my(78)).lineTo(mx(512), my(70)).closePath().fill('#ffffff');
        doc.restore();
        break;
      }

      case 'vsa-red-wave-header': {
        const cStart = parseHexColor(p.startColor, headerBgColor);
        const cEnd = parseHexColor(p.endColor, '#b30000');
        const cLeft = Number(p.curveLeft || 76) * box.scaleY;
        const cRight = Number(p.curveRight || 54) * box.scaleY;
        const ribbonOffset = 5 * box.scaleY;
        // Soft pale-rose ribbon below curved header
        doc.save();
        doc.moveTo(box.x, box.y)
          .lineTo(box.x + box.width, box.y)
          .lineTo(box.x + box.width, box.y + cRight + ribbonOffset)
          .bezierCurveTo(
            box.x + box.width * 0.68, box.y + cRight - 4 * box.scaleY + ribbonOffset,
            box.x + box.width * 0.30, box.y + cLeft - 14 * box.scaleY + ribbonOffset,
            box.x, box.y + cLeft + ribbonOffset
          )
          .closePath().fillOpacity(0.8).fill('#ebc1c3');
        // Thin white highlight separator wave
        doc.moveTo(box.x, box.y)
          .lineTo(box.x + box.width, box.y)
          .lineTo(box.x + box.width, box.y + cRight + 1.5 * box.scaleY)
          .bezierCurveTo(
            box.x + box.width * 0.68, box.y + cRight - 5 * box.scaleY,
            box.x + box.width * 0.30, box.y + cLeft - 15 * box.scaleY,
            box.x, box.y + cLeft + 1.5 * box.scaleY
          )
          .closePath().fillOpacity(1).fill('#ffffff');
        // Main deep crimson gradient wave
        const hGrad = doc.linearGradient(box.x, box.y, box.x + box.width, box.y);
        hGrad.stop(0, cStart).stop(0.5, cEnd).stop(1, cStart);
        doc.moveTo(box.x, box.y)
          .lineTo(box.x + box.width, box.y)
          .lineTo(box.x + box.width, box.y + cRight)
          .bezierCurveTo(
            box.x + box.width * 0.68, box.y + cRight - 6.5 * box.scaleY,
            box.x + box.width * 0.30, box.y + cLeft - 16.5 * box.scaleY,
            box.x, box.y + cLeft
          )
          .closePath().fillOpacity(1).fill(hGrad);
        doc.restore();
        break;
      }

      case 'image-layer': {
        const op = p.opacity !== undefined ? Number(p.opacity) : 1;
        let imgBuf = null;
        if (typeof p.src === 'string' && p.src.startsWith('data:image/')) {
          imgBuf = await decodeImageCached(p.src, sharpFn, assetCache);
        } else if (typeof p.src === 'string' && !p.src.includes('..')) {
          imgBuf = loadLocalPublicImage(p.src);
        }
        if (imgBuf) {
          try {
            doc.save().fillOpacity(op).image(imgBuf, box.x, box.y, { fit: [box.width, box.height], align: 'right', valign: 'bottom' }).restore();
          } catch (_) {}
        }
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
        const resolvedLogo = logoBuf || (p.logoPreset === 'preset-vsa-logo' ? loadLocalPublicImage('vsa-logo.png') : null);
        if (resolvedLogo) {
          try {
            doc.image(resolvedLogo, box.x, box.y, { fit: [box.width, box.height], align: 'center', valign: 'center' });
          } catch (_) {}
        }
        break;
      }

      case 'employee-photo': {
        const shape = p.shape || 'rounded';
        const rPt = shape === 'circle' ? Math.min(box.width, box.height) / 2 : (shape === 'rounded' ? Number(p.borderRadius !== undefined ? p.borderRadius : 6) * box.scaleFont : 0);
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
        const rawName = String(emp.name || emp.fullName || 'EMPLOYEE NAME');
        const empName = p.preserveCase ? rawName : rawName.toUpperCase();
        drawFittedText(doc, empName, box, {
          font: p.serif ? 'Times-Bold' : 'Helvetica-Bold',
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
          font: p.serif ? 'Times-Bold' : 'Helvetica-Bold',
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
          font: p.serif ? 'Times-Bold' : 'Helvetica-Bold',
          preferredPt: Number(p.fontSize || 10) * box.scaleFont,
          minPt: 4.5,
          color: p.color || '#ffffff',
          align: p.textAlign || 'center',
          lineBreak: String(label).includes('\n')
        });
        break;
      }

      case 'custom-text': {
        const txt = resolveCardTokens(p.text || '', emp, validityYears, issueDate);
        const isBold = String(p.fontWeight || '') >= '600' || p.fontWeight === 'bold';
        drawFittedText(doc, txt, box, {
          font: p.serif ? (isBold ? 'Times-Bold' : 'Times-Roman') : (isBold ? 'Helvetica-Bold' : 'Helvetica'),
          preferredPt: Number(p.fontSize || 10) * box.scaleFont,
          minPt: 3.5,
          color: p.color || '#0f172a',
          align: p.textAlign || 'left',
          lineBreak: p.lineBreak !== false
        });
        break;
      }

      case 'details-table': {
        const { expiryStr } = resolveCardValidityDates(emp, validityYears, issueDate);
        const relPrefix = emp.relationType === 'Husband' ? 'W/O' : (emp.relationType === 'Guardian' ? 'C/O' : 'S/O');
        const tplFields = tpl.fields || {};
        const addrVal = String(emp.currentAddress || emp.permanentAddress || '-').trim() || '-';
        const rows = p.includeAddress
          ? [
              tplFields.empid !== false && tplFields.employeeId !== false ? ['empid', 'STAFF ID', emp.id || '-'] : null,
              tplFields.father !== false && tplFields.fatherName !== false ? ['father', emp.relationType || 'FATHER', emp.fatherName || emp.guardianName || '-'] : null,
              tplFields.department !== false ? ['department', 'DEPT', emp.department || '-'] : null,
              tplFields.address !== false ? ['address', 'ADDRESS', addrVal] : null,
              tplFields.phone !== false ? ['phone', 'CONTACT', emp.mobile || '-'] : null,
              tplFields.blood === true ? ['blood', 'BLOOD', emp.bloodGroup || '-'] : null,
              tplFields.validity === true ? ['validity', 'VALIDITY', expiryStr] : null,
              tplFields.email === true ? ['email', 'EMAIL', emp.email || '-'] : null
            ].filter(Boolean)
          : [
              ['empid', 'ID No.', emp.id || '-'],
              ['father', relPrefix, emp.fatherName || emp.guardianName || '-'],
              ['department', 'Dept.', emp.department || '-'],
              ['phone', 'Phone', emp.mobile || '-'],
              ['blood', 'Blood', emp.bloodGroup || '-'],
              ['validity', 'Valid Upto', expiryStr]
            ];
        const safeRows = rows.length > 0 ? rows : [['empid', 'ID No.', emp.id || '-']];
        const fontSize = Math.max(4.4, Number(p.fontSize || 9.5) * box.scaleFont);
        const rowH = Math.min(fontSize * (p.redIcons ? 2.55 : (p.includeAddress ? 2.15 : 1.45)), box.height / safeRows.length);
        const iconColW = p.redIcons ? 18 * box.scaleX : 0;
        const labelW = Math.min((box.width - iconColW) * 0.34, Number(p.labelWidth || 70) * box.scaleX);
        const labelColor = parseHexColor(p.labelColor, '#475569');
        const valueColor = parseHexColor(p.valueColor, '#0f172a');
        const divColor = parseHexColor(p.dividerColor, '#d8dee6');
        const iconBg = parseHexColor(p.iconBgColor, '#8f0b0e');
        const iconFg = parseHexColor(p.iconColor, '#ffffff');
        const tblFont = p.serif ? 'Times-Bold' : 'Helvetica-Bold';
        const tblLabelFont = p.serif ? 'Times-Roman' : 'Helvetica-Bold';

        safeRows.forEach(([key, k, v], idx) => {
          const ry = box.y + idx * rowH;
          if (p.includeAddress && idx < safeRows.length - 1) {
            doc.save().lineWidth(0.35).strokeColor(divColor)
              .moveTo(box.x, ry + rowH - 1 * box.scaleY)
              .lineTo(box.x + box.width, ry + rowH - 1 * box.scaleY).stroke().restore();
          }
          if (p.redIcons) {
            const sz = Math.min(13.5 * box.scaleY, rowH * 0.72);
            const ix = box.x;
            const iy = ry + (rowH - sz) / 2;
            doc.save().roundedRect(ix, iy, sz, sz, sz * 0.22).fill(iconBg);
            doc.fillColor(iconFg).strokeColor(iconFg).lineWidth(0.45);
            if (key === 'empid') {
              doc.rect(ix + sz * 0.2, iy + sz * 0.28, sz * 0.6, sz * 0.44).stroke();
              doc.moveTo(ix + sz * 0.3, iy + sz * 0.45).lineTo(ix + sz * 0.7, iy + sz * 0.45).stroke();
            } else if (key === 'father') {
              doc.circle(ix + sz * 0.5, iy + sz * 0.36, sz * 0.14).fill(iconFg);
              doc.moveTo(ix + sz * 0.26, iy + sz * 0.74).quadraticCurveTo(ix + sz * 0.5, iy + sz * 0.5, ix + sz * 0.74, iy + sz * 0.74).fill(iconFg);
            } else if (key === 'department') {
              doc.moveTo(ix + sz * 0.5, iy + sz * 0.24).lineTo(ix + sz * 0.78, iy + sz * 0.4).lineTo(ix + sz * 0.5, iy + sz * 0.56).lineTo(ix + sz * 0.22, iy + sz * 0.4).closePath().fill(iconFg);
              doc.moveTo(ix + sz * 0.24, iy + sz * 0.58).lineTo(ix + sz * 0.5, iy + sz * 0.72).lineTo(ix + sz * 0.76, iy + sz * 0.58).stroke();
            } else if (key === 'address') {
              doc.circle(ix + sz * 0.5, iy + sz * 0.38, sz * 0.16).fill(iconFg);
              doc.moveTo(ix + sz * 0.35, iy + sz * 0.44).lineTo(ix + sz * 0.5, iy + sz * 0.76).lineTo(ix + sz * 0.65, iy + sz * 0.44).closePath().fill(iconFg);
              doc.circle(ix + sz * 0.5, iy + sz * 0.38, sz * 0.06).fill(iconBg);
            } else {
              doc.moveTo(ix + sz * 0.3, iy + sz * 0.28).lineTo(ix + sz * 0.45, iy + sz * 0.28).lineTo(ix + sz * 0.48, iy + sz * 0.44).lineTo(ix + sz * 0.4, iy + sz * 0.5)
                .quadraticCurveTo(ix + sz * 0.48, iy + sz * 0.62, ix + sz * 0.56, iy + sz * 0.62).lineTo(ix + sz * 0.63, iy + sz * 0.55)
                .lineTo(ix + sz * 0.76, iy + sz * 0.62).lineTo(ix + sz * 0.72, iy + sz * 0.74).quadraticCurveTo(ix + sz * 0.4, iy + sz * 0.78, ix + sz * 0.26, iy + sz * 0.42).closePath().fill(iconFg);
            }
            doc.restore();
          }
          const textY = ry + Math.max(0, (rowH - fontSize) * 0.36);
          const lx = box.x + iconColW;
          doc.save().font(p.redIcons ? tblLabelFont : 'Helvetica-Bold').fontSize(fontSize).fillColor(labelColor);
          doc.text(p.redIcons ? k : `${k}:`, lx, textY, { width: labelW, lineBreak: false, ellipsis: true });
          if (p.redIcons) {
            doc.font(tblFont).fillColor(labelColor).text(':', lx + labelW, textY, { width: 6 * box.scaleX, align: 'center', lineBreak: false });
          }
          const vx = lx + labelW + (p.redIcons ? 8 * box.scaleX : 2);
          const vw = Math.max(10, box.width - (vx - box.x));
          const valStr = String(v);
          const valFs = (p.redIcons && valStr.length > 26) ? Math.max(4.0, fontSize * 0.84) : fontSize;
          doc.font(tblFont).fontSize(valFs).fillColor(valueColor);
          const allowWrap = Boolean(p.redIcons && valStr.length > 26);
          const valH = allowWrap ? doc.heightOfString(valStr, { width: vw, lineBreak: true }) : valFs;
          const isMultiLine = allowWrap && valH > valFs * 1.45;
          const valY = isMultiLine ? ry + Math.max(1.0, (rowH - Math.min(valH, rowH - 1.5)) * 0.45) : ry + Math.max(0, (rowH - valFs) * 0.36);
          doc.text(valStr, vx, valY, { width: vw, height: rowH - 1.5, lineBreak: isMultiLine, ellipsis: true });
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
          format: p.format,
          background: p.background || '#ffffff',
          lineColor: p.lineColor || '#0f172a',
          showLabel: p.showLabel !== false
        });
        break;
      }

      case 'signature': {
        const label = p.label || 'Authorised Signatory';
        const labelReserve = Math.min(10, Math.max(7.5, box.height * 0.28));
        const sigAreaH = Math.max(8, box.height - labelReserve);
        const padX = Math.min(2, box.width * 0.04);
        const fitW = Math.max(8, box.width - padX * 2);
        const fitH = Math.max(6, sigAreaH - 2);
        if (sigBuf) {
          try {
            doc.image(sigBuf, box.x + padX, box.y + 0.5, { fit: [fitW, fitH], align: 'center', valign: 'bottom' });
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
        if (p.lineColor) {
          doc.save().lineWidth(0.75).strokeColor(parseHexColor(p.lineColor, '#b91c1c'))
            .moveTo(box.x, box.y + sigAreaH - 0.5)
            .lineTo(box.x + box.width, box.y + sigAreaH - 0.5).stroke().restore();
        }
        drawFittedText(doc, label, { x: box.x, y: box.y + sigAreaH + 0.5, width: box.width, height: labelReserve - 0.5 }, {
          font: 'Helvetica-Bold',
          preferredPt: Math.min(4.4, labelReserve * 0.5),
          minPt: 3.2,
          color: '#334155',
          align: 'center',
          lineBreak: false
        });
        break;
      }

      default:
        break;
    }
  }
  }

  doc.restore();

  // Outer perimeter border matching UI border
  const borderWidthPt = isLuxBack ? 1.5 : Number(bg.borderWidth || 1.5) * 0.5;
  const borderColor = isLuxBack ? '#dc2626' : (bg.borderColor ? parseHexColor(bg.borderColor, accentColor) : accentColor);
  doc.save().lineWidth(borderWidthPt).strokeColor(borderColor);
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
  side = 'front',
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
