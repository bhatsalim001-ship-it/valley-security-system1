'use strict';

// Exercise production validation with an explicit synthetic environment only.
// Neither the server nor a database client starts during this test.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { validateProductionConfig, isKillSwitchEnabled } = require('../lib/productionConfig');

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'omega-release-'));
try {
  const docs = path.join(scratch, 'documents');
  const bulk = path.join(scratch, 'exports');
  const nested = path.join(docs, 'nested');
  for (const dir of [docs, bulk, nested]) fs.mkdirSync(dir, { mode: 0o700 });
  const good = {
    NODE_ENV: 'production',
    PUBLIC_ORIGIN: 'https://staff.example.invalid',
    DATABASE_URL: 'postgresql://user@127.0.0.1:1/vsa_test_offline',
    JWT_SECRET: crypto.randomBytes(32).toString('hex'),
    KILL_SWITCH_KEY: crypto.randomBytes(32).toString('hex'),
    TRUST_PROXY_HOPS: '0',
    VSA_DOCS_DIR: docs,
    VSA_BULK_ARTIFACTS_DIR: bulk
  };
  assert.doesNotThrow(() => validateProductionConfig(good));
  assert.doesNotThrow(() => validateProductionConfig({
    ...good, RENDER: 'true', RENDER_EXTERNAL_URL: 'https://render.example.invalid/',
    TRUST_PROXY_HOPS: '1', KILL_SWITCH_KEY: '', ALLOWED_ORIGINS: 'https://a.example.invalid, https://b.example.invalid:443'
  }));
  let rejections = 0;
  function reject(overrides, setting) {
    assert.throws(() => validateProductionConfig({ ...good, ...overrides }), error => {
      assert.match(error.message, new RegExp(setting));
      for (const value of [scratch, good.JWT_SECRET, good.KILL_SWITCH_KEY, 'hidden-value']) {
        assert.ok(!error.message.includes(value));
      }
      return true;
    });
    rejections++;
  }
  reject({ NODE_ENV: 'test' }, 'NODE_ENV');
  reject({ VSA_TEST_MODE: '1' }, 'NODE_ENV');
  reject({ VSA_EMPTY_FIXTURE: '1' }, 'NODE_ENV');
  for (const value of ['', 'http://example.invalid', 'https://example.invalid/path',
    'https://example.invalid?key=hidden-value', 'https://example.invalid#fragment',
    'https://hidden-value@example.invalid', 'https://*.example.invalid', 'https://hidden-value:bad-port']) {
    reject({ PUBLIC_ORIGIN: value }, 'PUBLIC_ORIGIN');
  }
  reject({ ALLOWED_ORIGINS: 'https://example.invalid,https://other.invalid/path' }, 'ALLOWED_ORIGINS');
  reject({ RENDER_EXTERNAL_URL: 'http://example.invalid' }, 'RENDER_EXTERNAL_URL');
  const render = {
    ...good, RENDER: 'true', RENDER_EXTERNAL_URL: 'https://fixture.onrender.com/',
    PUBLIC_ORIGIN: undefined, TRUST_PROXY_HOPS: undefined,
    VSA_DOCS_DIR: undefined, VSA_BULK_ARTIFACTS_DIR: undefined
  };
  const runtime = overrides => validateProductionConfig({ ...render, ...overrides }, { runtime: true });
  assert.deepEqual(runtime(), {
    publicOrigin: 'https://fixture.onrender.com', proxyHops: 1, documentsEnabled: false, bulkJobsEnabled: false
  });
  assert.equal(runtime({ TRUST_PROXY_HOPS: '0' }).proxyHops, 0);
  assert.equal(runtime({ PUBLIC_ORIGIN: '' }).publicOrigin, 'https://fixture.onrender.com');
  assert.equal(runtime({ PUBLIC_ORIGIN: good.PUBLIC_ORIGIN }).publicOrigin, good.PUBLIC_ORIGIN);
  assert.equal(runtime({ VSA_DOCS_DIR: docs }).documentsEnabled, true);
  assert.equal(runtime({ VSA_BULK_ARTIFACTS_DIR: bulk }).bulkJobsEnabled, true);
  assert.throws(() => runtime({ RENDER: undefined }), /PUBLIC_ORIGIN/);
  assert.throws(() => runtime({ RENDER_EXTERNAL_URL: undefined }), /PUBLIC_ORIGIN/);
  assert.throws(() => runtime({ PUBLIC_ORIGIN: 'http://bad.invalid' }), /PUBLIC_ORIGIN/);
  assert.throws(() => runtime({ RENDER_EXTERNAL_URL: 'https://example.invalid/path' }), /RENDER_EXTERNAL_URL/);
  assert.throws(() => runtime({ TRUST_PROXY_HOPS: '2' }), /TRUST_PROXY_HOPS/);
  assert.throws(() => runtime({ VSA_DOCS_DIR: 'relative' }), /VSA_DOCS_DIR/);
  assert.throws(() => runtime({ VSA_BULK_ARTIFACTS_DIR: path.resolve('public') }), /public assets/);
  assert.throws(() => runtime({ VSA_DOCS_DIR: docs, VSA_BULK_ARTIFACTS_DIR: nested }), /separate/);
  assert.throws(() => runtime({ JWT_SECRET: '' }), /JWT_SECRET/);
  assert.equal(isKillSwitchEnabled(good), true);
  for (const key of [undefined, '', 'short', 'x'.repeat(31) + ' ', good.JWT_SECRET, ' ' + good.JWT_SECRET + ' ']) {
    assert.equal(isKillSwitchEnabled({ ...render, KILL_SWITCH_KEY: key }), false);
    assert.doesNotThrow(() => runtime({ KILL_SWITCH_KEY: key }));
  }
  assert.equal(isKillSwitchEnabled({ ...good, JWT_SECRET: ' ' + good.JWT_SECRET, KILL_SWITCH_KEY: good.JWT_SECRET }), false);
  assert.throws(() => runtime({ JWT_SECRET: 'short', KILL_SWITCH_KEY: 'short' }), /JWT_SECRET/);
  assert.throws(() => validateProductionConfig({ ...good, KILL_SWITCH_KEY: 'short' }, {runtime:true}), /KILL_SWITCH_KEY/);
  assert.throws(() => validateProductionConfig({ ...good, RENDER: 'true', RENDER_EXTERNAL_URL: render.RENDER_EXTERNAL_URL,
    KILL_SWITCH_KEY: 'short' }), /KILL_SWITCH_KEY/);
  assert.throws(() => runtime({ DATABASE_URL: '' }), /DATABASE_URL/);
  assert.throws(() => validateProductionConfig(render), /TRUST_PROXY_HOPS/);
  assert.throws(() => validateProductionConfig({ ...render, TRUST_PROXY_HOPS: '0' }), /VSA_DOCS_DIR/);
  assert.throws(() => validateProductionConfig({ ...good, VSA_DOCS_DIR: undefined }, { runtime: true }), /VSA_DOCS_DIR/);
  reject({ RENDER: 'true', TRUST_PROXY_HOPS: undefined }, 'TRUST_PROXY_HOPS');
  reject({ TRUST_PROXY_HOPS: '2' }, 'TRUST_PROXY_HOPS');
  reject({ JWT_SECRET: ' '.repeat(40) }, 'JWT_SECRET');
  reject({ KILL_SWITCH_KEY: ' ' + good.JWT_SECRET + ' ' }, 'KILL_SWITCH_KEY');
  reject({ KILL_SWITCH_KEY: 'short' }, 'KILL_SWITCH_KEY');
  reject({ BCRYPT_COST: '10oops' }, 'password cost');
  reject({ PG_MAX_POOL: '-1' }, 'PG_MAX_POOL');
  for (const url of ['', 'hidden-value', 'https://example.invalid/db', 'postgres://example.invalid/',
    good.DATABASE_URL + '?sslmode=disable', good.DATABASE_URL + '?host=other']) {
    reject({ DATABASE_URL: url }, 'DATABASE_URL');
  }
  reject({ NODE_TLS_REJECT_UNAUTHORIZED: '0' }, 'TLS');
  reject({ VSA_DOCS_DIR: '' }, 'VSA_DOCS_DIR');
  reject({ VSA_BULK_ARTIFACTS_DIR: '' }, 'VSA_BULK_ARTIFACTS_DIR');
  reject({ VSA_DOCS_DIR: 'relative' }, 'VSA_DOCS_DIR');
  reject({ VSA_DOCS_DIR: path.join(scratch, 'missing') }, 'VSA_DOCS_DIR');
  reject({ VSA_DOCS_DIR: __filename }, 'VSA_DOCS_DIR');
  reject({ VSA_DOCS_DIR: path.resolve('public') }, 'VSA_DOCS_DIR');
  reject({ VSA_BULK_ARTIFACTS_DIR: docs }, 'separate');
  reject({ VSA_BULK_ARTIFACTS_DIR: nested }, 'separate');
  if (process.platform !== 'win32') {
    const alias = path.join(scratch, 'alias');
    fs.symlinkSync(path.resolve('public'), alias, 'dir');
    reject({ VSA_DOCS_DIR: alias }, 'public assets');
    fs.chmodSync(nested, 0o755);
    reject({ VSA_DOCS_DIR: nested }, 'private directory');
  }
  const preflight = env => spawnSync(process.execPath, ['scripts/check-release.js', '--production'],
    { env, encoding: 'utf8', timeout: 30000 });
  const success = preflight(good);
  assert.equal(success.status, 0, success.stderr);
  assert.match(success.stdout, /Production settings and directory checks passed/);
  const failure = preflight({ ...good, DATABASE_URL: 'hidden-value' });
  assert.equal(failure.status, 1);
  assert.match(failure.stderr, /DATABASE_URL/);
  assert.doesNotMatch(failure.stderr + failure.stdout, /hidden-value/);
  assert.deepEqual(fs.readdirSync(bulk), []);
  assert.deepEqual(fs.readdirSync(docs), ['nested']);
  console.log('Production preflight passed. Rejected', rejections, 'unsafe configurations without disclosing values.');
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}
