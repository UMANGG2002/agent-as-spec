-- Persistent BYOK secrets (ciphertext only) and scheduled agent messages.
-- Tables come from the ORM metadata (step 0001); this adds tenant isolation.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['vault_secrets','schedules']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant() OR app_is_system()) '
                   'WITH CHECK (tenant_id = app_tenant() OR app_is_system())', t);
  END LOOP;
END $$;
