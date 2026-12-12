-- Phase 5 (P5-01): Authoritative ID Cards, Revocations & Verification Audit Schema (UP)

CREATE TABLE IF NOT EXISTS id_cards (
    id BIGSERIAL PRIMARY KEY,
    card_uid TEXT NOT NULL UNIQUE,
    employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    card_number INT NOT NULL DEFAULT 1,
    template_id TEXT,
    template_version_id BIGINT,
    qr_token TEXT NOT NULL,
    qr_token_hash TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'ACTIVE',
    issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    validity_years INT NOT NULL DEFAULT 3,
    issued_by TEXT NOT NULL DEFAULT 'system',
    replaced_by_card_id BIGINT,
    revoked_at TIMESTAMPTZ,
    revoked_by TEXT,
    revocation_reason TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_id_cards_emp_card_num UNIQUE (employee_id, card_number),
    CONSTRAINT chk_id_cards_status CHECK (status IN ('ACTIVE', 'EXPIRED', 'REVOKED', 'REPLACED', 'SUSPENDED', 'PENDING'))
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_id_cards_single_active_per_emp
    ON id_cards (employee_id)
    WHERE status = 'ACTIVE';

CREATE UNIQUE INDEX IF NOT EXISTS uq_id_cards_active_qr_token
    ON id_cards (qr_token)
    WHERE status = 'ACTIVE';

CREATE INDEX IF NOT EXISTS idx_id_cards_emp_num
    ON id_cards (employee_id, card_number DESC);

CREATE INDEX IF NOT EXISTS idx_id_cards_token_hash
    ON id_cards (qr_token_hash);

CREATE TABLE IF NOT EXISTS id_card_revocations (
    id BIGSERIAL PRIMARY KEY,
    card_id BIGINT NOT NULL REFERENCES id_cards(id) ON DELETE CASCADE,
    employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    reason_code TEXT NOT NULL DEFAULT 'ADMIN_REVOKED',
    reason_details TEXT,
    revoked_by TEXT NOT NULL DEFAULT 'system',
    replaced_by_card_id BIGINT REFERENCES id_cards(id) ON DELETE SET NULL,
    revoked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_id_card_revocations_emp
    ON id_card_revocations (employee_id, revoked_at DESC);

CREATE TABLE IF NOT EXISTS id_card_verifications (
    id BIGSERIAL PRIMARY KEY,
    card_id BIGINT REFERENCES id_cards(id) ON DELETE SET NULL,
    employee_id TEXT,
    verdict TEXT NOT NULL,
    token_matched BOOLEAN NOT NULL DEFAULT FALSE,
    source_channel TEXT NOT NULL DEFAULT 'QR_WEB',
    client_ip TEXT,
    user_agent TEXT,
    verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_id_card_verifications_emp_time
    ON id_card_verifications (employee_id, verified_at DESC);

CREATE INDEX IF NOT EXISTS idx_id_card_verifications_time
    ON id_card_verifications (verified_at DESC);

-- Idempotent Backfill from employees (preserving active QR tokens & retiring expired cards accurately)
DO $$
DECLARE
    rec RECORD;
    v_data JSONB;
    v_raw_date TEXT;
    v_issued_at TIMESTAMPTZ;
    v_validity_years INT;
    v_expires_at TIMESTAMPTZ;
    v_token TEXT;
    v_token_hash TEXT;
    v_status TEXT;
    v_canonical TEXT;
    v_uid TEXT;
    v_dmy TEXT[];
BEGIN
    FOR rec IN
        SELECT
            e.id,
            e.data,
            e.secure_token,
            e.canonical_status,
            e.is_archived,
            e.created_at
        FROM employees e
        WHERE NOT EXISTS (
            SELECT 1 FROM id_cards c WHERE c.employee_id = e.id
        )
        ORDER BY e.id ASC
    LOOP
        v_data := COALESCE(rec.data, '{}'::jsonb);

        -- Match computeCardExpiryDate precedence: cardIssueDate -> joiningDate -> created_at -> NOW()
        v_issued_at := NULL;
        FOR v_raw_date IN
            SELECT val FROM (
                VALUES
                    (NULLIF(BTRIM(v_data->>'cardIssueDate'), '')),
                    (NULLIF(BTRIM(v_data->>'joiningDate'), '')),
                    (NULLIF(BTRIM(v_data->>'joinDate'), ''))
            ) AS t(val)
            WHERE val IS NOT NULL
        LOOP
            BEGIN
                IF v_raw_date ~ '^\d{4}-\d{2}-\d{2}' THEN
                    v_issued_at := substring(v_raw_date from 1 for 10)::date::timestamptz;
                ELSIF v_raw_date ~ '^\d{2}[/-]\d{2}[/-]\d{4}$' THEN
                    v_dmy := regexp_match(v_raw_date, '^(\d{2})[/-](\d{2})[/-](\d{4})$');
                    v_issued_at := make_date(v_dmy[3]::int, v_dmy[2]::int, v_dmy[1]::int)::timestamptz;
                ELSE
                    v_issued_at := v_raw_date::timestamptz;
                END IF;
                EXIT WHEN v_issued_at IS NOT NULL;
            EXCEPTION WHEN OTHERS THEN
                v_issued_at := NULL;
            END;
        END LOOP;

        IF v_issued_at IS NULL THEN
            v_issued_at := COALESCE(rec.created_at::timestamptz, NOW());
        END IF;

        IF COALESCE(v_data->>'cardValidity', '') ~ '^\d+$' THEN
            v_validity_years := GREATEST(1, LEAST(10, (v_data->>'cardValidity')::int));
        ELSE
            v_validity_years := 3;
        END IF;

        v_expires_at := v_issued_at + make_interval(years => v_validity_years);

        v_token := COALESCE(
            NULLIF(BTRIM(rec.secure_token), ''),
            NULLIF(BTRIM(v_data->>'secureToken'), ''),
            md5(rec.id || '-p5-' || random()::text || '-' || clock_timestamp()::text)
        );

        -- Keep employees.secure_token synced if backfilled
        UPDATE employees
        SET secure_token = v_token
        WHERE id = rec.id AND (secure_token IS NULL OR BTRIM(secure_token) = '');

        v_token_hash := encode(sha256(convert_to(v_token, 'UTF8')), 'hex');
        v_canonical := UPPER(COALESCE(NULLIF(BTRIM(rec.canonical_status), ''), NULLIF(BTRIM(v_data->>'status'), ''), 'ACTIVE'));

        IF v_canonical IN ('PENDING', 'PENDING VERIFICATION', 'DOCUMENTS_INCOMPLETE', 'DOCUMENTS INCOMPLETE') THEN
            v_status := 'PENDING';
        ELSIF v_expires_at <= NOW() THEN
            v_status := 'EXPIRED';
        ELSE
            v_status := 'ACTIVE';
        END IF;

        v_uid := 'CARD-' || regexp_replace(rec.id, '[^A-Za-z0-9_-]', '-', 'g') || '-01';

        INSERT INTO id_cards (
            card_uid, employee_id, card_number, template_id, template_version_id,
            qr_token, qr_token_hash, status, issued_at, expires_at, validity_years,
            issued_by, metadata
        )
        VALUES (
            v_uid,
            rec.id,
            1,
            NULLIF(BTRIM(v_data->>'cardTemplateId'), ''),
            NULL,
            v_token,
            v_token_hash,
            v_status,
            v_issued_at,
            v_expires_at,
            v_validity_years,
            'migration_003',
            jsonb_build_object(
                'backfilled', TRUE,
                'sourceStatus', COALESCE(v_data->>'status', 'Active'),
                'usedCardIssueDate', (NULLIF(BTRIM(v_data->>'cardIssueDate'), '') IS NOT NULL)
            )
        )
        ON CONFLICT (employee_id, card_number) DO NOTHING;
    END LOOP;
END $$;
