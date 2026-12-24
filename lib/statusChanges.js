'use strict';

const employees = require('./employees');
const cards = require('./cards');
const security = require('./security');

const { serializeLocalWrite } = require('./localWrites');

async function changeEmployeeStatus(ctx, options) {
  const { employeeIds, projectId, status } = options;
  const normalized = employees.normalizeEmployeeStatus(status);
  if (typeof status !== 'string' || !status.trim() || !normalized.valid ||
      !(employeeIds === null && projectId && status === 'Active') &&
      (!Array.isArray(employeeIds) || !employeeIds.length)) {
    throw new Error('Invalid employee status selection');
  }
  if (!ctx.usePostgres) {
    return serializeLocalWrite(async () => {
      const db = ctx.readLocalDb();
      const staged = { usePostgres: false, readLocalDb: () => db, writeLocalDb: () => {}, strictAudit: true };
      const result = await applyChanges(staged, options, normalized);
      if (result.ids.length) ctx.writeLocalDb(db);
      return result;
    });
  }

  const client = await ctx.pool.connect();
  try {
    await client.query('BEGIN');
    const result = await applyChanges({ usePostgres: true, pool: client, strictAudit: true }, options, normalized);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function applyChanges(ctx, options, { status, canonicalStatus, isArchived }) {
  const { employeeIds, projectId, projectName, archive, reason, req, pendingOnly, pendingDepartment, rejectionReason } = options;
  const actorEmail = req?.user?.email || 'system';
  const actorRole = req?.user?.canonicalRole || 'ADMIN';
  const approval = projectId && status === 'Active';
  const action = approval ? 'DEPLOYMENT_BULK_APPROVED' : archive ? 'EMPLOYEE_ARCHIVED' : 'EMPLOYEE_BULK_STATUS';
  const db = ctx.usePostgres ? null : ctx.readLocalDb();
  const selection = employeeIds && new Set(employeeIds);
  // Lock overlapping batches in the same order. Recheck eligibility on the locked version.
  const rows = db ? db.employees : (await ctx.pool.query(
    `SELECT id, data FROM employees
     WHERE ($1::text[] IS NULL OR id = ANY($1))
       AND ($2::text IS NULL OR (data->>'deployment_project_id' = $2 AND data->>'status' = 'Pending'))
     ORDER BY id FOR UPDATE`, [employeeIds, projectId || null]
  )).rows.map(row => ({ ...row.data, id: row.id }));
  // Validate the entire reviewed set after taking the row locks. A missing,
  // reassigned or decided application cancels the batch before any change.
  if (pendingOnly) {
    const eligible = rows.filter(row => selection.has(row.id) && row.status === 'Pending' &&
      !row.isArchived && (!row.canonicalStatus || row.canonicalStatus === 'PENDING') &&
      (!pendingDepartment || row.department === pendingDepartment));
    if (eligible.length !== selection.size) {
      throw Object.assign(new Error('Refresh the onboarding selection.'), { code: 'STALE_INBOX' });
    }
  }
  const ids = [], notices = [];
  const now = new Date().toISOString();
  let archived;
  for (const previous of rows) {
    if (selection && !selection.has(previous.id)) continue;
    if (projectId && (previous.status !== 'Pending' || previous.isArchived ||
        previous.deployment_project_id !== projectId)) continue;
    const next = {
      ...previous, status, canonicalStatus, isArchived, updatedAt: now,
      verificationStatus: canonicalStatus === 'ACTIVE' ? 'VERIFIED' :
        canonicalStatus === 'REJECTED' ? 'REJECTED' : 'PENDING',
      archivedAt: isArchived ? previous.archivedAt || now : null
    };
    if (approval || (pendingOnly && status === 'Active')) next.approvedAt = now;
    if (pendingOnly && status === 'Rejected') {
      next.rejectionReason = rejectionReason;
      next.rejectionDate = now.slice(0, 10);
    }
    if (archive) {
      next.archiveReason = reason;
      archived = next;
    }
    if (!db) {
      await ctx.pool.query(
        `UPDATE employees SET data=$2, status=$3, canonical_status=$4, verification_status=$5,
          is_archived=$6, archived_at=$7, updated_by=$8, updated_at=NOW(),
          record_version=COALESCE(record_version,1)+1 WHERE id=$1`,
        [next.id, next, status, canonicalStatus, next.verificationStatus, isArchived, next.archivedAt, actorEmail]);
    }
    await employees.persistEmployeeNormalizedData(ctx, next, {
      previousEmp: previous, statusOnly: true, actorEmail, actorRole,
      action: archive ? 'ARCHIVE' : 'UPDATE', reason: reason || action,
      sourceEndpoint: 'POST ' + (req?.route?.path || action)
    });
    if (db) Object.assign(previous, next);
    ids.push(next.id);
    if (approval || pendingOnly) {
      const args = approval
        ? ['EMPLOYEE_APPROVED', next.id, next.name, next.department || 'IUST',
          `Deployment guard ${next.name} (${next.id}) approved for project ${projectName || projectId}.`]
        : ['EMPLOYEE_UPDATED', next.id, next.name, next.department || 'General',
          `Onboarding profile ${next.name} (${next.id}) ${status === 'Active' ? 'approved' : 'rejected'}.`];
      if (db) {
        db.notifications ||= [];
        db.notifications.unshift({
          id: Math.max(Date.now(), Number(db.notifications[0]?.id || 0) + 1),
          type: args[0], employee_id: next.id, employee_name: next.name,
          department: args[3], message: args[4], is_read: false, created_at: now
        });
        if (db.notifications.length > 100) db.notifications.length = 100;
      } else {
        await ctx.pool.query(`INSERT INTO activity_notifications
          (type, employee_id, employee_name, department, message) VALUES ($1,$2,$3,$4,$5)`, args);
      }
      notices.push(args);
    }
  }
  if (ids.length && canonicalStatus === 'ACTIVE') await cards.activatePendingCardsForEmployees(ctx, ids);
  if (ids.length) await security.recordAuditLog(ctx, {
    actorEmail, actorRole, action, req,
    targetType: approval ? 'deployment_project' : 'employee',
    targetId: approval ? projectId : archive ? ids[0] : status,
    details: `${action}: ${ids.length} employee(s) set to ${status}`,
    metadata: approval ? { approvedCount: ids.length, approvedIds: ids.slice(0, 50) } :
      { reason, targetStatus: status, canonicalStatus, count: ids.length, employeeIds: ids.slice(0, 50) }
  });
  return { ids, notices, archived };
}

module.exports = { changeEmployeeStatus };
