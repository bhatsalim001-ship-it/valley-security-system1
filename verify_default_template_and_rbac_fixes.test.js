/**
 * Regression Test: Default & Classic ID Card Template Preservation + RBAC/403 Fixes
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const vm = require('vm');
const templatesLib = require('./lib/templates');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`  [FAIL] ${name}: ${err.message}`);
    failed++;
  }
}

console.log('======================================================');
console.log('VERIFYING DEFAULT TEMPLATE RESTORATION & 403 RBAC FIXES');
console.log('======================================================\n');

// 1. lib/templates.js normalization & synthesized layout tests
test('normalizeUnifiedTemplate preserves Classic tpl-default without organic-wave contamination', () => {
  const tpl = templatesLib.normalizeUnifiedTemplate({
    id: 'tpl-default',
    name: 'Standard Luxury Security Badge',
    layout: 'horizontal',
    headerBgColor: '#cc0f0f',
    accentColor: '#000000',
    qrSize: 121,
    photoWidth: 111,
    photoHeight: 139,
    isDefault: true
  });

  assert.strictEqual(tpl.cardTheme, 'classic');
  assert.strictEqual(tpl.renderMode, 'classic');
  assert.strictEqual(tpl.isDefault, true);
  assert.strictEqual(tpl.layouts.horizontal.isAutoSynthesized, true);
  assert.strictEqual(tpl.layouts.vertical.isAutoSynthesized, true);
  assert(tpl.layouts.horizontal.elements.length >= 6);
  assert(tpl.layouts.horizontal.backElements.length >= 4);
  assert(!tpl.layouts.horizontal.elements.some((e) => e.type === 'svg-wave-top'), 'Classic template must not receive svg-wave-top');
  assert(tpl.layouts.horizontal.elements.some((e) => e.id === 'h-header-bar' && e.properties.fill === '#cc0f0f'));
});

test('normalizeUnifiedTemplate preserves GUARDS creative-social theme as classic renderMode', () => {
  const guards = templatesLib.normalizeUnifiedTemplate({
    id: 'tpl-1781781482530',
    name: 'GUARDS',
    layout: 'horizontal',
    cardTheme: 'creative-social',
    headerBgColor: '#ff0000',
    accentColor: 'hsl(63, 37%, 0%)',
    qrSize: 96,
    photoWidth: 95,
    photoHeight: 165
  });

  assert.strictEqual(guards.cardTheme, 'creative-social');
  assert.strictEqual(guards.renderMode, 'classic');
  assert.strictEqual(guards.layouts.horizontal.isAutoSynthesized, true);
  assert(!guards.layouts.horizontal.elements.some((e) => e.type === 'svg-wave-top'));
});

test('normalizeUnifiedTemplate treats user-authored UICE elements as renderMode uice', () => {
  const customUice = templatesLib.normalizeUnifiedTemplate({
    id: 'tpl-uice-custom',
    name: 'Custom Studio Badge',
    layout: 'horizontal',
    cardTheme: 'organic-wave',
    layouts: {
      horizontal: {
        width: 500,
        height: 320,
        elements: [
          { id: 'n1', type: 'svg-wave-top', x: 0, y: 0, width: 500, height: 96, zIndex: 1, visible: true, properties: { headerBgColor: '#0e3e2b' } }
        ],
        backElements: []
      }
    }
  });

  assert.strictEqual(customUice.renderMode, 'uice');
  assert.notStrictEqual(customUice.layouts.horizontal.isAutoSynthesized, true);
});

// 2. public/app.js Classic vs UICE generateIdCardHtml routing
const appJs = fs.readFileSync(path.join(__dirname, 'public', 'app.js'), 'utf8');

function extractFunc(source, startSig, nextSig) {
  const start = source.indexOf(startSig);
  const end = source.indexOf(nextSig, start);
  assert(start !== -1 && end !== -1, `Could not locate ${startSig}`);
  return source.slice(start, end);
}

const generateFnSrc = extractFunc(appJs, 'function generateIdCardHtml(', 'function adjustCardTextSizes(');
const sandbox = {
  window: { location: { hostname: 'localhost', host: 'localhost:3000', protocol: 'http:' } },
  document: { getElementById: () => null },
  VSA_STATE: { lanIp: '192.168.1.1', activeFieldOrder: ['empid', 'father', 'department', 'blood', 'validity', 'address', 'phone', 'email'] },
  DEFAULT_FIELD_ORDER: ['empid', 'father', 'department', 'blood', 'validity', 'address', 'phone', 'email'],
  ensureFontLoaded: () => {},
  toTitleCase: (s) => String(s || '').replace(/\w\S*/g, (t) => t[0].toUpperCase() + t.slice(1).toLowerCase()),
  getVsaDefaultLogo: () => 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
  getVsaDefaultSig: () => 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
  getProcessedSignature: () => 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
  syncVisualPropertiesToRoot: (t) => { t.__syncedCalled = true; },
  generateUiceCardHtml: (emp, layout, tpl, y, d, side) => `<div class="uice-mock" data-side="${side}" data-tpl="${tpl.id}">UICE</div>`
};
vm.runInNewContext(generateFnSrc, sandbox);

