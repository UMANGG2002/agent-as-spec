-- Per-agent, versioned evaluation datasets. The migrator (step 0001) creates
-- eval_set_versions from the ORM metadata; these columns are added for
-- databases created before them, and the new table gets tenant isolation.
ALTER TABLE eval_sets ADD COLUMN IF NOT EXISTS spec_id VARCHAR(64);
ALTER TABLE eval_sets ADD COLUMN IF NOT EXISTS pinned_version INTEGER;
CREATE INDEX IF NOT EXISTS ix_eval_sets_spec_id ON eval_sets (spec_id);
ALTER TABLE eval_runs ADD COLUMN IF NOT EXISTS set_version INTEGER DEFAULT 0;

ALTER TABLE eval_set_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE eval_set_versions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON eval_set_versions;
CREATE POLICY tenant_isolation ON eval_set_versions USING (tenant_id = app_tenant() OR app_is_system())
  WITH CHECK (tenant_id = app_tenant() OR app_is_system());
