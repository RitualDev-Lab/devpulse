# @ritualdev-lab/devpulse-next

Official DevPulse Next.js App Router, Edge Runtime, and Core Web Vitals SDK.

## Install

```bash
npm install @ritualdev-lab/devpulse-next
```

## 60-Second Quickstart

```ts
// instrumentation.ts
import { createOnRequestErrorHandler } from "@ritualdev-lab/devpulse-next";

export const onRequestError = createOnRequestErrorHandler({
  apiKey: process.env.DEVPULSE_API_KEY!,
});
```
