'use strict';

const { serializeLocalWrite } = require('./localWrites');
const employees = require('./employees');
const cards = require('./cards');
const security = require('./security');

function stale() {
  return Object.assign(Error('Employee changed while saving. Reload the profile and retry.'), { statusCode: 409 });
}

// Media conversion happens before this operation. Compare the original snapshot
// again under lock so a slow edit cannot overwrite a newer approval or deletion.
async function saveProfile(ctx, previous, next, media, req) {
  const id = previous.id;
  const actorEmail = req.user.email;
  const actorRole = req.user.canonicalRole;
  const changeMedia = media.updatePhoto || media.updateSignature;

  async function persist(store) {
    const duplicates = await employees.detectEmployeeDuplicates(store, next, {
      excludeId: id, persistFlag: true
    });
    next.duplicateFlag = duplicates.duplicateFlag;
    next.duplicateMatchIds = duplicates.duplicateMatchIds;
    if (store.usePostgres) {
      await store.pool.query('UPDATE employees SET data=$2, updated_at=NOW() WHERE id=$1', [id, next]);
    }
    await employees.persistEmployeeNormalizedData(store, next, {
      previousEmp: previous, action: 'UPDATE', actorEmail, actorRole,
      sourceEndpoint: 'PUT /api/employees/:id'
    });
    if (next.canonicalStatus === 'ACTIVE' && !next.isArchived) {
      await cards.activatePendingCardsForEmployees(store, id);
    }
    await security.recordAuditLog(store, {
      actorEmail, actorRole, action: 'EMPLOYEE_UPDATED', targetType: 'employee', targetId: id,
      details: 'Updated employee profile',
      metadata: { previousStatus: previous.status, newStatus: next.status,
        photoUpdated: media.updatePhoto, signatureUpdated: media.updateSignature },
      req
    });
  }

  if (ctx.usePostgres) {
    const client = await ctx.pool.connect();
    try {
      await client.query('BEGIN');
      const current = await client.query(
        'SELECT id FROM employees WHERE id=$1 AND data=$2::jsonb FOR UPDATE', [id, previous]);
      if (!current.rowCount) throw stale();
      if (changeMedia) {
        await client.query(`INSERT INTO employee_photos (employee_id, photo, signature) VALUES ($1,$2,$3)
          ON CONFLICT (employee_id) DO UPDATE SET
            photo=CASE WHEN $4 THEN EXCLUDED.photo ELSE employee_photos.photo END,
            signature=CASE WHEN $5 THEN EXCLUDED.signature ELSE employee_photos.signature END,
            updated_at=NOW()`, [id, media.photoBase64, media.signatureBase64, media.updatePhoto, media.updateSignature]);
      }
      await persist({ usePostgres: true, pool: client, strictAudit: true });
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    return;
  }

  return serializeLocalWrite(async () => {
    const db = ctx.readLocalDb();
    const index = db.employees.findIndex(row => row.id === id);
    if (index < 0 || JSON.stringify(db.employees[index]) !== JSON.stringify(previous)) throw stale();
    db.employees[index] = next;
    await persist({ usePostgres: false, readLocalDb: () => db, writeLocalDb: () => {}, strictAudit: true });
    if (!changeMedia) return ctx.writeLocalDb(db);
    const original = ctx.readPhotosDb();
    const record = { ...original[id] };
    for (const [field, changed, value] of [
      ['photo', media.updatePhoto, media.photoBase64], ['signature', media.updateSignature, media.signatureBase64]
    ]) {
      if (!changed) continue;
      if (value) record[field] = value;
      else delete record[field];
    }
    const photos = { ...original, [id]: record };
    if (ctx.writeLocalPair) return ctx.writeLocalPair(db, photos);
    ctx.writePhotosDb(photos);
    try {
      ctx.writeLocalDb(db);
    } catch (error) {
      ctx.writePhotosDb(original);
      throw error;
    }
  });
}

module.exports = { saveProfile };
