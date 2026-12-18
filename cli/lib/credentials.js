// Stored CLI credentials for `devpulse login` / `devpulse logout`.
// The key lives in a per-user file (mode 0600 where the OS supports it) so it never has to be
// typed into a command line or appear in shell history.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const KEY_PATTERN = /^[\x21-\x7e]{8,256}$/;

function credentialsPath() {
  const dir = process.env.DEVPULSE_CONFIG_DIR || path.join(os.homedir(), ".config", "devpulse");
  return path.join(dir, "credentials.json");
}

function readCredentials() {
  try {
    const raw = fs.readFileSync(credentialsPath(), "utf8").replace(/^\uFEFF/, "");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.apiKey === "string" && KEY_PATTERN.test(parsed.apiKey)) {
      return {
        apiKey: parsed.apiKey,
        endpoint: typeof parsed.endpoint === "string" ? parsed.endpoint : undefined,
        deviceId: typeof parsed.deviceId === "string" ? parsed.deviceId : undefined,
        organizationId: typeof parsed.organizationId === "string" ? parsed.organizationId : undefined,
        policy: parsed.policy && typeof parsed.policy === "object" ? parsed.policy : undefined,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function writeCredentials({ apiKey, endpoint, deviceId, organizationId, policy }) {
  const file = credentialsPath();
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const payload = {
    apiKey,
    endpoint,
    savedAt: new Date().toISOString(),
  };
  if (deviceId) payload.deviceId = deviceId;
  if (organizationId) payload.organizationId = organizationId;
  if (policy && typeof policy === "object") payload.policy = policy;
  fs.writeFileSync(file, JSON.stringify(payload, null, 2) + "\n", {
    mode: 0o600,
  });
  // The mode argument is ignored for existing files and on Windows, so tighten it explicitly where possible.
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    /* best effort */
  }
  return file;
}

function managedConfigPaths() {
  if (process.env.DEVPULSE_MANAGED_CONFIG) {
    return [process.env.DEVPULSE_MANAGED_CONFIG];
  }
  const winProgramData = process.env.ProgramData || "C:\\ProgramData";
  const candidates = [];
  if (process.platform === "darwin") {
    candidates.push("/Library/Application Support/DevPulse/managed.json");
  } else if (process.platform === "win32") {
    candidates.push(path.join(winProgramData, "DevPulse", "managed.json"));
  } else {
    candidates.push("/etc/devpulse/managed.json");
  }
  for (const fallback of [
    "/Library/Application Support/DevPulse/managed.json",
    path.join(winProgramData, "DevPulse", "managed.json"),
    "/etc/devpulse/managed.json",
  ]) {
    if (!candidates.includes(fallback)) candidates.push(fallback);
  }
  return candidates;
}

function readManagedConfig() {
  for (const candidate of managedConfigPaths()) {
    try {
      const raw = fs.readFileSync(candidate, "utf8").replace(/^\uFEFF/, "");
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.orgEnrollmentToken === "string" && parsed.orgEnrollmentToken.trim()) {
        return {
          path: candidate,
          orgEnrollmentToken: parsed.orgEnrollmentToken.trim(),
          endpoint: typeof parsed.endpoint === "string" ? parsed.endpoint.replace(/\/$/, "") : undefined,
          organizationId: typeof parsed.organizationId === "string" ? parsed.organizationId : undefined,
          projectId: typeof parsed.projectId === "string" ? parsed.projectId : undefined,
          policy: parsed.policy && typeof parsed.policy === "object" ? parsed.policy : undefined,
          raw: parsed,
        };
      }
    } catch {
      /* ignore missing or unreadable MDM path */
    }
  }
  return null;
}

async function ensureFleetEnrolled({ endpoint, cliVersion, sdkVersion, rotateKey = false, fetchImpl } = {}) {
  const managed = readManagedConfig();
  if (!managed) {
    return { status: "no-managed-config" };
  }

  const targetEndpoint = (endpoint || managed.endpoint || "https://devpulse.ritualdev.in").replace(/\/$/, "");
  const existing = readCredentials();
  if (existing && existing.apiKey && !rotateKey) {
    return {
      status: "already-enrolled",
      apiKey: existing.apiKey,
      endpoint: existing.endpoint || targetEndpoint,
      deviceId: existing.deviceId,
      organizationId: existing.organizationId || managed.organizationId,
      managedPath: managed.path,
      policy: existing.policy || managed.policy || null,
    };
  }

  let username = "unknown";
  try {
    username = os.userInfo().username || process.env.USER || process.env.USERNAME || "unknown";
  } catch {
    username = process.env.USER || process.env.USERNAME || "unknown";
  }

  const fn = fetchImpl || fetch;
  const res = await fn(`${targetEndpoint}/api/v1/fleet/enroll`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      orgEnrollmentToken: managed.orgEnrollmentToken,
      hostname: os.hostname(),
      osPlatform: process.platform,
      osVersion: os.release(),
      arch: process.arch,
      cliVersion: cliVersion || "1.0.3",
      sdkVersion: sdkVersion || undefined,
      username,
      rotateKey: Boolean(rotateKey),
    }),
    signal: AbortSignal.timeout(10000),
  });

  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    return {
      status: "error",
      httpStatus: res.status,
      error: (data && data.error) || `Enrollment rejected (HTTP ${res.status})`,
      managedPath: managed.path,
      endpoint: targetEndpoint,
    };
  }

  const nextKey = data && typeof data.machineApiKey === "string" ? data.machineApiKey : existing?.apiKey;
  if (nextKey && isWellFormedKey(nextKey)) {
    writeCredentials({
      apiKey: nextKey,
      endpoint: targetEndpoint,
      deviceId: data?.deviceId,
      organizationId: data?.organizationId || managed.organizationId,
      policy: data?.policy || managed.policy || null,
    });
  }

  return {
    status: "enrolled",
    apiKey: nextKey || "",
    deviceId: data?.deviceId,
    organizationId: data?.organizationId || managed.organizationId,
    organizationName: data?.organizationName,
    endpoint: targetEndpoint,
    managedPath: managed.path,
    policy: data?.policy || managed.policy || null,
  };
}

