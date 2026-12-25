const { diagnostic } = require('./diagnostics');
const crypto = require('crypto');

const CR80_WIDTH_MM = 85.6;
const CR80_HEIGHT_MM = 53.98;
const MM_TO_PT = 72 / 25.4;

function mmToPt(mm) {
  return Number((Number(mm) * MM_TO_PT).toFixed(4));
}

function stableStringify(val) {
  if (val === null || typeof val !== 'object') {
    return JSON.stringify(val);
  }
  if (Array.isArray(val)) {
    return '[' + val.map(stableStringify).join(',') + ']';
  }
  const keys = Object.keys(val).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + stableStringify(val[k])).join(',') + '}';
}

function computeTemplateChecksum(tpl = {}) {
  const payload = {
    name: tpl.name || '',
    layout: tpl.layout === 'vertical' ? 'vertical' : 'horizontal',
    cardStandard: tpl.cardStandard || 'CR80',
    widthMm: Number(tpl.widthMm || CR80_WIDTH_MM),
    heightMm: Number(tpl.heightMm || CR80_HEIGHT_MM),
    defaultValidityYears: parseInt(tpl.defaultValidityYears || tpl.validityYears || 3, 10) || 3,
    font: tpl.font || "'Plus Jakarta Sans', sans-serif",
    cardTheme: tpl.cardTheme || 'classic',
    renderMode: tpl.renderMode || '',
    backgroundColor: tpl.backgroundColor || '#ffffff',
    headerBgColor: tpl.headerBgColor || '#0e3e2b',
    accentColor: tpl.accentColor || '#009688',
    headerText: tpl.headerText || 'VALLEY SECURITY AGENCY',
    subheaderText: tpl.subheaderText || '',
    logo: tpl.logo || '',
    signature: tpl.signature || '',
    backgroundImage: tpl.backgroundImage || '',
    layouts: tpl.layouts || null
  };
  return crypto.createHash('sha256').update(stableStringify(payload)).digest('hex');
}

function resolveTemplateDimensions(tpl = {}, overrideOrientation = null) {
  const orient = (overrideOrientation || tpl.layout) === 'vertical' ? 'vertical' : 'horizontal';
  const layoutObj = (tpl.layouts && tpl.layouts[orient]) || {};
  const defaultW = orient === 'vertical' ? 320 : 500;
  const defaultH = orient === 'vertical' ? 500 : 320;
  const canvasWidthPx = Math.max(100, parseInt(layoutObj.width || tpl.canvasWidthPx || defaultW, 10) || defaultW);
  const canvasHeightPx = Math.max(100, parseInt(layoutObj.height || tpl.canvasHeightPx || defaultH, 10) || defaultH);

  let widthMm = Number(layoutObj.widthMm || tpl.widthMm || 0);
  let heightMm = Number(layoutObj.heightMm || tpl.heightMm || 0);
  let cardStandard = String(layoutObj.cardStandard || tpl.cardStandard || '').trim();

  if (!widthMm || !heightMm) {
    if (canvasWidthPx === 500 && canvasHeightPx === 320) {
      widthMm = CR80_WIDTH_MM;
      heightMm = CR80_HEIGHT_MM;
      cardStandard = cardStandard || 'CR80';
    } else if (canvasWidthPx === 320 && canvasHeightPx === 500) {
      widthMm = CR80_HEIGHT_MM;
      heightMm = CR80_WIDTH_MM;
      cardStandard = cardStandard || 'CR80_PORTRAIT';
    } else {
      const mmPerPx = CR80_WIDTH_MM / 500;
      widthMm = Number((canvasWidthPx * mmPerPx).toFixed(2));
      heightMm = Number((canvasHeightPx * mmPerPx).toFixed(2));
      cardStandard = cardStandard || 'CUSTOM';
    }
  } else if (!cardStandard) {
    if (Math.abs(widthMm - CR80_WIDTH_MM) < 0.5 && Math.abs(heightMm - CR80_HEIGHT_MM) < 0.5) {
      cardStandard = 'CR80';
    } else if (Math.abs(widthMm - CR80_HEIGHT_MM) < 0.5 && Math.abs(heightMm - CR80_WIDTH_MM) < 0.5) {
      cardStandard = 'CR80_PORTRAIT';
    } else {
      cardStandard = 'CUSTOM';
    }
  }

  return {
    orientation: orient,
    cardStandard,
    widthMm: Number(Number(widthMm).toFixed(2)),
    heightMm: Number(Number(heightMm).toFixed(2)),
    widthPt: mmToPt(widthMm),
    heightPt: mmToPt(heightMm),
    canvasWidthPx,
    canvasHeightPx
  };
}

