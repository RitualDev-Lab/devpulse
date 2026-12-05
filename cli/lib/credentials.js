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
    const parsed = JSON.parse(fs.readFileSync(credentialsPath(), "utf8"));
    if (parsed && typeof parsed.apiKey === "string" && KEY_PATTERN.test(parsed.apiKey)) {
      return { apiKey: parsed.apiKey, endpoint: typeof parsed.endpoint === "string" ? parsed.endpoint : undefined };
    }
    return null;
  } catch {
    return null;
  }
}

function writeCredentials({ apiKey, endpoint }) {
  const file = credentialsPath();
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, JSON.stringify({ apiKey, endpoint, savedAt: new Date().toISOString() }, null, 2) + "\n", {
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
};
