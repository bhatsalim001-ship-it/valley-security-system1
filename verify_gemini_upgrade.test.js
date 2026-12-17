/**
 * Verification Test: Gemini 3.8 Flash Integration & Auto-Fallback Resilience
 * Valley Security System
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

console.log('🧪 Starting Gemini 3.8 Flash Upgrade Verification...\n');

const ROOT_DIR = __dirname;
const serverJs = fs.readFileSync(path.join(ROOT_DIR, 'server.js'), 'utf8');
const formProcessorJs = fs.readFileSync(path.join(ROOT_DIR, 'formProcessor.js'), 'utf8');
const envContent = fs.readFileSync(path.join(ROOT_DIR, '.env.example'), 'utf8');

let passCount = 0;
let failCount = 0;

function test(description, fn) {
    try {
        fn();
        console.log(`  ✅ PASS: ${description}`);
        passCount++;
    } catch (e) {
        console.error(`  ❌ FAIL: ${description}`);
        console.error(`     Error: ${e.message}`);
        failCount++;
    }
}

// 1. Environment & Architecture Configuration
console.log('--- 1. Environment & Helper Configuration ---');
test('Example configuration documents GEMINI_MODEL', () => {
    assert(envContent.includes('GEMINI_MODEL='), 'Missing GEMINI_MODEL in .env');
});

test('server.js defines generateWithGemini helper with gemini-3.8-flash default', () => {
    assert(serverJs.includes('async function generateWithGemini(apiKey, contents, options = {})'), 'Missing generateWithGemini helper');
    assert(serverJs.includes("process.env.GEMINI_MODEL || 'gemini-3.8-flash'"), 'generateWithGemini does not default to gemini-3.8-flash');
});

test('server.js implements graceful fallback to gemini-2.5-flash on 503 high demand', () => {
    assert(serverJs.includes("fallbackModel = 'gemini-2.5-flash'"), 'Missing fallbackModel definition');
    assert(serverJs.includes("err.message.includes('503')"), 'Missing 503 error check for fallback');
    assert(serverJs.includes('Auto-falling back to'), 'Missing fallback log notification');
});

// 2. Route Integrations in server.js
console.log('\n--- 2. Route Integrations in server.js ---');
test('/api/employees/ocr invokes generateWithGemini', () => {
    const ocrIdx = serverJs.indexOf("app.post('/api/employees/ocr'");
    assert(ocrIdx !== -1, 'Cannot find /api/employees/ocr route');
    const ocrSlice = serverJs.slice(ocrIdx, ocrIdx + 2000);
    assert(ocrSlice.includes('generateWithGemini(apiKey, [part, prompt])'), 'OCR route not using generateWithGemini');
    assert(!ocrSlice.includes("model: 'gemini-2.5-flash'"), 'OCR route still has hardcoded legacy model');
});

test('/api/templates/generate-ai invokes generateWithGemini', () => {
    const tplIdx = serverJs.indexOf("app.post('/api/templates/generate-ai'");
    assert(tplIdx !== -1, 'Cannot find /api/templates/generate-ai route');
    const tplSlice = serverJs.slice(tplIdx, tplIdx + 7000);
    assert(tplSlice.includes('generateWithGemini(apiKey, contents)'), 'Template route not using generateWithGemini');
    assert(!tplSlice.includes("model: 'gemini-2.5-flash'"), 'Template route still has hardcoded legacy model');
});

test('/api/ai/dashboard-insights invokes generateWithGemini with 5000ms timeout', () => {
    const insIdx = serverJs.indexOf("app.get('/api/ai/dashboard-insights'");
    assert(insIdx !== -1, 'Cannot find /api/ai/dashboard-insights route');
    const insSlice = serverJs.slice(insIdx, insIdx + 6000);
    assert(insSlice.includes('generateWithGemini(apiKey, prompt,'), 'Dashboard insights not using generateWithGemini');
    assert(insSlice.includes('5000ms'), 'Dashboard insights should have 5000ms timeout for resilience');
    assert(!insSlice.includes("model: 'gemini-2.5-flash'"), 'Dashboard insights still has hardcoded legacy model');
});

test('/api/resolve-official-name invokes generateWithGemini', () => {
    const resIdx = serverJs.indexOf("app.get('/api/resolve-official-name'");
    assert(resIdx !== -1, 'Cannot find /api/resolve-official-name route');
    const resSlice = serverJs.slice(resIdx, resIdx + 2500);
    assert(resSlice.includes('generateWithGemini(apiKey, prompt,'), 'Resolve official name not using generateWithGemini');
    assert(!resSlice.includes("model: 'gemini-2.5-flash'"), 'Resolve official name still has hardcoded legacy model');
});

test('/api/audit-departments invokes generateWithGemini', () => {
    const audIdx = serverJs.indexOf("app.get('/api/audit-departments'");
    assert(audIdx !== -1, 'Cannot find /api/audit-departments route');
    const audSlice = serverJs.slice(audIdx, audIdx + 2500);
    assert(audSlice.includes('generateWithGemini(apiKey, prompt,'), 'Audit departments not using generateWithGemini');
    assert(!audSlice.includes("model: 'gemini-2.5-flash'"), 'Audit departments still has hardcoded legacy model');
});

// 3. Form Processor Module Integration
console.log('\n--- 3. Form Processor Module Integration ---');
test('formProcessor.js adopts gemini-3.8-flash as primary model', () => {
    assert(formProcessorJs.includes("process.env.GEMINI_MODEL || 'gemini-3.8-flash'"), 'formProcessor not using gemini-3.8-flash as primary');
    assert(formProcessorJs.includes("fallbackModel = 'gemini-2.5-flash'"), 'formProcessor missing fallbackModel');
});

test('formProcessor.js implements auto-fallback on 503 overload', () => {
    assert(formProcessorJs.includes("[Form Scanner] Primary model"), 'formProcessor missing fallback logging');
    assert(formProcessorJs.includes("fallbackGenModel.generateContent"), 'formProcessor missing fallback execution');
});

// This offline suite never loads credentials or calls a provider.
console.log('SKIP Live Gemini calls require separate authorization and configuration.');
function finish() {
    console.log(`\n========================================`);
    console.log(`TOTAL TESTS: ${passCount + failCount}`);
    console.log(`PASSED:      ${passCount}`);
    console.log(`FAILED:      ${failCount}`);
    console.log(`========================================\n`);

    if (failCount > 0) {
        process.exit(1);
    } else {
        console.log('🎉 Static provider wiring checks passed.\n');
        process.exit(0);
    }
}

finish();