function buildDefaultUnifiedLayouts(tpl = {}) {
  const headerBg = tpl.headerBgColor || '#0e3e2b';
  const accent = tpl.accentColor || '#009688';
  const bg = tpl.backgroundColor || '#ffffff';
  const headerText = tpl.headerText || 'VALLEY SECURITY AGENCY';
  const subheaderText = tpl.subheaderText || 'SHAHIDGUNJ SRINAGAR';
  const logoPreset = tpl.logo || 'preset-vsa-logo';
  const sigPreset = tpl.signature || 'preset-vsa-sig';
  const photoShape = tpl.photoShape || 'standard';
  const theme = tpl.cardTheme || 'classic';
  const isOrganicWave = theme === 'organic-wave';
  const isExecNavy = theme === 'executive-navy';
  const isVsaPremiumRed = theme === 'vsa-premium-red';
  const isVsaLuxuryTri = theme === 'vsa-luxury-tri';
  const hHeaderH = Math.max(44, Math.min(96, parseInt(tpl.headerHeight || (isExecNavy ? 62 : (isVsaPremiumRed || isVsaLuxuryTri ? 68 : 72)), 10) || (isExecNavy ? 62 : 72)));
  const vHeaderH = Math.max(54, Math.min(116, parseInt(tpl.headerHeight || (isExecNavy ? 70 : (isVsaPremiumRed || isVsaLuxuryTri ? 74 : 82)), 10) || (isExecNavy ? 70 : 82)));

  const makeBack = (isHoriz) => {
    if (isHoriz) {
      return [
        { id: 'uice-back-terms', type: 'custom-text', x: 24, y: 22, width: 452, height: 68, zIndex: 2, visible: true, properties: { text: 'TERMS & CONDITIONS: 1. This badge remains property of Valley Security Service Agency Pvt Ltd. 2. Non-transferable. 3. Report loss immediately to HR Control Desk.', fontSize: 9, color: '#334155', fontWeight: '500' } },
        { id: 'uice-back-return-text', type: 'custom-text', x: 24, y: 100, width: 452, height: 42, zIndex: 2, visible: true, properties: { text: 'RETURN TO: Head Office Shaheed Gunj, Hath Complex, Srinagar-190001 (J&K)', fontSize: 9.5, color: headerBg, fontWeight: '700' } },
        { id: 'uice-back-emergency', type: 'custom-text', x: 24, y: 152, width: 250, height: 32, zIndex: 2, visible: true, properties: { text: 'Emergency Helpline: +91 94198 99773', fontSize: 10, color: '#0f172a', fontWeight: '700' } },
        { id: 'uice-back-barcode', type: 'barcode', x: 24, y: 222, width: 220, height: 64, zIndex: 3, visible: true, properties: { value: '{{emp_id}}', background: '#ffffff', lineColor: '#0f172a', fontSize: 10 } },
        { id: 'uice-back-signature', type: 'signature', x: 310, y: 215, width: 165, height: 70, zIndex: 3, visible: true, properties: { sigPreset, label: 'Authorised Signatory' } }
      ];
    }
    return [
      { id: 'uice-back-terms-v', type: 'custom-text', x: 20, y: 26, width: 280, height: 90, zIndex: 2, visible: true, properties: { text: 'TERMS & CONDITIONS: 1. Property of Valley Security Service Agency Pvt Ltd. 2. Carry while on duty. 3. Surrender on separation.', fontSize: 9, color: '#334155', fontWeight: '500' } },
      { id: 'uice-back-return-text-v', type: 'custom-text', x: 20, y: 130, width: 280, height: 55, zIndex: 2, visible: true, properties: { text: 'RETURN TO: Head Office Shaheed Gunj, Srinagar-190001 (J&K)', fontSize: 9.5, color: headerBg, fontWeight: '700' } },
      { id: 'uice-back-emergency-v', type: 'custom-text', x: 20, y: 200, width: 280, height: 36, zIndex: 2, visible: true, properties: { text: 'Emergency Helpline: +91 94198 99773', fontSize: 10, color: '#0f172a', fontWeight: '700' } },
      { id: 'uice-back-barcode-v', type: 'barcode', x: 40, y: 310, width: 240, height: 64, zIndex: 3, visible: true, properties: { value: '{{emp_id}}', background: '#ffffff', lineColor: '#0f172a', fontSize: 10 } },
      { id: 'uice-back-signature-v', type: 'signature', x: 60, y: 400, width: 200, height: 70, zIndex: 3, visible: true, properties: { sigPreset, label: 'Authorised Signatory' } }
    ];
  };

  if (isVsaLuxuryTri) {
    const triHdrStart = tpl.headerBgColor || '#840000';
    const triHdrEnd = tpl.headerGradEnd || '#c40d0d';
    const triAccent = tpl.accentColor || '#9f0e12';
    const triBorder = tpl.borderColor || '#c90f12';
    const triNameCol = tpl.nameColor || '#0a1526';
    const triDesigCol = tpl.designationColor || triAccent;
    const triLabelCol = tpl.labelColor || '#334155';
    const triValueCol = tpl.valueColor || '#0a1526';
    const triDividerCol = tpl.dividerColor || '#d8dee6';
    const triIconBg = tpl.iconBgColor || '#fae8e8';
    const triIconCol = tpl.iconColor || triAccent;
    const triPhotoBorder = tpl.photoBorderColor || '#c8102e';
    const triQrBorder = tpl.qrBorderColor || '#d5dbe3';
    const triSigCol = tpl.sigColor || '#c8102e';
    const triBorderW = tpl.borderWidth !== undefined ? Math.max(0, Number(tpl.borderWidth)) : 2;
    const triRadius = tpl.borderRadius !== undefined ? Math.max(0, Number(tpl.borderRadius)) : 13;
    const triMtnOp = tpl.mountainOpacity !== undefined ? Math.max(0, Math.min(1, Number(tpl.mountainOpacity) / (Number(tpl.mountainOpacity) > 1 ? 100 : 1))) : 0.90;
    const showMtn = tpl.mountainVisible !== false;
    const isSerifFont = /serif|playfair|georgia|cinzel|times/i.test(String(tpl.font || 'serif'));
    const cardTitle = String(tpl.cardTitle || 'SECURITY ID CARD').trim();
    const titleParts = cardTitle.split(/\s+/);
    const badgeText = titleParts.length >= 2 ? `${titleParts[0]}\n${titleParts.slice(1).join(' ')}` : cardTitle;
    const triPhotoShape = tpl.photoShape === 'circle' ? 'circle' : (tpl.photoShape === 'standard' ? 'square' : 'rounded');
    const hPhotoW = Math.min(108, Math.max(66, Number(tpl.photoWidth || 100)));
    const hPhotoH = Math.min(126, Math.max(82, Number(tpl.photoHeight || 118)));
    const hQr = Math.min(82, Math.max(54, Number(tpl.qrSize || 76)));
    const flds = tpl.fields || {};
    const showBarcodeFront = flds.barcode !== false;
    const triHdrH = Math.max(54, Math.min(84, Number(tpl.headerHeight || 66)));

    return {
      horizontal: {
        width: 500,
        height: 320,
        widthMm: CR80_WIDTH_MM,
        heightMm: CR80_HEIGHT_MM,
        cardStandard: 'CR80',
        isAutoSynthesized: true,
        background: { color: bg, headerBg: triHdrStart, accent: triAccent, borderColor: triBorder, borderRadius: triRadius, borderWidth: triBorderW * 2 },
        elements: [
          { id: 'lt-wave-head', type: 'vsa-red-wave-header', x: 0, y: 0, width: 500, height: triHdrH + 14, zIndex: 1, visible: true, properties: { startColor: triHdrStart, endColor: triHdrEnd, curveLeft: triHdrH + 14, curveRight: Math.max(46, triHdrH - 12) } },
          { id: 'lt-logo-tab', type: 'shape', x: 20, y: 0, width: 82, height: Math.max(54, triHdrH + 1), zIndex: 2, visible: true, properties: { fill: '#ffffff', borderRadius: 10 } },
          { id: 'lt-logo', type: 'agency-logo', x: 26, y: 5, width: 70, height: Math.max(44, triHdrH - 9), zIndex: 3, visible: true, properties: { logoPreset } },
          { id: 'lt-v-div-l', type: 'shape', x: 112, y: 10, width: 0.9, height: Math.max(26, triHdrH - 28), zIndex: 2, visible: true, properties: { fill: '#ffffff', opacity: 0.7 } },
          { id: 'lt-v-div-r', type: 'shape', x: 400, y: 10, width: 0.9, height: Math.max(26, triHdrH - 28), zIndex: 2, visible: true, properties: { fill: '#ffffff', opacity: 0.7 } },
          { id: 'lt-title', type: 'custom-text', x: 118, y: 10, width: 276, height: 24, zIndex: 3, visible: true, properties: { text: headerText.toUpperCase(), fontSize: Number(tpl.headerFontSize || 17), color: '#ffffff', fontWeight: 'bold', textAlign: 'center', lineBreak: false, serif: isSerifFont } },
          { id: 'lt-subtitle', type: 'custom-text', x: 118, y: 33, width: 276, height: 15, zIndex: 3, visible: true, properties: { text: subheaderText, fontSize: 9.2, color: '#ffffff', fontWeight: '500', textAlign: 'center', lineBreak: false, serif: isSerifFont } },
          { id: 'lt-type', type: 'badge-pill', x: 404, y: 11, width: 88, height: 34, zIndex: 3, visible: true, properties: { text: badgeText.toUpperCase(), background: 'transparent', color: '#ffffff', fontSize: 12.5, serif: isSerifFont } },
          showMtn ? { id: 'lt-mountains', type: 'image-layer', x: 112, y: 256, width: 382, height: 60, zIndex: 1, visible: true, properties: { src: tpl.bgIllustration || 'kashmir-mountains-center.png', opacity: triMtnOp } } : null,
          { id: 'lt-photo', type: 'employee-photo', x: 20, y: triHdrH + 22, width: hPhotoW, height: hPhotoH, zIndex: 4, visible: flds.photo !== false, properties: { shape: triPhotoShape, borderColor: triPhotoBorder, borderWidth: 1.5, borderRadius: tpl.photoBorderRadius !== undefined ? Number(tpl.photoBorderRadius) : 9 } },
          { id: 'lt-sig', type: 'signature', x: 18, y: 244, width: 104, height: 48, zIndex: 4, visible: flds.signature !== false, properties: { sigPreset, label: 'AUTHORISED SIGNATURE', lineColor: triSigCol } },
          { id: 'lt-name', type: 'employee-name', x: 135, y: triHdrH + 14, width: 244, height: 26, zIndex: 4, visible: flds.name !== false, properties: { fontSize: Number(tpl.nameFontSize || 20), color: triNameCol, fontWeight: '800', serif: isSerifFont, preserveCase: true } },
          { id: 'lt-desig', type: 'designation', x: 135, y: triHdrH + 40, width: 244, height: 14, zIndex: 4, visible: flds.designation !== false, properties: { fontSize: Number(tpl.designationFontSize || 11), color: triDesigCol, fontWeight: '700', serif: isSerifFont } },
          { id: 'lt-desig-line', type: 'shape', x: 135, y: triHdrH + 56, width: 52, height: 1.6, zIndex: 3, visible: flds.designation !== false, properties: { fill: triDesigCol, opacity: 0.95 } },
          { id: 'lt-panel', type: 'shape', x: 134, y: triHdrH + 64, width: 244, height: 120, zIndex: 2, visible: true, properties: { fill: '#ffffff', opacity: 0.92, borderColor: '#cbd5e1', borderWidth: 0.75, borderRadius: 7 } },
          { id: 'lt-details', type: 'details-table', x: 140, y: triHdrH + 68, width: 232, height: 112, zIndex: 4, visible: true, properties: { fontSize: Number(tpl.detailsFontSize || 7.6), labelColor: triLabelCol, valueColor: triValueCol, dividerColor: triDividerCol, iconBgColor: triIconBg, iconColor: triIconCol, labelWidth: 50, includeAddress: true, redIcons: true, serif: isSerifFont } },
          { id: 'lt-col-div', type: 'shape', x: 386, y: triHdrH + 20, width: 0.75, height: 186, zIndex: 2, visible: true, properties: { fill: '#cbd5e1', opacity: 0.9 } },
          { id: 'lt-qr-frame', type: 'shape', x: 398, y: triHdrH + 18, width: hQr + 8, height: hQr + 8, zIndex: 3, visible: flds.qrcode !== false, properties: { fill: '#ffffff', borderColor: triQrBorder, borderWidth: 0.9, borderRadius: 7 } },
          { id: 'lt-qr', type: 'qr-code', x: 402, y: triHdrH + 22, width: hQr, height: hQr, zIndex: 5, visible: flds.qrcode !== false, properties: { background: '#ffffff', color: '#000000' } },
          { id: 'lt-scan-lbl', type: 'custom-text', x: 394, y: triHdrH + hQr + 30, width: 92, height: 12, zIndex: 4, visible: flds.qrcode !== false, properties: { text: 'SCAN TO VERIFY', fontSize: 6.8, color: triAccent, fontWeight: 'bold', textAlign: 'center', lineBreak: false } },
          showBarcodeFront ? { id: 'lt-barcode', type: 'barcode', x: 396, y: triHdrH + hQr + 44, width: 88, height: 24, zIndex: 4, visible: true, properties: { value: '{{emp_id}}', background: '#ffffff', lineColor: '#000000', showLabel: false } } : null,
          showBarcodeFront ? { id: 'lt-barcode-id', type: 'custom-text', x: 394, y: triHdrH + hQr + 70, width: 92, height: 13, zIndex: 4, visible: true, properties: { text: '{{emp_id}}', fontSize: 9.2, color: triAccent, fontWeight: 'bold', textAlign: 'center', lineBreak: false } } : null,
          { id: 'lt-notice-box', type: 'shape', x: 395, y: 238, width: 90, height: 42, zIndex: 3, visible: true, properties: { fill: '#ffffff', opacity: 0.92, borderColor: '#cbd5e1', borderWidth: 0.75, borderRadius: 5 } },
          { id: 'lt-notice-txt', type: 'custom-text', x: 398, y: 241, width: 84, height: 36, zIndex: 4, visible: true, properties: { text: 'VSA property —\nReturn to Shaheed Gunj,\nSrinagar.', fontSize: 5.4, color: '#334155', textAlign: 'center', lineBreak: true } }
        ].filter(Boolean),
        backElements: makeBack(true)
      },
      vertical: {
        width: 320,
        height: 500,
        widthMm: CR80_HEIGHT_MM,
        heightMm: CR80_WIDTH_MM,
        cardStandard: 'CR80_PORTRAIT',
        isAutoSynthesized: true,
        background: { color: bg, headerBg: triHdrStart, accent: triAccent, borderColor: triBorder, borderRadius: triRadius, borderWidth: triBorderW * 2 },
        elements: [
          { id: 'lt-v-wave', type: 'vsa-red-wave-header', x: 0, y: 0, width: 320, height: vHeaderH + 14, zIndex: 1, visible: true, properties: { startColor: triHdrStart, endColor: triHdrEnd, curveLeft: vHeaderH + 10, curveRight: Math.max(54, vHeaderH - 10) } },
          { id: 'lt-v-logo-tab', type: 'shape', x: 14, y: 0, width: 62, height: Math.max(54, vHeaderH - 4), zIndex: 2, visible: true, properties: { fill: '#ffffff', borderRadius: 8 } },
          { id: 'lt-v-logo', type: 'agency-logo', x: 18, y: 5, width: 54, height: Math.max(44, vHeaderH - 14), zIndex: 3, visible: true, properties: { logoPreset } },
          { id: 'lt-v-title', type: 'custom-text', x: 82, y: 12, width: 174, height: 18, zIndex: 3, visible: true, properties: { text: headerText.toUpperCase(), fontSize: 12, color: '#ffffff', fontWeight: 'bold', textAlign: 'center', lineBreak: false, serif: isSerifFont } },
          { id: 'lt-v-subtitle', type: 'custom-text', x: 82, y: 31, width: 174, height: 22, zIndex: 3, visible: true, properties: { text: subheaderText, fontSize: 6.2, color: '#ffffff', textAlign: 'center', lineBreak: true, serif: isSerifFont } },
          { id: 'lt-v-type', type: 'badge-pill', x: 260, y: 14, width: 52, height: 32, zIndex: 3, visible: true, properties: { text: badgeText.toUpperCase(), background: 'transparent', color: '#ffffff', fontSize: 8.5, serif: isSerifFont } },
          showMtn ? { id: 'lt-v-mountains', type: 'image-layer', x: 0, y: 440, width: 320, height: 56, zIndex: 1, visible: true, properties: { src: tpl.bgIllustration || 'kashmir-mountains-center.png', opacity: triMtnOp } } : null,
          { id: 'lt-v-photo', type: 'employee-photo', x: 112, y: vHeaderH + 12, width: 96, height: 110, zIndex: 4, visible: flds.photo !== false, properties: { shape: triPhotoShape, borderColor: triPhotoBorder, borderWidth: 1.5, borderRadius: tpl.photoBorderRadius !== undefined ? Number(tpl.photoBorderRadius) : 9 } },
          { id: 'lt-v-name', type: 'employee-name', x: 16, y: vHeaderH + 128, width: 288, height: 24, zIndex: 4, visible: flds.name !== false, properties: { fontSize: Number(tpl.nameFontSize || 17), color: triNameCol, fontWeight: '800', textAlign: 'center', serif: isSerifFont, preserveCase: true } },
          { id: 'lt-v-desig', type: 'designation', x: 16, y: vHeaderH + 151, width: 288, height: 15, zIndex: 4, visible: flds.designation !== false, properties: { fontSize: Number(tpl.designationFontSize || 10), color: triDesigCol, fontWeight: '700', textAlign: 'center', serif: isSerifFont } },
          { id: 'lt-v-desig-line', type: 'shape', x: 132, y: vHeaderH + 167, width: 56, height: 1.6, zIndex: 3, visible: flds.designation !== false, properties: { fill: triDesigCol, opacity: 0.95 } },
          { id: 'lt-v-panel', type: 'shape', x: 14, y: vHeaderH + 174, width: 292, height: 118, zIndex: 2, visible: true, properties: { fill: '#ffffff', opacity: 0.92, borderColor: '#cbd5e1', borderWidth: 0.75, borderRadius: 7 } },
          { id: 'lt-v-details', type: 'details-table', x: 22, y: vHeaderH + 178, width: 276, height: 110, zIndex: 4, visible: true, properties: { fontSize: Number(tpl.detailsFontSize || 7.8), labelColor: triLabelCol, valueColor: triValueCol, dividerColor: triDividerCol, iconBgColor: triIconBg, iconColor: triIconCol, labelWidth: 54, includeAddress: true, redIcons: true, serif: isSerifFont } },
          { id: 'lt-v-qr-frame', type: 'shape', x: 18, y: 382, width: 68, height: 68, zIndex: 3, visible: flds.qrcode !== false, properties: { fill: '#ffffff', borderColor: triQrBorder, borderWidth: 0.9, borderRadius: 7 } },
          { id: 'lt-v-qr', type: 'qr-code', x: 22, y: 386, width: 60, height: 60, zIndex: 5, visible: flds.qrcode !== false, properties: { background: '#ffffff', color: '#000000' } },
          { id: 'lt-v-scan', type: 'custom-text', x: 14, y: 452, width: 76, height: 10, zIndex: 4, visible: flds.qrcode !== false, properties: { text: 'SCAN TO VERIFY', fontSize: 5.5, color: triAccent, fontWeight: 'bold', textAlign: 'center', lineBreak: false } },
          showBarcodeFront ? { id: 'lt-v-barcode', type: 'barcode', x: 102, y: 388, width: 98, height: 26, zIndex: 4, visible: true, properties: { value: '{{emp_id}}', background: '#ffffff', lineColor: '#000000', showLabel: false } } : null,
          showBarcodeFront ? { id: 'lt-v-barcode-id', type: 'custom-text', x: 102, y: 416, width: 98, height: 12, zIndex: 4, visible: true, properties: { text: '{{emp_id}}', fontSize: 8.5, color: triAccent, fontWeight: 'bold', textAlign: 'center', lineBreak: false } } : null,
          { id: 'lt-v-sig', type: 'signature', x: 210, y: 392, width: 96, height: 42, zIndex: 4, visible: flds.signature !== false, properties: { sigPreset, label: 'AUTHORISED SIGNATURE', lineColor: triSigCol } },
          { id: 'lt-v-notice', type: 'custom-text', x: 100, y: 450, width: 206, height: 20, zIndex: 4, visible: true, properties: { text: 'VSA property — Return to Shaheed Gunj, Srinagar.', fontSize: 5.4, color: '#334155', textAlign: 'center', lineBreak: false } }
        ].filter(Boolean),
        backElements: makeBack(false)
      }
    };
  }

  if (isVsaPremiumRed) {
    const redHdrStart = tpl.headerBgColor || '#7a0000';
    const redHdrEnd = tpl.headerGradEnd || '#b30000';
    const redAccent = tpl.accentColor || '#8f0b0e';
    const redBorder = tpl.borderColor || '#c90f12';
    const redNameCol = tpl.nameColor || '#0a1526';
    const redDesigCol = tpl.designationColor || redAccent;
    const redLabelCol = tpl.labelColor || '#1f2937';
    const redValueCol = tpl.valueColor || '#0a1526';
    const redDividerCol = tpl.dividerColor || '#cbd5e1';
    const redIconBg = tpl.iconBgColor || redAccent;
    const redIconCol = tpl.iconColor || '#ffffff';
    const redPhotoBorder = tpl.photoBorderColor || '#a81014';
    const redQrBorder = tpl.qrBorderColor || '#a81014';
    const redSigCol = tpl.sigColor || '#b91c1c';
    const redBorderW = tpl.borderWidth !== undefined ? Math.max(0, Number(tpl.borderWidth)) : 2;
    const redRadius = tpl.borderRadius !== undefined ? Math.max(0, Number(tpl.borderRadius)) : 13;
    const mtnOpacity = tpl.mountainOpacity !== undefined ? Math.max(0, Math.min(1, Number(tpl.mountainOpacity) / (Number(tpl.mountainOpacity) > 1 ? 100 : 1))) : 0.92;
    const showMtn = tpl.mountainVisible !== false;
    const isSerifFont = /serif|playfair|georgia|cinzel|times/i.test(String(tpl.font || 'serif'));
    const cardTitle = String(tpl.cardTitle || 'SECURITY ID CARD').trim();
    const titleParts = cardTitle.split(/\s+/);
    const badgeText = titleParts.length >= 2 ? `${titleParts[0]}\n${titleParts.slice(1).join(' ')}` : cardTitle;
    const execPhotoShape = tpl.photoShape === 'circle' ? 'circle' : (tpl.photoShape === 'standard' ? 'square' : 'rounded');
    const hPhotoW = Math.min(108, Math.max(66, Number(tpl.photoWidth || 96)));
    const hPhotoH = Math.min(126, Math.max(82, Number(tpl.photoHeight || 114)));
    const hQr = Math.min(92, Math.max(54, Number(tpl.qrSize || 86)));
    const flds = tpl.fields || {};
    const showBarcodeFront = flds.barcode === true;

    return {
      horizontal: {
        width: 500,
        height: 320,
        widthMm: CR80_WIDTH_MM,
        heightMm: CR80_HEIGHT_MM,
        cardStandard: 'CR80',
        isAutoSynthesized: true,
        background: { color: bg, headerBg: redHdrStart, accent: redAccent, borderColor: redBorder, borderRadius: redRadius, borderWidth: redBorderW * 2 },
        elements: [
          { id: 'pr-wave-head', type: 'vsa-red-wave-header', x: 0, y: 0, width: 500, height: hHeaderH + 14, zIndex: 1, visible: true, properties: { startColor: redHdrStart, endColor: redHdrEnd, curveLeft: hHeaderH + 12, curveRight: Math.max(44, hHeaderH - 14) } },
          { id: 'pr-logo-tab', type: 'shape', x: 22, y: 0, width: 82, height: Math.max(54, hHeaderH + 1), zIndex: 2, visible: true, properties: { fill: '#ffffff', borderRadius: 10 } },
          { id: 'pr-logo', type: 'agency-logo', x: 28, y: 5, width: 70, height: Math.max(44, hHeaderH - 9), zIndex: 3, visible: true, properties: { logoPreset } },
          { id: 'pr-h-rule', type: 'shape', x: 118, y: Math.max(36, hHeaderH - 19), width: 274, height: 0.5, zIndex: 2, visible: true, properties: { fill: '#ffffff', opacity: 0.28 } },
          { id: 'pr-v-div', type: 'shape', x: 400, y: 10, width: 0.9, height: Math.max(26, hHeaderH - 30), zIndex: 2, visible: true, properties: { fill: '#ffffff', opacity: 0.7 } },
          { id: 'pr-title', type: 'custom-text', x: 112, y: 8, width: 282, height: 24, zIndex: 3, visible: true, properties: { text: headerText.toUpperCase(), fontSize: Number(tpl.headerFontSize || 18), color: '#ffffff', fontWeight: 'bold', textAlign: 'center', lineBreak: false, serif: isSerifFont } },
          { id: 'pr-subtitle', type: 'custom-text', x: 112, y: 31, width: 282, height: 15, zIndex: 3, visible: true, properties: { text: subheaderText, fontSize: 9.8, color: '#ffffff', fontWeight: '500', textAlign: 'center', lineBreak: false, serif: isSerifFont } },
          { id: 'pr-type', type: 'badge-pill', x: 404, y: 10, width: 88, height: 36, zIndex: 3, visible: true, properties: { text: badgeText.toUpperCase(), background: 'transparent', color: '#ffffff', fontSize: 13.5, serif: isSerifFont } },
          showMtn ? { id: 'pr-mountains', type: 'image-layer', x: 222, y: 248, width: 274, height: 68, zIndex: 1, visible: true, properties: { src: tpl.bgIllustration || 'kashmir-mountains-front.png', opacity: mtnOpacity } } : null,
          { id: 'pr-photo', type: 'employee-photo', x: 30, y: hHeaderH + 22, width: hPhotoW, height: hPhotoH, zIndex: 4, visible: flds.photo !== false, properties: { shape: execPhotoShape, borderColor: redPhotoBorder, borderWidth: 1.6, borderRadius: tpl.photoBorderRadius !== undefined ? Number(tpl.photoBorderRadius) : 10 } },
          { id: 'pr-qr-frame', type: 'shape', x: 30 + Math.round((hPhotoW - hQr) / 2), y: hHeaderH + hPhotoH + 34, width: hQr, height: hQr, zIndex: 3, visible: flds.qrcode !== false, properties: { fill: '#ffffff', borderColor: redQrBorder, borderWidth: 1.5, borderRadius: 8 } },
          { id: 'pr-qr', type: 'qr-code', x: 35 + Math.round((hPhotoW - hQr) / 2), y: hHeaderH + hPhotoH + 39, width: hQr - 10, height: hQr - 10, zIndex: 5, visible: flds.qrcode !== false, properties: { background: '#ffffff', color: '#000000' } },
          { id: 'pr-name', type: 'employee-name', x: 148, y: hHeaderH + 14, width: 326, height: 24, zIndex: 4, visible: flds.name !== false, properties: { fontSize: Number(tpl.nameFontSize || 20), color: redNameCol, fontWeight: '800', serif: isSerifFont } },
          { id: 'pr-desig', type: 'designation', x: 148, y: hHeaderH + 39, width: 326, height: 15, zIndex: 4, visible: flds.designation !== false, properties: { fontSize: Number(tpl.designationFontSize || 10.5), color: redDesigCol, fontWeight: '700', serif: isSerifFont } },
          { id: 'pr-desig-line', type: 'shape', x: 148, y: hHeaderH + 54, width: 170, height: 0.9, zIndex: 3, visible: flds.designation !== false, properties: { fill: redDesigCol, opacity: 0.65 } },
          { id: 'pr-panel', type: 'shape', x: 146, y: hHeaderH + 60, width: 328, height: 118, zIndex: 2, visible: true, properties: { fill: '#ffffff', opacity: 0.9, borderColor: '#cbd5e1', borderWidth: 0.75, borderRadius: 7 } },
          { id: 'pr-details', type: 'details-table', x: 155, y: hHeaderH + 64, width: 310, height: 110, zIndex: 4, visible: true, properties: { fontSize: Number(tpl.detailsFontSize || 8.5), labelColor: redLabelCol, valueColor: redValueCol, dividerColor: redDividerCol, iconBgColor: redIconBg, iconColor: redIconCol, labelWidth: 58, includeAddress: true, redIcons: true, serif: isSerifFont } },
          { id: 'pr-sig', type: 'signature', x: 146, y: 256, width: 88, height: 42, zIndex: 4, visible: flds.signature !== false, properties: { sigPreset, label: 'AUTHORISED SIGNATURE', lineColor: redSigCol } },
          showBarcodeFront ? { id: 'pr-barcode', type: 'barcode', x: 248, y: 266, width: 112, height: 28, zIndex: 5, visible: true, properties: { value: '{{emp_id}}', background: '#ffffff', lineColor: '#000000', fontSize: 7 } } : null
        ].filter(Boolean),
        backElements: makeBack(true)
      },
      vertical: {
        width: 320,
        height: 500,
        widthMm: CR80_HEIGHT_MM,
        heightMm: CR80_WIDTH_MM,
        cardStandard: 'CR80_PORTRAIT',
        isAutoSynthesized: true,
        background: { color: bg, headerBg: redHdrStart, accent: redAccent, borderColor: redBorder, borderRadius: redRadius, borderWidth: redBorderW * 2 },
        elements: [
          { id: 'pr-v-wave', type: 'vsa-red-wave-header', x: 0, y: 0, width: 320, height: vHeaderH + 14, zIndex: 1, visible: true, properties: { startColor: redHdrStart, endColor: redHdrEnd, curveLeft: vHeaderH + 10, curveRight: Math.max(54, vHeaderH - 10) } },
          { id: 'pr-v-logo-tab', type: 'shape', x: 14, y: 0, width: 62, height: Math.max(54, vHeaderH - 4), zIndex: 2, visible: true, properties: { fill: '#ffffff', borderRadius: 8 } },
          { id: 'pr-v-logo', type: 'agency-logo', x: 18, y: 5, width: 54, height: Math.max(44, vHeaderH - 14), zIndex: 3, visible: true, properties: { logoPreset } },
          { id: 'pr-v-title', type: 'custom-text', x: 82, y: 12, width: 174, height: 18, zIndex: 3, visible: true, properties: { text: headerText.toUpperCase(), fontSize: 12, color: '#ffffff', fontWeight: 'bold', textAlign: 'center', lineBreak: false, serif: isSerifFont } },
          { id: 'pr-v-subtitle', type: 'custom-text', x: 82, y: 31, width: 174, height: 22, zIndex: 3, visible: true, properties: { text: subheaderText, fontSize: 6.2, color: '#ffffff', textAlign: 'center', lineBreak: true, serif: isSerifFont } },
          { id: 'pr-v-type', type: 'badge-pill', x: 260, y: 14, width: 52, height: 32, zIndex: 3, visible: true, properties: { text: badgeText.toUpperCase(), background: 'transparent', color: '#ffffff', fontSize: 8.5, serif: isSerifFont } },
          showMtn ? { id: 'pr-v-mountains', type: 'image-layer', x: 0, y: 422, width: 320, height: 74, zIndex: 1, visible: true, properties: { src: tpl.bgIllustration || 'kashmir-mountains-front.png', opacity: mtnOpacity } } : null,
          { id: 'pr-v-photo', type: 'employee-photo', x: 108, y: vHeaderH + 14, width: 104, height: 118, zIndex: 4, visible: flds.photo !== false, properties: { shape: execPhotoShape, borderColor: redPhotoBorder, borderWidth: 1.6, borderRadius: tpl.photoBorderRadius !== undefined ? Number(tpl.photoBorderRadius) : 10 } },
          { id: 'pr-v-name', type: 'employee-name', x: 16, y: vHeaderH + 140, width: 288, height: 24, zIndex: 4, visible: flds.name !== false, properties: { fontSize: Number(tpl.nameFontSize || 17), color: redNameCol, fontWeight: '800', textAlign: 'center', serif: isSerifFont } },
          { id: 'pr-v-desig', type: 'designation', x: 16, y: vHeaderH + 164, width: 288, height: 16, zIndex: 4, visible: flds.designation !== false, properties: { fontSize: Number(tpl.designationFontSize || 10), color: redDesigCol, fontWeight: '700', textAlign: 'center', serif: isSerifFont } },
          { id: 'pr-v-desig-line', type: 'shape', x: 96, y: vHeaderH + 181, width: 128, height: 0.9, zIndex: 3, visible: flds.designation !== false, properties: { fill: redDesigCol, opacity: 0.65 } },
          { id: 'pr-v-panel', type: 'shape', x: 14, y: vHeaderH + 188, width: 292, height: 124, zIndex: 2, visible: true, properties: { fill: '#ffffff', opacity: 0.9, borderColor: '#cbd5e1', borderWidth: 0.75, borderRadius: 7 } },
          { id: 'pr-v-details', type: 'details-table', x: 22, y: vHeaderH + 193, width: 276, height: 114, zIndex: 4, visible: true, properties: { fontSize: Number(tpl.detailsFontSize || 8.5), labelColor: redLabelCol, valueColor: redValueCol, dividerColor: redDividerCol, iconBgColor: redIconBg, iconColor: redIconCol, labelWidth: 58, includeAddress: true, redIcons: true, serif: isSerifFont } },
          { id: 'pr-v-qr-frame', type: 'shape', x: 20, y: 396, width: 72, height: 72, zIndex: 3, visible: flds.qrcode !== false, properties: { fill: '#ffffff', borderColor: redQrBorder, borderWidth: 1.5, borderRadius: 8 } },
          { id: 'pr-v-qr', type: 'qr-code', x: 25, y: 401, width: 62, height: 62, zIndex: 5, visible: flds.qrcode !== false, properties: { background: '#ffffff', color: '#000000' } },
          { id: 'pr-v-sig', type: 'signature', x: 108, y: 416, width: 100, height: 40, zIndex: 4, visible: flds.signature !== false, properties: { sigPreset, label: 'AUTHORISED SIGNATURE', lineColor: redSigCol } },
          showBarcodeFront ? { id: 'pr-v-barcode', type: 'barcode', x: 214, y: 422, width: 92, height: 28, zIndex: 5, visible: true, properties: { value: '{{emp_id}}', background: '#ffffff', lineColor: '#000000', fontSize: 7 } } : null
        ].filter(Boolean),
        backElements: makeBack(false)
      }
    };
  }

  if (isExecNavy) {
    const rawAddr = String(subheaderText || '').split('|')[0].trim();
    const shortReturn = rawAddr
      ? (rawAddr.length <= 34 ? rawAddr : (rawAddr.split(',').length >= 3 ? rawAddr.split(',').slice(1, 3).join(',').trim() : `${rawAddr.slice(0, 32).trim()}…`))
      : 'VSA Office, Srinagar';
    const cardTitle = String(tpl.cardTitle || 'SECURITY ID CARD').trim();
    const titleParts = cardTitle.split(/\s+/);
    const badgeText = titleParts.length >= 2 ? `${titleParts[0]}\n${titleParts.slice(1).join(' ')}` : cardTitle;
    const navy = tpl.headerBgColor || '#10243b';
    const execAccent = tpl.accentColor || '#c9282d';
    const execLabelCol = tpl.labelColor || '#566171';
    const execValueCol = tpl.valueColor || '#172235';
    const execPhotoShape = tpl.photoShape === 'circle' ? 'circle' : (tpl.photoShape === 'standard' ? 'square' : 'rounded');
    const hPhotoW = Math.min(108, Math.max(72, Number(tpl.photoWidth || 105)));
    const hPhotoH = Math.min(144, Math.max(92, Number(tpl.photoHeight || 134)));
    const hQr = Math.min(84, Math.max(48, Number(tpl.qrSize || 79)));
    const rawLblW = Number(tpl.labelWidth || 32);
    const pdfLblW = rawLblW <= 50 ? Math.max(46, Math.round(rawLblW * 1.85)) : Math.min(78, rawLblW);
    const execShowMtn = tpl.mountainVisible !== false;
    const execMtnOp = tpl.mountainOpacity !== undefined ? Math.max(0, Math.min(1, Number(tpl.mountainOpacity) / (Number(tpl.mountainOpacity) > 1 ? 100 : 1))) : 0.90;
    const execMtnSrc = tpl.bgIllustration || 'kashmir-mountains-center.png';

    return {
      horizontal: {
        width: 500,
        height: 320,
        widthMm: CR80_WIDTH_MM,
        heightMm: CR80_HEIGHT_MM,
        cardStandard: 'CR80',
        isAutoSynthesized: true,
        background: { color: bg, headerBg: navy, accent: execAccent, borderColor: navy, borderRadius: 12, borderWidth: 2 },
        elements: [
          { id: 'h-header-bar', type: 'shape', x: 0, y: 0, width: 500, height: hHeaderH, zIndex: 1, visible: true, properties: { fill: navy, borderRadius: 0, borderWidth: 0 } },
          { id: 'h-head-div-l', type: 'shape', x: 74, y: 9, width: 1, height: Math.max(24, hHeaderH - 18), zIndex: 2, visible: true, properties: { fill: '#6d7f93', opacity: 0.6 } },
          { id: 'h-head-div-r', type: 'shape', x: 408, y: 9, width: 1, height: Math.max(24, hHeaderH - 18), zIndex: 2, visible: true, properties: { fill: '#6d7f93', opacity: 0.6 } },
          { id: 'h-logo-bg', type: 'shape', x: 16, y: Math.max(6, Math.round((hHeaderH - Math.min(46, hHeaderH - 12)) / 2)), width: Math.min(46, hHeaderH - 12), height: Math.min(46, hHeaderH - 12), zIndex: 2, visible: true, properties: { fill: '#ffffff', borderRadius: 4 } },
          { id: 'h-logo', type: 'agency-logo', x: 19, y: Math.max(9, Math.round((hHeaderH - Math.min(40, hHeaderH - 18)) / 2)), width: Math.min(40, hHeaderH - 18), height: Math.min(40, hHeaderH - 18), zIndex: 3, visible: true, properties: { logoPreset } },
          { id: 'h-title', type: 'custom-text', x: 84, y: Math.max(9, Math.round(hHeaderH * 0.2)), width: 316, height: 22, zIndex: 3, visible: true, properties: { text: headerText.toUpperCase(), fontSize: Number(tpl.headerFontSize || 15), color: '#ffffff', fontWeight: 'bold', lineBreak: false } },
          { id: 'h-subtitle', type: 'custom-text', x: 84, y: Math.max(32, Math.round(hHeaderH * 0.62)), width: 316, height: 14, zIndex: 3, visible: true, properties: { text: subheaderText, fontSize: 6.2, color: '#e2e8f0', fontWeight: '500', lineBreak: false } },
          { id: 'h-type', type: 'badge-pill', x: 414, y: Math.round((hHeaderH - 28) / 2), width: 74, height: 28, zIndex: 3, visible: true, properties: { text: badgeText.toUpperCase(), background: 'transparent', color: '#ffffff', fontSize: 8.5 } },
          execShowMtn ? { id: 'h-mountains', type: 'image-layer', x: 112, y: 226, width: 384, height: 58, zIndex: 1, visible: true, properties: { src: execMtnSrc, opacity: execMtnOp } } : null,
          { id: 'h-photo', type: 'employee-photo', x: 16, y: hHeaderH + 12, width: hPhotoW, height: hPhotoH, zIndex: 4, visible: true, properties: { shape: execPhotoShape, borderColor: '#aeb9c6', borderWidth: 1.5 } },
          { id: 'h-sig', type: 'signature', x: 16, y: Math.min(242, hHeaderH + hPhotoH + 18), width: hPhotoW, height: 34, zIndex: 4, visible: true, properties: { sigPreset, label: 'AUTHORISED SIGNATURE' } },
          { id: 'h-name', type: 'employee-name', x: 134, y: hHeaderH + 12, width: 248, height: 24, zIndex: 4, visible: true, properties: { fontSize: Number(tpl.nameFontSize || 17), color: execValueCol, fontWeight: '800' } },
          { id: 'h-desig', type: 'designation', x: 134, y: hHeaderH + 35, width: 248, height: 16, zIndex: 4, visible: true, properties: { fontSize: Number(tpl.designationFontSize || 9.5), color: navy, fontWeight: '700' } },
          { id: 'h-accent-bar', type: 'shape', x: 134, y: hHeaderH + 53, width: 42, height: 2, zIndex: 3, visible: true, properties: { fill: execAccent, borderRadius: 2 } },
          { id: 'h-details', type: 'details-table', x: 134, y: hHeaderH + 62, width: 248, height: 146, zIndex: 4, visible: true, properties: { fontSize: Number(tpl.detailsFontSize || 9), labelColor: execLabelCol, valueColor: execValueCol, labelWidth: pdfLblW, includeAddress: true } },
          { id: 'h-verify-div', type: 'shape', x: 390, y: hHeaderH + 12, width: 0.75, height: 204, zIndex: 2, visible: true, properties: { fill: '#b8c2ce' } },
          { id: 'h-qr', type: 'qr-code', x: 399 + Math.round((88 - hQr) / 2), y: hHeaderH + 14, width: hQr, height: hQr, zIndex: 5, visible: true, properties: { background: '#ffffff', color: '#000000' } },
          { id: 'h-scan', type: 'custom-text', x: 394, y: hHeaderH + 18 + hQr, width: 98, height: 12, zIndex: 5, visible: true, properties: { text: 'SCAN TO VERIFY', fontSize: 5.5, color: navy, fontWeight: 'bold', textAlign: 'center', lineBreak: false } },
          { id: 'h-barcode', type: 'barcode', x: 399, y: Math.max(182, hHeaderH + 34 + hQr), width: 84, height: 28, zIndex: 5, visible: true, properties: { value: '{{emp_id}}', background: '#ffffff', lineColor: '#000000', fontSize: 7, showLabel: false } },
          { id: 'h-bc-label', type: 'custom-text', x: 394, y: Math.max(212, hHeaderH + 64 + hQr), width: 98, height: 12, zIndex: 5, visible: true, properties: { text: '{{emp_id}}', fontSize: 6.5, color: navy, fontWeight: 'bold', textAlign: 'center', lineBreak: false } },
          { id: 'h-return-box', type: 'shape', x: 395, y: 229, width: 94, height: 48, zIndex: 3, visible: true, properties: { fill: '#ffffff', opacity: 0.92, borderColor: '#d8dee6', borderWidth: 0.75, borderRadius: 4 } },
          { id: 'h-return', type: 'custom-text', x: 396, y: 232, width: 92, height: 42, zIndex: 5, visible: true, properties: { text: `VSA property.\nReturn to: ${shortReturn}`, fontSize: 4.3, color: '#596575', textAlign: 'center' } },
          { id: 'h-foot-bg', type: 'shape', x: 0, y: 284, width: 500, height: 36, zIndex: 2, visible: true, properties: { fill: '#f3f6f9' } },
          { id: 'h-foot-line', type: 'shape', x: 0, y: 284, width: 500, height: 0.75, zIndex: 3, visible: true, properties: { fill: '#dce2e9' } },
          { id: 'h-foot-d1', type: 'shape', x: 184, y: 292, width: 0.75, height: 20, zIndex: 3, visible: true, properties: { fill: '#c5ced8' } },
          { id: 'h-foot-d2', type: 'shape', x: 318, y: 292, width: 0.75, height: 20, zIndex: 3, visible: true, properties: { fill: '#c5ced8' } },
          { id: 'h-foot-1', type: 'custom-text', x: 12, y: 291, width: 164, height: 24, zIndex: 4, visible: true, properties: { text: `This card is the property of\n${headerText}`, fontSize: 5.5, color: execValueCol, fontWeight: 'bold' } },
          { id: 'h-foot-2', type: 'custom-text', x: 192, y: 296, width: 120, height: 16, zIndex: 4, visible: true, properties: { text: 'Valid only for official duties.', fontSize: 5.8, color: execValueCol, fontWeight: 'bold', textAlign: 'center', lineBreak: false } },
          { id: 'h-foot-3', type: 'custom-text', x: 326, y: 291, width: 162, height: 24, zIndex: 4, visible: true, properties: { text: `If found, please return to\n${shortReturn}`, fontSize: 5.5, color: execValueCol, fontWeight: 'bold' } }
        ].filter(Boolean),
        backElements: makeBack(true)
      },
      vertical: {
        width: 320,
        height: 500,
        widthMm: CR80_HEIGHT_MM,
        heightMm: CR80_WIDTH_MM,
        cardStandard: 'CR80_PORTRAIT',
        isAutoSynthesized: true,
        background: { color: bg, headerBg: navy, accent: execAccent, borderColor: navy, borderRadius: 12, borderWidth: 2 },
        elements: [
          { id: 'v-header-bar', type: 'shape', x: 0, y: 0, width: 320, height: vHeaderH, zIndex: 1, visible: true, properties: { fill: navy } },
          { id: 'v-head-div-l', type: 'shape', x: 56, y: 10, width: 1, height: Math.max(24, vHeaderH - 20), zIndex: 2, visible: true, properties: { fill: '#6d7f93', opacity: 0.6 } },
          { id: 'v-head-div-r', type: 'shape', x: 252, y: 10, width: 1, height: Math.max(24, vHeaderH - 20), zIndex: 2, visible: true, properties: { fill: '#6d7f93', opacity: 0.6 } },
          { id: 'v-logo-bg', type: 'shape', x: 10, y: Math.max(8, Math.round((vHeaderH - Math.min(38, vHeaderH - 16)) / 2)), width: Math.min(38, vHeaderH - 16), height: Math.min(38, vHeaderH - 16), zIndex: 2, visible: true, properties: { fill: '#ffffff', borderRadius: 3.5 } },
          { id: 'v-logo', type: 'agency-logo', x: 13, y: Math.max(11, Math.round((vHeaderH - Math.min(32, vHeaderH - 22)) / 2)), width: Math.min(32, vHeaderH - 22), height: Math.min(32, vHeaderH - 22), zIndex: 3, visible: true, properties: { logoPreset } },
          { id: 'v-title', type: 'custom-text', x: 63, y: 14, width: 182, height: 18, zIndex: 3, visible: true, properties: { text: headerText.toUpperCase(), fontSize: 10.5, color: '#ffffff', fontWeight: 'bold', lineBreak: false } },
          { id: 'v-subtitle', type: 'custom-text', x: 63, y: 34, width: 182, height: 26, zIndex: 3, visible: true, properties: { text: subheaderText, fontSize: 4.8, color: '#e2e8f0', lineBreak: true } },
          { id: 'v-type', type: 'badge-pill', x: 256, y: Math.round((vHeaderH - 26) / 2), width: 58, height: 26, zIndex: 3, visible: true, properties: { text: badgeText.toUpperCase(), background: 'transparent', color: '#ffffff', fontSize: 6.2 } },
          execShowMtn ? { id: 'v-mountains', type: 'image-layer', x: 0, y: 406, width: 320, height: 58, zIndex: 1, visible: true, properties: { src: execMtnSrc, opacity: execMtnOp } } : null,
          { id: 'v-photo', type: 'employee-photo', x: 108, y: vHeaderH + 12, width: 104, height: 120, zIndex: 4, visible: true, properties: { shape: execPhotoShape, borderColor: '#aeb9c6', borderWidth: 1.5 } },
          { id: 'v-name', type: 'employee-name', x: 16, y: vHeaderH + 140, width: 288, height: 24, zIndex: 4, visible: true, properties: { fontSize: Number(tpl.nameFontSize || 16), color: execValueCol, fontWeight: '800', textAlign: 'center' } },
          { id: 'v-desig', type: 'designation', x: 16, y: vHeaderH + 164, width: 288, height: 16, zIndex: 4, visible: true, properties: { fontSize: Number(tpl.designationFontSize || 9.5), color: navy, fontWeight: '700', textAlign: 'center' } },
          { id: 'v-accent-bar', type: 'shape', x: 138, y: vHeaderH + 182, width: 44, height: 2, zIndex: 3, visible: true, properties: { fill: execAccent, borderRadius: 2 } },
          { id: 'v-details', type: 'details-table', x: 18, y: vHeaderH + 192, width: 284, height: 120, zIndex: 4, visible: true, properties: { fontSize: Number(tpl.detailsFontSize || 9), labelColor: execLabelCol, valueColor: execValueCol, labelWidth: 68, includeAddress: true } },
          { id: 'v-qr', type: 'qr-code', x: 20, y: 386, width: 62, height: 62, zIndex: 5, visible: true, properties: { background: '#ffffff', color: '#000000' } },
          { id: 'v-scan', type: 'custom-text', x: 10, y: 450, width: 82, height: 11, zIndex: 5, visible: true, properties: { text: 'SCAN TO VERIFY', fontSize: 5, color: navy, fontWeight: 'bold', textAlign: 'center', lineBreak: false } },
          { id: 'v-sig', type: 'signature', x: 100, y: 398, width: 104, height: 34, zIndex: 4, visible: true, properties: { sigPreset, label: 'AUTHORISED SIGNATURE' } },
          { id: 'v-barcode', type: 'barcode', x: 210, y: 404, width: 94, height: 26, zIndex: 5, visible: true, properties: { value: '{{emp_id}}', background: '#ffffff', lineColor: '#000000', fontSize: 7, showLabel: false } },
          { id: 'v-bc-label', type: 'custom-text', x: 208, y: 432, width: 98, height: 12, zIndex: 5, visible: true, properties: { text: '{{emp_id}}', fontSize: 6.5, color: navy, fontWeight: 'bold', textAlign: 'center', lineBreak: false } },
          { id: 'v-foot-bg', type: 'shape', x: 0, y: 464, width: 320, height: 36, zIndex: 2, visible: true, properties: { fill: '#f3f6f9' } },
          { id: 'v-foot-line', type: 'shape', x: 0, y: 464, width: 320, height: 0.75, zIndex: 3, visible: true, properties: { fill: '#dce2e9' } },
          { id: 'v-foot-d1', type: 'shape', x: 162, y: 472, width: 0.75, height: 20, zIndex: 3, visible: true, properties: { fill: '#c5ced8' } },
          { id: 'v-foot-1', type: 'custom-text', x: 12, y: 472, width: 144, height: 22, zIndex: 4, visible: true, properties: { text: `Property of\n${headerText}`, fontSize: 5.1, color: execValueCol, fontWeight: 'bold' } },
          { id: 'v-foot-2', type: 'custom-text', x: 168, y: 472, width: 140, height: 22, zIndex: 4, visible: true, properties: { text: `If found, return to\n${shortReturn}`, fontSize: 5.1, color: execValueCol, fontWeight: 'bold' } }
        ].filter(Boolean),
        backElements: makeBack(false)
      }
    };
  }

  const horizDecor = isOrganicWave
    ? [
        { id: 'h-wave-top', type: 'svg-wave-top', x: 0, y: 0, width: 500, height: 96, zIndex: 1, visible: true, properties: { headerBgColor: headerBg, accentColor: accent } },
        { id: 'h-wave-bot', type: 'svg-wave-bottom', x: 0, y: 278, width: 500, height: 42, zIndex: 2, visible: true, properties: { headerBgColor: headerBg, accentColor: accent } }
      ]
    : [
        { id: 'h-header-bar', type: 'shape', x: 0, y: 0, width: 500, height: hHeaderH, zIndex: 1, visible: true, properties: { fill: headerBg, borderRadius: 0, borderWidth: 0 } },
        { id: 'h-accent-bar', type: 'shape', x: 0, y: hHeaderH, width: 500, height: 3, zIndex: 2, visible: true, properties: { fill: accent, borderRadius: 0, borderWidth: 0 } },
        { id: 'h-barcode', type: 'barcode', x: 374, y: 266, width: 112, height: 40, zIndex: 5, visible: true, properties: { value: '{{emp_id}}', background: '#ffffff', lineColor: '#000000', fontSize: 9 } }
      ];

  const vertDecor = isOrganicWave
    ? [
        { id: 'v-wave-top', type: 'svg-wave-top', x: 0, y: 0, width: 320, height: 112, zIndex: 1, visible: true, properties: { headerBgColor: headerBg, accentColor: accent } },
        { id: 'v-wave-bot', type: 'svg-wave-bottom', x: 0, y: 460, width: 320, height: 40, zIndex: 2, visible: true, properties: { headerBgColor: headerBg, accentColor: accent } }
      ]
    : [
        { id: 'v-header-bar', type: 'shape', x: 0, y: 0, width: 320, height: vHeaderH, zIndex: 1, visible: true, properties: { fill: headerBg, borderRadius: 0, borderWidth: 0 } },
        { id: 'v-accent-bar', type: 'shape', x: 0, y: vHeaderH, width: 320, height: 3, zIndex: 2, visible: true, properties: { fill: accent, borderRadius: 0, borderWidth: 0 } },
        { id: 'v-barcode', type: 'barcode', x: 90, y: 454, width: 140, height: 36, zIndex: 5, visible: true, properties: { value: '{{emp_id}}', background: '#ffffff', lineColor: '#000000', fontSize: 9 } }
      ];

  return {
    horizontal: {
      width: 500,
      height: 320,
      widthMm: CR80_WIDTH_MM,
      heightMm: CR80_HEIGHT_MM,
      cardStandard: 'CR80',
      isAutoSynthesized: true,
      background: { color: bg, headerBg, accent, borderRadius: isOrganicWave ? 14 : 10, borderWidth: 2 },
      elements: [
        horizDecor[0],
        { id: 'h-brand', type: 'agency-brand', x: 16, y: isOrganicWave ? 12 : Math.max(8, Math.round((hHeaderH - 46) / 2)), width: 468, height: 48, zIndex: 3, visible: true, properties: { title: headerText, subtitle: subheaderText, logoPreset, logoSize: Number(tpl.logoSize || 42), color: '#ffffff', titleFontSize: Number(tpl.headerFontSize || 14) } },
        { id: 'h-photo', type: 'employee-photo', x: 22, y: isOrganicWave ? 82 : hHeaderH + 14, width: Number(tpl.photoWidth || 106), height: Number(tpl.photoHeight || 132), zIndex: 4, visible: true, properties: { shape: photoShape, borderColor: accent, borderWidth: 2 } },
        { id: 'h-name', type: 'employee-name', x: 144, y: isOrganicWave ? 84 : hHeaderH + 12, width: 240, height: 28, zIndex: 4, visible: true, properties: { fontSize: Number(tpl.nameFontSize || 16), color: '#0f172a', fontWeight: '800' } },
        { id: 'h-desig', type: 'designation', x: 144, y: isOrganicWave ? 116 : hHeaderH + 40, width: 240, height: 20, zIndex: 4, visible: true, properties: { fontSize: Number(tpl.designationFontSize || 11), color: accent, fontWeight: '700' } },
        { id: 'h-details', type: 'details-table', x: 144, y: isOrganicWave ? 144 : hHeaderH + 64, width: 240, height: 120, zIndex: 4, visible: true, properties: { fontSize: Number(tpl.detailsFontSize || 9.5), labelColor: tpl.labelColor || '#475569', valueColor: tpl.valueColor || '#0f172a', labelWidth: Number(tpl.labelWidth || 74) } },
        { id: 'h-qr', type: 'qr-code', x: 394, y: isOrganicWave ? 178 : hHeaderH + 22, width: Math.min(94, Number(tpl.qrSize || 80)), height: Math.min(94, Number(tpl.qrSize || 80)), zIndex: 5, visible: true, properties: { background: '#ffffff', color: '#000000' } },
        { id: 'h-sig', type: 'signature', x: 22, y: 234, width: 108, height: 50, zIndex: 4, visible: true, properties: { sigPreset, label: 'AUTHORITY SIG' } },
        ...horizDecor.slice(1)
      ],
      backElements: makeBack(true)
    },
    vertical: {
      width: 320,
      height: 500,
      widthMm: CR80_HEIGHT_MM,
      heightMm: CR80_WIDTH_MM,
      cardStandard: 'CR80_PORTRAIT',
      isAutoSynthesized: true,
      background: { color: bg, headerBg, accent, borderRadius: isOrganicWave ? 14 : 10, borderWidth: 2 },
      elements: [
        vertDecor[0],
        { id: 'v-brand', type: 'agency-brand', x: 14, y: 14, width: 292, height: 56, zIndex: 3, visible: true, properties: { title: headerText, subtitle: subheaderText, logoPreset, logoSize: Number(tpl.logoSize || 38), color: '#ffffff', titleFontSize: Number(tpl.headerFontSize || 13) } },
        { id: 'v-photo', type: 'employee-photo', x: 102, y: isOrganicWave ? 92 : vHeaderH + 12, width: Number(tpl.photoWidth || 110), height: Number(tpl.photoHeight || 132), zIndex: 4, visible: true, properties: { shape: photoShape, borderColor: accent, borderWidth: 2 } },
        { id: 'v-name', type: 'employee-name', x: 18, y: 242, width: 284, height: 28, zIndex: 4, visible: true, properties: { fontSize: Number(tpl.nameFontSize || 16), color: '#0f172a', fontWeight: '800', textAlign: 'center' } },
        { id: 'v-desig', type: 'designation', x: 18, y: 270, width: 284, height: 22, zIndex: 4, visible: true, properties: { fontSize: Number(tpl.designationFontSize || 11), color: accent, fontWeight: '700', textAlign: 'center' } },
        { id: 'v-details', type: 'details-table', x: 20, y: 298, width: 200, height: 120, zIndex: 4, visible: true, properties: { fontSize: Number(tpl.detailsFontSize || 9), labelColor: tpl.labelColor || '#475569', valueColor: tpl.valueColor || '#0f172a', labelWidth: Number(tpl.labelWidth || 68) } },
        { id: 'v-qr', type: 'qr-code', x: 226, y: 314, width: 78, height: 78, zIndex: 5, visible: true, properties: { background: '#ffffff', color: '#000000' } },
        { id: 'v-sig', type: 'signature', x: 22, y: 408, width: 118, height: 42, zIndex: 4, visible: true, properties: { sigPreset, label: 'AUTHORITY SIG' } },
        ...vertDecor.slice(1)
      ],
      backElements: makeBack(false)
    }
  };
}

