-- Phase 2 Canonical Schema Migration (001 UP)
-- Safe, additive, idempotent reconstruction on top of live employees JSONB store.

-- 0. Remove duplicate index on deployment_projects (unique constraint already maintains deployment_projects_slug_key)
DROP INDEX IF EXISTS idx_deployment_projects_slug;

-- 1. Optional pg_trgm extension (fail-safe if restricted role on managed Postgres)
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_trgm;
EXCEPTION
  WHEN insufficient_privilege OR feature_not_supported OR undefined_file THEN
    RAISE NOTICE 'pg_trgm extension not enabled; continuing with standard FTS GIN indexes';
END $$;

-- 2. Quarantine orphaned employee_photos rows cleanly prior to adding FK constraint
CREATE TABLE IF NOT EXISTS orphaned_employee_photos_archive (
  employee_id TEXT PRIMARY KEY,
  photo TEXT,
  signature TEXT,
  original_created_at TIMESTAMP,
  original_updated_at TIMESTAMP,
  archived_reason TEXT NOT NULL DEFAULT 'ORPHANED_NO_PARENT_EMPLOYEE',
  archived_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO orphaned_employee_photos_archive (
  employee_id, photo, signature, original_created_at, original_updated_at, archived_reason
)
SELECT
  ep.employee_id,
  ep.photo,
  ep.signature,
  ep.created_at,
  ep.updated_at,
  'ORPHANED_NO_PARENT_EMPLOYEE'
FROM employee_photos ep
LEFT JOIN employees e ON e.id = ep.employee_id
WHERE e.id IS NULL
ON CONFLICT (employee_id) DO NOTHING;

DELETE FROM employee_photos ep
WHERE NOT EXISTS (
  SELECT 1 FROM employees e WHERE e.id = ep.employee_id
);

-- 3. Add FK constraints safely where missing
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'fk_employee_photos_employee'
      AND conrelid = 'employee_photos'::regclass
  ) THEN
    ALTER TABLE employee_photos
      ADD CONSTRAINT fk_employee_photos_employee
      FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'fk_card_renewals_employee'
      AND conrelid = 'card_renewals'::regclass
  ) THEN
    ALTER TABLE card_renewals
      ADD CONSTRAINT fk_card_renewals_employee
      FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE;
  END IF;
END $$;

-- 4. Atomic Employee Code Sequence seeded strictly above max existing VSA-XXXX across employees + photo archive
CREATE SEQUENCE IF NOT EXISTS employee_code_seq START WITH 1500;

SELECT setval(
  'employee_code_seq',
  GREATEST(
    1461,
    COALESCE(
      (
        SELECT MAX(NULLIF(regexp_replace(id_val, '[^0-9]', '', 'g'), '')::bigint)
        FROM (
          SELECT id AS id_val FROM employees
          UNION ALL
          SELECT employee_id AS id_val FROM employee_photos
          UNION ALL
          SELECT employee_id AS id_val FROM orphaned_employee_photos_archive
        ) all_ids
      ),
      1000
    )
  ),
  true
);

