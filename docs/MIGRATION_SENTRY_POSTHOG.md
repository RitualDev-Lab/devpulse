# Migrating from Sentry & PostHog + MCP Root-Cause Loop

## 1. One-Command Baseline Import (`devpulse import`)
Avoid starting with empty dashboards by importing existing releases, alert rules, feature flags, and historical daily baselines:

```bash
# Migrate from Sentry (requires read-only Sentry auth token)
npx @ritualdev-lab/devpulse-cli import sentry \
  --token "$SENTRY_AUTH_TOKEN" \
  --org acme-org \
  --project web-checkout \
  --key "$DEVPULSE_API_KEY"

# Migrate from PostHog (requires PostHog personal API key)
npx @ritualdev-lab/devpulse-cli import posthog \
  --token "$POSTHOG_PERSONAL_API_KEY" \
  --project 12345 \
  --host https://us.posthog.com \
  --key "$DEVPULSE_API_KEY"
```
Add `--dry-run --json` to preview the exact payload before writing to DevPulse.

## 2. Cursor / Claude Code Automated Root-Cause (`triage_crash`)
`@ritualdev-lab/devpulse-mcp` exposes `triage_crash` and `get_incident_timeline` so your IDE agent fetches:
- Symbolicated stack trace + R2 trace dump
- Preceding user pageviews & breadcrumbs
- Suspect Git commit SHA + GitHub file diff
- Active/rolled-back feature flags

## 3. Session-Impact Alert Rules (Zero 1-Off Noise)
Create a `session_impact` rule in **Crashes → Smart Alerting** (e.g., `1.5%` threshold over `10m`) to alert only when `crash_sessions / active_sessions > 1.5%` with at least 2 distinct crashing sessions.