function normalizeUnifiedTemplate(rawTpl = {}, existingTpl = null) {
  const base = existingTpl ? JSON.parse(JSON.stringify(existingTpl)) : {};
  const tpl = { ...base, ...JSON.parse(JSON.stringify(rawTpl || {})) };

  const rawHoriz = rawTpl && rawTpl.layouts && rawTpl.layouts.horizontal;
  const rawVert = rawTpl && rawTpl.layouts && rawTpl.layouts.vertical;
  const hasExplicitRawUice = Boolean(
    (rawHoriz && Array.isArray(rawHoriz.elements) && rawHoriz.elements.length > 0 && rawHoriz.isAutoSynthesized !== true) ||
    (rawVert && Array.isArray(rawVert.elements) && rawVert.elements.length > 0 && rawVert.isAutoSynthesized !== true)
  );

  tpl.id = String(tpl.id || `tpl-${Date.now()}`).trim();
  tpl.name = String(tpl.name || 'Custom ID Badge').trim();
  tpl.layout = tpl.layout === 'vertical' ? 'vertical' : 'horizontal';
  tpl.font = tpl.font || "'Plus Jakarta Sans', sans-serif";
  tpl.cardTheme = (rawTpl && rawTpl.cardTheme) || (existingTpl && existingTpl.cardTheme) || 'classic';
  tpl.renderMode = (rawTpl && rawTpl.renderMode) || (hasExplicitRawUice ? 'uice' : ((existingTpl && existingTpl.renderMode) || 'classic'));
  tpl.backgroundColor = tpl.backgroundColor || '#ffffff';
  tpl.headerBgColor = tpl.headerBgColor || '#0e3e2b';
  tpl.accentColor = tpl.accentColor || '#009688';
  tpl.defaultValidityYears = Math.max(1, Math.min(10, parseInt(tpl.defaultValidityYears || tpl.validityYears || 3, 10) || 3));
  tpl.isDefault = rawTpl && rawTpl.isDefault !== undefined ? Boolean(rawTpl.isDefault) : Boolean(existingTpl && existingTpl.isDefault);
  tpl.isArchived = rawTpl && rawTpl.isArchived !== undefined ? Boolean(rawTpl.isArchived) : Boolean(existingTpl && existingTpl.isArchived);
  tpl.isVisualTemplate = true;

  const defaults = buildDefaultUnifiedLayouts(tpl);
  tpl.layouts = tpl.layouts || {};
  ['horizontal', 'vertical'].forEach((orient) => {
    const l = tpl.layouts[orient];
    const hasElems = l && Array.isArray(l.elements) && l.elements.length > 0;
    if (!hasElems || (l.isAutoSynthesized === true && tpl.renderMode === 'classic')) {
      const existingBack = l && Array.isArray(l.backElements) && l.backElements.length > 0 ? l.backElements : null;
      tpl.layouts[orient] = {
        ...defaults[orient],
        ...(l || {}),
        background: defaults[orient].background,
        elements: defaults[orient].elements,
        isAutoSynthesized: true,
        backElements: existingBack || defaults[orient].backElements
      };
    } else {
      if (!l.width) l.width = orient === 'vertical' ? 320 : 500;
      if (!l.height) l.height = orient === 'vertical' ? 500 : 320;
      if (!Array.isArray(l.backElements) || l.backElements.length === 0) {
        l.backElements = defaults[orient].backElements;
      }
    }
  });

  const rawOrientLayout = (rawTpl.layouts && rawTpl.layouts[tpl.layout]) || {};
  const prevOrientLayout = (existingTpl && existingTpl.layouts && existingTpl.layouts[tpl.layout]) || {};
  const pxChanged = existingTpl && (
    (rawOrientLayout.width && prevOrientLayout.width && Number(rawOrientLayout.width) !== Number(prevOrientLayout.width)) ||
    (rawOrientLayout.height && prevOrientLayout.height && Number(rawOrientLayout.height) !== Number(prevOrientLayout.height))
  );
  const mmUntouched = existingTpl && (
    (!rawOrientLayout.widthMm || Number(rawOrientLayout.widthMm) === Number(prevOrientLayout.widthMm)) &&
    (!rawOrientLayout.heightMm || Number(rawOrientLayout.heightMm) === Number(prevOrientLayout.heightMm)) &&
    (!rawTpl.widthMm || Number(rawTpl.widthMm) === Number(existingTpl.widthMm)) &&
    (!rawTpl.heightMm || Number(rawTpl.heightMm) === Number(existingTpl.heightMm))
  );
  if (pxChanged && mmUntouched && tpl.layouts[tpl.layout]) {
    delete tpl.widthMm;
    delete tpl.heightMm;
    delete tpl.cardStandard;
    delete tpl.layouts[tpl.layout].widthMm;
    delete tpl.layouts[tpl.layout].heightMm;
    delete tpl.layouts[tpl.layout].cardStandard;
  }

  const dims = resolveTemplateDimensions(tpl, tpl.layout);
  tpl.cardStandard = dims.cardStandard;
  tpl.widthMm = dims.widthMm;
  tpl.heightMm = dims.heightMm;
  if (tpl.layouts[tpl.layout]) {
    tpl.layouts[tpl.layout].widthMm = dims.widthMm;
    tpl.layouts[tpl.layout].heightMm = dims.heightMm;
    tpl.layouts[tpl.layout].cardStandard = dims.cardStandard;
  }

  return tpl;
}

