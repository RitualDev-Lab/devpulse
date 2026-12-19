import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import * as schema from "../src/db/schema";
import { initDb } from "../src/db/setup";
import { ensurePhase4Schema } from "../src/db/ensure-phase4-schema";
import {
  extractDirectNamesFromPackageJson,
  extractDirectNamesFromPyproject,
  parseGoSum,
  parsePackageLockJson,
  parsePnpmLockYaml,
  parsePoetryOrUvLock,
  parseRequirementsTxt,
  parseYarnLock,
} from "../src/lib/scanner/lockfiles";
import { scanManifestFiles } from "../src/lib/scanner/manifest-scanner";
import {
  computePackageRiskScore,
  computeRiskGrade,
  enrichAndPersistDependencyGraph,
  readProjectDependencyGraph,
} from "../src/lib/security/dependency-graph";

test("parsePackageLockJson parses v3 packages, scoped packages, direct vs transitive, and parent edges", () => {
  const pkgJson = JSON.stringify({
    name: "my-app",
    private: true,
    dependencies: { express: "^4.19.0", "@ritualdev-lab/devpulse-js": "^1.0.3" },
    devDependencies: { typescript: "^5.5.0" },
  });
  const lockJson = JSON.stringify({
    lockfileVersion: 3,
    packages: {
      "": { name: "my-app", dependencies: { express: "^4.19.0", "@ritualdev-lab/devpulse-js": "^1.0.3" } },
      "node_modules/express": {
        version: "4.19.2",
        dependencies: { "body-parser": "1.20.2" },
      },
      "node_modules/body-parser": {
        version: "1.20.2",
      },
      "node_modules/@ritualdev-lab/devpulse-js": {
        version: "1.0.3",
      },
      "node_modules/express/node_modules/ms": {
        version: "2.1.3",
      },
      "node_modules/typescript": {
        version: "5.5.4",
        dev: true,
      },
    },
  });

  const hints = extractDirectNamesFromPackageJson(pkgJson);
  const res = parsePackageLockJson(lockJson, hints);

  assert.equal(res.dependencies.length, 5);
  const express = res.dependencies.find((d) => d.packageName === "express");
  const bodyParser = res.dependencies.find((d) => d.packageName === "body-parser");
  const ms = res.dependencies.find((d) => d.packageName === "ms");
  const scoped = res.dependencies.find((d) => d.packageName === "@ritualdev-lab/devpulse-js");
  const ts = res.dependencies.find((d) => d.packageName === "typescript");

  assert.equal(express?.relation, "direct");
  assert.equal(scoped?.version, "1.0.3");
  assert.equal(bodyParser?.relation, "transitive");
  assert.equal(ms?.parentPackage, "express");
  assert.equal(ts?.edgeKind, "dev");
  assert.ok(
    res.edges.some((e) => e.fromPackage === "express" && e.toPackage === "body-parser")
  );
});

test("parsePnpmLockYaml and parseYarnLock normalize versions and transitive edges", () => {
  const hints = { prod: new Set(["zod", "react"]), dev: new Set(["vitest"]) };

  const pnpmRaw = [
    "lockfileVersion: '9.0'",
    "importers:",
    "  .:",
    "    dependencies:",
    "      zod:",
    "        version: 3.24.2",
    "    devDependencies:",
    "      vitest:",
    "        version: 2.1.0",
    "packages:",
    "  'zod@3.24.2': {}",
    "  '@types/node@22.0.0': {}",
    "snapshots:",
    "  'zod@3.24.2': {}",
    "  'vitest@2.1.0(typescript@5.5.0)':",
    "    dependencies:",
    "      'tinybench': 2.9.0",
    "  'tinybench@2.9.0': {}",
  ].join("\n");

  const pnpmRes = parsePnpmLockYaml(pnpmRaw, hints);
  assert.ok(pnpmRes.dependencies.some((d) => d.packageName === "zod" && d.version === "3.24.2" && d.relation === "direct"));
  assert.ok(pnpmRes.dependencies.some((d) => d.packageName === "vitest" && d.version === "2.1.0" && d.edgeKind === "dev"));
  assert.ok(pnpmRes.dependencies.some((d) => d.packageName === "tinybench" && d.relation === "transitive"));
  assert.ok(pnpmRes.edges.some((e) => e.fromPackage === "vitest" && e.toPackage === "tinybench"));

  const yarnRaw = [
    "# yarn lockfile v1",
    '"@scope/pkg@^1.2.0":',
    '  version "1.2.4"',
    "  dependencies:",
    '    "lodash" "^4.17.21"',
    "",
    '"lodash@npm:^4.17.21":',
    "  version: 4.17.21",
  ].join("\n");

  const yarnRes = parseYarnLock(yarnRaw, { prod: new Set(["@scope/pkg"]), dev: new Set() });
  assert.equal(yarnRes.dependencies.length, 2);
  assert.equal(yarnRes.dependencies[0].packageName, "@scope/pkg");
  assert.equal(yarnRes.dependencies[0].relation, "direct");
  assert.equal(yarnRes.dependencies[1].packageName, "lodash");
  assert.equal(yarnRes.dependencies[1].relation, "transitive");
  assert.ok(yarnRes.edges.some((e) => e.fromPackage === "@scope/pkg" && e.toPackage === "lodash"));
});