const mockEmp = {
  id: 'VSA-1453',
  name: 'MEHWISH YOUSUF',
  designation: 'GUARD',
  department: 'HEALTH',
  fatherName: 'MOHAMMAD YOUSUF',
  bloodGroup: 'A+',
  mobile: '9906000001',
  currentAddress: 'Srinagar',
  email: 'mehwish@example.com'
};

test('generateIdCardHtml renders normalized tpl-default via Classic Horizontal fallback (red header, black border, 121px QR)', () => {
  const defaultTpl = templatesLib.normalizeUnifiedTemplate({
    id: 'tpl-default',
    name: 'Standard Luxury Security Badge',
    layout: 'horizontal',
    headerBgColor: '#cc0f0f',
    accentColor: '#000000',
    qrSize: 121,
    photoWidth: 111,
    photoHeight: 139,
    fields: { photo: true, name: true, designation: true, department: true, empid: true, father: true, phone: true, email: true, blood: true, address: true, signature: true, qrcode: true, barcode: true, validity: true }
  });

  const html = sandbox.generateIdCardHtml(mockEmp, defaultTpl, 3, null, 'front');
  assert(!defaultTpl.__syncedCalled, 'syncVisualPropertiesToRoot must not overwrite Classic template properties');
  assert(!html.includes('uice-mock'), 'tpl-default front must NOT use UICE mock renderer');
  assert(!html.includes('theme-organic-wave'), 'tpl-default must NOT render organic-wave');
  assert(html.includes('id-card-horizontal visual-id-card-render'));
  assert(html.includes('#cc0f0f'), 'Classic red header missing');
  assert(html.includes('#000000'), 'Classic black accent/border missing');
  assert(html.includes('width: 121px; height: 121px;') && html.includes('data-qr-size="115"'), 'Classic QR size 121px container / 115px canvas missing');
});

test('generateIdCardHtml renders normalized GUARDS via Classic creative-social theme', () => {
  const guardsTpl = templatesLib.normalizeUnifiedTemplate({
    id: 'tpl-1781781482530',
    name: 'GUARDS',
    layout: 'horizontal',
    cardTheme: 'creative-social',
    headerBgColor: '#ff0000',
    accentColor: '#000000',
    qrSize: 96,
    photoWidth: 95,
    photoHeight: 165,
    fields: { photo: true, name: true, designation: true, department: true, empid: true, father: true, phone: true, email: true, blood: true, address: true, signature: true, qrcode: true, barcode: true, validity: true }
  });

  const html = sandbox.generateIdCardHtml(mockEmp, guardsTpl, 3, null, 'front');
  assert(html.includes('theme-creative-social'), 'GUARDS must render theme-creative-social');
  assert(html.includes('#ff0000'), 'GUARDS header must stay #ff0000');
  assert(!html.includes('theme-organic-wave'), 'GUARDS must NOT fall back to organic-wave');
});