async function compressDataImageUri(dataUri, sharpFn, { maxWidth = 220, maxHeight = 220, thresholdBytes = 32 * 1024 } = {}) {
  if (!sharpFn || !dataUri || typeof dataUri !== 'string') return dataUri;
  if (!dataUri.startsWith('data:image/') || dataUri.startsWith('data:image/svg+xml')) return dataUri;
  if (dataUri.length <= thresholdBytes) return dataUri;

  const match = dataUri.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/);
  if (!match) return dataUri;
  try {
    const inputBuf = Buffer.from(match[2], 'base64');
    const outBuf = await sharpFn(inputBuf)
      .resize(maxWidth, maxHeight, { fit: 'inside', withoutEnlargement: true })
      .png({ palette: true, quality: 75, colours: 128, compressionLevel: 9 })
      .toBuffer();
    const candidate = `data:image/png;base64,${outBuf.toString('base64')}`;
    if (candidate.length < dataUri.length) {
      return candidate;
    }
  } catch (err) {
    console.warn('Template asset compression skipped:', diagnostic(err));
  }
  return dataUri;
}

async function compressTemplateInlineAssets(rawTpl, sharpFn) {
  const cloned = JSON.parse(JSON.stringify(rawTpl || {}));
  const originalBytes = JSON.stringify(cloned).length;
  const cache = new Map();

  const compressCached = async (val, opts) => {
    if (!val || typeof val !== 'string' || !val.startsWith('data:image/')) return val;
    const key = `${opts.maxWidth}x${opts.maxHeight}:${val.length}:${val.slice(0, 64)}`;
    if (cache.has(key)) return cache.get(key);
    const compressed = await compressDataImageUri(val, sharpFn, opts);
    cache.set(key, compressed);
    return compressed;
  };

  if (cloned.logo) {
    cloned.logo = await compressCached(cloned.logo, { maxWidth: 180, maxHeight: 180, thresholdBytes: 32 * 1024 });
  }
  if (cloned.signature) {
    cloned.signature = await compressCached(cloned.signature, { maxWidth: 260, maxHeight: 120, thresholdBytes: 32 * 1024 });
  }
  if (cloned.backgroundImage) {
    cloned.backgroundImage = await compressCached(cloned.backgroundImage, { maxWidth: 900, maxHeight: 900, thresholdBytes: 70 * 1024 });
  }

  if (cloned.layouts && typeof cloned.layouts === 'object') {
    for (const orient of ['horizontal', 'vertical']) {
      const l = cloned.layouts[orient];
      if (!l) continue;
      for (const arrKey of ['elements', 'backElements']) {
        const list = Array.isArray(l[arrKey]) ? l[arrKey] : [];
        for (const el of list) {
          if (!el || !el.properties || typeof el.properties !== 'object') continue;
          for (const propKey of ['customImage', 'logoPreset', 'sigPreset', 'src', 'image', 'preset']) {
            if (typeof el.properties[propKey] === 'string' && el.properties[propKey].startsWith('data:image/')) {
              el.properties[propKey] = await compressCached(el.properties[propKey], { maxWidth: 180, maxHeight: 180, thresholdBytes: 32 * 1024 });
            }
          }
        }
      }
    }
  }

  const compressedBytes = JSON.stringify(cloned).length;
  return {
    template: cloned,
    originalBytes,
    compressedBytes,
    savedBytes: Math.max(0, originalBytes - compressedBytes)
  };
}