test("parsePoetryOrUvLock, parseRequirementsTxt, and parseGoSum parse Python & Go lockfiles", () => {
  const pyproject = [
    "[project]",
    'name = "demo-api"',
    'dependencies = ["fastapi>=0.115.0"]',
  ].join("\n");
  const directPy = extractDirectNamesFromPyproject(pyproject);

  const poetryRaw = [
    "[[package]]",
    'name = "FastAPI"',
    'version = "0.115.6"',
    '[package.dependencies]',
    'starlette = ">=0.40.0"',
    "",
    "[[package]]",
    'name = "starlette"',
    'version = "0.41.3"',
  ].join("\n");

  const poetryRes = parsePoetryOrUvLock(poetryRaw, "poetry.lock", directPy);
  assert.equal(poetryRes.dependencies.length, 2);
  assert.equal(poetryRes.dependencies[0].packageName, "fastapi");
  assert.equal(poetryRes.dependencies[0].relation, "direct");
  assert.equal(poetryRes.dependencies[1].packageName, "starlette");
  assert.equal(poetryRes.dependencies[1].relation, "transitive");
  assert.ok(poetryRes.edges.some((e) => e.fromPackage === "fastapi" && e.toPackage === "starlette"));

  const uvRaw = [
    "[[package]]",
    'name = "demo-api"',
    'version = "0.1.0"',
    "[package.metadata]",
    "[[package]]",
    'name = "pydantic_core"',
    'version = "2.27.1"',
  ].join("\n");
  const uvRes = parsePoetryOrUvLock(uvRaw, "uv.lock", new Set(["pydantic-core"]));
  assert.equal(uvRes.dependencies.length, 1);
  assert.equal(uvRes.dependencies[0].packageName, "pydantic-core");
  assert.equal(uvRes.dependencies[0].relation, "direct");

  const reqRes = parseRequirementsTxt("# comment\nrequests==2.32.3 ; python_version >= '3.10'\n-r dev.txt\nhttpx>=0.27\n");
  assert.equal(reqRes.dependencies.length, 2);
  assert.equal(reqRes.dependencies[0].version, "2.32.3");
  assert.equal(reqRes.dependencies[1].version, null);

  const goModRaw = [
    "module github.com/acme/service",
    "require (",
    "\tgithub.com/gin-gonic/gin v1.10.0",
    "\tgolang.org/x/net v0.33.0 // indirect",
    ")",
  ].join("\n");
  const goSumRaw = [
    "github.com/gin-gonic/gin v1.10.0 h1:abc=",
    "github.com/gin-gonic/gin v1.10.0/go.mod h1:def=",
    "golang.org/x/net v0.33.0 h1:ghi=",
  ].join("\n");
  const goRes = parseGoSum(goSumRaw, goModRaw);
  assert.equal(goRes.dependencies.length, 2);
  assert.equal(goRes.dependencies.find((d) => d.packageName === "github.com/gin-gonic/gin")?.relation, "direct");
  assert.equal(goRes.dependencies.find((d) => d.packageName === "golang.org/x/net")?.relation, "transitive");
});

