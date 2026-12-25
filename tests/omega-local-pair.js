'use strict';

// Exercise process exits and offline restores exclusively in disposable stores.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, spawn } = require('node:child_process');
const { once } = require('node:events');
const { createLocalPair } = require('../lib/localPair');
const { assertLocalCodeAvailable } = require('../lib/localIntake');
const { startIsolatedServer, loginApi } = require('./lib/testEnv');
const { waitForHealth } = require('./lib/chromeCdp');

assert.equal(process.env.VSA_TEST_MODE, '1');
assert.ok(!process.env.DATABASE_URL && !process.env.TEST_DATABASE_URL);

const prior = { employees: [{ id: 'VSA-1010', name: 'Synthetic prior' }] };
const photos = { 'VSA-1010': { photo: 'prior', signature: 'original' } };
const revisions = {
  edit: [{ employees: [{ id: 'VSA-1010', name: 'Synthetic change' }] },
    { 'VSA-1010': { photo: 'changed', signature: 'original' } }],
  deletion: [{ employees: [] }, {}]
};
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const files = dir => [path.join(dir, 'db.json'), path.join(dir, 'photos.json')];

function interrupt(dir, operation, stage) {
  assert.equal(path.dirname(path.dirname(dir)), path.resolve(os.tmpdir()));
  assert.match(path.basename(path.dirname(dir)), /^omega-pairs-[a-zA-Z0-9]{6}$/);
  assert.match(path.basename(dir), /^source-[a-zA-Z0-9]{6}$/);
  const pair = createLocalPair(...files(dir));
  const rename = fs.renameSync;
  fs.renameSync = (from, to) => {
    rename(from, to);
    if (path.basename(to) === stage) process.exit(77);
  };
  pair.commit(...revisions[operation]);
}

function recovery(dir, operation, stage, mismatch) {
  const source = fs.mkdtempSync(path.join(dir, 'source-'));
  const restored = fs.mkdtempSync(path.join(dir, 'restore-'));
  const [db, media] = files(source);
  fs.writeFileSync(db, JSON.stringify(prior), { mode: 0o600 });
  fs.writeFileSync(media, JSON.stringify(photos), { mode: 0o600 });
  const child = spawnSync(process.execPath, [__filename, source, operation, stage]);
  assert.equal(child.status, 77, child.stderr.toString());
  // Copy the stopped writer's complete state to a different private directory.
  for (const name of fs.readdirSync(source)) {
    const original = path.join(source, name);
    assert.equal(fs.statSync(original).mode & 0o777, 0o600);
    fs.copyFileSync(original, path.join(restored, name));
  }
  const [dbCopy, mediaCopy] = files(restored);
  const journal = dbCopy + '.pair';
  assert.doesNotMatch(fs.readFileSync(journal, 'utf8'), /Synthetic|VSA-|changed|prior|original/);
  const pair = createLocalPair(dbCopy, mediaCopy);
  if (mismatch) {
    const target = path.join(restored, mismatch);
    fs.writeFileSync(target, '{"unexpected":true}');
    assert.throws(pair.recover, { code: 'LOCAL_PAIR_CONFLICT' });
    assert.throws(pair.assertReady, { code: 'LOCAL_PAIR_CONFLICT' });
    assert.throws(() => pair.commit(prior, photos), { code: 'LOCAL_PAIR_CONFLICT' });
    assert.deepEqual(read(target), { unexpected: true });
    assert.ok(fs.existsSync(journal));
    return;
  }
  pair.recover();
  pair.recover();
  const published = ['db.json', 'photos.json'].includes(stage);
  assert.deepEqual([read(dbCopy), read(mediaCopy)], published ? revisions[operation] : [prior, photos]);
  assert.deepEqual(fs.readdirSync(restored).sort(), ['db.json', 'photos.json']);
}

function refusedWrite(dir) {
  const [db, media] = files(dir);
  const pair = createLocalPair(db, media);
  pair.commit(prior, photos);
  const rename = fs.renameSync;
  try {
    fs.renameSync = (from, to) => {
      if (to === db) throw Error('Simulated refusal');
      rename(from, to);
    };
    assert.throws(() => pair.commit(...revisions.edit), /Simulated refusal/);
    assert.deepEqual([read(db), read(media)], [prior, photos]);
    fs.renameSync = (from, to) => {
      if (to === media) throw Error('Simulated media refusal');
      rename(from, to);
    };
    assert.throws(() => pair.commit(...revisions.edit), /Simulated media refusal/);
    assert.throws(pair.assertReady, { code: 'LOCAL_PAIR_CONFLICT' });
  } finally {
    fs.renameSync = rename;
  }
  pair.recover();
  assert.deepEqual([read(db), read(media)], revisions.edit);
}

