import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PKG_DIR = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.join(PKG_DIR, "dist");
fs.mkdirSync(DIST_DIR, { recursive: true });

const runtimeBody = `const DEFAULT_ENDPOINT = "https://devpulse.ritualdev.in";

function withDevPulseConfig(nextConfig, options) {
  const base = nextConfig || {};
  const existingEnv =
    base && typeof base.env === "object" && base.env !== null ? base.env : {};
  const release =
    (options && options.release) ||
    process.env.DEVPULSE_RELEASE ||
    process.env.GITHUB_SHA ||
    existingEnv.NEXT_PUBLIC_DEVPULSE_RELEASE ||
    "";

  return {
    ...base,
    productionBrowserSourceMaps:
      base.productionBrowserSourceMaps !== undefined
        ? base.productionBrowserSourceMaps
        : true,
    env: {
      ...existingEnv,
      ...(release ? { NEXT_PUBLIC_DEVPULSE_RELEASE: String(release) } : {}),
      ...(options && options.endpoint
        ? { NEXT_PUBLIC_DEVPULSE_ENDPOINT: String(options.endpoint).replace(/\\/$/, "") }
        : {}),
    },
  };
}

function createOnRequestErrorHandler(config) {
  const apiKey = (config && config.apiKey) || process.env.DEVPULSE_API_KEY || "";
  const endpoint = String(
    (config && config.endpoint) || process.env.DEVPULSE_ENDPOINT || DEFAULT_ENDPOINT
  ).replace(/\\/$/, "");
  const release = (config && config.release) || process.env.DEVPULSE_RELEASE || null;
  const environment = (config && config.environment) || process.env.NODE_ENV || "production";

  return async function onRequestError(error, request, context) {
    if (!apiKey) return false;
    const err = error || {};
    const name = String(err.name || "NextServerError").slice(0, 120);
    const message = String(err.message || "Unhandled Next.js request error").slice(0, 1024);
    const stackTrace = err.stack ? String(err.stack).slice(0, 32768) : null;

    try {
      const res = await fetch(endpoint + "/api/v1/event", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + apiKey,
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
              message:
                ((request && request.method) || "GET") +
                " " +
                ((request && request.path) || (context && context.routePath) || "/"),
              data: {
                digest: err.digest || null,
                routerKind: (context && context.routerKind) || null,
                routeType: (context && context.routeType) || null,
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

function getDevPulseScriptProps(options) {
  const base = String((options && options.endpoint) || DEFAULT_ENDPOINT).replace(/\\/$/, "");
  const props = {
    src: base + "/tracker.js",
    "data-project": options.projectKey,
    "data-vitals": "true",
  };
  if (options.captureCrashes) props["data-crashes"] = "true";
  if (options.release) props["data-version"] = options.release;
  return props;
}
`;

fs.writeFileSync(
  path.join(DIST_DIR, "index.mjs"),
  `${runtimeBody}\nexport { withDevPulseConfig, createOnRequestErrorHandler, getDevPulseScriptProps };\n`,
  "utf8"
);

fs.writeFileSync(
  path.join(DIST_DIR, "index.cjs"),
  `"use strict";\n${runtimeBody}\nmodule.exports = { withDevPulseConfig, createOnRequestErrorHandler, getDevPulseScriptProps };\n`,
  "utf8"
);

fs.writeFileSync(
  path.join(DIST_DIR, "index.d.ts"),
  `export interface DevPulseNextConfig {
  apiKey?: string;
  endpoint?: string;
  release?: string;
  environment?: string;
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
export declare function withDevPulseConfig<T extends Record<string, unknown>>(
  nextConfig: T,
  options?: DevPulseNextConfig
): T;
export declare function createOnRequestErrorHandler(
  config?: DevPulseNextConfig
): (error: unknown, request?: NextRequestContext, context?: NextErrorContext) => Promise<boolean>;
export declare function getDevPulseScriptProps(options: {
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
};
`,
  "utf8"
);

console.log("Built @ritualdev-lab/devpulse-next dist artifacts cleanly.");
