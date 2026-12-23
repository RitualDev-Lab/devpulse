# devpulse-sdk — Official Rust Error Tracking, Panic Hook & Telemetry SDK

[![Crates.io](https://img.shields.io/crates/v/devpulse-sdk.svg)](https://crates.io/crates/devpulse-sdk)
[![Docs.rs](https://img.shields.io/docsrs/devpulse-sdk)](https://docs.rs/devpulse-sdk)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)

> **Status: `KEPT`** — Preserved in the DevPulse SDK suite for panic hooks, built-in PII scrubbing, bounded offline retry queues, custom metrics, and release-health tagging. For standard Sentry envelopes or OpenTelemetry OTLP/HTTP traces, you can also point [`sentry`](https://crates.io/crates/sentry) and `opentelemetry-otlp` directly at DevPulse ingest endpoints.

Lightweight, synchronous-first **Rust crash reporting, panic capture, release health, and application telemetry SDK** for **[DevPulse](https://devpulse.ritualdev.in)** — the open-source, self-hostable observability, OpenTelemetry tracing, and AI-agent telemetry platform.

Designed to work with **zero Tokio/async runtime lock-in**, built-in client-side PII redaction, and an offline disk-backed retry queue with exponential backoff.

---

## Why `devpulse-sdk`?

| Capability | Details |
|---|---|
| **Panic Hook & Backtraces** | `install_panic_hook()` wraps `std::panic::set_hook`, captures full `std::backtrace::Backtrace`, preserves any prior hook, and transmits crash payloads automatically. |
| **Client-Side PII Scrubbing** | `redact_pii()` strips emails (`[REDACTED_EMAIL]`), `Bearer`/`Basic` auth tokens (`[REDACTED_TOKEN]`), and API keys (`dp_live_`, `sk_live_`, `sk_test_`, `ghp_`, `gho_`) before telemetry leaves the host. |
| **Bounded Offline Retry Queue** | Failed network deliveries persist to an optional `queue_file` (JSON) up to `max_queue_size` and flush with exponential backoff (`flush()`). |
| **Release & Commit Correlation** | Correlate panics, error spikes, and custom metrics against `release`, `commit_sha`, and `environment`. |
| **No Heavy Async Runtime Required** | Backed by `ureq` + `serde_json` so it runs cleanly inside CLI binaries, edge workers, embedded agents, and async services alike. |

---

## Installation

Add `devpulse-sdk` to your `Cargo.toml`:

```bash
cargo add devpulse-sdk
```

Or manually in `Cargo.toml`:

```toml
[dependencies]
devpulse-sdk = "0.2.1"
```

---

## Quickstart

```rust
use devpulse_sdk::{DevPulseClient, DevPulseConfig};
use std::path::PathBuf;

fn main() {
    let pulse = DevPulseClient::new(DevPulseConfig {
        api_key: std::env::var("DEVPULSE_API_KEY").unwrap_or_else(|_| "dp_live_your_key".into()),
        endpoint: "https://devpulse.ritualdev.in".into(),
        release: Some("billing-worker@1.4.0".into()),
        commit_sha: option_env!("GIT_SHA").map(String::from),
        environment: "production".into(),
        queue_file: Some(PathBuf::from("/tmp/devpulse-queue.json")),
        ..Default::default()
    });

    // 1. Install automatic panic hook (preserves previous panic handlers)
    pulse.clone().install_panic_hook();

    // 2. Record structured breadcrumbs (automatically scrubbed if scrub_pii = true)
    pulse.add_breadcrumb("http", "info", "POST /v1/checkout for alice@example.com");
    pulse.add_breadcrumb("db", "info", "Committed order #4821");

    // 3. Track release sessions & custom numeric metrics
    pulse.track_release_session();
    pulse.track_metric("queue_depth", 12.0);

    // 4. Manually capture handled errors with optional stack traces
    let ok = pulse.capture_error(
        "UpstreamTimeout",
        "Payment gateway timed out after 3000ms",
        Some("at checkout::process (src/checkout.rs:88)"),
    );
    if !ok {
        eprintln!("Queued locally ({} pending)", pulse.pending_queue_size());
    }

    // 5. Flush buffered offline events when connectivity returns
    let flushed = pulse.flush();
    println!("Flushed {flushed} queued telemetry events");
}
```

---

## Configuration (`DevPulseConfig`)

| Field | Type | Default | Description |
|---|---|---|---|
| `api_key` | `String` | *(required)* | Project API key (`dp_live_...`). Panics in `DevPulseClient::new` if blank. |
| `endpoint` | `String` | `"https://devpulse.ritualdev.in"` | Base DevPulse ingest URL (Cloudflare Workers, self-hosted Next.js, or Docker). |
| `release` | `Option<String>` | `None` | Release identifier attached to events, sessions, and metrics. |
| `commit_sha` | `Option<String>` | `None` | Git commit SHA for source/regression attribution. |
| `environment` | `String` | `"production"` | Deployment environment (`production`, `staging`, `development`). |
| `max_breadcrumbs` | `usize` | `40` | Maximum ring-buffer breadcrumbs attached to each error event. |
| `max_queue_size` | `usize` | `100` | Maximum queued offline beacons before evicting oldest entries. |
| `max_retries` | `u32` | `4` | Maximum retry attempts per queued payload. |
| `scrub_pii` | `bool` | `true` | Redact emails, auth headers, and API keys client-side before sending. |
| `queue_file` | `Option<PathBuf>` | `None` | Optional file path for persisting queued events across process restarts. |

---

## Client-Side PII Redaction (`redact_pii`)

Even before network transmission, `devpulse_sdk::redact_pii(input)` masks sensitive tokens:

```rust
use devpulse_sdk::redact_pii;

let clean = redact_pii("Authorization: Bearer sk_live_secret123 for alice@acme.com");
// "Authorization: Bearer [REDACTED_TOKEN] for [REDACTED_EMAIL]"
```

---

## DevPulse Ecosystem

Pair `devpulse-sdk` with the rest of the DevPulse observability suite:

- **Dashboard & Self-Hosted Server:** [github.com/RitualDev-Lab/devpulse](https://github.com/RitualDev-Lab/devpulse) · [devpulse.ritualdev.in](https://devpulse.ritualdev.in)
- **MCP Server (Claude / Cursor / Antigravity):** `@ritualdev-lab/devpulse-mcp`
- **JavaScript / TypeScript SDK:** `@ritualdev-lab/devpulse-js`
- **Next.js App Router & Edge SDK:** `@ritualdev-lab/devpulse-next`
- **React Native / Expo SDK:** `@ritualdev-lab/devpulse-react-native`
- **CLI (Sourcemaps, DWARF/dSYM SymCache):** `@ritualdev-lab/devpulse-cli`

For OpenTelemetry (`OTLP/HTTP`) trace ingestion or Sentry-protocol compatibility, point standard `opentelemetry` / `sentry` Rust crates directly at your DevPulse `/api/v1` ingest endpoints.

---

## License

MIT © [RitualDev Lab](https://github.com/RitualDev-Lab/devpulse)
