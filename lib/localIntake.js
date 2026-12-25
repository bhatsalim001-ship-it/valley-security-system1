'use strict';

const { serializeLocalWrite } = require('./localWrites');
const fs = require('node:fs');
const { createHash } = require('node:crypto');

function fingerprint(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

// A single writer owns both files. Only undo the exact media insert recorded
// here, and only while the employee store is still at its pre-commit version.
function recoverLocalIntake(ctx) {
  if (!fs.existsSync(ctx.journalPath)) return;
  const journal = JSON.parse(fs.readFileSync(ctx.journalPath, 'utf8'));
  const db = ctx.readLocalDb();
  const photos = ctx.readPhotosDb();
  const id = journal.id;
  const hasMedia = Object.hasOwn(photos, id);
  const matches = hasMedia && fingerprint(photos[id]) === journal.media;
  const saved = db.employees.find(row => row.id === id);
  if (journal.version !== 1 || typeof id !== 'string' || !id ||
      (saved ? !matches || fingerprint(saved) !== journal.employee :
        fingerprint(db) !== journal.before || (hasMedia && !matches))) {
    throw Object.assign(Error('Intake files disagree. Review the matched backup.'), { code: 'INTAKE_CONFLICT' });
  }
  if (!saved && hasMedia) {
    delete photos[id];
    ctx.writePhotosDb(photos);
  }
  fs.unlinkSync(ctx.journalPath);
}

function saveLocalIntake(ctx, employee, photo, saveIntake) {
  return serializeLocalWrite(() => commitIntake(ctx, employee, photo, saveIntake));
}

// Local deletion keeps historical records. Reusing a code would let a new
// employee inherit the previous holder's card, documents or audit history.
function assertLocalCodeAvailable(db, photos, id) {
  const matches = value => String(value || '').toUpperCase() === id.toUpperCase();
  const history = ['id_cards', 'employee_documents', 'employee_audit_logs', 'employee_status_history',
    'id_card_revocations', 'cardRenewals', 'duplicate_review_flags'];
  if (db.employees.some(row => matches(row.id)) || Object.hasOwn(photos, id) ||
      history.some(key => db[key]?.some(row => matches(row.employeeId ?? row.employee_id)))) {
    throw Object.assign(Error('Employee code already in use or linked to retained records.'), { statusCode: 409 });
  }
}

async function commitIntake(ctx, employee, photo, saveIntake) {
  recoverLocalIntake(ctx);
  const db = ctx.readLocalDb();
  const original = ctx.readPhotosDb();
  assertLocalCodeAvailable(db, original, employee.id);
  const before = photo && fingerprint(db);
  db.employees.push(employee);
  await saveIntake({ usePostgres: false, readLocalDb: () => db, writeLocalDb: () => {}, strictAudit: true });
  if (!photo) return ctx.writeLocalDb(db);

  const media = { photo, signature: '' };
  const journal = { version: 1, id: employee.id, before, employee: fingerprint(employee), media: fingerprint(media) };
  fs.writeFileSync(ctx.journalPath, JSON.stringify(journal), { flag: 'wx', mode: 0o600, flush: true });
  try {
    ctx.writePhotosDb({ ...original, [employee.id]: media });
    ctx.writeLocalDb(db);
  } catch (error) {
    recoverLocalIntake(ctx);
    throw error;
  }
  fs.unlinkSync(ctx.journalPath);
}

module.exports = { saveLocalIntake, recoverLocalIntake, assertLocalCodeAvailable };
