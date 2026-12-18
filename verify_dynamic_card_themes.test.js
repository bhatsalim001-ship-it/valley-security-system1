/**
 * Verification Test: Dynamic Card Themes, Photo Shapes, Name Styles, and Barcode Positions
 * Tests the multi-theme ID card renderer, contrast safety, VSA detail preservation, and AI layout designer integration.
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

console.log('======================================================');
console.log('VERIFYING DYNAMIC MULTI-THEME CARD RENDERER & AI DESIGNER');
console.log('======================================================\n');

let passCount = 0;
let failCount = 0;

function it(desc, fn) {
    try {
        fn();
        console.log(`  [PASS] ${desc}`);
        passCount++;
    } catch (err) {
        console.error(`  [FAIL] ${desc}: ${err.message}`);
        failCount++;
    }
}

// 1. Static File Verification
console.log('=== 1. TEMPLATE STUDIO CONTROLS (INDEX.HTML) ===');
const indexHtml = fs.readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8');

it('index.html contains tpl-card-theme select with all 5 themes', () => {
    assert(indexHtml.includes('id="tpl-card-theme"'), 'Missing #tpl-card-theme');
    assert(indexHtml.includes('value="classic"'), 'Missing classic theme option');
    assert(indexHtml.includes('value="organic-wave"'), 'Missing organic-wave theme option');
    assert(indexHtml.includes('value="geometric-tech"'), 'Missing geometric-tech theme option');
    assert(indexHtml.includes('value="modern-pill"'), 'Missing modern-pill theme option');
    assert(indexHtml.includes('value="creative-social"'), 'Missing creative-social theme option');
});

it('index.html contains tpl-photo-shape select with standard, circle, squircle', () => {
    assert(indexHtml.includes('id="tpl-photo-shape"'), 'Missing #tpl-photo-shape');
    assert(indexHtml.includes('value="standard"'), 'Missing standard photo shape');
    assert(indexHtml.includes('value="circle"'), 'Missing circle photo shape');
    assert(indexHtml.includes('value="squircle"'), 'Missing squircle photo shape');
});

it('index.html contains tpl-name-style select with clean, banner, boxed', () => {
    assert(indexHtml.includes('id="tpl-name-style"'), 'Missing #tpl-name-style');
    assert(indexHtml.includes('value="clean"'), 'Missing clean name style');
    assert(indexHtml.includes('value="banner"'), 'Missing banner name style');
    assert(indexHtml.includes('value="boxed"'), 'Missing boxed name style');
});

it('index.html contains tpl-barcode-pos select with bottom-right, bottom-left, bottom-center', () => {
    assert(indexHtml.includes('id="tpl-barcode-pos"'), 'Missing #tpl-barcode-pos');
    assert(indexHtml.includes('value="bottom-right"'), 'Missing bottom-right position');
    assert(indexHtml.includes('value="bottom-left"'), 'Missing bottom-left position');
    assert(indexHtml.includes('value="bottom-center"'), 'Missing bottom-center position');
});

// 2. Server.js AI System Prompt Verification
console.log('\n=== 2. AI TEMPLATE DESIGNER PROMPT (SERVER.JS) ===');
const serverJs = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');

it('server.js system prompt contains cardTheme schema and values', () => {
    assert(serverJs.includes('"cardTheme": "organic-wave" or "geometric-tech" or "modern-pill" or "creative-social" or "classic"'));
});

it('server.js system prompt contains photoShape, nameStyle, barcodePosition schema', () => {
    assert(serverJs.includes('"photoShape": "circle" or "squircle" or "standard"'));
    assert(serverJs.includes('"nameStyle": "clean" or "banner" or "boxed"'));
    assert(serverJs.includes('"barcodePosition": "bottom-right" or "bottom-left" or "bottom-center"'));
});

it('server.js system prompt enforces contrast discipline', () => {
    assert(serverJs.includes('CRITICAL DESIGN ARCHETYPES & CONTRAST RULES'));
    assert(serverJs.includes('High contrast is mandatory'));
    assert(serverJs.includes('The main card body backgroundColor MUST BE light/clean'));
});

// 3. App.js Form Binding Verification
console.log('\n=== 3. APP.JS FORM BINDINGS & STATE SYNC ===');
const appJs = fs.readFileSync(path.join(__dirname, 'public', 'app.js'), 'utf8');

it('getActiveTemplateFromForm reads theme, photo shape, name style, barcode pos', () => {
    assert(appJs.includes("const cardTheme = document.getElementById('tpl-card-theme') ? document.getElementById('tpl-card-theme').value : 'classic';"));
    assert(appJs.includes("const photoShape = document.getElementById('tpl-photo-shape') ? document.getElementById('tpl-photo-shape').value : 'standard';"));
    assert(appJs.includes("const nameStyle = document.getElementById('tpl-name-style') ? document.getElementById('tpl-name-style').value : 'clean';"));
    assert(appJs.includes("const barcodePosition = document.getElementById('tpl-barcode-pos') ? document.getElementById('tpl-barcode-pos').value : 'bottom-right';"));
});

it('loadTemplateInStudio populates theme, photo shape, name style, barcode pos', () => {
    assert(appJs.includes("document.getElementById('tpl-card-theme').value = tpl.cardTheme || 'classic';"));
    assert(appJs.includes("document.getElementById('tpl-photo-shape').value = tpl.photoShape || 'standard';"));
    assert(appJs.includes("document.getElementById('tpl-name-style').value = tpl.nameStyle || 'clean';"));
    assert(appJs.includes("document.getElementById('tpl-barcode-pos').value = tpl.barcodePosition || 'bottom-right';"));
});

it('resetTemplateForm resets theme fields to default', () => {
    assert(appJs.includes("document.getElementById('tpl-card-theme').value = 'classic';"));
    assert(appJs.includes("document.getElementById('tpl-photo-shape').value = 'standard';"));
    assert(appJs.includes("document.getElementById('tpl-name-style').value = 'clean';"));
    assert(appJs.includes("document.getElementById('tpl-barcode-pos').value = 'bottom-right';"));
});

it('selects array includes theme dropdowns for instant live preview updates', () => {
    assert(appJs.includes("'tpl-card-theme'"));
    assert(appJs.includes("'tpl-photo-shape'"));
    assert(appJs.includes("'tpl-name-style'"));
    assert(appJs.includes("'tpl-barcode-pos'"));
});

it('AI generator handler populates all 4 theme fields from Gemini response', () => {
    assert(appJs.includes("if (data.cardTheme && document.getElementById('tpl-card-theme'))"));
    assert(appJs.includes("if (data.photoShape && document.getElementById('tpl-photo-shape'))"));
    assert(appJs.includes("if (data.nameStyle && document.getElementById('tpl-name-style'))"));
    assert(appJs.includes("if (data.barcodePosition && document.getElementById('tpl-barcode-pos'))"));
});

// 4. Functional Execution of generateIdCardHtml
console.log('\n=== 4. FUNCTIONAL EXECUTION OF GENERATEIDCARDHTML ===');

// Create mock browser context for Node execution of generateIdCardHtml
global.window = {
    location: {
        hostname: 'localhost',
        host: 'localhost:3000',
        protocol: 'http:'
    }
};
global.VSA_STATE = {
    lanIp: '192.168.1.100',
    activeFieldOrder: ['empid', 'father', 'department', 'blood', 'validity', 'address', 'phone', 'email']
};
global.DEFAULT_FIELD_ORDER = ['empid', 'father', 'department', 'blood', 'validity', 'address', 'phone', 'email'];
global.ensureFontLoaded = () => {};
global.toTitleCase = (str) => str.replace(/\w\S*/g, (txt) => txt.charAt(0).toUpperCase() + txt.substr(1).toLowerCase());
global.getVsaDefaultLogo = () => 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=';
global.getVsaDefaultSig = () => 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=';
global.getProcessedSignature = () => 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=';