function deleteCredentials() {
  try {
    fs.unlinkSync(credentialsPath());
    return true;
  } catch {
    return false;
  }
}

// Precedence: explicit --key, then environment variables, then the stored login.
function resolveApiKey(flagKey) {
  return flagKey || process.env.DEVPULSE_API_KEY || process.env.DEVPULSE_TOKEN || (readCredentials() || {}).apiKey || "";
}

function isWellFormedKey(key) {
  return KEY_PATTERN.test(key);
}

// Hidden prompt on a TTY; otherwise the first line of piped stdin (e.g. `printf %s "$KEY" | devpulse login`).
function readSecret(question) {
  if (!process.stdin.isTTY) {
    return new Promise((resolve) => {
      let data = "";
      process.stdin.setEncoding("utf8");
      process.stdin.on("data", (chunk) => (data += chunk));
      process.stdin.on("end", () => resolve(data.split(/\r?\n/)[0].trim()));
    });
  }
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    let value = "";
    process.stderr.write(question);
    const finish = (err, result) => {
      stdin.removeListener("data", onData);
      stdin.setRawMode(false);
      stdin.pause();
      process.stderr.write("\n");
      if (err) reject(err);
      else resolve(result);
    };
    const onData = (chunk) => {
      for (const ch of chunk.toString("utf8")) {
        if (ch === "\r" || ch === "\n" || ch === "\u0004") return finish(null, value);
        if (ch === "\u0003") return finish(new Error("Login cancelled."));
        if (ch === "\u007f" || ch === "\b") value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on("data", onData);
  });
}

module.exports = {
  credentialsPath,
  readCredentials,
  writeCredentials,
  deleteCredentials,
  resolveApiKey,
  isWellFormedKey,
  readSecret,
  managedConfigPaths,
  readManagedConfig,
  ensureFleetEnrolled,
};
