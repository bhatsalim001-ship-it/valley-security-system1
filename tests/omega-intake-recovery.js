'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { saveLocalIntake, recoverLocalIntake } = require('../lib/localIntake');

assert.equal(process.env.VSA_TEST_MODE, '1');
const employee = { id: 'VSA-1010', name: 'Synthetic applicant' };
const prior = { 'VSA-1009': { photo: 'existing' } };
function store(dir, stop) {
  const db = path.join(dir, 'data.json');
  const media = path.join(dir, 'media.json');
  return {
    journalPath: db + '.intake',
    readLocalDb: () => JSON.parse(fs.readFileSync(db)),
    readPhotosDb: () => JSON.parse(fs.readFileSync(media)),
    writeLocalDb(data) {
      fs.writeFileSync(db, JSON.stringify(data));
      if (stop === 'committed') process.exit(77);
    },
    writePhotosDb(data) {
      if (stop === 'prepared') process.exit(77);
      fs.writeFileSync(media, JSON.stringify(data));
      if (stop === 'media' || stop === 'conflict') process.exit(77);
    }
  };
}

if (process.argv[2]) {
  const ctx = store(process.argv[3], process.argv[2]);
  saveLocalIntake(ctx, employee, 'synthetic-portrait', async () => {});
} else {
  for (const stage of ['prepared', 'media', 'committed', 'conflict']) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omega-recovery-'));
    try {
      const ctx = store(dir);
      ctx.writeLocalDb({ employees: [] });
      ctx.writePhotosDb(prior);
      const child = spawnSync(process.execPath, [__filename, stage, dir]);
      assert.equal(child.status, 77, child.stderr.toString());
      const journal = fs.readFileSync(ctx.journalPath, 'utf8');
      assert.ok(!journal.includes(employee.name) && !journal.includes('synthetic-portrait'));
      assert.equal(fs.statSync(ctx.journalPath).mode & 0o777, 0o600);
      if (stage === 'conflict') {
        const changed = { ...prior, [employee.id]: { photo: 'unrelated change' } };
        ctx.writePhotosDb(changed);
        assert.throws(() => recoverLocalIntake(ctx), { code: 'INTAKE_CONFLICT' });
        assert.deepEqual(ctx.readPhotosDb(), changed);
        assert.ok(fs.existsSync(ctx.journalPath));
      } else {
        recoverLocalIntake(ctx);
        recoverLocalIntake(ctx);
        const committed = stage === 'committed';
        assert.deepEqual(ctx.readLocalDb().employees, committed ? [employee] : []);
        assert.deepEqual(ctx.readPhotosDb(), committed ?
          { ...prior, [employee.id]: { photo: 'synthetic-portrait', signature: '' } } : prior);
        assert.ok(!fs.existsSync(ctx.journalPath));
      }
      console.log('PASS interrupted intake', stage);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
}
