# @ritualdev-lab/devpulse-js

> **Zero-dependency JS/TS crash-reporting and telemetry SDK for Node.js, browser, and Edge teams — stop losing offline errors with built-in breadcrumbs, PII scrubbing, and exponential retries (`.d.ts` typed).**

[![npm](https://img.shields.io/npm/v/@ritualdev-lab/devpulse-js.svg?style=flat-square&color=cb3837)](https://www.npmjs.com/package/@ritualdev-lab/devpulse-js)
[![TypeScript](https://img.shields.io/badge/TypeScript-Typed-3178C6?style=flat-square)](https://www.typescriptlang.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg?style=flat-square)](https://github.com/RitualDev-Lab/devpulse/blob/main/LICENSE)

## Quick Start

- **Supported Versions:** Node.js `>= 20.0.0`, modern browsers, and Edge runtimes (`d.ts` included).
- **Install vs Zero-Install:** Add as a project dependency (`npm install @ritualdev-lab/devpulse-js`), or try the zero-install 5-second local simulation first (`npx -y @ritualdev-lab/devpulse-cli demo`).
- **Companion Tools:** [`@ritualdev-lab/devpulse-cli`](https://www.npmjs.com/package/@ritualdev-lab/devpulse-cli) (`npx -y @ritualdev-lab/devpulse-cli demo`) • [`@ritualdev-lab/devpulse-mcp`](https://www.npmjs.com/package/@ritualdev-lab/devpulse-mcp) (inspect crashes, OTel traces & uptime in Claude/Cursor).

```bash
npm install @ritualdev-lab/devpulse-js
```

```ts
import { init, addBreadcrumb, trackEvent } from "@ritualdev-lab/devpulse-js";
init({ apiKey: process.env.DEVPULSE_API_KEY!, release: "v1.2.0" });
addBreadcrumb({ category: "ui", level: "info", message: "Opened checkout" });
await trackEvent("app_launch");
console.log("DevPulse initialized & tracked app_launch");
```

**Expected Output:**

```text
DevPulse initialized & tracked app_launch
# POST https://devpulse.ritualdev.in/api/v1/analytics -> 201 Created (release: v1.2.0)
```

## Features

- **Automatic Breadcrumbs**: Records `fetch`, `console.error`, and UI click trails cleanly.
- **Offline Retry Queue**: Buffers events locally on disconnect with exponential backoff.
- **Release Health & TypeScript Definitions**: Ships `.d.ts` declarations (`./dist/index.d.ts`) + CJS/ESM bundles.

## Configuration

Upload source maps for CI release symbolication:

```bash
npx @ritualdev-lab/devpulse-cli upload-sourcemaps --key dp_live_... --release v1.2.0 --dir ./dist
```

## Comparison with Alternatives

| Capability | `@ritualdev-lab/devpulse-js` | `@sentry/browser` | Custom `fetch` Logger |
| :--- | :---: | :---: | :---: |
| **Runtime bundle dependencies** | ✅ Zero dependencies | ❌ Multi-package tree | ✅ Zero |
| **Offline exponential retry queue** | ✅ Built-in | ⚠️ Limited | ❌ Drops offline crashes |
| **Built-in release health & breadcrumbs** | ✅ Built-in | ✅ Built-in | ❌ Manual |


---

## Supported Environments, Security & Threat Boundaries

- **Runtime & Modes:** Node.js `>= 20`, modern browsers, and Edge runtimes (`npm install @ritualdev-lab/devpulse-js`, or `npx devpulse-sdk`).
- **Egress & Retention:** Captures exceptions, breadcrumbs, release health, and sessions only when initialized and transmits to your configured `host` / DSN (`beforeSend` runs locally before network egress). Opt-in offline retry queues persist unsent envelopes to local storage/disk until flushed.
- **Out of Scope:** Unfiltered PII or secrets attached manually to custom tags/contexts outside `beforeSend` scrubbing, and third-party network intermediaries.
- **Policy & Links:** [SECURITY.md](../../SECURITY.md) • [CHANGELOG.md](../../CHANGELOG.md) • [LICENSE](../../LICENSE) (MIT)