function decorateTemplateMetadata(tpl, meta = {}) {
  const out = JSON.parse(JSON.stringify(tpl));
  const dims = resolveTemplateDimensions(out, out.layout);
  out.cardStandard = meta.cardStandard || out.cardStandard || dims.cardStandard;
  out.widthMm = Number(meta.widthMm || out.widthMm || dims.widthMm);
  out.heightMm = Number(meta.heightMm || out.heightMm || dims.heightMm);
  out.isDefault = meta.isDefault !== undefined ? Boolean(meta.isDefault) : Boolean(out.isDefault);
  out.isArchived = meta.isArchived !== undefined ? Boolean(meta.isArchived) : Boolean(out.isArchived);
  if (meta.activeVersionId !== undefined) out.activeVersionId = meta.activeVersionId;
  if (meta.activeVersionNumber !== undefined) out.activeVersionNumber = meta.activeVersionNumber;
  if (meta.versionsCount !== undefined) out.versionsCount = meta.versionsCount;
  if (meta.checksum) out.checksum = meta.checksum;
  return out;
}

async function listTemplates(ctx, { includeArchived = false, officeSeed = null, sharpFn = null, onOfficeReseed = null } = {}) {
  const { usePostgres, pool, readLocalDb, writeLocalDb } = ctx;

  if (usePostgres && pool) {
    const tblCheck = await pool.query(
      "SELECT to_regclass('id_card_templates') IS NOT NULL AS has_unified"
    );
    if (tblCheck.rows[0]?.has_unified) {
      const sql = `
        SELECT
          it.id, it.name, it.description, it.card_standard, it.width_mm, it.height_mm,
          it.orientation, it.default_validity_years, it.is_default, it.is_archived,
          it.active_version_id, it.legacy_data,
          v.version_number AS active_version_number,
          v.unified_schema,
          v.checksum,
          (SELECT COUNT(*)::int FROM id_card_design_versions vc WHERE vc.template_id = it.id) AS versions_count
        FROM id_card_templates it
        LEFT JOIN id_card_design_versions v ON v.id = it.active_version_id
        ${includeArchived ? '' : 'WHERE COALESCE(it.is_archived, FALSE) = FALSE'}
        ORDER BY it.is_default DESC, it.id ASC
      `;
      const res = await pool.query(sql);
      let templates = res.rows.map((r) => {
        const schema = r.unified_schema || r.legacy_data || { id: r.id, name: r.name, layout: r.orientation };
        return decorateTemplateMetadata(normalizeUnifiedTemplate(schema), {
          cardStandard: r.card_standard,
          widthMm: Number(r.width_mm),
          heightMm: Number(r.height_mm),
          isDefault: r.is_default,
          isArchived: r.is_archived,
          activeVersionId: r.active_version_id ? Number(r.active_version_id) : null,
          activeVersionNumber: r.active_version_number ? Number(r.active_version_number) : 1,
          versionsCount: r.versions_count || 1,
          checksum: r.checksum || null
        });
      });

      if (officeSeed && !templates.some((t) => t.id === 'tpl-office' || (t.name && t.name.toLowerCase() === 'office'))) {
        const seeded = await persistTemplateWithVersioning(ctx, { ...officeSeed, id: 'tpl-office' }, { actorEmail: 'system-seed' });
        templates.push(seeded);
        if (typeof onOfficeReseed === 'function') onOfficeReseed();
      }
      return templates;
    }

    const dbRes = await pool.query('SELECT data FROM templates ORDER BY id ASC');
    let templates = dbRes.rows.map((r) => normalizeUnifiedTemplate(r.data));
    if (officeSeed && !templates.some((t) => t.id === 'tpl-office' || (t.name && t.name.toLowerCase() === 'office'))) {
      await pool.query('INSERT INTO templates (id, data) VALUES ($1, $2) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data', ['tpl-office', JSON.stringify(officeSeed)]);
      templates.push(normalizeUnifiedTemplate(officeSeed));
      if (typeof onOfficeReseed === 'function') onOfficeReseed();
    }
    return templates;
  }

  const db = readLocalDb();
  if (!Array.isArray(db.templates)) db.templates = [];
  if (!Array.isArray(db.id_card_templates)) db.id_card_templates = [];
  if (!Array.isArray(db.id_card_design_versions)) db.id_card_design_versions = [];

  let localMutated = false;
  if (officeSeed && !db.templates.some((t) => t.id === 'tpl-office' || (t.name && t.name.toLowerCase() === 'office'))) {
    const seeded = normalizeUnifiedTemplate({ ...officeSeed, id: 'tpl-office' });
    db.templates.push(seeded);
    localMutated = true;
    if (typeof onOfficeReseed === 'function') onOfficeReseed();
  }

  for (let i = 0; i < db.templates.length; i++) {
    let t = db.templates[i];
    if (sharpFn && JSON.stringify(t).length > 120 * 1024) {
      const comp = await compressTemplateInlineAssets(t, sharpFn);
      if (comp.savedBytes > 1024) {
        t = comp.template;
        db.templates[i] = t;
        localMutated = true;
      }
    }
    const normalized = normalizeUnifiedTemplate(t);
    const hasVer = db.id_card_design_versions.some((v) => v.templateId === normalized.id);
    if (!hasVer) {
      const dims = resolveTemplateDimensions(normalized, normalized.layout);
      const nextId = db.id_card_design_versions.reduce((m, v) => Math.max(m, Number(v.id) || 0), 0) + 1;
      db.id_card_design_versions.push({
        id: nextId,
        templateId: normalized.id,
        versionNumber: 1,
        orientation: dims.orientation,
        cardStandard: dims.cardStandard,
        widthMm: dims.widthMm,
        heightMm: dims.heightMm,
        canvasWidthPx: dims.canvasWidthPx,
        canvasHeightPx: dims.canvasHeightPx,
        unifiedSchema: normalized,
        checksum: computeTemplateChecksum(normalized),
        createdBy: 'system-seed',
        createdAt: new Date().toISOString()
      });
      localMutated = true;
    }
  }

  if (localMutated) {
    writeLocalDb(db);
  }

  const hasExplicitDefault = db.templates.some((x) => Boolean(x.isDefault));
  return db.templates
    .filter((t) => includeArchived || !t.isArchived)
    .map((t) => {
      const vers = db.id_card_design_versions.filter((v) => v.templateId === t.id);
      const latest = vers[vers.length - 1] || null;
      return decorateTemplateMetadata(normalizeUnifiedTemplate(t), {
        isDefault: Boolean(t.isDefault || (!hasExplicitDefault && t.id === 'tpl-default')),
        isArchived: Boolean(t.isArchived),
        activeVersionId: latest ? latest.id : null,
        activeVersionNumber: latest ? latest.versionNumber : 1,
        versionsCount: Math.max(1, vers.length),
        checksum: latest ? latest.checksum : computeTemplateChecksum(t)
      });
    })
    .sort((a, b) => {
      const d = (b.isDefault ? 1 : 0) - (a.isDefault ? 1 : 0);
      return d !== 0 ? d : String(a.id || '').localeCompare(String(b.id || ''));
    });
}

