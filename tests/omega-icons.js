'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const sharp = require('sharp');
const { startIsolatedServer } = require('./lib/testEnv');

async function run() {
  assert.equal(process.env.VSA_TEST_MODE, '1');
  assert.ok(!process.env.DATABASE_URL && !process.env.TEST_DATABASE_URL);
  const fixture = await startIsolatedServer({ port: 4478 });
  try {
    const get = path => fetch(fixture.baseUrl + path, { redirect: 'manual' });
    const manifest = await (await get('/manifest.json')).json();
    assert.deepEqual(manifest.icons.map(i => i.sizes), ['192x192', '512x512']);
    for (const icon of manifest.icons) {
      const response = await get(icon.src);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('content-type'), 'image/png');
      const bytes = Buffer.from(await response.arrayBuffer());
      assert.ok(bytes.equals(fs.readFileSync('public' + icon.src)));
      const { width, height } = await sharp(bytes).metadata();
      assert.equal(icon.sizes, width + 'x' + height);
    }
    const favicon = await get('/favicon.ico');
    assert.equal(favicon.status, 200);
    assert.ok(Buffer.from(await favicon.arrayBuffer()).equals(fs.readFileSync('public/favicon.ico')));
    const staff = await get('/index.html');
    assert.equal(staff.status, 302);
    assert.equal(staff.headers.get('location'), '/login.html');
    console.log('PASS public manifest icon sizes, exact favicon bytes and anonymous staff redirect');
  } finally {
    await fixture.stop();
  }
}
run().catch(err => { console.error(err); process.exitCode = 1; });
