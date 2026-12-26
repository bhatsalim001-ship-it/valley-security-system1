'use strict';

// Used only by the cold restore drill. Run the real startup path in a child
// with a fresh environment, private test CA and the drill's loopback database.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const { resolveDatabaseUrlForRuntime } = require('../../lib/security');
const { createSeedUsers, VALID_PDF_BUF } = require('./testEnv');

module.exports = async function renderSmoke({pg, dirs, id, download}) {
  assert.equal(process.env.VSA_TEST_MODE, '1');
  assert.ok(!process.env.DATABASE_URL && !fs.existsSync(path.resolve(__dirname, '../../.env')));
  const target = new URL(resolveDatabaseUrlForRuntime().url);
  assert.equal(target.host, '127.0.0.1:55451');
  assert.equal(target.pathname, '/vsa_test_restore');
  target.search = '';
  const { users, passes } = await createSeedUsers();
  const env = {
    NODE_ENV: 'production', HOST: '127.0.0.1', PORT: '4550', RENDER: 'true',
    RENDER_EXTERNAL_URL: 'https://fixture.onrender.com', JWT_SECRET: randomBytes(32).toString('hex'),
    NODE_EXTRA_CA_CERTS: path.join(pg, 'server.crt'), DATABASE_URL: target.href
  };
  const base = 'http://' + env.HOST + ':' + env.PORT;
  const short = randomBytes(8).toString('hex');
  const valid = randomBytes(32).toString('hex');
  // The final restart must honor the site-off setting saved by the one
  // authorized control session, even when the new key is invalid.
  for (const {key, mounted = false, siteOff = false} of [
    {}, {key:short}, {key:env.JWT_SECRET}, {key:valid, mounted:true}, {key:short, siteOff:true}
  ]) {
    const settings = mounted ? { ...env, ...dirs, PUBLIC_ORIGIN:'https://staff.example.invalid', TRUST_PROXY_HOPS:'0' } : { ...env };
    if (key) settings.KILL_SWITCH_KEY = key;
    const app = spawn(process.execPath, [path.resolve(__dirname, '../../server.js')], { env: settings });
    const exit = once(app, 'exit');
    let log = '';
    for (const stream of [app.stdout, app.stderr]) stream.on('data', chunk => { log += chunk; });
    try {
      for (let i=0; i<150 && !log.includes('ready on port') && app.exitCode === null; i++) {
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      assert.ok(log.includes('ready on port'), 'Render fixture failed to start');
      assert.equal(log.includes('VSA_DOCS_DIR'), !mounted);
      assert.equal(log.includes('VSA_BULK_ARTIFACTS_DIR'), !mounted);
      assert.equal(log.includes('Emergency console disabled'), key !== valid);
      const headers = { Origin: settings.PUBLIC_ORIGIN || env.RENDER_EXTERNAL_URL, 'Content-Type': 'application/json' };
      const request = async (route, body, status = 200, overrides = {}) => {
        const response = await fetch(base + route, {
          method: body ? 'POST' : 'GET', headers: { ...headers, ...overrides },
          body: JSON.stringify(body), signal: AbortSignal.timeout(5000), redirect: 'manual'
        });
        assert.equal(response.status, status);
        if (status === 503 && route.startsWith('/api/')) assert.match((await response.json()).error, /Private file storage/);
        return response;
      };
      if (key !== valid) {
        await request('/kill-switch', undefined, 503);
        const denied = await request('/kill-switch/login', {key:key || short}, 503);
        assert.ok(!denied.headers.has('set-cookie'));
        await request('/kill-switch/set?enable=true', {}, 401);
        await request('/kill-switch/toggle', {}, 401);
      }
      if (siteOff) {
        const unavailable = await request('/', undefined, 503);
        assert.equal(unavailable.headers.get('retry-after'), '300');
        continue;
      }
      assert.deepEqual(await (await request('/api/health')).json(), {status:'ok'});
      const documents = '/api/employees/' + id + '/documents';
      await request(documents, {}, 401);
      await request('/api/login', {}, 403, {Origin:'https://untrusted.invalid'});
      const login = await request('/api/login', {email:users[0].email, password:passes.superAdmin});
      assert.equal(login.headers.get('access-control-allow-origin'), headers.Origin);
      const cookie = login.headers.get('set-cookie');
      assert.ok(cookie.includes('Secure') && cookie.includes('HttpOnly'));
      headers.Cookie = cookie.split(';')[0];
      const [doc] = (await (await request(documents)).json()).documents;
      const [job] = (await (await request('/api/bulk-jobs')).json()).jobs;
      assert.equal(job.downloadable, mounted);
      if (mounted) {
        assert.deepEqual(Buffer.from(await (await request(doc.signedUrl)).arrayBuffer()), VALID_PDF_BUF);
        assert.equal((await request(download)).headers.get('content-type'), 'application/pdf');
        const control = await request('/kill-switch/login', {key}, 302);
        const session = control.headers.get('set-cookie');
        assert.ok(session.startsWith('vsa_kill_session=') && session.includes('Secure') && session.includes('HttpOnly'));
        await request('/kill-switch/set?enable=false', {}, 302, {Cookie:session.split(';')[0]});
      } else {
        assert.equal(doc.signedUrl, null);
        assert.equal(job.downloadUrl, null);
        await request(documents, {}, 503);
        await request('/api/documents/' + doc.docUid + '/signed-url', undefined, 503);
        await request('/api/documents/' + doc.docUid + '/file', undefined, 503);
        await request('/api/bulk-jobs', {employeeIds:[id]}, 503);
        await request(download, undefined, 503);
      }
    } finally {
      if (app.exitCode === null) app.kill('SIGTERM');
      await exit;
      for (const value of [short, valid, env.JWT_SECRET, target.password]) assert.ok(!log.includes(value));
    }
  }
  console.log('PASS Render startup over verified PostgreSQL TLS, origin, login and private files with and without mounts');
  console.log('PASS invalid and missing control keys locked, valid session accepted, disabled site preserved on restart');
};