// Extract generateIdCardHtml function source from app.js using regex or eval
const startFnIdx = appJs.indexOf('function generateIdCardHtml(');
const endFnIdx = appJs.indexOf('function adjustCardTextSizes(');
assert(startFnIdx !== -1 && endFnIdx !== -1, 'Could not locate generateIdCardHtml boundary');

const fnSource = appJs.substring(startFnIdx, endFnIdx);
eval(fnSource); // Defines global generateIdCardHtml

const mockEmp = {
    id: 'VSA-1001',
    name: 'MOHAMMAD SALIM',
    designation: 'SECURITY SUPERVISOR',
    department: 'Main Gate Security',
    fatherName: 'GHULAM MOHAMMAD',
    mobile: '9876543210',
    bloodGroup: 'O+',
    currentAddress: 'Shaheed Gunj Srinagar',
    email: 'salim@valleysecurity.in',
    documents: { photo: '' },
    secureToken: 'token-abc-123'
};

const baseTemplate = {
    headerText: 'VALLEY SECURITY AGENCY',
    subheaderText: 'SHAHIDGUNJ SRINAGAR',
    font: "'Plus Jakarta Sans', sans-serif",
    headerBgColor: '#046a52',
    backgroundColor: '#ffffff',
    accentColor: '#dfba5f',
    logoSize: 50,
    headerHeight: 90,
    headerFontSize: 14,
    photoWidth: 85,
    photoHeight: 105,
    qrSize: 70,
    detailsFontSize: 8,
    nameFontSize: 14,
    designationFontSize: 10,
    fields: {
        photo: true, name: true, designation: true, department: true, empid: true,
        father: true, phone: true, email: true, blood: true, address: true, signature: true,
        qrcode: true, barcode: true, validity: true
    }
};

