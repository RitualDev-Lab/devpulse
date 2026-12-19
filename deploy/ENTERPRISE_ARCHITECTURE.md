# DevPulse Enterprise & Air-Gapped VPC Architecture Guide

This document defines the deployment topology, storage modes, database tenant isolation, IAM/ReBAC authorization, and network security boundary for running **DevPulse** inside private cloud VPCs or air-gapped enterprise networks.

---

## 1. Active Runtime Storage & Selectable Enterprise Topologies (`src/db/index.ts`, `src/db/postgres-oltp.ts`, `src/db/enterprise-adapter.ts`)

DevPulse's primary OLTP database runtime (`src/db/index.ts`) supports selectable backends driven by `DEVPULSE_STORAGE_MODE`:

| Mode | Relational Store | Analytical Time-Series Store | Object Store | Integration Status |
| :--- | :--- | :--- | :--- | :--- |
| **`edge`** (default) | Managed Turso / self-hosted `libsql-server` | Hourly rollup tables + Analytics Engine | Cloudflare R2 (`DEVPULSE_R2` + S3-compatible) | **Active runtime default** (Workers, Docker Compose, Helm) |
| **`lean`** | PostgreSQL 16 + `FORCE ROW LEVEL SECURITY` (`postgres-oltp.ts`) | Indexed PostgreSQL / TimescaleDB partitions | AWS S3 / MinIO | **Selectable primary OLTP runtime** (`DEVPULSE_STORAGE_MODE=lean` + `POSTGRES_DATABASE_URL`) |
| **`scale`** | PostgreSQL 16 + `FORCE ROW LEVEL SECURITY` (`postgres-oltp.ts`) | ClickHouse OLAP (`unified_events`, `otel_spans`, `error_events`) | AWS S3 / MinIO | **Selectable primary OLTP + ClickHouse OLAP runtime** (`DEVPULSE_STORAGE_MODE=scale` + `CLICKHOUSE_URL`) |

---

## 2. Zero-Egress Air-Gapped Kubernetes Deployment (`deploy/helm/devpulse/`)

- Containers enforce `runAsNonRoot: true`, `readOnlyRootFilesystem: true`, `allowPrivilegeEscalation: false`, `capabilities.drop: ["ALL"]`, and `RuntimeDefault` seccomp profile.
- When `networkPolicy.airgappedZeroEgress=true`, Kubernetes `NetworkPolicy` blocks all public internet egress and permits traffic strictly to internal CoreDNS, VPC PostgreSQL/ClickHouse, internal OIDC/Keycloak, and OpenFGA.
- Set `global.imageRegistry` to your internal mirror (Harbor / Artifactory / ECR Private).

---

## 3. PostgreSQL Row-Level Security (`FORCE ROW LEVEL SECURITY`)

Apply `drizzle/pg-rls-migration.sql` to enable `FORCE ROW LEVEL SECURITY` on all tenant-scoped tables. All backend queries execute inside `withTenantTx(client, orgId, ...)` (`src/db/postgres-rls.ts`), which binds `set_config('app.current_org_id', $1, true)` to the transaction lifecycle so pooled connections cannot leak rows across organizations.

---

## 4. Air-Gapped IAM & OpenFGA ReBAC (`src/lib/security/openfga.ts`)

- Supports internal **OIDC / Keycloak / Dex** and **SAML 2.0 + SCIM v2** directory sync with zero external auth dependencies.
- Evaluates fine-grained resource inheritance (`organization` &rarr; `workspace` &rarr; `project` &rarr; `secret_vault`) through `evaluateRebacPermission`, enforcing fail-closed separation between read-only `viewer` roles and `can_read_secrets`.
