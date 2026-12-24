'use strict';

const assert = require('node:assert/strict');
const { saveProfile } = require('../lib/profileChanges');
const { normalizeEmployeePayload } = require('../lib/employees');

async function run() {
  const before = { id: 'VSA-1020', status: 'Pending', name: 'Synthetic Person', mobile: '9000000001' };
  const req = { user: { email: 'tester@example.invalid', canonicalRole: 'ADMIN' } };
  let db = { employees: [before, { id: 'VSA-1021', mobile: '9000000002' }],
    id_cards: [{ employeeId: before.id, status: 'PENDING' }] };
  let photos = { [before.id]: { photo: 'prior', signature: 'original' } };
  const original = structuredClone({ db, photos });
  const ctx = {
    readLocalDb: () => structuredClone(db), readPhotosDb: () => structuredClone(photos),
    writePhotosDb: value => { photos = value; },
    writeLocalDb: staged => {
      assert.equal(staged.duplicate_review_flags.length, 1);
      assert.equal(staged.id_cards[0].status, 'ACTIVE');
      assert.equal(staged.audit_logs[0].action, 'EMPLOYEE_UPDATED');
      throw Error('Rejected write');
    }
  };
  const update = name => saveProfile(ctx, before,
    normalizeEmployeePayload({ name, status: 'Active', mobile: '9000000002' }, before),
    { updatePhoto: true, photoBase64: 'updated' }, req);
  await assert.rejects(update('First Attempt'), /Rejected write/);
  assert.deepEqual({ db, photos }, original);
  ctx.writeLocalDb = value => { db = value; };
  const results = await Promise.allSettled([update('First Edit'), update('Stale Edit')]);
  assert.equal(results[0].status, 'fulfilled');
  assert.equal(results[1].reason.statusCode, 409);
  assert.equal(db.employees[0].name, 'First Edit');
  assert.equal(db.employee_status_history.length, 1);
  assert.equal(db.employee_audit_logs.length, 1);
  assert.equal(db.duplicate_review_flags.length, 1);
  assert.deepEqual(photos[before.id], { photo: 'updated', signature: 'original' });
  console.log('PASS refused edit rolls back media and flags, overlapping edits save once');
}

run().catch(error => { console.error(error); process.exitCode = 1; });