it('executes generateIdCardHtml for Horizontal Organic Wave with all VSA details', () => {
    const tpl = { ...baseTemplate, layout: 'horizontal', cardTheme: 'organic-wave', photoShape: 'circle', barcodePosition: 'bottom-left' };
    const html = generateIdCardHtml(mockEmp, tpl);
    assert(html.includes('theme-organic-wave'), 'Missing theme-organic-wave class');
    assert(html.includes('id-card-horizontal'), 'Missing id-card-horizontal class');
    assert(html.includes('VALLEY SECURITY AGENCY'), 'Missing agency title');
    assert(html.includes('SHAHIDGUNJ SRINAGAR'), 'Missing agency subheader');
    assert(html.includes('Mohammad Salim'), 'Missing employee name');
    assert(html.includes('Security Supervisor'), 'Missing designation');
    assert(html.includes('VSA-1001'), 'Missing employee ID');
    assert(html.includes('Main Gate Security'), 'Missing department');
    assert(html.includes('Ghulam Mohammad'), 'Missing father name');
    assert(html.includes('O+'), 'Missing blood group');
    assert(html.includes('9876543210'), 'Missing mobile');
    assert(html.includes('qr-canvas-rendered'), 'Missing QR canvas');
    assert(html.includes('barcode-canvas-rendered'), 'Missing barcode canvas');
    assert(html.includes('Authority Sig'), 'Missing signature label');
    assert(html.includes('border-radius: 50%'), 'Photo should have circle 50% radius');
});

it('executes generateIdCardHtml for Vertical Organic Wave with circular photo overlapping wave', () => {
    const tpl = { ...baseTemplate, layout: 'vertical', cardTheme: 'organic-wave', photoShape: 'circle', barcodePosition: 'bottom-center' };
    const html = generateIdCardHtml(mockEmp, tpl);
    assert(html.includes('theme-organic-wave'), 'Missing theme-organic-wave class');
    assert(html.includes('id-card-portrait'), 'Missing id-card-portrait class');
    assert(html.includes('border-radius: 50%'), 'Circular photo missing border-radius: 50%');
    assert(html.includes('qr-canvas-rendered'), 'Missing QR canvas');
    assert(html.includes('barcode-canvas-rendered'), 'Missing barcode canvas');
});

it('executes generateIdCardHtml for Vertical Geometric Tech with chevron and name banner', () => {
    const tpl = { ...baseTemplate, layout: 'vertical', cardTheme: 'geometric-tech', photoShape: 'circle', nameStyle: 'banner', barcodePosition: 'bottom-center' };
    const html = generateIdCardHtml(mockEmp, tpl);
    assert(html.includes('theme-geometric-tech'), 'Missing theme-geometric-tech class');
    assert(html.includes('clip-path: polygon'), 'Missing angular geometric chevron');
    assert(html.includes('border-radius: 9999px'), 'Missing pill banner for name');
});

it('executes generateIdCardHtml for Horizontal Modern Pill with squircle photo', () => {
    const tpl = { ...baseTemplate, layout: 'horizontal', cardTheme: 'modern-pill', photoShape: 'squircle', barcodePosition: 'bottom-left' };
    const html = generateIdCardHtml(mockEmp, tpl);
    assert(html.includes('theme-modern-pill'), 'Missing theme-modern-pill class');
    assert(html.includes('border-radius: 18px'), 'Missing squircle 18px radius');
});

it('executes generateIdCardHtml for Classic layout (100% backward compatibility)', () => {
    const tpl = { ...baseTemplate, layout: 'horizontal', cardTheme: 'classic', photoShape: 'standard' };
    const html = generateIdCardHtml(mockEmp, tpl);
    assert(html.includes('id-card-horizontal visual-id-card-render'), 'Missing classic horizontal class');
    assert(html.includes('VSA-1001'), 'Missing employee ID in classic layout');
});

it('contrast enforcement prevents dark-on-dark unreadable text when dark colors provided', () => {
    // Simulate user or AI passing dark green for background and dark green for valueColor
    const tpl = { ...baseTemplate, backgroundColor: '#ffffff', valueColor: '#ffffff', labelColor: '#ffffff' };
    const html = generateIdCardHtml(mockEmp, tpl);
    // Contrast engine should have automatically flipped light text to dark on white background
    assert(!html.includes('color: #ffffff; padding: 3px 0; width: 55% !important; max-width: 55%; text-align: left; padding-left: 10px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; letter-spacing: 0.5px;">VSA-1001'), 'Text should not be white on white');
    assert(html.includes('color: #0f172a'), 'Value color should be automatically protected to dark #0f172a on light background');
});

it('index.html contains executive-navy theme option and 1-click preset', () => {
    assert(indexHtml.includes('value="executive-navy"'), 'Missing executive-navy option');
    assert(indexHtml.includes('data-clone="executive-navy"'), 'Missing executive-navy clone preset button');
});

