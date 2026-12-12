-- Phase 6 (P6-02): Async Bulk ID Card Operations & Partial Failure Tracking Schema (UP)

CREATE TABLE IF NOT EXISTS bulk_operations (
    id TEXT PRIMARY KEY,
    job_type TEXT NOT NULL DEFAULT 'ID_CARD_PDF_BATCH',
    status TEXT NOT NULL DEFAULT 'QUEUED',
    created_by TEXT NOT NULL DEFAULT 'system',
    created_by_role TEXT DEFAULT 'ADMIN',
    template_id TEXT,
    template_version_id BIGINT,
    output_mode TEXT NOT NULL DEFAULT 'a4-sheet',
    options JSONB NOT NULL DEFAULT '{}'::jsonb,
    total_items INT NOT NULL DEFAULT 0,
    processed_items INT NOT NULL DEFAULT 0,
    succeeded_items INT NOT NULL DEFAULT 0,
    failed_items INT NOT NULL DEFAULT 0,
    failures JSONB NOT NULL DEFAULT '[]'::jsonb,
    artifact_path TEXT,
    artifact_filename TEXT,
    artifact_size_bytes BIGINT,
    artifact_sha256 TEXT,
    error_message TEXT,
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_bulk_ops_status CHECK (
        status IN ('QUEUED', 'RUNNING', 'COMPLETED', 'COMPLETED_WITH_ERRORS', 'FAILED', 'CANCELLED')
    )
);

CREATE INDEX IF NOT EXISTS idx_bulk_ops_created_at
    ON bulk_operations (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_bulk_ops_status
    ON bulk_operations (status, created_at DESC);