-- 5. Non-destructive canonical key normalization on existing JSONB payloads (fills canonical keys only if empty)
UPDATE employees
SET data = data || jsonb_strip_nulls(
  jsonb_build_object(
    'id', COALESCE(NULLIF(BTRIM(data->>'id'), ''), NULLIF(BTRIM(data->>'employeeId'), ''), id),
    'fullName', COALESCE(NULLIF(BTRIM(data->>'fullName'), ''), NULLIF(BTRIM(data->>'name'), ''), NULLIF(BTRIM(data->>'employeeName'), '')),
    'fatherName', COALESCE(NULLIF(BTRIM(data->>'fatherName'), ''), NULLIF(BTRIM(data->>'fatherOrGuardianName'), ''), NULLIF(BTRIM(data->>'guardianName'), '')),
    'mobile', COALESCE(NULLIF(BTRIM(data->>'mobile'), ''), NULLIF(BTRIM(data->>'phone'), ''), NULLIF(BTRIM(data->>'contactNo'), '')),
    'aadhaarNo', COALESCE(NULLIF(BTRIM(data->>'aadhaarNo'), ''), NULLIF(BTRIM(data->>'aadhaarNumber'), ''), NULLIF(BTRIM(data->>'aadharNo'), '')),
    'joiningDate', COALESCE(NULLIF(BTRIM(data->>'joiningDate'), ''), NULLIF(BTRIM(data->>'joinDate'), ''), NULLIF(BTRIM(data->>'dateOfJoining'), '')),
    'uanNo', COALESCE(NULLIF(BTRIM(data->>'uanNo'), ''), NULLIF(BTRIM(data->>'uanNumber'), ''), NULLIF(BTRIM(data->>'uan'), '')),
    'esicNo', COALESCE(NULLIF(BTRIM(data->>'esicNo'), ''), NULLIF(BTRIM(data->>'esicNumber'), ''), NULLIF(BTRIM(data->>'esic'), ''), NULLIF(BTRIM(data->>'ipno'), '')),
    'salaryMonth', COALESCE(NULLIF(BTRIM(data->>'salaryMonth'), ''), NULLIF(BTRIM(data->>'salary'), '')),
    'bankAccount', COALESCE(
      NULLIF(BTRIM(data->>'bankAccount'), ''),
      CASE WHEN jsonb_typeof(data->'bankDetails') = 'object' THEN
        COALESCE(NULLIF(BTRIM(data->'bankDetails'->>'accountNumber'), ''), NULLIF(BTRIM(data->'bankDetails'->>'accountNo'), ''))
      ELSE NULL END
    ),
    'bankName', COALESCE(
      NULLIF(BTRIM(data->>'bankName'), ''),
      CASE WHEN jsonb_typeof(data->'bankDetails') = 'object' THEN NULLIF(BTRIM(data->'bankDetails'->>'bankName'), '') ELSE NULL END
    ),
    'ifscCode', COALESCE(
      NULLIF(BTRIM(data->>'ifscCode'), ''),
      CASE WHEN jsonb_typeof(data->'bankDetails') = 'object' THEN
        COALESCE(NULLIF(BTRIM(data->'bankDetails'->>'ifscCode'), ''), NULLIF(BTRIM(data->'bankDetails'->>'ifsc'), ''))
      ELSE NULL END
    )
  )
)
WHERE data IS NOT NULL;

-- 6. Structured relational columns on employees table (keeping JSONB data synced)
ALTER TABLE employees ADD COLUMN IF NOT EXISTS employee_code TEXT;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS full_name TEXT;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS father_or_guardian_name TEXT;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS date_of_birth TEXT;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS gender TEXT;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS blood_group TEXT;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS designation TEXT;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS department TEXT;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS manpower_type TEXT;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS mobile_normalized TEXT;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS joining_date TEXT;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS work_location TEXT;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS assigned_office TEXT;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS deployment_project_id TEXT;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'Active';
ALTER TABLE employees ADD COLUMN IF NOT EXISTS canonical_status TEXT DEFAULT 'ACTIVE';
ALTER TABLE employees ADD COLUMN IF NOT EXISTS verification_status TEXT DEFAULT 'PENDING';
ALTER TABLE employees ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS archived_at TIMESTAMP;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS duplicate_flag BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS duplicate_match_ids JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS secure_token TEXT;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS created_by TEXT;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS updated_by TEXT;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS record_version INTEGER NOT NULL DEFAULT 1;

