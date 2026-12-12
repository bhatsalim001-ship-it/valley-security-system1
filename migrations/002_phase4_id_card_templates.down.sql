-- Phase 4 (P4-01): Rollback Unified ID Card Templates & Design Versions (DOWN)

ALTER TABLE IF EXISTS id_card_templates
    DROP CONSTRAINT IF EXISTS fk_id_card_templates_active_version;

DROP INDEX IF EXISTS idx_id_card_templates_single_default;
DROP INDEX IF EXISTS idx_id_card_versions_tpl_ver;

DROP TABLE IF EXISTS id_card_design_versions;
DROP TABLE IF EXISTS id_card_templates;
