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
  const hHeaderH = Math.max(44, Math.min(96, parseInt(tpl.headerHeight || 72, 10) || 72));
  const vHeaderH = Math.max(54, Math.min(116, parseInt(tpl.headerHeight || 82, 10) || 82));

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
    console.warn('Template asset compression skipped:', err.message);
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

module.exports = {
  CR80_WIDTH_MM,
  CR80_HEIGHT_MM,
  MM_TO_PT,
  mmToPt,
  computeTemplateChecksum,
  resolveTemplateDimensions,
  isLuxuryMountainBackTemplate,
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