-- Backfill structured columns idempotently from employees.data
UPDATE employees
SET
  employee_code = COALESCE(NULLIF(BTRIM(employee_code), ''), id),
  full_name = COALESCE(NULLIF(BTRIM(data->>'fullName'), ''), NULLIF(BTRIM(data->>'name'), ''), NULLIF(BTRIM(full_name), '')),
  father_or_guardian_name = COALESCE(NULLIF(BTRIM(data->>'fatherName'), ''), NULLIF(BTRIM(data->>'fatherOrGuardianName'), ''), NULLIF(BTRIM(father_or_guardian_name), '')),
  date_of_birth = COALESCE(NULLIF(BTRIM(data->>'dob'), ''), NULLIF(BTRIM(data->>'dateOfBirth'), ''), NULLIF(BTRIM(date_of_birth), '')),
  gender = COALESCE(NULLIF(BTRIM(data->>'gender'), ''), NULLIF(BTRIM(gender), '')),
  blood_group = COALESCE(NULLIF(BTRIM(data->>'bloodGroup'), ''), NULLIF(BTRIM(blood_group), '')),
  designation = COALESCE(NULLIF(BTRIM(data->>'designation'), ''), NULLIF(BTRIM(designation), '')),
  department = COALESCE(NULLIF(BTRIM(data->>'department'), ''), NULLIF(BTRIM(department), '')),
  manpower_type = COALESCE(NULLIF(BTRIM(data->>'manpowerType'), ''), NULLIF(BTRIM(manpower_type), '')),
  mobile_normalized = COALESCE(
    NULLIF(
      CASE
        WHEN length(regexp_replace(COALESCE(data->>'mobile', data->>'phone', ''), '[^0-9]', '', 'g')) >= 10
          THEN right(regexp_replace(COALESCE(data->>'mobile', data->>'phone', ''), '[^0-9]', '', 'g'), 10)
        ELSE regexp_replace(COALESCE(data->>'mobile', data->>'phone', ''), '[^0-9]', '', 'g')
      END,
      ''
    ),
    mobile_normalized
  ),
  joining_date = COALESCE(NULLIF(BTRIM(data->>'joiningDate'), ''), NULLIF(BTRIM(joining_date), '')),
  work_location = COALESCE(NULLIF(BTRIM(data->>'workLocation'), ''), NULLIF(BTRIM(data->>'postingLocation'), ''), NULLIF(BTRIM(work_location), '')),
  assigned_office = COALESCE(NULLIF(BTRIM(data->>'assignedOffice'), ''), NULLIF(BTRIM(assigned_office), '')),
  deployment_project_id = COALESCE(NULLIF(BTRIM(data->>'deploymentProjectId'), ''), NULLIF(BTRIM(deployment_project_id), '')),
  status = COALESCE(NULLIF(BTRIM(data->>'status'), ''), NULLIF(BTRIM(status), ''), 'Active'),
  canonical_status = CASE LOWER(COALESCE(NULLIF(BTRIM(data->>'status'), ''), NULLIF(BTRIM(status), ''), 'active'))
    WHEN 'active' THEN 'ACTIVE'
    WHEN 'pending' THEN 'PENDING'
    WHEN 'pending verification' THEN 'PENDING'
    WHEN 'documents incomplete' THEN 'DOCUMENTS_INCOMPLETE'
    WHEN 'rejected' THEN 'REJECTED'
    WHEN 'suspended' THEN 'SUSPENDED'
    WHEN 'fired' THEN 'TERMINATED'
    WHEN 'terminated' THEN 'TERMINATED'
    WHEN 'left' THEN 'INACTIVE'
    WHEN 'inactive' THEN 'INACTIVE'
    WHEN 'archived' THEN 'INACTIVE'
    WHEN 'on leave' THEN 'ON_LEAVE'
    WHEN 'transferred' THEN 'TRANSFERRED'
    ELSE 'ACTIVE'
  END,
  verification_status = COALESCE(
    NULLIF(BTRIM(data->>'verificationStatus'), ''),
    CASE LOWER(COALESCE(data->>'status', 'active'))
      WHEN 'active' THEN 'VERIFIED'
      WHEN 'rejected' THEN 'REJECTED'
      ELSE COALESCE(verification_status, 'PENDING')
    END
  ),
  is_archived = COALESCE((data->>'isArchived')::boolean, LOWER(COALESCE(data->>'status', '')) = 'archived', is_archived, FALSE),
  secure_token = COALESCE(NULLIF(BTRIM(secure_token), ''), NULLIF(BTRIM(data->>'secureToken'), ''), md5(id || '-' || random()::text || '-' || clock_timestamp()::text))