it('executes generateIdCardHtml for Horizontal Executive Navy Split with customization & real QR/barcode', () => {
    const tpl = {
        ...baseTemplate,
        layout: 'horizontal',
        cardTheme: 'executive-navy',
        cardTitle: 'SECURITY ID CARD',
        photoShape: 'squircle',
        barcodePosition: 'bottom-right',
        headerBgColor: '#10243b',
        accentColor: '#c9282d',
        backgroundColor: '#fefefe',
        labelColor: '#566171',
        valueColor: '#172235',
        headerHeight: 62,
        logoSize: 44,
        headerFontSize: 15,
        photoWidth: 105,
        photoHeight: 134,
        qrSize: 79,
        detailsFontSize: 9,
        rowPadding: 0,
        labelWidth: 77,
        labelValueSpacing: 0,
        fields: {
            photo: true, name: true, designation: true, department: true, empid: true,
            father: true, phone: true, email: false, blood: false, address: true,
            signature: true, qrcode: true, barcode: true, validity: false
        },
        fieldOrder: ['empid', 'father', 'department', 'address', 'phone', 'blood', 'validity', 'email']
    };
    const html = generateIdCardHtml(mockEmp, tpl);
    assert(html.includes('theme-executive-navy'), 'Missing theme-executive-navy class');
    assert(html.includes('id-card-horizontal'), 'Missing horizontal card class');
    assert(html.includes('width: 500px'), 'Horizontal width must be 500px');
    assert(html.includes('height: 320px'), 'Horizontal height must be 320px');
    assert(html.includes('background-color: #fefefe'), 'Custom backgroundColor not applied');
    assert(html.includes('background: #10243b'), 'Custom navy headerBgColor not applied');
    assert(html.includes('background: #c9282d'), 'Custom accentColor bar not applied');
    assert(html.includes('width: 77%'), 'Custom labelWidth 77% not applied');
    assert(html.includes('padding: 0px 0 0px 0px'), '0px rowPadding / labelValueSpacing not preserved');
    assert(html.includes('Shaheed Gunj Srinagar'), 'Address field missing');
    assert(html.includes('verification.html?id=VSA-1001&token=token-abc-123'), 'Real QR verification URL missing');
    assert(html.includes('qr-canvas-rendered'), 'Missing real QRious canvas class');
    assert(html.includes('barcode-canvas-rendered'), 'Missing real JsBarcode canvas class');
    assert(html.includes('data-barcode-type="CODE128"'), 'Barcode must use CODE128');
    assert(!html.includes('salim@valleysecurity.in'), 'Hidden email field should not render');
    assert(!html.includes('>O+<'), 'Hidden blood group should not render');
    assert(html.includes('Scan to Verify'), 'Missing Scan to Verify label');
    assert(html.includes('Authorised Signature'), 'Missing Authorised Signature label');
    assert(html.includes('kashmir-mountains-center.png'), 'Executive Navy Split horizontal must use exact Kashmir mountains image from office template');
    const templatesLib = require('./lib/templates');
    const execBp = templatesLib.buildDefaultUnifiedLayouts({ ...tpl, id: 'tpl-executive-navy', name: 'Executive Navy Split' });
    assert(execBp.horizontal.elements.some(e => e.id === 'h-mountains' && e.type === 'image-layer' && e.properties.src === 'kashmir-mountains-center.png'), 'PDF horizontal executive-navy must use kashmir-mountains-center.png');
    assert(execBp.vertical.elements.some(e => e.id === 'v-mountains' && e.type === 'image-layer' && e.properties.src === 'kashmir-mountains-center.png'), 'PDF vertical executive-navy must use kashmir-mountains-center.png');
});

it('executes generateIdCardHtml for Vertical Executive Navy Split without distortion', () => {
    const tpl = {
        ...baseTemplate,
        layout: 'vertical',
        cardTheme: 'executive-navy',
        photoShape: 'circle',
        headerBgColor: '#123456',
        accentColor: '#aa2233',
        backgroundColor: '#111827',
        fields: { ...baseTemplate.fields, email: false, blood: false, validity: false, signature: false }
    };
    const html = generateIdCardHtml(mockEmp, tpl);
    assert(html.includes('theme-executive-navy'), 'Missing theme-executive-navy class');
    assert(html.includes('id-card-portrait'), 'Missing id-card-portrait class');
    assert(html.includes('width: 320px'), 'Vertical width must be 320px');
    assert(html.includes('height: 500px'), 'Vertical height must be 500px');
    assert(html.includes('border-radius: 50%'), 'Circle photo shape not honored');
    assert(html.includes('background-color: #111827'), 'Dark background not applied');
    assert(html.includes('color: #ffffff'), 'Dark background contrast enforcement failed');
    assert(!html.includes('Authorised Signature'), 'Hidden signature toggle not honored');
    assert(html.includes('kashmir-mountains-center.png'), 'Executive Navy Split vertical must use exact Kashmir mountains image from office template');
});

