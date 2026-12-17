# devpulse-sdk

> **Status: `KEPT`** — Preserved in DevPulse SDK consolidation for `py.typed` typing, the `devpulse-upload` source-map CLI, offline retries, and Python release health. For standard error/crash capture and distributed tracing/logs, we also recommend the official [`sentry-sdk`](https://pypi.org/project/sentry-sdk/) and [`opentelemetry-sdk`](https://pypi.org/project/opentelemetry-sdk/) via DevPulse standard ingest.

> **Zero-dependency Python telemetry & crash-reporting SDK with breadcrumbs, offline retries, release health & source-map CLI (`py.typed`).**

[![PyPI version](https://img.shields.io/pypi/v/devpulse-sdk.svg?style=flat-square&color=3775A9)](https://pypi.org/project/devpulse-sdk/)
[![Typed](https://img.shields.io/badge/Typing-py.typed-blue?style=flat-square)](https://typing.python.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg?style=flat-square)](https://github.com/RitualDev-Lab/devpulse/blob/main/LICENSE)

## Quickstart

- **Supported Runtimes & Platforms:** Python `>= 3.9` (`py.typed`) on Linux, macOS, and Windows.
- **Install vs One-Off CLI:** Install as a project library (`pip install devpulse-sdk`), or run the symbol uploader on demand via `uvx --from devpulse-sdk devpulse-upload --dir ./dist`.

```bash
pip install devpulse-sdk
```

```python
import devpulse_sdk

devpulse_sdk.init(api_key="dp_live_...", release="v1.2.0")
devpulse_sdk.add_breadcrumb(category="worker", message="Booted queue consumer")
# Expected: SDK initialized; unhandled exceptions & breadcrumbs enqueue locally for configured host
```

## Features

- **Global Exception Hooks**: Automatic `sys.excepthook` and `threading.excepthook` crash capture.
- **Thread-Safe Breadcrumbs & Offline Queue**: Disk-backed exponential retry buffer with zero external dependencies.
- **CLI Artifact Uploader (`devpulse-upload`)**: Built-in release tracking + PEP 561 `py.typed` type annotations.

## Configuration

```bash
export DEVPULSE_API_KEY="dp_live_..."
export DEVPULSE_RELEASE="v1.2.0"
devpulse-upload --dir ./dist
```

## Comparison with Alternatives

| Capability | `devpulse-sdk` | `sentry-sdk` | Python `logging` |
| :--- | :---: | :---: | :---: |
| **External runtime dependencies** | ✅ Zero dependencies | ❌ Requires `urllib3` + `certifi` | ✅ Stdlib |
| **Disk-backed offline retry queue** | ✅ Built-in | ❌ Drops on restart | ❌ Local only |
| **PEP 561 Typed (`py.typed`)** | ✅ Included | ✅ Included | ⚠️ Unstructured |


---

## Supported Environments, Security & Threat Boundaries

- **Runtime & Modes:** Python `>= 3.9` (`pip install devpulse-sdk`; optional `devpulse-upload` CLI for source maps).
- **Egress & Retention:** Zero runtime third-party Python dependencies (`urllib` stdlib). Captures exceptions, breadcrumbs, and logging handlers and sends them solely to your configured `host` / DSN after local `before_send` filtering; opt-in offline retry buffers unsent events to local disk until delivery.
- **Out of Scope:** Secrets explicitly attached inside custom extra/context dicts if not filtered in `before_send`, and local OS file permissions on the disk retry queue.
- **Policy & Links:** [SECURITY.md](https://github.com/RitualDev-Lab/devpulse/blob/main/SECURITY.md) • [CHANGELOG.md](https://github.com/RitualDev-Lab/devpulse/blob/main/CHANGELOG.md) • [LICENSE](https://github.com/RitualDev-Lab/devpulse/blob/main/LICENSE) (MIT)
