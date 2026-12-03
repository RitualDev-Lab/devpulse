export interface DistributedRunnerEndpoint {
  region: string;
  url: string;
  authToken?: string;
}

export interface DistributedStepSpec {
  action: "goto" | "fetch" | "submitForm";
  target: string;
  method: "GET" | "POST" | "HEAD";
  expectStatus: number;
  expectText?: string;
  expectJsonKey?: string;
  maxLatencyMs?: number;
  bodyJson?: string;
}

export interface DistributedSyntheticSpec {
  name: string;
  baseUrl: string;
  steps: DistributedStepSpec[];
}

export interface DistributedStepResult {
  stepIndex: number;
  action: string;
  url: string;
  statusCode: number | null;
  latencyMs: number;
  passed: boolean;
  error?: string;
}

const runnerFailureState = new Map<string, { failures: number; openUntil: number }>();

export function resolveDistributedRunnerEndpoints(
  envJson: string | undefined = process.env.SYNTHETIC_RUNNER_URLS
): Map<string, DistributedRunnerEndpoint[]> {
  const out = new Map<string, DistributedRunnerEndpoint[]>();
  if (!envJson?.trim()) return out;
  try {
    const parsed = JSON.parse(envJson) as Record<
      string,
      string | string[] | { url: string; authToken?: string } | Array<{ url: string; authToken?: string }>
    >;
    for (const [region, val] of Object.entries(parsed)) {
      const items = Array.isArray(val) ? val : [val];
      const normalized = items
        .map((item) =>
          typeof item === "string"
            ? { region, url: item }
            : item && typeof item.url === "string"
              ? { region, url: item.url, authToken: item.authToken }
              : null
        )
        .filter((x): x is DistributedRunnerEndpoint => Boolean(x));
      if (normalized.length > 0) out.set(region.toLowerCase(), normalized);
    }
  } catch {
    // ignore malformed SYNTHETIC_RUNNER_URLS
  }
  return out;
}

export async function dispatchToDistributedRunner(
  parsed: DistributedSyntheticSpec,
  region: string,
  candidates: DistributedRunnerEndpoint[]
): Promise<{
  status: "pass" | "fail";
  totalLatencyMs: number;
  stepResults: DistributedStepResult[];
  errorMessage: string | null;
  runnerEndpoint?: string;
} | null> {
  const now = Date.now();
  for (const cand of candidates) {
    const state = runnerFailureState.get(cand.url);
    if (state && state.openUntil > now) continue;
    try {
      const res = await fetch(cand.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-DevPulse-Region": region,
          ...(cand.authToken ? { Authorization: `Bearer ${cand.authToken}` } : {}),
        },
        body: JSON.stringify({ region, spec: parsed }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        const nextFails = (state?.failures ?? 0) + 1;
        runnerFailureState.set(cand.url, {
          failures: nextFails,
          openUntil: nextFails >= 3 ? now + 30_000 : 0,
        });
        continue;
      }
      runnerFailureState.delete(cand.url);
      const data = (await res.json()) as {
        status: "pass" | "fail";
        totalLatencyMs: number;
        stepResults?: DistributedStepResult[];
        errorMessage?: string | null;
      };
      return {
        status: data.status === "pass" ? "pass" : "fail",
        totalLatencyMs: Number(data.totalLatencyMs || 1),
        stepResults: Array.isArray(data.stepResults) ? data.stepResults : [],
        errorMessage: data.errorMessage ?? null,
        runnerEndpoint: cand.url,
      };
    } catch {
      const nextFails = (state?.failures ?? 0) + 1;
      runnerFailureState.set(cand.url, {
        failures: nextFails,
        openUntil: nextFails >= 3 ? now + 30_000 : 0,
      });
    }
  }
  return null;
}