it('renders uploaded Executive Navy Split back side for horizontal, vertical, duplex, and custom contact without breaking tpl-default/tpl-office', () => {
    const luxStart = appJs.indexOf('function isLuxuryMountainBackTemplate(');
    const luxEnd = appJs.indexOf('function generateLuxuryMountainBackHtml(');
    assert(luxStart !== -1 && luxEnd !== -1, 'Could not locate Executive Navy back helpers in app.js');
    (0, eval)(appJs.substring(luxStart, luxEnd));

    const templatesLib = require('./lib/templates');
    const execTplH = {
        ...baseTemplate,
        id: 'tpl-executive-navy',
        name: 'Executive Navy Split',
        layout: 'horizontal',
        cardTheme: 'executive-navy',
        headerText: 'VALLEY SECURITY SERVICE AGENCY',
        subheaderText: 'NATH COMPLEX, SHAHEED GUNJ, SRINAGAR – 190001, J&K | +91 78893 11608',
        logo: 'preset-vsa-logo'
    };
    const execTplV = { ...execTplH, layout: 'vertical' };
    const officeTpl = { id: 'tpl-office', name: 'Office', cardTheme: 'classic' };
    const defaultTpl = { id: 'tpl-default', name: 'Standard Luxury Security Badge', cardTheme: 'classic' };

    assert.strictEqual(templatesLib.isLuxuryMountainBackTemplate(execTplH), false);
    assert.strictEqual(templatesLib.isExecutiveNavyBackTemplate(execTplH), true);
    assert.strictEqual(templatesLib.isExecutiveNavyBackTemplate(officeTpl), false);
    assert.strictEqual(templatesLib.isExecutiveNavyBackTemplate(defaultTpl), false);
    assert.strictEqual(templatesLib.isExecutiveNavyBackTemplate({ ...execTplH, cardTheme: 'swiss-grid' }), false);
    assert.strictEqual(isExecutiveNavyBackTemplate(execTplH), true);
    assert.strictEqual(isExecutiveNavyBackTemplate(officeTpl), false);

    const backH = generateIdCardHtml(mockEmp, execTplH, 3, '2026-12-18', 'back');
    assert(backH.includes('theme-executive-navy-back'), 'Horizontal back must carry theme-executive-navy-back class');
    assert(backH.includes('width:500px;height:320px'), 'Horizontal back must be 500x320');
    assert(backH.includes('VALLEY SECURITY SERVICE AGENCY'), 'Horizontal back missing agency title');
    assert(backH.includes('24×7 PROTECTION • INTEGRATED SECURITY SOLUTIONS'), 'Horizontal back missing tagline');
    assert(backH.includes('CARDHOLDER INSTRUCTIONS'), 'Horizontal back missing heading');
    assert(backH.includes('Use this card only for official duties.'), 'Missing instruction 1');
    assert(backH.includes('Report loss or theft to the agency immediately.'), 'Missing instruction 2');
    assert(backH.includes('Scan the QR code on the front to verify this card.'), 'Missing instruction 3');
    assert(backH.includes('IF FOUND, PLEASE RETURN TO'), 'Missing return label');
    assert(backH.includes('Nath Complex, Shaheed Gunj'), 'Missing return address line 1');
    assert(backH.includes('Srinagar 190001, J&amp;K'), 'Missing return address line 2');
    assert(backH.includes('AGENCY CONTACT'), 'Missing contact label');
    assert(backH.includes('+91 78893 11608'), 'Missing agency phone');
    assert(backH.includes('/img/vsa-logo.png'), 'Default logo must use /img/vsa-logo.png');
    assert(backH.includes('/img/kashmir-mountains-center.png'), 'Must include kashmir-mountains-center.png');
    assert(backH.includes('#b80d14'), 'Must use crimson header/accent color');

    const backV = generateIdCardHtml(mockEmp, execTplV, 3, '2026-12-18', 'back');
    assert(backV.includes('id-card-portrait'), 'Vertical back must use id-card-portrait');
    assert(backV.includes('width:320px;height:500px'), 'Vertical back must be 320x500');
    assert(backV.includes('CARDHOLDER INSTRUCTIONS'), 'Vertical back missing heading');

    const duplexH = generateIdCardHtml(mockEmp, execTplH, 3, '2026-12-18', 'duplex');
    assert(duplexH.includes('Front Face') && duplexH.includes('Reverse Face') && duplexH.includes('theme-executive-navy-back'), 'Duplex must render both Executive Navy front and new back');

    const customBack = generateIdCardHtml(mockEmp, { ...execTplH, subheaderText: 'Plot 7, Residency Road, Jammu 180001 | +91 90000 12345' }, 3, '2026-12-18', 'back');
    assert(customBack.includes('Plot 7, Residency Road') && customBack.includes('Jammu 180001') && customBack.includes('+91 90000 12345'), 'Custom subheader address/phone must propagate');

    const rendererSrc = fs.readFileSync(path.join(__dirname, 'services', 'cardPdfRenderer.js'), 'utf8');
    assert(rendererSrc.includes('renderExecutiveNavyBackPdf') && rendererSrc.includes('isExecutiveNavyBackTemplate'), 'PDF renderer must route Executive Navy Split back');
});

it('index.html contains vsa-premium-red theme option, clone preset, and fine-style controls', () => {
    assert(indexHtml.includes('value="vsa-premium-red"'), 'Missing vsa-premium-red option');
    assert(indexHtml.includes('data-clone="vsa-premium-red"'), 'Missing vsa-premium-red clone preset button');
    assert(indexHtml.includes('id="tpl-fine-style-details"'), 'Missing #tpl-fine-style-details panel');
    assert(indexHtml.includes('id="tpl-header-grad-end"'), 'Missing #tpl-header-grad-end input');
    assert(indexHtml.includes('id="tpl-border-color"'), 'Missing #tpl-border-color input');
    assert(indexHtml.includes('id="tpl-icon-bg-color"'), 'Missing #tpl-icon-bg-color input');
    assert(indexHtml.includes('id="tpl-mountain-opacity"'), 'Missing #tpl-mountain-opacity slider');
    assert(indexHtml.includes('id="tpl-mountain-visible"'), 'Missing #tpl-mountain-visible checkbox');
    assert(indexHtml.includes('id="tpl-bg-illus-upload"'), 'Missing #tpl-bg-illus-upload input');
});

