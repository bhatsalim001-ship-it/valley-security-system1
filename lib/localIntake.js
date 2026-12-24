'use strict';

// Stage the employee, initial card, duplicate flags and journals before publishing.
async function saveLocalIntake(ctx, employee, photo, saveIntake) {
  const db = ctx.readLocalDb();
  if (db.employees.some(row => row.id === employee.id)) throw Error('Employee ID already assigned');
  db.employees.push(employee);
  await saveIntake({ usePostgres: false, readLocalDb: () => db, writeLocalDb: () => {}, strictAudit: true });
  if (!photo) return ctx.writeLocalDb(db);

  const original = ctx.readPhotosDb();
  if (Object.hasOwn(original, employee.id)) throw Error('Employee media already exists');
  ctx.writePhotosDb({ ...original, [employee.id]: { photo, signature: '' } });
  try {
    ctx.writeLocalDb(db);
  } catch (error) {
    ctx.writePhotosDb(original);
    throw error;
  }
}

module.exports = { saveLocalIntake };
