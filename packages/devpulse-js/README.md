# @ritualdev-lab/devpulse-js

> **Zero-dependency JS/TS telemetry & crash-reporting SDK with automatic breadcrumbs, offline retries & source-map release tracking (`d.ts` typed).**

[![npm](https://img.shields.io/npm/v/@ritualdev-lab/devpulse-js.svg?style=flat-square&color=cb3837)](https://www.npmjs.com/package/@ritualdev-lab/devpulse-js)
[![TypeScript](https://img.shields.io/badge/TypeScript-Typed-3178C6?style=flat-square)](https://www.typescriptlang.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg?style=flat-square)](https://github.com/RitualDev-Lab/devpulse/blob/main/LICENSE)

## Quick Start

- **Supported Runtimes:** Node.js `>= 20`, modern browsers, and Edge runtimes (`d.ts` included).
- **Install:** Add as a project dependency (`npm install @ritualdev-lab/devpulse-js`), or run companion CLI tasks with `npx -y @ritualdev-lab/devpulse-cli`.

```bash
npm install @ritualdev-lab/devpulse-js
```

```ts
import { init, addBreadcrumb, trackEvent } from "@ritualdev-lab/devpulse-js";

init({ apiKey: "dp_live_...", release: "v1.2.0" });
addBreadcrumb({ category: "ui", level: "info", message: "Opened settings" });
trackEvent("app_launch");
// Expected: queued event "app_launch" + breadcrumb sent to configured DevPulse host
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