async function persistTemplateWithVersioning(ctx, rawTpl, { actorEmail = 'system', sharpFn = null } = {}) {
  const { usePostgres, pool, readLocalDb, writeLocalDb } = ctx;
  const compressed = sharpFn ? await compressTemplateInlineAssets(rawTpl, sharpFn) : { template: rawTpl };

  if (usePostgres && pool) {
    const tblCheck = await pool.query("SELECT to_regclass('id_card_templates') IS NOT NULL AS has_unified");
    let existing = null;
    if (tblCheck.rows[0]?.has_unified) {
      const exRes = await pool.query(
        'SELECT it.legacy_data, it.is_default, it.is_archived, v.unified_schema FROM id_card_templates it LEFT JOIN id_card_design_versions v ON v.id = it.active_version_id WHERE it.id = $1',
        [compressed.template.id || '']
      );
      if (exRes.rows.length > 0) {
        const base = exRes.rows[0].unified_schema || exRes.rows[0].legacy_data;
        existing = base ? { ...base, isDefault: Boolean(exRes.rows[0].is_default), isArchived: Boolean(exRes.rows[0].is_archived) } : null;
      }
    }

    const unified = normalizeUnifiedTemplate(compressed.template, existing);
    const dims = resolveTemplateDimensions(unified, unified.layout);
    const checksum = computeTemplateChecksum(unified);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        'INSERT INTO templates (id, data) VALUES ($1, $2) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data',
        [unified.id, JSON.stringify(unified)]
      );

      let activeVersionId = null;
      let activeVersionNumber = 1;
      let versionsCount = 1;

      if (tblCheck.rows[0]?.has_unified) {
        if (unified.isDefault) {
          await client.query('UPDATE id_card_templates SET is_default = FALSE WHERE id <> $1 AND is_default = TRUE', [unified.id]);
        }
        await client.query(
          `INSERT INTO id_card_templates (
             id, name, description, card_standard, width_mm, height_mm, orientation,
             default_validity_years, is_default, is_archived, legacy_data, updated_at
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NOW())
           ON CONFLICT (id) DO UPDATE SET
             name = EXCLUDED.name,
             description = EXCLUDED.description,
             card_standard = EXCLUDED.card_standard,
             width_mm = EXCLUDED.width_mm,
             height_mm = EXCLUDED.height_mm,
             orientation = EXCLUDED.orientation,
             default_validity_years = EXCLUDED.default_validity_years,
             is_default = COALESCE($9, id_card_templates.is_default),
             is_archived = COALESCE($10, id_card_templates.is_archived),
             legacy_data = EXCLUDED.legacy_data,
             updated_at = NOW()`,
          [
            unified.id,
            unified.name,
            unified.description || '',
            dims.cardStandard,
            dims.widthMm,
            dims.heightMm,
            dims.orientation,
            unified.defaultValidityYears,
            unified.isDefault,
            unified.isArchived,
            JSON.stringify(unified)
          ]
        );

        const latestRes = await client.query(
          'SELECT id, version_number, checksum FROM id_card_design_versions WHERE template_id = $1 ORDER BY version_number DESC LIMIT 1',
          [unified.id]
        );
        const latest = latestRes.rows[0];
        if (!latest || latest.checksum !== checksum) {
          const nextVer = latest ? Number(latest.version_number) + 1 : 1;
          const insVer = await client.query(
            `INSERT INTO id_card_design_versions (
               template_id, version_number, orientation, card_standard, width_mm, height_mm,
               canvas_width_px, canvas_height_px, unified_schema, checksum, created_by
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
             RETURNING id, version_number`,
            [
              unified.id,
              nextVer,
              dims.orientation,
              dims.cardStandard,
              dims.widthMm,
              dims.heightMm,
              dims.canvasWidthPx,
              dims.canvasHeightPx,
              JSON.stringify(unified),
              checksum,
              actorEmail
            ]
          );
          activeVersionId = Number(insVer.rows[0].id);
          activeVersionNumber = Number(insVer.rows[0].version_number);
        } else {
          activeVersionId = Number(latest.id);
          activeVersionNumber = Number(latest.version_number);
        }

        await client.query('UPDATE id_card_templates SET active_version_id = $2 WHERE id = $1', [unified.id, activeVersionId]);
        const cntRes = await client.query('SELECT COUNT(*)::int AS cnt FROM id_card_design_versions WHERE template_id = $1', [unified.id]);
        versionsCount = cntRes.rows[0]?.cnt || activeVersionNumber;
      }

      await client.query('COMMIT');
      return decorateTemplateMetadata(unified, {
        ...dims,
        isDefault: unified.isDefault,
        isArchived: unified.isArchived,
        activeVersionId,
        activeVersionNumber,
        versionsCount,
        checksum
      });
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  // Local JSON persistence
  const db = readLocalDb();
  if (!Array.isArray(db.templates)) db.templates = [];
  if (!Array.isArray(db.id_card_templates)) db.id_card_templates = [];
  if (!Array.isArray(db.id_card_design_versions)) db.id_card_design_versions = [];

  const existing = db.templates.find((t) => t.id === compressed.template.id) || null;
  const unified = normalizeUnifiedTemplate(compressed.template, existing);
  const dims = resolveTemplateDimensions(unified, unified.layout);
  const checksum = computeTemplateChecksum(unified);

  if (unified.isDefault) {
    db.templates.forEach((t) => {
      if (t.id !== unified.id) t.isDefault = false;
    });
  }

  const tplIdx = db.templates.findIndex((t) => t.id === unified.id);
  const versions = db.id_card_design_versions.filter((v) => v.templateId === unified.id);
  const latest = versions[versions.length - 1] || null;
  let activeVersionId;
  let activeVersionNumber;

  if (!latest || latest.checksum !== checksum) {
    const nextNum = latest ? Number(latest.versionNumber) + 1 : 1;
    const nextId = db.id_card_design_versions.reduce((m, v) => Math.max(m, Number(v.id) || 0), 0) + 1;
    const newVer = {
      id: nextId,
      templateId: unified.id,
      versionNumber: nextNum,
      orientation: dims.orientation,
      cardStandard: dims.cardStandard,
      widthMm: dims.widthMm,
      heightMm: dims.heightMm,
      canvasWidthPx: dims.canvasWidthPx,
      canvasHeightPx: dims.canvasHeightPx,
      unifiedSchema: unified,
      checksum,
      createdBy: actorEmail,
      createdAt: new Date().toISOString()
    };
    db.id_card_design_versions.push(newVer);
    activeVersionId = nextId;
    activeVersionNumber = nextNum;
  } else {
    activeVersionId = latest.id;
    activeVersionNumber = latest.versionNumber;
  }

  const totalVers = db.id_card_design_versions.filter((v) => v.templateId === unified.id).length;
  const decorated = decorateTemplateMetadata(unified, {
    ...dims,
    isDefault: unified.isDefault,
    isArchived: unified.isArchived,
    activeVersionId,
    activeVersionNumber,
    versionsCount: totalVers,
    checksum
  });

  if (tplIdx !== -1) db.templates[tplIdx] = decorated;
  else db.templates.push(decorated);

  const metaIdx = db.id_card_templates.findIndex((m) => m.id === unified.id);
  const metaRow = {
    id: unified.id,
    name: unified.name,
    cardStandard: dims.cardStandard,
    widthMm: dims.widthMm,
    heightMm: dims.heightMm,
    orientation: dims.orientation,
    isDefault: unified.isDefault,
    isArchived: unified.isArchived,
    activeVersionId,
    updatedAt: new Date().toISOString()
  };
  if (metaIdx !== -1) db.id_card_templates[metaIdx] = metaRow;
  else db.id_card_templates.push(metaRow);

  writeLocalDb(db);
  return decorated;
}

