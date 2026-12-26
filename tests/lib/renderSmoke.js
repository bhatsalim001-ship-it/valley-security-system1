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
  for (const mounted of [false, true]) {
    const settings = mounted ? { ...env, ...dirs, PUBLIC_ORIGIN:'https://staff.example.invalid', TRUST_PROXY_HOPS:'0' } : env;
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
      const headers = { Origin: settings.PUBLIC_ORIGIN || env.RENDER_EXTERNAL_URL, 'Content-Type': 'application/json' };
      const request = async (route, body, status = 200, overrides = {}) => {
        const response = await fetch(base + route, {
          method: body ? 'POST' : 'GET', headers: { ...headers, ...overrides },
          body: JSON.stringify(body), signal: AbortSignal.timeout(5000)
        });
        assert.equal(response.status, status);
        if (status === 503) assert.match((await response.json()).error, /Private file storage/);
        return response;
      };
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
    }
  }
  console.log('PASS Render startup over verified PostgreSQL TLS, origin, login and private files with and without mounts');
};
