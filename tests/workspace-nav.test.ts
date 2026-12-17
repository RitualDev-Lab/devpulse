import test from "node:test";
import assert from "node:assert/strict";
import {
  getWorkspaceCapabilities,
  isNavRequirementSatisfied,
} from "../src/lib/dashboard/workspace-nav";
import {
  MODULAR_PROFILE_TEMPLATES,
  parseEnabledModulesJson,
  resolveProjectModuleIds,
  serializeEnabledModulesJson,
} from "../src/lib/dashboard/project-modules";

test("web/app-only workspace (no Git, no npm) hides Git, Packages, Security, Revenue, and MCP", () => {
  const caps = getWorkspaceCapabilities({
    id: "prj_web_only",
    name: "Web App",
    slug: "web-app",
    stackPreset: "saas",
  });

  assert.equal(caps.hasGit, false);
  assert.equal(caps.hasPackages, false);
  assert.equal(caps.hasRevenue, false);
  assert.equal(caps.hasSiteOrApp, true);

  assert.equal(isNavRequirementSatisfied("analytics", caps), true);
  assert.equal(isNavRequirementSatisfied("crashes", caps), true);
  assert.equal(isNavRequirementSatisfied("uptime", caps), true);
  assert.equal(isNavRequirementSatisfied("flags", caps), true);
  assert.equal(isNavRequirementSatisfied("git", caps), false);
  assert.equal(isNavRequirementSatisfied("packages", caps), false);
  assert.equal(isNavRequirementSatisfied("security", caps), false);
  assert.equal(isNavRequirementSatisfied("revenue", caps), false);
  assert.equal(isNavRequirementSatisfied("mcp", caps), false);
});

test("Git + npm workspace hides Web Analytics, Flags, Defense, Revenue, and MCP", () => {
  const caps = getWorkspaceCapabilities({
    id: "prj_git_npm",
    name: "OSS Package",
    slug: "oss-package",
    stackPreset: "package",
    githubRepo: "RitualDev-Lab/pkg",
    npmPackage: "@ritualdev-lab/pkg",
  });

  assert.equal(caps.hasGit, true);
  assert.equal(caps.hasPackages, true);
  assert.equal(caps.isPackageOnly, true);
  assert.equal(caps.hasSiteOrApp, false);

  assert.equal(isNavRequirementSatisfied("git", caps), true);
  assert.equal(isNavRequirementSatisfied("packages", caps), true);
  assert.equal(isNavRequirementSatisfied("security", caps), true);
  assert.equal(isNavRequirementSatisfied("crashes", caps), true);
  assert.equal(isNavRequirementSatisfied("analytics", caps), false);
  assert.equal(isNavRequirementSatisfied("flags", caps), false);
  assert.equal(isNavRequirementSatisfied("revenue", caps), false);
  assert.equal(isNavRequirementSatisfied("mcp", caps), false);
});

test("DB enabledModulesJson helpers and modular focus templates round-trip cleanly", () => {
  const webProfile = MODULAR_PROFILE_TEMPLATES.find((t) => t.id === "web_only")!;
  const json = serializeEnabledModulesJson(webProfile.modules);
  const parsed = parseEnabledModulesJson(json);
  assert.ok(parsed);

  const resolved = resolveProjectModuleIds({
    id: "prj_saved",
    name: "Saved Web App",
    slug: "saved-web-app",
    githubRepo: "owner/repo",
    npmPackage: "some-pkg",
    enabledModules: parsed,
  });

  assert.equal(resolved.includes("analytics"), true);
  assert.equal(resolved.includes("crashes"), true);
  assert.equal(resolved.includes("git"), false);
  assert.equal(resolved.includes("packages"), false);
  assert.equal(parseEnabledModulesJson("not-json"), null);
});

test("site + MCP workspace hides Packages and Git tabs while keeping analytics and MCP", () => {
  const caps = getWorkspaceCapabilities({
    id: "prj_1",
    name: "My Site + MCP",
    slug: "my-site-mcp",
    stackPreset: "saas",
    mcpServerName: "myorg/docs-mcp",
  });

  assert.equal(caps.hasPackages, false);
  assert.equal(caps.hasGit, false);
  assert.equal(caps.hasMcp, true);
  assert.equal(caps.hasSiteOrApp, true);

  assert.equal(isNavRequirementSatisfied("packages", caps), false);
  assert.equal(isNavRequirementSatisfied("git", caps), false);
  assert.equal(isNavRequirementSatisfied("mcp", caps), true);
  assert.equal(isNavRequirementSatisfied("analytics", caps), true);
  assert.equal(isNavRequirementSatisfied("uptime", caps), true);
  assert.equal(isNavRequirementSatisfied("always", caps), true);
});

test("package-only workspace shows Packages and Security while hiding site-only and Git tabs", () => {
  const caps = getWorkspaceCapabilities({
    id: "prj_2",
    name: "Rust Crate Only",
    slug: "rust-crate-only",
    stackPreset: "package",
    rustCrate: "tokio",
  });

  assert.equal(caps.hasPackages, true);
  assert.equal(caps.isPackageOnly, true);
  assert.equal(caps.hasGit, false);
  assert.equal(caps.hasMcp, false);

  assert.equal(isNavRequirementSatisfied("packages", caps), true);
  assert.equal(isNavRequirementSatisfied("security", caps), true);
  assert.equal(isNavRequirementSatisfied("git", caps), false);
  assert.equal(isNavRequirementSatisfied("analytics", caps), false);
  assert.equal(isNavRequirementSatisfied("mcp", caps), false);
  assert.equal(isNavRequirementSatisfied("flags", caps), false);
});

test("MCP-only workspace hides Packages, Git, and Logs while keeping MCP, Traces, and Uptime", () => {
  const caps = getWorkspaceCapabilities({
    id: "prj_3",
    name: "Standalone Agent",
    slug: "standalone-agent",
    stackPreset: "mcp",
    mcpServerName: "acme/agent-mcp",
  });

  assert.equal(caps.isMcpOnly, true);
  assert.equal(isNavRequirementSatisfied("mcp", caps), true);
  assert.equal(isNavRequirementSatisfied("traces", caps), true);
  assert.equal(isNavRequirementSatisfied("uptime", caps), true);
  assert.equal(isNavRequirementSatisfied("packages", caps), false);
  assert.equal(isNavRequirementSatisfied("git", caps), false);
  assert.equal(isNavRequirementSatisfied("analytics", caps), false);
});

test("demo workspace keeps all navigation sections visible", () => {
  const caps = getWorkspaceCapabilities(
    {
      id: "prj_demo",
      name: "Demo",
      slug: "devpulse",
      stackPreset: "package",
    },
    true
  );

  for (const req of [
    "always",
    "git",
    "packages",
    "analytics",
    "traces",
    "logs",
    "uptime",
    "security",
    "defense",
    "mcp",
    "flags",
    "feedback",
    "revenue",
    "admin",
  ] as const) {
    assert.equal(isNavRequirementSatisfied(req, caps), true);
  }
});
