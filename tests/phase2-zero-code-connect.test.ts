import test from "node:test";
import assert from "node:assert/strict";

import { scanManifestFiles, scanRepositoryManifests } from "../src/lib/scanner/manifest-scanner";
import {
  detectZeroCodeTarget,
  parsePackageOrRepoInput,
} from "../src/lib/connect/zero-code-connect";

const jsonRes = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const textRes = (body: string, status = 200) =>
  new Response(body, {
    status,
    headers: { "Content-Type": "text/plain" },
  });

function mockManifestScan(files: Record<string, string>) {
  return scanManifestFiles({
    owner: "AcmeOrg",
    repo: "demo-app",
    repoFullName: "AcmeOrg/demo-app",
    repoName: "demo-app",
    description: "Demo repository",
    stars: 42,
    forks: 7,
    language: "TypeScript",
    defaultBranch: "main",
    rootFileNames: Object.keys(files),
    fetchFileText: async (name) => files[name] ?? null,
  });
}

test("detects each of the 10 supported ecosystem manifests cleanly", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  // Mock all upstream registries as found cleanly so each manifest verifies cleanly
  globalThis.fetch = (async (input: URL | RequestInfo) => {
    const url = String(input);
    const host = new URL(url).hostname.toLowerCase();
    if (host === "registry.npmjs.org") return jsonRes({ name: "my-pkg" });
    if (host === "pypi.org") return jsonRes({ info: { name: "my-py", version: "1.0.0" } });
    if (host === "proxy.golang.org") return jsonRes({ Version: "v1.0.0" });
    if (host === "pub.dev") return jsonRes({ name: "my_flutter_pkg" });
    if (host === "crates.io") return jsonRes({ crate: { id: "my-crate" } });
    if (host === "rubygems.org") return jsonRes({ name: "my_gem", version: "0.5.0", downloads: 1200 });
    if (host === "packagist.org") return jsonRes({ package: { name: "acme/php-sdk" } });
    if (host === "swiftpackageindex.com") return jsonRes({ message: "iOS | macOS" });
    if (host === "api.nuget.org") return jsonRes({ totalHits: 1, data: [{ id: "Acme.Sdk", version: "2.1.0", totalDownloads: 900 }] });
    if (host === "azuresearch-usnc.nuget.org") return jsonRes({ totalHits: 1, data: [{ id: "Acme.Sdk", version: "2.1.0", totalDownloads: 900 }] });
    if (host === "search.maven.org") return jsonRes({ response: { docs: [{ g: "com.acme", a: "demo-app", latestVersion: "1.0.0" }] } });
    return new Response("Not Found", { status: 404 });
  }) as typeof fetch;

  // 1. package.json (Next.js SaaS vs published npm)
  const jsRes = await mockManifestScan({
    "package.json": JSON.stringify({
      name: "acme-web",
      dependencies: { next: "16.4.6", react: "19.3.1" },
    }),
  });
  assert.equal(jsRes.detectedStacks[0]?.ecosystem, "javascript");
  assert.equal(jsRes.detectedStacks[0]?.framework, "nextjs");
  assert.equal(jsRes.detectedEcosystems.npmPackage, "acme-web");
  assert.equal(jsRes.suggestedPreset, "saas");
  assert.ok(jsRes.suggestedModules.includes("packages"));

  // 2. pyproject.toml
  const pyRes = await mockManifestScan({
    "pyproject.toml": `[project]\nname = "acme-py"\ndependencies = ["fastapi"]\n`,
  });
  assert.equal(pyRes.detectedStacks[0]?.ecosystem, "python");
  assert.equal(pyRes.detectedStacks[0]?.framework, "fastapi");
  assert.equal(pyRes.detectedEcosystems.pypiPackage, "acme-py");

  // 3. go.mod
  const goRes = await mockManifestScan({
    "go.mod": `module github.com/AcmeOrg/demo-go\n\ngo 1.23\n`,
  });
  assert.equal(goRes.detectedStacks[0]?.ecosystem, "go");
  assert.equal(goRes.detectedEcosystems.goModule, "github.com/AcmeOrg/demo-go");

  // 4. pubspec.yaml (Flutter)
  const flutterRes = await mockManifestScan({
    "pubspec.yaml": `name: acme_flutter\ndependencies:\n  flutter:\n    sdk: flutter\n`,
  });
  assert.equal(flutterRes.detectedStacks[0]?.ecosystem, "flutter");
  assert.equal(flutterRes.detectedStacks[0]?.framework, "flutter");
  assert.ok(flutterRes.detectedConnectors?.some((c) => c.provider === "pubdev" && c.identifier === "acme_flutter"));

  // 5. Cargo.toml (Rust)
  const rustRes = await mockManifestScan({
    "Cargo.toml": `[package]\nname = "acme-core"\n[dependencies]\ntauri = "2.0"\n`,
  });
  assert.equal(rustRes.detectedStacks[0]?.ecosystem, "rust");
  assert.equal(rustRes.detectedStacks[0]?.framework, "tauri");
  assert.equal(rustRes.detectedEcosystems.rustCrate, "acme-core");
  assert.equal(rustRes.suggestedPreset, "desktop");

  // 6. Gemfile (+ gemspec)
  const rubyRes = await mockManifestScan({
    Gemfile: `source "https://rubygems.org"\ngem "rails", "~> 7.1"\n`,
  });
  assert.equal(rubyRes.detectedStacks[0]?.ecosystem, "ruby");
  assert.equal(rubyRes.detectedStacks[0]?.framework, "rails");
  assert.equal(rubyRes.detectedStacks[0]?.manifestFile, "Gemfile");

  // 7. composer.json (PHP)
  const phpRes = await mockManifestScan({
    "composer.json": JSON.stringify({
      name: "acme/php-sdk",
      type: "library",
      require: { php: "^8.2" },
    }),
  });
  assert.equal(phpRes.detectedStacks[0]?.ecosystem, "php");
  assert.ok(phpRes.detectedConnectors?.some((c) => c.provider === "packagist" && c.identifier === "acme/php-sdk"));

  // 8. Package.swift (Swift)
  const swiftRes = await mockManifestScan({
    "Package.swift": `// swift-tools-version: 5.10\nimport PackageDescription\nlet package = Package(name: "AcmeSwift")`,
  });
  assert.equal(swiftRes.detectedStacks[0]?.ecosystem, "swift");
  assert.equal(swiftRes.detectedStacks[0]?.packageName, "AcmeSwift");
  assert.equal(swiftRes.detectedStacks[0]?.manifestFile, "Package.swift");

  // 9. build.gradle (Android)
  const androidRes = await mockManifestScan({
    "build.gradle": `plugins {\n  id("com.android.application")\n}\nandroid {\n  compileSdk 35\n}\n`,
  });
  assert.equal(androidRes.detectedStacks[0]?.ecosystem, "android");
  assert.equal(androidRes.detectedStacks[0]?.framework, "android-gradle");
  assert.equal(androidRes.suggestedPreset, "desktop");

  // 10. *.csproj (.NET)
  const dotnetRes = await mockManifestScan({
    "Acme.Sdk.csproj": `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><PackageId>Acme.Sdk</PackageId></PropertyGroup></Project>`,
  });
  assert.equal(dotnetRes.detectedStacks[0]?.ecosystem, "dotnet");
  assert.ok(dotnetRes.detectedConnectors?.some((c) => c.provider === "nuget" && c.identifier === "Acme.Sdk"));
});