async function getTemplateVersions(ctx, templateId) {
  const { usePostgres, pool, readLocalDb } = ctx;
  if (usePostgres && pool) {
    const res = await pool.query(
      `SELECT id, template_id, version_number, orientation, card_standard, width_mm, height_mm,
              canvas_width_px, canvas_height_px, checksum, created_by, created_at
       FROM id_card_design_versions
       WHERE template_id = $1
       ORDER BY version_number DESC`,
      [templateId]
    );
    return res.rows.map((r) => ({
      id: Number(r.id),
      templateId: r.template_id,
      versionNumber: Number(r.version_number),
      orientation: r.orientation,
      cardStandard: r.card_standard,
      widthMm: Number(r.width_mm),
      heightMm: Number(r.height_mm),
      canvasWidthPx: Number(r.canvas_width_px),
      canvasHeightPx: Number(r.canvas_height_px),
      checksum: r.checksum,
      createdBy: r.created_by,
      createdAt: r.created_at
    }));
  }

  const db = readLocalDb();
  return (db.id_card_design_versions || [])
    .filter((v) => v.templateId === templateId)
    .sort((a, b) => Number(b.versionNumber) - Number(a.versionNumber))
    .map((v) => ({
      id: v.id,
      templateId: v.templateId,
      versionNumber: v.versionNumber,
      orientation: v.orientation,
      cardStandard: v.cardStandard,
      widthMm: v.widthMm,
      heightMm: v.heightMm,
      canvasWidthPx: v.canvasWidthPx,
      canvasHeightPx: v.canvasHeightPx,
      checksum: v.checksum,
      createdBy: v.createdBy,
      createdAt: v.createdAt
    }));
}

