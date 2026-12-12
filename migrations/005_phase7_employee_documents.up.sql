-- Phase 7 (P7-01): Private Employee Document Vault, Categories & Versioned Compliance Schema (UP)

CREATE TABLE IF NOT EXISTS document_categories (
    code TEXT PRIMARY KEY,
    display_name TEXT NOT NULL,
    description TEXT,
    is_mandatory BOOLEAN NOT NULL DEFAULT FALSE,
    required_for_doc_complete BOOLEAN NOT NULL DEFAULT FALSE,
    allowed_mime_types JSONB NOT NULL DEFAULT '["application/pdf","image/jpeg","image/png","image/webp"]'::jsonb,
    max_size_bytes BIGINT NOT NULL DEFAULT 10485760,
    requires_expiry BOOLEAN NOT NULL DEFAULT FALSE,
    sort_order INT NOT NULL DEFAULT 100,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO document_categories (
    code, display_name, description, is_mandatory, required_for_doc_complete,
    allowed_mime_types, max_size_bytes, requires_expiry, sort_order
) VALUES
    ('aadhaar', 'Aadhaar Card', 'Government-issued Aadhaar identity document scan (PDF or Image).', TRUE, TRUE, '["application/pdf","image/jpeg","image/png","image/webp"]'::jsonb, 10485760, FALSE, 10),
    ('policeVerification', 'Police Verification Certificate', 'PSARA mandatory police character and antecedent clearance certificate.', TRUE, TRUE, '["application/pdf","image/jpeg","image/png","image/webp"]'::jsonb, 10485760, TRUE, 20),
    ('pan', 'PAN / Tax Identity Card', 'Permanent Account Number (PAN) or secondary identity verification.', FALSE, FALSE, '["application/pdf","image/jpeg","image/png","image/webp"]'::jsonb, 10485760, FALSE, 30),
    ('photo', 'Passport Photograph', 'Verified high-resolution guard portrait photograph.', TRUE, TRUE, '["image/jpeg","image/png","image/webp"]'::jsonb, 5242880, FALSE, 40),
    ('signature', 'Employee Signature', 'Specimen handwritten signature on plain white background.', FALSE, FALSE, '["image/jpeg","image/png","image/webp"]'::jsonb, 2097152, FALSE, 50),
    ('educational', 'Educational / Qualification Certificate', 'Schooling, training, or security guard certification records.', FALSE, FALSE, '["application/pdf","image/jpeg","image/png","image/webp"]'::jsonb, 10485760, FALSE, 60),
    ('medical', 'Medical Fitness Certificate', 'Annual physical and medical fitness clearance.', FALSE, FALSE, '["application/pdf","image/jpeg","image/png","image/webp"]'::jsonb, 10485760, TRUE, 70),
    ('contract', 'Appointment / Deployment Agreement', 'Signed employment or site deployment undertaking.', FALSE, FALSE, '["application/pdf","image/jpeg","image/png","image/webp"]'::jsonb, 10485760, TRUE, 80),
    ('other', 'Other Supporting Document', 'Additional compliance or operational verification document.', FALSE, FALSE, '["application/pdf","image/jpeg","image/png","image/webp"]'::jsonb, 10485760, FALSE, 90)
ON CONFLICT (code) DO UPDATE SET
    display_name = EXCLUDED.display_name,
    description = EXCLUDED.description,
    is_mandatory = EXCLUDED.is_mandatory,
    required_for_doc_complete = EXCLUDED.required_for_doc_complete,
    allowed_mime_types = EXCLUDED.allowed_mime_types,
    max_size_bytes = EXCLUDED.max_size_bytes,
    requires_expiry = EXCLUDED.requires_expiry,
    sort_order = EXCLUDED.sort_order;

CREATE TABLE IF NOT EXISTS employee_documents (
    id BIGSERIAL PRIMARY KEY,
    doc_uid TEXT NOT NULL UNIQUE,
    employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    category_code TEXT NOT NULL REFERENCES document_categories(code),
    version_number INT NOT NULL DEFAULT 1,
    is_current BOOLEAN NOT NULL DEFAULT TRUE,
    status TEXT NOT NULL DEFAULT 'UPLOADED',
    original_filename TEXT,
    stored_filename TEXT,
    storage_path TEXT,
    mime_type TEXT,
    detected_format TEXT,
    byte_size BIGINT NOT NULL DEFAULT 0,
    sha256_checksum TEXT,
    issued_by TEXT,
    expires_at DATE,
    notes TEXT,
    rejection_reason TEXT,
    uploaded_by TEXT NOT NULL DEFAULT 'system',
    uploaded_by_role TEXT DEFAULT 'ADMIN',
    verified_by TEXT,
    verified_at TIMESTAMPTZ,
    replaced_by_doc_id BIGINT REFERENCES employee_documents(id) ON DELETE SET NULL,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_emp_doc_version UNIQUE (employee_id, category_code, version_number),
    CONSTRAINT chk_emp_doc_status CHECK (
        status IN ('UPLOADED', 'VERIFIED', 'REJECTED', 'EXPIRED', 'MISSING', 'PENDING_REVIEW')
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_emp_doc_single_current
    ON employee_documents (employee_id, category_code)
    WHERE is_current = TRUE;

CREATE INDEX IF NOT EXISTS idx_emp_docs_emp_cat
    ON employee_documents (employee_id, category_code, version_number DESC);

CREATE INDEX IF NOT EXISTS idx_emp_docs_status
    ON employee_documents (status, is_current, created_at DESC);

-- Idempotent Baseline Backfill for legacy text document statuses (aadhaar, pan, policeVerification)
DO $$
DECLARE
    rec RECORD;
    cat_key TEXT;
    raw_val TEXT;
    mapped_status TEXT;
    v_doc_uid TEXT;
BEGIN
    FOR rec IN SELECT id, data FROM employees LOOP
        FOR cat_key IN SELECT unnest(ARRAY['aadhaar', 'policeVerification', 'pan']) LOOP
            raw_val := COALESCE(BTRIM(rec.data->'documents'->>cat_key), '');
            IF raw_val <> '' OR cat_key IN ('aadhaar', 'policeVerification') THEN
                IF LOWER(raw_val) IN ('verified', 'completed', 'approved') THEN
                    mapped_status := 'VERIFIED';
                ELSIF LOWER(raw_val) IN ('rejected', 'failed') THEN
                    mapped_status := 'REJECTED';
                ELSIF LOWER(raw_val) = 'expired' THEN
                    mapped_status := 'EXPIRED';
                ELSIF LOWER(raw_val) IN ('missing', 'not uploaded') THEN
                    mapped_status := 'MISSING';
                ELSIF LOWER(raw_val) = 'uploaded' THEN
                    mapped_status := 'UPLOADED';
                ELSE
                    mapped_status := 'PENDING_REVIEW';
                END IF;

                v_doc_uid := 'DOC-INIT-' || UPPER(LEFT(md5(rec.id || ':' || cat_key || ':v1'), 12));

                INSERT INTO employee_documents (
                    doc_uid, employee_id, category_code, version_number, is_current, status,
                    uploaded_by, uploaded_by_role, verified_by, verified_at, metadata
                )
                VALUES (
                    v_doc_uid,
                    rec.id,
                    cat_key,
                    1,
                    TRUE,
                    mapped_status,
                    'migration_005_backfill',
                    'SYSTEM',
                    CASE WHEN mapped_status = 'VERIFIED' THEN 'legacy_backfill' ELSE NULL END,
                    CASE WHEN mapped_status = 'VERIFIED' THEN NOW() ELSE NULL END,
                    jsonb_build_object('legacyStatus', raw_val, 'backfilled', TRUE, 'hasBinaryFile', FALSE)
                )
                ON CONFLICT (employee_id, category_code, version_number) DO NOTHING;
            END IF;
        END LOOP;
    END LOOP;
END $$;
