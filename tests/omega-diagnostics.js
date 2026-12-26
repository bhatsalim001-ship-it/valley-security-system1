'use strict';
const assert = require('node:assert/strict');
const { diagnostic } = require('../lib/diagnostics');
const { startIsolatedServer } = require('./lib/testEnv');

async function run() {
  assert.equal(process.env.VSA_TEST_MODE, '1');
  assert.ok(!process.env.TEST_DATABASE_URL && !process.env.DATABASE_URL);
  const marker = 'SyntheticPrivateMarker';
  const error = Object.assign(new Error(marker), { code: '23505', detail: marker, query: marker });
  assert.equal(diagnostic(error), 'unique constraint');
  assert.equal(diagnostic({code:'28P01', message:marker}), 'database authentication failed');
  assert.equal(diagnostic({code:'42P01', detail:marker}), 'missing table');
  assert.equal(diagnostic({code:'ERR_TLS_CERT_ALTNAME_INVALID', message:marker}), 'certificate hostname mismatch');
  assert.equal(diagnostic({ code: marker, message: marker }), 'operation failed');
  assert.equal(diagnostic(marker), 'operation failed');
  const f = await startIsolatedServer({ port: 4469 });
  let output = '';
  for (const stream of [f.serverProc.stdout, f.serverProc.stderr]) {
    stream.on('data', bytes => { output += bytes.toString(); });
  }
  try {
    const res = await fetch(f.baseUrl + '/api/public/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: marker, mobile: '9000000055' })
    });
    assert.equal(res.status, 200);
    const { employeeId } = await res.json();
    assert.ok(employeeId);
    await f.stop();
    assert.match(output, /Activity notification: NEW_REGISTRATION/);
    for (const value of [marker, employeeId, '9000000055']) assert.ok(!output.includes(value));
    console.log('PASS diagnostic categories and registration output omit private fields');
  } finally {
    if (f.serverProc.exitCode === null) await f.stop();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
