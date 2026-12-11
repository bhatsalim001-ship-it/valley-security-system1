/**
 * Safe Test Runner — Executes automated verification suites with VSA_TEST_MODE=1
 * so server.js never loads production Neon DATABASE_URL from .env.
 */
const { spawnSync } = require('child_process');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const targetScript = process.argv[2] || 'verify_phase14_comprehensive_e2e_qa.test.js';
const fullPath = path.resolve(ROOT, targetScript);

if (!fullPath.startsWith(ROOT)) {
  console.error('Refusing to run test outside repository root.');
  process.exit(2);
}

const cleanEnv = { ...process.env, VSA_TEST_MODE: '1', NODE_ENV: 'test' };
delete cleanEnv.DATABASE_URL;

console.log(`🛡️ Running [${path.basename(fullPath)}] under VSA_TEST_MODE=1 (Production Neon DB protected)...`);
const res = spawnSync(process.execPath, [fullPath], {
  cwd: ROOT,
  env: cleanEnv,
  stdio: 'inherit'
});

process.exit(res.status === null ? 1 : res.status);