WHERE employee_code IS NULL OR full_name IS NULL OR canonical_status IS NULL OR secure_token IS NULL;

-- Ensure unique constraints on employee_code and secure_token (safe deduplication if duplicate secure_token existed)
WITH dup_tokens AS (
  SELECT id, ROW_NUMBER() OVER (PARTITION BY secure_token ORDER BY created_at NULLS LAST, id) AS rn
  FROM employees
  WHERE secure_token IS NOT NULL AND secure_token <> ''
)
UPDATE employees e
SET secure_token = md5(e.id || '-dedup-' || random()::text || '-' || clock_timestamp()::text)
FROM dup_tokens d
WHERE e.id = d.id AND d.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS uq_employees_employee_code ON employees (employee_code) WHERE employee_code IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_employees_secure_token ON employees (secure_token) WHERE secure_token IS NOT NULL AND secure_token <> '';

-- 7. Normalized child tables with cascading foreign keys
CREATE TABLE IF NOT EXISTS employee_addresses (
  id SERIAL PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  address_type TEXT NOT NULL,
  address_line TEXT,
  village_or_city TEXT,
  district TEXT,
  state TEXT,
  pincode TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_employee_address_type UNIQUE (employee_id, address_type)
);

CREATE TABLE IF NOT EXISTS employee_assignments (
  id SERIAL PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  department TEXT,
  designation TEXT,
  manpower_type TEXT,
  client_name TEXT,
  work_location TEXT,
  assigned_office TEXT,
  deployment_project_id TEXT,
  effective_from TEXT,
  is_current BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_employee_assignments_current
  ON employee_assignments (employee_id)
  WHERE is_current = TRUE;

CREATE TABLE IF NOT EXISTS employee_status_history (
  id SERIAL PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status TEXT NOT NULL,
  canonical_status TEXT NOT NULL,
  reason TEXT,
  changed_by TEXT,
  changed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS employee_audit_logs (
  id SERIAL PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  changed_by TEXT,
  actor_role TEXT,
  changed_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
  before_snapshot JSONB,
  after_snapshot JSONB,
  source_endpoint TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS duplicate_review_flags (
  id SERIAL PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  matched_employee_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  signal_types JSONB NOT NULL DEFAULT '[]'::jsonb,
  severity TEXT NOT NULL DEFAULT 'MEDIUM',
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'OPEN',
  resolved_by TEXT,
  resolution_note TEXT,
  resolved_at TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 8. Idempotent backfill of addresses, current assignment, and initial status history
INSERT INTO employee_addresses (employee_id, address_type, address_line, pincode)
SELECT
  e.id,
  'permanent',
  COALESCE(NULLIF(BTRIM(e.data->>'permanentAddress'), ''), NULLIF(BTRIM(e.data->>'address'), '')),
  NULLIF(BTRIM(e.data->>'pincode'), '')
FROM employees e
WHERE COALESCE(NULLIF(BTRIM(e.data->>'permanentAddress'), ''), NULLIF(BTRIM(e.data->>'address'), '')) IS NOT NULL
ON CONFLICT (employee_id, address_type) DO NOTHING;

INSERT INTO employee_addresses (employee_id, address_type, address_line, pincode)
SELECT
  e.id,
  'current',
  NULLIF(BTRIM(e.data->>'currentAddress'), ''),
  NULLIF(BTRIM(e.data->>'pincode'), '')
FROM employees e
WHERE NULLIF(BTRIM(e.data->>'currentAddress'), '') IS NOT NULL
ON CONFLICT (employee_id, address_type) DO NOTHING;

INSERT INTO employee_assignments (
  employee_id, department, designation, manpower_type, client_name,
  work_location, assigned_office, deployment_project_id, effective_from, is_current
)
SELECT
  e.id,
  e.department,
  e.designation,
  e.manpower_type,
  NULLIF(BTRIM(e.data->>'clientName'), ''),
  e.work_location,
  e.assigned_office,
  e.deployment_project_id,
  e.joining_date,
  TRUE
FROM employees e
WHERE NOT EXISTS (
  SELECT 1 FROM employee_assignments ea WHERE ea.employee_id = e.id AND ea.is_current = TRUE
);

INSERT INTO employee_status_history (
  employee_id, from_status, to_status, canonical_status, reason, changed_by, metadata
)
SELECT
  e.id,
  NULL,
  COALESCE(e.status, 'Active'),
  COALESCE(e.canonical_status, 'ACTIVE'),
  'PHASE2_BASELINE_MIGRATION',
  'system-migration-001',
  jsonb_build_object('source', '001_phase2_canonical_schema')
FROM employees e
WHERE NOT EXISTS (
  SELECT 1 FROM employee_status_history esh WHERE esh.employee_id = e.id
);

-- 9. High-scale query indexes
CREATE INDEX IF NOT EXISTS idx_employees_status ON employees (status);
CREATE INDEX IF NOT EXISTS idx_employees_canonical_status ON employees (canonical_status);
CREATE INDEX IF NOT EXISTS idx_employees_department ON employees (department);
CREATE INDEX IF NOT EXISTS idx_employees_manpower_type ON employees (manpower_type);
CREATE INDEX IF NOT EXISTS idx_employees_mobile_normalized ON employees (mobile_normalized);
CREATE INDEX IF NOT EXISTS idx_employees_is_archived ON employees (is_archived);
CREATE INDEX IF NOT EXISTS idx_employees_duplicate_flag ON employees (duplicate_flag);
CREATE INDEX IF NOT EXISTS idx_employees_work_location ON employees (work_location);

CREATE INDEX IF NOT EXISTS idx_employee_addresses_emp ON employee_addresses (employee_id);
CREATE INDEX IF NOT EXISTS idx_employee_assignments_emp ON employee_assignments (employee_id);
CREATE INDEX IF NOT EXISTS idx_employee_status_history_emp ON employee_status_history (employee_id, changed_at DESC);
CREATE INDEX IF NOT EXISTS idx_employee_audit_logs_emp ON employee_audit_logs (employee_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_duplicate_review_flags_status ON duplicate_review_flags (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_duplicate_review_flags_emp ON duplicate_review_flags (employee_id);

CREATE INDEX IF NOT EXISTS idx_employees_fts ON employees USING GIN (
  to_tsvector(
    'simple',
    COALESCE(id, '') || ' ' ||
    COALESCE(full_name, '') || ' ' ||
    COALESCE(father_or_guardian_name, '') || ' ' ||
    COALESCE(designation, '') || ' ' ||
    COALESCE(department, '') || ' ' ||
    COALESCE(mobile_normalized, '') || ' ' ||
    COALESCE(work_location, '')
  )
);

DO $$
DECLARE
  trgm_schema TEXT;
BEGIN
  SELECT n.nspname INTO trgm_schema
  FROM pg_extension e
  JOIN pg_namespace n ON n.oid = e.extnamespace
  WHERE e.extname = 'pg_trgm'
  LIMIT 1;

  IF trgm_schema IS NOT NULL THEN
    EXECUTE format(
      'CREATE INDEX IF NOT EXISTS idx_employees_full_name_trgm ON employees USING GIN (full_name %I.gin_trgm_ops)',
      trgm_schema
    );
  END IF;
END $$;
