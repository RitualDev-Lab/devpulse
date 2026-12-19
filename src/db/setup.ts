import type { client as DefaultClientType } from "./index";

export async function initDb(targetClient?: typeof DefaultClientType) {
  const dbClient = targetClient ?? (await import("./index")).client;
  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      github_username TEXT NOT NULL UNIQUE,
      name TEXT,
      email TEXT,
      avatar_url TEXT,
      storage_tier TEXT DEFAULT 'free' NOT NULL,
      subdomain TEXT UNIQUE,
      custom_domain TEXT UNIQUE,
      custom_domain_verified INTEGER DEFAULT 0 NOT NULL,
      custom_hostname_id TEXT,
      custom_domain_ssl_status TEXT DEFAULT 'pending',
      brand_title TEXT,
      brand_description TEXT,
      brand_favicon_url TEXT,
      brand_og_image_url TEXT,
      hide_powered_by INTEGER DEFAULT 0 NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      slug TEXT NOT NULL,
      description TEXT,
      github_repo TEXT,
      npm_package TEXT,
      pypi_package TEXT,
      vscode_extension TEXT,
      mcp_server_name TEXT,
      mcp_allowed_tools_json TEXT,
      docker_image TEXT,
      telemetry_api_key TEXT UNIQUE NOT NULL,
      is_public INTEGER DEFAULT 1 NOT NULL,
      custom_css TEXT,
      theme TEXT DEFAULT 'dark' NOT NULL,
      discord_webhook_url TEXT,
      slack_webhook_url TEXT,
      telegram_bot_token TEXT,
      telegram_chat_id TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  // Migrate existing tables to add new webhook and revenue columns if missing
  const optionalColumns = [
    "ALTER TABLE saml_sessions ADD COLUMN request_id TEXT;",
    "ALTER TABLE daily_metrics ADD COLUMN delta INTEGER;",
    "ALTER TABLE projects ADD COLUMN discord_webhook_url TEXT;",
    "ALTER TABLE projects ADD COLUMN slack_webhook_url TEXT;",
    "ALTER TABLE projects ADD COLUMN telegram_bot_token TEXT;",
    "ALTER TABLE projects ADD COLUMN telegram_chat_id TEXT;",
    "ALTER TABLE projects ADD COLUMN stripe_api_key TEXT;",
    "ALTER TABLE projects ADD COLUMN dodo_payments_api_key TEXT;",
    "ALTER TABLE projects ADD COLUMN dodo_payments_environment TEXT DEFAULT 'live';",
    "ALTER TABLE projects ADD COLUMN github_sponsors_username TEXT;",
    "ALTER TABLE projects ADD COLUMN rust_crate TEXT;",
    "ALTER TABLE projects ADD COLUMN mcp_allowed_tools_json TEXT;",
    "ALTER TABLE projects ADD COLUMN go_module TEXT;",
    "ALTER TABLE projects ADD COLUMN docker_image TEXT;",
    "ALTER TABLE projects ADD COLUMN generic_webhook_url TEXT;",
    "ALTER TABLE error_events ADD COLUMN r2_object_key TEXT;",
    "ALTER TABLE error_events ADD COLUMN payload_size_bytes INTEGER DEFAULT 0 NOT NULL;",
    "ALTER TABLE error_events ADD COLUMN storage_provider TEXT DEFAULT 'turso' NOT NULL;",
    "ALTER TABLE users ADD COLUMN subdomain TEXT;",
    "ALTER TABLE users ADD COLUMN custom_hostname_id TEXT;",
    "ALTER TABLE users ADD COLUMN custom_domain_ssl_status TEXT DEFAULT 'pending';",
    "ALTER TABLE users ADD COLUMN brand_title TEXT;",
    "ALTER TABLE users ADD COLUMN brand_description TEXT;",
    "ALTER TABLE users ADD COLUMN brand_favicon_url TEXT;",
    "ALTER TABLE users ADD COLUMN brand_og_image_url TEXT;",
    "ALTER TABLE users ADD COLUMN hide_powered_by INTEGER DEFAULT 0 NOT NULL;",
    "ALTER TABLE users ADD COLUMN extra_custom_domains INTEGER DEFAULT 0 NOT NULL;",
    "ALTER TABLE users ADD COLUMN extra_storage_gb INTEGER DEFAULT 0 NOT NULL;",
    "ALTER TABLE users ADD COLUMN dodo_customer_id TEXT;",
    "ALTER TABLE users ADD COLUMN dodo_subscription_id TEXT;",
    "ALTER TABLE users ADD COLUMN stripe_customer_id TEXT;",
    "ALTER TABLE users ADD COLUMN subscription_status TEXT DEFAULT 'active' NOT NULL;",
    "ALTER TABLE users ADD COLUMN current_period_end TEXT;",
    "ALTER TABLE users ADD COLUMN github_access_token TEXT;",
    "ALTER TABLE projects ADD COLUMN pagerduty_routing_key TEXT;",
    "ALTER TABLE projects ADD COLUMN organization_id TEXT;",
    "ALTER TABLE pageviews ADD COLUMN source_type TEXT DEFAULT 'web' NOT NULL;",
    "ALTER TABLE pageviews ADD COLUMN event_name TEXT DEFAULT 'pageview' NOT NULL;",
    "ALTER TABLE pageviews ADD COLUMN os TEXT DEFAULT 'Unknown' NOT NULL;",
    "ALTER TABLE pageviews ADD COLUMN app_version TEXT;",
    "ALTER TABLE pageviews ADD COLUMN visitor_id TEXT;",
    "ALTER TABLE pageviews ADD COLUMN session_id TEXT;",
    "ALTER TABLE feature_requests ADD COLUMN release_url TEXT;",
    "ALTER TABLE error_events ADD COLUMN breadcrumbs_json TEXT;",
    "ALTER TABLE error_events ADD COLUMN commit_sha TEXT;",
    "ALTER TABLE projects ADD COLUMN notification_email TEXT;",
    "ALTER TABLE projects ADD COLUMN email_provider TEXT DEFAULT 'resend';",
    "ALTER TABLE projects ADD COLUMN email_api_key_encrypted TEXT;",
    "ALTER TABLE projects ADD COLUMN digest_enabled INTEGER DEFAULT 0 NOT NULL;",
    "ALTER TABLE projects ADD COLUMN last_digest_sent_at TEXT;",
    "ALTER TABLE projects ADD COLUMN stack_preset TEXT DEFAULT 'saas' NOT NULL;",
    "ALTER TABLE projects ADD COLUMN enabled_modules_json TEXT;",
    "ALTER TABLE projects ADD COLUMN npm_token_encrypted TEXT;",
    "ALTER TABLE projects ADD COLUMN github_token_encrypted TEXT;",
    "ALTER TABLE projects ADD COLUMN workspace_id TEXT;",
    "ALTER TABLE projects ADD COLUMN opsgenie_api_key_encrypted TEXT;",
    "ALTER TABLE projects ADD COLUMN teams_webhook_url TEXT;",
    "ALTER TABLE organization_members ADD COLUMN scim_external_id TEXT;",
    "ALTER TABLE organization_members ADD COLUMN workspace_id TEXT;",
    "ALTER TABLE audit_logs ADD COLUMN workspace_id TEXT;",
    "ALTER TABLE uptime_monitors ADD COLUMN sla_target_bp INTEGER DEFAULT 9990 NOT NULL;",
    "ALTER TABLE error_events ADD COLUMN trace_id TEXT;",
    "ALTER TABLE error_events ADD COLUMN ai_group_key TEXT;",
    "ALTER TABLE error_events ADD COLUMN ai_group_title TEXT;",
    "ALTER TABLE error_events ADD COLUMN ai_root_cause TEXT;",
    "ALTER TABLE error_events ADD COLUMN ai_fix_suggestion TEXT;",
    "ALTER TABLE error_events ADD COLUMN ai_code_snippet TEXT;",
    "ALTER TABLE error_events ADD COLUMN is_regression INTEGER DEFAULT 0 NOT NULL;",
    "ALTER TABLE error_events ADD COLUMN affected_users_count INTEGER DEFAULT 1 NOT NULL;",
    "ALTER TABLE error_events ADD COLUMN country_code TEXT;",
    "ALTER TABLE error_events ADD COLUMN route_path TEXT;",
    "ALTER TABLE error_events ADD COLUMN estimated_lost_revenue_cents INTEGER DEFAULT 0 NOT NULL;",
    "ALTER TABLE error_events ADD COLUMN impact_score INTEGER DEFAULT 0 NOT NULL;",
    "ALTER TABLE error_events ADD COLUMN platform TEXT DEFAULT 'web' NOT NULL;",
    "ALTER TABLE error_events ADD COLUMN error_category TEXT DEFAULT 'exception' NOT NULL;",
    "ALTER TABLE error_events ADD COLUMN device_model TEXT;",
    "ALTER TABLE error_events ADD COLUMN app_build TEXT;",
    "ALTER TABLE error_events ADD COLUMN flag_key TEXT;",
    "ALTER TABLE error_events ADD COLUMN flag_variant TEXT;",
    "ALTER TABLE error_events ADD COLUMN flag_user_hash TEXT;",
    "ALTER TABLE error_events ADD COLUMN github_issue_number INTEGER;",
    "ALTER TABLE error_events ADD COLUMN github_issue_url TEXT;",
    "ALTER TABLE error_events ADD COLUMN github_pr_number INTEGER;",
    "ALTER TABLE error_events ADD COLUMN github_pr_url TEXT;",
  ];

  for (const query of optionalColumns) {
    try {
      await dbClient.execute(query);
    } catch {
      // Column already exists, safe to ignore
    }
  }

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS dashboard_widgets (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      widget_type TEXT NOT NULL,
      title TEXT NOT NULL,
      position_x INTEGER DEFAULT 0 NOT NULL,
      position_y INTEGER DEFAULT 0 NOT NULL,
      width INTEGER DEFAULT 2 NOT NULL,
      height INTEGER DEFAULT 2 NOT NULL,
      is_visible INTEGER DEFAULT 1 NOT NULL,
      config_json TEXT DEFAULT '{}',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS daily_metrics (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      source TEXT NOT NULL,
      metric_type TEXT NOT NULL,
      date TEXT NOT NULL,
      value INTEGER NOT NULL,
      metadata_json TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS error_events (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      error_name TEXT NOT NULL,
      message TEXT NOT NULL,
      stack_trace TEXT,
      runtime TEXT DEFAULT 'node' NOT NULL,
      version TEXT,
      os TEXT,
      environment TEXT DEFAULT 'production',
      status TEXT DEFAULT 'unresolved' NOT NULL,
      assigned_to TEXT,
      attachment_url TEXT,
      r2_object_key TEXT,
      payload_size_bytes INTEGER DEFAULT 0 NOT NULL,
      storage_provider TEXT DEFAULT 'turso' NOT NULL,
      reporter_email TEXT,
      breadcrumbs_json TEXT,
      commit_sha TEXT,
      trace_id TEXT,
      fingerprint TEXT,
      ai_group_key TEXT,
      ai_group_title TEXT,
      ai_root_cause TEXT,
      ai_fix_suggestion TEXT,
      ai_code_snippet TEXT,
      is_regression INTEGER DEFAULT 0 NOT NULL,
      affected_users_count INTEGER DEFAULT 1 NOT NULL,
      country_code TEXT,
      route_path TEXT,
      estimated_lost_revenue_cents INTEGER DEFAULT 0 NOT NULL,
      impact_score INTEGER DEFAULT 0 NOT NULL,
      platform TEXT DEFAULT 'web' NOT NULL,
      error_category TEXT DEFAULT 'exception' NOT NULL,
      device_model TEXT,
      app_build TEXT,
      flag_key TEXT,
      flag_variant TEXT,
      flag_user_hash TEXT,
      github_issue_number INTEGER,
      github_issue_url TEXT,
      github_pr_number INTEGER,
      github_pr_url TEXT,
      pending_symbolication INTEGER DEFAULT 0 NOT NULL,
      symbolicated_trace TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS user_storage_configs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      provider TEXT DEFAULT 'devpulse_r2' NOT NULL,
      bucket_name TEXT,
      endpoint TEXT,
      access_key_encrypted TEXT,
      secret_key_encrypted TEXT,
      storage_used_bytes INTEGER DEFAULT 0 NOT NULL,
      storage_limit_bytes INTEGER DEFAULT 104857600 NOT NULL,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS pageviews (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      path TEXT DEFAULT '/' NOT NULL,
      referrer TEXT DEFAULT 'direct' NOT NULL,
      country TEXT DEFAULT 'Global' NOT NULL,
      device TEXT DEFAULT 'desktop' NOT NULL,
      browser TEXT DEFAULT 'other' NOT NULL,
      source_type TEXT DEFAULT 'web' NOT NULL,
      event_name TEXT DEFAULT 'pageview' NOT NULL,
      os TEXT DEFAULT 'Unknown' NOT NULL,
      app_version TEXT,
      session_id TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS user_custom_domains (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      domain TEXT NOT NULL UNIQUE,
      custom_hostname_id TEXT,
      ssl_status TEXT DEFAULT 'pending' NOT NULL,
      verified INTEGER DEFAULT 0 NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS billing_events (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      provider TEXT DEFAULT 'dodo' NOT NULL,
      external_event_id TEXT NOT NULL UNIQUE,
      event_type TEXT NOT NULL,
      payment_id TEXT,
      subscription_id TEXT,
      product_id TEXT,
      item_key TEXT,
      amount_cents INTEGER DEFAULT 0 NOT NULL,
      currency TEXT DEFAULT 'USD' NOT NULL,
      status TEXT DEFAULT 'succeeded' NOT NULL,
      invoice_url TEXT,
      raw_payload_json TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS organizations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS organization_members (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      github_username TEXT NOT NULL,
      email TEXT,
      role TEXT DEFAULT 'viewer' NOT NULL,
      status TEXT DEFAULT 'pending' NOT NULL,
      invited_by_user_id TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS telemetry_keys (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT DEFAULT 'Default Key' NOT NULL,
      key_prefix TEXT NOT NULL,
      key_hash TEXT NOT NULL UNIQUE,
      status TEXT DEFAULT 'active' NOT NULL,
      created_by_user_id TEXT,
      last_used_at TEXT,
      revoked_at TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      actor_username TEXT NOT NULL,
      organization_id TEXT,
      workspace_id TEXT,
      project_id TEXT,
      action TEXT NOT NULL,
      resource_type TEXT NOT NULL,
      resource_id TEXT,
      status TEXT DEFAULT 'success' NOT NULL,
      ip_address TEXT,
      user_agent TEXT,
      metadata_json TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS rate_limit_counters (
      bucket_key TEXT PRIMARY KEY,
      count INTEGER DEFAULT 0 NOT NULL,
      expires_at INTEGER NOT NULL
    );
  `);

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS project_releases (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      version TEXT NOT NULL,
      commit_sha TEXT,
      commit_author TEXT,
      commit_message TEXT,
      branch TEXT,
      source TEXT DEFAULT 'sdk' NOT NULL,
      total_sessions INTEGER DEFAULT 0 NOT NULL,
      crash_count INTEGER DEFAULT 0 NOT NULL,
      released_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS source_maps (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      version TEXT NOT NULL,
      file_path TEXT NOT NULL,
      r2_object_key TEXT NOT NULL,
      size_bytes INTEGER DEFAULT 0 NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS uptime_monitors (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      url TEXT NOT NULL,
      method TEXT DEFAULT 'GET' NOT NULL,
      expected_status INTEGER DEFAULT 200 NOT NULL,
      interval_minutes INTEGER DEFAULT 5 NOT NULL,
      is_active INTEGER DEFAULT 1 NOT NULL,
      last_status TEXT DEFAULT 'pending' NOT NULL,
      last_status_code INTEGER,
      last_latency_ms INTEGER,
      p95_latency_ms INTEGER DEFAULT 0 NOT NULL,
      uptime_basis_points INTEGER DEFAULT 10000 NOT NULL,
      last_error TEXT,
      last_checked_at TEXT,
      alert_on_down INTEGER DEFAULT 1 NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS uptime_checks (
      id TEXT PRIMARY KEY,
      monitor_id TEXT NOT NULL REFERENCES uptime_monitors(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      status TEXT NOT NULL,
      status_code INTEGER,
      latency_ms INTEGER NOT NULL,
      edge_region TEXT DEFAULT 'edge' NOT NULL,
      error_message TEXT,
      checked_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS project_connectors (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      category TEXT NOT NULL,
      provider TEXT NOT NULL,
      label TEXT NOT NULL,
      target_url TEXT,
      identifier TEXT,
      credentials_encrypted TEXT,
      metadata_json TEXT,
      last_synced_at TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS saml_config (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL UNIQUE REFERENCES organizations(id) ON DELETE CASCADE,
      provider TEXT NOT NULL,
      idp_entity_id TEXT NOT NULL,
      idp_sso_url TEXT NOT NULL,
      idp_certificate TEXT NOT NULL,
      sp_entity_id TEXT NOT NULL,
      attribute_email TEXT DEFAULT 'email' NOT NULL,
      attribute_name TEXT DEFAULT 'name' NOT NULL,
      attribute_role TEXT DEFAULT 'role' NOT NULL,
      default_role TEXT DEFAULT 'viewer' NOT NULL,
      allowed_domains TEXT,
      is_active INTEGER DEFAULT 0 NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS scim_tokens (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      token_prefix TEXT NOT NULL,
      label TEXT DEFAULT 'SCIM Token' NOT NULL,
      status TEXT DEFAULT 'active' NOT NULL,
      last_used_at TEXT,
      revoked_at TEXT,
      created_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS saml_sessions (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      redirect_to TEXT DEFAULT '/dashboard' NOT NULL,
      request_id TEXT,
      expires_at TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS workspaces (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      slug TEXT NOT NULL,
      billing_plan TEXT DEFAULT 'free' NOT NULL,
      monthly_event_limit INTEGER DEFAULT 10000 NOT NULL,
      monthly_events_used INTEGER DEFAULT 0 NOT NULL,
      member_limit INTEGER DEFAULT 3 NOT NULL,
      project_limit INTEGER DEFAULT 2 NOT NULL,
      billing_email TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS uptime_incidents (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      monitor_id TEXT REFERENCES uptime_monitors(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      severity TEXT DEFAULT 'major' NOT NULL,
      status TEXT DEFAULT 'investigating' NOT NULL,
      rca_text TEXT,
      impact_summary TEXT,
      started_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      resolved_at TEXT,
      duration_minutes INTEGER DEFAULT 0 NOT NULL,
      is_public INTEGER DEFAULT 1 NOT NULL,
      created_by_user_id TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS escalation_policies (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      step1_target TEXT NOT NULL,
      step1_channels_json TEXT DEFAULT '["slack","email"]' NOT NULL,
      ack_timeout_minutes INTEGER DEFAULT 15 NOT NULL,
      step2_target TEXT NOT NULL,
      step2_channels_json TEXT DEFAULT '["pagerduty","opsgenie","teams","email"]' NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS alert_rules (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      rule_type TEXT NOT NULL,
      threshold_percent INTEGER DEFAULT 5 NOT NULL,
      window_minutes INTEGER DEFAULT 5 NOT NULL,
      anomaly_z_score_bp INTEGER DEFAULT 250 NOT NULL,
      escalation_policy_id TEXT REFERENCES escalation_policies(id) ON DELETE SET NULL,
      channels_json TEXT DEFAULT '["slack","pagerduty"]' NOT NULL,
      is_enabled INTEGER DEFAULT 1 NOT NULL,
      last_triggered_at TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS alert_incidents (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      rule_id TEXT REFERENCES alert_rules(id) ON DELETE SET NULL,
      policy_id TEXT REFERENCES escalation_policies(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      severity TEXT DEFAULT 'critical' NOT NULL,
      trigger_value TEXT NOT NULL,
      anomaly_score TEXT,
      status TEXT DEFAULT 'triggered' NOT NULL,
      current_step INTEGER DEFAULT 1 NOT NULL,
      escalate_at TEXT,
      acknowledged_by TEXT,
      acknowledged_at TEXT,
      resolved_at TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS otel_traces (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      trace_id TEXT NOT NULL,
      service_name TEXT DEFAULT 'unknown-service' NOT NULL,
      root_span_name TEXT DEFAULT 'HTTP Request' NOT NULL,
      status TEXT DEFAULT 'ok' NOT NULL,
      span_count INTEGER DEFAULT 1 NOT NULL,
      duration_ms INTEGER DEFAULT 0 NOT NULL,
      started_at TEXT NOT NULL,
      http_method TEXT,
      http_route TEXT,
      http_status_code INTEGER,
      linked_error_id TEXT,
      r2_object_key TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS otel_spans (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      trace_id TEXT NOT NULL,
      span_id TEXT NOT NULL,
      parent_span_id TEXT,
      service_name TEXT DEFAULT 'unknown-service' NOT NULL,
      span_name TEXT NOT NULL,
      kind TEXT DEFAULT 'SERVER' NOT NULL,
      status_code TEXT DEFAULT 'OK' NOT NULL,
      status_message TEXT,
      start_time_ms INTEGER NOT NULL,
      end_time_ms INTEGER NOT NULL,
      duration_ms INTEGER DEFAULT 0 NOT NULL,
      attributes_json TEXT,
      events_json TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS deployments (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      provider TEXT DEFAULT 'github_actions' NOT NULL,
      version TEXT NOT NULL,
      commit_sha TEXT,
      branch TEXT,
      deployer TEXT,
      environment TEXT DEFAULT 'production' NOT NULL,
      status TEXT DEFAULT 'success' NOT NULL,
      changelog_summary TEXT,
      deployment_url TEXT,
      rollback_commit_sha TEXT,
      rollback_url TEXT,
      total_sessions INTEGER DEFAULT 100 NOT NULL,
      crash_count INTEGER DEFAULT 0 NOT NULL,
      deployed_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      rolled_back_at TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS synthetic_tests (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      yaml_spec TEXT NOT NULL,
      regions_json TEXT DEFAULT '["iad","fra","sin","syd","gru"]' NOT NULL,
      interval_minutes INTEGER DEFAULT 15 NOT NULL,
      is_active INTEGER DEFAULT 1 NOT NULL,
      last_status TEXT DEFAULT 'pending' NOT NULL,
      p95_latency_ms INTEGER DEFAULT 0 NOT NULL,
      last_run_at TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS synthetic_runs (
      id TEXT PRIMARY KEY,
      test_id TEXT NOT NULL REFERENCES synthetic_tests(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      region TEXT NOT NULL,
      status TEXT NOT NULL,
      total_latency_ms INTEGER DEFAULT 0 NOT NULL,
      step_results_json TEXT,
      error_message TEXT,
      ran_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS feature_flags (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      key TEXT NOT NULL,
      description TEXT,
      is_enabled INTEGER DEFAULT 1 NOT NULL,
      rollout_percent INTEGER DEFAULT 100 NOT NULL,
      variants_json TEXT DEFAULT '[{"name":"control","weight":50},{"name":"treatment","weight":50}]' NOT NULL,
      auto_rollback_enabled INTEGER DEFAULT 1 NOT NULL,
      crash_rate_threshold_percent INTEGER DEFAULT 5 NOT NULL,
      status TEXT DEFAULT 'active' NOT NULL,
      rollback_reason TEXT,
      rolled_back_at TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS flag_exposures (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      flag_key TEXT NOT NULL,
      variant TEXT DEFAULT 'control' NOT NULL,
      user_key TEXT NOT NULL,
      user_hash TEXT,
      converted INTEGER DEFAULT 0 NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  try {
    await dbClient.execute("ALTER TABLE flag_exposures ADD COLUMN user_hash TEXT;");
  } catch {
    // Column already exists.
  }

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS structured_logs (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      level TEXT DEFAULT 'info' NOT NULL,
      service_name TEXT DEFAULT 'app' NOT NULL,
      message TEXT NOT NULL,
      labels_json TEXT,
      trace_id TEXT,
      timestamp_ms INTEGER NOT NULL,
      timestamp_iso TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS mcp_tool_calls (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      tool_name TEXT NOT NULL,
      outcome TEXT NOT NULL,
      duration_ms INTEGER DEFAULT 0 NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS project_snapshots (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      snapshot_key TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  await dbClient.execute(`
    CREATE UNIQUE INDEX IF NOT EXISTS projects_slug_unique ON projects(slug);
  `).catch(() => {});

  await dbClient.execute(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_project_snapshots_proj_key
    ON project_snapshots(project_id, snapshot_key);
  `).catch(() => {});

  await dbClient.execute(`
    CREATE INDEX IF NOT EXISTS idx_pageviews_project_created
    ON pageviews(project_id, created_at);
  `).catch(() => {});

  await dbClient.execute(`
    CREATE INDEX IF NOT EXISTS idx_pageviews_project_session_created
    ON pageviews(project_id, session_id, created_at);
  `).catch(() => {});

  await dbClient.execute(`
    CREATE INDEX IF NOT EXISTS idx_mcp_tool_calls_project_created
    ON mcp_tool_calls(project_id, created_at);
  `).catch(() => {});

  await dbClient.execute(`
    CREATE INDEX IF NOT EXISTS idx_error_events_project_created
    ON error_events(project_id, created_at);
  `).catch(() => {});

  await dbClient.execute(`
    CREATE INDEX IF NOT EXISTS idx_structured_logs_project_created
    ON structured_logs(project_id, created_at);
  `).catch(() => {});

  await dbClient.execute(`
    CREATE INDEX IF NOT EXISTS idx_structured_logs_project_ts
    ON structured_logs(project_id, timestamp_ms);
  `).catch(() => {});

  await dbClient.execute(`
    CREATE INDEX IF NOT EXISTS idx_uptime_checks_project_checked
    ON uptime_checks(project_id, checked_at);
  `).catch(() => {});

  await dbClient.execute(`ALTER TABLE projects ADD COLUMN public_write_key TEXT;`).catch(() => {});
  await dbClient.execute(`ALTER TABLE error_events ADD COLUMN fingerprint TEXT;`).catch(() => {});

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS crash_issues (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      fingerprint TEXT NOT NULL,
      error_name TEXT NOT NULL,
      top_frame TEXT,
      occurrence_count INTEGER DEFAULT 1 NOT NULL,
      status TEXT DEFAULT 'unresolved' NOT NULL,
      first_seen_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      last_seen_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      last_alerted_at TEXT
    );
  `);

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS pending_uploads (
      object_key TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      size_bytes INTEGER NOT NULL,
      confirmed INTEGER DEFAULT 0 NOT NULL,
      expires_at INTEGER NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  await dbClient.execute(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_projects_public_write_key
    ON projects(public_write_key);
  `).catch(() => {});

  await dbClient.execute(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_crash_issues_proj_fp
    ON crash_issues(project_id, fingerprint);
  `).catch(() => {});

  await dbClient.execute(`
    CREATE INDEX IF NOT EXISTS idx_error_events_proj_fp
    ON error_events(project_id, fingerprint);
  `).catch(() => {});

  await dbClient.execute(`
    CREATE INDEX IF NOT EXISTS idx_pending_uploads_user
    ON pending_uploads(user_id, confirmed, expires_at);
  `).catch(() => {});

  await dbClient.execute(`
    CREATE INDEX IF NOT EXISTS idx_rate_limit_expires
    ON rate_limit_counters(expires_at);
  `).catch(() => {});

  await dbClient.execute(`
    CREATE INDEX IF NOT EXISTS idx_daily_metrics_project_date
    ON daily_metrics(project_id, date);
  `).catch(() => {});

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS status_subscribers (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      email TEXT NOT NULL,
      is_active INTEGER DEFAULT 1 NOT NULL,
      unsubscribe_token TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  await dbClient.execute(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_status_subscribers_proj_email
    ON status_subscribers(project_id, email);
  `).catch(() => {});

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS feature_requests (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      category TEXT DEFAULT 'feature' NOT NULL,
      status TEXT DEFAULT 'open' NOT NULL,
      target_version TEXT,
      vote_count INTEGER DEFAULT 1 NOT NULL,
      author_name TEXT,
      author_email TEXT,
      release_url TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  await dbClient.execute(`
    CREATE INDEX IF NOT EXISTS idx_feature_requests_proj_votes
    ON feature_requests(project_id, vote_count);
  `).catch(() => {});

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS feature_votes (
      id TEXT PRIMARY KEY,
      feature_id TEXT NOT NULL REFERENCES feature_requests(id) ON DELETE CASCADE,
      voter_hash TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  await dbClient.execute(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_feature_votes_unique
    ON feature_votes(feature_id, voter_hash);
  `).catch(() => {});

  await dbClient.execute(`ALTER TABLE audit_logs ADD COLUMN seq INTEGER DEFAULT 0 NOT NULL;`).catch(() => {});
  await dbClient.execute(`ALTER TABLE audit_logs ADD COLUMN prev_hash TEXT;`).catch(() => {});
  await dbClient.execute(`ALTER TABLE audit_logs ADD COLUMN entry_hash TEXT;`).catch(() => {});
  await dbClient.execute(`ALTER TABLE audit_logs ADD COLUMN chain_version INTEGER DEFAULT 0 NOT NULL;`).catch(() => {});
  // Rows hashed before chain_version existed are version 1. Runs only while such rows remain, so the
  // append-only triggers below never block it.
  await dbClient
    .execute(`UPDATE audit_logs SET chain_version = 1 WHERE entry_hash IS NOT NULL AND chain_version = 0;`)
    .catch(() => {});
  // Two writers can read the same latest row. This index makes the second insert fail so it can retry.
  // It is partial so pre-chain rows (all seq 0) do not collide. Skipped if legacy duplicates exist.
  await dbClient
    .execute(
      `CREATE UNIQUE INDEX IF NOT EXISTS audit_logs_user_seq_chain_idx ON audit_logs (user_id, seq) WHERE chain_version > 0 AND organization_id IS NULL;`
    )
    .catch((err: unknown) => console.warn("audit user chain index not created:", err));
  await dbClient
    .execute(
      `CREATE UNIQUE INDEX IF NOT EXISTS audit_logs_org_seq_chain_idx ON audit_logs (organization_id, seq) WHERE chain_version > 0 AND organization_id IS NOT NULL;`
    )
    .catch((err: unknown) => console.warn("audit org chain index not created:", err));
  // Append-only at the database layer. Application code never updates or deletes audit rows.
  await dbClient.execute(`
    CREATE TRIGGER IF NOT EXISTS audit_logs_block_update BEFORE UPDATE ON audit_logs
    BEGIN SELECT RAISE(ABORT, 'audit_logs is append-only'); END;
  `).catch(() => {});
  await dbClient.execute(`
    CREATE TRIGGER IF NOT EXISTS audit_logs_block_delete BEFORE DELETE ON audit_logs
    BEGIN SELECT RAISE(ABORT, 'audit_logs is append-only'); END;
  `).catch(() => {});

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS metrics_hourly (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      hour_bucket TEXT NOT NULL,
      source_type TEXT DEFAULT 'web' NOT NULL,
      hits INTEGER DEFAULT 0 NOT NULL,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  await dbClient.execute(`
    CREATE INDEX IF NOT EXISTS idx_metrics_hourly_proj_bucket
    ON metrics_hourly(project_id, hour_bucket);
  `).catch(() => {});

  // Backfill public_write_key cleanly for any existing projects missing one
  const missingPubKeys = await dbClient
    .execute(`SELECT id FROM projects WHERE public_write_key IS NULL OR public_write_key = '';`)
    .catch(() => ({ rows: [] as any[] }));
  for (const row of missingPubKeys.rows) {
    const pid = String((row as any).id || "");
    if (!pid) continue;
    const pubKey = `dp_pub_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
    await dbClient
      .execute({
        sql: `UPDATE projects SET public_write_key = ? WHERE id = ?`,
        args: [pubKey, pid],
      })
      .catch(() => {});
  }

  await dbClient.execute(`ALTER TABLE alert_incidents ADD COLUMN source TEXT DEFAULT 'alert_rule' NOT NULL;`).catch(() => {});
  await dbClient.execute(`ALTER TABLE alert_incidents ADD COLUMN lifecycle_state TEXT DEFAULT 'open' NOT NULL;`).catch(() => {});
  await dbClient.execute(`ALTER TABLE alert_incidents ADD COLUMN owner_username TEXT;`).catch(() => {});
  await dbClient.execute(`ALTER TABLE alert_incidents ADD COLUMN sla_ack_deadline_at TEXT;`).catch(() => {});
  await dbClient.execute(`ALTER TABLE alert_incidents ADD COLUMN sla_resolve_deadline_at TEXT;`).catch(() => {});
  await dbClient.execute(`ALTER TABLE alert_incidents ADD COLUMN sla_breached INTEGER DEFAULT 0 NOT NULL;`).catch(() => {});
  await dbClient.execute(`ALTER TABLE alert_incidents ADD COLUMN mitigated_at TEXT;`).catch(() => {});
  await dbClient.execute(`ALTER TABLE alert_incidents ADD COLUMN postmortem_markdown TEXT;`).catch(() => {});

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS webhook_deliveries (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      incident_id TEXT,
      channel TEXT NOT NULL,
      target_masked TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      http_status INTEGER,
      ok INTEGER DEFAULT 0 NOT NULL,
      error_message TEXT,
      replayed_from_id TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);

  await dbClient.execute(`
    CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_proj_created
    ON webhook_deliveries(project_id, created_at);
  `).catch(() => {});

  await dbClient.execute(`ALTER TABLE projects ADD COLUMN ingest_sample_rate_bp INTEGER DEFAULT 10000 NOT NULL;`).catch(() => {});
  await dbClient.execute(`ALTER TABLE projects ADD COLUMN quota_alert_percent INTEGER DEFAULT 80 NOT NULL;`).catch(() => {});
  await dbClient.execute(`ALTER TABLE error_events ADD COLUMN assigned_to TEXT;`).catch(() => {});

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS unified_events (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      name TEXT NOT NULL,
      occurred_at TEXT NOT NULL,
      visitor_id TEXT,
      path TEXT,
      release TEXT,
      environment TEXT,
      amount_minor INTEGER,
      currency TEXT,
      properties_json TEXT DEFAULT '{}' NOT NULL,
      received_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
  `);
  await dbClient.execute(`
    CREATE INDEX IF NOT EXISTS idx_unified_events_project_kind_occurred
    ON unified_events(project_id, kind, occurred_at);
  `).catch(() => {});

  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS fleet_enrollment_tokens (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      created_by_user_id TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT 'MDM Fleet Enrollment',
      token_prefix TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'active',
      max_devices INTEGER NOT NULL DEFAULT 1000,
      expires_at TEXT,
      last_used_at TEXT,
      created_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP)
    );
  `);
  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS fleet_devices (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      enrollment_token_id TEXT REFERENCES fleet_enrollment_tokens(id) ON DELETE SET NULL,
      telemetry_key_id TEXT,
      hostname TEXT NOT NULL,
      os_platform TEXT NOT NULL,
      os_version TEXT,
      arch TEXT,
      cli_version TEXT NOT NULL DEFAULT '1.0.2',
      sdk_version TEXT,
      username TEXT,
      machine_fingerprint TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      revoked_at TEXT,
      revoked_by_user_id TEXT,
      last_seen_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
      enrolled_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP)
    );
  `);
  await dbClient.execute(`
    CREATE INDEX IF NOT EXISTS idx_fleet_devices_org_status
    ON fleet_devices(organization_id, status, last_seen_at);
  `).catch(() => {});
  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS org_policies (
      organization_id TEXT PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
      enforce_pii_scrubbing INTEGER NOT NULL DEFAULT 1,
      approved_preset TEXT NOT NULL DEFAULT 'saas',
      approved_modules_json TEXT,
      mcp_allowed_tools_json TEXT,
      auto_sync_github_org INTEGER NOT NULL DEFAULT 0,
      github_org_login TEXT,
      updated_by_user_id TEXT,
      updated_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP)
    );
  `);
  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS project_dependency_nodes (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      ecosystem TEXT NOT NULL,
      package_name TEXT NOT NULL,
      version TEXT,
      relation TEXT NOT NULL DEFAULT 'transitive',
      edge_kind TEXT NOT NULL DEFAULT 'indirect',
      parent_package TEXT,
      source_file TEXT NOT NULL,
      license TEXT NOT NULL DEFAULT 'UNKNOWN',
      spdx_compliant INTEGER NOT NULL DEFAULT 0,
      advisory_count INTEGER NOT NULL DEFAULT 0,
      critical_count INTEGER NOT NULL DEFAULT 0,
      high_count INTEGER NOT NULL DEFAULT 0,
      medium_count INTEGER NOT NULL DEFAULT 0,
      low_count INTEGER NOT NULL DEFAULT 0,
      risk_score INTEGER NOT NULL DEFAULT 0,
      scorecard_overall_tenths INTEGER,
      source_repo TEXT,
      vulnerabilities_json TEXT,
      watchdog_json TEXT,
      last_scanned_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
      created_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP)
    );
  `);
  await dbClient.execute(`
    CREATE INDEX IF NOT EXISTS idx_proj_dep_nodes_proj_risk
    ON project_dependency_nodes(project_id, risk_score, ecosystem);
  `).catch(() => {});
  await dbClient.execute(`
    CREATE TABLE IF NOT EXISTS project_dependency_edges (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      ecosystem TEXT NOT NULL,
      from_package TEXT NOT NULL,
      to_package TEXT NOT NULL,
      to_version TEXT,
      edge_kind TEXT NOT NULL DEFAULT 'transitive',
      source_file TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP)
    );
  `);
  await dbClient.execute(`
    CREATE INDEX IF NOT EXISTS idx_proj_dep_edges_proj_from
    ON project_dependency_edges(project_id, from_package);
  `).catch(() => {});

  console.log("DevPulse Database tables verified successfully.");
}
