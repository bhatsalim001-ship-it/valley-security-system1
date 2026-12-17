/**
 * Safe Test Runner — Executes automated verification suites with VSA_TEST_MODE=1
 * so server.js never loads production Neon DATABASE_URL from .env.
 */
const { spawnSync } = require('child_process');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const targetScript = process.argv[2] || 'verify_phase14_comprehensive_e2e_qa.test.js';
const fullPath = path.resolve(ROOT, targetScript);

if (!fullPath.startsWith(ROOT + path.sep) || !/\.js$/.test(fullPath)) {
  console.error('Refusing to run test outside repository root.');
  process.exit(2);
}

const cleanEnv = { ...process.env, VSA_TEST_MODE: '1', NODE_ENV: 'test' };
for (const key of Object.keys(cleanEnv)) {
  if (/(_URL|_KEY|_TOKEN|_SECRET|_PHONE|_CHAT_ID|_CLIENT_ID|^PG[A-Z]|^VSA_ALLOW|^VSA_EMPTY)/.test(key)) delete cleanEnv[key];
}
const fs = require('fs');
const temp = fs.mkdtempSync(path.join(require('os').tmpdir(),'valley-test-'));
for(const [key,filename] of Object.entries({VSA_TEST_DB_PATH:'db.json',VSA_TEST_PHOTOS_PATH:'photos.json',VSA_DOCS_DIR:'docs',VSA_BULK_ARTIFACTS_DIR:'bulk'})) cleanEnv[key]=path.join(temp,filename);

console.log(`🛡️ Running [${path.basename(fullPath)}] under VSA_TEST_MODE=1 (Production Neon DB protected)...`);
const res = spawnSync(process.execPath, [fullPath], {
  cwd: ROOT,
  env: cleanEnv,
  stdio: 'inherit'
});

fs.rmSync(temp,{recursive:true,force:true});
process.exit(res.status === null ? 1 : res.status);