test('generateIdCardHtml supports Classic front + UICE back in duplex mode, and delegates genuine UICE templates', () => {
  const classicTpl = templatesLib.normalizeUnifiedTemplate({ id: 'tpl-default', name: 'Standard Luxury Security Badge', layout: 'horizontal' });
  const duplexHtml = sandbox.generateIdCardHtml(mockEmp, classicTpl, 3, null, 'duplex');
  assert(duplexHtml.includes('uice-duplex-wrapper'), 'Duplex should use duplex wrapper');
  assert(duplexHtml.includes('id-card-horizontal visual-id-card-render'), 'Duplex front should render Classic front');
  assert(duplexHtml.includes('data-side="back"'), 'Duplex reverse should render UICE back');

  const uiceTpl = templatesLib.normalizeUnifiedTemplate({
    id: 'tpl-uice',
    name: 'UICE Card',
    layout: 'horizontal',
    layouts: {
      horizontal: {
        width: 500,
        height: 320,
        elements: [{ id: 'x1', type: 'agency-brand', x: 0, y: 0, width: 100, height: 40, visible: true, properties: {} }],
        backElements: []
      }
    }
  });
  const uiceHtml = sandbox.generateIdCardHtml(mockEmp, uiceTpl, 3, null, 'front');
  assert(uiceHtml.includes('class="uice-mock" data-side="front"'), 'Custom UICE template must use generateUiceCardHtml');
});

// 3. Static checks for 403 / RBAC & default saveTemplate fixes
const serverJs = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
const indexHtml = fs.readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8');

test('public/app.js protects Standard Luxury Security Badge on save & guards Gemini inspect behind ai:use', () => {
  assert(appJs.includes("'standard luxury security badge'"), 'saveTemplate missing Standard Luxury Security Badge name guard');
  assert(appJs.includes("window.vsaInspectGeminiConfig = inspectServerGeminiConfig"), 'Missing vsaInspectGeminiConfig helper');
  assert(appJs.includes("hasClientPerm('ai:use') && typeof window.vsaInspectGeminiConfig === 'function'"), 'Missing ai:use guard before Gemini config fetch');
  assert(appJs.includes("toggleElPerm('btn-tpl-save', 'templates:write')"), 'Missing UI RBAC guard for template save');
  assert(appJs.includes("toggleElPerm('btn-add-employee', 'employees:create')"), 'Add Employee button must check employees:create permission');
  assert(indexHtml.includes('id="btn-add-employee"') && indexHtml.includes('class="btn btn-primary" id="btn-add-employee"'), 'Add Employee button must share btn-primary styling with Search');
  assert(indexHtml.includes('id="reg-custom-emp-id"'), 'Registration form must expose optional Employee ID input');
});

test('server.js uses an explicit production origin and requires a registered staff account', () => {
  assert(serverJs.includes('if (production) return trustedProdOrigins.has(origin);'));
  assert(!serverJs.includes("req.headers['x-forwarded-host']"), 'No untrusted forwarded host for cookie origin validation');
  assert(serverJs.includes('if (!dbUserRow || !dbUserRow.data?.role)') && !serverJs.includes('ownerEmail'));
});

test('public/index.html requires deliberate RBAC role choice when creating staff users', () => {
  assert(indexHtml.includes('id="rbac-new-role" class="settings-field-input" required'), 'rbac-new-role must require deliberate role selection');
  assert(indexHtml.includes('VIEWER (Read-Only)'), 'VIEWER option should clearly indicate Read-Only');
});

test('Gemini API key inputs block password autofill and server ignores autofilled non-key headers', () => {
  assert(indexHtml.includes('id="tpl-gemini-api-key" name="vsa_tpl_gemini_token"'), 'Card Studio Gemini input should have unique non-login name');
  assert(indexHtml.includes('id="settings-gemini-api-key" name="vsa_settings_gemini_token"'), 'Settings Gemini input should have unique non-login name');
  assert(indexHtml.includes('autocomplete="new-password" data-lpignore="true"'), 'Gemini inputs should disable password manager autofill');
  const helperSlice = serverJs.slice(
    serverJs.indexOf('function sanitizeGeminiApiKey('),
    serverJs.indexOf('/**\n * Shared Gemini Model Invocation')
  );
  const gSandbox = {};
  vm.runInNewContext(helperSlice, gSandbox);
  assert.strictEqual(gSandbox.sanitizeGeminiApiKey('  "AQ.Ab8TestToken_1234567890"  '), 'AQ.Ab8TestToken_1234567890');
  assert.strictEqual(gSandbox.isPlausibleGeminiApiKey('AIzaSyD-ExampleValidKey12345678'), true);
  assert.strictEqual(gSandbox.isPlausibleGeminiApiKey('AQ.Ab8RN6ExampleAuthKey12345678'), true);
  assert.strictEqual(gSandbox.isPlausibleGeminiApiKey('MyAutofilledSitePassword123!'), false);
  assert.strictEqual(gSandbox.isPlausibleGeminiApiKey('AQ.Ab8...1234'), false);
});

