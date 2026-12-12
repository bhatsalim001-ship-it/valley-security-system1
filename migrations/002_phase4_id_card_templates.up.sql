-- Phase 4 (P4-01): Unified ID Card Templates & Immutable Design Versions Schema (UP)

CREATE TABLE IF NOT EXISTS id_card_templates (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT,
    card_standard TEXT NOT NULL DEFAULT 'CR80',
    width_mm NUMERIC(6, 2) NOT NULL DEFAULT 85.60,
    height_mm NUMERIC(6, 2) NOT NULL DEFAULT 53.98,
    orientation TEXT NOT NULL DEFAULT 'horizontal',
    default_validity_years INT NOT NULL DEFAULT 3,
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    is_archived BOOLEAN NOT NULL DEFAULT FALSE,
    active_version_id BIGINT,
    legacy_data JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS id_card_design_versions (
    id BIGSERIAL PRIMARY KEY,
    template_id TEXT NOT NULL REFERENCES id_card_templates(id) ON DELETE CASCADE,
    version_number INT NOT NULL,
    orientation TEXT NOT NULL DEFAULT 'horizontal',
    card_standard TEXT NOT NULL DEFAULT 'CR80',
    width_mm NUMERIC(6, 2) NOT NULL DEFAULT 85.60,
    height_mm NUMERIC(6, 2) NOT NULL DEFAULT 53.98,
    canvas_width_px INT NOT NULL DEFAULT 500,
    canvas_height_px INT NOT NULL DEFAULT 320,
    unified_schema JSONB NOT NULL,
    checksum TEXT NOT NULL,
    created_by TEXT DEFAULT 'system',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_id_card_design_tpl_ver UNIQUE (template_id, version_number)
);

CREATE INDEX IF NOT EXISTS idx_id_card_versions_tpl_ver
    ON id_card_design_versions (template_id, version_number DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_id_card_templates_single_default
    ON id_card_templates ((1))
    WHERE is_default = TRUE AND is_archived = FALSE;

-- Idempotent backfill from legacy templates table
INSERT INTO id_card_templates (
    id, name, description, card_standard, width_mm, height_mm, orientation,
    default_validity_years, is_default, is_archived, legacy_data, created_at, updated_at
)
SELECT
    t.id,
    COALESCE(NULLIF(t.data->>'name', ''), t.id),
    COALESCE(t.data->>'description', ''),
    COALESCE(
        NULLIF(t.data->>'cardStandard', ''),
        CASE WHEN LOWER(COALESCE(t.data->>'layout', 'horizontal')) = 'vertical' THEN 'CR80_PORTRAIT' ELSE 'CR80' END
    ),
    CASE
        WHEN (t.data->>'widthMm') ~ '^[0-9]+(\.[0-9]+)?$' THEN (t.data->>'widthMm')::NUMERIC(6,2)
        WHEN LOWER(COALESCE(t.data->>'layout', 'horizontal')) = 'vertical' THEN 53.98
        ELSE 85.60
    END,
    CASE
        WHEN (t.data->>'heightMm') ~ '^[0-9]+(\.[0-9]+)?$' THEN (t.data->>'heightMm')::NUMERIC(6,2)
        WHEN LOWER(COALESCE(t.data->>'layout', 'horizontal')) = 'vertical' THEN 85.60
        ELSE 53.98
    END,
    CASE WHEN LOWER(COALESCE(t.data->>'layout', 'horizontal')) = 'vertical' THEN 'vertical' ELSE 'horizontal' END,
    CASE
        WHEN (t.data->>'defaultValidityYears') ~ '^[0-9]+$' THEN GREATEST(1, LEAST(10, (t.data->>'defaultValidityYears')::INT))
        ELSE 3
    END,
    CASE
        WHEN EXISTS (SELECT 1 FROM id_card_templates WHERE is_default = TRUE AND is_archived = FALSE) THEN FALSE
        ELSE (t.id = 'tpl-default')
    END,
    COALESCE((t.data->>'isArchived')::BOOLEAN, FALSE),
    t.data,
    COALESCE(t.created_at, NOW()),
    NOW()
FROM templates t
ON CONFLICT (id) DO NOTHING;

INSERT INTO id_card_design_versions (
    template_id, version_number, orientation, card_standard, width_mm, height_mm,
    canvas_width_px, canvas_height_px, unified_schema, checksum, created_by
)
SELECT
    it.id,
    1,
    it.orientation,
    it.card_standard,
    it.width_mm,
    it.height_mm,
    CASE WHEN it.orientation = 'vertical' THEN 320 ELSE 500 END,
    CASE WHEN it.orientation = 'vertical' THEN 500 ELSE 320 END,
    COALESCE(it.legacy_data, jsonb_build_object('id', it.id, 'name', it.name, 'layout', it.orientation)),
    md5(COALESCE(it.legacy_data::text, it.id)),
    'migration_002'
FROM id_card_templates it
WHERE NOT EXISTS (
    SELECT 1 FROM id_card_design_versions v WHERE v.template_id = it.id
);

UPDATE id_card_templates it
SET active_version_id = latest.id
FROM (
    SELECT DISTINCT ON (template_id) id, template_id
    FROM id_card_design_versions
    ORDER BY template_id, version_number DESC
) latest
WHERE it.id = latest.template_id
  AND it.active_version_id IS NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'fk_id_card_templates_active_version'
    ) THEN
        ALTER TABLE id_card_templates
            ADD CONSTRAINT fk_id_card_templates_active_version
            FOREIGN KEY (active_version_id) REFERENCES id_card_design_versions(id) ON DELETE SET NULL;
    END IF;
END $$;
