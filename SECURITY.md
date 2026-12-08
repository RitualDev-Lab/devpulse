# Security Policy

## Reporting a Vulnerability

The RitualDev Lab team takes security seriously across both the Managed SaaS control plane (`https://devpulse.ritualdev.in`) and Self-Hosted / Air-Gapped deployments.

Please report suspected vulnerabilities privately to **security@ritualdev.in** (never open a public GitHub Issue for an unpatched exploit).

### Target Response Windows (Best-Effort)
| Severity | Scope | Initial Acknowledgment | Status Update Cadence |
| --- | --- | --- | --- |
| **Critical (P0)** | Remote code execution, auth/tenant isolation bypass, secret exposure | **< 1 hour** | Every 4 hours until mitigated |
| **High (P1)** | Privilege escalation, CSRF/XSS, webhook signature bypass | **< 4 hours** | Every 24 hours |
| **Medium / Low (P2–P3)** | Defense-in-depth hardening, DoS edge cases, header improvements | **< 12 hours** | Weekly triage |

---

## Threat Model & Boundaries

- **What DevPulse inspects:** Opt-in telemetry ingested via `@ritualdev-lab/devpulse-js`, `@ritualdev-lab/devpulse-next`, `devpulse-sdk` (Python), `@ritualdev-lab/devpulse-cli`, OTLP HTTP/JSON traces & metrics, syslog/Loki logs, source maps / DWARF / dSYM SymCache artifacts, and the cookie-free RUM beacon (`public/tracker.js`).
- **What stays local vs. leaves the machine:**
  - **Self-Hosted / Private VPC Mode:** All OTLP traces, crash stack traces, audit logs, and storage remain within your configured database (`libSQL`/`SQLite`) and S3/R2 buckets unless you configure external alert webhooks or LLM integrations.
  - **Client SDKs & CLI:** Send error reports, breadcrumbs, release-health counters, and uploaded source maps only to your configured `DEVPULSE_HOST` / DSN endpoint (`http://localhost:3000` when local, or `https://devpulse.ritualdev.in` if pointed at Managed SaaS). Opt-in offline retries buffer pending envelopes to a local disk queue until flushed.
  - **Managed SaaS (`devpulse.ritualdev.in`):** Public registry metrics (GitHub stars, npm/PyPI/Crates downloads) use public APIs or user-supplied read-only encrypted tokens. Crash/log payloads undergo pre-storage edge secret & PII scrubbing.
- **Data retention:** Crash events, traces, session replays/RUM aggregates, and audit logs follow your workspace/instance retention configuration and TTL cleanup jobs; telemetry API keys are stored as SHA-256 hashes, third-party tokens use AES-256-GCM encryption at rest, administrative mutations are hash-chained (`HMAC-SHA256`), and outbound webhooks follow the Standard Webhooks (`webhook-id`, `webhook-timestamp`, `webhook-signature`) specification with `crypto.timingSafeEqual`.
- **Out-of-scope vectors:** DevPulse is an observability platform, not an endpoint sandbox or IAM enforcement boundary. Un-scrubbed secrets placed inside custom error metadata before SDK `beforeSend` filtering, compromised host kernels, misconfigured customer database/bucket permissions, or third-party notification endpoints remain outside DevPulse's threat boundary.

---

## Technical Control Alignment (Not a Certification)

- **SOC 2 Type II Control Alignment:** DevPulse implements technical controls and audit-evidence export helpers mapped toward SOC 2 Type II readiness; independent licensed CPA firm attestation is pursued separately and use of this software does not constitute certification.
- **DPDP Act 2023 & GDPR Portability / Erasure:** Project owners and admins can export structured tenant data (`GET /api/v1/privacy/export?projectId=<id>`) or trigger telemetry erasure (`DELETE /api/v1/privacy/export?projectId=<id>&confirm=ERASE_TELEMETRY`) while preserving tamper-evident `audit_logs`.
- **Subprocessors & Retention:** Managed SaaS telemetry respects plan retention TTLs (`7` / `90` / `365` days or customer BYOS S3/R2 buckets); edge visitor digests rotate monthly without persisting raw IPs.

---

## Supported Versions

| Version | Supported |
| --- | --- |
| `1.x` (`main`) | Yes (Active security patches) |
| `< 1.0` | No — please upgrade to latest `main` |