test('Classic Template Studio controls apply across creative-social, wave, tech, pill, and classic (0px spacing/padding, 77% labelWidth, bg, headerHeight, photoTopOffset)', () => {
  const themesAndOrients = [
    ['creative-social', 'horizontal'],
    ['creative-social', 'vertical'],
    ['organic-wave', 'horizontal'],
    ['organic-wave', 'vertical'],
    ['geometric-tech', 'horizontal'],
    ['geometric-tech', 'vertical'],
    ['modern-pill', 'horizontal'],
    ['modern-pill', 'vertical'],
    ['classic', 'horizontal'],
    ['classic', 'vertical'],
  ];

  for (const [cardTheme, layout] of themesAndOrients) {
    const editedTpl = {
      id: 'tpl-edit-test',
      name: 'Edited Layout',
      layout,
      cardTheme,
      renderMode: 'classic',
      font: "'Inter', sans-serif",
      backgroundColor: '#cbeafe',
      headerBgColor: '#ff0000',
      accentColor: 'hsl(51, 51%, 0%)',
      logoSize: 85,
      headerHeight: 96,
      headerFontSize: 11,
      photoWidth: 141,
      photoHeight: 121,
      photoTopOffset: 6,
      qrSize: 150,
      detailsFontSize: 12,
      nameFontSize: 16,
      designationFontSize: 13,
      labelColor: '#555555',
      valueColor: '#111111',
      rowPadding: 0,
      labelWidth: 77,
      labelValueSpacing: 0,
      fields: { photo: true, name: true, designation: true, department: true, empid: true, father: true, phone: true, blood: true, address: true, signature: true, qrcode: true, barcode: true, validity: true }
    };
    const html = sandbox.generateIdCardHtml(mockEmp, editedTpl, 3, '2026-12-14', 'front');
    assert(html.includes('background-color: #cbeafe;'), `${cardTheme}/${layout} must apply custom backgroundColor without trailing white/cream override`);
    assert(!html.includes('background: #fffbf5;') && !html.includes('background: #ffffff; color:'), `${cardTheme}/${layout} must not override bgStyle`);
    assert(html.includes('width: 77%;'), `${cardTheme}/${layout} labelWidth 77 must render as 77% (not 77px)`);
    assert(html.includes('padding-left: 0px;'), `${cardTheme}/${layout} labelValueSpacing 0 must render as 0px (not 10px)`);
    assert(html.includes('padding: 0px 0;'), `${cardTheme}/${layout} rowPadding 0 must render as 0px`);
    assert(html.includes('margin-top: 6px;'), `${cardTheme}/${layout} photoTopOffset 6 must render margin-top: 6px`);
    if (cardTheme === 'creative-social' || cardTheme === 'classic' || (cardTheme === 'geometric-tech')) {
      assert(html.includes('height: 96px;'), `${cardTheme}/${layout} header must honor headerHeight: 96px`);
    }
  }
});