test("scanManifestFiles detects lockfiles & enriches dependency graph into SQLite", async () => {
  const files: Record<string, string> = {
    "package.json": JSON.stringify({
      name: "private-web-app",
      private: true,
      dependencies: { next: "16.1.0" },
    }),
    "package-lock.json": JSON.stringify({
      lockfileVersion: 3,
      packages: {
        "": { name: "private-web-app", dependencies: { next: "16.1.0" } },
        "node_modules/next": { version: "16.1.0", dependencies: { loadsh: "1.0.0" } },
        "node_modules/loadsh": { version: "1.0.0" }, // intentional typosquat near lodash
      },
    }),
    "go.mod": "module github.com/acme/worker\nrequire github.com/gin-gonic/gin v1.10.0\n",
    "go.sum": "github.com/gin-gonic/gin v1.10.0 h1:abc=\ngolang.org/x/text v0.21.0 h1:def=\n",
  };

  const scanned = await scanManifestFiles({
    owner: "acme",
    repo: "fullstack",
    repoFullName: "acme/fullstack",
    repoName: "fullstack",
    description: "",
    stars: 5,
    forks: 1,
    language: "TypeScript",
    defaultBranch: "main",
    rootFileNames: Object.keys(files),
    fetchFileText: async (fname) => files[fname] ?? null,
  });

  assert.ok(scanned.dependencyGraph);
  assert.deepEqual(scanned.dependencyGraph?.lockfilesFound.sort(), ["go.sum", "package-lock.json"]);
  assert.equal(scanned.dependencyGraph?.totalDependencies, 4);
  assert.ok(scanned.suggestedModules.includes("security"));

  // Persist into in-memory SQLite and verify risk scores + graph retrieval
  const client = createClient({ url: ":memory:" });
  await initDb(client as never);
  await ensurePhase4Schema(client as never);
  const memDb = drizzle(client, { schema });
  const now = new Date().toISOString();

  await client.execute({
    sql: `INSERT INTO users (id, github_username, created_at) VALUES (?, ?, ?)`,
    args: ["usr_lock_1", "locktester", now],
  });
  await client.execute({
    sql: `INSERT INTO projects (id, user_id, name, slug, telemetry_api_key, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
    args: ["prj_lock_1", "usr_lock_1", "Fullstack Lock", "fullstack-lock", "dp_live_lock_test", now],
  });

  const persisted = await enrichAndPersistDependencyGraph({
    projectId: "prj_lock_1",
    dependencies: scanned.dependencyGraph!.dependencies,
    edges: scanned.dependencyGraph!.edges,
    skipRemoteNetwork: true,
    targetDb: memDb as never,
  });

  assert.equal(persisted.totalNodes, 4);
  assert.equal(persisted.directCount, 2);
  assert.equal(persisted.transitiveCount, 2);

  const typosquatNode = persisted.nodes.find((n) => n.packageName === "loadsh");
  assert.ok(typosquatNode);
  assert.ok(typosquatNode.watchdogFindings.some((f) => f.category === "typosquat"));
  assert.ok(typosquatNode.riskScore >= 20);

  const loaded = await readProjectDependencyGraph("prj_lock_1", { targetDb: memDb as never });
  assert.equal(loaded.totalNodes, 4);
  assert.equal(loaded.byEcosystem.npm, 2);
  assert.equal(loaded.byEcosystem.go, 2);
  assert.ok(loaded.edges.some((e) => e.fromPackage === "next" && e.toPackage === "loadsh"));
});

test("computePackageRiskScore + public /pkg page and SVG badge route exist", () => {
  const highScore = computePackageRiskScore({
    vulnerabilities: [
      {
        id: "GHSA-1",
        packageName: "demo",
        ecosystem: "npm",
        version: "1.0.0",
        severity: "CRITICAL",
        summary: "Critical RCE",
        fixedVersion: "1.0.1",
        referenceUrl: "https://osv.dev/",
      },
      {
        id: "GHSA-2",
        packageName: "demo",
        ecosystem: "npm",
        version: "1.0.0",
        severity: "HIGH",
        summary: "High issue",
        fixedVersion: "1.0.1",
        referenceUrl: "https://osv.dev/",
      },
    ],
    watchdogFindings: [],
    license: "GPL-3.0-only",
    spdxCompliant: false,
    scorecardOverall: 3.5,
  });
  assert.equal(highScore, 90);
  assert.equal(computeRiskGrade(highScore), "F");
  assert.equal(computeRiskGrade(0), "A");

  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  assert.ok(fs.existsSync(path.join(rootDir, "src", "app", "pkg", "[ecosystem]", "[...name]", "page.tsx")));
  assert.ok(fs.existsSync(path.join(rootDir, "src", "app", "api", "badge", "pkg", "[ecosystem]", "[...name]", "route.ts")));
});