it('executes generateIdCardHtml for Horizontal VSA Premium Red & White with reference details & fine customization', () => {
    const refEmp = {
        ...mockEmp,
        id: 'VSA-1180',
        name: 'OMAR HUSSAIN DAR',
        designation: 'SECURITY GUARD',
        fatherName: 'GH. HUSSAIN DAR',
        department: 'ISLAMIC UNIVERSITY OF SCIENCE AND TECHNOLOGY',
        currentAddress: 'SHAHABAD BALA TRAL PULWAMA',
        mobile: '9596400425',
        secureToken: 'tok-vsa-1180'
    };
    const tpl = {
        ...baseTemplate,
        layout: 'horizontal',
        cardTheme: 'vsa-premium-red',
        cardTitle: 'SECURITY ID CARD',
        headerText: 'VALLEY SECURITY AGENCY',
        subheaderText: 'SHAHIDGUNJ SRINAGAR  7889311608',
        font: "'Playfair Display', serif",
        headerBgColor: '#7a0000',
        headerGradEnd: '#b30000',
        accentColor: '#8f0b0e',
        borderColor: '#c90f12',
        nameColor: '#0a1526',
        designationColor: '#8f0b0e',
        labelColor: '#1f2937',
        valueColor: '#0a1526',
        dividerColor: '#cbd5e1',
        iconBgColor: '#8f0b0e',
        iconColor: '#ffffff',
        photoBorderColor: '#a81014',
        qrBorderColor: '#a81014',
        sigColor: '#b91c1c',
        borderRadius: 13,
        borderWidth: 2,
        photoBorderRadius: 10,
        mountainOpacity: 92,
        mountainVisible: true,
        headerHeight: 68,
        photoWidth: 96,
        photoHeight: 114,
        qrSize: 86,
        detailsFontSize: 9,
        rowPadding: 0,
        labelWidth: 28,
        labelValueSpacing: 6,
        fields: {
            photo: true, name: true, designation: true, department: true, empid: true,
            father: true, phone: true, email: false, blood: false, address: true,
            signature: true, qrcode: true, barcode: false, validity: false
        },
        fieldOrder: ['empid', 'father', 'department', 'address', 'phone', 'blood', 'validity', 'email']
    };
    const html = generateIdCardHtml(refEmp, tpl);
    assert(html.includes('theme-vsa-premium-red'), 'Missing theme-vsa-premium-red class');
    assert(html.includes('width:500px'), 'Horizontal width must be 500px');
    assert(html.includes('height:320px'), 'Horizontal height must be 320px');
    assert(html.includes('OMAR HUSSAIN DAR'), 'Missing employee name');
    assert(html.includes('SECURITY GUARD'), 'Missing designation');
    assert(html.includes('VSA-1180'), 'Missing staff ID');
    assert(html.includes('GH. HUSSAIN DAR'), 'Missing father name');
    assert(html.includes('ISLAMIC UNIVERSITY OF SCIENCE AND TECHNOLOGY'), 'Missing department');
    assert(html.includes('SHAHABAD BALA TRAL PULWAMA'), 'Missing address');
    assert(html.includes('9596400425'), 'Missing phone');
    assert(html.includes('kashmir-mountains-front.png'), 'Missing Kashmir mountains asset');
    assert(html.includes('verification.html?id=VSA-1180&token=tok-vsa-1180'), 'Real QR verification URL missing');
    assert(html.includes('qr-canvas-rendered'), 'Missing real QR canvas');
    assert(!html.includes('barcode-canvas-rendered'), 'Front barcode should be off when fields.barcode=false');
    assert(html.includes('Authorised Signature'), 'Missing Authorised Signature label');
    assert(html.includes('padding:0px 0;'), '0px rowPadding not preserved');
    assert(html.includes('border:2px solid #c90f12'), 'Custom outer border not applied');
    assert(html.includes('border-radius:13px'), 'Custom outer border radius not applied');
    assert(html.includes('stop-color="#b30000"'), 'Custom header gradient end not applied');
    assert(html.includes('--vpr-icon-bg:#8f0b0e'), 'Custom icon bg color CSS var missing');
});

it('executes generateIdCardHtml for VSA Premium Red custom toggles (barcode ON, mountain OFF, custom bg illus, vertical)', () => {
    const hBarcode = generateIdCardHtml(mockEmp, {
        ...baseTemplate,
        layout: 'horizontal',
        cardTheme: 'vsa-premium-red',
        mountainVisible: false,
        fields: { ...baseTemplate.fields, barcode: true, qrcode: true }
    });
    assert(!hBarcode.includes('kashmir-mountains-front.png'), 'Mountain layer should hide when mountainVisible=false');
    assert(hBarcode.includes('barcode-canvas-rendered'), 'Barcode should render when fields.barcode=true');
    assert(hBarcode.includes('data-barcode-type="CODE128"'), 'Barcode must use CODE128');

    const customBg = 'data:image/png;base64,iVBORw0KGgo=';
    const vCustom = generateIdCardHtml(mockEmp, {
        ...baseTemplate,
        layout: 'vertical',
        cardTheme: 'vsa-premium-red',
        backgroundColor: '#111827',
        bgIllustration: customBg,
        mountainOpacity: 55,
        headerBgColor: '#500724',
        borderColor: '#fb7185',
        fields: { ...baseTemplate.fields, signature: false, email: false }
    });
    assert(vCustom.includes('id-card-portrait'), 'Vertical class missing');
    assert(vCustom.includes('width:320px'), 'Vertical width must be 320px');
    assert(vCustom.includes('height:500px'), 'Vertical height must be 500px');
    assert(vCustom.includes(customBg), 'Custom background illustration data URL not rendered');
    assert(vCustom.includes('opacity:0.55'), 'Custom mountain opacity not applied');
    assert(vCustom.includes('color:#ffffff'), 'Dark background contrast enforcement failed');
    assert(!vCustom.includes('Authorised Signature'), 'Hidden signature toggle not honored');
});

