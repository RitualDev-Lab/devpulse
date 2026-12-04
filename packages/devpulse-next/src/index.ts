const DEFAULT_ENDPOINT = "https://devpulse.ritualdev.in";

export interface DevPulseNextConfig {
  apiKey?: string;
  endpoint?: string;
  release?: string;
  environment?: string;
}

export interface NextRequestErrorInfo {
  digest?: string;
  message?: string;
  name?: string;
  stack?: string;
}

export interface NextRequestContext {
  path?: string;
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
}

export interface NextErrorContext {
  routerKind?: string;
  routePath?: string;
  routeType?: string;
}

/**
 * Wraps Next.js next.config to expose release metadata for source-map & SymCache linking.
 */
export function withDevPulseConfig<T extends Record<string, unknown>>(
  nextConfig: T,
  options?: DevPulseNextConfig
): T {
  const existingEnv =
    nextConfig && typeof nextConfig.env === "object" && nextConfig.env !== null
      ? (nextConfig.env as Record<string, string>)
      : {};
  const release =
    options?.release ||
    process.env.DEVPULSE_RELEASE ||
    process.env.GITHUB_SHA ||
    existingEnv.NEXT_PUBLIC_DEVPULSE_RELEASE ||
    "";

  return {
    ...nextConfig,
    productionBrowserSourceMaps: nextConfig.productionBrowserSourceMaps ?? true,
    env: {
      ...existingEnv,
      ...(release ? { NEXT_PUBLIC_DEVPULSE_RELEASE: String(release) } : {}),
      ...(options?.endpoint
        ? { NEXT_PUBLIC_DEVPULSE_ENDPOINT: options.endpoint.replace(/\/$/, "") }
        : {}),
    },
  };
}

/**
 * Builds Next.js `instrumentation.ts` `onRequestError` handler posting server/Edge crashes to DevPulse.
 */
export function createOnRequestErrorHandler(config?: DevPulseNextConfig) {
  const apiKey = config?.apiKey || process.env.DEVPULSE_API_KEY || "";
  const endpoint = (
    config?.endpoint ||
    process.env.DEVPULSE_ENDPOINT ||
    DEFAULT_ENDPOINT
  ).replace(/\/$/, "");
  const release = config?.release || process.env.DEVPULSE_RELEASE || null;
  const environment =
    config?.environment || process.env.NODE_ENV || "production";

  return async function onRequestError(
    error: unknown,
    request?: NextRequestContext,
    context?: NextErrorContext
  ): Promise<boolean> {
    if (!apiKey) return false;
    const err = error as NextRequestErrorInfo | Error | undefined;
    const name = String(err?.name || "NextServerError").slice(0, 120);
    const message = String(err?.message || "Unhandled Next.js request error").slice(0, 1024);
    const stackTrace = err?.stack ? String(err.stack).slice(0, 32768) : null;

    try {
      const res = await fetch(`${endpoint}/api/v1/event`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          errorName: name,
          message,
          stackTrace,
          runtime: process.env.NEXT_RUNTIME === "edge" ? "cloudflare-workers" : "nextjs",
          environment,
          version: release,
          breadcrumbs: [
            {
              category: "navigation",
              level: "error",
              message: `${request?.method || "GET"} ${request?.path || context?.routePath || "/"}`,
              data: {
                digest: (err as NextRequestErrorInfo)?.digest || null,
                routerKind: context?.routerKind || null,
                routeType: context?.routeType || null,
              },
            },
          ],
        }),
      });
      return res.ok;
    } catch {
      return false;
    }
  };
}

/**
 * Generates attributes for `<Script>` embedding DevPulse's `< 2 KB` brotli Core Web Vitals RUM beacon.
 */
export function getDevPulseScriptProps(options: {
  projectKey: string;
  endpoint?: string;
  captureCrashes?: boolean;
  release?: string;
}): {
  src: string;
  "data-project": string;
  "data-vitals": "true";
  "data-crashes"?: "true";
  "data-version"?: string;
} {
  const base = (options.endpoint || DEFAULT_ENDPOINT).replace(/\/$/, "");
  return {
    src: `${base}/tracker.js`,
    "data-project": options.projectKey,
    "data-vitals": "true",
    ...(options.captureCrashes ? { "data-crashes": "true" } : {}),
    ...(options.release ? { "data-version": options.release } : {}),
  };
}
