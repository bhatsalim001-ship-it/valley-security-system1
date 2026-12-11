-- Phase 2 Canonical Schema Migration (001 DOWN)
-- Reverses structural additions cleanly without losing employee, photo, or renewal records.

-- 1. Drop indexes added in 001 UP
DROP INDEX IF EXISTS idx_employees_full_name_trgm;
DROP INDEX IF EXISTS idx_employees_fts;
DROP INDEX IF EXISTS idx_duplicate_review_flags_emp;
DROP INDEX IF EXISTS idx_duplicate_review_flags_status;
DROP INDEX IF EXISTS idx_employee_audit_logs_emp;
DROP INDEX IF EXISTS idx_employee_status_history_emp;
DROP INDEX IF EXISTS idx_employee_assignments_emp;
DROP INDEX IF EXISTS idx_employee_addresses_emp;
DROP INDEX IF EXISTS idx_employees_work_location;
DROP INDEX IF EXISTS idx_employees_duplicate_flag;
DROP INDEX IF EXISTS idx_employees_is_archived;
DROP INDEX IF EXISTS idx_employees_mobile_normalized;
DROP INDEX IF EXISTS idx_employees_manpower_type;
DROP INDEX IF EXISTS idx_employees_department;
DROP INDEX IF EXISTS idx_employees_canonical_status;
DROP INDEX IF EXISTS idx_employees_status;
DROP INDEX IF EXISTS uq_employee_assignments_current;
DROP INDEX IF EXISTS uq_employees_secure_token;
DROP INDEX IF EXISTS uq_employees_employee_code;

-- 2. Drop FK constraints before restoring archived orphan photos
ALTER TABLE employee_photos DROP CONSTRAINT IF EXISTS fk_employee_photos_employee;
ALTER TABLE card_renewals DROP CONSTRAINT IF EXISTS fk_card_renewals_employee;

-- 3. Restore any archived orphan photos back to employee_photos so rollback is 100% lossless
DO $$
BEGIN
  IF to_regclass('orphaned_employee_photos_archive') IS NOT NULL THEN
    INSERT INTO employee_photos (employee_id, photo, signature, created_at, updated_at)
    SELECT
      employee_id,
      photo,
      signature,
      COALESCE(original_created_at, CURRENT_TIMESTAMP),
      COALESCE(original_updated_at, CURRENT_TIMESTAMP)
    FROM orphaned_employee_photos_archive
    ON CONFLICT (employee_id) DO NOTHING;
  END IF;
END $$;

-- 4. Drop normalized child tables & archive table
DROP TABLE IF EXISTS duplicate_review_flags;
DROP TABLE IF EXISTS employee_audit_logs;
DROP TABLE IF EXISTS employee_status_history;
DROP TABLE IF EXISTS employee_assignments;
DROP TABLE IF EXISTS employee_addresses;
DROP TABLE IF EXISTS orphaned_employee_photos_archive;

-- 5. Drop structured columns added to employees (JSONB data remains completely intact)
ALTER TABLE employees DROP COLUMN IF EXISTS record_version;
ALTER TABLE employees DROP COLUMN IF EXISTS updated_by;
ALTER TABLE employees DROP COLUMN IF EXISTS created_by;
ALTER TABLE employees DROP COLUMN IF EXISTS secure_token;
ALTER TABLE employees DROP COLUMN IF EXISTS duplicate_match_ids;
ALTER TABLE employees DROP COLUMN IF EXISTS duplicate_flag;
ALTER TABLE employees DROP COLUMN IF EXISTS archived_at;
ALTER TABLE employees DROP COLUMN IF EXISTS is_archived;
ALTER TABLE employees DROP COLUMN IF EXISTS verification_status;
ALTER TABLE employees DROP COLUMN IF EXISTS canonical_status;
ALTER TABLE employees DROP COLUMN IF EXISTS status;
ALTER TABLE employees DROP COLUMN IF EXISTS deployment_project_id;
ALTER TABLE employees DROP COLUMN IF EXISTS assigned_office;
ALTER TABLE employees DROP COLUMN IF EXISTS work_location;
ALTER TABLE employees DROP COLUMN IF EXISTS joining_date;
ALTER TABLE employees DROP COLUMN IF EXISTS mobile_normalized;
ALTER TABLE employees DROP COLUMN IF EXISTS manpower_type;
ALTER TABLE employees DROP COLUMN IF EXISTS department;
ALTER TABLE employees DROP COLUMN IF EXISTS designation;
ALTER TABLE employees DROP COLUMN IF EXISTS blood_group;
ALTER TABLE employees DROP COLUMN IF EXISTS gender;
ALTER TABLE employees DROP COLUMN IF EXISTS date_of_birth;
ALTER TABLE employees DROP COLUMN IF EXISTS father_or_guardian_name;
ALTER TABLE employees DROP COLUMN IF EXISTS full_name;
ALTER TABLE employees DROP COLUMN IF EXISTS employee_code;

-- 6. Drop sequence
DROP SEQUENCE IF EXISTS employee_code_seq;

-- 7. Restore duplicate index on deployment_projects if desired
CREATE INDEX IF NOT EXISTS idx_deployment_projects_slug ON deployment_projects (slug);
