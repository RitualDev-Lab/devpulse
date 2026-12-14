# @ritualdev-lab/devpulse-next

> **Zero-bloat Next.js App Router & Edge SDK for full-stack React teams — capture `onRequestError` server crashes, Core Web Vitals RUM, and source maps without heavy webpack wrappers (`.d.ts` typed).**

[![npm](https://img.shields.io/npm/v/@ritualdev-lab/devpulse-next.svg?style=flat-square&color=cb3837)](https://www.npmjs.com/package/@ritualdev-lab/devpulse-next)
[![TypeScript](https://img.shields.io/badge/TypeScript-Typed-3178C6?style=flat-square)](https://www.typescriptlang.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg?style=flat-square)](https://github.com/RitualDev-Lab/devpulse/blob/main/LICENSE)

## Quickstart

- **Supported Versions:** Next.js `>= 14.0.0` (App Router & Edge Runtime) on Node.js `>= 20.0.0`.
- **Install vs Zero-Install:** Add as a project dependency (`npm install @ritualdev-lab/devpulse-next`), or run the zero-install 5-second CLI simulation (`npx -y @ritualdev-lab/devpulse-cli demo`) and `.next` source-map uploads (`npx -y @ritualdev-lab/devpulse-cli upload-sourcemaps --dir .next`).
- **Companion Tools:** [`@ritualdev-lab/devpulse-cli`](https://www.npmjs.com/package/@ritualdev-lab/devpulse-cli) (`npx -y @ritualdev-lab/devpulse-cli demo`) • [`@ritualdev-lab/devpulse-mcp`](https://www.npmjs.com/package/@ritualdev-lab/devpulse-mcp) (inspect Next.js crashes, Web Vitals & uptime in Claude/Cursor).

```bash
npm install @ritualdev-lab/devpulse-next
```

```ts
// instrumentation.ts (with DEVPULSE_API_KEY in .env)
import { createOnRequestErrorHandler } from "@ritualdev-lab/devpulse-next";
export const onRequestError = createOnRequestErrorHandler({
  apiKey: process.env.DEVPULSE_API_KEY!,
  release: process.env.DEVPULSE_RELEASE,
});
```

**Expected Output:**

```text
# On unhandled App Router / Edge request error:
# POST https://devpulse.ritualdev.in/api/v1/event -> 201 Created (route, runtime & release attached)
```

## Features

- **Next.js App Router `onRequestError`**: Captures server component and route handler errors seamlessly.
- **Edge Runtime Compatible**: Zero native Node-only dependencies cleanly bundled for Vercel/Cloudflare Edge.
- **Core Web Vitals RUM**: Lightweight browser vitals helper + source-map release attribution.

## Configuration

Set `DEVPULSE_API_KEY` and `DEVPULSE_RELEASE` in `.env` / Vercel / Cloudflare environment settings.

## Comparison with Alternatives

| Capability | `@ritualdev-lab/devpulse-next` | `@sentry/nextjs` | Console Logging |
| :--- | :---: | :---: | :---: |
| **Bundle & webpack plugin complexity** | ✅ Minimal zero-bloat SDK | ⚠️ Heavy config wrapper | ✅ Zero |
| **Edge Runtime parity** | ✅ Full ESM + CJS | ⚠️ Edge caveats | ✅ Partial |
| **Native `onRequestError` + Web Vitals** | ✅ Built-in | ✅ Built-in | ❌ None |


---

## Supported Environments, Security & Threat Boundaries

- **Runtime & Modes:** Next.js `>= 14.0.0` App Router & Edge runtimes on Node.js `>= 20` (`npm install @ritualdev-lab/devpulse-next`).
- **Egress Boundary:** Forwards `onRequestError`, Web Vitals RUM beacons, and source maps only to your configured `DEVPULSE_HOST` / DSN endpoint; cookie-free RUM avoids cross-site tracking cookies by design.
- **Out of Scope:** Un-scrubbed request headers/bodies explicitly logged in user handlers, and host Next.js / Edge platform IAM configuration.
- **Policy & Links:** [SECURITY.md](../../SECURITY.md) • [CHANGELOG.md](../../CHANGELOG.md) • [LICENSE](../../LICENSE) (MIT)