async function getTemplateByVersion(ctx, templateId, versionId = null) {
  const { usePostgres, pool, readLocalDb } = ctx;
  if (usePostgres && pool) {
    if (versionId) {
      const r = await pool.query(
        'SELECT unified_schema, width_mm, height_mm, card_standard, orientation, version_number, id FROM id_card_design_versions WHERE id = $1 AND template_id = $2',
        [versionId, templateId]
      );
      if (r.rows.length > 0) {
        return decorateTemplateMetadata(normalizeUnifiedTemplate(r.rows[0].unified_schema), {
          widthMm: Number(r.rows[0].width_mm),
          heightMm: Number(r.rows[0].height_mm),
          cardStandard: r.rows[0].card_standard,
          activeVersionId: Number(r.rows[0].id),
          activeVersionNumber: Number(r.rows[0].version_number)
        });
      }
      return null;
    }
    const all = await listTemplates(ctx, { includeArchived: true });
    return all.find((t) => t.id === templateId) || null;
  }

  const db = readLocalDb();
  if (versionId) {
    const foundVer = (db.id_card_design_versions || []).find(
      (v) => Number(v.id) === Number(versionId) && v.templateId === templateId
    );
    if (foundVer) {
      return decorateTemplateMetadata(normalizeUnifiedTemplate(foundVer.unifiedSchema), {
        widthMm: foundVer.widthMm,
        heightMm: foundVer.heightMm,
        cardStandard: foundVer.cardStandard,
        activeVersionId: foundVer.id,
        activeVersionNumber: foundVer.versionNumber
      });
    }
    return null;
  }
  const all = await listTemplates(ctx, { includeArchived: true });
  return all.find((t) => t.id === templateId) || null;
}

async function duplicateTemplate(ctx, templateId, { newName = null, actorEmail = 'system', sharpFn = null } = {}) {
  const source = await getTemplateByVersion(ctx, templateId);
  if (!source) return null;
  const clone = JSON.parse(JSON.stringify(source));
  delete clone.activeVersionId;
  delete clone.activeVersionNumber;
  delete clone.versionsCount;
  delete clone.checksum;
  clone.id = `tpl-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  clone.name = (newName && String(newName).trim()) || `${source.name} (Copy)`;
  clone.isDefault = false;
  clone.isArchived = false;
  return persistTemplateWithVersioning(ctx, clone, { actorEmail, sharpFn });
}

async function setDefaultTemplate(ctx, templateId, { actorEmail = 'system' } = {}) {
  const { usePostgres, pool, readLocalDb, writeLocalDb } = ctx;
  const target = await getTemplateByVersion(ctx, templateId);
  if (!target) return null;

  if (usePostgres && pool) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('UPDATE id_card_templates SET is_default = FALSE WHERE is_default = TRUE');
      await client.query(
        'UPDATE id_card_templates SET is_default = TRUE, is_archived = FALSE, updated_at = NOW() WHERE id = $1',
        [templateId]
      );
      await client.query(
        "UPDATE templates SET data = jsonb_set(data, '{isDefault}', 'true'::jsonb, true) WHERE id = $1",
        [templateId]
      );
      await client.query(
        "UPDATE templates SET data = jsonb_set(data, '{isDefault}', 'false'::jsonb, true) WHERE id <> $1",
        [templateId]
      );
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
    return getTemplateByVersion(ctx, templateId);
  }

  const db = readLocalDb();
  (db.templates || []).forEach((t) => {
    t.isDefault = t.id === templateId;
    if (t.id === templateId) t.isArchived = false;
  });
  (db.id_card_templates || []).forEach((m) => {
    m.isDefault = m.id === templateId;
    if (m.id === templateId) m.isArchived = false;
  });
  writeLocalDb(db);
  return (db.templates || []).find((t) => t.id === templateId) || target;
}

async function restoreTemplateVersion(ctx, templateId, versionId, { actorEmail = 'system', sharpFn = null } = {}) {
  const historic = await getTemplateByVersion(ctx, templateId, versionId);
  if (!historic) return null;
  const restoredPayload = JSON.parse(JSON.stringify(historic));
  restoredPayload.id = templateId;
  // Create a new active version or activate this exact design cleanly
  return persistTemplateWithVersioning(ctx, restoredPayload, { actorEmail, sharpFn });
}

async function archiveTemplate(ctx, templateId, { archived = true, actorEmail = 'system' } = {}) {
  const { usePostgres, pool, readLocalDb, writeLocalDb } = ctx;
  const target = await getTemplateByVersion(ctx, templateId);
  if (!target) return null;
  if (archived && target.isDefault) {
    const err = new Error('Cannot archive the active default template. Set another template as default first.');
    err.statusCode = 400;
    throw err;
  }

  if (usePostgres && pool) {
    await pool.query(
      'UPDATE id_card_templates SET is_archived = $2, updated_at = NOW() WHERE id = $1',
      [templateId, Boolean(archived)]
    );
    await pool.query(
      'UPDATE templates SET data = jsonb_set(data, \'{isArchived}\', $2::jsonb, true) WHERE id = $1',
      [templateId, JSON.stringify(Boolean(archived))]
    );
    return getTemplateByVersion(ctx, templateId);
  }

  const db = readLocalDb();
  const t = (db.templates || []).find((row) => row.id === templateId);
  if (t) t.isArchived = Boolean(archived);
  const m = (db.id_card_templates || []).find((row) => row.id === templateId);
  if (m) m.isArchived = Boolean(archived);
  writeLocalDb(db);
  return t || target;
}

async function optimizeOversizedTemplates(ctx, sharpFn) {
  const { usePostgres, pool, readLocalDb } = ctx;
  if (!sharpFn) return { compressedCount: 0, savedBytes: 0 };

  let compressedCount = 0;
  let savedBytes = 0;
  const templates = await listTemplates(ctx, { includeArchived: true });
  for (const tpl of templates) {
    const serializedLen = JSON.stringify(tpl).length;
    if (serializedLen > 120 * 1024) {
      const comp = await compressTemplateInlineAssets(tpl, sharpFn);
      if (comp.savedBytes > 1024) {
        await persistTemplateWithVersioning(ctx, comp.template, { actorEmail: 'system-optimizer' });
        compressedCount++;
        savedBytes += comp.savedBytes;
      }
    }
  }
  return { compressedCount, savedBytes };
}

function isLuxuryMountainBackTemplate(tpl) {
  if (!tpl || typeof tpl !== 'object') return false;
  const id = String(tpl.id || '').trim().toLowerCase();
  const name = String(tpl.name || '').trim().toLowerCase();
  return id === 'tpl-office' || id === 'tpl-default' ||
    name === 'office' || name.includes('standard luxury');
}

function isExecutiveNavyBackTemplate(tpl) {
  if (!tpl || typeof tpl !== 'object') return false;
  if (isLuxuryMountainBackTemplate(tpl)) return false;
  const theme = String(tpl.cardTheme || '').trim().toLowerCase();
  const id = String(tpl.id || '').trim().toLowerCase();
  const name = String(tpl.name || '').trim().toLowerCase();
  if (theme === 'executive-navy') return true;
  if (!theme || theme === 'classic') {
    return id === 'tpl-executive-navy' || name.includes('executive navy');
  }
  return false;
}

module.exports = {
  CR80_WIDTH_MM,
  CR80_HEIGHT_MM,
  MM_TO_PT,
  mmToPt,
  computeTemplateChecksum,
  resolveTemplateDimensions,
  isLuxuryMountainBackTemplate,
  isExecutiveNavyBackTemplate,
  buildDefaultUnifiedLayouts,
  normalizeUnifiedTemplate,
  compressDataImageUri,
  compressTemplateInlineAssets,
  listTemplates,
  persistTemplateWithVersioning,
  getTemplateVersions,
  getTemplateByVersion,
  duplicateTemplate,
  setDefaultTemplate,
  restoreTemplateVersion,
  archiveTemplate,
  optimizeOversizedTemplates
};