(async () => {
  try {
    let memDb = {
      templates: [
        { id: 'tpl-default', name: 'Standard Luxury Security Badge', layout: 'horizontal', isDefault: true },
        { id: 'tpl-1781781482530', name: 'GUARDS', layout: 'horizontal', cardTheme: 'creative-social', isDefault: false }
      ],
      id_card_templates: [],
      id_card_design_versions: []
    };
    const ctx = {
      usePostgres: false,
      pool: null,
      readLocalDb: () => JSON.parse(JSON.stringify(memDb)),
      writeLocalDb: (next) => { memDb = JSON.parse(JSON.stringify(next)); }
    };
    await templatesLib.setDefaultTemplate(ctx, 'tpl-1781781482530', { actorEmail: 'admin@test' });
    let list = await templatesLib.listTemplates(ctx, { includeArchived: false });
    assert.strictEqual(list[0].id, 'tpl-1781781482530', 'GUARDS must sort first as active default');
    assert.strictEqual(list[0].isDefault, true, 'GUARDS must report isDefault=true');
    assert.strictEqual(list.find(t => t.id === 'tpl-default').isDefault, false, 'tpl-default must report isDefault=false when another template is default');

    await templatesLib.persistTemplateWithVersioning(ctx, {
      id: 'tpl-1781781482530',
      name: 'GUARDS',
      layout: 'horizontal',
      cardTheme: 'creative-social',
      backgroundColor: '#f8fafc'
    }, { actorEmail: 'admin@test' });
    list = await templatesLib.listTemplates(ctx, { includeArchived: false });
    assert.strictEqual(list[0].id, 'tpl-1781781482530', 'GUARDS must stay first after editing without passing isDefault');
    assert.strictEqual(list[0].isDefault, true, 'Saving edits without isDefault must preserve isDefault=true');

    const appJsSrc = fs.readFileSync(path.join(__dirname, 'public', 'app.js'), 'utf8');
    assert(appJsSrc.includes('const isDefault = Boolean(t.isDefault || (!hasExplicitDefault && t.id === \'tpl-default\'));'), 'renderTemplatesList must respect t.isDefault');
    assert(appJsSrc.includes('activeTplObj.isDefault = Boolean(existing.isDefault);'), 'getActiveTemplateFromForm must preserve isDefault');

    console.log('  [PASS] Active non-tpl-default (GUARDS) sorts first, updates UI flags, and preserves isDefault across saves');
    passed++;

    const cardPdfRenderer = require('./services/cardPdfRenderer');
    assert.strictEqual(templatesLib.isLuxuryMountainBackTemplate({ id: 'tpl-office', name: 'office' }), true);
    assert.strictEqual(templatesLib.isLuxuryMountainBackTemplate({ id: 'tpl-default', name: 'Standard Luxury Security Badge' }), true);
    assert.strictEqual(templatesLib.isLuxuryMountainBackTemplate({ id: 'tpl-1781781482530', name: 'GUARDS' }), false);
    assert.strictEqual(templatesLib.isLuxuryMountainBackTemplate({ id: 'tpl-custom', name: 'Custom Badge' }), false);

    const empBack = { id: 'VSA-1039', name: 'Example Person', bloodGroup: 'O+', cardIssueDate: '2025-06-01', cardValidity: 1 };
    const offPdf = await cardPdfRenderer.renderEmployeeCardPdf({ employee: empBack, template: { id: 'tpl-office', name: 'office', layout: 'horizontal' }, side: 'back', validityYears: 1, issueDate: '2025-06-01' });
    const stdPdf = await cardPdfRenderer.renderEmployeeCardPdf({ employee: empBack, template: { id: 'tpl-default', name: 'Standard Luxury Security Badge', layout: 'horizontal' }, side: 'back', validityYears: 3, issueDate: '2025-06-01' });
    const grdPdf = await cardPdfRenderer.renderEmployeeCardPdf({ employee: empBack, template: { id: 'tpl-1781781482530', name: 'GUARDS', layout: 'horizontal' }, side: 'back', validityYears: 3, issueDate: '2025-06-01' });
    assert.strictEqual(offPdf.renderedFaces[0].elementBoxes[0].type, 'luxury-mountain-back');
    assert.strictEqual(stdPdf.renderedFaces[0].elementBoxes[0].type, 'luxury-mountain-back');
    assert.notStrictEqual(grdPdf.renderedFaces[0].elementBoxes[0].type, 'luxury-mountain-back');
    assert(appJsSrc.includes("isLuxuryMountainBackTemplate(template)") && appJsSrc.includes('/img/kashmir-mountains-back.png') && appJsSrc.includes('7889311608') && appJsSrc.includes('www.valleysecurityserviceagency.in'), 'public/app.js must wire luxury mountain back assets and official contact details');

    console.log('  [PASS] Luxury mountain back renders strictly for office and Standard Luxury (PDF & browser), leaving GUARDS unchanged');
    passed++;
  } catch (err) {
    console.error(`  [FAIL] Post-sync / luxury back regression: ${err.message}`);
    failed++;
  }
  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
})();