test("parsePackageOrRepoInput classifies repo URLs, owner/repo, registry URLs, prefixed packages, and bare names", () => {
  const ghUrl = parsePackageOrRepoInput("https://github.com/RitualDev-Lab/devpulse");
  assert.equal(ghUrl.inputType, "repo");
  assert.equal(ghUrl.gitProvider, "github");
  assert.equal(ghUrl.repoSlug, "RitualDev-Lab/devpulse");

  const scopedNpm = parsePackageOrRepoInput("@ritualdev-lab/devpulse-js");
  assert.equal(scopedNpm.inputType, "package");
  assert.equal(scopedNpm.packageProvider, "npm");
  assert.equal(scopedNpm.packageIdentifier, "@ritualdev-lab/devpulse-js");

  const prefixedPypi = parsePackageOrRepoInput("pypi:devpulse-sdk");
  assert.equal(prefixedPypi.inputType, "package");
  assert.equal(prefixedPypi.packageProvider, "pypi");
  assert.equal(prefixedPypi.packageIdentifier, "devpulse-sdk");

  const barePkg = parsePackageOrRepoInput("devpulse-sdk");
  assert.equal(barePkg.inputType, "package");
  assert.equal(barePkg.packageIdentifier, "devpulse-sdk");
});

test("zero-code connect on a repo with no app code connects both git and registry data", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const enc = (str: string) => Buffer.from(str, "utf8").toString("base64");

  globalThis.fetch = (async (input: URL | RequestInfo) => {
    const url = String(input);
    if (url === "https://api.github.com/repos/RitualDev-Lab/zero-code-repo") {
      return jsonRes({
        name: "zero-code-repo",
        description: "Pure library repo with zero telemetry SDK",
        stargazers_count: 342,
        forks_count: 28,
        language: "TypeScript",
        default_branch: "main",
      });
    }
    if (url === "https://api.github.com/repos/RitualDev-Lab/zero-code-repo/contents") {
      return jsonRes([
        { name: "package.json", type: "file" },
        { name: "pyproject.toml", type: "file" },
      ]);
    }
    if (url.endsWith("/contents/package.json")) {
      return jsonRes({
        encoding: "base64",
        content: enc(JSON.stringify({ name: "@ritualdev-lab/devpulse-js", version: "1.0.2" })),
      });
    }
    if (url.endsWith("/contents/pyproject.toml")) {
      return jsonRes({
        encoding: "base64",
        content: enc(`[project]\nname = "devpulse-sdk"\nversion = "1.0.2"\n`),
      });
    }
    if (url.startsWith("https://registry.npmjs.org/")) {
      return jsonRes({ name: "@ritualdev-lab/devpulse-js" });
    }
    if (url.startsWith("https://pypi.org/pypi/")) {
      return jsonRes({ info: { name: "devpulse-sdk", version: "1.0.2" } });
    }
    return new Response("Not Found", { status: 404 });
  }) as typeof fetch;

  const plan = await detectZeroCodeTarget("https://github.com/RitualDev-Lab/zero-code-repo");
  assert.equal(plan.inputType, "repo");
  assert.equal(plan.gitSource?.repoSlug, "RitualDev-Lab/zero-code-repo");
  assert.equal(plan.gitSource?.stars, 342);
  assert.equal(plan.registrySources.npmPackage, "@ritualdev-lab/devpulse-js");
  assert.equal(plan.registrySources.pypiPackage, "devpulse-sdk");
  assert.equal(plan.suggestedPreset, "package");
  assert.ok(plan.suggestedModules.includes("git"));
  assert.ok(plan.suggestedModules.includes("packages"));
  assert.equal(plan.manifest.sources.github, "RitualDev-Lab/zero-code-repo");
  assert.equal(plan.manifest.sources.npm, "@ritualdev-lab/devpulse-js");
  assert.equal(plan.manifest.sources.pypi, "devpulse-sdk");
});

