# @ritualdev-lab/devpulse-next

> **DevPulse Next.js App Router & Edge Runtime SDK for `onRequestError` crash capture, Core Web Vitals RUM & source maps (`d.ts` typed).**

[![npm](https://img.shields.io/npm/v/@ritualdev-lab/devpulse-next.svg?style=flat-square&color=cb3837)](https://www.npmjs.com/package/@ritualdev-lab/devpulse-next)
[![TypeScript](https://img.shields.io/badge/TypeScript-Typed-3178C6?style=flat-square)](https://www.typescriptlang.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg?style=flat-square)](https://github.com/RitualDev-Lab/devpulse/blob/main/LICENSE)

## Quickstart

```bash
npm install @ritualdev-lab/devpulse-next
```

```ts
// instrumentation.ts
import { createOnRequestErrorHandler } from "@ritualdev-lab/devpulse-next";

export const onRequestError = createOnRequestErrorHandler({
  apiKey: process.env.DEVPULSE_API_KEY!,
});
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
