import assert from "node:assert/strict";
import {
  createOnRequestErrorHandler,
  getDevPulseScriptProps,
  withDevPulseConfig,
} from "./dist/index.mjs";

const cfg = withDevPulseConfig({ reactStrictMode: true }, { release: "v2.0.1" });
assert.equal(cfg.productionBrowserSourceMaps, true);
assert.equal(cfg.env.NEXT_PUBLIC_DEVPULSE_RELEASE, "v2.0.1");

const scriptProps = getDevPulseScriptProps({ projectKey: "dp_pub_demo", captureCrashes: true });
assert.equal(scriptProps["data-vitals"], "true");
assert.equal(scriptProps["data-project"], "dp_pub_demo");

const prevFetch = globalThis.fetch;
let captured = null;
globalThis.fetch = async (url, init) => {
  captured = { url: String(url), headers: init.headers, body: JSON.parse(init.body) };
  return new Response(JSON.stringify({ ok: true }), { status: 201 });
};

try {
  const onRequestError = createOnRequestErrorHandler({
    apiKey: "dp_live_next_test",
    endpoint: "https://devpulse.ritualdev.in",
    release: "v2.0.1",
  });
  const ok = await onRequestError(
    new Error("Database pool exhausted"),
    { method: "POST", path: "/api/checkout" },
    { routerKind: "App Router", routePath: "/api/checkout", routeType: "route" }
  );
  assert.equal(ok, true);
  assert.equal(captured.url, "https://devpulse.ritualdev.in/api/v1/event");
  assert.equal(captured.headers.Authorization, "Bearer dp_live_next_test");
  assert.equal(captured.body.version, "v2.0.1");
  console.log("@ritualdev-lab/devpulse-next tests PASSED");
} finally {
  globalThis.fetch = prevFetch;
}