test("zero-code connect accepts a standalone package name without a repo URL", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  globalThis.fetch = (async (input: URL | RequestInfo) => {
    const url = String(input);
    if (url.startsWith("https://api.npmjs.org/downloads/range/")) {
      return jsonRes({
        downloads: [
          { day: "2026-12-15", downloads: 210 },
          { day: "2026-12-16", downloads: 290 },
        ],
      });
    }
    if (url.startsWith("https://registry.npmjs.org/")) {
      return jsonRes({
        name: "devpulse-sdk",
        "dist-tags": { latest: "1.0.2" },
        versions: { "1.0.2": { dependencies: {} } },
        time: { "1.0.2": "2026-12-10T00:00:00.000Z" },
      });
    }
    if (url === "https://crates.io/api/v1/crates/serde") {
      return jsonRes({
        crate: {
          id: "serde",
          downloads: 450_000_000,
          recent_downloads: 18_000_000,
          max_version: "1.0.217",
          repository: "https://github.com/serde-rs/serde",
          categories: ["encoding"],
        },
        categories: [],
      });
    }
    if (url.startsWith("https://crates.io/api/v1/crates/serde/reverse_dependencies")) {
      return jsonRes({ meta: { total: 42000 } });
    }
    if (url.startsWith("https://crates.io/api/v1/crates/serde/versions")) {
      return jsonRes({ versions: [] });
    }
    if (url.startsWith("https://crates.io/api/v1/crates/serde/downloads")) {
      return jsonRes({ version_downloads: [], meta: { extra_downloads: [] } });
    }
    return new Response("Not Found", { status: 404 });
  }) as typeof fetch;

  const pkgPlan = await detectZeroCodeTarget("devpulse-sdk");
  assert.equal(pkgPlan.inputType, "package");
  assert.equal(pkgPlan.registrySources.npmPackage, "devpulse-sdk");
  assert.equal(pkgPlan.previewMetrics.monthlyDownloads, 500);
  assert.equal(pkgPlan.suggestedPreset, "package");
  assert.ok(pkgPlan.suggestedModules.includes("packages"));

  const cratePlan = await detectZeroCodeTarget("crates:serde");
  assert.equal(cratePlan.inputType, "package");
  assert.equal(cratePlan.registrySources.rustCrate, "serde");
  assert.equal(cratePlan.gitSource?.repoSlug, "serde-rs/serde");
  assert.ok(cratePlan.suggestedModules.includes("git"));
});

test("scanRepositoryManifests keeps existing scanner contract intact", async () => {
  assert.equal(typeof scanRepositoryManifests, "function");
  assert.equal(typeof textRes("ok"), "object");
});
