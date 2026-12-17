'use strict';
// Used only after the server checks test mode, a loopback DSN and an empty public schema.
// Do not mark this modified fixture as a real production migration.
module.exports = async function fixtureSchema(pool,migrator) {
  if(process.env.VSA_EMPTY_FIXTURE!=='1' || process.env.VSA_TEST_MODE!=='1') throw Error('Fixture isolated tests only.');
  for(const m of migrator.discoverMigrations()){
    const sql=m.upSql.replace(/^DROP INDEX IF EXISTS idx_deployment_projects_slug;/m,'')
      .replace(/^DELETE FROM employee_photos ep[\s\S]*?^\);/m,'');
    if(/^\s*(DELETE\s+FROM|DROP\s|TRUNCATE\s)/mi.test(sql)) throw Error('Unsafe fixture SQL.');
    await pool.query(sql);
  }
};