it('lib/templates.js builds vsa-premium-red horizontal and vertical blueprints with safe PDF primitives', () => {
    const templatesLib = require('./lib/templates');
    const bp = templatesLib.buildDefaultUnifiedLayouts({
        id: 'tpl-vsa-premium-red-white',
        name: 'VSA PREMIUM RED & WHITE',
        cardTheme: 'vsa-premium-red',
        headerBgColor: '#7a0000',
        headerGradEnd: '#b30000',
        borderColor: '#c90f12',
        valueColor: '#0a1526',
        mountainVisible: true,
        mountainOpacity: 88,
        fields: { photo: true, qrcode: true, barcode: false, signature: true }
    });
    assert(bp.horizontal.elements.some(e => e.type === 'vsa-red-wave-header'), 'Missing horizontal wave header');
    assert(bp.horizontal.elements.some(e => e.type === 'image-layer' && e.properties.src === 'kashmir-mountains-front.png'), 'Missing horizontal mountains layer');
    assert(bp.horizontal.elements.some(e => e.type === 'qr-code'), 'Missing horizontal real qr-code');
    assert(!bp.horizontal.elements.some(e => e.type === 'barcode'), 'Front barcode should be omitted when false');
    assert(bp.vertical.elements.some(e => e.type === 'vsa-red-wave-header'), 'Missing vertical wave header');
    assert(bp.vertical.elements.some(e => e.type === 'image-layer'), 'Missing vertical mountains layer');
    assert(bp.horizontal.backElements.some(e => e.type === 'barcode'), 'Back side must preserve real barcode');
});

it('index.html exposes vsa-luxury-tri option without adding a duplicate clone preset', () => {
    assert(indexHtml.includes('value="vsa-luxury-tri"'), 'Missing vsa-luxury-tri option');
    assert(!indexHtml.includes('data-clone="vsa-luxury-tri"'), 'Must not add a new clone preset button for vsa-luxury-tri');
    assert(appJs.includes("if (side === 'back' && typeof isLuxuryMountainBackTemplate === 'function'"), 'Missing luxury back fallback guard for classic callers');
});

it('executes generateIdCardHtml for Horizontal VSA Luxury Tri (3-column) with single QR, barcode, blush icons, and Title Case name', () => {
    const refEmp = {
        ...mockEmp,
        id: 'VSA-1019',
        name: 'Naziya Elyas',
        designation: 'HR',
        fatherName: 'Mohammad Elyas Darzi',
        department: 'Valley Security Service Agency',
        currentAddress: 'Gopalpora 191113',
        mobile: '7889311608',
        secureToken: 'tok-vsa-1019'
    };
    const tpl = {
        ...baseTemplate,
        id: 'tpl-default',
        name: 'Standard Luxury Security Badge',
        layout: 'horizontal',
        cardTheme: 'vsa-luxury-tri',
        cardTitle: 'SECURITY ID CARD',
        headerText: 'VALLEY SECURITY AGENCY',
        subheaderText: 'SHAHEEDGUNJ SRINAGAR  7889311608',
        font: "'Playfair Display', serif",
        headerBgColor: '#840000',
        headerGradEnd: '#c40d0d',
        accentColor: '#9f0e12',
        borderColor: '#c90f12',
        nameColor: '#0a1526',
        designationColor: '#9f0e12',
        labelColor: '#334155',
        valueColor: '#0a1526',
        dividerColor: '#d8dee6',
        iconBgColor: '#fae8e8',
        iconColor: '#9f0e12',
        photoBorderColor: '#c8102e',
        qrBorderColor: '#d5dbe3',
        sigColor: '#c8102e',
        borderRadius: 13,
        borderWidth: 2,
        photoBorderRadius: 9,
        mountainOpacity: 90,
        mountainVisible: true,
        headerHeight: 66,
        photoWidth: 100,
        photoHeight: 118,
        qrSize: 80,
        detailsFontSize: 8.2,
        nameFontSize: 21,
        designationFontSize: 11,
        rowPadding: 3.2,
        labelWidth: 27,
        labelValueSpacing: 5,
        fields: {
            photo: true, name: true, designation: true, department: true, empid: true,
            father: true, phone: true, email: false, blood: false, address: true,
            signature: true, qrcode: true, barcode: true, validity: false
        },
        fieldOrder: ['empid', 'father', 'department', 'address', 'phone', 'blood', 'validity', 'email']
    };
    const html = generateIdCardHtml(refEmp, tpl);
    assert(html.includes('theme-vsa-luxury-tri'), 'Missing theme-vsa-luxury-tri class');
    assert(html.includes('width:500px'), 'Horizontal width must be 500px');
    assert(html.includes('height:320px'), 'Horizontal height must be 320px');
    assert(html.includes('Naziya Elyas'), 'Missing Title Case employee name');
    assert(html.includes('VSA-1019'), 'Missing staff ID');
    assert(html.includes('Mohammad Elyas Darzi'), 'Missing father name');
    assert(html.includes('Gopalpora 191113'), 'Missing address');
    assert(html.includes('7889311608'), 'Missing contact number');
    assert(html.includes('--vpr-icon-bg:#fae8e8'), 'Missing blush icon bg CSS var');
    assert(html.includes('--vpr-qr-border:#d5dbe3'), 'Missing soft QR border CSS var');
    assert(html.includes('kashmir-mountains-center.png'), 'Missing centered Kashmir mountains asset');
    assert((html.match(/qr-canvas-rendered/g) || []).length === 1, 'Must render exactly 1 real QR code');
    assert(html.includes('barcode-canvas-rendered'), 'Missing real CODE128 barcode on front');
    assert(html.includes('VSA property —'), 'Missing return notice box');
    assert(html.includes('verification.html?id=VSA-1019&token=tok-vsa-1019'), 'Real QR verification URL missing');
});

