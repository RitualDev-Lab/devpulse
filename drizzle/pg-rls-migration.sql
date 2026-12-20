-- DevPulse Enterprise PostgreSQL Multi-Tenant Isolation Migration
-- Compatible with PgBouncer transaction pooling (SET LOCAL / set_config(..., true))
-- Direct org_id RLS on `projects`/`audit_logs` and relational project->organization RLS on child telemetry tables.

DO $$
DECLARE
  direct_tbl text;
  child_tbl text;
BEGIN
  FOREACH direct_tbl IN ARRAY ARRAY[
    'projects',
    'audit_logs',
    'fleet_enrollment_tokens',
    'fleet_devices',
    'org_policies'
  ]
  LOOP
    IF to_regclass(format('public.%I', direct_tbl)) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY;', direct_tbl);
      EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY;', direct_tbl);
      EXECUTE format('DROP POLICY IF EXISTS devpulse_tenant_isolation ON %I;', direct_tbl);
      EXECUTE format(
        'CREATE POLICY devpulse_tenant_isolation ON %I USING (organization_id = current_setting(''app.current_org_id'', true)) WITH CHECK (organization_id = current_setting(''app.current_org_id'', true));',
        direct_tbl
      );
      EXECUTE format('CREATE INDEX IF NOT EXISTS idx_%I_org_id ON %I (organization_id);', direct_tbl, direct_tbl);
    END IF;
  END LOOP;

  FOREACH child_tbl IN ARRAY ARRAY[
    'daily_metrics',
    'error_events',
    'crash_issues',
    'pageviews',
    'deployments',
    'structured_logs',
    'mcp_tool_calls',
    'telemetry_keys',
    'otel_traces',
    'otel_spans',
    'uptime_monitors',
    'feature_flags',
    'unified_events'
  ]
  LOOP
    IF to_regclass(format('public.%I', child_tbl)) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY;', child_tbl);
      EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY;', child_tbl);
      EXECUTE format('DROP POLICY IF EXISTS devpulse_tenant_isolation ON %I;', child_tbl);
      EXECUTE format(
        'CREATE POLICY devpulse_tenant_isolation ON %I USING (EXISTS (SELECT 1 FROM projects p WHERE p.id = project_id AND p.organization_id = current_setting(''app.current_org_id'', true))) WITH CHECK (EXISTS (SELECT 1 FROM projects p WHERE p.id = project_id AND p.organization_id = current_setting(''app.current_org_id'', true)));',
        child_tbl
      );
      EXECUTE format('CREATE INDEX IF NOT EXISTS idx_%I_project_id ON %I (project_id);', child_tbl, child_tbl);
    END IF;
  END LOOP;
END $$;