async function restore(dir) {
  const fixture = await startIsolatedServer({ port: 4537 });
  const { baseUrl, users, passes, dbPath, photosPath } = fixture;
  const portrait = async color => 'data:image/png;base64,' + (await require('sharp')({
    create: { width: 32, height: 32, channels: 3, background: color }
  }).png().toBuffer()).toString('base64');
  const request = (headers, suffix, method, data) => fetch(baseUrl + '/api/employees' + suffix,
    { method, headers, body: JSON.stringify(data) });
  const destination = fs.mkdtempSync(path.join(dir, 'standby-'));
  const [db, media] = files(destination);
  let id, auditId;
  try {
    const { headers } = await loginApi(baseUrl, users[0].email, passes.superAdmin);
    const create = async name => {
      const response = await request(headers, '', 'POST', {
        name, status: 'Active', documents: { photo: await portrait('green') }
      });
      assert.equal(response.status, 201);
      return (await response.json()).id;
    };
    id = await create('Synthetic guard');
    const oldPhoto = read(photosPath)[id].photo;
    const change = await request(headers, '/' + id, 'PUT', {
      name: 'Synthetic revision', documents: { photo: await portrait('blue') }
    });
    assert.equal(change.status, 200);
    assert.notEqual(read(photosPath)[id].photo, oldPhoto);
    const single = await create('Single example');
    const bulk = await create('Bulk example');
    assert.equal((await request(headers, '/' + single, 'DELETE')).status, 200);
    assert.equal((await request(headers, '/bulk-delete', 'POST', { employeeIds: [bulk] })).status, 200);
    for (const reused of [single, bulk.toLowerCase()]) {
      assert.equal((await request(headers, '', 'POST', { id: reused, name: 'Different person' })).status, 409);
    }
    const stopped = once(fixture.serverProc, 'exit');
    fixture.serverProc.kill('SIGTERM');
    assert.equal((await stopped)[0], 0);
    fs.copyFileSync(dbPath, db);
    fs.copyFileSync(photosPath, media);
    const original = read(dbPath);
    assert.deepEqual(read(db), original);
    assert.deepEqual(read(media), read(photosPath));
    assert.deepEqual(Object.keys(read(media)), [id]);
    assert.deepEqual(original.employees.map(row => row.id), [id]);
    assert.equal(original.id_cards.filter(card => card.employeeId === id).length, 1);
    assert.ok(original.audit_logs.some(row => row.action === 'EMPLOYEE_DELETED' && row.target_id === single));
    assert.ok(original.audit_logs.some(row => row.action === 'EMPLOYEE_BULK_DELETED' && row.metadata.count === 1));
    auditId = original.audit_logs.find(row => row.action === 'EMPLOYEE_UPDATED').id;
  } finally {
    await fixture.stop();
  }
  const restored = spawn(process.execPath, ['server.js'], {
    env: { ...process.env, PORT: '4537', VSA_TEST_DB_PATH: db, VSA_TEST_PHOTOS_PATH: media },
    stdio: 'ignore'
  });
  try {
    await waitForHealth(baseUrl);
    const { headers } = await loginApi(baseUrl, users[0].email, passes.superAdmin);
    const employee = await request(headers, '/' + id, 'GET');
    assert.equal(employee.status, 200);
    assert.equal((await employee.json()).name, 'Synthetic revision');
    const photo = await request(headers, '/' + id + '/photo', 'GET');
    assert.equal(photo.status, 200);
    assert.equal(Buffer.from(await photo.arrayBuffer()).toString('base64'), read(media)[id].photo.split(',')[1]);
    assert.ok(read(db).audit_logs.some(row => row.id === auditId && row.action === 'EMPLOYEE_UPDATED'));
  } finally {
    if (restored.exitCode === null) {
      const stopped = once(restored, 'exit');
      restored.kill('SIGTERM');
      await stopped;
    }
  }
}

async function localImport() {
  const fixture = await startIsolatedServer({ port: 4538, extraEnv: { ALLOW_LOCAL_RESTORE: 'true' } });
  const { baseUrl, users, passes, dbPath, photosPath } = fixture;
  try {
    const { headers } = await loginApi(baseUrl, users[0].email, passes.superAdmin);
    const submit = employees => fetch(baseUrl + '/api/db/import', {
      method: 'POST', headers, body: JSON.stringify({ employees, users: [] })
    });
    const row = { id: 'VSA-9876', name: 'Synthetic import', documents: {
      photo: require('./lib/testEnv').TINY_PNG_DATA_URI
    } };
    const before = [read(dbPath), read(photosPath)];
    assert.equal((await submit([null])).status, 400);
    assert.equal((await submit([row, { ...row, id: row.id.toLowerCase() }])).status, 400);
    assert.equal((await submit([{ ...row, documents: { photo: '/api/employees/VSA-9876/photo' } }])).status, 400);
    assert.deepEqual([read(dbPath), read(photosPath)], before);
    assert.equal((await submit([row])).status, 200);
    assert.deepEqual(read(dbPath).users, before[0].users);
    assert.equal(read(dbPath).employees[0].documents.photo, '/api/employees/VSA-9876/photo');
    assert.equal(read(photosPath)[row.id].photo, row.documents.photo);
    await loginApi(baseUrl, users[0].email, passes.superAdmin);
  } finally {
    await fixture.stop();
  }
}

async function run() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omega-pairs-'));
  try {
    for (const operation of Object.keys(revisions)) {
      for (const stage of ['db.json.pair', 'photos.json.pending', 'db.json', 'photos.json']) {
        recovery(dir, operation, stage);
      }
      console.log('PASS interrupted ' + operation + ' before and after each rename, matched copy and repeat recovery');
    }
    for (const file of ['db.json', 'photos.json', 'photos.json.pending']) recovery(dir, 'edit', 'db.json', file);
    refusedWrite(dir);
    console.log('PASS refusal rollback, blocked divergent files and retry after storage repair');
    assert.throws(() => assertLocalCodeAvailable({ employees: [], employee_documents: [
      { employeeId: 'VSA-1010' }
    ] }, {}, 'vsa-1010'), { statusCode: 409 });
    assert.throws(() => assertLocalCodeAvailable({ employees: [] }, photos, 'VSA-1010'), { statusCode: 409 });
    await restore(dir);
    console.log('PASS staff create, edit, single and bulk removal, code reuse denial, offline copy, restart, admin login, card, photo and audit');
    await localImport();
    console.log('PASS opt-in isolated import rejects invalid records and missing media, preserves staff accounts and splits embedded photo');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[2]) interrupt(...process.argv.slice(2));
else run().catch(error => { console.error(error); process.exitCode = 1; });