it('executes generateIdCardHtml for Vertical VSA Luxury Tri without header ellipsis truncation', () => {
    const html = generateIdCardHtml(mockEmp, {
        ...baseTemplate,
        id: 'tpl-office',
        name: 'office',
        layout: 'vertical',
        cardTheme: 'vsa-luxury-tri',
        fields: { ...baseTemplate.fields, barcode: true, qrcode: true, signature: true, email: false }
    });
    assert(html.includes('id-card-portrait'), 'Vertical class missing');
    assert(html.includes('theme-vsa-luxury-tri'), 'Vertical theme class missing');
    assert(html.includes('width:320px'), 'Vertical width must be 320px');
    assert(html.includes('height:500px'), 'Vertical height must be 500px');
    assert(html.includes('white-space:normal;text-transform:uppercase;">VALLEY SECURITY AGENCY</h1>'), 'Vertical header must wrap cleanly without ellipsis');
    assert(html.includes('kashmir-mountains-center.png'), 'Missing centered Kashmir mountains asset on vertical');
    assert((html.match(/qr-canvas-rendered/g) || []).length === 1, 'Vertical must render exactly 1 real QR code');
});

it('lib/templates.js builds vsa-luxury-tri blueprints and preserves isLuxuryMountainBackTemplate strictly for tpl-default and tpl-office', () => {
    const templatesLib = require('./lib/templates');
    const bp = templatesLib.buildDefaultUnifiedLayouts({
        id: 'tpl-default',
        name: 'Standard Luxury Security Badge',
        cardTheme: 'vsa-luxury-tri',
        headerBgColor: '#840000',
        headerGradEnd: '#c40d0d',
        borderColor: '#c90f12',
        iconBgColor: '#fae8e8',
        iconColor: '#9f0e12',
        qrBorderColor: '#d5dbe3',
        mountainVisible: true,
        mountainOpacity: 90,
        fields: { photo: true, qrcode: true, barcode: true, signature: true }
    });
    const noticeBox = bp.horizontal.elements.find(e => e.id === 'lt-notice-box');
    const noticeTxt = bp.horizontal.elements.find(e => e.id === 'lt-notice-txt');
    assert(bp.horizontal.elements.some(e => e.type === 'vsa-red-wave-header'), 'Missing horizontal wave header');
    assert(bp.horizontal.elements.some(e => e.type === 'image-layer' && e.properties.src === 'kashmir-mountains-center.png'), 'Missing centered mountains layer');
    assert(bp.horizontal.elements.some(e => e.type === 'employee-name' && e.properties.preserveCase === true), 'Horizontal name must preserve case');
    assert(bp.horizontal.elements.filter(e => e.type === 'qr-code').length === 1, 'Must have exactly 1 QR element');
    assert(bp.horizontal.elements.some(e => e.type === 'barcode' && e.properties.showLabel === false), 'Must have real front barcode with custom ID label');
    assert(noticeBox && noticeBox.height >= 40 && noticeTxt && noticeTxt.height >= 34, 'Notice box must fit all 3 lines in PDF');
    assert(bp.vertical.elements.some(e => e.type === 'employee-name' && e.properties.preserveCase === true), 'Vertical name must preserve case');
    assert.strictEqual(templatesLib.isLuxuryMountainBackTemplate({ id: 'tpl-default', name: 'Standard Luxury Security Badge' }), true);
    assert.strictEqual(templatesLib.isLuxuryMountainBackTemplate({ id: 'tpl-office', name: 'office' }), true);
    assert.strictEqual(templatesLib.isLuxuryMountainBackTemplate({ id: 'tpl-1781781482530', name: 'GUARDS' }), false);
    assert.strictEqual(templatesLib.isLuxuryMountainBackTemplate({ id: 'tpl-vsa-premium-red-white', name: 'VSA PREMIUM RED & WHITE' }), false);
});

console.log('\n======================================================');
console.log(`TEST RESULTS: ${passCount} passed, ${failCount} failed`);
console.log('======================================================');

if (failCount > 0) {
    process.exit(1);
}
